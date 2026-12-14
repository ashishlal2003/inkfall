import { FIXTURES, initSim, runReplay } from "@inkfall/sim";
await initSim();
const rows = FIXTURES.map((f) => {
  const t0 = performance.now();
  const r = runReplay(f.layout, [...f.shots]);
  return { name: f.name, ...r, ms: Math.round(performance.now() - t0) };
});
console.log(JSON.stringify(rows));
