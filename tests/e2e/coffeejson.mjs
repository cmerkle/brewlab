// Run against a disposable install with demo data: open a CoffeeJSON recipe (link and file) as a draft in the recipe
// editor with your own grinder's setting, convert it by switching grinders, save it, then share it back as CoffeeJSON
// (it goes on as it came, with the change). Then a roaster's bag: its coffee into the Stash, its recommended recipe linked
// to the bag, and the bag shared back without anything personal.
// Fictional recipes and registry ids (so the demo's library gear doesn't match them); grinder ranges from the
// converter's test fixture (the worked example: ZP6 5.0 rotations = K6 90 clicks).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const request = async (method, p, body) => {
  const r = await fetch(`${base}/api/${p}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(j)}`);
  return j;
};
const spec = JSON.parse(fs.readFileSync(new URL("../fixtures/spec-grinders.json", import.meta.url)));
let passed = 0;
const ok = (msg) => { passed++; console.log(`✓ ${msg}`); };

const mill = await request("POST", "gear", { ...spec.zp6, name: "Test Mill Z", type: "grinder", coffeejsonId: "test-mill-z" });
const clicker = await request("POST", "gear", { ...spec.k6, name: "Test Clicker K", type: "grinder" });
const cone = await request("POST", "gear", { name: "Test Cone", type: "brewer", category: "cone-dripper", defaultMethod: "pourover", coffeejsonId: "test-cone" });
const recipe = (title, extra = {}) => ({
  title, method: "pour_over", brewer: { id: "test-cone", label: "Test Cone" }, coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" },
  water_temp: { value: 94, unit: "celsius" }, grind: { grinder: { id: "test-mill-z", label: "Test Mill Z" }, setting: "5.0 rotations" },
  steps: [{ kind: "prep", instruction: "rinse the filter" }, { kind: "bloom", at_s: 0, to_water: { value: 40, unit: "gram" } }, { at_s: 45, to_water: { value: 250, unit: "gram" } }],
  ...extra,
});
const link = `https://coffeejson.org/r?d=${zlib.deflateSync(Buffer.from(JSON.stringify({ coffeejson: "1.3", recipes: [recipe("Linked Cone Cup")] }))).toString("base64url")}`;
const made = [];

const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"], acceptDownloads: true })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.goto(`${base}/#/brew/recipes`);
  // Recipes' + → Import from CoffeeJSON… → paste a link.
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-coffeejson").click();
  const sheet = page.getByTestId("cj-import");
  await sheet.getByLabel("Link").fill("not a link");
  await sheet.getByTestId("cj-open-link").click();
  await sheet.getByText(/isn't a link or a CoffeeJSON file/).waitFor();
  ok("a pasted non-link says so");
  await sheet.getByLabel("Link").fill(link);
  await sheet.getByTestId("cj-open-link").click();

  // The editor opens with the recipe and your own grinder's setting, as the recipe says.
  await page.getByRole("heading", { name: "New recipe" }).waitFor();
  assert.equal(await page.locator("#re-name").inputValue(), "Linked Cone Cup");
  const note = page.getByTestId("ai-draft-note");
  await note.getByText("Opened from CoffeeJSON. Check it, then save it or brew it.").waitFor();
  await note.getByText("Grind: Test Mill Z, 5.0 rotations, as the recipe says.").waitFor();
  assert.match(await page.locator("#re-notes").inputValue(), /Before you start:\n- Prep: rinse the filter/);
  ok("a link opens as an unsaved draft: name, note, your grinder's setting, prep in the notes");

  // Switching to another grinder converts the setting (the editor's own conversion): 5.0 rotations → 90 clicks.
  await page.locator("#re-grinder").selectOption(clicker.id);
  await page.waitForFunction(() => document.querySelector("#re-grind")?.value === "90");
  ok("switching grinders converts it (5.0 rotations → 90 clicks)");

  // Saving keeps the editor open (Brew now is still a tap away, as for a recommended recipe); Back then closes without asking.
  await page.getByRole("button", { name: "Save recipe" }).click();
  let saved = null;
  for (let i = 0; i < 40 && !saved; i++) { saved = (await request("GET", "recipes")).find((r) => r.name === "Linked Cone Cup"); if (!saved) await page.waitForTimeout(250); }
  let prompted = null;
  const noPrompt = (d) => { prompted = d.message(); d.dismiss(); };
  page.on("dialog", noPrompt);
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByRole("heading", { name: "New recipe" }).waitFor({ state: "detached" });
  page.off("dialog", noPrompt);
  assert.equal(prompted, null, "no prompt once it's saved");
  assert.ok(saved, "saved");
  made.push(saved.id);
  assert.deepEqual([saved.brewerId, saved.grinderId, saved.grindSetting, saved.doseG, saved.waterG, saved.tempC], [cone.id, clicker.id, 90, 15, 250, 94]);
  assert.deepEqual(saved.steps.map((s) => [s.atSec, s.targetWaterG]), [[0, 40], [45, 250]]);
  ok("saved with the brewer, converted grind and steps");

  // Share it back: the sheet has the link and the file; the link opens to the same recipe.
  await page.reload();
  const card = page.locator("article", { has: page.getByText("Linked Cone Cup", { exact: true }) }).first();
  await card.getByTestId("recipe-toggle").click();
  await card.getByRole("button", { name: "More actions for Linked Cone Cup" }).click();
  await page.getByRole("menuitem", { name: "Share as CoffeeJSON…" }).click();
  const share = page.getByTestId("cj-share");
  await share.getByTestId("cj-copy-link").waitFor();
  await share.getByTestId("cj-share-carried").waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), share.getByTestId("cj-save-file").click()]);
  assert.equal(download.suggestedFilename(), "linked-cone-cup.json");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cj-e2e-")), "out.json");
  await download.saveAs(file);
  const out = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(out.coffeejson, "1.4");
  // It goes on as it came (the sender's brewer and prep step), with what was changed replaced (the grind).
  assert.deepEqual(out.recipes[0].brewer, { id: "test-cone", label: "Test Cone" });
  assert.deepEqual(out.recipes[0].steps, recipe("x").steps);
  assert.deepEqual(out.recipes[0].grind, { grinder: { id: "custom", label: "Test Clicker K" }, setting: "90 clicks" });
  ok("Share as CoffeeJSON saves the file: as it came, with the converted grind as your setting");
  await page.getByRole("button", { name: "Back" }).last().click();

  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-coffeejson").click();
  await page.getByTestId("cj-import").getByLabel("Link").fill(link);
  await page.getByTestId("cj-open-link").click();
  await page.getByTestId("recipe-log-brew").click();
  await page.getByRole("heading", { name: "Save to Brew Log" }).waitFor();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  ok("Log brew on an imported recipe opens the log without a timer");

  // A file with two recipes: pick one.
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-coffeejson").click();
  const two = path.join(path.dirname(file), "two.coffeejson");
  fs.writeFileSync(two, JSON.stringify({ coffeejson: "1.3", recipes: [recipe("File Cup One"), recipe("File Cup Two", { water: { value: 300, unit: "gram" } })] }));
  await page.getByTestId("cj-import").locator("#cj-file").setInputFiles(two);
  await page.getByTestId("cj-pick-row").filter({ hasText: "File Cup Two" }).getByTestId("cj-pick").click();
  assert.equal(await page.locator("#re-name").inputValue(), "File Cup Two");
  ok("a file with two recipes lists them to open");
  // Closing an unsaved opened recipe asks first.
  let asked = null;
  page.once("dialog", (d) => { asked = d.message(); d.accept(); });
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByRole("heading", { name: "New recipe" }).waitFor({ state: "detached" });
  assert.equal(asked, "Discard this recipe? It hasn't been saved.");
  assert.equal((await request("GET", "recipes")).some((r) => r.name === "File Cup Two"), false);
  ok("closing it unsaved asks first and saves nothing");
  // Back on the list; Back again closes it.
  await page.getByTestId("cj-pick-row").first().waitFor();
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("cj-import").waitFor({ state: "detached" });

  // A damaged file: said at the top of the list; with one good recipe, in the editor it opens straight into.
  const damaged = async (body) => {
    await page.getByRole("button", { name: "New recipe" }).click();
    await page.getByTestId("add-coffeejson").click();
    await page.getByTestId("cj-import").getByLabel("Link").fill(`https://coffeejson.org/r?d=${Buffer.from(JSON.stringify({ coffeejson: "1.4", ...body })).toString("base64url")}`);
    await page.locator("#cj-link").press("Enter");
  };
  await damaged({ beans: [false], recipes: [recipe("Lone Cup"), null] });
  await page.getByTestId("ai-draft-note").getByText("left out 1 damaged coffee and 1 damaged recipe").waitFor();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByRole("heading", { name: "New recipe" }).waitFor({ state: "detached" });
  await damaged({ beans: [{ name: "Test Lot A" }, 3, { name: "Test Lot B" }], recipes: [recipe("Listed Cup")] });
  await page.getByTestId("cj-beans").waitFor();
  assert.ok(await page.evaluate(() => { const a = document.activeElement; return a.tagName === "P" && !!a.closest('[data-testid="cj-import"]'); }), "focus is on the results");
  const top = await page.getByTestId("cj-doc-warning").boundingBox(), first = await page.getByTestId("cj-beans").boundingBox();
  assert.ok(top.y < first.y, "what was left out is said before the list");
  await page.getByRole("button", { name: "Add to Stash… Test Lot B" }).waitFor();
  await page.getByRole("button", { name: "Open Listed Cup" }).waitFor();
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("cj-import").waitFor({ state: "detached" });
  ok("damaged entries are said in the editor and above the list; focus and button names follow");

  // A roaster's bag: one coffee, two recipes (one their pick), opened from Add a bag.
  const bean = { name: "Kiambu Test Lot", roaster: { name: "Example Roastery" }, origin: { type: "single", items: [{ country: "KE", region: "Kiambu" }] },
    process: ["washed"], roast_level: "light", roast_date: "2026-11-30", rest_days: { min: 7, max: 30 }, roaster_notes: ["blackcurrant", "lime"], description: "Bright and juicy.", varietals: ["SL28"] };
  const bagFile = path.join(path.dirname(file), "bag.json");
  fs.writeFileSync(bagFile, JSON.stringify({ coffeejson: "1.3", beans: [bean], recipes: [recipe("Roaster Cone", { recommended: true }), recipe("Roaster Press", { method: "french_press" })] }));
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: "Add a bag" }).click();
  await page.getByTestId("add-coffeejson").click();
  await page.getByTestId("cj-import").locator("#cj-file").setInputFiles(bagFile);
  const beanRow = page.getByTestId("cj-bean");
  await beanRow.getByText("Kiambu Test Lot").waitFor();
  await page.getByTestId("cj-pick-row").filter({ hasText: "Roaster Cone" }).getByTestId("cj-recommended").waitFor();
  ok("a bag file lists its coffee and recipes, the roaster's pick marked");
  await beanRow.getByTestId("cj-bean-add").click();
  const form = page.getByTestId("bag-form");
  await form.getByText(/From CoffeeJSON: the coffee as its roaster describes it/).waitFor();
  assert.deepEqual(await Promise.all(["#bf-name", "#bf-roaster", "#bf-origin", "#bf-roastDate"].map((id) => form.locator(id).inputValue())), ["Kiambu Test Lot", "Example Roastery", "Kenya", "2026-11-30"]);
  assert.match(await form.locator("#bf-notes").inputValue(), /Example Roastery says: “Bright and juicy\.”[\s\S]*Region: Kiambu\./);
  assert.equal(await form.locator("#bf-variety").inputValue(), "SL28");
  await page.getByRole("button", { name: "Save bag" }).click();
  await beanRow.getByTestId("cj-bean-have").waitFor();
  const bag = (await request("GET", "inventory")).find((b) => b.name === "Kiambu Test Lot");
  assert.ok(bag?.fromCoffeeJson, "saved with what came in");
  assert.deepEqual([bag.processMethod, bag.roastLevel, bag.tastingNotes, bag.restWindow], ["Washed", "Light", ["blackcurrant", "lime"], { rest: 7, peakEnd: 30 }]);
  ok("Add to Stash fills the bag editor from the coffee; saved, it's marked in your Stash");
  // Its recipe opens linked to that bag.
  await page.getByTestId("cj-pick-row").filter({ hasText: "Roaster Cone" }).getByTestId("cj-pick").click();
  await page.waitForFunction((id) => document.querySelector("#re-bag")?.value === String(id), bag.id);
  await page.getByRole("button", { name: "Save recipe" }).click();
  let linked = null;
  for (let i = 0; i < 40 && !linked; i++) { linked = (await request("GET", "recipes")).find((r) => r.name === "Roaster Cone"); if (!linked) await page.waitForTimeout(250); }
  assert.equal(linked?.inventoryId, bag.id);
  made.push(linked.id);
  ok("its recipe opens linked to the new bag");
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("cj-import").waitFor({ state: "detached" });

  // Share the bag (with its recipe): the coffee as it came; nothing personal.
  await request("PUT", `inventory/${bag.id}`, { amountG: 250, price: 19.5, purchaseDate: "2026-12-02", rating: 4.5, notes: "private thoughts" });
  await page.reload();
  const bagCard = page.getByTestId(`bag-${bag.id}`);
  await bagCard.getByRole("button", { name: "More actions for Kiambu Test Lot" }).click();
  await page.getByRole("menuitem", { name: "Share as CoffeeJSON…" }).click();
  const bagShare = page.getByTestId("cj-share");
  await bagShare.getByTestId("cj-share-recipes").waitFor();
  await bagShare.getByTestId("cj-share-notes").waitFor();
  // Recipes are opt-in; the roaster's own notes (unchanged from their CoffeeJSON) start ticked.
  assert.equal(await bagShare.getByTestId("cj-share-recipes").isChecked(), false, "recipes start unticked");
  await bagShare.getByTestId("cj-share-notes").and(page.locator(":checked")).waitFor();
  await bagShare.getByTestId("cj-share-recipes").check();
  await bagShare.getByTestId("cj-share-recipe-list").getByText("Roaster Cone").waitFor();
  await bagShare.getByTestId("cj-share-preview").locator("summary").click();
  await bagShare.getByTestId("cj-share-preview").getByText("Roaster Cone").first().waitFor();
  await bagShare.getByTestId("cj-copy-link").waitFor();
  const [bagDl] = await Promise.all([page.waitForEvent("download"), bagShare.getByTestId("cj-save-file").click()]);
  const bagOut = path.join(path.dirname(file), "bag-out.json");
  await bagDl.saveAs(bagOut);
  const shared = JSON.parse(fs.readFileSync(bagOut, "utf8"));
  assert.deepEqual(shared.beans[0], bean);
  assert.deepEqual(shared.recipes.map((r) => r.title), ["Roaster Cone"]);
  assert.ok(!/19\.5|2026-12-02|private thoughts|4\.5|amountG|price|purchase/.test(JSON.stringify(shared)), "nothing personal");
  ok("Share as CoffeeJSON on a bag: recipes opt-in (listed, previewed), the roaster's notes ticked, the coffee as it came, nothing personal");
  await page.getByRole("button", { name: "Back" }).last().click();
  made.bags = [bag.id];

  // The same file again: the coffee is already in the Stash, so it offers "Add another bag…"; a recipe opened after that
  // links to the new bag, not the one you had.
  await page.getByRole("button", { name: "Add a bag" }).click();
  await page.getByTestId("add-coffeejson").click();
  await page.getByTestId("cj-import").locator("#cj-file").setInputFiles(bagFile);
  await beanRow.getByTestId("cj-bean-add").getByText("Add another bag…").waitFor();
  await beanRow.getByTestId("cj-bean-add").click();
  await form.waitFor();
  await page.getByRole("button", { name: "Save bag" }).click();
  await form.waitFor({ state: "detached" });
  const second = (await request("GET", "inventory")).filter((b) => b.name === "Kiambu Test Lot").find((b) => b.id !== bag.id);
  assert.ok(second, "a second bag");
  made.bags.push(second.id);
  await page.getByTestId("cj-pick-row").filter({ hasText: "Roaster Press" }).getByTestId("cj-pick").click();
  await page.waitForFunction((id) => document.querySelector("#re-bag")?.value === String(id), second.id);
  await page.getByRole("button", { name: "Back" }).last().click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("cj-import").waitFor({ state: "detached" }).catch(async () => { await page.getByRole("button", { name: "Back" }).last().click(); await page.getByTestId("cj-import").waitFor({ state: "detached" }); });
  ok("Add another bag: a recipe opened afterwards links to the new bag");

  // A blend: its items open as component cards (shares, species from the varietals), save, and share back as they came.
  const blendBean = { name: "Two Lands Test", roaster: { name: "Example Roastery" }, origin: { type: "blend", items: [
    { country: "BR", percentage: 70, process: ["natural"], varietals: ["Yellow Catuaí"] }, { country: "VN", percentage: 30, process: ["washed"], varietals: ["Robusta"] }] } };
  const blendFile = path.join(path.dirname(file), "blend.json");
  fs.writeFileSync(blendFile, JSON.stringify({ coffeejson: "1.3", beans: [blendBean] }));
  await page.getByRole("button", { name: "Add a bag" }).click();
  await page.getByTestId("add-coffeejson").click();
  await page.getByTestId("cj-import").locator("#cj-file").setInputFiles(blendFile);
  await page.getByTestId("cj-bean").getByText("Two Lands Test").waitFor();
  await page.getByTestId("cj-bean-add").click();
  await form.getByTestId("bf-part-1").waitFor();
  assert.deepEqual(await Promise.all(["#bf-c0-origin", "#bf-c0-pct", "#bf-c1-origin", "#bf-c1-pct", "#bf-c1-species"].map((id) => form.locator(id).inputValue())), ["Brazil", "70", "Vietnam", "30", "Robusta (Canephora)"]);
  await form.getByTestId("bf-blend-total").getByText("Shares add up to 100%.").waitFor();
  await page.getByRole("button", { name: "Save bag" }).click();
  await page.getByTestId("cj-bean-have").waitFor();
  const blendBag = (await request("GET", "inventory")).find((b) => b.name === "Two Lands Test");
  made.bags.push(blendBag.id);
  assert.deepEqual(blendBag.components.map((c) => [c.origin, c.pct, c.processMethod, c.species]), [["Brazil", 70, "Natural", null], ["Vietnam", 30, "Washed", "Robusta (Canephora)"]]);
  const blendShared = await request("GET", `inventory/${blendBag.id}/coffeejson`);
  assert.deepEqual(blendShared.document.beans[0].origin, blendBean.origin);
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("cj-import").waitFor({ state: "detached" });
  ok("a blend opens as components with their shares and species, saves, and shares back as it came");

  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
  assert.deepEqual(errors, []);
  ok("no page errors");
  console.log(`${passed} passed, 0 failed`);
} finally {
  await browser.close();
  for (const id of made) await request("DELETE", `recipes/${id}`).catch(() => {});
  for (const id of made.bags ?? []) await request("DELETE", `inventory/${id}`).catch(() => {});
  for (const g of [mill, clicker, cone]) await request("DELETE", `gear/${g.id}`).catch(() => {});
}
