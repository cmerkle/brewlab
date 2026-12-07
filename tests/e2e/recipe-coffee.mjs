// Run against a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const request = async (method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); assert.ok(r.ok); return r.json(); };
const bag = (await request("GET", "inventory"))[0];
const recipe = await request("POST", "recipes", { name: "Coffee selector test", doseG: 15, waterG: 250, coffee: "Independent coffee", steps: [] });
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
try {
  await page.goto(`${base}/#/brew/recipes`);
  const card = page.getByTestId(`recipe-${recipe.id}`);
  await card.getByTestId("recipe-toggle").click();
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  const selection = page.getByLabel("Coffee", { exact: true });
  assert.equal(await selection.inputValue(), "custom");
  assert.equal(await page.locator("#re-coffee").inputValue(), "Independent coffee");
  await selection.selectOption(String(bag.id));
  assert.equal(await page.locator("#re-coffee").count(), 0);
  await selection.selectOption("custom");
  assert.equal(await page.locator("#re-coffee").inputValue(), "Independent coffee", "switching back restores unsaved custom text");
  await page.locator("#re-coffee").fill("Another coffee");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved", { exact: true }).waitFor();
  let saved = await request("GET", `recipes/${recipe.id}`);
  assert.equal(saved.coffee, "Another coffee"); assert.equal(saved.inventoryId, null);
  if (await card.getByTestId("recipe-toggle").getAttribute("aria-expanded") !== "true") await card.getByTestId("recipe-toggle").click();
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  assert.equal(await page.locator("#re-coffee").inputValue(), "Another coffee");
  await selection.selectOption(String(bag.id));
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved", { exact: true }).waitFor();
  saved = await request("GET", `recipes/${recipe.id}`);
  assert.equal(saved.inventoryId, bag.id); assert.equal(saved.coffee, bag.name);
  console.log("Recipe coffee selection and legacy custom names survive editing and saving.");
} finally { await browser.close(); await request("DELETE", `recipes/${recipe.id}`); }
