import { FIXTURES, initSim, runReplay } from "@inkfall/sim";

declare global {
  interface Window { __inkfall?: unknown }
}

async function main() {
  await initSim();
  const results = FIXTURES.map((f) => {
    const t0 = performance.now();
    const r = runReplay(f.layout, [...f.shots]);
    return { name: f.name, ...r, ms: Math.round(performance.now() - t0) };
  });
  window.__inkfall = results;
  document.getElementById("out")!.textContent = JSON.stringify(results, null, 2);
}
main().catch((e) => {
  window.__inkfall = { error: String(e) };
  document.getElementById("out")!.textContent = String(e);
});
