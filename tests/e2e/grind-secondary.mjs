// Run against a demo-data instance: BASE=http://127.0.0.1:3161 node grind-secondary.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE || "http://127.0.0.1:3161";
const gear = await (await fetch(`${base}/api/gear`)).json();
const grinders = gear.filter((g) => g.type === "grinder");
assert.ok(grinders.length >= 2);
const response = await fetch(`${base}/api/recipes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Secondary setting test", doseG: 15, waterG: 250, method: "pourover", grinderId: grinders[0].id, grindSetting: 5, grindSecondary: "E", steps: [] }) });
assert.equal(response.status, 200);
const recipe = await response.json();
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
try {
  await page.goto(`${base}/#/brew/recipes`);
  const card = page.getByTestId(`recipe-${recipe.id}`);
  await card.getByTestId("recipe-brew").click();
  const secondary = page.locator("#sd-grind-secondary");
  await secondary.waitFor();
  assert.equal(await secondary.inputValue(), "E");
  await page.locator("#sd-grinder").selectOption(grinders[1].id);
  assert.equal(await secondary.inputValue(), "");
  await page.locator("#sd-grinder").selectOption(grinders[0].id);
  assert.equal(await secondary.inputValue(), "E");
  await secondary.fill("F");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("brewlab.activeBrew") || "null")?.grindSecondary === "F");
  await page.reload();
  await page.getByRole("button", { name: "Finish" }).click();
  assert.equal(await page.locator("#lg-grind-secondary").inputValue(), "F");
  console.log("Secondary settings follow their grinder and survive active-brew recovery.");
} finally {
  await ctx.close(); await browser.close();
}
