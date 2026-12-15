import Fastify, { type FastifyInstance } from "fastify";
import { WebSocketServer, type WebSocket } from "ws";
import { initSim } from "@inkfall/sim";
import { randomInt } from "node:crypto";
import { Guests } from "./guests";
import { DEFAULT_MATCH_CONFIG, Match, type MatchConfig, type Seat } from "./match";
import { Matchmaker } from "./matchmaker";
import { ClientMsg, type ErrorCode, type ServerMsg } from "./protocol";

export interface ServerOptions {
  /** How often to ping each socket; a socket that missed the last ping is dropped. */
  heartbeatMs?: number;
  /** Biggest message accepted, in bytes. A hello or a shot is tiny; layouts (later) are a few KB. */
  maxPayloadBytes?: number;
  /** Per-connection rate limit: sustained messages per second, and burst size. */
  ratePerSec?: number;
  burst?: number;
  /** Timings for builds, reveals, attacks and the grace period. Tests shorten them. */
  match?: Partial<MatchConfig>;
  /** Where the match seed comes from (tests fix it). */
  seed?: () => number;
  roomTtlMs?: number;
  /** The clock matches use (tests fake it to step through ticks without waiting). */
  now?: () => number;
}

export interface InkfallServer {
  app: FastifyInstance;
  wss: WebSocketServer;
  guests: Guests;
  matchmaker: Matchmaker;
  matches: Set<Match>;
  /** Start listening. Port 0 picks a free one; returns the port. */
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

interface Conn { ws: WebSocket; alive: boolean; guestId: string | null; tokens: number; lastRefill: number }

export async function buildServer(opts: ServerOptions = {}): Promise<InkfallServer> {
  const { heartbeatMs = 5000, maxPayloadBytes = 65_536, ratePerSec = 20, burst = 40 } = opts;
  await initSim(); // load the physics once; the referee (P3d) needs it
  const app = Fastify({ logger: false });
  const guests = new Guests();
  const conns = new Set<Conn>();
  const connByGuest = new Map<string, Conn>();
  const matchmaker = new Matchmaker(opts.roomTtlMs);
  const matches = new Set<Match>();
  const matchOf = new Map<string, Match>();
  const matchCfg: MatchConfig = { ...DEFAULT_MATCH_CONFIG, ...opts.match };
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxPayloadBytes });

  app.get("/health", async () => ({ ok: true, uptimeSeconds: Math.round(process.uptime()), connections: conns.size, matches: matches.size, waiting: matchmaker.queueLength }));

  // Only /ws upgrades to a WebSocket; anything else is refused.
  app.server.on("upgrade", (req, socket, head) => {
    if (new URL(req.url ?? "/", "http://x").pathname !== "/ws") { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  const send = (ws: WebSocket, m: ServerMsg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  const sendTo = (guestId: string, m: ServerMsg) => { const c = connByGuest.get(guestId); if (c) send(c.ws, m); };
  const fail = (ws: WebSocket, code: ErrorCode, message: string) => send(ws, { t: "error", code, message });

  function startMatch(aId: string, bId: string) {
    const seatFor = (id: string): Seat => {
      const g = guests.get(id)!;
      return { guestId: id, name: g.name, country: g.country, send: (m) => sendTo(id, m) };
    };
    const match = new Match([seatFor(aId), seatFor(bId)], opts.seed?.() ?? randomInt(2 ** 32), matchCfg, opts.now);
    matches.add(match);
    matchOf.set(aId, match); matchOf.set(bId, match);
    match.start(() => { matches.delete(match); matchOf.delete(aId); matchOf.delete(bId); });
  }

  wss.on("connection", (ws) => {
    const c: Conn = { ws, alive: true, guestId: null, tokens: burst, lastRefill: Date.now() };
    conns.add(c);
    ws.on("pong", () => { c.alive = true; });
    ws.on("close", () => {
      conns.delete(c);
      if (c.guestId === null || connByGuest.get(c.guestId) !== c) return; // a newer connection already took over this guest
      connByGuest.delete(c.guestId);
      matchmaker.leave(c.guestId);
      const m = matchOf.get(c.guestId);
      const seat = m?.seatOf(c.guestId);
      if (m && seat !== null && seat !== undefined) m.disconnected(seat);
    });
    ws.on("error", () => ws.terminate());

    ws.on("message", (data, isBinary) => {
      // Token bucket: refill with time, spend one per message. An empty bucket means a flood, so drop the connection.
      const now = Date.now();
      c.tokens = Math.min(burst, c.tokens + ((now - c.lastRefill) / 1000) * ratePerSec);
      c.lastRefill = now;
      if (--c.tokens < 0) { send(ws, { t: "error", code: "rate_limited", message: "Too many messages." }); ws.close(1008, "rate limited"); return; }

      if (isBinary) { send(ws, { t: "error", code: "bad_message", message: "Text messages only." }); return; }
      let raw: unknown;
      try { raw = JSON.parse(data.toString()); } catch { send(ws, { t: "error", code: "bad_json", message: "Not JSON." }); return; }
      const parsed = ClientMsg.safeParse(raw);
      if (!parsed.success) { send(ws, { t: "error", code: "bad_message", message: "Unknown or malformed message." }); return; }
      const msg = parsed.data;

      if (msg.t === "hello") {
        const g = guests.identify(msg.guestId, msg.name, msg.country);
        const old = connByGuest.get(g.guestId);
        if (old && old !== c) { old.guestId = null; old.ws.close(4000, "replaced by a newer connection"); }
        c.guestId = g.guestId;
        connByGuest.set(g.guestId, c);
        send(ws, { t: "welcome", guestId: g.guestId, name: g.name, country: g.country, serverTime: Date.now() });
        // Coming back into a match that is still running: catch the phone up.
        const running = matchOf.get(g.guestId);
        const seat = running?.seatOf(g.guestId);
        if (running && seat !== null && seat !== undefined) running.reconnected(seat);
        return;
      }
      if (c.guestId === null) { send(ws, { t: "error", code: "hello_first", message: "Say hello first." }); return; }
      const me = c.guestId;
      const busy = matchOf.has(me) || matchmaker.isWaiting(me);
      switch (msg.t) {
        case "ping": send(ws, { t: "pong", ts: msg.ts, serverTime: Date.now() }); break;
        case "queue": {
          if (busy) return fail(ws, "already_busy", "You are already waiting or in a match.");
          const other = matchmaker.enqueue(me);
          if (other === null) send(ws, { t: "queued" }); else startMatch(other, me);
          break;
        }
        case "queue_leave": matchmaker.leave(me); break;
        case "room_create": {
          if (busy) return fail(ws, "already_busy", "You are already waiting or in a match.");
          send(ws, { t: "room_created", code: matchmaker.createRoom(me) });
          break;
        }
        case "room_join": {
          if (busy) return fail(ws, "already_busy", "You are already waiting or in a match.");
          const r = matchmaker.joinRoom(msg.code, me);
          if ("error" in r) return fail(ws, r.error === "own_room" ? "already_busy" : "no_such_room", r.error === "own_room" ? "That is your own invite." : "That invite does not exist or has expired.");
          startMatch(r.host, me);
          break;
        }
        case "layout": {
          const m = matchOf.get(me);
          const seat = m?.seatOf(me);
          if (!m || seat === null || seat === undefined) return fail(ws, "not_in_match", "You are not in a match.");
          const err = m.submitLayout(seat, { strokes: msg.strokes, crown: msg.crown });
          if (err === "wrong_phase") fail(ws, "wrong_phase", "Not the building phase."); else if (err) fail(ws, "bad_layout", err);
          break;
        }
        case "shot": {
          const m = matchOf.get(me);
          const seat = m?.seatOf(me);
          if (!m || seat === null || seat === undefined) return fail(ws, "not_in_match", "You are not in a match.");
          m.handleShot(seat, { tick: msg.tick, angle: msg.angle, power: msg.power });
          break;
        }
        case "claim": {
          const m = matchOf.get(me);
          const seat = m?.seatOf(me);
          if (!m || seat === null || seat === undefined) return fail(ws, "not_in_match", "You are not in a match.");
          m.handleClaim(seat, msg.tick);
          break;
        }
        case "leave": {
          const m = matchOf.get(me);
          const seat = m?.seatOf(me);
          if (m && seat !== null && seat !== undefined) m.forfeit(seat, "The other player left."); else matchmaker.leave(me);
          break;
        }
      }
    });
  });

  // Heartbeat: a phone that vanished (tunnel, dead battery) never sends a close frame, so ask for a pong regularly.
  const beat = setInterval(() => {
    for (const c of conns) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }, heartbeatMs);
  beat.unref();

  return {
    app, wss, guests, matchmaker, matches,
    async listen(port, host = "0.0.0.0") {
      await app.listen({ port, host });
      const addr = app.server.address();
      return typeof addr === "object" && addr ? addr.port : port;
    },
    async close() {
      clearInterval(beat);
      for (const m of matches) m.dispose();
      for (const c of conns) c.ws.terminate();
      wss.close();
      await app.close();
    },
  };
}
