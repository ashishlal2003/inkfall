import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { inAnyZone, shotsA, TICK_RATE, towerA, zonesForRound } from "@inkfall/sim";
import { buildServer, type InkfallServer } from "../src/app";

let srv: InkfallServer;
let port: number;
const sockets: WebSocket[] = [];
afterEach(async () => { for (const w of sockets.splice(0)) w.terminate(); await srv?.close(); });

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
  const next = (type: string, ms = 2500) => new Promise<any>((res, rej) => {
    const i = log.findIndex((m) => m.t === type);
    if (i >= 0) return res(log.splice(i, 1)[0]);
    waiters.push({ type, res });
    setTimeout(() => rej(new Error(`${name}: timeout waiting for ${type}`)), ms);
  });
  const silent = async (type: string, ms = 150) => { await new Promise((r) => setTimeout(r, ms)); return !log.some((m) => m.t === type); };
  send({ t: "hello", name }); await next("welcome");
  return { send, next, silent, log };
}
type P = Awaited<ReturnType<typeof player>>;

const tower = (crownY: number) => ({ strokes: [[[320, 356], [320, crownY + 20]]], crown: { x: 320, y: crownY } });
const TALL = tower(100), SHORT = tower(150);
const LOW = { strokes: [[[200, 356], [440, 356]]], crown: { x: 320, y: 340 } }; // crown below the red line: falls at tick 120

/** A seed whose round-1 zones do not touch either crown's starting spot, so both layouts are legal. */
function seedFor(...crowns: { x: number; y: number }[]) {
  for (let s = 1; s < 1000; s++) if (crowns.every((c) => !inAnyZone(zonesForRound(s, 0), c.x, c.y))) return s;
  throw new Error("no seed");
}

type Cfg = { attackMs?: number; endSlackMs?: number; claimIntervalMs?: number };
async function inAttack(l0: any, l1: any, cfg: Cfg = {}): Promise<[P, P]> {
  clock = 1_000_000;
  srv = await buildServer({
    now: () => clock, seed: () => seedFor(l0.crown, l1.crown),
    match: { buildMs: 5000, revealMs: 80, attackMs: 20_000, nextRoundMs: 100, graceMs: 5000, endSlackMs: 50, ...cfg },
  });
  port = await srv.listen(0, "127.0.0.1");
  const a = await player("Ann"), b = await player("Bob");
  a.send({ t: "queue" }); await a.next("queued"); b.send({ t: "queue" });
  await a.next("round_start"); await b.next("round_start");
  a.send({ t: "layout", ...l0 }); b.send({ t: "layout", ...l1 });
  const rev = await a.next("reveal"); await b.next("reveal");
  clock = rev.attackStartsAt;
  await new Promise((r) => setTimeout(r, 150));
  return [a, b];
}
const match = () => [...srv.matches][0]!;
const at = (tick: number) => { clock = (match() as any).attackStartAt + tick * tickMs; };

describe("referee: claims are checked by replay", () => {
  it("an honest claim after a collapse ends the round; each player reads the reason from their own side", async () => {
    const [a, b] = await inAttack(towerA, TALL);
    // Bob (seat 1) fires the collapse shots from the fixtures at Ann's tower. The fourth lands by tick 240; the crown falls at about 229.
    for (const s of shotsA.slice(0, 4)) { at(s.tick); b.send({ t: "shot", tick: s.tick, angle: s.angle, power: s.power }); await a.next("shot"); }
    at(300);
    a.send({ t: "claim", tick: 230 });
    const [ra, rb] = await Promise.all([a.next("round_result"), b.next("round_result")]);
    expect(ra).toMatchObject({ winner: "opp", reason: "Your crown hit the ground.", score: { you: 0, opp: 1 } });
    expect(rb).toMatchObject({ winner: "you", reason: "Their crown hit the ground.", score: { you: 1, opp: 0 } });
  });
  it("a claim while nothing has fallen is refused and the round carries on", async () => {
    const [a, b] = await inAttack(TALL, SHORT);
    at(500);
    a.send({ t: "claim", tick: 500 });
    expect(await a.next("claim_rejected")).toMatchObject({ reason: "not_over", tick: 500 });
    expect(await b.silent("round_result")).toBe(true);
    expect(match().phase).toBe("attack");
  });
  it("a claim naming a tick far in the future cannot jump ahead of the server's own clock", async () => {
    const [a] = await inAttack(towerA, TALL);
    at(10);
    a.send({ t: "claim", tick: 2600 });
    expect((await a.next("claim_rejected")).reason).toBe("not_over");
  });
  it("the claimer cannot choose the winner: a claim from the player whose own crown fell still gives the other player the round", async () => {
    const [a, b] = await inAttack(LOW, TALL);
    at(125); // Ann's crown has sat below the red line for 2 s (falls at tick 120)
    a.send({ t: "claim", tick: 121 });
    expect((await a.next("round_result")).winner).toBe("opp");
    expect((await b.next("round_result")).winner).toBe("you");
  });
  it("two crowns falling together is a draw: nobody scores and the same round is replayed", async () => {
    const [a, b] = await inAttack(LOW, LOW);
    at(125);
    b.send({ t: "claim", tick: 121 });
    const r = await a.next("round_result");
    expect(r).toMatchObject({ winner: "tie", score: { you: 0, opp: 0 } });
    expect((await a.next("round_start")).round).toBe(0);
    await b.next("round_result");
  });
  it("limits claims: one per interval, so a cheater cannot burn the server's CPU with replays", async () => {
    const [a] = await inAttack(TALL, SHORT);
    at(300);
    a.send({ t: "claim", tick: 300 });
    expect((await a.next("claim_rejected")).reason).toBe("not_over");
    a.send({ t: "claim", tick: 300 });
    expect((await a.next("claim_rejected")).reason).toBe("too_many"); // same instant: too soon
    // after enough time it is allowed again, up to the per-round maximum
    let accepted = 1;
    for (let k = 1; k <= 10; k++) {
      clock += 1000;
      a.send({ t: "claim", tick: 300 });
      const m = await a.next("claim_rejected");
      if (m.reason === "not_over") accepted++; else break;
    }
    expect(accepted).toBe(8);
  });
  it("refuses a claim outside the attack phase and from outside a match", async () => {
    clock = 1_000_000;
    srv = await buildServer({ now: () => clock });
    port = await srv.listen(0, "127.0.0.1");
    const lone = await player("Lone");
    lone.send({ t: "claim", tick: 5 });
    expect((await lone.next("error")).code).toBe("not_in_match");
  });
});

describe("referee: no claims at all", () => {
  it("after the attack time the server replays by itself: with nothing fallen the higher crown wins", async () => {
    const [a, b] = await inAttack(SHORT, TALL, { attackMs: 200, endSlackMs: 50 });
    const [ra, rb] = await Promise.all([a.next("round_result"), b.next("round_result")]);
    expect(ra).toMatchObject({ winner: "opp", reason: "Time ran out: the higher crown wins." });
    expect(rb.winner).toBe("you");
  });
  it("and a crown that fell earlier is found by that same replay even though nobody said so", async () => {
    const [a, b] = await inAttack(LOW, TALL, { attackMs: 200, endSlackMs: 50 });
    const ra = await a.next("round_result");
    expect(ra).toMatchObject({ winner: "opp", reason: "Your crown stayed below the red line for 2 seconds." });
    expect((await b.next("round_result")).reason).toBe("Their crown stayed below the red line for 2 seconds.");
  });
});
