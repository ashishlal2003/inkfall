import type { Pt } from "./strokes";

/** Coordinates are build-screen pixels: x right, y down, ground at y = GROUND_Y. */
export interface Layout {
  strokes: Pt[][];
  crown: { x: number; y: number };
}

/** angle: integer degrees above horizontal. power: integer 0..100. */
export interface Shot {
  tick: number;
  angle: number;
  power: number;
}

export interface ReplayResult {
  /** Hash of the whole run (every tick folded in). */
  finalHash: string;
  /** Running hash sampled once per simulated second, to locate where runs diverge. */
  checkpoints: string[];
  /** Tick at which the crown touched the ground, or null if it never did. */
  crownFellAtTick: number | null;
  ticks: number;
}
