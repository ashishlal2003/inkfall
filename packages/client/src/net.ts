import type { ClientOut, ServerMsg } from "@inkfall/sim";

export type NetStatus = "idle" | "connecting" | "online" | "reconnecting";

const GUEST_KEY = "inkfall.guest";
const NAME_KEY = "inkfall.name";

/** Where the server is. Set VITE_SERVER_URL at build time; in dev it defaults to this machine's port 8080, so a phone on Wi-Fi works too. */
export function serverUrl(): string | null {
  const env = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
  if (env) return env;
  if (import.meta.env.DEV) return `ws://${location.hostname}:8080/ws`;
  return null; // deployed without a server: online play stays switched off
}

export function savedGuestId(): string | undefined {
  try { const g = localStorage.getItem(GUEST_KEY); return g && /^[0-9a-f]{32}$/.test(g) ? g : undefined; } catch { return undefined; }
}
export function savedName(): string { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } }
export function saveName(n: string) { try { localStorage.setItem(NAME_KEY, n); } catch { /* storage blocked */ } }

/**
 * One WebSocket to the game server. It says hello with the saved guest id (so a refresh or a dropped signal puts you back
 * in your match), reconnects with backoff, and keeps measuring the round trip and the offset between this clock and the server's.
 */
export class Net {
  status: NetStatus = "idle";
  onStatus: (s: NetStatus) => void = () => {};
  onMessage: (m: ServerMsg) => void = () => {};
  guestId: string | undefined = savedGuestId();
  /** Smoothed round-trip time in ms, or null until measured. */
  rtt: number | null = null;
  private ws: WebSocket | null = null;
  private wanted = false;
  private retry = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private samples: { rtt: number; offset: number }[] = [];
  private offset = 0;

  constructor(private url: string, private identity: () => { name: string; country: string | null }) {}

  /** Server time now, in ms. */
  serverNow(): number { return Date.now() + this.offset; }

  private setStatus(s: NetStatus) { if (s !== this.status) { this.status = s; this.onStatus(s); } }

  connect() {
    this.wanted = true;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.setStatus(this.status === "online" || this.retry > 0 ? "reconnecting" : "connecting");
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      const id = this.identity();
      this.rawSend({ t: "hello", ...(this.guestId ? { guestId: this.guestId } : {}), name: id.name || undefined, ...(id.country ? { country: id.country } : {}) });
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.t === "welcome") {
        this.guestId = m.guestId;
        try { localStorage.setItem(GUEST_KEY, m.guestId); } catch { /* storage blocked */ }
        this.retry = 0;
        this.samples = [];
        this.startPings();
        this.setStatus("online");
      } else if (m.t === "pong") {
        this.addSample(m);
        return;
      }
      this.onMessage(m);
    };
    ws.onclose = (e) => {
      clearInterval(this.pingTimer);
      if (this.ws === ws) this.ws = null;
      if (e.code === 4000) { this.wanted = false; this.setStatus("idle"); return; } // another tab took this player over
      if (!this.wanted) { this.setStatus("idle"); return; }
      this.setStatus("reconnecting");
      this.retry++;
      this.retryTimer = window.setTimeout(() => this.connect(), Math.min(4000, 400 * 2 ** Math.min(this.retry, 4)));
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  /** Say hello again: the server answers with the match state if we are in one (used to resynchronise). */
  resync() {
    const id = this.identity();
    this.rawSend({ t: "hello", ...(this.guestId ? { guestId: this.guestId } : {}), name: id.name || undefined, ...(id.country ? { country: id.country } : {}) });
  }

  /** Stop and do not reconnect. */
  disconnect() {
    this.wanted = false;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
    this.setStatus("idle");
  }

  send(m: ClientOut): boolean {
    if (this.status !== "online") return false;
    this.rawSend(m);
    return true;
  }
  private rawSend(m: ClientOut) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  private startPings() {
    clearInterval(this.pingTimer);
    let n = 0;
    const ping = () => this.rawSend({ t: "ping", ts: performance.now() });
    ping();
    // A quick burst first so the clock offset is good before the first match, then a slow steady beat.
    this.pingTimer = window.setInterval(() => { ping(); if (++n === 6) { clearInterval(this.pingTimer); this.pingTimer = window.setInterval(ping, 3000); } }, 200);
  }

  /** Keep the offset from the sample with the smallest round trip: it has the least delay error. */
  private addSample(m: { ts: number; serverTime: number }) {
    const rtt = performance.now() - m.ts;
    const offset = m.serverTime - (Date.now() - rtt / 2);
    this.samples.push({ rtt, offset });
    if (this.samples.length > 12) this.samples.shift();
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.offset = best.offset;
    const sorted = this.samples.map((s) => s.rtt).sort((a, b) => a - b);
    this.rtt = sorted[Math.floor(sorted.length / 2)]!;
  }
}
