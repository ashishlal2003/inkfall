import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildServer, type InkfallServer } from "../src/app";

let srv: InkfallServer;
let port: number;
const open: WebSocket[] = [];

async function start(opts = {}) {
  srv = await buildServer(opts);
  port = await srv.listen(0, "127.0.0.1");
}
beforeEach(async () => { await start(); });
afterEach(async () => { for (const w of open.splice(0)) w.terminate(); await srv.close(); });

/** A test client that keeps every message it receives. */
function client(path = "/ws") {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  open.push(ws);
  const inbox: any[] = [];
  const waiters: ((m: any) => void)[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); const w = waiters.shift(); if (w) w(m); else inbox.push(m); });
  return {
    ws,
    opened: new Promise<void>((res, rej) => { ws.on("open", () => res()); ws.on("error", rej); }),
    closed: new Promise<number>((res) => ws.on("close", (code) => res(code))),
    send: (m: unknown) => ws.send(typeof m === "string" ? m : JSON.stringify(m)),
    next: () => new Promise<any>((res, rej) => { const m = inbox.shift(); if (m) return res(m); waiters.push(res); setTimeout(() => rej(new Error("timeout waiting for message")), 3000); }),
  };
}

describe("http", () => {
  it("GET /health says ok and counts connections", async () => {
    const c = client(); await c.opened;
    await new Promise((r) => setTimeout(r, 30));
    const r = await fetch(`http://127.0.0.1:${port}/health`);
    const j: any = await r.json();
    expect(r.status).toBe(200);
    expect(j.ok).toBe(true);
    expect(j.connections).toBe(1);
  });
  it("refuses a WebSocket on any path other than /ws", async () => {
    const c = client("/nope");
    await expect(c.opened).rejects.toBeTruthy();
  });
});

describe("hello and identity", () => {
  it("issues a 32-hex guest id, a default name, and no country when none is given", async () => {
    const c = client(); await c.opened;
    c.send({ t: "hello" });
    const m = await c.next();
    expect(m.t).toBe("welcome");
    expect(m.guestId).toMatch(/^[0-9a-f]{32}$/);
    expect(m.name).toMatch(/^Guest /);
    expect(m.country).toBeNull();
  });
  it("keeps the guest id a client brings back, and cleans the name", async () => {
    const c = client(); await c.opened;
    const id = "0123456789abcdef0123456789abcdef";
    c.send({ t: "hello", guestId: id, name: "  <b>Ash</b>\u0007  ", country: "in" });
    const m = await c.next();
    expect(m.guestId).toBe(id);
    expect(m.name).toBe("bAsh/b");
    expect(m.country).toBe("in");
  });
  it("two new guests get different ids", async () => {
    const a = client(), b = client(); await Promise.all([a.opened, b.opened]);
    a.send({ t: "hello" }); b.send({ t: "hello" });
    expect((await a.next()).guestId).not.toBe((await b.next()).guestId);
  });
  it("rejects anything before hello", async () => {
    const c = client(); await c.opened;
    c.send({ t: "ping", ts: 1 });
    const m = await c.next();
    expect(m).toMatchObject({ t: "error", code: "hello_first" });
  });
});

describe("ping", () => {
  it("echoes the client's timestamp and adds the server's, so the client can measure round-trip time", async () => {
    const c = client(); await c.opened;
    c.send({ t: "hello" }); await c.next();
    c.send({ t: "ping", ts: 12345 });
    const m = await c.next();
    expect(m).toMatchObject({ t: "pong", ts: 12345 });
    expect(typeof m.serverTime).toBe("number");
  });
});

describe("bad input", () => {
  it("answers bad JSON and unknown messages with an error and stays connected", async () => {
    const c = client(); await c.opened;
    c.send("not json");
    expect((await c.next()).code).toBe("bad_json");
    c.send({ t: "launch_missiles" });
    expect((await c.next()).code).toBe("bad_message");
    c.send({ t: "hello", guestId: "short" });
    expect((await c.next()).code).toBe("bad_message");
    c.send({ t: "hello" });
    expect((await c.next()).t).toBe("welcome");
  });
  it("closes a connection that sends a message bigger than the limit", async () => {
    const c = client(); await c.opened;
    c.send(JSON.stringify({ t: "hello", name: "x".repeat(10_000) }));
    expect(await c.closed).toBe(1009);
  });
  it("drops a connection that floods messages", async () => {
    await srv.close();
    await start({ ratePerSec: 5, burst: 10 });
    const c = client(); await c.opened;
    c.send({ t: "hello" });
    for (let i = 0; i < 30; i++) c.send({ t: "ping", ts: i });
    expect(await c.closed).toBe(1008);
  });
});

describe("heartbeat", () => {
  it("drops a connection that stops answering pings, but keeps a healthy one", async () => {
    await srv.close();
    await start({ heartbeatMs: 80 });
    const healthy = client(); await healthy.opened;
    const dead = client(); await dead.opened;
    // ws answers pings by itself; pausing the raw socket makes this client "vanish" like a dead phone.
    (dead.ws as any)._socket.pause();
    expect(srv.wss.clients.size).toBe(2);
    const t0 = Date.now();
    while (srv.wss.clients.size > 1 && Date.now() - t0 < 1500) await new Promise((r) => setTimeout(r, 20));
    expect(srv.wss.clients.size).toBe(1); // the vanished one was dropped by the server
    expect(healthy.ws.readyState).toBe(WebSocket.OPEN);
  });
});
