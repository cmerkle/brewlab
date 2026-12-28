// Run against a demo-data instance: BASE=http://127.0.0.1:3161 node grind-secondary.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE || "http://127.0.0.1:3161";
const gear = await (await fetch(`${base}/api/gear`)).json();
const grinders = gear.filter((g) => g.type === "grinder");
assert.ok(grinders.length >= 2);
const existingZp6 = gear.find((g) => g.catalogId === "zp6");
const zp6 = existingZp6 ?? await (await fetch(`${base}/api/gear/from-catalog`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ catalogId: "zp6" }) })).json();
const updated = await fetch(`${base}/api/gear/${grinders[0].id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...grinders[0], grindRanges: { ...(grinders[0].grindRanges ?? { methods: {} }), secondaryLabel: "Micro setting" } }) });
assert.equal(updated.status, 200);
const response = await fetch(`${base}/api/recipes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: `Secondary setting test ${Date.now()}`, doseG: 15, waterG: 250, method: "pourover", grinderId: grinders[0].id, grindSetting: 5, grindSecondary: "E", steps: [] }) });
assert.equal(response.status, 200);
const recipe = await response.json();
const blank = await fetch(`${base}/api/recipes`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "Recipe without a grinder", doseG: 15, waterG: 250, method: "pourover", steps: [] }),
});
assert.equal(blank.status, 200);
const withoutGrinder = await blank.json();
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept()); // leaving a form with something in it asks
try {
  await page.goto(`${base}/#/brew/recipes`);
  const blankCard = page.getByTestId(`recipe-${withoutGrinder.id}`);
  await blankCard.getByTestId("recipe-toggle").click();
  const picker = blankCard.getByLabel("Grinder", { exact: true });
  const result = blankCard.getByTestId(`rc${withoutGrinder.id}-grind`);
  assert.equal(await picker.inputValue(), "");
  assert.equal(await result.count(), 0, "no empty grind message under the picker");
  await picker.selectOption(grinders[0].id);
  assert.match(await result.textContent(), /nothing to convert from/);
  await picker.selectOption("");
  assert.equal(await result.count(), 0, "returning to the original removes the message");

  const card = page.getByTestId(`recipe-${recipe.id}`);
  await card.getByTestId("recipe-brew").click();
  const secondary = page.locator("#sd-grind-secondary");
  await secondary.waitFor();
  assert.equal(await secondary.inputValue(), "E");
  assert.equal(await page.locator('label[for="sd-grind-secondary"]').textContent(), "Micro setting (optional)");
  await page.locator("#sd-grinder").selectOption(grinders[1].id);
  assert.equal(await secondary.count(), 0);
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
  await page.evaluate(() => localStorage.removeItem("brewlab.activeBrew"));
  await page.goto(`${base}/#/brew/gear/grinders`);
  await page.getByTestId(`gear-${grinders[0].id}`).getByRole("button", { name: "Edit" }).click();
  assert.equal(await page.getByRole("switch", { name: "This grinder has a separate secondary adjustment" }).isChecked(), true);
  assert.equal(await page.locator("#ge-secondary-label").inputValue(), "Micro setting");
  console.log("The grinder editor exposes the configured adjustment name.");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.reload();
  await page.getByTestId(`gear-${zp6.id}`).getByRole("button", { name: "Edit" }).click();
  assert.equal(await page.getByRole("checkbox", { name: "Can do Turkish" }).isChecked(), false);
  assert.equal(await page.getByRole("checkbox", { name: "Can do Espresso" }).isChecked(), false);
  console.log("The ZP6 defaults to Turkish and espresso disabled.");
} finally {
  await ctx.close(); await browser.close();
}
