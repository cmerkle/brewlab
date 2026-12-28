// Blade grinders: no dial, so recipes and brews have a grind size and a grind time (src/shared/blade.ts). Neither is ever worked out from
// another grinder's setting or a dose, and nothing converts to or from one.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-blade-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadBrewVocab } = await import("../dist/server/catalog.js");
const { adviseFromRules } = await import("../dist/shared/suggest.js");
const { sameTrialSetup } = await import("../dist/shared/brew-trial.js");
const { changesBetween, FILTER_KEYS } = await import("../dist/shared/dialin.js");
const { filterBrews, withBags } = await import("../dist/shared/brewfilter.js");
const { FIELDS } = await import("../dist/shared/items.js");
const { readCoffeeJson, beanElement } = await import("../dist/shared/coffeejson.js");
const { registryLookup, cjVocab } = await import("../dist/server/routes-coffeejson.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { getSettings } = await import("../dist/server/settings.js");
const { ToolRunner } = await import("../dist/server/llm.js");

const db = openDb(path.join(tmp, "blade.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const made = async (url, body) => { const r = await call("POST", url, body); assert.ok(r.status < 300, `${url}: ${JSON.stringify(r.body)}`); return r.body; };
const { vocab } = loadBrewVocab(undefined, true);
const { bladeHow, bladeWords, bladeValues, lastBladeUse, isBlade, byBlade } = await import("../dist/shared/blade.js");
const { bracketAdvice } = await import("../dist/shared/brew-trial.js");
const { recipeElement } = await import("../dist/shared/coffeejson.js");
const { catalogGear } = await import("../dist/server/catalog.js");
const { careTasksFor } = await import("../dist/shared/care.js");
const ranges = { step: 1, methods: { pourover: { low: 10, high: 20 } } };
const burr = await made("/api/gear", { name: "Test burr", type: "grinder", category: "hand-grinder", units: "clicks", grindRanges: ranges });
// A dial, burrs and ranges sent with a blade grinder (an older client, an items file) are dropped.
const blade = await made("/api/gear", { name: "Test blade", type: "grinder", category: "blade-grinder", units: "clicks", burrs: "Steel", grindRanges: ranges, rangeInfo: { confidence: "community", source: "https://example.com" } });
const brewer = await made("/api/gear", { name: "Test cone", type: "brewer", category: "cone-dripper", defaultMethod: "pourover" });
const base = { brewerId: brewer.id, method: "pourover", doseG: 18, waterG: 300, tempC: 93, steps: [] };
const recipe = await made("/api/recipes", { ...base, name: "Blade cone", grinderId: blade.id, grindSize: "medium_fine", grindTimeSec: 12 });
const picked = (x) => [x.grindSetting, x.grindSize, x.grindTimeSec];

test("a blade grinder has no dial, burrs or ranges, in the library too", async () => {
  assert.ok(isBlade(blade)); assert.deepEqual([blade.units, blade.burrs, blade.grindRanges, blade.rangeInfo ?? null], [null, null, null, null]);
  const lib = catalogGear("blade-grinder");
  assert.equal(lib.category, "blade-grinder"); assert.equal(lib.grindRanges, undefined);
  const mine = await made("/api/gear/from-catalog", { catalogId: "blade-grinder" });
  assert.ok(mine);
  assert.ok(careTasksFor(blade, null, [{ id: "g", label: "Clean", global: true, type: "grinder", unit: "g", amount: 1, days: 1 }]).length, "it can be reminded about cleaning");
  const used = await made("/api/recipes", { ...base, name: "Dialled", grinderId: burr.id, grindSetting: 14 });
  assert.equal(used.grindSetting, 14);
  const r = await call("PUT", `/api/gear/${burr.id}`, { ...burr, category: "blade-grinder" });
  assert.equal(r.status, 400); assert.match(r.body.error, /new grinder/, "a grinder with saved settings isn't turned into one");
});

test("words, and what's saved: a size and time stand in for a dial number", () => {
  assert.equal(bladeWords({ grindSize: "medium_fine", grindTimeSec: 12 }), "Medium-fine, 12 s");
  assert.equal(bladeWords({ grindTimeSec: 75 }), "1 min 15 s"); assert.equal(bladeWords({ preGround: true, grindSize: "fine" }), null); assert.equal(bladeWords({}), null);
  assert.equal(bladeHow({ grindSize: "medium", grindTimeSec: 14 }), "for 14 seconds, to a medium grind"); assert.equal(bladeHow({ grindTimeSec: 61 }), "for 1 minute 1 second");
  assert.equal(bladeHow({ grindSize: "extra_fine" }), "to an extra fine grind"); assert.equal(bladeHow({ grindTimeSec: 120 }), "for 2 minutes"); assert.equal(bladeHow({}), "");
  assert.deepEqual(bladeValues({ grindSetting: 14, grindSize: "fine" }, false), { grindSetting: 14, grindSize: null, grindTimeSec: null });
  assert.deepEqual(bladeValues({ grindSetting: 14, grindTimeSec: 9 }, true), { grindSetting: null, grindSize: null, grindTimeSec: 9 });
  assert.deepEqual(bladeValues({ grindSetting: 14 }, true), { grindSetting: 14, grindSize: null, grindTimeSec: null }, "an old number stays until it's replaced");
  assert.ok(byBlade(null, { grindTimeSec: 9 })); assert.ok(!byBlade({ category: "hand-grinder" }, { grindTimeSec: 9 }));
  const use = (method, brewedAt, grindTimeSec) => ({ grinderId: "b", method, brewedAt, grindTimeSec, doseG: 18 });
  const uses = [use("pourover", "2026-12-01", 10), use("immersion", "2026-12-05", 6), use("pourover", "2026-12-03", 12), use("pourover", "2026-12-09", null)];
  assert.equal(lastBladeUse(uses, "b", "pourover").grindTimeSec, 12); assert.equal(lastBladeUse(uses, "b", "espresso").grindTimeSec, 6); assert.equal(lastBladeUse(uses, "x", null), null);
});

test("recipes and brews keep them, through older clients, copies and a change of grinder", async () => {
  assert.deepEqual(picked(recipe), [null, "medium_fine", 12]);
  const { grindSize, grindTimeSec, ...old } = recipe;
  assert.deepEqual(picked((await call("PUT", `/api/recipes/${recipe.id}`, { ...old, notes: "x" })).body), [null, "medium_fine", 12], "an older client keeps them");
  assert.deepEqual(picked((await call("POST", `/api/recipes/${recipe.id}/copy`)).body), [null, "medium_fine", 12]);
  const other = await made("/api/recipes", { ...base, name: "Moves", grinderId: blade.id, grindSize: "medium", grindTimeSec: 8 });
  assert.deepEqual(picked((await call("PUT", `/api/recipes/${other.id}`, { ...base, name: "Moves", grinderId: burr.id, grindSetting: 15 })).body), [15, null, null]);
  assert.equal((await call("POST", "/api/recipes", { ...base, name: "Bad", grinderId: blade.id, grindTimeSec: 0 })).status, 400);
  assert.equal((await call("POST", "/api/recipes", { ...base, name: "Bad", grinderId: blade.id, grindSize: "chunky" })).status, 400);
  assert.equal((await call("POST", "/api/recipes", { ...base, name: "Blade cone", grinderId: blade.id, grindSize: "medium_fine", grindTimeSec: 14 })).body.id !== recipe.id, true, "another time is another recipe");

  const brew = await made("/api/brews", { ...base, recipeId: recipe.id, grinderId: blade.id, grindSize: "medium", grindTimeSec: 11 });
  assert.deepEqual([...picked(brew), brew.preGround], [null, "medium", 11, false]);
  const put = async (body) => (await call("PUT", `/api/brews/${brew.id}`, body)).body;
  assert.deepEqual(picked(await put({ rating: 4 })), [null, "medium", 11]);
  assert.deepEqual(picked(await put({ grinderId: burr.id, grindSetting: 13 })), [13, null, null], "a dial grinder: the size and time go");
  assert.deepEqual(picked(await put({ grinderId: blade.id, grindSetting: null, grindTimeSec: 10 })), [null, null, 10]);
  assert.deepEqual([...picked(await put({ preGround: true, grindSize: "coarse" }))], [null, "coarse", null], "bought ground after all: no time");
  assert.deepEqual(picked(await put({ preGround: false, grinderId: blade.id })), [null, null, null], "the bag's size doesn't become the grinder's");
  await put({ grindSize: "medium", grindTimeSec: 11 });
  const gone = await made("/api/gear", { name: "Lost blade", type: "grinder", category: "blade-grinder" });
  const kept = await made("/api/brews", { ...base, grinderId: gone.id, grindTimeSec: 7 });
  await call("DELETE", `/api/gear/${gone.id}`);
  assert.deepEqual(picked((await call("PUT", `/api/brews/${kept.id}`, { rating: 3 })).body), [null, null, 7], "a removed grinder's brew keeps its time");
});

test("starter recipes come with the usual size, never a time", async () => {
  const list = (await call("GET", `/api/setup/templates?brewerId=${brewer.id}`)).body;
  assert.ok(list.length);
  const { renderTemplate } = await import("../dist/server/catalog.js");
  const { loadCatalog } = await import("../dist/server/catalog.js");
  const t = loadCatalog().recipes.find((x) => x.method === "pourover");
  const own = [{ ...blade, type: "grinder" }, { id: t.brewer.ids[0] ?? "b", name: "B", type: "brewer", category: t.brewer.categories[0] ?? null, grindRanges: null }];
  const r = renderTemplate(t, own);
  assert.deepEqual([r.grinderId, r.grindSetting, r.grindSize], [blade.id, null, vocab.sizesFor.pourover[0]]);
  assert.equal(r.grindTimeSec, undefined);
  assert.equal(renderTemplate(t, [...own, { ...burr }]).grinderId, burr.id, "a grinder with a range for it comes first");
});

test("advice: grind longer or shorter, and no numbers", () => {
  const input = { ratings: [3], tasteTags: ["sour"], processTags: [], doseG: 18, waterG: 300, tempC: 93, grindSetting: null, method: "pourover", grinder: { id: blade.id, name: "Test blade", category: "blade-grinder" } };
  const grind = (tags) => adviseFromRules({ ...input, tasteTags: tags }, { ...vocab, limits: { ...vocab.limits, maxChanges: 5 } }, 4).changes.find((c) => c.kind === "grind");
  const [sour, bitter] = [grind(["sour"]), grind(["bitter"])];
  assert.match(sour.text, /longer/); assert.match(bitter.text, /shorter/);
  assert.deepEqual([sour.from, sour.to, bitter.to], [null, null, null]);
  const cup = { id: 2, userId: 1, brewedAt: "2026-12-02", inventoryId: 1, recipeId: 1, brewerId: "a", brewerName: null, grinderId: "b", method: "pourover", doseG: 18, waterG: 300, tempC: 93, grindSetting: null, grindTimeSec: 12, processTags: [], steps: [], sliders: { extraction: 1 } };
  const past = { ...cup, id: 1, brewedAt: "2026-12-01", sliders: { extraction: 5 }, tempC: 96 };
  assert.ok(bracketAdvice(cup, [past], null, vocab), "same grind time: the temperature is compared");
  assert.equal(bracketAdvice(cup, [{ ...past, grindTimeSec: 20 }], null, vocab), null, "another time is another setup");
});

test("Dialing in, search and the filter tell the cups apart", () => {
  const cup = { brewerId: "a", grinderId: "b", grinderName: "Test blade", grindSetting: null, doseG: 18, waterG: 300, tempC: 93, method: "pourover", grindSize: "medium", grindTimeSec: 12, brewedAt: "2026-12-01T08:00:00Z" };
  const fmt = { grind: (_, n) => String(n), temp: (n) => String(n) };
  assert.deepEqual(changesBetween(cup, { ...cup, grindTimeSec: 15 }, fmt).map((c) => [c.field, c.text]), [["grind", "Grind medium, 12 s → medium, 15 s"]]);
  assert.deepEqual(changesBetween(cup, { ...cup }, fmt), []);
  const items = withBags([{ ...cup, id: 1 }, { ...cup, id: 2, grindSize: "coarse" }], new Map());
  assert.equal(filterBrews(items, { picked: { grindSize: ["Coarse"] }, dates: {} }, "coarse, 12 s").length, 1);
  assert.equal(sameTrialSetup({ ...cup, id: 2 }, { ...cup, id: 1, grindTimeSec: 9 }), false);
});

test("Brewlab JSON and CoffeeJSON carry them", () => {
  for (const f of ["grindSize", "grindTimeSec"]) assert.ok(FIELDS.recipes.includes(f), f);
  const el = recipeElement({ ...recipe }, { brewer: null, brewerName: null, grinder: blade, grinderName: blade.name }, registryLookup() ? { registry: registryLookup() } : {}, null);
  assert.equal(el.grind.size, "medium_fine"); assert.equal(el.grind.setting, "12 s");
  const read = (gear, grind = el.grind) => readCoffeeJson({ coffeejson: "1.3", recipes: [{ ...el, grind }] }, { registry: registryLookup(), vocab: cjVocab(), gear, libraryGrinder: () => null }).recipes[0];
  const back = read([burr, blade]);
  assert.deepEqual([back.draft.grinderId, ...picked(back.draft)], [blade.id, null, "medium_fine", 12]);
  assert.ok(back.grind.every((o) => o.grinderId !== blade.id), "nothing offers to convert to it");
  const theirs = read([{ ...blade, id: "other", name: "Another blade" }]);
  assert.deepEqual([theirs.draft.grinderId, theirs.draft.grindSize, theirs.draft.grindTimeSec], ["other", "medium_fine", null], "someone else's time isn't yours");
  assert.equal(read([burr]).draft.grindSetting, null, "a time is never read as a dial number");
  // Shared on after a change: the size and time follow, the rest rides along.
  const carried = back.carried, now = { ...back.draft, name: back.draft.name, grindSize: "medium", grindTimeSec: 15 };
  const out = recipeElement({ ...now, doseG: 18, waterG: 300 }, { brewer: null, brewerName: back.draft.brewerName, grinder: blade, grinderName: blade.name }, { registry: registryLookup() }, carried);
  assert.deepEqual([out.grind.size, out.grind.setting], ["medium", "15 s"]);
});

test("the assistant: no dial to look up or convert, its own size and time, and drafts kept to it", async () => {
  const run = new ToolRunner(assistantContext(db, 1, getSettings(db, 1)).tools);
  const tool = async (name, args) => { const r = await run.run(name, args); return typeof r === "string" ? JSON.parse(r) : r; };
  const said = async (name, args) => JSON.stringify(await tool(name, args));
  assert.match(await said("convert_grind", { fromGrinderId: burr.id, toGrinderId: blade.id, method: "pourover", setting: 14 }), /no dial/);
  const own = await said("brew_setup", { recipeId: recipe.id });
  assert.match(own, /medium_fine/); assert.match(own, /"grindTimeSec":12/); assert.match(own, /lastTimed/);
  assert.match(await said("brew_setup", { recipeId: recipe.id, grinderId: burr.id }), /blade grinder.*range/);
  const dialled = await made("/api/recipes", { ...base, name: "For a burr", grinderId: burr.id, grindSetting: 14 });
  const moved = await said("brew_setup", { recipeId: dialled.id, grinderId: blade.id });
  assert.match(moved, /"grindSize":"medium_fine","grindTimeSec":null/); assert.match(moved, /"grindSetting":null/);
});

test("Recommend a brew: a size for it, never a setting or a time", async () => {
  let reply, prompt = "";
  const ai = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { prompt = b; res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "c", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(reply) } }] })); }); });
  await new Promise((r) => ai.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "m", LLM_BASE_URL: `http://127.0.0.1:${ai.address().port}/v1` });
  try {
    const bag = await made("/api/inventory", { name: "Bean lot", amountG: 250 });
    reply = { name: "Cone", brewerId: brewer.id, grinderId: blade.id, method: "pourover", doseG: 18, waterG: 300, tempC: 93, grindSetting: 14, grindSecondary: "2", notes: "", preparation: "", steps: [{ label: "Pour", detail: "", atSec: 0, targetWaterG: 300 }], targetSec: null };
    const r = await call("POST", `/api/inventory/${bag.id}/recommend-brew`, { brewers: [brewer.id], grinders: [blade.id], notes: "" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.grinderId, ...picked(r.body)], [blade.id, null, "medium_fine", undefined]);
    assert.equal(r.body.grindSecondary, null); assert.match(prompt, /blade grinder with no dial/);
    // The assistant: a size and time on the blade grinder, a stray dial number and another grinder's time left out.
    const draft = (d) => ({ editId: null, name: "D", brewerId: brewer.id, inventoryId: null, coffee: null, method: "pourover", roastLevel: null, doseG: 18, waterG: 300, tempC: 93, notes: null, steps: [], targetSec: null, aidenProfile: null, ...d });
    reply = { answer: "Here.", brews: [], gear: [], bags: [], waters: [], actions: [], sources: [], recipes: [draft({ grinderId: blade.id, grindSetting: 14, grindSize: "medium", grindTimeSec: 10 }), draft({ grinderId: burr.id, grindSetting: 14, grindSize: "medium", grindTimeSec: 10 })] };
    const a = await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Make two recipes" }] });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(a.body.recipes.map(picked), [[null, "medium", 10], [14, null, null]]);
    assert.ok(a.body.recipes.every((x) => x.warnings.length));
  } finally { ai.close(); for (const k of ["LLM_PROVIDER", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k]; }
});

test("a size and time aren't kept for a grinder with a dial, but history from a grinder changed since is; a used grinder can't become a blade one", async () => {
  const r = await made("/api/recipes", { ...base, name: "No dial set", grinderId: burr.id, grindSize: "coarse", grindTimeSec: 20 });
  assert.deepEqual(picked(r), [null, null, null]);
  const b = await made("/api/brews", { ...base, grinderId: burr.id, grindSize: "coarse", grindTimeSec: 20 });
  assert.deepEqual(picked(b), [null, null, null]);

  const was = await made("/api/gear", { name: "Was blade", type: "grinder", category: "blade-grinder" });
  const cup = await made("/api/brews", { ...base, grinderId: was.id, grindSize: "medium", grindTimeSec: 9 });
  assert.equal((await call("PUT", `/api/gear/${was.id}`, { name: "Was blade", type: "grinder", category: "hand-grinder" })).status, 200);
  assert.deepEqual(picked((await call("PUT", `/api/brews/${cup.id}`, { rating: 4 })).body), [null, "medium", 9], "rating it changes nothing about the grind");

  const numbered = await made("/api/gear", { name: "Numbered", type: "grinder", category: "hand-grinder" });
  await made("/api/recipes", { ...base, name: "On seven", grinderId: numbered.id, grindSetting: 7 });
  const no = await call("PUT", `/api/gear/${numbered.id}`, { name: "Numbered", type: "grinder", category: "blade-grinder" });
  assert.equal(no.status, 400); assert.match(no.body.error, /saved grind settings/);
});

test("an Aiden isn't offered the recipes for drip machines in general; another drip machine is", async () => {
  const { compatibleTemplates } = await import("../dist/server/catalog.js");
  const names = (g) => compatibleTemplates([{ type: "brewer", category: "batch-brewer", grindRanges: null, ...g }]).map((x) => x.template.id).sort();
  assert.deepEqual(names({ id: "a", catalogId: "fellow-aiden", name: "Fellow Aiden", profiles: "fellow-aiden" }), ["aiden-batch", "aiden-single-serve"]);
  assert.deepEqual(names({ id: "b", name: "Some drip machine" }), ["hamilton-beach-big-batch"]);
});

test("the running app offers an Aiden only its own recipes", async () => {
  const mine = async (catalogId) => {
    const g = await made("/api/gear/from-catalog", { catalogId });
    return (await call("GET", `/api/setup/templates?brewerId=${g.id}`)).body.map((t) => t.id).sort();
  };
  assert.deepEqual(await mine("fellow-aiden"), ["aiden-batch", "aiden-single-serve"]);
  assert.ok((await mine("hamilton-beach-drip")).includes("hamilton-beach-big-batch"));
});
