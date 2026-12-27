// Run against a disposable install with demo data: coffee filters in the assistant (changes applied with one tap, new filters from the
// library, brews and recipes that name one) and in Recommend a brew. The AI is stubbed.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175", shots = process.env.SHOTS;
const call = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const out = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path}: ${JSON.stringify(out)}`);
  return out;
};
const find = async (list, id) => (await call("GET", list)).find((x) => x.id === id);
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const shot = async (name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };
const used = (f) => ({ id: f.id, name: f.name, n: 1, place: null });
const cone = await call("POST", "gear", { name: "AF cone", type: "brewer", defaultMethod: "pourover", filterFits: [{ fit: "cone-02" }] });
const flat = await call("POST", "gear", { name: "AF flat", type: "brewer", defaultMethod: "pourover", filterFits: [{ fit: "wave-155" }] });
const one = await call("POST", "filters", { name: "AF first paper", material: "paper", fits: ["cone-02"], count: 40, notes: "Kept" });
const two = await call("POST", "filters", { name: "AF second paper", material: "paper", fits: ["cone-02"] });
const recipe = await call("POST", "recipes", { name: "AF recipe", brewerId: cone.id, method: "pourover", doseG: 15, waterG: 250, filters: [used(one)], steps: [] });
const brew = await call("POST", "brews", { coffee: "AF coffee", brewerId: cone.id, method: "pourover", doseG: 15, waterG: 250, filters: [used(two)] });
const noBrew = { editId: null, coffee: null, inventoryId: null, recipeId: null, brewedOn: null, brewerId: null, grinderId: null, doseG: null, waterG: null, tempC: null, grindSetting: null, rating: null, tasteTags: [], processTags: [], notes: null, totalTimeSec: null, filters: null };
const noRecipe = { editId: null, name: null, brewerId: null, grinderId: null, inventoryId: null, method: null, roastLevel: null, doseG: null, waterG: null, tempC: null, grindSetting: null, notes: null, steps: [], filters: null };
const noFilter = { editId: null, libraryId: null, name: null, brand: null, material: null, color: null, size: null, shape: null, packSize: null, notes: null };
const empty = { brews: [], recipes: [], gear: [], bags: [], waters: [], filters: [], actions: [] };
const answers = {
  "Use the second paper": { ...empty, recipes: [{ ...noRecipe, editId: recipe.id, filters: [used(two)] }] },
  "It had no filter": { ...empty, brews: [{ ...noBrew, editId: brew.id, filters: [] }] },
  "Move it to the flat one": { ...empty, recipes: [{ ...noRecipe, editId: recipe.id, brewerId: flat.id }] },
  "Note about the paper": { ...empty, filters: [{ ...noFilter, editId: one.id, size: "02", shape: "wave-155", notes: "Rinse twice" }] },
  "It is metal": { ...empty, filters: [{ ...noFilter, editId: one.id, material: "metal" }] },
  "Add my V60 papers": { ...empty, filters: [{ ...noFilter, libraryId: "hario-v60-white", name: "Hario V60 White 03", brand: "Hario", material: "paper", color: "white", size: "03", shape: "cone-03", packSize: 100, warnings: [] }] },
  "Add a cloth": { ...empty, filters: [{ ...noFilter, name: "AF cloth", material: "cloth" }] },
  "Log a brew": { ...empty, brews: [{ ...noBrew, coffee: "AF new coffee", brewerId: cone.id, doseG: 15, waterG: 250, filters: [used(two)] }] },
  "Create a recipe": { ...empty, recipes: [{ ...noRecipe, name: "AF new recipe", brewerId: cone.id, method: "pourover", doseG: 15, waterG: 250, filters: [used(one)] }] },
};
try {
  await page.route("**/api/assistant", (route) => route.fulfill({ json: { answer: "Here you go.", warnings: [], lookups: [], ...answers[route.request().postDataJSON().messages.at(-1).text] } }));
  await page.route("**/api/ai", (route) => route.request().method() === "GET" ? route.fulfill({ json: { enabled: true, using: "household" } }) : route.continue());
  // A conversation kept by a version without filter drafts still opens.
  await page.goto(`${base}/#/brew/stash`);
  await page.evaluate(() => localStorage.setItem("brewlab.assistant.1", JSON.stringify({ v: 1, savedAt: Date.now(), edits: {}, focus: null, text: "", messages: [{ role: "user", text: "Hello" },
    { role: "assistant", text: "An older reply.", at: Date.now(), drafts: { brews: [], recipes: [], gear: [], bags: [], waters: [] } }] })));
  await page.reload();
  await page.getByRole("button", { name: "Brewlab assistant", exact: true }).click();
  await page.getByText("An older reply.").waitFor();
  const ask = async (text) => {
    const n = await page.getByText("Here you go.").count();
    await page.locator("#assistant-message").fill(text);
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Here you go.").nth(n).waitFor();
  };
  const lines = () => page.getByTestId("assistant-changes").last().locator("li").allInnerTexts();
  const apply = async (done) => { const n = await page.getByText(`✓ ${done}`).count(); await page.getByTestId("assistant-apply").last().click(); await page.getByText(`✓ ${done}`).nth(n).waitFor(); };

  await ask("Use the second paper");
  assert.deepEqual(await lines(), ["Filter: AF first paper → AF second paper"]);
  await apply("Recipe changed");
  const { updatedAt: _a, filters: now, ...rest } = await find("recipes", recipe.id), { updatedAt: _b, filters: _c, ...was } = recipe;
  assert.deepEqual(now, [used(two)]); for (const k of Object.keys(was)) assert.deepEqual(rest[k], was[k], `${k} is unchanged`);

  await ask("It had no filter");
  assert.deepEqual(await lines(), ["Filter: AF second paper → No filter"]);
  await apply("Brew changed");
  assert.deepEqual((await find("brews", brew.id)).filters, []);

  // Another brewer the recipe's filter doesn't fit: the chat says so, and it's checked in the editor.
  await ask("Move it to the flat one");
  assert.match(await page.getByTestId("assistant-review-why").last().innerText(), /the filter is still AF second paper, which isn't a shape AF flat takes/);
  assert.equal(await page.getByTestId("assistant-apply").count(), 0);

  await ask("Note about the paper");
  assert.deepEqual(await lines(), ["Size: — → 02", "Notes changed", "Shape: Cone 02 (1–4 cups) → Wave / flat-bottom 155"]);
  await shot("assistant-filter-change");
  await apply("Filter changed");
  const f = await find("filters", one.id);
  assert.deepEqual([f.name, f.size, f.notes, f.fits, f.left], ["AF first paper", "02", "Rinse twice", ["wave-155"], 40], "only what the lines say; the count stays");
  await ask("It is metal");
  assert.equal(await page.getByTestId("assistant-apply").count(), 0, "a counted filter turning metal is looked at first");
  await page.getByRole("button", { name: /Review changes to AF first paper/ }).last().click();
  assert.equal(await page.locator("#fe-material").inputValue(), "metal");
  assert.equal(await page.getByTestId("ai-draft-changes").innerText(), "Material: Paper → Metal");
  await page.getByRole("dialog", { name: /Edit AF first paper/ }).getByRole("button", { name: "Back" }).click();

  // New: from the library as its own copy, with what was edited here, once.
  await ask("Add my V60 papers");
  await page.getByRole("button", { name: "Review filter" }).last().click();
  assert.match(await page.getByTestId("ai-draft-note").innerText(), /From Brewlab's filter library/);
  assert.equal(await page.locator("#fe-shape").inputValue(), "cone-03");
  await shot("assistant-filter-draft");
  await page.locator("#fe-name").fill("AF V60 papers");
  await page.getByRole("dialog", { name: "Add a filter" }).getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Review filter" }).last().click();
  assert.equal(await page.locator("#fe-name").inputValue(), "AF V60 papers", "edits are kept while going back to the chat");
  await page.getByRole("dialog", { name: "Add a filter" }).getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("✓ Filter saved").waitFor();
  const added = (await call("GET", "filters")).filter((x) => x.catalogId === "hario-v60-white" && x.size === "03");
  assert.equal(added.length, 1); assert.deepEqual([added[0].name, added[0].packSize, added[0].left], ["AF V60 papers", 100, null]); assert.match(added[0].source, /^https:/);

  await ask("Add a cloth");
  await page.getByRole("button", { name: "Review filter" }).last().click();
  assert.equal(await page.locator("#fe-material").inputValue(), "cloth");
  await page.getByRole("dialog", { name: "Add a filter" }).getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("✓ Filter saved").nth(1).waitFor();
  assert.ok((await call("GET", "filters")).some((x) => x.name === "AF cloth" && x.catalogId == null));

  await ask("Log a brew");
  await page.getByRole("button", { name: /^Review brew/ }).last().click();
  assert.equal(await page.locator("#bl-filter").inputValue(), String(two.id));
  await page.getByRole("dialog").last().getByRole("button", { name: "Back" }).click();
  await ask("Create a recipe");
  await page.getByRole("button", { name: /^Review recipe/ }).last().click();
  assert.equal(await page.locator("#re-filter").inputValue(), String(one.id));
  await page.getByRole("dialog").last().getByRole("button", { name: "Back" }).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the chat fits the phone");

  // Recommend a brew: the filter it picked is in the recipe that opens.
  await page.route("**/api/inventory/*/recommend-brew", (route) => route.fulfill({ json: { name: "AF recommendation", brewerId: cone.id, brewerName: cone.name, grinderId: null, grinderName: null, method: "pourover", coffee: "Coffee",
    doseG: 18, waterG: 300, tempC: 94, grindSetting: null, notes: null, filters: [used(two)], inventoryId: Number(route.request().url().match(/inventory\/(\d+)/)[1]), steps: [{ label: "Pour", detail: null, atSec: 0, targetWaterG: 300 }] } }));
  await page.goto(`${base}/#/brew/stash`); await page.reload();
  await page.getByRole("button", { name: /^More actions for/ }).first().click(); await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.getByTestId("recommended-recipe-editor").waitFor();
  assert.equal(await page.locator("#re-filter").inputValue(), String(two.id));
  assert.deepEqual(errors, []);
  console.log("Coffee filters in the assistant and Recommend a brew passed.");
} catch (e) { await shot("assistant-filters-fail"); throw e; } finally { await browser.close(); }
