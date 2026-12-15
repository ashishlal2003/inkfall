import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { ROUNDS, zonesForRound } from "@inkfall/sim";
import { buildServer, type InkfallServer, type ServerOptions } from "../src/app";

let srv: InkfallServer;
let port: number;
const sockets: WebSocket[] = [];
afterEach(async () => { for (const w of sockets.splice(0)) w.terminate(); await srv?.close(); });

const FAST = { buildMs: 400, revealMs: 120, attackMs: 300, nextRoundMs: 120, graceMs: 300, endSlackMs: 50 };
async function start(opts: ServerOptions = {}) {
  srv = await buildServer({ match: FAST, seed: () => 12345, ...opts });
  port = await srv.listen(0, "127.0.0.1");
}

/** A fake player. `next(type)` waits for the next message of that type and skips others. */
async function player(name: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  sockets.push(ws);
  const log: any[] = [];
  const waiters: { type: string; res: (m: any) => void }[] = [];
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    log.push(m);
    const i = waiters.findIndex((w) => w.type === m.t);
    if (i >= 0) waiters.splice(i, 1)[0]!.res(m);
  });
  await new Promise<void>((res) => ws.on("open", () => res()));
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  const next = (type: string, ms = 3000) => new Promise<any>((res, rej) => {
    const i = log.findIndex((m) => m.t === type);
    if (i >= 0) return res(log.splice(i, 1)[0]);
    waiters.push({ type, res: (m) => { const j = log.indexOf(m); if (j >= 0) log.splice(j, 1); res(m); } });
    setTimeout(() => rej(new Error(`${name}: timeout waiting for ${type}; got [${log.map((m) => m.t).join(", ")}]`)), ms);
  });
  send({ t: "hello", name });
  const welcome = await next("welcome");
  return { ws, send, next, log, guestId: welcome.guestId as string, closed: new Promise<number>((res) => ws.on("close", (c) => res(c))) };
}
type P = Awaited<ReturnType<typeof player>>;

// A valid tower: a flat line on the ground and a crown resting low. Low enough that no red zone can ever cover it.
const TOWER = { strokes: [[[200, 356], [440, 356]]], crown: { x: 320, y: 340 } };

async function matchedPair(): Promise<[P, P]> {
  const a = await player("Ann"), b = await player("Bob");
  a.send({ t: "queue" }); await a.next("queued");
  b.send({ t: "queue" });
  await Promise.all([a.next("matched"), b.next("matched")]);
  return [a, b];
}

describe("quick match queue", () => {
  it("pairs the first two players, tells each about the other, and gives both the same seed", async () => {
    await start();
    const a = await player("Ann"), b = await player("Bob");
    a.send({ t: "hello", name: "Ann", country: "in" }); await a.next("welcome");
    a.send({ t: "queue" });
    expect((await a.next("queued")).t).toBe("queued");
    b.send({ t: "queue" });
    const [ma, mb] = await Promise.all([a.next("matched"), b.next("matched")]);
    expect(ma.opponent).toEqual({ name: "Bob", country: null });
    expect(mb.opponent).toEqual({ name: "Ann", country: "in" });
    expect(ma.seed).toBe(12345);
    expect(ma.seed).toBe(mb.seed);
    expect(ma.matchId).toBe(mb.matchId);
    const ra = await a.next("round_start");
    expect(ra).toMatchObject({ round: 0, ink: ROUNDS[0]!.ink, ammo: ROUNDS[0]!.ammo });
    expect(ra.buildDeadline).toBeGreaterThan(Date.now());
  });
  it("a player who leaves the queue is not matched later", async () => {
    await start();
    const a = await player("Ann"), b = await player("Bob");
    a.send({ t: "queue" }); await a.next("queued");
    a.send({ t: "queue_leave" });
    await new Promise((r) => setTimeout(r, 30));
    b.send({ t: "queue" });
    expect((await b.next("queued")).t).toBe("queued");
    expect(srv.matches.size).toBe(0);
  });
  it("a player who disconnects while waiting is not matched later", async () => {
    await start();
    const a = await player("Ann"), b = await player("Bob");
    a.send({ t: "queue" }); await a.next("queued");
    a.ws.close(); await a.closed;
    await new Promise((r) => setTimeout(r, 30));
    b.send({ t: "queue" });
    expect((await b.next("queued")).t).toBe("queued");
  });
  it("refuses a second queue request while waiting or in a match", async () => {
    await start();
    const [a] = await matchedPair();
    a.send({ t: "queue" });
    expect((await a.next("error")).code).toBe("already_busy");
  });
});

describe("invite rooms", () => {
  it("a code makes a match for exactly one joiner", async () => {
    await start();
    const a = await player("Ann"), b = await player("Bob"), c = await player("Cy");
    a.send({ t: "room_create" });
    const { code } = await a.next("room_created");
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    b.send({ t: "room_join", code });
    const [ma, mb] = await Promise.all([a.next("matched"), b.next("matched")]);
    expect(ma.opponent.name).toBe("Bob");
    expect(mb.opponent.name).toBe("Ann");
    c.send({ t: "room_join", code });
    expect((await c.next("error")).code).toBe("no_such_room");
  });
  it("unknown codes, your own code, and expired codes are refused", async () => {
    await start({ roomTtlMs: 80 });
    const a = await player("Ann"), b = await player("Bob");
    b.send({ t: "room_join", code: "ABCDEF" });
    expect((await b.next("error")).code).toBe("no_such_room");
    a.send({ t: "room_create" });
    const { code } = await a.next("room_created");
    a.send({ t: "room_join", code });
    expect((await a.next("error")).code).toBe("already_busy");
    await new Promise((r) => setTimeout(r, 120));
    b.send({ t: "room_join", code });
    expect((await b.next("error")).code).toBe("no_such_room");
  });
  it("closing the connection cancels the invite", async () => {
    await start();
    const a = await player("Ann"), b = await player("Bob");
    a.send({ t: "room_create" });
    const { code } = await a.next("room_created");
    a.ws.close(); await a.closed;
    await new Promise((r) => setTimeout(r, 30));
    b.send({ t: "room_join", code });
    expect((await b.next("error")).code).toBe("no_such_room");
  });
});

describe("building and reveal", () => {
  it("tells the other player when a tower is ready, and reveals both towers the moment both are ready", async () => {
    await start();
    const [a, b] = await matchedPair();
    await a.next("round_start"); await b.next("round_start");
    a.send({ t: "layout", ...TOWER });
    await b.next("opponent_ready");
    const other = { strokes: [[[100, 356], [300, 356]]], crown: { x: 200, y: 340 } };
    b.send({ t: "layout", ...other });
    await a.next("opponent_ready");
    const [ra, rb] = await Promise.all([a.next("reveal"), b.next("reveal")]);
    expect(ra.opponentLayout).toEqual(other);
    expect(rb.opponentLayout).toEqual(TOWER);
    expect(ra.attackStartsAt).toBe(rb.attackStartsAt);
    expect(ra.attackStartsAt).toBeGreaterThan(Date.now() - 50);
  });
  it("refuses a bad tower with a reason and lets the player try again", async () => {
    await start();
    const [a, b] = await matchedPair();
    await a.next("round_start");
    const tooMuchInk = { strokes: [[[0, 356], [640, 356], [0, 300], [640, 300], [0, 250], [640, 250], [0, 200]]], crown: { x: 320, y: 340 } };
    a.send({ t: "layout", ...tooMuchInk });
    const e = await a.next("error");
    expect(e).toMatchObject({ code: "bad_layout", message: "Too much ink." });
    a.send({ t: "layout", strokes: TOWER.strokes, crown: { x: 700, y: 340 } });
    expect((await a.next("error")).message).toMatch(/inside the build area/);
    // a crown that starts inside a red zone
    const z = zonesForRound(12345, 0)[0]!;
    a.send({ t: "layout", strokes: TOWER.strokes, crown: { x: (z.x0 + z.x1) / 2, y: (z.y0 + z.y1) / 2 } });
    expect((await a.next("error")).message).toMatch(/red zone/);
    a.send({ t: "layout", ...TOWER });
    await b.next("opponent_ready");
  });
  it("refuses a layout from someone who is not in a match, and one sent in the wrong phase", async () => {
    await start();
    const lone = await player("Lone");
    lone.send({ t: "layout", ...TOWER });
    expect((await lone.next("error")).code).toBe("not_in_match");
    const [a, b] = await matchedPair();
    a.send({ t: "layout", ...TOWER }); b.send({ t: "layout", ...TOWER });
    await a.next("reveal");
    a.send({ t: "layout", ...TOWER });
    expect((await a.next("error")).code).toBe("wrong_phase");
  });
  it("does not leak the opponent's tower before the reveal", async () => {
    await start();
    const [a, b] = await matchedPair();
    a.send({ t: "layout", ...TOWER });
    await b.next("opponent_ready");
    const seen = JSON.stringify(b.log);
    expect(seen).not.toContain("strokes");
  });
});

describe("rounds and results", () => {
  it("a missing tower at the deadline loses the round; the next round starts after the pause", async () => {
    await start();
    const [a, b] = await matchedPair();
    await a.next("round_start");
    a.send({ t: "layout", ...TOWER }); // b never builds
    const [ra, rb] = await Promise.all([a.next("round_result"), b.next("round_result")]);
    expect(ra).toMatchObject({ winner: "you", score: { you: 1, opp: 0 } });
    expect(rb).toMatchObject({ winner: "opp", score: { you: 0, opp: 1 } });
    expect(ra.nextRoundAt).toBeGreaterThan(Date.now() - 50);
    const next = await a.next("round_start");
    expect(next.round).toBe(1);
    expect(next.ink).toBe(ROUNDS[1]!.ink);
  });
  it("neither player building is a tie and nobody scores", async () => {
    await start();
    const [a] = await matchedPair();
    const r = await a.next("round_result");
    expect(r).toMatchObject({ winner: "tie", score: { you: 0, opp: 0 } });
  });
  it("two round wins end the match, and the server forgets the match", async () => {
    await start();
    const [a, b] = await matchedPair();
    for (let round = 0; round < 2; round++) {
      await a.next("round_start");
      a.send({ t: "layout", ...TOWER });
      await a.next("round_result");
    }
    const [oa, ob] = await Promise.all([a.next("match_over"), b.next("match_over")]);
    expect(oa).toMatchObject({ winner: "you", score: { you: 2, opp: 0 } });
    expect(ob).toMatchObject({ winner: "opp", score: { you: 0, opp: 2 } });
    await new Promise((r) => setTimeout(r, 30));
    expect(srv.matches.size).toBe(0);
    a.send({ t: "queue" });
    expect((await a.next("queued")).t).toBe("queued"); // free to play again
  });
  it("with no claims, the server decides on its own after the attack time: the replay is the verdict", async () => {
    await start();
    const [a, b] = await matchedPair();
    // Both crowns start below the red line, so both fall on the same tick: a draw, which replays the round.
    a.send({ t: "layout", ...TOWER }); b.send({ t: "layout", ...TOWER });
    await a.next("reveal");
    const r = await a.next("round_result");
    expect(r.winner).toBe("tie");
    expect(r.reason).toBe("Your crown stayed below the red line for 2 seconds. Their crown stayed below the red line for 2 seconds.");
    expect((await a.next("round_start")).round).toBe(0); // a draw replays the same round
    expect(b.log.length).toBeGreaterThan(0);
  });
  it("a draw replays the same round; a tie moves on", async () => {
    await start();
    const [a, b] = await matchedPair();
    await a.next("round_start");
    const match = [...srv.matches][0]!;
    match.endRound("draw", "Both crowns fell.");
    expect((await a.next("round_result")).winner).toBe("tie");
    expect((await a.next("round_start")).round).toBe(0);
    match.endRound("tie", "Nothing fell.");
    await a.next("round_result");
    expect((await a.next("round_start")).round).toBe(1);
    expect(b.log.length).toBeGreaterThan(0);
  });
  it("a best-of-three that ends 1-1 with a tied last round is decided by score, not by the last round", async () => {
    await start();
    const [a] = await matchedPair();
    await a.next("round_start");
    const m = [...srv.matches][0]!;
    m.endRound(0, "r1"); await a.next("round_result"); await a.next("round_start");
    m.endRound(1, "r2"); await a.next("round_result"); await a.next("round_start");
    m.endRound("tie", "r3");
    await a.next("round_result");
    expect((await a.next("match_over")).winner).toBe("tie");
  });
});

describe("leaving and disconnecting", () => {
  it("leave hands the match to the other player", async () => {
    await start();
    const [a, b] = await matchedPair();
    a.send({ t: "leave" });
    const ob = await b.next("match_over");
    expect(ob).toMatchObject({ winner: "you", reason: "The other player left." });
    expect(srv.matches.size).toBe(0);
  });
  it("a dropped connection is announced, then forfeits after the grace period", async () => {
    await start();
    const [a, b] = await matchedPair();
    const t0 = Date.now();
    a.ws.terminate();
    const st = await b.next("opponent_status");
    expect(st.connected).toBe(false);
    expect(st.graceUntil).toBeGreaterThan(t0);
    const over = await b.next("match_over");
    expect(over).toMatchObject({ winner: "you", reason: "The other player disconnected." });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
  });
  it("a second connection with the same guest id replaces the first", async () => {
    await start();
    const a1 = await player("Ann");
    const ws2 = new WebSocket(`ws://127.0.0.1:${port}/ws`); sockets.push(ws2);
    await new Promise<void>((r) => ws2.on("open", () => r()));
    ws2.send(JSON.stringify({ t: "hello", guestId: a1.guestId }));
    expect(await a1.closed).toBe(4000);
  });
});
