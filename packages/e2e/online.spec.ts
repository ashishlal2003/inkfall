import { expect, test, type Page } from "@playwright/test";

/** Draws a post with a crown on top in a red-zone-free column, using the real mouse on the real canvas. */
async function buildTower(page: Page) {
  const zones: { x0: number; x1: number }[] = JSON.parse((await page.locator("#screen-build").getAttribute("data-zones")) ?? "[]");
  // The width is cut into 5 columns of 128 px and every zone sits in its own column, so a free column always exists.
  const col = [0, 1, 2, 3, 4].find((c) => zones.every((z) => z.x1 < c * 128 || z.x0 > (c + 1) * 128))!;
  const x = 64 + col * 128;
  const box = (await page.locator("#buildCv").boundingBox())!;
  const at = (wx: number, wy: number) => [box.x + (wx * box.width) / 640, box.y + (wy * box.height) / 400] as const;
  await page.locator("#modeSeg [data-m=draw]").click();
  const m = page.mouse;
  await m.move(...at(x, 356)); await m.down();
  for (let y = 356; y >= 190; y -= 8) await m.move(...at(x, y));
  await m.up();
  await m.move(...at(x - 40, 356)); await m.down();
  for (let dx = -40; dx <= 40; dx += 8) await m.move(...at(x + dx, 356));
  await m.up();
  await page.locator("#modeSeg [data-m=crown]").click();
  await m.click(...at(x, 160));
  await expect(page.locator("#ready")).toBeEnabled();
}

async function fire(page: Page) {
  const box = (await page.locator("#targetCv").boundingBox())!;
  const at = (wx: number, wy: number) => [box.x + (wx * box.width) / 640, box.y + (wy * box.height) / 400] as const;
  await page.mouse.move(...at(300, 200)); await page.mouse.down();
  await page.mouse.move(...at(260, 205)); await page.mouse.move(...at(220, 210));
  await page.mouse.up();
}

test("two browsers meet, build, reveal, shoot, one refreshes and rejoins, then one leaves", async ({ browser }) => {
  const ctxA = await browser.newContext(), ctxB = await browser.newContext();
  const a = await ctxA.newPage(), b = await ctxB.newPage();
  a.on("dialog", (d) => d.accept());
  for (const [p, name, country] of [[a, "Ann", "in"], [b, "Bob", "us"]] as const) {
    await p.goto("/");
    await p.locator("#nameInput").fill(name);
    await p.locator("#nameInput").blur();
    await p.locator("#countrySelHome").selectOption(country);
  }

  // --- find each other ---
  await a.locator("#multiBtn").click();
  await expect(a.locator("#lobbyTitle")).toContainText("Finding an opponent");
  await b.locator("#multiBtn").click();
  await expect(a.locator("#screen-build")).toBeVisible({ timeout: 10_000 });
  await expect(b.locator("#screen-build")).toBeVisible({ timeout: 10_000 });
  await expect(a.locator("#oppName")).toHaveText("Bob");
  await expect(b.locator("#oppName")).toHaveText("Ann");
  await expect(a.locator("#oppBadge .fi-us")).toBeVisible();
  await expect(b.locator("#oppBadge .fi-in")).toBeVisible();
  await expect(a.locator("#buildTimer")).toHaveText(/0:(1\d|20)/);

  // --- build; the second Ready starts the reveal at once ---
  await buildTower(a);
  await a.locator("#ready").click();
  await expect(a.locator("#bmsg")).toContainText("Waiting for your opponent");
  await expect(b.locator("#bmsg")).toContainText("opponent is ready");
  await buildTower(b);
  await b.locator("#ready").click();
  await expect(a.locator("#screen-battle")).toBeVisible({ timeout: 10_000 });
  await expect(b.locator("#screen-battle")).toBeVisible({ timeout: 10_000 });
  await expect(a.locator("#oppLabel")).toContainText("Bob");

  // --- attack: Ann fires, Bob's own tower gets hit and his panel warns ---
  await expect(a.locator("#hudTime")).not.toHaveText("0:45", { timeout: 15_000 });
  await fire(a);
  await expect(a.locator("#hudAmmo i.used")).toHaveCount(1);
  await expect(b.locator("#mePanel .warn.on")).toBeVisible({ timeout: 5_000 });

  // --- Bob refreshes the page mid-attack and is put back in the match ---
  const bannerSeen = a.waitForSelector("#netBanner:not([hidden])", { timeout: 5_000 });
  await b.reload();
  await expect(b.locator("#screen-battle")).toBeVisible({ timeout: 15_000 });
  await expect(b.locator("#oppName")).toHaveText("Ann");
  await expect(b.locator("#hudRound")).toHaveText("Round 1");
  await bannerSeen;
  await expect(a.locator("#netBanner")).toBeHidden({ timeout: 10_000 });
  // the shot Ann fired before the refresh is part of Bob's resumed attack: his ammo is untouched, hers is not
  await expect(b.locator("#hudAmmo i.used")).toHaveCount(0);
  await expect(a.locator("#hudAmmo i.used")).toHaveCount(1);

  // --- Ann leaves: Bob wins the match ---
  await a.locator("#homeBtn").click();
  await expect(b.locator("#matchModal")).toBeVisible({ timeout: 10_000 });
  await expect(b.locator("#modalTitle")).toHaveText("You win!");
  await expect(b.locator("#modalReason")).toContainText("left");
  await ctxA.close(); await ctxB.close();
});

test("an invite link starts a match between two browsers", async ({ browser }) => {
  const ctxA = await browser.newContext(), ctxB = await browser.newContext();
  const a = await ctxA.newPage(), b = await ctxB.newPage();
  await a.goto("/");
  await a.locator("#friendBtn").click();
  const code = (await a.locator("#inviteCode").textContent())!;
  await expect(a.locator("#inviteCode")).toHaveText(/^[A-Z2-9]{6}$/, { timeout: 10_000 });
  const link = await a.locator("#inviteLink").inputValue();
  expect(link).toContain("?room=");
  await b.goto(link.replace(/^https?:\/\/[^/]+/, "http://localhost:5173"));
  await expect(a.locator("#screen-build")).toBeVisible({ timeout: 10_000 });
  await expect(b.locator("#screen-build")).toBeVisible({ timeout: 10_000 });
  expect(b.url()).not.toContain("room="); // the code is removed from the address bar
  expect(code).toBeTruthy();
  // the invite is used up
  const c = await (await browser.newContext()).newPage();
  await c.goto(link.replace(/^https?:\/\/[^/]+/, "http://localhost:5173"));
  await expect(c.locator("#lobbyText")).toContainText("expired or was already used", { timeout: 10_000 });
  await ctxA.close(); await ctxB.close();
});
