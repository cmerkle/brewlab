// Separate grinder settings survive switching and saving a recipe.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const call = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.ok(r.ok, `${method} ${path}: ${r.status}`);
  return r.json();
};
const ranges = { methods: { pourover: { low: 1, high: 10 } }, secondaryLabel: "Fine dial" };
const first = await call("POST", "/api/gear", { name: "Test first grinder", type: "grinder", units: "clicks", grindRanges: ranges });
const second = await call("POST", "/api/gear", { name: "Test second grinder", type: "grinder", units: "clicks", grindRanges: ranges });
const recipe = await call("POST", "/api/recipes", { name: "Separate dial test", doseG: 15, waterG: 250, method: "pourover", grinderId: first.id, grindSetting: 5, grindSecondary: "B", steps: [] });
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
try {
  await page.goto(`${base}/#/brew/recipes`);
  const card = page.getByTestId(`recipe-${recipe.id}`);
  await card.getByTestId("recipe-toggle").click();
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  assert.equal(await page.locator("#re-grind-secondary").inputValue(), "B");
  await page.locator("#re-grinder").selectOption(second.id);
  assert.equal(await page.locator("#re-grind-secondary").inputValue(), "");
  await page.locator("#re-grind-secondary").fill("C");
  await page.locator("#re-grinder").selectOption(first.id);
  assert.equal(await page.locator("#re-grind-secondary").inputValue(), "B");
  await page.locator("#re-grind-secondary").fill("D");
  await page.locator("#re-grinder").selectOption(second.id);
  assert.equal(await page.locator("#re-grind-secondary").inputValue(), "C");
  await page.locator("#re-grinder").selectOption(first.id);
  assert.equal(await page.locator("#re-grind-secondary").inputValue(), "D");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved", { exact: true }).waitFor();
  assert.equal((await call("GET", `/api/recipes/${recipe.id}`)).grindSecondary, "D");
  console.log("Separate grinder settings survive switching, editing, and saving.");
} finally {
  await browser.close();
  await call("DELETE", `/api/recipes/${recipe.id}`);
  await call("DELETE", `/api/gear/${first.id}`);
  await call("DELETE", `/api/gear/${second.id}`);
}
