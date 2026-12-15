import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { inAnyZone, ROUNDS, TICK_RATE, zonesForRound } from "@inkfall/sim";
import { buildServer, type InkfallServer } from "../src/app";

let srv: InkfallServer;
let port: number;
const sockets: WebSocket[] = [];
afterEach(async () => { for (const w of sockets.splice(0)) w.terminate(); await srv?.close(); });

let clock = 1_000_000;
const tickMs = 1000 / TICK_RATE;

/** Opens a connection and says hello. Pass the guest id to come back as the same player. */
async function connect(name: string, guestId?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  sockets.push(ws);
  const log: any[] = [];
  const waiters: { type: string; res: (m: any) => void }[] = [];
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    const i = waiters.findIndex((w) => w.type === m.t);
    if (i >= 0) waiters.splice(i, 1)[0]!.res(m); else log.push(m);
  });
  const closed = new Promise<number>((res) => ws.on("close", (c) => res(c)));
  await new Promise<void>((res) => ws.on("open", () => res()));
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  const next = (type: string, ms = 2500) => new Promise<any>((res, rej) => {
    const i = log.findIndex((m) => m.t === type);
    if (i >= 0) return res(log.splice(i, 1)[0]);
    waiters.push({ type, res });
    setTimeout(() => rej(new Error(`${name}: timeout waiting for ${type}; log [${log.map((m) => m.t)}]`)), ms);
  });
  const silent = async (type: string, ms = 150) => { await new Promise((r) => setTimeout(r, ms)); return !log.some((m) => m.t === type); };
  send({ t: "hello", name, ...(guestId ? { guestId } : {}) });
  const welcome = await next("welcome");
  return { ws, send, next, silent, log, closed, guestId: welcome.guestId as string };
}
type P = Awaited<ReturnType<typeof connect>>;

const tower = (crownY: number, x = 320) => ({ strokes: [[[x, 356], [x, crownY + 20]]], crown: { x, y: crownY } });
const A_TOWER = tower(100, 300), B_TOWER = tower(150, 340);
const LOW = { strokes: [[[200, 356], [440, 356]]], crown: { x: 320, y: 340 } };

function seedFor(...crowns: { x: number; y: number }[]) {
  for (let s = 1; s < 1000; s++) if (crowns.every((c) => !inAnyZone(zonesForRound(s, 0), c.x, c.y))) return s;
  throw new Error("no seed");
}

async function start(l0: any, l1: any, nextRoundMs = 100): Promise<[P, P]> {
  clock = 1_000_000;
  srv = await buildServer({
    now: () => clock, seed: () => seedFor(l0.crown, l1.crown),
    match: { buildMs: 5000, revealMs: 80, attackMs: 20_000, nextRoundMs, graceMs: 400, endSlackMs: 50 },
  });
  port = await srv.listen(0, "127.0.0.1");
  const a = await connect("Ann"), b = await connect("Bob");
  a.send({ t: "queue" }); await a.next("queued"); b.send({ t: "queue" });
  await a.next("round_start"); await b.next("round_start");
  return [a, b];
}
const match = () => [...srv.matches][0]!;
const at = (tick: number) => { clock = (match() as any).attackStartAt + tick * tickMs; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("rejoining a running match", () => {
  it("during the build: gets the build state back, including its own submitted tower, and the grace countdown stops", async () => {
    const [a, b] = await start(A_TOWER, B_TOWER);
    a.send({ t: "layout", ...A_TOWER }); await b.next("opponent_ready");
    a.ws.terminate();
    expect((await b.next("opponent_status")).connected).toBe(false);
    const a2 = await connect("Ann", a.guestId);
    const r = await a2.next("resume");
    expect(r).toMatchObject({ phase: "build", round: 0, score: { you: 0, opp: 0 }, ink: ROUNDS[0]!.ink, ammo: ROUNDS[0]!.ammo, opponent: { name: "Bob" }, opponentReady: false, opponentLayout: null, nextRoundAt: null });
    expect(r.myLayout).toEqual(A_TOWER);
    expect(r.buildDeadline).toBeGreaterThan(0);
    expect(await b.next("opponent_status")).toMatchObject({ connected: true, graceUntil: null });
    await wait(600); // longer than the 400 ms grace
    expect(srv.matches.size).toBe(1);
    expect(b.log.some((m) => m.t === "match_over")).toBe(false);
  });
  it("tells a player who returns whether the opponent is already done, without showing the opponent's tower", async () => {
    const [a, b] = await start(A_TOWER, B_TOWER);
    b.send({ t: "layout", ...B_TOWER }); await a.next("opponent_ready");
    a.ws.terminate(); await b.next("opponent_status");
    const a2 = await connect("Ann", a.guestId);
    const r = await a2.next("resume");
    expect(r.opponentReady).toBe(true);
    expect(r.opponentLayout).toBeNull();
    expect(JSON.stringify(r)).not.toContain(JSON.stringify(B_TOWER.strokes));
  });
  it("during the attack: gets both towers, the start time, and every shot so far, split into mine and theirs", async () => {
    const [a, b] = await start(A_TOWER, B_TOWER);
    a.send({ t: "layout", ...A_TOWER }); b.send({ t: "layout", ...B_TOWER });
    const rev = await a.next("reveal"); await b.next("reveal");
    clock = rev.attackStartsAt; await wait(150);
    at(20); b.send({ t: "shot", tick: 20, angle: 10, power: 70 }); await a.next("shot");
    at(30); a.send({ t: "shot", tick: 30, angle: 15, power: 90 }); await b.next("shot");
    at(70); b.send({ t: "shot", tick: 70, angle: 12, power: 60 }); await a.next("shot");
    a.ws.terminate(); await b.next("opponent_status");
    const a2 = await connect("Ann", a.guestId);
    const r = await a2.next("resume");
    expect(r.phase).toBe("attack");
    expect(r.attackStartsAt).toBe(rev.attackStartsAt);
    expect(r.myLayout).toEqual(A_TOWER);
    expect(r.opponentLayout).toEqual(B_TOWER);
    expect(r.shots.mine).toEqual([{ tick: 30, angle: 15, power: 90 }]);
    expect(r.shots.theirs).toEqual([{ tick: 20, angle: 10, power: 70 }, { tick: 70, angle: 12, power: 60 }]);
    // and the rejoined player can keep playing
    at(110); a2.send({ t: "shot", tick: 110, angle: 15, power: 90 });
    expect((await b.next("shot")).tick).toBe(110);
  });
  it("between rounds: gets the score and when the next round starts", async () => {
    const [a, b] = await start(LOW, LOW, 600);
    a.send({ t: "layout", ...LOW }); b.send({ t: "layout", ...LOW });
    const rev = await a.next("reveal"); await b.next("reveal");
    clock = rev.attackStartsAt; await wait(150);
    at(125); a.send({ t: "claim", tick: 121 });
    await a.next("round_result"); await b.next("round_result");
    a.ws.terminate(); await b.next("opponent_status");
    const a2 = await connect("Ann", a.guestId);
    const r = await a2.next("resume");
    expect(r).toMatchObject({ phase: "between", round: 0, score: { you: 0, opp: 0 }, myLayout: expect.anything() });
    expect(r.nextRoundAt).toBeGreaterThan(0);
  });
  it("coming back after the grace period is too late: the match is already forfeited and nothing is resumed", async () => {
    const [a, b] = await start(A_TOWER, B_TOWER);
    a.ws.terminate(); await b.next("opponent_status");
    expect((await b.next("match_over")).winner).toBe("you");
    const a2 = await connect("Ann", a.guestId);
    expect(await a2.silent("resume")).toBe(true);
  });
  it("a missed build deadline still costs the round while away: the clock never paused", async () => {
    clock = 1_000_000;
    srv = await buildServer({ now: () => clock, match: { buildMs: 250, revealMs: 80, attackMs: 5000, nextRoundMs: 5000, graceMs: 5000, endSlackMs: 50 } });
    port = await srv.listen(0, "127.0.0.1");
    const a = await connect("Ann"), b = await connect("Bob");
    a.send({ t: "queue" }); await a.next("queued"); b.send({ t: "queue" });
    await a.next("round_start");
    b.send({ t: "layout", ...B_TOWER });
    a.ws.terminate(); await b.next("opponent_status");
    const r = await b.next("round_result");
    expect(r).toMatchObject({ winner: "you", score: { you: 1, opp: 0 } });
  });
});

describe("other ways of reconnecting", () => {
  it("a newer connection from the same player takes over with no 'disconnected' news for the opponent", async () => {
    const [a, b] = await start(A_TOWER, B_TOWER);
    const a2 = await connect("Ann", a.guestId);
    expect(await a.closed).toBe(4000);
    expect((await a2.next("resume")).phase).toBe("build");
    expect(await b.silent("opponent_status", 200)).toBe(true);
  });
  it("a guest who is not in a match gets a welcome and nothing else", async () => {
    clock = 1_000_000;
    srv = await buildServer({ now: () => clock });
    port = await srv.listen(0, "127.0.0.1");
    const x = await connect("Xia");
    const x2 = await connect("Xia", x.guestId);
    expect(await x2.silent("resume")).toBe(true);
  });
  it("only the holder of the guest id can take a seat", async () => {
    const [a, b] = await start(A_TOWER, B_TOWER);
    const stranger = await connect("Eve"); // new random id
    expect(await stranger.silent("resume")).toBe(true);
    expect(stranger.guestId).not.toBe(a.guestId);
    expect(b.log.some((m) => m.t === "opponent_status")).toBe(false);
  });
  it("can drop and return more than once", async () => {
    const [a, b] = await start(A_TOWER, B_TOWER);
    let cur = a;
    for (let k = 0; k < 3; k++) {
      cur.ws.terminate();
      expect((await b.next("opponent_status")).connected).toBe(false);
      cur = await connect("Ann", a.guestId);
      await cur.next("resume");
      expect((await b.next("opponent_status")).connected).toBe(true);
    }
    expect(srv.matches.size).toBe(1);
  });
});
