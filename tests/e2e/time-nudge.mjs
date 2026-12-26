// Timing for a different dose (Settings → Timing for a different dose; Brew setup's field).
// Run against a disposable install with demo data: BASE=… node time-nudge.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const put = (body) => fetch(`${base}/api/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const recipe = await (await fetch(`${base}/api/recipes/1001`)).json();
const lastAt = recipe.steps.at(-1).atSec;
assert.ok(lastAt > 0, "recipe 1001 has timed steps");
const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const made = [];
try {
  await put({ timeNudge: { enabled: false, percent: 20 } });
  await page.goto(`${base}/#/brew/recipes`);
  await page.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click();
  await page.locator("#sd-dose").waitFor();
  // Off by default, and nothing to show at the recipe's own dose.
  assert.equal(await page.locator("#sd-timing").count(), 0);
  await page.locator("#sd-dose").fill(String(recipe.doseG * 2));
  assert.equal(await page.locator("#sd-timing").inputValue(), "");
  assert.equal(await page.getByTestId("time-nudge").count(), 0);
  await page.locator("#sd-timing").fill("20");
  const stretched = Math.round(lastAt * 1.2);
  await page.getByTestId("time-nudge").getByText(`last step at ${fmt(stretched)} instead of ${fmt(lastAt)}`).waitFor();
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByRole("button", { name: "Start timer" }).waitFor();
  assert.ok(await page.getByText(fmt(stretched)).count() > 0, "the timer's step list uses the stretched times");

  // The setting fills the field; a smaller dose shortens the steps.
  await put({ timeNudge: { enabled: true, percent: 20 } });
  await page.goto(`${base}/#/more/settings/brewing-adjust`);
  await page.reload();
  await page.getByTestId("time-nudge-settings").waitFor();
  assert.equal(await page.locator("#tn-percent").inputValue(), "20");
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click();
  await page.locator("#sd-dose").waitFor();
  assert.equal(await page.locator("#sd-timing").count(), 0, "hidden at the recipe's own dose even with the setting on");
  await page.locator("#sd-dose").fill(String(recipe.doseG / 2));
  assert.equal(await page.locator("#sd-timing").inputValue(), "20");
  await page.getByTestId("time-nudge").getByText(`last step at ${fmt(Math.round(lastAt / 1.2))}`).waitFor();
  await page.getByRole("button", { name: "Use recipe timing" }).click();
  assert.equal(await page.getByTestId("time-nudge").count(), 0, "Use recipe timing turns it off for this brew");
  await page.waitForFunction(() => document.getElementById("sd-timing")?.value === "", null, { timeout: 5000 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Brew setup fits the phone");

  // A recipe without timed steps has nothing to stretch; one whose text names times gets a note.
  const { id: _id, ...copy } = recipe;
  const make = async (name, steps) => (await (await fetch(`${base}/api/recipes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...copy, name, steps }) })).json()).id;
  const untimed = await make("Untimed test recipe", [{ label: "Pour to 100g", targetWaterG: 100, atSec: 0 }, { label: "Pour to 300g", targetWaterG: 300, atSec: 0 }].map((x) => ({ ...x, targetWaterG: Math.round(x.targetWaterG * recipe.waterG / 300) })));
  const texty = await make("Time text test recipe", [{ label: "Bloom", targetWaterG: Math.round(recipe.waterG / 6), atSec: 0, detail: "Wait 30 seconds" }, { label: "Finish", targetWaterG: recipe.waterG, atSec: 45, detail: "Done by 2:30" }]);
  made.push(untimed, texty);
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.locator(`[data-testid="recipe-${untimed}"] [data-testid="recipe-brew"]`).click();
  await page.locator("#sd-dose").fill(String(recipe.doseG * 2));
  await page.locator("#sd-water").waitFor();
  assert.equal(await page.locator("#sd-timing").count(), 0, "no timing field for a recipe without timed steps");
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.locator(`[data-testid="recipe-${texty}"] [data-testid="recipe-brew"]`).click();
  await page.locator("#sd-dose").fill(String(recipe.doseG * 2));
  await page.getByTestId("time-nudge-text").waitFor();
  // A scaled long step must be rejected before a timer can create a brew the API can't save.
  const long = await make("Long timing test", [{ label: "Steep", targetWaterG: recipe.waterG, atSec: 32400 }]);
  made.push(long);
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.locator(`[data-testid="recipe-${long}"] [data-testid="recipe-brew"]`).click();
  await page.locator("#sd-dose").fill(String(recipe.doseG * 2));
  await page.getByRole("alert").getByText(/exceed the supported limit/).waitFor();
  assert.ok(await page.getByRole("button", { name: "Ready to brew" }).isDisabled());
  console.log("Timing for a different dose: off by default, field in Brew setup, setting fills it, timer uses it, hidden when it can't apply, time text noted.");
} finally {
  for (const id of made) await fetch(`${base}/api/recipes/${id}`, { method: "DELETE" });
  await put({ timeNudge: { enabled: false, percent: 20 } });
  await browser.close();
}
