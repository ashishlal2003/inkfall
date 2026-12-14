import type { Pt } from "./strokes";
import type { Layout, Shot } from "./types";

// A line from a to b sampled every ~10px with small deterministic wobble, like a hand-drawn stroke.
export function line(a: Pt, b: Pt, seed: number): Pt[] {
  const n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10));
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const wob = i === 0 || i === n ? 0 : ((i * 7 + seed) % 3) - 1;
    out.push([a[0] + ((b[0] - a[0]) * i) / n + wob * 0.4, a[1] + ((b[1] - a[1]) * i) / n + wob * 0.4]);
  }
  return out;
}

/** A two-tier tower with a crown on top. Pixel coordinates, ground at y = 360. */
export const towerA: Layout = {
  strokes: [
    line([200, 356], [440, 356], 1),
    line([250, 356], [250, 252], 2),
    line([390, 356], [390, 252], 3),
    line([230, 252], [410, 252], 4),
    line([300, 252], [300, 164], 5),
    line([340, 252], [340, 164], 6),
    line([285, 164], [355, 164], 7),
  ],
  crown: { x: 320, y: 146 },
};

/** Collapse log: four quick shots topple the crown, then the tower keeps tumbling. Chaotic, so a strict determinism test. */
export const shotsA: Shot[] = [
  { tick: 60, angle: 15, power: 100 },
  { tick: 120, angle: 15, power: 100 },
  { tick: 180, angle: 15, power: 100 },
  { tick: 240, angle: 15, power: 100 },
  { tick: 600, angle: 10, power: 100 },
];

/** Survival log: shots that mostly miss or glance off. The tower should stand for the full 45 s. */
export const shotsB: Shot[] = [
  { tick: 90, angle: 3, power: 50 },
  { tick: 600, angle: 6, power: 50 },
];

export const FIXTURES = [
  { name: "collapse", layout: towerA, shots: shotsA },
  { name: "survival", layout: towerA, shots: shotsB },
] as const;
