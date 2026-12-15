import type { Pt } from "./strokes";
import type { Layout } from "./types";

/** Build zone, in build-screen pixels. Ground is at y = 360 (see world.ts). */
export const ZONE = { x0: 0, x1: 640, groundY: 360 } as const;
/** Where every shot starts (left edge of each panel), and its speed per power point in m/s. Shared with the aim preview. */
export const LAUNCH_X_PX = -20; // just off the left edge, so the whole canvas is buildable
export const LAUNCH_Y_PX = 330;
export const SPEED_PER_POWER = 0.14;
/** A crown must start above this line, and a crown below it for 2 s loses the round. */
export const MIN_CROWN_Y = 190;
export const MIN_CROWN_TICKS = 2 * 60;
/**
 * Red zones: rectangles (build-screen pixels) where the crown must not rest. A crown whose centre stays inside one
 * for 2 s loses the round, exactly like the red line. Both players get the same zones from one shared seed.
 */
export interface Zone { x0: number; y0: number; x1: number; y1: number }
export const ZONES_PER_ROUND = [1, 2, 3] as const;
const ZONE_SLOTS = 5; // the width is cut into 5 columns and every zone takes its own column, so at least 2 columns are always free
const ZONE_TOP_Y = 30;

/** Small integer-only PRNG (mulberry32): the same seed gives the same numbers on every machine. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The red zones for one round. Pure function of (seed, round), so the server can rebuild them and both clients agree.
 * `avoid` lists points (such as a drawn opponent's crown) that no zone may come near; zones are re-rolled until they clear them.
 * Zones sit above the red line, in the upper part of the canvas.
 */
export function zonesForRound(seed: number, round: number, avoid: readonly { x: number; y: number }[] = []): Zone[] {
  const n = ZONES_PER_ROUND[round] ?? 0;
  const colW = (ZONE.x1 - ZONE.x0) / ZONE_SLOTS;
  let zones: Zone[] = [];
  for (let attempt = 0; attempt < 60; attempt++) {
    const rnd = prng((seed ^ Math.imul(round + 1, 0x9e3779b1) ^ Math.imul(attempt + 1, 0x85ebca6b)) >>> 0);
    const cols = [0, 1, 2, 3, 4];
    for (let i = cols.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cols[i], cols[j]] = [cols[j]!, cols[i]!]; }
    zones = cols.slice(0, n).map((c) => {
      const w = 80 + Math.floor(rnd() * 30);
      const h = 50 + Math.floor(rnd() * 30);
      const x0 = Math.floor(ZONE.x0 + c * colW + 6 + rnd() * (colW - w - 12));
      const y0 = Math.floor(ZONE_TOP_Y + rnd() * (MIN_CROWN_Y - 10 - ZONE_TOP_Y - h));
      return { x0, y0, x1: x0 + w, y1: y0 + h };
    });
    const clear = avoid.every((a) => zones.every((z) => a.x < z.x0 - 30 || a.x > z.x1 + 30 || a.y < z.y0 - 30 || a.y > z.y1 + 30));
    if (clear) return zones;
  }
  return zones;
}

export function inAnyZone(zones: readonly Zone[], x: number, y: number): boolean {
  return zones.some((z) => x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1);
}

/** Towers and crowns settle for 3 s (180 ticks) before the round starts, so a dropped crown has time to land. */
export const SETTLE_TICKS = 180;
export const CROWN_RADIUS_PX = 12;
/** Two strokes whose centre lines come closer than this overlap (strokes are 8 px thick) and are welded; touching at 8 px is not. */
export const WELD_OVERLAP_PX = 6;
/** A tap or tiny stroke still costs this much ink, so you cannot make free dots. */
export const MIN_STROKE_INK = 6;
/** Time limits. Build is hidden from the opponent; attack is simultaneous. Change here to tune pace. */
export const BUILD_SECONDS = 20;
/** Online: the server waits this much longer than BUILD_SECONDS, so a tower sent at the last second still arrives. Phones show only BUILD_SECONDS. */
export const BUILD_ALLOWANCE_MS = 2000;
export const ATTACK_SECONDS = 45;
export const ATTACK_TICKS = ATTACK_SECONDS * 60;

/** Shot limits, shared by the aim UI, the bot, and the server's validation. */
export const SHOT_ANGLE_MAX = 80; // whole degrees above horizontal, 0 to 80
export const SHOT_POWER_MIN = 10; // whole numbers, 10 to 100
export const SHOT_POWER_MAX = 100;
export const COOLDOWN_TICKS = 30; // between two shots from the same player (0.5 s)
/**
 * Multiplayer: a shot fired at tick T takes effect at T + INPUT_DELAY_TICKS on BOTH screens, so the opponent has time to
 * receive it. It must exceed the real network trip (shooter to server to opponent). PROVISIONAL: 12 ticks = 200 ms is a
 * placeholder until it is set from measurements (`npm run latency -w @inkfall/server`, DESIGN.md D29).
 */
export const INPUT_DELAY_TICKS = 12;

export function validateShot(angle: number, power: number): Check {
  if (!Number.isInteger(angle) || angle < 0 || angle > SHOT_ANGLE_MAX) return { ok: false, reason: "Bad angle." };
  if (!Number.isInteger(power) || power < SHOT_POWER_MIN || power > SHOT_POWER_MAX) return { ok: false, reason: "Bad power." };
  return { ok: true };
}

export interface RoundConfig {
  ink: number;
  ammo: number;
}
/** Rounds are just numbered. Each one gives more ink and ammo than the last. */
export const ROUNDS: readonly RoundConfig[] = [
  { ink: 1600, ammo: 5 },
  { ink: 2400, ammo: 5 },
  { ink: 3200, ammo: 6 },
];

/** Total ink in pixels. Each stroke costs its length, but never less than MIN_STROKE_INK. */
export function inkUsed(strokes: readonly (readonly Pt[])[]): number {
  let t = 0;
  for (const s of strokes) {
    let len = 0;
    for (let i = 1; i < s.length; i++) len += Math.hypot(s[i]![0] - s[i - 1]![0], s[i]![1] - s[i - 1]![1]);
    t += Math.max(len, MIN_STROKE_INK);
  }
  return t;
}

export type Check = { ok: true } | { ok: false; reason: string };

/** Static checks the server will also run on every submitted tower. */
export function validateLayout(layout: Layout, round: number, zones: readonly Zone[] = []): Check {
  const cfg = ROUNDS[round];
  if (!cfg) return { ok: false, reason: "Unknown round." };
  if (layout.strokes.length === 0) return { ok: false, reason: "Draw something first." };
  for (const s of layout.strokes) for (const p of s) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return { ok: false, reason: "Bad stroke data." };
    if (p[0] < ZONE.x0 || p[0] > ZONE.x1 || p[1] > ZONE.groundY) return { ok: false, reason: "Ink is outside the build zone." };
  }
  if (inkUsed(layout.strokes) > cfg.ink + 1e-6) return { ok: false, reason: "Too much ink." };
  const { x, y } = layout.crown;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: "Bad crown data." };
  if (x < ZONE.x0 || x > ZONE.x1) return { ok: false, reason: "Crown must be inside the build area." };
  if (y > ZONE.groundY - CROWN_RADIUS_PX) return { ok: false, reason: "Crown is under the ground." };
  if (inAnyZone(zones, x, y)) return { ok: false, reason: "The crown cannot start inside a red zone." };
  return { ok: true };
}
