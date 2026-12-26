// The browser's Back after a reload with a dialog open (a fold on iOS Safari): each Back closes one thing, none does nothing, and
// the page before is still there. Run against an install with demo data: BASE=… node reload-back.mjs (BROWSER=webkit for Safari's engine)
import assert from "node:assert/strict";
import * as pw from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await pw[process.env.BROWSER ?? "chromium"].launch();
const page = await (await browser.newContext({ viewport: { width: 466, height: 678 } })).newPage();
const errors = [];
// WebKit reports requests a reload cancelled as "access control checks".
page.on("pageerror", (e) => { if (!/access control checks/.test(e.message)) errors.push(e.message); });
const dose = page.locator("#sd-dose"), dialogs = page.locator('[role="dialog"]');
const back = () => page.evaluate(() => history.back());
const settle = () => page.waitForTimeout(400);
const start = async () => {
  await page.goto(`${base}/#/brew/log`);
  await page.evaluate(() => localStorage.removeItem("brewlab.activeBrew"));
  await page.reload();
  await page.getByTestId("brew-details-open").first().waitFor();
  await page.evaluate(() => { location.hash = "#/brew/recipes"; });
  await page.getByTestId("recipe-brew").first().click();
  await dose.waitFor();
  await settle();
};
try {
  // Once and twice reloaded: one Back closes Brew setup, the next reaches the page before.
  for (const reloads of [1, 2]) {
    await start();
    for (let i = 0; i < reloads; i++) { await page.reload(); await dose.waitFor(); await settle(); }
    await back();
    await dose.waitFor({ state: "detached", timeout: 3000 });
    assert.equal(await page.evaluate(() => location.hash), "#/brew/recipes", "still on Recipes");
    await settle();
    await back();
    await page.waitForFunction(() => location.hash === "#/brew/log", null, { timeout: 3000 });
  }
  // Closed by its button after a reload: Back goes to the page before too.
  await start();
  await page.reload();
  await dose.waitFor();
  await settle();
  await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await dose.waitFor({ state: "detached" });
  await settle();
  await back();
  await page.waitForFunction(() => location.hash === "#/brew/log", null, { timeout: 3000 });
  // Two dialogs deep (a step's editor over Brew setup): only setup reopens, and one Back closes it.
  await start();
  await page.getByRole("button", { name: /add step/i }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 2);
  await settle();
  await page.reload();
  await dose.waitFor();
  await settle();
  const open = await dialogs.count();
  for (let i = open; i > 0; i--) { await back(); await page.waitForFunction((n) => document.querySelectorAll('[role="dialog"]').length === n, i - 1, { timeout: 3000 }); await settle(); }
  await back();
  await page.waitForFunction(() => location.hash === "#/brew/log", null, { timeout: 3000 });
  assert.deepEqual(errors, []);
  console.log("reload-back: every Back after a reload does one thing");
} finally { await browser.close(); }
