/**
 * Measures the round-trip time from this machine to an Inkfall server, to help choose INPUT_DELAY_TICKS (DESIGN.md D29).
 * Usage: npm run latency -w @inkfall/server -- ws://localhost:8080/ws [count]
 * Run it from the phones and laptops that will really play (on mobile data too), against the deployed server.
 */
import WebSocket from "ws";
import { INPUT_DELAY_TICKS, TICK_RATE } from "@inkfall/sim";

const url = process.argv[2] ?? "ws://localhost:8080/ws";
const count = Number(process.argv[3] ?? 50);
const tickMs = 1000 / TICK_RATE;

const ws = new WebSocket(url);
const rtts: number[] = [];
let sent = 0;

const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))]!;

function report() {
  const s = [...rtts].sort((x, y) => x - y);
  console.log(`\n${s.length} of ${count} pings answered`);
  if (!s.length) { process.exit(1); }
  const median = pct(s, 50), p95 = pct(s, 95);
  console.log(`round trip ms: min ${s[0]!.toFixed(1)}  median ${median.toFixed(1)}  p95 ${p95.toFixed(1)}  max ${s[s.length - 1]!.toFixed(1)}`);
  // A shot travels shooter -> server -> opponent. If both players are about as far from the server as you are,
  // that is about one round trip of yours. The delay must cover it, with the slow end (p95) in mind.
  const need = Math.ceil(p95 / tickMs);
  console.log(`a shot's trip is about one of your round trips if your opponent is as far away: at p95 that is ${need} ticks (${(need * tickMs).toFixed(0)} ms)`);
  console.log(`current INPUT_DELAY_TICKS = ${INPUT_DELAY_TICKS} (${(INPUT_DELAY_TICKS * tickMs).toFixed(0)} ms): ${INPUT_DELAY_TICKS >= need ? "covers this connection" : "TOO SMALL for this connection"}`);
  console.log("Measure from several real devices and networks, then set the delay above the slow end of what you see.");
  process.exit(0);
}

ws.on("open", () => {
  ws.send(JSON.stringify({ t: "hello", name: "latency-test" }));
});
ws.on("message", (d) => {
  const m = JSON.parse(d.toString());
  if (m.t === "welcome") {
    const timer = setInterval(() => {
      if (sent >= count) { clearInterval(timer); setTimeout(report, 500); return; }
      ws.send(JSON.stringify({ t: "ping", ts: performance.now() }));
      sent++;
    }, 100);
  } else if (m.t === "pong") {
    rtts.push(performance.now() - m.ts);
  }
});
ws.on("error", (e) => { console.error("could not connect:", (e as Error).message); process.exit(1); });
