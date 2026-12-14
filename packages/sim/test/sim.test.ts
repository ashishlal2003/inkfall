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
