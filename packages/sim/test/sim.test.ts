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

import { inkUsed, MIN_STROKE_INK, MIN_CROWN_Y, pickSoloOpponents, ROUNDS, Sim, TOWER_BANK, validateLayout, ZONE } from "../src";

describe("rules", () => {
  it("towerA passes validation", () => {
    expect(validateLayout(towerA, 2).ok).toBe(true);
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
});

describe("settling (the crown may be placed anywhere)", () => {
  const settled = (crown: { x: number; y: number }) => {
    const sim = new Sim({ ...towerA, crown });
    sim.settle();
    const y = sim.snapshot().crown.y;
    sim.step();
    const fell = sim.crownFellAtTick;
    sim.free();
    return { y, fell };
  };
  it("a crown dropped from high in the air lands on the tower and stays up", () => {
    const r = settled({ x: 320, y: 40 });
    expect(r.y).toBeLessThan(MIN_CROWN_Y);
    expect(r.fell).toBeNull();
  });
  it("a crown placed beside the tower lands on the ground and loses at attack tick 0", () => {
    const r = settled({ x: 580, y: 100 });
    expect(r.fell).toBe(0);
  });
});

describe("solo tower bank", () => {
  it("has at least 3 towers in every tier", () => {
    for (const tier of [0, 1, 2]) expect(TOWER_BANK.filter((t) => t.tier === tier).length).toBeGreaterThanOrEqual(3);
  });
  it("picks exactly one tower per tier, from that tier", () => {
    for (const r of [0, 0.34, 0.99]) {
      const picked = pickSoloOpponents(() => r);
      expect(picked.map((t) => t.tier)).toEqual([0, 1, 2]);
    }
  });
  TOWER_BANK.forEach((t) => {
    it(`${t.name} (tier ${t.tier}) is valid, stands for 45 s untouched, and keeps its crown above the line`, () => {
      expect(validateLayout(t.layout, t.tier).ok).toBe(true);
      const sim = new Sim(t.layout);
      sim.settle();
      expect(sim.snapshot().crown.y).toBeLessThan(MIN_CROWN_Y);
      for (let i = 0; i < 45 * 60; i++) sim.step();
      expect(sim.crownFellAtTick).toBeNull();
      sim.free();
    });
    it(`${t.name} can be knocked down by some shot angle`, () => {
      const angles = [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45, 48];
      const wins = angles.filter((angle) => {
        const shots = [0, 1, 2, 3, 4].map((k) => ({ tick: 30 + k * 40, angle, power: 100 }));
        return runReplay(t.layout, shots).crownFellAtTick !== null;
      });
      expect(wins.length).toBeGreaterThan(0);
    });
  });
});

describe("quiet detection (used to tie a round when both sides are out of shots)", () => {
  it("an untouched settled tower is quiet", () => {
    const sim = new Sim(towerA);
    sim.settle();
    expect(sim.isQuiet()).toBe(true);
    sim.free();
  });
  it("is not quiet while a shot is flying, and is quiet again once everything has stopped", () => {
    const sim = new Sim(towerA);
    sim.settle();
    sim.addShot(3, 50); // a weak shot that bounces off the tower
    sim.step();
    expect(sim.isQuiet()).toBe(false);
    let quietAt = -1;
    for (let i = 0; i < 45 * 60 && quietAt < 0; i++) { sim.step(); if (sim.isQuiet()) quietAt = i; }
    expect(quietAt).toBeGreaterThan(0);
    sim.free();
  });
  it("a shot that misses everything is finished once it passes the right edge", () => {
    const sim = new Sim(towerA);
    sim.settle();
    sim.addShot(35, 100); // flies far over the tower
    let quietAt = -1;
    for (let i = 0; i < 45 * 60 && quietAt < 0; i++) { sim.step(); if (sim.isQuiet()) quietAt = i; }
    expect(quietAt).toBeGreaterThan(0);
    sim.free();
  });
});
