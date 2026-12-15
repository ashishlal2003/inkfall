import { beforeAll, describe, expect, it } from "vitest";
import { cosDeg, inAnyZone, initSim, refereeRound, runReplay, shotsA, shotsB, simplify, sinDeg, towerA, verdictText, zonesForRound, type Layout, type Zone } from "../src";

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

describe("red zones", () => {
  const overlap = (a: Zone, b: Zone) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  it("same seed and round always give the same zones; the count grows by round", () => {
    for (const seed of [1, 42, 123456789, 4294967295]) {
      for (let r = 0; r < 3; r++) {
        expect(zonesForRound(seed, r)).toEqual(zonesForRound(seed, r));
        expect(zonesForRound(seed, r).length).toBe(r + 1);
      }
    }
  });
  it("zones stay inside the canvas, above the red line, never overlap, and leave 2 columns free", () => {
    for (let seed = 1; seed < 400; seed++) for (let r = 0; r < 3; r++) {
      const zs = zonesForRound(seed, r);
      for (const z of zs) { expect(z.x0).toBeGreaterThanOrEqual(0); expect(z.x1).toBeLessThanOrEqual(640); expect(z.y0).toBeGreaterThanOrEqual(30); expect(z.y1).toBeLessThan(MIN_CROWN_Y); }
      for (let i = 0; i < zs.length; i++) for (let j = i + 1; j < zs.length; j++) expect(overlap(zs[i]!, zs[j]!)).toBe(false);
      const cols = new Set(zs.map((z) => Math.floor(((z.x0 + z.x1) / 2) / 128)));
      expect(cols.size).toBe(zs.length);
    }
  });
  it("avoid points are kept clear of every zone", () => {
    const crown = { x: 320, y: 120 };
    for (let seed = 1; seed < 200; seed++) for (let r = 0; r < 3; r++) expect(inAnyZone(zonesForRound(seed, r, [crown]), crown.x, crown.y)).toBe(false);
  });
  it("validateLayout rejects a crown that starts inside a zone", () => {
    const z: Zone = { x0: 100, y0: 50, x1: 200, y1: 120 };
    expect(validateLayout({ strokes: towerA.strokes, crown: { x: 150, y: 80 } }, 0, [z]).ok).toBe(false);
    expect(validateLayout({ strokes: towerA.strokes, crown: { x: 300, y: 80 } }, 0, [z]).ok).toBe(true);
  });
  it("a crown resting inside a zone loses after 2 s, and a zone elsewhere changes nothing", () => {
    // a tall post whose crown rests at about y = 100
    const layout: Layout = { strokes: [[[320, 356], [320, 140]]], crown: { x: 320, y: 120 } };
    const inside = new Sim(layout, [{ x0: 290, y0: 60, x1: 350, y1: 160 }]);
    inside.settle(); inside.beginAttack();
    for (let i = 0; i < 119 && inside.crownFellAtTick === null; i++) inside.step();
    expect(inside.crownFellAtTick).toBeNull();
    for (let i = 0; i < 10 && inside.crownFellAtTick === null; i++) inside.step();
    expect(inside.crownFellReason).toBe("zone");
    inside.free();
    const away = new Sim(layout, [{ x0: 500, y0: 60, x1: 560, y1: 160 }]);
    away.settle(); away.beginAttack();
    for (let i = 0; i < 300; i++) away.step();
    expect(away.crownFellAtTick).toBeNull();
    away.free();
  });
  it("zones do not change the physics: same hash with and without", () => {
    const a = runReplay(towerA, shotsA, 600);
    const b = runReplay(towerA, shotsA, 600, [{ x0: 500, y0: 60, x1: 560, y1: 160 }]);
    expect(b.finalHash).toBe(a.finalHash);
  });
});

describe("separate bodies for strokes that only rest on each other", () => {
  const run = (l: Layout) => { const s = new Sim(l); s.settle(); s.beginAttack(); for (let i = 0; i < 600; i++) s.step(); const ok = s.crownFellAtTick === null; s.free(); return ok; };
  const posts: [number, number][][] = [[[250, 356], [250, 150]], [[390, 356], [390, 150]]];
  it("a plank 3 px or 25 px above two posts drops onto them and holds", () => {
    expect(run({ strokes: [...posts, [[240, 139], [400, 139]]], crown: { x: 320, y: 118 } })).toBe(true);
    expect(run({ strokes: [...posts, [[240, 125], [400, 125]]], crown: { x: 320, y: 105 } })).toBe(true);
  });
  it("overlapping and crossing strokes still hold (they are welded, not shoved apart)", () => {
    expect(run({ strokes: [...posts, [[240, 152], [400, 152]]], crown: { x: 320, y: 130 } })).toBe(true);
    expect(run({ strokes: [...posts, [[250, 350], [390, 160]], [[390, 350], [250, 160]], [[240, 152], [400, 152]]], crown: { x: 320, y: 130 } })).toBe(true);
  });
});

describe("referee", () => {
  const stable = (crownY: number) => ({ strokes: [[[320, 356], [320, crownY + 20]] as [number, number][]], crown: { x: 320, y: crownY } });
  const tall = stable(100), short = stable(150);
  const base = { zones: [] as Zone[], ammo: 5 };

  it("with no shots, time-out gives it to the higher crown, and equal heights is a draw", () => {
    const hi = refereeRound({ ...base, layouts: [tall, short], shots: [[], []] })!;
    expect(hi).toMatchObject({ winner: 0, kind: "timeout", endTick: 2700 });
    const lo = refereeRound({ ...base, layouts: [short, tall], shots: [[], []] })!;
    expect(lo.winner).toBe(1);
    expect(refereeRound({ ...base, layouts: [tall, tall], shots: [[], []] })!.winner).toBe("draw");
  });
  it("a shot that topples the tower loses it the round, and the fall tick matches the single-tower replay", () => {
    const v = refereeRound({ ...base, layouts: [towerA, tall], shots: [[], shotsA] })!;
    expect(v).toMatchObject({ winner: 1, kind: "fall" });
    expect(v.fell).toEqual(["ground", null]);
    expect(v.endTick).toBe(runReplay(towerA, shotsA).crownFellAtTick! + 1);
  });
  it("shots fired by a seat land on the OTHER seat's tower, never their own", () => {
    const v = refereeRound({ ...base, layouts: [towerA, tall], shots: [shotsA, []] })!;
    expect(v.winner).not.toBe(1); // seat 0 fired at seat 1's tall post, so towerA stays untouched
    expect(v.fell[0]).toBeNull();
  });
  it("both crowns falling on the same tick is a draw", () => {
    const lowCrown = { strokes: [[[200, 356], [440, 356]] as [number, number][]], crown: { x: 320, y: 340 } };
    const v = refereeRound({ ...base, layouts: [lowCrown, lowCrown], shots: [[], []] })!;
    expect(v).toMatchObject({ winner: "draw", kind: "fall", fell: ["low", "low"] });
    expect(verdictText(v, 0)).toBe("Your crown stayed below the red line for 2 seconds. Their crown stayed below the red line for 2 seconds.");
  });
  it("a crown resting in a red zone loses, and the text says so from each player's side", () => {
    const zones = [{ x0: 280, y0: 60, x1: 360, y1: 130 }];
    const v = refereeRound({ ...base, zones, layouts: [tall, short], shots: [[], []] })!;
    expect(v).toMatchObject({ winner: 1, kind: "fall", fell: ["zone", null] });
    expect(verdictText(v, 0)).toBe("Your crown stayed in a red zone for 2 seconds.");
    expect(verdictText(v, 1)).toBe("Their crown stayed in a red zone for 2 seconds.");
  });
  it("once everyone is out of shots and still for 1 s, it is a tie, well before the time-out", () => {
    const weak = (tick: number) => ({ tick, angle: 3, power: 20 });
    const v = refereeRound({ ...base, ammo: 1, layouts: [tall, tall], shots: [[weak(10)], [weak(10)]] })!;
    expect(v).toMatchObject({ winner: "tie", kind: "stalemate" });
    expect(v.endTick).toBeLessThan(1000);
  });
  it("untilTick answers 'is it over by then?': null while the round is still going", () => {
    const input = { ...base, layouts: [towerA, tall] as const, shots: [[], shotsA] as const };
    expect(refereeRound(input, 100)).toBeNull();
    expect(refereeRound(input, 230)).toMatchObject({ winner: 1, kind: "fall" });
    expect(refereeRound({ ...base, layouts: [tall, short], shots: [[], []] }, 2000)).toBeNull();
  });
  it("is deterministic: same input, same verdict", () => {
    const input = { ...base, layouts: [towerA, tall] as const, shots: [[], shotsA] as const };
    expect(refereeRound(input)).toEqual(refereeRound(input));
  });
});
