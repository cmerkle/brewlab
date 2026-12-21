// Run on a disposable demo-data instance.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3171";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
async function checkDiscard(field) {
  await page.locator(field).fill("Unsaved edit");
  page.once("dialog", d => d.dismiss());
  await page.getByRole("dialog").last().getByRole("button", { name: "Back", exact: true }).click();
  assert.equal(await page.locator(field).inputValue(), "Unsaved edit");
  page.once("dialog", d => d.accept());
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.locator(field).waitFor({ state: "detached" });
}
try {
  await page.goto(`${base}/#/brew/recipes`);
  await page.locator('[data-testid="recipe-1001"] [data-testid="recipe-toggle"]').click();
  await page.locator('[data-testid="recipe-1001"]').getByRole("button", { name: "Edit" }).click();
  await checkDiscard("#re-name");
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: "Add a bag" }).click().then(() => page.getByTestId("add-new").click());
  await checkDiscard("#bf-name");
  await page.goto(`${base}/#/brew/log`);
  const entry = page.locator('[data-testid="brew-1"]');
  await entry.getByRole("button", { name: "More actions for this entry" }).click();
  await entry.getByTestId("edit-brew").click();
  await checkDiscard("#bl-notes");
  await page.goto(`${base}/#/discover/avoid`);
  await page.getByRole("button", { name: "Add to avoid list" }).click();
  await checkDiscard("#a-name");
  console.log("Recipe, bag, brew, and Discover forms protect unsaved edits.");
} finally { await browser.close(); }
