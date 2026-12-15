import Fastify, { type FastifyInstance } from "fastify";
import { WebSocketServer, type WebSocket } from "ws";
import { initSim } from "@inkfall/sim";
import { Guests } from "./guests";
import { ClientMsg, type ServerMsg } from "./protocol";

export interface ServerOptions {
  /** How often to ping each socket; a socket that missed the last ping is dropped. */
  heartbeatMs?: number;
  /** Biggest message accepted, in bytes. A hello or a shot is tiny; layouts (later) are a few KB. */
  maxPayloadBytes?: number;
  /** Per-connection rate limit: sustained messages per second, and burst size. */
  ratePerSec?: number;
  burst?: number;
}

export interface InkfallServer {
  app: FastifyInstance;
  wss: WebSocketServer;
  guests: Guests;
  /** Start listening. Port 0 picks a free one; returns the port. */
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

interface Conn { ws: WebSocket; alive: boolean; guestId: string | null; tokens: number; lastRefill: number }

export async function buildServer(opts: ServerOptions = {}): Promise<InkfallServer> {
  const { heartbeatMs = 5000, maxPayloadBytes = 4096, ratePerSec = 20, burst = 40 } = opts;
  await initSim(); // load the physics once; the referee (P3d) needs it
  const app = Fastify({ logger: false });
  const guests = new Guests();
  const conns = new Set<Conn>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxPayloadBytes });

  app.get("/health", async () => ({ ok: true, uptimeSeconds: Math.round(process.uptime()), connections: conns.size }));

  // Only /ws upgrades to a WebSocket; anything else is refused.
  app.server.on("upgrade", (req, socket, head) => {
    if (new URL(req.url ?? "/", "http://x").pathname !== "/ws") { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  const send = (ws: WebSocket, m: ServerMsg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };

  wss.on("connection", (ws) => {
    const c: Conn = { ws, alive: true, guestId: null, tokens: burst, lastRefill: Date.now() };
    conns.add(c);
    ws.on("pong", () => { c.alive = true; });
    ws.on("close", () => conns.delete(c));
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
        c.guestId = g.guestId;
        send(ws, { t: "welcome", guestId: g.guestId, name: g.name, country: g.country, serverTime: Date.now() });
        return;
      }
      if (c.guestId === null) { send(ws, { t: "error", code: "hello_first", message: "Say hello first." }); return; }
      if (msg.t === "ping") send(ws, { t: "pong", ts: msg.ts, serverTime: Date.now() });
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
    app, wss, guests,
    async listen(port, host = "0.0.0.0") {
      await app.listen({ port, host });
      const addr = app.server.address();
      return typeof addr === "object" && addr ? addr.port : port;
    },
    async close() {
      clearInterval(beat);
      for (const c of conns) c.ws.terminate();
      wss.close();
      await app.close();
    },
  };
}
