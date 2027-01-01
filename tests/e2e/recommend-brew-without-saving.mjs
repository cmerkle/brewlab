// Run on a disposable instance with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3178";
const gear = await (await fetch(`${base}/api/gear`)).json();
const before = await (await fetch(`${base}/api/recipes`)).json();
const brewer = gear.find((g) => g.type === "brewer"), grinder = gear.find((g) => g.type === "grinder");
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
try {
  await page.route("**/api/ai", (route) => route.fulfill({ json: { enabled: true, using: "household", researchSupported: false } })); // the button needs an AI provider
  await page.route("**/api/inventory/*/recommend-brew", async (route) => {
    const bagId = Number(route.request().url().match(/inventory\/(\d+)/)[1]);
    await route.fulfill({ json: { name: "One-off brew", brewerId: brewer.id, brewerName: brewer.name, grinderId: grinder.id, grinderName: grinder.name, method: "pourover", coffee: "Coffee", doseG: 18, waterG: 300, tempC: 94, grindSetting: 5, steps: [{ label: "Bloom", detail: "Pour gently", atSec: 0, targetWaterG: 50 }], inventoryId: bagId, notes: "" } });
  });
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: /^More actions for/ }).first().click(); await page.getByRole("menuitem", { name: "Recommend a brew…" }).dispatchEvent("click");
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.getByTestId("recommended-recipe-editor").waitFor();
  let asked = "";
  page.once("dialog", (dialog) => { asked = dialog.message(); return dialog.dismiss(); });
  await page.getByRole("button", { name: "Back", exact: true }).click();
  assert.match(asked, /Discard this recommendation/, "closing an unsaved recommendation asks first");
  await page.getByTestId("recommended-recipe-editor").waitFor();
  await page.getByLabel("Step 1 detail").fill("One-off instruction");
  await page.getByRole("button", { name: "Brew now" }).click();
  await page.getByRole("button", { name: "Start timer" }).waitFor();
  await page.getByText("One-off instruction").first().waitFor();
  const after = await (await fetch(`${base}/api/recipes`)).json();
  assert.equal(after.length, before.length, "Brew now must not save a recipe");
  console.log("Edited recommendation can be brewed without saving a recipe.");
} finally { await browser.close(); }
