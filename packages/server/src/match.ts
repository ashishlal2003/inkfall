import { randomUUID } from "node:crypto";
import { ATTACK_SECONDS, BUILD_SECONDS, ROUNDS, SETTLE_TICKS, TICK_RATE, validateLayout, zonesForRound } from "@inkfall/sim";
import type { Layout, PlayerInfo, RoundWinner, ServerMsg } from "./protocol";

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
}

/** Real timings. The build deadline gets a little extra so a layout sent at the last second still arrives in time. */
export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  buildMs: BUILD_SECONDS * 1000 + 2000,
  revealMs: (SETTLE_TICKS / TICK_RATE) * 1000, // the 3-2-1 where crowns drop and settle
  attackMs: ATTACK_SECONDS * 1000,
  nextRoundMs: 3000,
  graceMs: 15_000,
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
    const cfg = ROUNDS[this.round]!;
    const deadline = this.now() + this.cfg.buildMs;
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
    this.to(0, { t: "reveal", opponentLayout: this.layouts[1]!, attackStartsAt });
    this.to(1, { t: "reveal", opponentLayout: this.layouts[0]!, attackStartsAt });
    this.set(this.cfg.revealMs, () => {
      this.phase = "attack";
      this.set(this.cfg.attackMs, () => this.endRound("tie", "Time is up and no crown fell."));
    });
  }

  /** Decide a round. 0 or 1 = that seat won; "tie" = nobody scores, move on; "draw" = both fell together, replay the round. */
  endRound(result: Result, reason: string): void {
    if (this.phase === "over" || this.phase === "between") return;
    this.clear();
    this.phase = "between";
    if (result === 0 || result === 1) this.score[result]++;
    const lastRound = this.round >= ROUNDS.length - 1;
    const over = this.score[0] >= WINS_NEEDED || this.score[1] >= WINS_NEEDED || (lastRound && result !== "draw");
    const nextRoundAt = over ? null : this.now() + this.cfg.nextRoundMs;
    for (const i of [0, 1] as const) {
      const winner: RoundWinner = result === "tie" || result === "draw" ? "tie" : result === i ? "you" : "opp";
      this.to(i, { t: "round_result", winner, reason, score: this.scoreFor(i), nextRoundAt });
    }
    if (over) {
      const w = this.score[0] === this.score[1] ? "tie" : this.score[0] > this.score[1] ? 0 : 1;
      return this.finish(w, reason);
    }
    this.set(this.cfg.nextRoundMs, () => { if (result !== "draw") this.round++; this.startRound(); });
  }

  private scoreFor(i: 0 | 1) { return { you: this.score[i], opp: this.score[(1 - i) as 0 | 1] }; }

  private finish(winner: 0 | 1 | "tie", reason: string): void {
    this.clear();
    for (const g of this.graceTimers) if (g) clearTimeout(g);
    this.phase = "over";
    for (const i of [0, 1] as const) this.to(i, { t: "match_over", winner: winner === "tie" ? "tie" : winner === i ? "you" : "opp", reason, score: this.scoreFor(i) });
    this.onOver();
  }

  /** A player quits: the other wins the match. */
  forfeit(i: 0 | 1, reason: string): void {
    if (this.phase === "over") return;
    this.finish((1 - i) as 0 | 1, reason);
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
