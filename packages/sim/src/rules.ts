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
/** Towers and crowns settle for 3 s (180 ticks) before the round starts, so a dropped crown has time to land. */
export const SETTLE_TICKS = 180;
export const CROWN_RADIUS_PX = 12;
/** A tap or tiny stroke still costs this much ink, so you cannot make free dots. */
export const MIN_STROKE_INK = 6;
/** Time limits. Build is hidden from the opponent; attack is simultaneous. Change here to tune pace. */
export const BUILD_SECONDS = 75;
export const ATTACK_SECONDS = 45;
export const ATTACK_TICKS = ATTACK_SECONDS * 60;

export interface RoundConfig {
  mat: "Pencil" | "Ink" | "Stone";
  ink: number;
  ammo: number;
  shot: string;
}
export const ROUNDS: readonly RoundConfig[] = [
  { mat: "Pencil", ink: 1600, ammo: 5, shot: "Pebble" },
  { mat: "Ink", ink: 2400, ammo: 5, shot: "Cannonball" },
  { mat: "Stone", ink: 3200, ammo: 6, shot: "Bomb" },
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
export function validateLayout(layout: Layout, round: number): Check {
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
  return { ok: true };
}
