import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { COOLDOWN_TICKS, INPUT_DELAY_TICKS, ROUNDS, TICK_RATE } from "@inkfall/sim";
import { buildServer, type InkfallServer } from "../src/app";
import { CLOCK_SLOP_TICKS } from "../src/match";

let srv: InkfallServer;
let port: number;
const sockets: WebSocket[] = [];
afterEach(async () => { for (const w of sockets.splice(0)) w.terminate(); await srv?.close(); });

/** A clock the test moves by hand, so ticks can be stepped without waiting. */
let clock = 1_000_000;
const tickMs = 1000 / TICK_RATE;

async function player(name: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  sockets.push(ws);
  const log: any[] = [];
  const waiters: { type: string; res: (m: any) => void }[] = [];
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    const i = waiters.findIndex((w) => w.type === m.t);
    if (i >= 0) waiters.splice(i, 1)[0]!.res(m); else log.push(m);
  });
  await new Promise<void>((res) => ws.on("open", () => res()));
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  const next = (type: string, ms = 2000) => new Promise<any>((res, rej) => {
    const i = log.findIndex((m) => m.t === type);
    if (i >= 0) return res(log.splice(i, 1)[0]);
    waiters.push({ type, res });
    setTimeout(() => rej(new Error(`${name}: timeout waiting for ${type}`)), ms);
  });
  /** True if nothing of this type arrives within ms. */
  const silent = async (type: string, ms = 120) => { await new Promise((r) => setTimeout(r, ms)); return !log.some((m) => m.t === type); };
  send({ t: "hello", name }); await next("welcome");
  return { send, next, log, silent };
}
type P = Awaited<ReturnType<typeof player>>;

const TOWER = { strokes: [[[200, 356], [440, 356]]], crown: { x: 320, y: 340 } };

/** Two players in the attack phase; the fake clock sits at attack tick 0. */
async function inAttack(nextRoundMs = 5000): Promise<[P, P]> {
  clock = 1_000_000;
  srv = await buildServer({ now: () => clock, seed: () => 1, match: { buildMs: 5000, revealMs: 80, attackMs: 20_000, nextRoundMs, graceMs: 5000 } });
  port = await srv.listen(0, "127.0.0.1");
  const a = await player("Ann"), b = await player("Bob");
  a.send({ t: "queue" }); await a.next("queued"); b.send({ t: "queue" });
  await a.next("round_start"); await b.next("round_start");
  a.send({ t: "layout", ...TOWER }); b.send({ t: "layout", ...TOWER });
  const rev = await a.next("reveal"); await b.next("reveal");
  clock = rev.attackStartsAt; // tick 0
  await new Promise((r) => setTimeout(r, 150)); // let the reveal timer move the match into the attack phase
  return [a, b];
}
const match = () => [...srv.matches][0]!;
const at = (tick: number) => { clock = match()["attackStartAt" as keyof object] as unknown as number + tick * tickMs; };

describe("shot relay", () => {
  it("passes an accepted shot to the opponent unchanged, and does not echo it back to the shooter", async () => {
    const [a, b] = await inAttack();
    at(40);
    a.send({ t: "shot", tick: 40 + INPUT_DELAY_TICKS, angle: 12, power: 80 });
    expect(await b.next("shot")).toEqual({ t: "shot", tick: 40 + INPUT_DELAY_TICKS, angle: 12, power: 80 });
    expect(await a.silent("shot")).toBe(true);
    expect(await a.silent("shot_rejected")).toBe(true);
    expect(match().shotsOf(0)).toEqual([{ tick: 52, angle: 12, power: 80 }]); // stored for the referee
    expect(match().shotsOf(1)).toEqual([]);
  });
  it("relays in both directions", async () => {
    const [a, b] = await inAttack();
    at(10);
    b.send({ t: "shot", tick: 22, angle: 5, power: 50 });
    expect((await a.next("shot")).angle).toBe(5);
    expect(match().shotsOf(1).length).toBe(1);
  });
});

describe("shot timing (the input delay)", () => {
  it("rejects a shot whose tick has already passed by the server clock: the opponent's screen would be past it", async () => {
    const [a, b] = await inAttack();
    at(100);
    a.send({ t: "shot", tick: 99, angle: 12, power: 80 });
    expect(await a.next("shot_rejected")).toMatchObject({ reason: "late", tick: 99 });
    expect(await b.silent("shot")).toBe(true);
    expect(match().shotsOf(0)).toEqual([]);
  });
  it("accepts a shot for exactly the current tick, and the edge of the allowed lead", async () => {
    const [a, b] = await inAttack();
    at(100);
    a.send({ t: "shot", tick: 100, angle: 12, power: 80 });
    await b.next("shot");
    at(200);
    a.send({ t: "shot", tick: 200 + INPUT_DELAY_TICKS + CLOCK_SLOP_TICKS, angle: 12, power: 80 });
    await b.next("shot");
  });
  it("rejects a shot scheduled further ahead than the delay plus clock slop", async () => {
    const [a, b] = await inAttack();
    at(100);
    a.send({ t: "shot", tick: 100 + INPUT_DELAY_TICKS + CLOCK_SLOP_TICKS + 1, angle: 12, power: 80 });
    expect((await a.next("shot_rejected")).reason).toBe("too_early");
    expect(await b.silent("shot")).toBe(true);
  });
});

describe("shot rules", () => {
  it("enforces the cooldown between a player's shots, counted in ticks", async () => {
    const [a, b] = await inAttack();
    at(100);
    a.send({ t: "shot", tick: 100, angle: 12, power: 80 }); await b.next("shot");
    a.send({ t: "shot", tick: 100 + COOLDOWN_TICKS - 1, angle: 12, power: 80 });
    expect((await a.next("shot_rejected")).reason).toBe("cooldown");
    at(100 + COOLDOWN_TICKS);
    a.send({ t: "shot", tick: 100 + COOLDOWN_TICKS, angle: 12, power: 80 });
    await b.next("shot");
  });
  it("the other player's shots do not use up your cooldown", async () => {
    const [a, b] = await inAttack();
    at(100);
    a.send({ t: "shot", tick: 100, angle: 12, power: 80 }); await b.next("shot");
    b.send({ t: "shot", tick: 101, angle: 12, power: 80 }); await a.next("shot");
  });
  it("allows exactly the round's ammo, then refuses", async () => {
    const [a, b] = await inAttack();
    const ammo = ROUNDS[0]!.ammo;
    for (let k = 0; k < ammo; k++) {
      const t = k * COOLDOWN_TICKS;
      at(t);
      a.send({ t: "shot", tick: t, angle: 10, power: 60 });
      await b.next("shot");
    }
    at(ammo * COOLDOWN_TICKS);
    a.send({ t: "shot", tick: ammo * COOLDOWN_TICKS, angle: 10, power: 60 });
    expect((await a.next("shot_rejected")).reason).toBe("no_ammo");
    expect(match().shotsOf(0).length).toBe(ammo);
  });
  it("rejects angles and powers outside the rules, and non-whole numbers", async () => {
    const [a, b] = await inAttack();
    at(50);
    for (const bad of [{ angle: 81, power: 50 }, { angle: -1, power: 50 }, { angle: 12.5, power: 50 }, { angle: 12, power: 9 }, { angle: 12, power: 101 }, { angle: 12, power: 50.5 }]) {
      a.send({ t: "shot", tick: 50, ...bad });
      expect((await a.next("shot_rejected")).reason).toBe("bad_shot");
    }
    a.send({ t: "shot", tick: 50.5, angle: 12, power: 50 });
    expect((await a.next("shot_rejected")).reason).toBe("bad_shot");
    expect(await b.silent("shot")).toBe(true);
  });
  it("rejects a shot while building, and from someone who is not in a match", async () => {
    clock = 1_000_000;
    srv = await buildServer({ now: () => clock, match: { buildMs: 5000, revealMs: 80, attackMs: 5000, nextRoundMs: 100, graceMs: 5000 } });
    port = await srv.listen(0, "127.0.0.1");
    const a = await player("Ann"), b = await player("Bob"), lone = await player("Lone");
    lone.send({ t: "shot", tick: 5, angle: 12, power: 50 });
    expect((await lone.next("error")).code).toBe("not_in_match");
    a.send({ t: "queue" }); await a.next("queued"); b.send({ t: "queue" });
    await a.next("round_start");
    a.send({ t: "shot", tick: 5, angle: 12, power: 50 });
    expect((await a.next("shot_rejected")).reason).toBe("not_attacking");
  });
  it("starts every round with an empty shot list", async () => {
    const [a] = await inAttack(100);
    at(10);
    a.send({ t: "shot", tick: 10, angle: 12, power: 80 });
    await new Promise((r) => setTimeout(r, 40));
    expect(match().shotsOf(0).length).toBe(1);
    match().endRound("tie", "test");
    expect((await a.next("round_start")).round).toBe(1);
    expect(match().shotsOf(0)).toEqual([]);
  });
});
