// iPhone Duo folds: a fold / unfold / rotation while a thumb rests near the left edge isn't the Back swipe, a real swipe still goes
// back, and Brew setup survives the page reload iOS Safari does on a fold. Run against an install with demo data: BASE=… node fold-swipe.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true })).newPage();
const cdp = await page.context().newCDPSession(page);
const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
const open = async () => {
  await page.goto(`${base}/#/brew/recipes`);
  await page.locator('[data-testid="recipe-brew"]').first().click();
  await page.locator("#sd-dose").waitFor();
};
try {
  await open();
  // Thumb on the left edge, the phone unfolds, the same thumb now reads 160px further right.
  await touch("touchStart", 10, 400);
  await page.setViewportSize({ width: 626, height: 890 });
  await page.waitForTimeout(200);
  await touch("touchMove", 170, 400);
  await touch("touchEnd");
  await page.waitForTimeout(400);
  assert.equal(await page.locator("#sd-dose").count(), 1, "Brew setup stays open through an unfold");
  await touch("touchStart", 10, 400);
  await page.setViewportSize({ width: 466, height: 678 });
  await touch("touchMove", 120, 400);
  await touch("touchEnd");
  await page.waitForTimeout(400);
  assert.equal(await page.locator("#sd-dose").count(), 1, "and through a fold");
  // A real swipe from the edge still goes back.
  await touch("touchStart", 10, 400);
  for (const x of [40, 80, 120]) await touch("touchMove", x, 402);
  await touch("touchEnd");
  await page.locator("#sd-dose").waitFor({ state: "detached", timeout: 3000 });
  // iOS Safari reloads the page when a Duo folds or unfolds: Brew setup comes back as it was, and closing it really closes it.
  await open();
  await page.locator("#sd-dose").fill("21");
  await page.getByTestId("lock-water").click();
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator("#sd-dose").waitFor({ timeout: 10000 });
  assert.equal(await page.locator("#sd-dose").inputValue(), "21", "Brew setup is back after a reload, with its numbers");
  await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await page.locator("#sd-dose").waitFor({ state: "detached" });
  await page.reload();
  await page.locator('[data-testid="recipe-brew"]').first().waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.locator("#sd-dose").count(), 0, "a closed setup stays closed");
  assert.equal(await page.evaluate(() => localStorage.getItem("brewlab.activeBrew")), "null");
  // The timer before Start comes back on the timer screen.
  await open();
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByTestId("timer-ready").waitFor();
  await page.waitForTimeout(300);
  await page.reload();
  await page.getByTestId("timer-ready").waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: "Back" }).last().click(); // to setup
  await page.locator("#sd-dose").waitFor();
  // Log brew (no timer): the log form with its notes, and Back still reaches setup.
  await page.getByTestId("log-without-timer").click();
  await page.locator("#lg-notes").fill("Bright, a little thin");
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator("#lg-notes").waitFor({ timeout: 10000 });
  assert.equal(await page.locator("#lg-notes").inputValue(), "Bright, a little thin", "the log form keeps its notes");
  assert.equal(await page.getByTestId("unsaved-brew").count(), 0, "no 'you didn't save this brew' note for a brew never started");
  await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await page.locator("#sd-dose").waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await page.locator("#sd-dose").waitFor({ state: "detached" });
  // Rating & notes on a brew's page.
  const id = await page.evaluate(async () => (await (await fetch("/api/brews")).json())[0].id);
  await page.goto(`${base}/#/brew/log/brew-${id}`);
  await page.getByTestId("brew-rate").click();
  await page.locator("#bd-notes").fill("Kept through a fold");
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator("#bd-notes").waitFor({ timeout: 10000 });
  assert.equal(await page.locator("#bd-notes").inputValue(), "Kept through a fold", "Rating & notes reopens with what was typed");
  page.once("dialog", (d) => d.accept()); // discard the unsaved notes
  await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await page.locator("#bd-notes").waitFor({ state: "detached" });
  await page.reload();
  await page.getByTestId("brew-rate").waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.locator("#bd-notes").count(), 0, "closed stays closed");
  // Log a brew from the Brew Log's +.
  await page.goto(`${base}/#/brew/log`);
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.locator("#bl-notes").fill("Logged by hand");
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator("#bl-notes").waitFor({ timeout: 10000 });
  assert.equal(await page.locator("#bl-notes").inputValue(), "Logged by hand", "Log a brew reopens with what was typed");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Back", exact: true }).first().click();
  await page.locator("#bl-notes").waitFor({ state: "detached" });
  console.log("fold swipe and reload: 11 passed");
} finally {
  await browser.close();
}
