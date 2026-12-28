// Milk drinks: what an espresso or moka brew was made into and its milk (catalog/brew-vocab.json drinks / milkTypes,
// src/shared/drinks.ts): saved on brews and recipes in the list's spelling, only for drink methods, kept by older clients'
// recipe saves and by copies, filtered in the log, and carried by CoffeeJSON as a milk addition.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-drinks-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadBrewVocab } = await import("../dist/server/catalog.js");
const { normalizeDrink, normalizeMilk, asksDrink, hasMilk, drinkWords } = await import("../dist/shared/drinks.js");
const { filterBrews, withBags } = await import("../dist/shared/brewfilter.js");
const { FIELDS } = await import("../dist/shared/items.js");
const { readCoffeeJson, recipeElement } = await import("../dist/shared/coffeejson.js");
const { registryLookup, cjVocab } = await import("../dist/server/routes-coffeejson.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { getSettings } = await import("../dist/server/settings.js");
const { ToolRunner } = await import("../dist/server/llm.js");

const db = openDb(path.join(tmp, "drinks.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const vocab = loadBrewVocab(undefined, true);

test("the drink and milk lists load, and words map to the list's spelling", () => {
  assert.equal(vocab.error, null);
  const v = vocab.vocab;
  assert.ok(v.drinks.length >= 10 && v.milkTypes.length >= 6);
  assert.deepEqual(v.drinkMethods, ["espresso", "moka"]);
  for (const d of v.drinks) assert.ok(!d.milkG || d.milk, `${d.label}: only milk drinks have a typical milk amount`);
  assert.equal(normalizeDrink("  caffè LATTE ", v), "Latte", "an alias, accents and case folded");
  assert.equal(normalizeDrink("flat white", v), "Flat white");
  assert.equal(normalizeDrink("Dirty chai", v), "Dirty chai", "a drink not in the list is kept as typed");
  assert.equal(normalizeDrink("  ", v), null);
  assert.equal(normalizeMilk("oat milk", v), "Oat", "'… milk' finds the milk");
  assert.equal(normalizeMilk("2%", v), "Semi-skimmed");
  assert.equal(normalizeMilk("Pea", v), "Pea");
  assert.ok(asksDrink("espresso", v) && asksDrink("moka", v) && !asksDrink("pourover", v) && !asksDrink(null, v));
  assert.equal(hasMilk({ drink: "Espresso" }, v), false);
  assert.equal(hasMilk({ drink: "Latte" }, v), true);
  assert.equal(hasMilk({ drink: "Dirty chai" }, v), true, "a drink of your own may have milk");
  assert.equal(hasMilk({ drink: "Espresso", milkG: 20 }, v), true, "milk already recorded stays visible");
  assert.equal(drinkWords({ drink: "Latte", milkG: 200, milkType: "Oat" }), "Latte · 200 g oat milk");
  assert.equal(drinkWords({ drink: "Cappuccino", milkType: "Whole" }), "Cappuccino · whole milk");
  assert.equal(drinkWords({ drink: "Espresso" }), "Espresso");
  assert.equal(drinkWords({}), "");
  assert.ok(FIELDS.recipes.includes("drink") && FIELDS.recipes.includes("milkG") && FIELDS.recipes.includes("milkType"), "items files carry them");
});

test("brews and recipes save the drink for espresso and moka only; older clients and copies keep it", async () => {
  let r = await call("POST", "/api/brews", { method: "espresso", doseG: 18, waterG: 36, drink: "caffe latte", milkG: 201.26, milkType: "oat milk" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.drink, r.body.milkG, r.body.milkType], ["Latte", 201.3, "Oat"]);
  const latte = r.body;
  r = await call("PUT", `/api/brews/${latte.id}`, { rating: 4 });
  assert.deepEqual([r.body.drink, r.body.milkG, r.body.milkType], ["Latte", 201.3, "Oat"], "an edit that doesn't send them keeps them");
  r = await call("PUT", `/api/brews/${latte.id}`, { drink: "", milkG: null, milkType: null });
  assert.deepEqual([r.body.drink, r.body.milkG, r.body.milkType], [null, null, null], "cleared");
  r = await call("POST", "/api/brews", { method: "pourover", doseG: 15, waterG: 250, drink: "Latte", milkG: 100 });
  assert.deepEqual([r.body.drink, r.body.milkG], [null, null], "a pour-over isn't a latte");
  // Log a brew sends no method: the brewer's grind category decides.
  const v60 = await call("POST", "/api/gear", { type: "brewer", name: "Test Dripper", defaultMethod: "pourover" });
  r = await call("POST", "/api/brews", { brewerId: v60.body.id, doseG: 15, waterG: 250, drink: "Latte", milkG: 100 });
  assert.deepEqual([r.body.drink, r.body.milkG], [null, null], "a brew on a pour-over brewer without a method isn't a latte either");
  r = await call("POST", "/api/brews", { method: "moka", doseG: 15, waterG: 100, drink: "Cortado", milkG: 60, milkType: "whole" });
  assert.deepEqual([r.body.drink, r.body.milkType], ["Cortado", "Whole"]);
  assert.equal((await call("POST", "/api/brews", { method: "espresso", doseG: 18, waterG: 36, milkG: -1 })).status, 400);

  const base = { name: "Morning flat white", method: "espresso", doseG: 18, waterG: 36, steps: [] };
  r = await call("POST", "/api/recipes", { ...base, drink: "flat white", milkG: 110, milkType: "Whole" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const rec = r.body;
  assert.deepEqual([rec.drink, rec.milkG, rec.milkType], ["Flat white", 110, "Whole"]);
  r = await call("PUT", `/api/recipes/${rec.id}`, { ...base, doseG: 19 });
  assert.deepEqual([r.body.drink, r.body.milkG, r.body.milkType, r.body.doseG], ["Flat white", 110, "Whole", 19], "a PUT without them (an older client) keeps them");
  r = await call("POST", `/api/recipes/${rec.id}/copy`);
  assert.deepEqual([r.body.drink, r.body.milkG, r.body.milkType], ["Flat white", 110, "Whole"], "a copy keeps them");
  r = await call("POST", "/api/recipes", { ...base, drink: "Cappuccino", milkG: 120 });
  assert.equal(r.status, 200, "the same recipe as another drink isn't a duplicate");
  r = await call("PUT", `/api/recipes/${rec.id}`, { ...base, method: "pourover", drink: "Flat white", milkG: 110, milkType: "Whole" });
  assert.deepEqual([r.body.drink, r.body.milkG, r.body.milkType], [null, null, null], "a recipe moved to pour-over drops them");
});

test("the log filters by drink and milk", () => {
  const brews = [
    { brewedAt: "2026-12-01T08:00:00Z", recipeName: null, brewerName: null, grinderName: null, method: "espresso", coffee: "A", rating: null, notes: null, doseG: 18, waterG: 36, inventoryId: null, drink: "Latte", milkType: "Oat" },
    { brewedAt: "2026-12-02T08:00:00Z", recipeName: null, brewerName: null, grinderName: null, method: "espresso", coffee: "B", rating: null, notes: null, doseG: 18, waterG: 36, inventoryId: null, drink: "Espresso", milkType: null },
  ];
  brews.push({ ...brews[1], coffee: "C", drink: null }, { ...brews[1], coffee: "D", drink: null, method: null, brewerId: "m" });
  const items = withBags(brews, new Map(), (b) => b.method ?? (b.brewerId === "m" ? "espresso" : null));
  assert.deepEqual(filterBrews(items, { picked: { drink: ["Espresso"] }, dates: {} }, "").map((b) => b.coffee), ["B", "C", "D"], "no drink on an espresso = an Espresso");
  assert.deepEqual(filterBrews(items, { picked: { drink: ["Latte"] }, dates: {} }, "").map((b) => b.coffee), ["A"]);
  assert.deepEqual(filterBrews(items, { picked: { milk: ["Oat"] }, dates: {} }, "").map((b) => b.coffee), ["A"]);
  assert.deepEqual(filterBrews(items, { picked: {}, dates: {} }, "latte").map((b) => b.coffee), ["A"], "search finds the drink");
});

test("CoffeeJSON: the milk goes out as a milk addition and comes back into the milk fields", async () => {
  const ctx = { gear: [], libraryGrinder: () => null, registry: registryLookup(), vocab: cjVocab(), langs: ["en"], milkTypes: vocab.vocab.milkTypes.map((m) => m.label), drinks: vocab.vocab.drinks.map((d) => d.label), drinkMethods: vocab.vocab.drinkMethods };
  const out = { name: "Oat latte", method: "espresso", doseG: 18, waterG: 36, tempC: 93, grindSetting: null, steps: [], notes: null, drink: "Latte", milkG: 200, milkType: "Oat" };
  const el = recipeElement(out, { grinder: null, brewer: null, grinderName: null, brewerName: null }, { registry: registryLookup() });
  assert.deepEqual(el.additions, [{ type: "milk", amount: { value: 200, unit: "gram" }, note: "Latte, Oat milk" }]);
  const { default: Ajv2020 } = await import("ajv/dist/2020.js");
  const { default: addFormats } = await import("ajv-formats");
  const ajv = new Ajv2020({ allErrors: true, strict: false }); addFormats(ajv);
  for (const f of ["coffeejson-1.0.schema.json", "coffeejson-1.0.authoring.schema.json"]) {
    const v = ajv.compile(JSON.parse(fs.readFileSync(new URL(`./fixtures/coffeejson/${f}`, import.meta.url), "utf8")));
    assert.ok(v({ coffeejson: "1.3", generator: { name: "Brewlab", version: "0.0.0" }, recipes: [el] }), `${f}: ${ajv.errorsText(v.errors)}`);
  }
  const back = readCoffeeJson({ coffeejson: "1.3", recipes: [el] }, ctx).recipes[0].draft;
  assert.deepEqual([back.drink, back.milkG, back.milkType], ["Latte", 200, "Oat"]);
  assert.equal(back.notes, null, "the milk is in the fields, not repeated in the notes");
  const again = readCoffeeJson({ coffeejson: "1.3", recipes: [recipeElement(back, { grinder: null, brewer: null, grinderName: null, brewerName: null }, { registry: registryLookup() })] }, ctx).recipes[0].draft;
  assert.deepEqual([again.drink, again.milkG, again.milkType, again.notes], ["Latte", 200, "Oat", null], "shared and read again, nothing piles up");
  // A sender's milk in ounces with a note Brewlab doesn't know: the grams, no milk type; and their ice stays when only the milk changes.
  const theirs = { title: "Iced", method: "espresso", basis: "yield", coffee: { value: 18, unit: "gram" }, yield: { value: 36, unit: "gram" },
    additions: [{ type: "ice", amount: { value: 100, unit: "gram" } }, { type: "milk", amount: { value: 4, unit: "ounce" }, note: "barista blend" }] };
  const read = readCoffeeJson({ coffeejson: "1.3", recipes: [theirs] }, ctx).recipes[0];
  assert.deepEqual([read.draft.milkType, read.draft.drink], [null, null]);
  assert.match(read.draft.notes, /milk 4 oz \(barista blend\)/, "a note Brewlab can't put in the fields stays in the notes");
  assert.ok(Math.abs(read.draft.milkG - 113.4) < 0.1, String(read.draft.milkG));
  const saved = { ...read.draft, doseG: 18, waterG: 36, milkG: 150 };
  const reshared = recipeElement(saved, { grinder: null, brewer: null, grinderName: null, brewerName: null }, { registry: registryLookup() }, read.carried);
  assert.deepEqual(reshared.additions.map((a) => a.type), ["ice", "milk"]);
  assert.deepEqual(reshared.additions[1].amount, { value: 150, unit: "gram" });
  const same = recipeElement(read.draft, { grinder: null, brewer: null, grinderName: null, brewerName: null }, { registry: registryLookup() }, read.carried);
  assert.deepEqual(same.additions, theirs.additions, "unchanged, the sender's additions ride as they came");
  // A drink without milk (the format has no drink) rides in the notes as its own paragraph, and comes back into the field.
  const g0 = { grinder: null, brewer: null, grinderName: null, brewerName: null };
  const amer = recipeElement({ ...out, name: "Americano", drink: "Americano", milkG: null, milkType: null, notes: "Top up with 120 g hot water." }, g0, { registry: registryLookup() });
  assert.equal(amer.additions, undefined);
  assert.equal(amer.notes, "Top up with 120 g hot water.\n\nDrink: Americano.");
  const amerBack = readCoffeeJson({ coffeejson: "1.3", recipes: [amer] }, ctx).recipes[0];
  assert.deepEqual([amerBack.draft.drink, amerBack.draft.notes], ["Americano", "Top up with 120 g hot water."]);
  const changed = recipeElement({ ...amerBack.draft, drink: "Lungo" }, g0, { registry: registryLookup() }, amerBack.carried);
  assert.equal(changed.notes, "Top up with 120 g hot water.\n\nDrink: Lungo.", "a carried recipe's drink changes its paragraph, the rest stays");
  const custom = readCoffeeJson({ coffeejson: "1.3", recipes: [recipeElement({ ...out, drink: "Espresso tonic", milkG: null, milkType: null }, g0, { registry: registryLookup() })] }, ctx).recipes[0].draft;
  assert.deepEqual([custom.drink, custom.notes], ["Espresso tonic", null], "a drink of your own comes back too");
  const pourNote = readCoffeeJson({ coffeejson: "1.3", recipes: [{ title: "V60", method: "pour_over", coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" }, notes: "Drink: Americano." }] }, ctx).recipes[0].draft;
  assert.deepEqual([pourNote.drink, pourNote.notes], [undefined, "Drink: Americano."], "not for a pour-over: left in the notes");
  // A pour-over's milk isn't read into the milk fields (they're for espresso and moka).
  const pour = readCoffeeJson({ coffeejson: "1.3", recipes: [{ title: "Cafe au lait", method: "pour_over", coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" }, additions: [{ type: "milk", amount: { value: 100, unit: "gram" } }] }] }, ctx).recipes[0].draft;
  assert.equal(pour.milkG, undefined);
});

test("CoffeeJSON: custom words, the brewer's method, milk edits in place, notes kept once (review fixes)", () => {
  const ctx = { gear: [], libraryGrinder: () => null, registry: registryLookup(), vocab: cjVocab(), langs: ["en"], milkTypes: vocab.vocab.milkTypes.map((m) => m.label), drinks: vocab.vocab.drinks.map((d) => d.label), drinkMethods: vocab.vocab.drinkMethods };
  const g0 = { grinder: null, brewer: null, grinderName: null, brewerName: null }, w = { registry: registryLookup() };
  const shot = { name: "Chai", method: "espresso", doseG: 18, waterG: 36, tempC: 93, grindSetting: null, steps: [], notes: null };
  // Words of your own come back into the fields.
  let back = readCoffeeJson({ coffeejson: "1.3", recipes: [recipeElement({ ...shot, drink: "Dirty chai", milkG: 120, milkType: "Cashew" }, g0, w)] }, ctx).recipes[0].draft;
  assert.deepEqual([back.drink, back.milkG, back.milkType, back.notes], ["Dirty chai", 120, "Cashew", null]);
  back = readCoffeeJson({ coffeejson: "1.3", recipes: [recipeElement({ ...shot, drink: null, milkG: 50, milkType: "Hemp" }, g0, w)] }, ctx).recipes[0].draft;
  assert.deepEqual([back.drink, back.milkType], [null, "Hemp"]);
  // "Brewer default" goes out as the brewer's method: a shot with its yield, and its milk read back.
  const machine = { id: "m", name: "Lever Machine", type: "brewer", defaultMethod: "espresso", coffeejsonId: null };
  const el = recipeElement({ ...shot, method: null, drink: "Latte", milkG: 180, milkType: "Oat" }, { ...g0, brewer: machine, brewerName: machine.name }, w);
  assert.equal(el.method, "espresso");
  assert.ok(el.yield && !el.water, "the yield, not water");
  back = readCoffeeJson({ coffeejson: "1.3", recipes: [el] }, ctx).recipes[0].draft;
  assert.deepEqual([back.drink, back.milkG, back.milkType], ["Latte", 180, "Oat"]);
  // A note of the person's own that looks like the drink's paragraph stays.
  const pour = recipeElement({ ...shot, method: "pourover", notes: "Drink: Serve over ice.", drink: null, milkG: null, milkType: null }, g0, w);
  assert.equal(pour.notes, "Drink: Serve over ice.");
  const twice = recipeElement({ ...shot, drink: "Americano", milkG: null, milkType: null, notes: "Drink: Americano." }, g0, w);
  assert.equal(twice.notes, "Drink: Americano.", "the drink's own paragraph isn't written twice");
  // A carried milk amount changes in place: its temperature, a second milk and the ice stay.
  const theirs = { title: "Iced latte", method: "espresso", basis: "yield", coffee: { value: 18, unit: "gram" }, yield: { value: 36, unit: "gram" },
    additions: [{ type: "milk", amount: { value: 100, unit: "gram" }, temperature: { value: 60, unit: "celsius" } }, { type: "milk", amount: { value: 30, unit: "gram" }, note: "top layer" }, { type: "ice", amount: { value: 20, unit: "gram" } }] };
  const read = readCoffeeJson({ coffeejson: "1.3", recipes: [theirs] }, ctx).recipes[0];
  assert.equal(read.draft.milkG, 100);
  const more = recipeElement({ ...read.draft, milkG: 150 }, g0, w, read.carried);
  assert.deepEqual(more.additions, [{ type: "milk", amount: { value: 150, unit: "gram" }, temperature: { value: 60, unit: "celsius" } }, theirs.additions[1], theirs.additions[2]]);
  // Notes edited: the paragraph reading wrote from the additions isn't sent as well (it would read back twice).
  const noted = recipeElement({ ...read.draft, notes: `${read.draft.notes}\n\nStir gently.` }, g0, w, read.carried);
  assert.equal(noted.notes, "Stir gently.");
  const again = readCoffeeJson({ coffeejson: "1.3", recipes: [noted] }, ctx).recipes[0].draft;
  assert.equal((again.notes.match(/Add: /g) ?? []).length, 1, again.notes);
});

test("Log a brew's method: the recipe's before the brewer's; 0 g milk is no amount; unknown method keeps the drink", async () => {
  const dripper = await call("POST", "/api/gear", { type: "brewer", name: "Review Dripper", defaultMethod: "pourover" });
  const rec = await call("POST", "/api/recipes", { name: "Shot on a dripper", method: "espresso", brewerId: dripper.body.id, doseG: 18, waterG: 36, steps: [], drink: "Flat white", milkG: 100, milkType: "Oat" });
  let r = await call("POST", "/api/brews", { recipeId: rec.body.id, brewerId: dripper.body.id, doseG: 18, waterG: 36, drink: "Flat white", milkG: 100, milkType: "Oat" });
  assert.deepEqual([r.body.drink, r.body.milkG, r.body.milkType], ["Flat white", 100, "Oat"], "the recipe's espresso decides, not the dripper's pour-over");
  r = await call("POST", "/api/brews", { method: "espresso", doseG: 18, waterG: 36, drink: "Latte", milkG: 0, milkType: "Oat" });
  assert.deepEqual([r.body.milkG, r.body.milkType], [null, "Oat"]);
  r = await call("POST", "/api/brews", { doseG: 18, waterG: 36, drink: "Cortado", milkG: 40 });
  assert.deepEqual([r.body.drink, r.body.milkG], ["Cortado", 40], "no method, brewer or recipe: what was recorded is kept");
});

test("the assistant finds brews and recipes by drink and milk, and sees them", async () => {
  await call("POST", "/api/brews", { method: "espresso", doseG: 18, waterG: 36, coffee: "Search Flat White Coffee", drink: "Flat white", milkType: "Oat" });
  const runner = new ToolRunner(assistantContext(db, 1, getSettings(db, 1)).tools);
  const byDrink = JSON.parse(runner.run("search_brews", { drink: "flat white" }));
  assert.ok(byDrink.items.length >= 1 && byDrink.items.every((b) => b.drink === "Flat white"), JSON.stringify(byDrink.items.map((b) => b.drink)));
  assert.ok(byDrink.items.some((b) => b.coffee === "Search Flat White Coffee" && b.milkType === "Oat"));
  const byMilk = JSON.parse(runner.run("search_brews", { milk: "oat milk" }));
  assert.ok(byMilk.items.length >= 1 && byMilk.items.every((b) => b.milkType === "Oat"));
  const words = JSON.parse(runner.run("search_brews", { query: "cortado" }));
  assert.ok(words.items.every((b) => b.drink === "Cortado") && words.items.length >= 1, "words find the drink");
  const recipes = JSON.parse(runner.run("search_recipes", { query: "flat white" }));
  assert.ok(recipes.items.some((r) => r.drink === "Flat white"));
  const focus = assistantContext(db, 1, getSettings(db, 1)).focusDetails({ kind: "setup", setup: { doseG: 18, waterG: 36, drink: "Cortado", milkG: 60, milkType: "Whole" } });
  assert.deepEqual([focus.brewSetup.onScreen.drink, focus.brewSetup.onScreen.milkG], ["Cortado", 60], "Brew setup's drink goes with Ask the assistant");
});

test("seed files carry drinks like the API does", async () => {
  const { runSeed } = await import("../dist/server/seed.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-drink-seed-"));
  fs.writeFileSync(path.join(dir, "assistant-recipes.json"), JSON.stringify({ recipes: [
    { id: 9001, name: "Seed flat white", method: "espresso", doseG: 18, waterG: 36, drink: "flat white", milkG: 110, milkType: "oat milk" },
    { id: 9002, name: "Seed pour-over", method: "pourover", doseG: 15, waterG: 250, drink: "Latte" },
  ] }));
  fs.writeFileSync(path.join(dir, "assistant-brews.json"), JSON.stringify({ brews: [
    { id: 9101, method: "moka", doseG: 15, waterG: 100, drink: "Mocha", milkG: 180 }, { id: 9102, method: "espresso", doseG: 18, waterG: 36 },
  ] }));
  const seeded = openDb(path.join(tmp, "seed.db"));
  runSeed(seeded, dir);
  const row = (t, id) => seeded.prepare(`SELECT drink, milkG, milkType FROM ${t} WHERE id=?`).get(id);
  assert.deepEqual({ ...row("recipes", 9001) }, { drink: "Flat white", milkG: 110, milkType: "Oat" });
  assert.deepEqual({ ...row("recipes", 9002) }, { drink: null, milkG: null, milkType: null }, "not for a pour-over");
  assert.deepEqual({ ...row("brews", 9101) }, { drink: "Mocha", milkG: 180, milkType: null });
  assert.deepEqual({ ...row("brews", 9102) }, { drink: null, milkG: null, milkType: null });
});

test("Insights' Drinks: the drink, else what the method makes; an espresso without a drink is an Espresso", async () => {
  const { drinkKind, drinkOrEspresso } = await import("../dist/shared/drinks.js");
  const v = JSON.parse(fs.readFileSync(new URL("../catalog/brew-vocab.json", import.meta.url), "utf8"));
  const { METHODS } = await import("../dist/shared/grind.js");
  assert.equal(drinkKind({ drink: "Latte" }, "espresso", v), "Latte");
  assert.equal(drinkKind({ drink: "Latte" }, null, v), "Latte");
  assert.equal(drinkKind({ drink: null }, "espresso", v), "Espresso");
  assert.equal(drinkOrEspresso({}, "espresso"), v.methodDrinks.espresso, "the filters use the same word");
  assert.equal(drinkKind({ milkG: 120 }, "espresso", v), null, "some milk drink");
  assert.equal(drinkOrEspresso({ milkType: "Oat" }, "espresso"), null);
  assert.equal(drinkOrEspresso({}, "pourover"), null);
  assert.equal(drinkKind({ drink: null }, null, v), null);
  assert.equal(drinkKind({}, "pourover", v), "Filter coffee");
  assert.equal(drinkKind({}, "coldbrew", v), "Cold brew");
  assert.equal(drinkKind({}, "moka", v), "Moka coffee");
  assert.equal(drinkKind({ drink: "Latte" }, "moka", v), "Latte");
  assert.equal(drinkKind({ milkG: 120 }, "moka", v), null, "some milk drink, not black moka");
  for (const m of METHODS) assert.ok(v.methodDrinks[m], m);
});
