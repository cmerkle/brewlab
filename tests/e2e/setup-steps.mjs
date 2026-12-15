// Brew setup's pours, edited for this brew only: edit, remove, add; the last pour is the water; the recipe never changes; the
// timer and the log use the edited steps. Run against a disposable install with demo data: BASE=… node setup-steps.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const json = { "content-type": "application/json" };
const { id: _id, ...copy } = await (await fetch(`${base}/api/recipes/1001`)).json();
const made = await (await fetch(`${base}/api/recipes`, { method: "POST", headers: json, body: JSON.stringify({ ...copy, name: "Setup steps test", doseG: 30, waterG: 500,
  steps: [{ label: "Bloom", targetWaterG: 60, atSec: 0 }, { label: "Pour 1", targetWaterG: 300, atSec: 45 }, { label: "Pour 2", targetWaterG: 500, atSec: 90 }, { label: "Drawdown", targetWaterG: 500, atSec: 150 }] }) })).json();
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const targets = async () => (await page.getByTestId("step-target").allTextContents()).map((t) => parseFloat(t));
const labels = async () => (await page.locator('[data-testid="steps"] .lbl').allTextContents());
const eqv = async (sel, want) => { await page.waitForFunction(([s, w]) => document.querySelector(s)?.value === w, [sel, want], { timeout: 3000 }).catch(async () => assert.equal(await page.locator(sel).inputValue(), want, sel)); };
const saveStep = async () => { await page.getByTestId("step-save").click(); await page.locator("#sd-step-g").waitFor({ state: "detached" }); };
let n = 0, brewId = null;
const step = async (name, fn) => { await fn(); console.log(`  ✓ ${name}`); n++; };
try {
  await page.goto(`${base}/#/brew/recipes`);
  await page.locator(`[data-testid="recipe-${made.id}"] [data-testid="recipe-brew"]`).click();
  await page.locator("#sd-dose").waitFor();
  await step("edit a pour: its grams, time and name, for this brew", async () => {
    await page.getByTestId("step-edit-1").click();
    await page.locator("#sd-step-g").fill("280");
    await page.locator("#sd-step-at").fill("50");
    await page.locator("#sd-step-label").fill("Main pour");
    await saveStep();
    assert.deepEqual(await targets(), [60, 280, 500, 500]);
    assert.match((await labels())[1], /^Main pour/);
    assert.equal(await page.getByTestId("steps-reset").count(), 1);
  });
  await step("edited pours scale with the water", async () => {
    await page.locator("#sd-water").fill("400"); // ratio locked: the coffee follows
    await page.locator("#sd-temp, #sd-grind").first().click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="step-target"]')[3]?.textContent === "400 g");
    assert.deepEqual(await targets(), [48, 224, 400, 400]);
    await page.locator("#sd-water").fill("500");
    await page.locator("#sd-temp, #sd-grind").first().click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="step-target"]')[3]?.textContent === "500 g");
  });
  await step("the last pour is the water: editing it moves the water (and, ratio locked, the coffee)", async () => {
    await page.getByTestId("step-edit-2").click();
    await page.getByTestId("step-last-pour").waitFor();
    await page.locator("#sd-step-g").fill("520");
    await saveStep();
    await eqv("#sd-water", "520");
    await eqv("#sd-dose", "31.2");
    assert.deepEqual(await targets(), [60, 280, 520, 520], "earlier pours stay; the drawdown follows the last pour");
  });
  await step("water locked: the last pour can't move", async () => {
    await page.getByTestId("lock-water").click();
    await page.getByTestId("step-edit-3").click();
    assert.equal(await page.locator("#sd-step-g").getAttribute("readonly"), "");
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.locator("#sd-step-g").waitFor({ state: "detached" });
    await page.getByTestId("lock-ratio").click();
  });
  await step("remove and add steps", async () => {
    await page.getByTestId("step-remove-0").click();
    assert.deepEqual(await targets(), [280, 520, 520]);
    await page.getByTestId("step-add").click();
    await page.locator("#sd-step-label").fill("Swirl");
    await page.locator("#sd-step-g").fill("");
    await page.locator("#sd-step-at").fill("20");
    await saveStep();
    assert.deepEqual((await labels()).map((l) => l.split(" —")[0]), ["Swirl", "Main pour", "Pour 2", "Drawdown"], "kept in time order");
  });
  await step("the recipe is unchanged; the timer and the log use this brew's steps", async () => {
    const r = await (await fetch(`${base}/api/recipes/${made.id}`)).json();
    assert.deepEqual(r.steps.map((s) => s.targetWaterG), [60, 300, 500, 500]);
    await page.getByTestId("log-without-timer").click();
    await page.locator("#lg-notes").waitFor();
    await page.getByRole("button", { name: "Save brew" }).click();
    await page.getByText("Brew saved to the log").waitFor();
    const b = (await (await fetch(`${base}/api/brews`)).json()).find((x) => x.recipeId === made.id);
    brewId = b.id;
    assert.deepEqual(b.steps.map((s) => [s.label, s.targetWaterG, s.atSec]), [["Swirl", null, 20], ["Main pour", 280, 50], ["Pour 2", 520, 90], ["Drawdown", 520, 150]]);
    assert.equal(b.waterG, 520);
  });
  await step("Use the recipe's steps puts them back", async () => {
    await page.goto(`${base}/#/brew/recipes`);
    await page.locator(`[data-testid="recipe-${made.id}"] [data-testid="recipe-brew"]`).click();
    await page.getByTestId("step-remove-0").click();
    await page.getByTestId("steps-reset").click();
    assert.deepEqual(await targets(), [60, 300, 500, 500]);
    assert.equal(await page.getByTestId("steps-reset").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "fits the phone");
  });
  console.log(`setup steps: ${n} passed`);
} finally {
  if (brewId) await fetch(`${base}/api/brews/${brewId}`, { method: "DELETE" });
  await fetch(`${base}/api/recipes/${made.id}`, { method: "DELETE" });
  await browser.close();
}
