// Run against a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
let made;
try {
  await page.goto(`${base}/#/brew/log`);
  await page.getByRole("button", { name: "Log a brew manually" }).click();
  const form = page.getByTestId("brew-form");
  await form.getByRole("group", { name: "Ratio quick toggles" }).getByRole("button", { name: "1:15", exact: true }).click();
  await form.locator("#bl-dose").fill("20");
  await page.waitForFunction(() => document.getElementById("bl-water")?.value === "300");
  assert.equal(await form.locator("#bl-water").inputValue(), "300");
  await form.getByRole("group", { name: "Water units" }).getByRole("button", { name: "oz" }).click();
  await page.waitForFunction(() => document.getElementById("bl-water")?.value === "10.6");
  assert.equal(await form.locator("#bl-water").inputValue(), "10.6");
  await form.getByRole("group", { name: "Water units" }).getByRole("button", { name: "g", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("bl-water")?.value === "300");
  assert.equal(await form.locator("#bl-water").inputValue(), "300");
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText("Brew saved", { exact: true }).waitFor();
  const brews = await (await fetch(`${base}/api/brews`)).json();
  made = brews.find((b) => b.doseG === 20 && b.waterG === 300 && !b.recipeId && !b.coffee);
  assert.ok(made);
  await page.getByTestId(`brew-${made.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  assert.equal(await form.locator("#bl-ratio").inputValue(), "15");
  await form.locator("#bl-dose").fill("30");
  assert.equal(await form.locator("#bl-water").inputValue(), "450");
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText("Brew saved", { exact: true }).waitFor();
  const saved = (await (await fetch(`${base}/api/brews`)).json()).find((b) => b.id === made.id);
  assert.equal(saved.doseG, 30); assert.equal(saved.waterG, 450);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Log a brew manually" }).click();
  const recipe = (await (await fetch(`${base}/api/recipes`)).json())[0];
  await form.locator("#bl-recipe").selectOption(String(recipe.id));
  await page.waitForFunction((expected) => Number(document.getElementById("bl-dose")?.value) === expected, recipe.doseG);
  assert.equal(Number(await form.locator("#bl-water").inputValue()), recipe.waterG);
  await form.locator("#bl-dose").fill(String(recipe.doseG * 2));
  await page.waitForFunction((expected) => Number(document.getElementById("bl-water")?.value) === expected, recipe.waterG * 2);
  console.log("Manual brew ratio, units, editing and persistence passed.");
} finally {
  if (made) await fetch(`${base}/api/brews/${made.id}`, { method: "DELETE" });
  await browser.close();
}
