import { ATTACK_TICKS, type Zone } from "./rules";
import type { Layout, Shot } from "./types";
import { Sim } from "./world";

/** 1 s of everything standing still, once nobody can shoot any more, ends the round as a tie. */
export const QUIET_TICKS_FOR_TIE = 60;

export type FallReason = "ground" | "low" | "zone";

export interface RoundInput {
  /** layouts[i] is seat i's tower. */
  layouts: readonly [Layout, Layout];
  /** shots[i] are the shots FIRED BY seat i. They land on seat (1 - i)'s tower. */
  shots: readonly [readonly Shot[], readonly Shot[]];
  zones: readonly Zone[];
  /** Shots each player has this round. */
  ammo: number;
}

export interface Verdict {
  /** 0 or 1: that seat won. "tie": nobody scores, move on. "draw": replay the round. */
  winner: 0 | 1 | "tie" | "draw";
  kind: "fall" | "stalemate" | "timeout";
  /** For kind "fall": why each seat's crown fell (null = it did not). */
  fell: readonly [FallReason | null, FallReason | null];
  /** Attack tick at which the round was decided. */
  endTick: number;
}

/**
 * The round-ending rules, one tick at a time. The server's replay and the browser's live game both feed this the same
 * information after every tick, so they cannot disagree about when or how a round ends:
 *   1. a crown that fell ends the round (both on the same tick: draw);
 *   2. if both players have used all their shots and everything has been still for 1 s: tie;
 *   3. at the end of the attack the higher crown wins (equal heights: draw).
 */
export class RoundJudge {
  private quiet = 0;
  constructor(private ammo: number) {}

  /**
   * Call after BOTH towers have stepped. `tick` = ticks completed (1 after the first step). `used[i]` = how many of seat i's
   * shots have taken effect so far. towers[i] is seat i's tower. Returns the verdict once the round is decided.
   */
  afterTick(tick: number, towers: readonly [Sim, Sim], used: readonly [number, number]): Verdict | null {
    const f0 = towers[0].crownFellAtTick !== null, f1 = towers[1].crownFellAtTick !== null;
    if (f0 || f1) {
      const fell = [towers[0].crownFellReason, towers[1].crownFellReason] as const;
      return { winner: f0 && f1 ? "draw" : f0 ? 1 : 0, kind: "fall", fell, endTick: tick };
    }
    const stalemate = used[0] >= this.ammo && used[1] >= this.ammo && towers[0].isQuiet() && towers[1].isQuiet();
    this.quiet = stalemate ? this.quiet + 1 : 0;
    if (this.quiet >= QUIET_TICKS_FOR_TIE) return { winner: "tie", kind: "stalemate", fell: [null, null], endTick: tick };
    if (tick >= ATTACK_TICKS) {
      const h0 = towers[0].crownHeightPx(), h1 = towers[1].crownHeightPx();
      return { winner: h0 === h1 ? "draw" : h0 > h1 ? 0 : 1, kind: "timeout", fell: [null, null], endTick: tick };
    }
    return null;
  }
}

/**
 * Replays one round from the drawings and the shots and decides it. Pure and deterministic: the same input always gives
 * the same verdict, on the server and on any client. `untilTick` lets the server ask "is it over by tick N?";
 * if the round is still going at that point, returns null.
 */
export function refereeRound(input: RoundInput, untilTick: number = ATTACK_TICKS): Verdict | null {
  const towers = [new Sim(input.layouts[0], input.zones), new Sim(input.layouts[1], input.zones)] as const;
  try {
    towers[0].settle();
    towers[1].settle();
    // Seat i's tower is hit by the shots seat 1-i fired, in tick order.
    const incoming = [1, 0].map((from) => [...input.shots[from]!].sort((a, b) => a.tick - b.tick));
    const next = [0, 0];
    const judge = new RoundJudge(input.ammo);
    const last = Math.min(untilTick, ATTACK_TICKS);
    for (let t = 0; t < last; t++) {
      for (const i of [0, 1] as const) {
        const q = incoming[i]!;
        while (next[i]! < q.length && q[next[i]!]!.tick === t) { const s = q[next[i]!++]!; towers[i].addShot(s.angle, s.power); }
      }
      towers[0].step();
      towers[1].step();
      const used = (i: 0 | 1) => input.shots[i]!.filter((s) => s.tick <= t).length;
      const v = judge.afterTick(t + 1, towers, [used(0), used(1)]);
      if (v) return v;
    }
    return null;
  } finally {
    towers[0].free();
    towers[1].free();
  }
}

const WHY: Record<FallReason, string> = {
  ground: "crown hit the ground.",
  zone: "crown stayed in a red zone for 2 seconds.",
  low: "crown stayed below the red line for 2 seconds.",
};

/** The sentence a player sees, from that player's point of view ("Your" / "Their"). Same words as solo mode. */
export function verdictText(v: Verdict, seat: 0 | 1): string {
  if (v.kind === "stalemate") return "Both sides are out of shots and nothing is moving.";
  if (v.kind === "timeout") return v.winner === "draw" ? "Time ran out and the crowns are level." : "Time ran out: the higher crown wins.";
  const parts: string[] = [];
  for (const who of [seat, (1 - seat) as 0 | 1]) {
    const r = v.fell[who];
    if (r) parts.push(`${who === seat ? "Your" : "Their"} ${WHY[r]}`);
  }
  return parts.join(" ");
}
