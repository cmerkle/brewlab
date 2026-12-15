// Run against a disposable install with demo data (not DEMO=1).
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
try {
  const gear = await (await fetch(`${base}/api/gear`)).json();
  const brewer = gear.find((g) => g.type === "brewer"), grinder = gear.find((g) => g.type === "grinder");
  let captured;
  await page.route("**/api/ai", (route) => route.fulfill({ json: { enabled: true, using: "household", researchSupported: false } })); // the button needs an AI provider
  await page.route("**/api/inventory/*/recommend-brew", async (route) => {
    captured = route.request().postDataJSON();
    const bagId = Number(route.request().url().match(/inventory\/(\d+)/)[1]);
    await route.fulfill({ json: { name: "Another recommendation", brewerId: brewer.id, brewerName: brewer.name, grinderId: grinder.id, grinderName: grinder.name, method: "pourover", coffee: "Coffee", doseG: 18, waterG: 300, tempC: 94, grindSetting: 5, grindSecondary: null, notes: "Adjust to taste", steps: [{ label: "Prepare", detail: "Rinse first", atSec: 0, targetWaterG: 0 }, { label: "Bloom", detail: "Pour 50 g gently", atSec: 0, targetWaterG: 50 }], inventoryId: bagId, roastLevel: "Light" } });
  });
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: /^More actions for/ }).first().click(); await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
  const form = page.getByTestId("recommend-brew-form");
  const choices = form.locator('button[aria-pressed]');
  assert.ok(await choices.count() >= 3);
  assert.equal(await form.locator('button[aria-pressed="false"]').count(), 0);
  const brewerSection = form.getByRole("region", { name: "Brewers" });
  const grinderSection = form.getByRole("region", { name: "Grinders" });
  const submit = page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" });
  await brewerSection.getByRole("button", { name: "Deselect all" }).click();
  assert.equal(await brewerSection.locator('button[aria-pressed="true"]').count(), 0);
  assert.ok(await submit.isDisabled());
  await brewerSection.getByRole("button", { name: "Select all", exact: true }).click();
  assert.equal(await brewerSection.locator('button[aria-pressed="false"]').count(), 0);
  await grinderSection.getByRole("button", { name: "Deselect all" }).click();
  assert.equal(await grinderSection.locator('button[aria-pressed="true"]').count(), 0);
  assert.ok(await submit.isDisabled());
  await grinderSection.getByRole("button", { name: "Select all", exact: true }).click();
  assert.equal(await grinderSection.locator('button[aria-pressed="false"]').count(), 0);
  const excluded = form.getByRole("group", { name: "Grinders" }).getByRole("button").last();
  await excluded.click();
  assert.equal(await excluded.getAttribute("aria-pressed"), "false");
  await page.locator("#recommend-notes").fill("A sweeter cup");
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.getByRole("button", { name: "Brew now" }).waitFor();
  await page.getByTestId("recommended-recipe-editor").waitFor();
  assert.equal(await page.getByLabel("Brewing technique").count(), 0);
  assert.equal(await page.getByLabel("Grind category").count(), 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "recommendation setup fits the mobile viewport");
  assert.equal(captured.notes, "A sweeter cup");
  assert.equal(captured.grinders.length, gear.filter((g) => g.type === "grinder").length - 1);
  await page.locator("#re-name").fill("");
  await page.getByRole("button", { name: "Brew now" }).click();
  await page.getByText("Enter a recipe name.").waitFor();
  await page.locator("#re-name").fill("Edited recommendation");
  assert.equal(await page.locator("#re-method").inputValue(), "pourover");
  // Coffee, water and ratio work as in Brew setup: the ratio holds and the steps follow the water.
  assert.equal(await page.locator("#re-ratio").inputValue(), "16.7");
  await page.locator("#re-dose").fill("20");
  await page.waitForFunction(() => { const w = Number(document.getElementById("re-water")?.value); return w > 330 && w < 336; }, null, { timeout: 5000 })
    .catch(async () => assert.fail(`water follows the held ratio (got ${await page.locator("#re-water").inputValue()}; coffee ${await page.locator("#re-dose").inputValue()}, ratio ${await page.locator("#re-ratio").inputValue()}, locked: ${(await page.locator('.ratio-lock[aria-pressed="true"]').evaluateAll((els) => els.map((e) => e.dataset.testid))).join(",") || "none"}, focus ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)})`));
  // The ratio is locked to start with (read-only): lock the coffee to type a ratio, which then moves the water.
  assert.equal(await page.locator("#re-ratio").getAttribute("readonly"), "");
  await page.getByTestId("lock-dose").click();
  await page.locator("#re-ratio").fill("15");
  await page.waitForFunction(() => document.getElementById("re-water")?.value === "300", null, { timeout: 5000 });
  assert.equal(await page.locator("#re-st1").inputValue(), "50", "a step's water target scales with the water");
  // Typed one key at a time (as on a phone), the steps scale from where they started, not from each keystroke.
  await page.locator("#re-water").fill("");
  await page.locator("#re-water").pressSequentially("330");
  await page.waitForFunction(() => document.getElementById("re-st1")?.value === "55", null, { timeout: 5000 });
  await page.locator("#re-water").fill("");
  await page.locator("#re-water").pressSequentially("300");
  await page.waitForFunction(() => document.getElementById("re-st1")?.value === "50", null, { timeout: 5000 });
  assert.equal(await page.locator("#re-dose").inputValue(), "20");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Back", exact: true }).click();
  assert.equal(await page.locator("#re-name").inputValue(), "Edited recommendation");

  await page.getByLabel("Step 1 detail").fill("Pour slowly");
  await page.locator("#re-notes").fill("My recipe notes");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved", { exact: true }).waitFor();
  const saved = (await (await fetch(`${base}/api/recipes`)).json()).find((r) => r.name === "Edited recommendation");
  assert.equal(saved.steps[0].detail, "Pour slowly");
  assert.equal(saved.notes, "My recipe notes");
  assert.equal(saved.method, "pourover");
  assert.equal(saved.doseG, 20);
  assert.equal(saved.waterG, 300);
  await page.getByLabel("Step 1 detail").fill("Edited after saving");
  await page.getByRole("button", { name: "Brew now" }).click();
  await page.getByRole("button", { name: "Start timer" }).waitFor();
  await page.getByText("Edited after saving").first().waitFor();
  await page.getByText("Bloom", { exact: true }).first().waitFor();
  console.log("Recommendation: selected gear and notes, save recipe, and brew setup passed.");
} finally { await browser.close(); }
