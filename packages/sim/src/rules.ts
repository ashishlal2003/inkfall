import type { Pt } from "./strokes";
import type { Layout } from "./types";

/** Build zone, in build-screen pixels. Ground is at y = 360 (see world.ts). */
export const ZONE = { x0: 170, x1: 470, groundY: 360 } as const;
/** A crown must start above this line, and a crown below it for 2 s loses the round. */
export const MIN_CROWN_Y = 190;
export const MIN_CROWN_TICKS = 2 * 60;
export const SETTLE_TICKS = 60;
export const ATTACK_TICKS = 45 * 60;
export const SUPPORT_RADIUS_PX = 28;

export interface RoundConfig {
  mat: "Pencil" | "Ink" | "Stone";
  ink: number;
  ammo: number;
  shot: string;
}
export const ROUNDS: readonly RoundConfig[] = [
  { mat: "Pencil", ink: 900, ammo: 5, shot: "Pebble" },
  { mat: "Ink", ink: 1400, ammo: 5, shot: "Cannonball" },
  { mat: "Stone", ink: 1900, ammo: 6, shot: "Bomb" },
];

/** Total length of all strokes, in pixels. */
export function inkUsed(strokes: readonly (readonly Pt[])[]): number {
  let t = 0;
  for (const s of strokes) for (let i = 1; i < s.length; i++) t += Math.hypot(s[i]![0] - s[i - 1]![0], s[i]![1] - s[i - 1]![1]);
  return t;
}

/** True if some ink point lies below the crown and within SUPPORT_RADIUS_PX of it. */
export function crownSupported(strokes: readonly (readonly Pt[])[], x: number, y: number): boolean {
  for (const s of strokes) for (const p of s) {
    if (p[1] > y && Math.hypot(p[0] - x, p[1] - y) < SUPPORT_RADIUS_PX) return true;
  }
  return false;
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
  if (x < ZONE.x0 || x > ZONE.x1) return { ok: false, reason: "Crown must be inside the build zone." };
  if (y >= MIN_CROWN_Y) return { ok: false, reason: "Crown is too low. Put it above the dashed line." };
  if (!crownSupported(layout.strokes, x, y)) return { ok: false, reason: "Nothing under the crown. Put it right above your ink." };
  return { ok: true };
}
