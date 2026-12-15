import { randomUUID } from "node:crypto";
import { ATTACK_SECONDS, ATTACK_TICKS, BUILD_ALLOWANCE_MS, BUILD_SECONDS, COOLDOWN_TICKS, INPUT_DELAY_TICKS, ROUNDS, SETTLE_TICKS, TICK_RATE, refereeRound, validateLayout, validateShot, verdictText, zonesForRound, type Shot, type Verdict } from "@inkfall/sim";
import type { Layout, PlayerInfo, ResumeMsg, RoundWinner, ServerMsg, ShotRejection } from "./protocol";

/** How far a shooter's clock estimate may be off before we call a shot too early (12 ticks = 200 ms). */
export const CLOCK_SLOP_TICKS = 12;
/** A claim may name a tick this far ahead of the server clock (the claimer's clock estimate can be a little fast). */
export const CLAIM_SLOP_TICKS = 6;

export interface Seat extends PlayerInfo {
  guestId: string;
  /** Sends to this guest's current connection, if there is one. */
  send(m: ServerMsg): void;
}

export interface MatchConfig {
  buildMs: number;
  revealMs: number;
  attackMs: number;
  nextRoundMs: number;
  graceMs: number;
  /** Extra time after the 45 s attack before the server decides on its own, so a last-second claim can arrive first. */
  endSlackMs: number;
  /** Least time between two claims from one player, and the most per round. Each claim costs a replay. */
  claimIntervalMs: number;
  maxClaims: number;
}

/** Real timings. The build deadline gets a little extra so a layout sent at the last second still arrives in time. */
export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  buildMs: BUILD_SECONDS * 1000 + BUILD_ALLOWANCE_MS,
  revealMs: (SETTLE_TICKS / TICK_RATE) * 1000, // the 3-2-1 where crowns drop and settle
  attackMs: ATTACK_SECONDS * 1000,
  nextRoundMs: 3000,
  graceMs: 15_000,
  endSlackMs: 1500,
  claimIntervalMs: 1000,
  maxClaims: 8,
};

export type Phase = "build" | "reveal" | "attack" | "between" | "over";
type Result = 0 | 1 | "tie" | "draw";
const WINS_NEEDED = 2;

/**
 * One best-of-three match between two seats. It owns the clock: every deadline is a server time.
 * Round results come in through endRound(); P3a/b end an attack only on time-out, P3d adds the referee that decides from a replay.
 */
export class Match {
  readonly id = randomUUID();
  phase: Phase = "build";
  round = 0;
  readonly score: [number, number] = [0, 0];
  private layouts: (Layout | null)[] = [null, null];
  private attackStartAt = 0;
  private buildDeadline = 0;
  private nextRoundAt: number | null = null;
  private claims: [number, number] = [0, 0];
  private lastClaimAt: [number, number] = [-Infinity, -Infinity];
  /** Every accepted shot this round, per shooter. Seat i's shots land on seat 1-i's tower. The referee (P3d) replays these. */
  private shots: [Shot[], Shot[]] = [[], []];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private graceTimers: (ReturnType<typeof setTimeout> | null)[] = [null, null];
  private onOver: () => void = () => {};

  constructor(readonly seats: [Seat, Seat], readonly seed: number, private cfg: MatchConfig, private now: () => number = Date.now) {}

  start(onOver: () => void): void {
    this.onOver = onOver;
    this.seats.forEach((s, i) => s.send({ t: "matched", matchId: this.id, opponent: { name: this.seats[1 - i]!.name, country: this.seats[1 - i]!.country }, seed: this.seed }));
    this.startRound();
  }

  seatOf(guestId: string): 0 | 1 | null {
    return this.seats[0].guestId === guestId ? 0 : this.seats[1].guestId === guestId ? 1 : null;
  }

  private to(i: 0 | 1, m: ServerMsg) { this.seats[i].send(m); }
  private set(ms: number, fn: () => void) { this.clear(); this.timer = setTimeout(fn, ms); }
  private clear() { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  private startRound(): void {
    this.phase = "build";
    this.layouts = [null, null];
    this.shots = [[], []];
    this.claims = [0, 0];
    this.lastClaimAt = [-Infinity, -Infinity];
    const cfg = ROUNDS[this.round]!;
    const deadline = this.now() + this.cfg.buildMs;
    this.buildDeadline = deadline;
    this.nextRoundAt = null;
    for (const i of [0, 1] as const) this.to(i, { t: "round_start", round: this.round, ink: cfg.ink, ammo: cfg.ammo, buildDeadline: deadline });
    this.set(this.cfg.buildMs, () => this.onBuildDeadline());
  }

  /** Returns an error text if the layout is refused, otherwise null. */
  submitLayout(i: 0 | 1, layout: Layout): string | null {
    if (this.phase !== "build") return "wrong_phase";
    const check = validateLayout({ strokes: layout.strokes, crown: layout.crown }, this.round, zonesForRound(this.seed, this.round));
    if (!check.ok) return check.reason;
    this.layouts[i] = layout;
    this.to((1 - i) as 0 | 1, { t: "opponent_ready" });
    if (this.layouts[0] && this.layouts[1]) this.reveal(); // both ready early: no reason to wait
    return null;
  }

  private onBuildDeadline(): void {
    const [a, b] = this.layouts;
    if (a && b) return this.reveal();
    if (!a && !b) return this.endRound("tie", "Neither player finished a tower in time.");
    // A missing tower loses the round (decision D33).
    this.endRound(a ? 0 : 1, "The other player did not finish a tower in time.");
  }

  private reveal(): void {
    this.phase = "reveal";
    const attackStartsAt = this.now() + this.cfg.revealMs;
    this.attackStartAt = attackStartsAt;
    this.to(0, { t: "reveal", opponentLayout: this.layouts[1]!, attackStartsAt });
    this.to(1, { t: "reveal", opponentLayout: this.layouts[0]!, attackStartsAt });
    this.set(this.cfg.revealMs, () => {
      this.phase = "attack";
      // If nobody claims an ending, the server decides on its own once the attack time (plus a little slack) has passed.
      this.set(this.cfg.attackMs + this.cfg.endSlackMs, () => this.decideFromReplay(ATTACK_TICKS));
    });
  }

  shotsOf(i: 0 | 1): readonly Shot[] { return this.shots[i]; }

  /** The attack tick right now by the server clock (0 at attackStartsAt). */
  currentTick(): number { return Math.floor(((this.now() - this.attackStartAt) * TICK_RATE) / 1000 + 1e-6); } // 1e-6 absorbs float error such as 99.9999999

  /**
   * A player fires. `tick` is when it takes effect on both screens (the shooter already added INPUT_DELAY_TICKS).
   * Accepted shots are relayed to the opponent; a refused shot is reported back so the shooter can undo it.
   */
  handleShot(i: 0 | 1, shot: Shot): void {
    const reject = (reason: ShotRejection) => this.to(i, { t: "shot_rejected", tick: shot.tick, reason });
    if (this.phase !== "attack") return reject("not_attacking");
    if (!validateShot(shot.angle, shot.power).ok || !Number.isInteger(shot.tick) || shot.tick < 0 || shot.tick >= ATTACK_TICKS) return reject("bad_shot");
    const mine = this.shots[i];
    if (mine.length >= ROUNDS[this.round]!.ammo) return reject("no_ammo");
    const last = mine[mine.length - 1];
    if (last && shot.tick - last.tick < COOLDOWN_TICKS) return reject("cooldown");
    const now = this.currentTick();
    if (shot.tick < now) return reject("late"); // the opponent's screen has already passed this tick
    if (shot.tick > now + INPUT_DELAY_TICKS + CLOCK_SLOP_TICKS) return reject("too_early");
    mine.push({ tick: shot.tick, angle: shot.angle, power: shot.power });
    this.to((1 - i) as 0 | 1, { t: "shot", tick: shot.tick, angle: shot.angle, power: shot.power });
  }

  /** Replay the round from the stored drawings and shots up to `untilTick`. Returns the verdict, or null if it is still going. */
  private replay(untilTick: number): Verdict | null {
    const [l0, l1] = this.layouts;
    if (!l0 || !l1) return null;
    return refereeRound(
      { layouts: [l0, l1], shots: this.shots, zones: zonesForRound(this.seed, this.round), ammo: ROUNDS[this.round]!.ammo },
      untilTick,
    );
  }

  private decideFromReplay(untilTick: number): Verdict | null {
    const v = this.replay(untilTick);
    if (v) this.endRound(v.winner, [verdictText(v, 0), verdictText(v, 1)]);
    return v;
  }

  /**
   * A phone says "the round is over at this tick". It is only a claim: the server replays and decides. If the replay says the
   * round is still going, the claim is refused. The verdict always comes from the replay, never from the claim.
   */
  handleClaim(i: 0 | 1, tick: number): void {
    const refuse = (reason: "not_over" | "too_many" | "not_attacking") => this.to(i, { t: "claim_rejected", tick, reason });
    if (this.phase !== "attack") return refuse("not_attacking");
    const t = this.now();
    // Every claim costs a replay, so a cheater cannot be allowed to spam them.
    if (this.claims[i] >= this.cfg.maxClaims || t - this.lastClaimAt[i] < this.cfg.claimIntervalMs) return refuse("too_many");
    this.claims[i]++;
    this.lastClaimAt[i] = t;
    const until = Math.min(Number.isFinite(tick) ? Math.floor(tick) : 0, this.currentTick() + CLAIM_SLOP_TICKS, ATTACK_TICKS);
    if (until <= 0 || !this.decideFromReplay(until)) refuse("not_over");
  }

  /** Decide a round. 0 or 1 = that seat won; "tie" = nobody scores, move on; "draw" = both fell together, replay the round. */
  endRound(result: Result, reason: string | readonly [string, string]): void {
    if (this.phase === "over" || this.phase === "between") return;
    this.clear();
    this.phase = "between";
    if (result === 0 || result === 1) this.score[result]++;
    const lastRound = this.round >= ROUNDS.length - 1;
    const over = this.score[0] >= WINS_NEEDED || this.score[1] >= WINS_NEEDED || (lastRound && result !== "draw");
    const nextRoundAt = over ? null : this.now() + this.cfg.nextRoundMs;
    this.nextRoundAt = nextRoundAt;
    for (const i of [0, 1] as const) {
      const winner: RoundWinner = result === "tie" || result === "draw" ? "tie" : result === i ? "you" : "opp";
      this.to(i, { t: "round_result", winner, reason: typeof reason === "string" ? reason : reason[i], score: this.scoreFor(i), nextRoundAt, replay: result === "draw" });
    }
    if (over) {
      const w = this.score[0] === this.score[1] ? "tie" : this.score[0] > this.score[1] ? 0 : 1;
      return this.finish(w, reason);
    }
    this.set(this.cfg.nextRoundMs, () => { if (result !== "draw") this.round++; this.startRound(); });
  }

  private scoreFor(i: 0 | 1) { return { you: this.score[i], opp: this.score[(1 - i) as 0 | 1] }; }

  private finish(winner: 0 | 1 | "tie", reason: string | readonly [string, string]): void {
    this.clear();
    for (const g of this.graceTimers) if (g) clearTimeout(g);
    this.phase = "over";
    for (const i of [0, 1] as const) this.to(i, { t: "match_over", winner: winner === "tie" ? "tie" : winner === i ? "you" : "opp", reason: typeof reason === "string" ? reason : reason[i], score: this.scoreFor(i) });
    this.onOver();
  }

  /** A player quits: the other wins the match. */
  forfeit(i: 0 | 1, reason: string): void {
    if (this.phase === "over") return;
    this.finish((1 - i) as 0 | 1, reason);
  }

  /** What a returning player needs to rebuild the current round (see ResumeMsg). Null if the match is over. */
  resumeFor(i: 0 | 1): ResumeMsg | null {
    if (this.phase === "over") return null;
    const other = (1 - i) as 0 | 1;
    const cfg = ROUNDS[this.round]!;
    const revealed = this.phase === "reveal" || this.phase === "attack";
    return {
      t: "resume",
      matchId: this.id,
      opponent: { name: this.seats[other].name, country: this.seats[other].country },
      seed: this.seed,
      round: this.round,
      score: this.scoreFor(i),
      ink: cfg.ink,
      ammo: cfg.ammo,
      phase: this.phase,
      buildDeadline: this.phase === "build" ? this.buildDeadline : null,
      myLayout: this.layouts[i] ?? null,
      opponentReady: this.layouts[other] !== null,
      opponentLayout: revealed ? (this.layouts[other] ?? null) : null,
      attackStartsAt: revealed ? this.attackStartAt : null,
      // Shots only exist during the attack; before that both lists are empty.
      shots: { mine: this.shots[i].map((s) => ({ ...s })), theirs: this.shots[other].map((s) => ({ ...s })) },
      nextRoundAt: this.phase === "between" ? this.nextRoundAt : null,
    };
  }

  /**
   * The player is back (same guest id). Stops the grace countdown, tells the opponent, and sends the resume snapshot.
   * The match clock never paused: time spent away still counts against the player (a missed build deadline loses the round).
   */
  reconnected(i: 0 | 1): void {
    const wasAway = this.graceTimers[i] !== null;
    const g = this.graceTimers[i];
    if (g) clearTimeout(g);
    this.graceTimers[i] = null;
    const snap = this.resumeFor(i);
    if (snap) this.to(i, snap);
    if (wasAway) this.to((1 - i) as 0 | 1, { t: "opponent_status", connected: true, graceUntil: null });
  }

  /** The connection dropped. The seat is held for the grace period (D31), then the player forfeits. */
  disconnected(i: 0 | 1): void {
    if (this.phase === "over" || this.graceTimers[i]) return;
    this.to((1 - i) as 0 | 1, { t: "opponent_status", connected: false, graceUntil: this.now() + this.cfg.graceMs });
    this.graceTimers[i] = setTimeout(() => this.forfeit(i, "The other player disconnected."), this.cfg.graceMs);
  }

  /** Stop all timers (server shutdown). */
  dispose(): void {
    this.clear();
    for (const g of this.graceTimers) if (g) clearTimeout(g);
  }
}
