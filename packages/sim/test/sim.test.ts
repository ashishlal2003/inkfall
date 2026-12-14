import { beforeAll, describe, expect, it } from "vitest";
import { cosDeg, initSim, runReplay, shotsA, shotsB, simplify, sinDeg, towerA } from "../src";

beforeAll(async () => { await initSim(); });

describe("deterministic trig", () => {
  it("is close to Math.sin/cos", () => {
    for (let d = -720; d <= 720; d++) {
      expect(Math.abs(sinDeg(d) - Math.sin((d * Math.PI) / 180))).toBeLessThan(1e-9);
      expect(Math.abs(cosDeg(d) - Math.cos((d * Math.PI) / 180))).toBeLessThan(1e-9);
    }
  });
});

describe("simplify", () => {
  it("drops points on a straight line and keeps corners", () => {
    const out = simplify([[0, 0], [5, 0.2], [10, 0], [10, 10]], 1);
    expect(out).toEqual([[0, 0], [10, 0], [10, 10]]);
  });
});

describe("replay", () => {
  it("gives identical hashes on repeated runs", () => {
    const a = runReplay(towerA, shotsA);
    const b = runReplay(towerA, shotsA);
    expect(b.finalHash).toBe(a.finalHash);
    expect(b.checkpoints).toEqual(a.checkpoints);
    expect(a.checkpoints).toHaveLength(45);
  });

  it("changes when a shot changes", () => {
    const a = runReplay(towerA, shotsA);
    const b = runReplay(towerA, [...shotsA.slice(0, 4), { tick: 600, angle: 11, power: 100 }]);
    expect(b.finalHash).not.toBe(a.finalHash);
  });

  it("an untouched tower stands for 45 s", () => {
    const r = runReplay(towerA, []);
    expect(r.crownFellAtTick).toBeNull();
  });

  it("the collapse log topples the crown and the survival log does not", () => {
    expect(runReplay(towerA, shotsA).crownFellAtTick).not.toBeNull();
    expect(runReplay(towerA, shotsB).crownFellAtTick).toBeNull();
  });
});

import { inkUsed, MIN_STROKE_INK, ROUNDS, settleCheck, validateLayout, ZONE } from "../src";

describe("rules", () => {
  it("towerA passes validation and settling in round 3 (enough ink)", () => {
    expect(validateLayout(towerA, 2).ok).toBe(true);
    expect(settleCheck(towerA, 2).ok).toBe(true);
  });
  it("rejects too much ink", () => {
    const budget = ROUNDS[0]!.ink;
    const zig: [number, number][] = [];
    for (let i = 0; i < 20; i++) zig.push([i % 2 ? 600 : 100, 300 + i]);
    const extra = { ...towerA, strokes: [...towerA.strokes, zig] };
    expect(inkUsed(towerA.strokes)).toBeLessThan(budget);
    expect(inkUsed(extra.strokes)).toBeGreaterThan(budget);
    expect(validateLayout(towerA, 0).ok).toBe(true);
    expect(validateLayout(extra, 0).ok).toBe(false);
  });
  it("a tap costs ink, so dots are not free", () => {
    expect(inkUsed([[[300, 300]]])).toBe(MIN_STROKE_INK);
  });
  it("rejects ink or crown outside the build area", () => {
    expect(validateLayout({ strokes: [[[ZONE.x0 - 5, 300], [ZONE.x0 + 20, 300]]], crown: { x: 200, y: 150 } }, 2).ok).toBe(false);
    expect(validateLayout({ ...towerA, crown: { x: ZONE.x1 + 5, y: 100 } }, 2).ok).toBe(false);
    expect(validateLayout({ ...towerA, crown: { x: 320, y: 355 } }, 2).ok).toBe(false);
  });
  it("a crown dropped from high in the air lands on the tower", () => {
    expect(settleCheck({ ...towerA, crown: { x: 320, y: 40 } }, 2).ok).toBe(true);
  });
  it("a crown placed beside the tower falls to the ground and is rejected", () => {
    expect(settleCheck({ ...towerA, crown: { x: 580, y: 100 } }, 2).ok).toBe(false);
  });
  it("rejects a crown that slides off a tilted stick", () => {
    const stick = { strokes: [[[300, 358], [330, 200]] as [number, number][]], crown: { x: 331, y: 180 } };
    expect(validateLayout(stick, 2).ok).toBe(true);
    expect(settleCheck(stick, 2).ok).toBe(false);
  });
});
