import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

type Row = { name: string; finalHash: string; checkpoints: string[]; crownFellAtTick: number | null; ms: number };

const here = path.dirname(fileURLToPath(import.meta.url));

// Reference: the same fixtures run in Node (the server environment).
function nodeReference(): Row[] {
  const script = path.join(here, "node-reference.mts");
  const out = execFileSync("npx", ["tsx", script], { encoding: "utf8", cwd: path.join(here, "..", "..") });
  return JSON.parse(out);
}

test("browser replay matches Node reference bit for bit", async ({ page, browserName }) => {
  const ref = nodeReference();
  await page.goto("/harness.html");
  await page.waitForFunction(() => (window as any).__inkfall !== undefined, null, { timeout: 60_000 });
  const got = (await page.evaluate(() => (window as any).__inkfall)) as Row[] | { error: string };
  expect(Array.isArray(got), JSON.stringify(got)).toBe(true);
  const rows = got as Row[];
  expect(rows.length).toBe(ref.length);
  for (let i = 0; i < ref.length; i++) {
    const r = ref[i]!;
    const g = rows[i]!;
    // Compare checkpoints first: on failure they show the second where runs diverged.
    expect(g.checkpoints, `${browserName}/${r.name} checkpoints`).toEqual(r.checkpoints);
    expect(g.finalHash, `${browserName}/${r.name} final hash`).toBe(r.finalHash);
    expect(g.crownFellAtTick, `${browserName}/${r.name} crown fall tick`).toBe(r.crownFellAtTick);
  }
});
