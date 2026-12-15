// Log brew without the timer: Brew setup's "Log brew" and a recommendation's "Log brew" go straight to
// Save to Brew Log with setup's numbers; Back returns to Brew setup; nothing is timed and no recipe is saved.
// Run on a disposable instance with demo data. SHOTS=dir saves the two footers.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3178";
const get = async (p) => (await fetch(`${base}${p}`)).json();
const gear = await get("/api/gear");
const brewer = gear.find((g) => g.type === "brewer"), grinder = gear.find((g) => g.type === "grinder");
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const shot = async (name) => process.env.SHOTS && (await page.waitForTimeout(500), await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }));
try {
  // 1. A recipe's Brew setup.
  const before = (await get("/api/brews")).length;
  await page.goto(`${base}/#/brew/recipes`);
  await page.getByTestId("recipe-brew").first().click();
  await page.getByRole("heading", { name: "Brew setup" }).waitFor();
  const dose = await page.locator("#sd-dose").inputValue();
  await shot("setup-footer");
  await page.getByTestId("log-without-timer").click();
  await page.getByRole("heading", { name: "Save to Brew Log" }).waitFor();
  assert.equal(await page.locator("#lg-dose").inputValue(), dose, "setup's dose is logged");
  assert.equal(await page.locator("#lg-time").inputValue(), "", "no timer, no time");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("heading", { name: "Brew setup" }).waitFor();
  await page.getByTestId("log-without-timer").click();
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText("Brew saved to the log").waitFor();
  const logged = await get("/api/brews");
  assert.equal(logged.length, before + 1, "one brew logged");
  assert.equal(logged[0].totalTimeSec, null);
  assert.equal(logged[0].timeline, null, "no timer timeline");

  // 2. A recommendation (AI stubbed): Log brew logs it without saving a recipe.
  const recipesBefore = (await get("/api/recipes")).length;
  await page.route("**/api/ai", (route) => route.fulfill({ json: { enabled: true, using: "household", researchSupported: false } }));
  await page.route("**/api/inventory/*/recommend-brew", async (route) => {
    const bagId = Number(route.request().url().match(/inventory\/(\d+)/)[1]);
    await route.fulfill({ json: { name: "Batch for the week", brewerId: brewer.id, brewerName: brewer.name, grinderId: grinder.id, grinderName: grinder.name, method: "batch", coffee: "Coffee", doseG: 60, waterG: 1000, tempC: 94, grindSetting: null, steps: [{ label: "Fill and start", detail: "", atSec: 0, targetWaterG: 1000 }], inventoryId: bagId, notes: "" } });
  });
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.getByTestId("recommended-recipe-editor").waitFor();
  await shot("recommended-footer");
  await page.getByTestId("recipe-log-brew").click();
  await page.getByRole("heading", { name: "Save to Brew Log" }).waitFor();
  assert.equal(await page.locator("#lg-dose").inputValue(), "60");
  assert.equal(await page.locator("#lg-water").inputValue(), "1000");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("heading", { name: "Brew setup" }).waitFor();
  await page.getByTestId("log-without-timer").click();
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText("Brew saved to the log").waitFor();
  const after = await get("/api/brews");
  assert.equal(after[0].recipeName, "Batch for the week");
  assert.ok(after[0].inventoryId, "logged against the bag");
  assert.equal((await get("/api/recipes")).length, recipesBefore, "Log brew must not save a recipe");
  console.log("Log brew without the timer: from Brew setup and from a recommendation, Back reaches setup, no recipe saved.");
} finally { await browser.close(); }
