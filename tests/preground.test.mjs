// Coffee bought ground: a bag says so and how coarsely, its brews record it in place of a grinder, older clients keep it, and
// nothing suggests another grind for it (src/shared/grindsize.ts; sizes per method are data in catalog/brew-vocab.json).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-ground-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadBrewVocab } = await import("../dist/server/catalog.js");
const { METHODS } = await import("../dist/shared/grind.js");
const G = await import("../dist/shared/grindsize.js");
const { adviseFromRules } = await import("../dist/shared/suggest.js");
const { sameTrialSetup } = await import("../dist/shared/brew-trial.js");
const { changesBetween, FILTER_KEYS } = await import("../dist/shared/dialin.js");
const { brewNext } = await import("../dist/shared/brewnext.js");
const { filterBrews, withBags } = await import("../dist/shared/brewfilter.js");
const { FIELDS } = await import("../dist/shared/items.js");
const { readCoffeeJson, beanElement } = await import("../dist/shared/coffeejson.js");
const { registryLookup, cjVocab } = await import("../dist/server/routes-coffeejson.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { getSettings } = await import("../dist/server/settings.js");
const { ToolRunner } = await import("../dist/server/llm.js");

const db = openDb(path.join(tmp, "ground.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const made = async (url, body) => { const r = await call("POST", url, body); assert.ok(r.status < 300, `${url}: ${JSON.stringify(r.body)}`); return r.body; };
const { vocab, error } = loadBrewVocab(undefined, true);
const grinder = await made("/api/gear", { name: "Test grinder", type: "grinder", units: "clicks", grindRanges: { pourover: { low: 10, high: 20 } } });
const brewer = await made("/api/gear", { name: "Test cone", type: "brewer", defaultMethod: "pourover" });
const espresso = await made("/api/gear", { name: "Test machine", type: "brewer", defaultMethod: "espresso" });
const fine = await made("/api/inventory", { name: "Ground lot", roaster: "Example Roasters", amountG: 250, preGround: true, grindSize: "fine" });
const whole = await made("/api/inventory", { name: "Bean lot", roaster: "Example Roasters", amountG: 250 });

test("every method has its sizes, with a source, and a size that doesn't suit one says so", () => {
  assert.equal(error, null);
  assert.deepEqual(vocab.grindSizes.map((s) => s.id), [...G.GRIND_SIZES]);
  for (const m of METHODS) assert.ok(vocab.sizesFor[m]?.length, `${m} has sizes`);
  assert.equal(G.sizeWarning("fine", "pourover", vocab), "This coffee is ground fine (espresso). Pour-over usually needs medium-fine to medium-coarse.");
  assert.equal(G.sizeWarning("medium", "pourover", vocab), null);
  assert.equal(G.sizeWarning(null, "pourover", vocab), null, "no size: nothing to warn about");
  assert.equal(G.preGroundWords({ preGround: true, grindSize: "medium_fine" }), "Pre-ground, medium-fine");
  assert.equal(G.preGroundWords({ preGround: false, grindSize: "fine" }), null);
});

test("'ground' is read from a name or label only when it says so", () => {
  assert.deepEqual(G.groundFrom("House Blend, ground for filter"), { preGround: true, grindSize: "medium" });
  assert.deepEqual(G.groundFrom("Pre-ground espresso roast 250 g")?.preGround, true);
  assert.deepEqual(G.groundFrom("Ground coffee 200 g"), { preGround: true });
  assert.deepEqual(G.groundFrom("Pre-ground, medium roast"), { preGround: true }, "a roast isn't a grind size");
  for (const t of ["Common Ground Espresso", "Stoneground Lane", "Whole bean or ground for filter", "Medium roast", "Grown on volcanic ground", ""]) assert.equal(G.groundFrom(t), null, t);
});

test("a bag keeps how it's ground; the size goes with whole beans", async () => {
  assert.equal(fine.preGround, true); assert.equal(fine.grindSize, "fine");
  assert.equal(whole.preGround, false); assert.equal(whole.grindSize, null);
  let b = (await call("PUT", `/api/inventory/${fine.id}`, { notes: "older client" })).body;
  assert.equal(b.preGround, true, "an edit without the fields keeps them"); assert.equal(b.grindSize, "fine");
  b = (await call("PUT", `/api/inventory/${whole.id}`, { preGround: false, grindSize: "coarse" })).body;
  assert.equal(b.grindSize, null);
  assert.equal((await call("PUT", `/api/inventory/${whole.id}`, { grindSize: "gritty" })).status, 400);
  assert.ok(FIELDS.bags.includes("preGround") && FIELDS.bags.includes("grindSize"), "Brewlab JSON carries both");
});

test("a brew from it records that instead of a grinder, also from an older client", async () => {
  const base = { brewerId: brewer.id, doseG: 18, waterG: 300 };
  const a = await made("/api/brews", { ...base, inventoryId: fine.id });
  assert.deepEqual([a.preGround, a.grindSize, a.grinderId, a.grindSetting], [true, "fine", null, null], "taken from the bag");
  const c = await made("/api/brews", { ...base, inventoryId: fine.id, preGround: true, grindSize: "medium", grinderId: grinder.id, grindSetting: 12 });
  assert.deepEqual([c.preGround, c.grindSize, c.grinderId, c.grinderName, c.grindSetting], [true, "medium", null, null, null], "a grinder sent with it is dropped");
  const w = await made("/api/brews", { ...base, inventoryId: whole.id, grinderId: grinder.id, grindSetting: 14 });
  assert.deepEqual([w.preGround, w.grindSize, w.grindSetting], [false, null, 14]);
  await call("PUT", `/api/inventory/${fine.id}`, { grindSize: "coarse" });
  let e = (await call("PUT", `/api/brews/${a.id}`, { rating: 4 })).body;
  assert.deepEqual([e.preGround, e.grindSize], [true, "fine"], "a brew keeps what it was brewed with when the bag changes");
  e = (await call("PUT", `/api/brews/${a.id}`, { inventoryId: whole.id, grinderId: grinder.id, grindSetting: 13 })).body;
  assert.deepEqual([e.preGround, e.grindSize, e.grindSetting], [false, null, 13], "moved to whole beans");
  e = (await call("PUT", `/api/brews/${w.id}`, { inventoryId: fine.id })).body;
  assert.deepEqual([e.preGround, e.grindSize, e.grinderId], [true, "coarse", null], "moved to a pre-ground bag");
  await call("PUT", `/api/inventory/${fine.id}`, { grindSize: "fine" });
  const loose = await made("/api/brews", { ...base, coffee: "Office tin", preGround: true, grindSize: "medium" });
  assert.deepEqual([loose.preGround, loose.grindSize], [true, "medium"], "without a bag too");
  const log = (await call("GET", "/api/brews")).body;
  const picked = filterBrews(withBags(log, new Map()), { picked: { grinder: [G.PRE_GROUND] }, dates: {} }, "");
  assert.ok(picked.length >= 3 && picked.length < log.length, "the Grinder filter has Pre-ground");
});

test("nothing suggests another grind for it", () => {
  const input = { ratings: [3], tasteTags: [], processTags: ["fast drawdown"], doseG: 18, waterG: 300, tempC: 93, grindSetting: null, method: "pourover", grinder: null };
  const ground = adviseFromRules({ ...input, ground: true }, vocab, 4);
  assert.ok(ground.changes.every((x) => x.kind !== "grind"), JSON.stringify(ground));
  const sour = adviseFromRules({ ...input, tasteTags: ["sour"], processTags: [], ground: true }, vocab, 4);
  assert.ok(sour.changes.length && sour.changes.every((x) => x.kind !== "grind"), "sour: something other than the grind");
  const cup = { brewerId: "a", grinderId: null, grinderName: null, grindSetting: null, doseG: 18, waterG: 300, tempC: 93, method: "pourover", preGround: true, grindSize: "fine" };
  assert.equal(sameTrialSetup(cup, { ...cup, grindSize: "medium" }), false, "another size isn't the same setup");
  const fmt = { grind: (_, n) => String(n), temp: (n) => String(n) };
  assert.ok(changesBetween(cup, { ...cup, grindSize: "medium" }, fmt).some((x) => /pre-ground, medium/.test(x.text)));
  assert.equal(FILTER_KEYS.grinder(cup), G.PRE_GROUND);
});

test("What should I brew? leaves out recipes its size doesn't suit", () => {
  const bag = { id: 1, name: "G", status: "open", remainingG: 200, roastLevel: null, rest: null, frozen: false, daysToPeakEnd: null, daysToRest: null, grindSize: "fine" };
  const recipes = [{ id: 1, name: "V60", method: "pourover", doseG: 18, inventoryId: null }, { id: 2, name: "Shot", method: "espresso", doseG: 18, inventoryId: null }];
  const brews = [1, 1, 1, 2].map((recipeId, i) => ({ id: i, recipeId, inventoryId: 9, rating: null, doseG: 18, brewedAt: "2026-12-01T08:00:00Z" }));
  assert.equal(brewNext([bag], brews, recipes, 3, vocab)[0].recipeId, 2);
  assert.equal(brewNext([{ ...bag, grindSize: null }], brews, recipes, 3, vocab)[0].recipeId, 1, "no size: as before");
});

test("CoffeeJSON: a ground coffee says so both ways", () => {
  const bean = (form) => readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "Lot", ...(form ? { form } : {}) }] }, { ...registryLookup(), vocab: cjVocab(), gear: [], libraryGrinder: () => null }).beans[0].draft;
  assert.equal(bean("ground").preGround, true); assert.ok(!/Form:/.test(bean("ground").notes ?? ""));
  assert.ok(!bean("bean").preGround && !bean(null).preGround);
  const out = beanElement({ ...fine, tastingNotes: [] }, cjVocab(), { roasterNotes: false }, null);
  assert.equal(out.bean.form, "ground"); assert.ok(out.leftOut.some((x) => /ground \(fine/.test(x)), JSON.stringify(out.leftOut));
  assert.equal(beanElement({ ...whole, tastingNotes: [] }, cjVocab(), { roasterNotes: false }, null).bean.form, undefined, "whole beans: as before");
});

test("the assistant sees it, and Brew setup's numbers leave the grinder out with a warning", async () => {
  const recipe = await made("/api/recipes", { name: "Cone", brewerId: brewer.id, method: "pourover", doseG: 18, waterG: 300, tempC: 93, grinderId: grinder.id, grindSetting: 14, steps: [] });
  const run = new ToolRunner(assistantContext(db, 1, getSettings(db, 1)).tools);
  const tool = async (name, args) => { const r = await run.run(name, args); return typeof r === "string" ? JSON.parse(r) : r; };
  const text = JSON.stringify(await tool("brew_setup", { recipeId: recipe.id, bagId: fine.id }));
  assert.match(text, /usually needs/); assert.match(text, /preGround/); assert.doesNotMatch(text, /Test grinder/);
  assert.match(JSON.stringify(await tool("search_bags", { query: "pre-ground" })), /Ground lot/);
  assert.match(JSON.stringify(await tool("brew_setup", { recipeId: recipe.id, bagId: whole.id })), /Test grinder/);
});

test("Recommend a brew needs no grinder for it", async () => {
  let reply, prompt = "";
  const ai = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { prompt = b; res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "c", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(reply) } }] })); }); });
  await new Promise((r) => ai.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "m", LLM_BASE_URL: `http://127.0.0.1:${ai.address().port}/v1` });
  try {
    reply = { name: "Shot", brewerId: espresso.id, grinderId: grinder.id, method: "espresso", doseG: 18, waterG: 36, tempC: 93, grindSetting: 14, grindSecondary: "2", notes: "", preparation: "", steps: [{ label: "Pull", detail: "", atSec: 0, targetWaterG: 36 }], targetSec: null };
    const r = await call("POST", `/api/inventory/${fine.id}/recommend-brew`, { brewers: [espresso.id], notes: "" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.grinderId, r.body.grinderName, r.body.grindSetting, r.body.grindSecondary], [null, null, null, null], "a grinder it names anyway is dropped");
    assert.match(prompt, /bought ground \(fine\)/);
    assert.equal((await call("POST", `/api/inventory/${whole.id}/recommend-brew`, { brewers: [espresso.id], notes: "" })).status, 400, "whole beans still need one");
  } finally { ai.close(); for (const k of ["LLM_PROVIDER", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k]; }
});

test("an older client's brew of a pre-ground bag is pre-ground, whatever grinder it sends; a page that offers whole beans too says neither", async () => {
  const base = { brewerId: brewer.id, doseG: 18, waterG: 300 };
  const old = await made("/api/brews", { ...base, inventoryId: fine.id, grinderId: grinder.id, grindSetting: 12 });
  assert.deepEqual([old.preGround, old.grindSize, old.grinderId, old.grindSetting], [true, "fine", null, null]);
  const own = await made("/api/brews", { ...base, inventoryId: fine.id, preGround: false, grinderId: grinder.id, grindSetting: 12 });
  assert.deepEqual([own.preGround, own.grindSetting], [false, 12], "said outright: it was ground at home");
  const w = await made("/api/brews", { ...base, inventoryId: whole.id, grinderId: grinder.id, grindSetting: 14 });
  const moved = (await call("PUT", `/api/brews/${w.id}`, { inventoryId: fine.id, grinderId: grinder.id, grindSetting: 14 })).body;
  assert.deepEqual([moved.preGround, moved.grinderId], [true, null]);
  const { extractFromHtml } = await import("../dist/server/imports.js");
  const page = (description) => extractFromHtml(`<html><head><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Example Ground Coffee", description })}</script></head><body><main>Origin: Kenya</main></body></html>`, "https://example.com/x").draft;
  assert.equal(page("Choose whole bean or ground for filter.").preGround, undefined);
  assert.equal(page("A smooth cup.").preGround, true);
});

test("a recipe can be for ground coffee: no grinder, kept by copies and older clients, and its coffee decides when it doesn't say", async () => {
  const base = { method: "pourover", brewerId: brewer.id, doseG: 18, waterG: 300, steps: [] };
  const r = await made("/api/recipes", { ...base, name: "For ground", preGround: true, grindSize: "medium", grinderId: grinder.id, grindSetting: 14, grindSecondary: "x", grindTimeSec: 9 });
  assert.deepEqual([r.preGround, r.grindSize, r.grinderId, r.grinderName, r.grindSetting, r.grindSecondary, r.grindTimeSec], [true, "medium", null, null, null, null, null]);
  const copy = await made(`/api/recipes/${r.id}/copy`);
  assert.deepEqual([copy.preGround, copy.grindSize], [true, "medium"]);
  // An older client leaves the field out; naming a grinder makes it whole beans again.
  const { preGround: _p, grindSize: _s, ...old } = r;
  const kept = (await call("PUT", `/api/recipes/${r.id}`, { ...old, notes: "Older app" })).body;
  assert.deepEqual([kept.preGround, kept.grindSize], [true, "medium"]);
  const ground = (await call("PUT", `/api/recipes/${copy.id}`, { ...old, name: copy.name, grinderId: grinder.id, grindSetting: 15 })).body;
  assert.deepEqual([ground.preGround, ground.grinderId, ground.grindSetting], [null, grinder.id, 15]);
  assert.ok(FIELDS.recipes.includes("preGround"));
  assert.equal((await made("/api/recipes", { ...base, name: "Plain" })).preGround, null);

  assert.deepEqual(G.recipeGround(r, null), { preGround: true, grindSize: "medium" });
  assert.deepEqual(G.recipeGround(r, whole), { preGround: false, grindSize: null }, "another coffee says for itself");
  assert.deepEqual(G.recipeGround({ preGround: null, grindSize: "coarse", inventoryId: fine.id }, fine), { preGround: true, grindSize: "fine" });
  assert.deepEqual(G.recipeGround({ preGround: null, grindSize: "coarse" }, null), { preGround: false, grindSize: null }, "a blade grinder's size isn't pre-ground");
  assert.deepEqual(G.recipeGround({ preGround: false, inventoryId: fine.id }, fine), { preGround: false, grindSize: null });

  const setup = new ToolRunner(assistantContext(db, 1, getSettings(db, 1)).tools);
  const at = (a) => JSON.parse(setup.run("brew_setup", { recipeId: r.id, ...a }));
  assert.deepEqual([at({}).preGround, at({}).grindSize, at({}).grinder], [true, "medium", null]);
  const onBeans = at({ bagId: whole.id, grinderId: grinder.id });
  assert.ok(!onBeans.preGround && onBeans.grindSetting === null && onBeans.why.some((w) => /for ground coffee/.test(w)));
  const share = (await call("GET", `/api/recipes/${r.id}/coffeejson`)).body;
  assert.equal(share.document.recipes[0].grind.size, "medium"); assert.match(share.leftOut.join(" "), /pre-ground/);
});
