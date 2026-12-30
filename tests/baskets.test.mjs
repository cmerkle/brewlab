// A brewer's baskets, and the one recipes and brews use.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-baskets-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { fillGearFilterFits } = await import("../dist/server/seed.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { getSettings } = await import("../dist/server/settings.js");
const B = await import("../dist/shared/basket.js");
const { comparableTo, applyFilter, changesBetween } = await import("../dist/shared/dialin.js");
const { adviseFromRules } = await import("../dist/shared/suggest.js");
const { bodyFor, emptyIdMap } = await import("../dist/shared/items.js");
const { loadBrewVocab } = await import("../dist/server/catalog.js");

const db = openDb(path.join(process.env.DATA_DIR, "brewlab.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const call = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const recipe = async (id) => (await call("GET", "/recipes")).body.find((r) => r.id === id);
const brew = async (id) => (await call("GET", "/brews")).body.find((r) => r.id === id);
test.after(() => { server.close(); db.close(); });

test("the list: one of each name, ids that stay, words", () => {
  const l = B.tidyBaskets([{ name: " Double ", grams: 18 }, { name: "double", grams: 20 }, { name: "", grams: 7 }, { id: "x", name: "Triple", grams: null, fits: ["espresso-58"] }]);
  assert.deepEqual(l, [{ id: "double", name: "Double", grams: 18, fits: null }, { id: "x", name: "Triple", grams: null, fits: ["espresso-58"] }]);
  assert.equal(B.tidyBaskets([{ id: "double", name: "Big", grams: 20 }, { name: "Double", grams: 18 }])[1].id, "double-2", "a renamed basket keeps its id");
  assert.deepEqual([{ name: "Double", grams: 18 }, { name: "18 g basket", grams: 18 }, { name: "18g VST", grams: 18 }, { name: "Triple" }, null].map(B.basketWords), ["Double (18 g)", "18 g basket", "18g VST", "Triple", null]);
  assert.deepEqual(B.readBasketWords("Double (18.5 g)"), { id: null, name: "Double", grams: 18.5 });
  assert.equal(B.readBasketWords(null), null);
});

test("too much coffee for it, with a little room; nothing without a size", () => {
  const d = { id: "d", name: "Double", grams: 18 };
  assert.equal(B.basketFull(d, 19, 1), null);
  assert.equal(B.basketFull(d, 19.5, 1), "19.5 g may not fit: Double is made for 18 g.");
  assert.equal(B.basketFull({ ...d, grams: null }, 40, 1), null);
  assert.equal(B.basketFull(null, 40, 1), null);
});

test("what a brew starts with: the recipe's, the last used on this brewer, its only one", () => {
  const [one, two] = B.tidyBaskets([{ name: "Single", grams: 9 }, { name: "Double", grams: 18 }]);
  const m = { id: "m", baskets: [one, two] }, brews = [{ brewerId: "m", brewedAt: "2026-01-02", basket: B.usedBasket(two) }, { brewerId: "other", brewedAt: "2026-01-03", basket: B.usedBasket(one) }];
  assert.deepEqual([B.startBasket({ plan: B.usedBasket(one), brewer: m, brews }).why, B.startBasket({ plan: null, brewer: m, brews }).basket.name], ["recipe", "Double"]);
  assert.equal(B.startBasket({ plan: null, brewer: m, brews: [] }).basket, null);
  assert.equal(B.startBasket({ plan: null, brewer: { id: "m", baskets: [one] }, brews: [] }).why, "only");
  assert.equal(B.startBasket({ plan: { id: null, name: "Gone", grams: 14 }, brewer: { id: "p", baskets: null }, brews: [] }).basket, null);
});

test("saved with a recipe and a brew; renaming follows, removing keeps the name, older clients keep it", async () => {
  let m = (await call("POST", "/gear", { type: "brewer", name: "Example Machine", defaultMethod: "espresso", filterFits: [{ fit: "espresso-58" }], baskets: [{ name: "Single", grams: 9 }, { name: "Double", grams: 18 }] })).body;
  assert.deepEqual(m.baskets.map((b) => b.id), ["single", "double"]);
  assert.equal((await call("PUT", `/gear/${m.id}`, { type: "brewer", name: "Example Machine", baskets: [{ name: "Odd", grams: 9, fits: ["nope"] }] })).status, 400);
  assert.equal((await call("PUT", `/gear/${m.id}`, { type: "brewer", name: "Example Machine", baskets: [{ name: "Odd", grams: 0 }] })).status, 400);
  const base = { name: "Shot", brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, steps: [] };
  const r = (await call("POST", "/recipes", { ...base, basket: { name: "double" } })).body;
  assert.deepEqual(r.basket, { id: "double", name: "Double", grams: 18 }, "linked by name, with its size");
  const b = (await call("POST", "/brews", { recipeId: r.id, brewerId: m.id, doseG: 18, waterG: 36, basket: { id: "double", name: "Double" } })).body;
  assert.equal((await brew(b.id)).basket.id, "double");
  assert.equal((await call("PUT", `/recipes/${r.id}`, { ...base, name: "Shot 2" })).body.basket?.name ?? (await recipe(r.id)).basket.name, "Double", "left out = kept");
  assert.equal((await call("PUT", `/gear/${m.id}`, { type: "brewer", name: "Example Machine", defaultMethod: "espresso" })).body.baskets.length, 2, "left out = kept");
  m = (await call("PUT", `/gear/${m.id}`, { ...m, baskets: [{ ...m.baskets[1], name: "Precision", grams: 20 }] })).body;
  assert.deepEqual((await recipe(r.id)).basket, { id: "double", name: "Precision", grams: 20 });
  assert.deepEqual((await brew(b.id)).basket, { id: "double", name: "Precision", grams: 18 }, "a past brew keeps the size it was made with");
  await call("PUT", `/brews/${b.id}`, { basket: { id: "double", name: "Precision", grams: 20 }, notes: "Edited" });
  assert.equal((await brew(b.id)).basket.grams, 18, "also when it's edited");
  // Rating a brew leaves its basket; moving it to another brewer clears it.
  await call("PUT", `/brews/${b.id}`, { rating: 4 });
  assert.equal((await brew(b.id)).basket.name, "Precision");
  await call("PUT", `/gear/${m.id}`, { ...m, baskets: [] });
  assert.deepEqual((await recipe(r.id)).basket, { id: null, name: "Precision", grams: 20 });
  const other = (await call("POST", "/gear", { type: "brewer", name: "Other Machine", defaultMethod: "espresso" })).body;
  await call("PUT", `/brews/${b.id}`, { brewerId: other.id });
  assert.equal((await brew(b.id)).basket, null);
  assert.equal((await call("POST", "/gear", { type: "grinder", name: "Example Grinder", baskets: [{ name: "x" }] })).body.baskets, null, "only brewers have them");
});

test("library baskets: installed with it, given once to older copies, never over a cleared list", async () => {
  const g = (await call("POST", "/gear/from-catalog", { catalogId: "la-marzocco-linea-micra" })).body;
  assert.deepEqual(g.baskets.map((b) => b.grams), [14, 17]);
  db.prepare("UPDATE gear_items SET baskets=NULL WHERE id=?").run(g.id);
  fillGearFilterFits(db);
  assert.equal(JSON.parse(db.prepare("SELECT baskets FROM gear_items WHERE id=?").pluck().get(g.id)).length, 2);
  await call("PUT", `/gear/${g.id}`, { ...g, baskets: [] });
  fillGearFilterFits(db);
  assert.equal(db.prepare("SELECT baskets FROM gear_items WHERE id=?").pluck().get(g.id), "[]");
});

test("dialing in: another basket is another setup and a change; advice never asks for more than it holds", () => {
  const cup = (id, basket) => ({ id, brewedAt: `2026-01-0${id}`, rating: 4, doseG: 18, waterG: 36, tempC: 93, grindSetting: 10, grinderId: "g", brewerId: "m", brewerName: "M", grinderName: "G", recipeName: "R", basket });
  const D = { id: "d", name: "Double", grams: 18 }, P = { id: "p", name: "Precision", grams: 18 };
  assert.equal(applyFilter([cup(1, D), cup(2, P), cup(3, null)], comparableTo(cup(4, D))).length, 2, "not recorded counts as the same");
  const fixed = { ...D, grams: 20 };
  assert.equal(applyFilter([cup(1, D), cup(2, P)], comparableTo(cup(4, fixed))).length, 1, "a corrected size is still the same basket");
  assert.deepEqual(changesBetween(cup(1, D), cup(2, fixed), { grind: String, temp: String }), []);
  const fmt = { grind: (_b, n) => String(n), temp: String };
  assert.deepEqual(changesBetween(cup(1, D), cup(2, P), fmt).map((c) => c.text), ["Basket Double (18 g) → Precision (18 g)"]);
  const vocab = loadBrewVocab().vocab;
  const input = (maxDoseG) => ({ ratings: [2], tasteTags: ["weak"], processTags: [], sliders: [{}], steps: [], doseG: 18, waterG: 300, tempC: 93, grindSetting: null, method: "pourover", grinder: null, maxDoseG });
  const doses = (m) => adviseFromRules(input(m), vocab, { belowRating: 4 }, 1)?.changes.filter((c) => c.kind === "dose").length ?? 0;
  assert.ok(doses(undefined) >= doses(18));
  assert.equal(doses(18), 0);
});

test("items file: found again by name; CoffeeJSON carries it both ways", async () => {
  assert.deepEqual(bodyFor("recipes", { id: 1, name: "R", brewerId: "m", basket: { id: "x", name: "Double", grams: 18 } }, emptyIdMap()).basket, { id: null, name: "Double", grams: 18 });
  const m = (await call("POST", "/gear", { type: "brewer", name: "Shared Machine", defaultMethod: "espresso", baskets: [{ name: "Double", grams: 18 }] })).body;
  const r = (await call("POST", "/recipes", { name: "Shared shot", brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, basket: { name: "Double" }, steps: [] })).body;
  const out = (await call("GET", `/recipes/${r.id}/coffeejson`)).body;
  const doc = JSON.stringify(out.document ?? out.doc ?? out);
  assert.match(doc, /Double \(18 g\)/);
  const read = (await call("POST", "/coffeejson/read", { text: out.text ?? JSON.stringify(out.document ?? out.doc), langs: ["en"], today: "2026-01-01" })).body;
  assert.deepEqual(read.recipes[0].draft.basket, { id: null, name: "Double", grams: 18 });
  assert.doesNotMatch(read.recipes[0].draft.notes ?? "", /basket/i);
});

test("assistant: Brew setup says the basket and when the dose is too big for it", async () => {
  const m = (await call("POST", "/gear", { type: "brewer", name: "Asked Machine", defaultMethod: "espresso", baskets: [{ name: "Single", grams: 9 }, { name: "Double", grams: 18 }] })).body;
  const r = (await call("POST", "/recipes", { name: "Asked shot", brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, basket: { name: "Double" }, steps: [] })).body;
  const tools = assistantContext(db, 1, getSettings(db, 1)).tools;
  const run = (a) => tools.find((t) => t.name === "brew_setup").run({ recipeId: r.id, ...a }).result;
  assert.equal(run({}).basket, "Double (18 g)");
  assert.ok(run({ doseG: 22 }).why.some((w) => /may not fit/.test(w)));
  assert.equal(run({ basket: "single" }).basket, "Single (9 g)");
});

test("a long name: saved again, and used by a recipe", async () => {
  const name = "Precision double basket for a standard bottomless 58 millimeter portafilter";
  let m = (await call("POST", "/gear", { type: "brewer", name: "Long Machine", defaultMethod: "espresso", baskets: [{ name, grams: 18 }, { name: `${name} two`, grams: 20 }] })).body;
  assert.ok(m.baskets.every((b) => b.id.length <= 60) && m.baskets[0].id !== m.baskets[1].id);
  assert.equal((await call("PUT", `/gear/${m.id}`, m)).status, 200);
  assert.equal((await call("POST", "/recipes", { name: "Long shot", brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, basket: m.baskets[0], steps: [] })).body.basket.name, name);
  // One saved with a longer id, before they were kept short.
  const old = [{ id: "a".repeat(75), name: "Old", grams: 18 }];
  db.prepare("UPDATE gear_items SET baskets=? WHERE id=?").run(JSON.stringify(old), m.id);
  assert.equal((await call("PUT", `/gear/${m.id}`, { ...m, baskets: old })).status, 200);
});

test("suggesting it to the library: baskets only with the maker's page", async () => {
  const m = (await call("POST", "/gear", { type: "brewer", name: "Suggested Machine", brand: "Example", category: "espresso-machine", defaultMethod: "espresso", details: "An example.", baskets: [{ name: "Double", grams: 18 }] })).body;
  const entry = async (basketsSource) => (await call("POST", `/gear/${m.id}/library-entry`, { basketsSource })).body;
  const none = await entry("");
  assert.deepEqual([none.issues, JSON.parse(none.json).baskets], [[], undefined]);
  const page = await entry("https://maker.example/manual");
  assert.deepEqual([page.issues, JSON.parse(page.json).baskets.length, JSON.parse(page.json).basketsSource], [[], 1, "https://maker.example/manual"]);
  assert.match((await entry("not a link")).issues.join(), /https link/);
});

test("each basket has its own filters, and the brewer takes what its baskets do", async () => {
  const F = await import("../dist/shared/coffeefilter.js");
  const m = (await call("POST", "/gear", { type: "brewer", name: "Example Dripper", defaultMethod: "batch", baskets: [{ name: "Cone", fits: ["wedge-2", "cone-02"] }, { name: "Flat", fits: ["basket-8-12"] }] })).body;
  assert.deepEqual(m.filterFits, [{ fit: "wedge-2" }, { fit: "cone-02" }, { fit: "basket-8-12" }]);
  assert.deepEqual(B.withBasket(m, m.baskets[1]).filterFits, [{ fit: "basket-8-12" }]);
  const mine = [{ id: 1, name: "Wedge", fits: ["wedge-2"] }, { id: 2, name: "Flat paper", fits: ["basket-8-12"] }], [cone, flat] = m.baskets.map(B.usedBasket), wedge = [{ id: 1, name: "Wedge", n: 1, place: null }];
  assert.deepEqual([F.otherBasketOnly(wedge, mine, m, "batch", flat), F.otherBasketOnly(wedge, mine, m, "batch", cone)], [true, false]);
  const bare = { ...m, baskets: [m.baskets[0], { ...m.baskets[1], fits: [] }] };
  assert.equal(F.otherBasketOnly(wedge, mine, bare, "batch", flat), true, "a basket listed without filters doesn't get the other one's");
  assert.equal(F.otherBasketOnly(wedge, mine, { ...m, baskets: m.baskets.map(({ fits, ...b }) => b) }, "batch", flat), false, "one that never said takes what the brewer does");
  const start = (basket) => F.startFilters({ plan: wedge, brews: [], mine, brewer: m, basket, planBasket: cone, method: "batch", planMethod: "batch", vocab: loadBrewVocab().vocab }).filters?.[0].name;
  assert.deepEqual([start(cone), start(flat)], ["Wedge", "Flat paper"], "the filter follows the basket");
  // A basket that never said its filters takes any the brewer does.
  const s = (await call("POST", "/gear", { type: "brewer", name: "Example Two", defaultMethod: "espresso", filterFits: [{ fit: "espresso-54" }], baskets: [{ name: "Single" }] })).body;
  assert.deepEqual([s.filterFits, s.baskets[0].fits], [[{ fit: "espresso-54" }], null]);
  assert.equal("mode" in (await call("PUT", `/gear/${s.id}`, { ...s, baskets: [{ name: "Single", mode: "ss" }] })).body.baskets[0], false, "a mode is for an Aiden");
});

test("the Aiden's baskets are ordinary ones that say how they're run; older copies get them once", async () => {
  const g = (await call("POST", "/gear/from-catalog", { catalogId: "fellow-aiden" })).body;
  assert.deepEqual(g.baskets.map((b) => [b.name, b.mode, b.fits]), [["Single-serve", "ss", ["wedge-2"]], ["Batch", "batch", ["basket-8-12"]]]);
  db.prepare("UPDATE gear_items SET baskets=NULL, variants=?, filterFits=? WHERE id=?").run(JSON.stringify(["Single-serve basket", "Batch basket", "My size"]), JSON.stringify([{ fit: "wedge-2", methods: ["pourover"] }, { fit: "basket-4-6", methods: ["batch"] }, { fit: "cone-02" }]), g.id);
  fillGearFilterFits(db);
  const old = (await call("GET", "/gear")).body.find((x) => x.id === g.id);
  assert.deepEqual([old.variants, old.baskets.map((b) => b.fits)], [["My size"], [["wedge-2", "cone-02"], ["basket-4-6", "cone-02"]]], "its own filters and sizes are kept");
  const more = (await call("PUT", `/gear/${g.id}`, { ...old, baskets: [...old.baskets, { name: "Mesh cone", fits: ["cone-02", "cone-01"], mode: "ss" }] })).body;
  assert.deepEqual(more.filterFits, [{ fit: "wedge-2", methods: ["pourover"] }, { fit: "cone-02" }, { fit: "basket-4-6", methods: ["batch"] }, { fit: "cone-01", methods: ["pourover"] }]);
  const mesh = B.usedBasket(more.baskets[2]);
  assert.deepEqual([B.inMode(more.baskets, "ss", mesh).name, B.inMode(more.baskets, "batch", mesh).name, B.inMode(more.baskets, "ss", null).name], ["Mesh cone", "Batch", "Single-serve"]);
  const own = (await call("POST", "/gear", { type: "brewer", name: "Example Own Aiden", defaultMethod: "batch", profiles: "aiden" })).body;
  assert.equal(own.baskets.length, 2, "one you enter yourself has them too");
  const r = (await call("POST", "/recipes", { name: "Asked mesh", brewerId: g.id, method: "pourover", doseG: 20, waterG: 320, basket: mesh, steps: [] })).body;
  const out = assistantContext(db, 1, getSettings(db, 1)).tools.find((t) => t.name === "brew_setup").run({ recipeId: r.id }).result;
  assert.equal(out.basket, "Mesh cone");
  assert.equal(assistantContext(db, 1, getSettings(db, 1)).tools.find((t) => t.name === "brew_setup").run({ recipeId: r.id, basket: "Batch" }).result.basket, "Batch");
});

test("an AeroPress has caps; an older copy's flow control cap was a size", async () => {
  const g = (await call("POST", "/gear/from-catalog", { catalogId: "aeropress" })).body;
  assert.deepEqual([g.baskets.map((b) => b.name), g.variants?.length ?? 0], [["Standard", "Flow control"], 0]);
  db.prepare("UPDATE gear_items SET baskets=NULL, variants=? WHERE id=?").run(JSON.stringify(["Flow control cap", "Travel"]), g.id);
  fillGearFilterFits(db);
  const old = (await call("GET", "/gear")).body.find((x) => x.id === g.id);
  assert.deepEqual([old.variants, old.baskets.length, old.filterFits], [["Travel"], 2, [{ fit: "aeropress" }]]);
  const v = loadBrewVocab().vocab;
  assert.deepEqual([B.basketNoun({ defaultMethod: "aeropress" }, v), B.basketNoun({ defaultMethod: "espresso" }, v), B.basketNoun(null, v)], ["Cap", "Basket", "Basket"]);
  assert.deepEqual([B.nouns("Mesh"), B.aNoun("insert"), B.aNoun("cap")], ["Meshes", "an insert", "a cap"]);
  const b = [{ id: "a", name: "A", grams: null, fits: null }];
  assert.deepEqual(B.basketLabels([{ defaultMethod: "espresso", baskets: b }, { defaultMethod: "aeropress", baskets: b }, { basketName: "Insert" }], v), { one: "Basket or cap", many: "Baskets and caps" });
  assert.deepEqual(B.basketLabels([], v), { one: "Basket", many: "Baskets" });
});

test("a brewer's own word for them: kept when left out, null follows its method, in exports", async () => {
  const g = (await call("POST", "/gear", { type: "brewer", name: "Example Cone", defaultMethod: "pourover", baskets: [{ name: "Steel" }], basketName: " Insert " })).body;
  assert.equal(g.basketName, "Insert");
  const { basketName: _b, ...old } = g;
  assert.equal((await call("PUT", `/gear/${g.id}`, old)).body.basketName, "Insert", "an older client doesn't lose it");
  const press = { defaultMethod: "aeropress", basketName: null }, v = loadBrewVocab().vocab;
  assert.deepEqual([B.basketNoun(g, v), B.basketNoun(press, v)], ["Insert", "Cap"]);
  assert.equal((await call("PUT", `/gear/${g.id}`, { ...g, basketName: "" })).body.basketName, null);
});
