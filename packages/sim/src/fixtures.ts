import type { Pt } from "./strokes";
import type { Layout, Shot } from "./types";

// A line from a to b sampled every ~10px with small deterministic wobble, like a hand-drawn stroke.
function line(a: Pt, b: Pt, seed: number): Pt[] {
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

/** Premade opponents for the solo sandbox, one per round. Each stays within that round's ink budget. */
export interface Opponent {
  name: string;
  blurb: string;
  layout: Layout;
}

export const OPPONENTS: readonly Opponent[] = [
  { name: "The Table", blurb: "Two tiers on legs. A friendly start.", layout: towerA },
  {
    name: "The Spire",
    blurb: "Tall and narrow with cross braces. The crown is dropped from above.",
    layout: {
      strokes: [
        line([280, 356], [400, 356], 11),
        line([300, 356], [300, 150], 12),
        line([380, 356], [380, 150], 13),
        line([300, 356], [380, 250], 14),
        line([380, 356], [300, 250], 15),
        line([290, 250], [390, 250], 16),
        line([285, 150], [395, 150], 17),
      ],
      crown: { x: 340, y: 90 },
    },
  },
  {
    name: "The Fortress",
    blurb: "A wall shields the tower, so you must lob shots over it.",
    layout: {
      strokes: [
        // the tower: wide base, braced legs, platform up top
        line([350, 356], [560, 356], 21),
        line([380, 356], [380, 170], 22),
        line([530, 356], [530, 170], 23),
        line([380, 356], [530, 263], 24),
        line([530, 356], [380, 263], 25),
        line([370, 263], [540, 263], 26),
        line([370, 170], [540, 170], 27),
        // the wall: a separate, hollow loop standing in front
        [[246, 356], [246, 226], [266, 226], [266, 356]],
      ],
      crown: { x: 455, y: 100 },
    },
  },
];
