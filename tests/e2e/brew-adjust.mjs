// The ratio card's locks (Brew setup, the ratio calculator) and the brew timer's − / + for what was actually poured.
// Run against a disposable install with demo data: BASE=… node brew-adjust.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const json = { "content-type": "application/json" };
const put = (body) => fetch(`${base}/api/settings`, { method: "PUT", headers: json, body: JSON.stringify(body) });
const recipe = await (await fetch(`${base}/api/recipes/1001`)).json();
const { id: _id, ...copy } = recipe;
const made = await (await fetch(`${base}/api/recipes`, { method: "POST", headers: json, body: JSON.stringify({ ...copy, name: "Pour adjust test", doseG: 30, waterG: 500,
  steps: [{ label: "Bloom", targetWaterG: 60, atSec: 0 }, { label: "Pour 1", targetWaterG: 300, atSec: 3 }, { label: "Pour 2", targetWaterG: 500, atSec: 6 }, { label: "Drawdown", targetWaterG: 500, atSec: 600 }] }) })).json();
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
let brewId = null;
const extra = [];
const val = (sel) => page.locator(sel).inputValue();
/** Wait for a field to show `want` (its text updates a render after the change). */
const eqv = async (sel, want, msg) => {
  try { await page.waitForFunction(([s, w]) => document.querySelector(s)?.value === w, [sel, want], { timeout: 3000 }); }
  catch { assert.equal(await val(sel), want, msg); }
};
let n = 0;
const step = async (name, fn) => { await fn(); console.log(`  ✓ ${name}`); n++; };
try {
  await put({ pourStepG: 2 });
  await page.goto(`${base}/#/brew/recipes`);
  await page.locator(`[data-testid="recipe-${made.id}"] [data-testid="recipe-brew"]`).click();
  await page.locator("#sd-dose").waitFor();

  await step("the ratio is locked to start with: read-only, and the amounts move together", async () => {
    assert.deepEqual(await Promise.all(["dose", "water", "ratio"].map((f) => page.getByTestId(`lock-${f}`).getAttribute("aria-pressed"))), ["false", "false", "true"]);
    assert.equal(await page.locator("#sd-ratio").getAttribute("readonly"), "");
    await page.locator("#sd-dose").fill("20");
    await eqv("#sd-water", "333.3");
  });
  await step("coffee locked: read-only, and water moves the ratio", async () => {
    await page.locator("#sd-dose").fill("30");
    await page.getByTestId("lock-dose").click();
    assert.equal(await page.getByTestId("lock-dose").getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#sd-dose").getAttribute("readonly"), "");
    await page.locator("#sd-water").fill("450");
    await eqv("#sd-dose", "30");
    await eqv("#sd-ratio", "15");
    await page.getByRole("group", { name: "Ratio quick toggles" }).getByRole("button", { name: "1:16", exact: true }).click();
    await eqv("#sd-water", "480", "a quick ratio moves the unlocked amount");
  });
  await step("water locked: coffee moves the ratio; one lock at a time", async () => {
    await page.getByTestId("lock-water").click();
    assert.equal(await page.getByTestId("lock-dose").getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator("#sd-water").getAttribute("readonly"), "");
    await page.locator("#sd-dose").fill("32");
    await eqv("#sd-water", "480");
    await eqv("#sd-ratio", "15");
  });
  await step("ratio locked again: quick ratios still change it; tapping the lit lock keeps it", async () => {
    await page.getByTestId("lock-ratio").click();
    await page.getByTestId("lock-ratio").click();
    assert.equal(await page.getByTestId("lock-ratio").getAttribute("aria-pressed"), "true", "one field is always locked");
    await page.locator("#sd-dose").fill("30");
    await eqv("#sd-water", "450");
    await page.getByRole("group", { name: "Ratio quick toggles" }).getByRole("button", { name: "1:16", exact: true }).click();
    await eqv("#sd-ratio", "16");
    await eqv("#sd-water", "480", "the quick ratio keeps the coffee you just typed");
    await page.getByTestId("lock-dose").click();
    await page.locator("#sd-water").fill("500");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Brew setup fits the phone");
  });
  await step("the ratio calculator has the same locks", async () => {
    await page.getByRole("button", { name: "Ratio calculator" }).click();
    await page.locator("#rc-dose").waitFor();
    await page.locator('[data-testid="lock-water"]').last().click();
    await page.locator("#rc-dose").fill("25");
    await eqv("#rc-water", "500");
    await eqv("#rc-ratio", "20");
    await page.getByRole("button", { name: "Back" }).last().click();
    await page.locator("#rc-dose").waitFor({ state: "detached" });
    await eqv("#sd-dose", "30", "the calculator doesn't touch Brew setup");
  });
  await step("timer: − / + record the pour on the step, in the setting's steps", async () => {
    await page.getByRole("button", { name: "Ready to brew" }).click();
    assert.equal(await page.getByTestId("pour-more").count(), 0, "no − / + before the timer runs");
    await page.getByRole("button", { name: "Start timer" }).click();
    await page.getByTestId("pour-more").click();
    await page.getByTestId("pour-more").click();
    assert.equal(await page.getByTestId("timer-target").textContent(), "64 g");
    assert.equal(await page.getByTestId("pour-planned").textContent(), "+4 g · planned 60 g");
    await page.getByTestId("pour-less").click();
    assert.equal(await page.getByTestId("timer-target").textContent(), "62 g");
    assert.match(await page.getByTestId("steps").locator("li").first().textContent(), /62 g \(\+2 g\)/);
  });
  await step("holding + repeats; the last pour moves the logged water; later targets stay", async () => {
    await page.waitForFunction(() => document.querySelector('[data-testid="timer-target"]')?.textContent === "500 g", null, { timeout: 15000 });
    const b = await page.getByTestId("pour-more").boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
    const held = parseFloat(await page.getByTestId("timer-target").textContent());
    assert.ok(held >= 506, `holding repeats (got ${held})`);
    while (parseFloat(await page.getByTestId("timer-target").textContent()) > 506) await page.getByTestId("pour-less").click();
    assert.equal(await page.getByTestId("timer-target").textContent(), "506 g");
    assert.match(await page.getByTestId("steps").locator("li").last().textContent(), /506 g \(\+6 g\)/, "the drawdown follows the last pour");
    await page.getByRole("button", { name: "Finish" }).click();
    await eqv("#lg-water", "506");
  });
  await step("Save to Brew Log: the steps as brewed, editable; the last pour and the water move together", async () => {
    await page.getByTestId("lg-step-0").waitFor();
    await eqv("#lg-sg0", "62");
    await eqv("#lg-sg2", "506");
    await page.locator("#lg-sg0").fill("64");
    await page.locator("#lg-sg2").fill("510");
    await page.locator("#lg-notes").click();
    await eqv("#lg-water", "510", "editing the last pour moves the water");
    await page.locator("#lg-water").fill("504");
    await page.locator("#lg-notes").click();
    await eqv("#lg-sg2", "504", "editing the water moves the last pour");
    await page.locator("#lg-ss1").fill("8");
    await page.locator("#lg-notes").click();
  });
  await step("the saved brew keeps planned and poured grams; its page and the Brew Log show them", async () => {
    await page.getByRole("button", { name: "Save brew" }).click();
    await page.getByText("Brew saved to the log").waitFor();
    const brews = await (await fetch(`${base}/api/brews`)).json();
    const b = brews.find((x) => x.recipeId === made.id);
    brewId = b.id;
    assert.equal(b.waterG, 504);
    assert.deepEqual(b.steps.map((s) => s.targetWaterG), [60, 300, 500, 500], "the steps stay as planned");
    assert.deepEqual(b.timeline.steps.map((s) => [s.plannedG, s.pouredG]), [[60, 64], [300, null], [500, 504]]);
    assert.equal(b.timeline.steps[1].startSec, 8);
    assert.ok(!b.timeline.entered, "measured by the timer");
    await page.goto(`${base}/#/brew/log/brew-${b.id}`);
    const cells = page.getByTestId("timeline-water");
    await cells.first().waitFor();
    assert.match(await cells.first().textContent(), /64 g\s*\+4 g/);
    await page.goto(`${base}/#/brew/log`);
    const line = page.locator(`[data-testid="brew-${b.id}"] [data-testid="entry-pours"]`);
    await line.waitFor();
    assert.match(await line.textContent(), /2 pours off plan/);
    assert.match(await line.textContent(), /1 step late/);
  });
  await step("Edit brew: the steps can be corrected later; the rest stays", async () => {
    await page.goto(`${base}/#/brew/log/brew-${brewId}`);
    await page.getByRole("button", { name: "More actions for this brew" }).click();
    await page.getByTestId("edit-brew").click();
    await page.locator("#bl-sg0").waitFor();
    // Each step's group has room above its name and below its boxes.
    const pad = await page.locator('[data-testid="bl-step-0"]').evaluate((g) => {
      const r = g.getBoundingClientRect(), name = g.querySelector("strong").getBoundingClientRect();
      const inputs = [...g.querySelectorAll("input")].map((i) => i.getBoundingClientRect().bottom);
      return { top: name.top - r.top, bottom: r.bottom - Math.max(...inputs) };
    });
    assert.ok(pad.top >= 8 && pad.bottom >= 8, `step group spacing ${JSON.stringify(pad)}`);
    await eqv("#bl-sg0", "64");
    await eqv("#bl-sg2", "504");
    await page.locator("#bl-sg0").fill("66");
    await page.locator("#bl-notes").click();
    await page.getByRole("button", { name: "Save brew" }).click();
    await page.getByText("Brew saved", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Close" }).click(); // Edit brew stays open after saving
    await page.locator("#bl-sg0").waitFor({ state: "detached" });
    const b = await (await fetch(`${base}/api/brews`)).json().then((x) => x.find((y) => y.id === brewId));
    assert.deepEqual(b.timeline.steps.map((s) => [s.plannedG, s.pouredG]), [[60, 66], [300, null], [500, 504]]);
    assert.equal(b.waterG, 504);
    assert.equal(b.timeline.steps[1].startSec, 8);
  });
  await step("logged without the timer: the recipe's steps to correct, kept only when changed", async () => {
    await page.goto(`${base}/#/brew/recipes`);
    await page.locator(`[data-testid="recipe-${made.id}"] [data-testid="recipe-brew"]`).click();
    await page.getByTestId("log-without-timer").click();
    await page.getByRole("button", { name: "More info" }).and(page.locator('[title="More about steps as brewed"]')).click();
    await page.getByTestId("lg-steps-note").waitFor();
    assert.match(await page.getByTestId("lg-steps-note").textContent(), /recipe's steps/);
    await page.locator("#lg-ss1").fill("10");
    await page.locator("#lg-notes").click();
    await page.getByRole("button", { name: "Save brew" }).click();
    await page.getByText("Brew saved to the log").waitFor();
    const mine = (await (await fetch(`${base}/api/brews`)).json()).filter((x) => x.recipeId === made.id && x.id !== brewId);
    extra.push(...mine.map((x) => x.id));
    assert.equal(mine.length, 1);
    assert.equal(mine[0].timeline.entered, true);
    assert.equal(mine[0].timeline.steps[1].startSec, 10);
  });
  await step("Settings → Brewing: the grams per tap", async () => {
    // The last step's dialog first finishes closing: its history entry going away would interrupt the load.
    await page.waitForFunction(() => !document.querySelector(".fullscreen") && !history.state?.brewlabDialogDepth);
    await page.goto("about:blank");
    await page.goto(`${base}/#/more/settings/brewing-timer`);
    assert.match(page.url(), /#\/more\/settings\/brewing-timer$/);
    assert.equal(await page.locator(".fullscreen").count(), 0, "no dialog left open");
    await page.getByTestId("pour-step-settings").waitFor();
    await eqv("#pour-step", "2");
    await page.locator("#pour-step").fill("0.5");
    await page.waitForFunction(async (u) => (await (await fetch(u)).json()).settings?.pourStepG === 0.5, `${base}/api/setup`, { timeout: 5000 });
  });
  console.log(`brew adjust: ${n} passed`);
} finally {
  for (const id of [brewId, ...extra].filter(Boolean)) await fetch(`${base}/api/brews/${id}`, { method: "DELETE" });
  await fetch(`${base}/api/recipes/${made.id}`, { method: "DELETE" });
  await put({ pourStepG: 1 });
  await browser.close();
}
