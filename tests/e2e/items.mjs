// Brewlab items files: Settings → Data exports chosen items, an item's ⋯ → Export Brewlab JSON… exports it with what it uses, the
// title bar's + → Import from Brewlab JSON… imports (what's already here is skipped, the rest is added with its links),
// and a file that isn't one says why. Run on an install with demo data.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3178";
const get = async (p) => (await fetch(`${base}${p}`)).json();
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const step = async (name, fn) => { await fn(); passed++; console.log("  ✓", name); };
const card = () => page.getByTestId("items-card");
const choose = async (name, text) => {
  await page.getByTestId("items-file").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });
};
try {
  let file;
  await step("export: every item by default; one kind can be left out; personal details only when ticked", async () => {
    await page.goto(`${base}/#/more/settings/data`);
    await card().getByTestId("items-export").click();
    const sheet = page.getByTestId("items-export-sheet");
    await sheet.waitFor();
    await sheet.getByTestId("items-all-gear").uncheck();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("items-download").click()]);
    assert.match(dl.suggestedFilename(), /^brewlab-items-\d{4}-\d{2}-\d{2}\.json$/);
    file = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
    assert.equal(file.format, "brewlab-items");
    assert.equal(file.gear.length, 0);
    assert.equal(file.recipes.length, (await get("/api/recipes")).length);
    assert.equal(file.bags.length, (await get("/api/inventory")).length);
    assert.ok(file.bags.every((b) => !("price" in b) && !("notes" in b)), "no personal details");
  });

  await step("import into the same install: everything is already here", async () => {
    await choose("items.json", JSON.stringify(file));
    const sheet = page.getByTestId("items-import-sheet");
    await sheet.getByTestId("items-have").first().waitFor(); // the plan is listed (count() doesn't wait)
    assert.equal(await sheet.getByTestId("items-new").count(), 0);
    assert.ok(await sheet.getByTestId("items-have").count() > 0);
    await sheet.getByTestId("items-nothing-new").waitFor();
    await page.getByTestId("items-done").click();
  });

  await step("a new recipe and bag are added, the recipe linked to the new bag", async () => {
    const bag = { ...file.bags[0], id: 9901, name: "Imported Example Lot" };
    const recipe = { ...file.recipes[0], id: 9902, name: "Imported Example Recipe", inventoryId: 9901 };
    await choose("more.json", JSON.stringify({ ...file, bags: [...file.bags, bag], recipes: [...file.recipes, recipe] }));
    const sheet = page.getByTestId("items-import-sheet");
    await sheet.getByTestId("items-new").nth(1).waitFor(); // count() doesn't wait for the sheet to fill
    assert.equal(await sheet.getByTestId("items-new").count(), 2);
    await page.getByTestId("items-run").click();
    await page.getByTestId("items-result").getByText("2 items added.").waitFor();
    await page.getByTestId("items-done").click();
    const newBag = (await get("/api/inventory")).find((b) => b.name === "Imported Example Lot");
    const newRecipe = (await get("/api/recipes")).find((r) => r.name === "Imported Example Recipe");
    assert.equal(newRecipe.inventoryId, newBag.id);
  });

  await step("a recipe-only file reports that its Aiden settings were left out", async () => {
    const recipe = { ...file.recipes[0], id: 9903, name: "Recipe Only Cup", brewerId: "missing-example-brewer",
      aiden: { profile: { title: "Recipe Only Cup" } } };
    await choose("recipe-only.json", JSON.stringify({ format: file.format, version: file.version, recipes: [recipe] }));
    await page.getByTestId("items-run").click();
    await page.getByTestId("items-notes").getByText(/saved without its Aiden settings.*brewer wasn't imported or matched/).waitFor();
    const saved = (await get("/api/recipes")).find((r) => r.name === recipe.name);
    assert.ok(saved);
    assert.equal(saved.aidenProfile, null);
    await page.getByTestId("items-done").click();
  });

  await step("a file that isn't a Brewlab items file says what it is", async () => {
    await choose("cj.json", JSON.stringify({ coffeejson: "1.3", recipes: [{ name: "x" }] }));
    assert.match(await page.getByTestId("items-error").textContent(), /CoffeeJSON/);
    await page.getByRole("button", { name: "OK" }).click();
  });

  await step("a recipe's ⋯ → Export Brewlab JSON… takes the recipe and what it uses", async () => {
    const r = (await get("/api/recipes")).find((x) => x.brewerId && x.grinderId);
    await page.goto(`${base}/#/brew/recipes`);
    const row = page.getByTestId(`recipe-${r.id}`);
    await row.getByTestId("recipe-toggle").click();
    await row.getByRole("button", { name: /^More actions for / }).click();
    await page.getByTestId("export-json").click();
    await page.getByRole("dialog", { name: `Export ${r.name}` }).waitFor();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("items-download").click()]);
    assert.ok(dl.suggestedFilename().startsWith("brewlab-"));
    const one = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
    assert.deepEqual(one.recipes.map((x) => x.name), [r.name]);
    assert.deepEqual(one.gear.map((g) => g.id).sort(), [r.brewerId, r.grinderId].sort());
  });

  await step("the title bar's + offers New and Import from Brewlab JSON", async () => {
    await page.goto(`${base}/#/brew/gear/brewers`);
    await page.getByRole("button", { name: "Add gear" }).click();
    const items = await page.getByRole("menuitem").allTextContents();
    assert.deepEqual(items, ["From the brewer library…", "New blank brewer…", "Import from Brewlab JSON…"]);
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("add-import").click()]);
    await chooser.setFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
    await page.getByTestId("items-import-sheet").waitFor();
    await page.getByTestId("items-done").click();
    await page.getByRole("button", { name: "Add gear" }).click();
    await page.getByTestId("add-blank").click();
    await page.locator("#ge-name").waitFor(); // the gear editor, empty
  });
  assert.deepEqual(errors, []);
  console.log(` ${passed} passed, 0 failed`);
} finally { await browser.close(); }
