// Coffee filters in the assistant (lookups, drafts and their checks), Recommend a brew and the metrics.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-filter-assistant-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-filter-assistant-seed-"));
process.env.DISABLE_CRON = "1";

let prompt = "", reply = {};
const provider = http.createServer((req, res) => {
  let raw = ""; req.on("data", (c) => raw += c);
  req.on("end", () => { prompt = JSON.parse(raw).messages[0].content; res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "test", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(reply) }, finish_reason: "stop" }] })); });
});
await new Promise((r) => provider.listen(0, "127.0.0.1", r));
Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "test", LLM_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1` });

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { getSettings } = await import("../dist/server/settings.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { ToolRunner } = await import("../dist/server/llm.js");
const { collect, render } = await import("../dist/server/metrics.js");
const db = openDb(path.join(tmp, "db.sqlite"));
const server = await new Promise((r) => { const s = createApp(db).app.listen(0, "127.0.0.1", () => r(s)); });
after(() => { server.close(); provider.close(); });
const base = `http://127.0.0.1:${server.address().port}/api/`;
const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json() }; };
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };

const cone = await ok("POST", "gear", { name: "Test cone", type: "brewer", defaultMethod: "pourover", filterFits: [{ fit: "cone-02" }] });
const pot = await ok("POST", "gear", { name: "Test pot", type: "brewer", defaultMethod: "turkish" });
const flat = await ok("POST", "gear", { name: "Test flat", type: "brewer", defaultMethod: "pourover", filterFits: [{ fit: "wave-155" }] });
const mill = await ok("POST", "gear", { name: "Test mill", type: "grinder", units: "clicks", grindRanges: { min: 0, max: 40, methods: { pourover: { low: 10, high: 20 } } } });
const slow = await ok("POST", "filters", { name: "Slow paper", material: "paper", fits: ["cone-02"], count: 5 });
const fast = await ok("POST", "filters", { name: "Fast paper", material: "paper", fits: ["cone-02"] });
const wave = await ok("POST", "filters", { name: "Wave paper", material: "paper", fits: ["wave-155"] });
const used = (f, n = 1) => ({ id: f.id, name: f.name, n, place: null });
const bag = await ok("POST", "inventory", { name: "Test lot", amountG: 250, openedDate: "2026-01-01" });
const recipe = await ok("POST", "recipes", { name: "Test pour", brewerId: cone.id, grinderId: mill.id, method: "pourover", doseG: 15, waterG: 250, grindSetting: 15, filters: [used(slow)], steps: [] });
const log = (filters, totalTimeSec, rating, i) => ok("POST", "brews", { recipeId: recipe.id, recipeName: recipe.name, brewerId: cone.id, grinderId: mill.id, method: "pourover", inventoryId: bag.id, coffee: bag.name,
  doseG: 15, waterG: 250, grindSetting: 15, filters, totalTimeSec, rating, brewedAt: `2026-01-${String(i).padStart(2, "0")}T08:00:00.000Z` });
for (let i = 1; i <= 5; i++) { await log([used(slow)], 220, 3, i); await log([used(fast)], 180, 4, i + 10); }
const bare = await log([], 170, null, 25), unsaid = await log(null, 200, null, 26);

const tools = () => { const c = assistantContext(db, 1, getSettings(db, 1)), run = new ToolRunner(c.tools); return { ctx: c, run: (name, args = {}) => JSON.parse(run.run(name, args)) }; };

test("the lookups know the filters", () => {
  const { ctx, run } = tools();
  const snap = ctx.snapshot();
  assert.deepEqual(snap.filters.map((f) => f.name), ["Fast paper", "Slow paper", "Wave paper"]);
  assert.deepEqual([snap.filters[1].left, snap.filters[1].runningLow, snap.filters[1].fitsBrewers], [5, true, ["Test cone"]]);
  assert.ok(!("left" in snap.filters[0]), "not counted: nothing said about how many are left");
  assert.equal(run("search_brews", { filterId: fast.id }).total, 5);
  assert.deepEqual(run("search_brews", { query: "no filter" }).items.map((b) => b.id), [bare.id]);
  assert.equal(run("get_brew", { id: bare.id }).filter, "No filter");
  const u = run("get_brew", { id: unsaid.id });
  assert.ok(!("filter" in u) && u.filters === null, "not recorded isn't No filter");
  assert.equal(run("get_recipe", { id: recipe.id }).filter, "Slow paper");
  assert.equal(run("search_recipes", { query: "slow paper" }).total, 1);
  assert.deepEqual(run("get_gear", { id: cone.id }).yourFiltersThatFit.map((f) => f.name), ["Fast paper", "Slow paper"]);
  const stats = run("brew_stats", { period: "all", groupBy: "filter" });
  assert.deepEqual(stats.groups.map((g) => [g.label, g.count]).sort(), [["Fast paper", 5], ["No filter", 1], ["Slow paper", 5]], "a brew that doesn't say isn't a group");
});

test("filters compared, dialing in and Brew setup", () => {
  const { run } = tools();
  const f = run("coffee_filters", { recipeId: recipe.id, library: true, query: "" });
  assert.deepEqual(f.compared, [{ recipe: "Test pour", filter: "Fast paper", against: "Slow paper", cups: [5, 5], finishedSoonerBy: "0:40", ratingComparedWithOther: "+1" }]);
  assert.deepEqual(f.brewTimes.find((x) => x.filter === "Fast paper"), { filter: "Fast paper", usualTime: "3:00", cups: 5 });
  assert.ok(f.library.length && f.shapes.some((s) => s.id === "cone-02"));
  const d = run("dial_in", { bagId: bag.id, cups: "all" });
  assert.equal(d.bestCup.filter, "Fast paper"); assert.match(d.filtersNote, /different coffee filters/);
  assert.ok(d.choices.some((c) => c.by === "coffee filter"));
  const s = run("brew_setup", { recipeId: recipe.id });
  assert.equal(s.filters[0].name, "Slow paper"); assert.ok(!("recipeFilter" in s));
  const o = run("brew_setup", { recipeId: recipe.id, filterId: fast.id });
  assert.equal(o.recipeFilter, "Slow paper"); assert.match(o.why.join(" "), /finished about 0:40 sooner with it/);
  assert.match(run("brew_setup", { recipeId: recipe.id, filterId: wave.id }).why.join(" "), /isn't a shape Test cone takes/);
  assert.match(run("brew_setup", { recipeId: recipe.id, filterId: 9999 }).error, /No coffee filter/);
});

const noBrew = { editId: null, coffee: "Test lot", inventoryId: null, recipeId: null, brewedOn: null, brewerId: null, grinderId: null, doseG: null, waterG: null, tempC: null, grindSetting: null, rating: null, tasteTags: [], processTags: [], notes: null, totalTimeSec: null };
const noRecipe = { editId: null, name: "Drafted", brewerId: null, grinderId: null, inventoryId: null, coffee: null, method: null, roastLevel: null, doseG: null, waterG: null, tempC: null, grindSetting: null, targetSec: null, notes: null, steps: [], aidenProfile: null };
const noFilter = { editId: null, name: null, brand: null, material: null, color: null, size: null, shape: null, packSize: null, notes: null };
const ask = async (o) => { reply = { answer: "Here.", sources: [], brews: [], recipes: [], gear: [], bags: [], waters: [], actions: [], ...o }; return ok("POST", "assistant", { messages: [{ role: "user", text: "Log it" }] }); };

test("drafts: a brew's and recipe's filters are yours, or a name, or none", async () => {
  const r = await ask({ brews: [
    { ...noBrew, brewerId: cone.id, filters: [{ id: fast.id, name: "whatever", n: 2, place: "top" }] },
    { ...noBrew, brewerId: cone.id, filters: [{ id: null, name: "slow PAPER" }] },
    { ...noBrew, brewerId: cone.id, filters: [{ id: 9999, name: "Made up" }] },
    { ...noBrew, brewerId: cone.id, filters: [{ id: null, name: "Borrowed paper" }] },
    { ...noBrew, brewerId: cone.id, filters: [], noFilter: true },
    { ...noBrew, brewerId: cone.id, filters: [] },
    { ...noBrew, brewerId: pot.id, filters: [{ id: fast.id, name: "Fast paper" }] },
    noBrew,
  ], recipes: [{ ...noRecipe, brewerId: cone.id, filters: [{ id: wave.id, name: "Wave paper" }] }] });
  const f = r.brews.map((b) => b.filters);
  assert.deepEqual(f[0], [used(fast, 2)], "its name now, and no place for a pour-over");
  assert.deepEqual(f[1], [used(slow)], "found by name");
  assert.equal(f[2], null, "an id that isn't yours is never kept, and never becomes No filter"); assert.match(r.brews[2].warnings.join(), /isn't one of yours/);
  assert.deepEqual(f[3], [{ id: null, name: "Borrowed paper", n: 1, place: null }]); assert.match(r.brews[3].warnings.join(), /only its name is kept/);
  assert.deepEqual(f[4], []);
  assert.equal(f[5], null, "an empty list says nothing"); assert.equal(f[7], null, "left out says nothing");
  assert.equal(f[6], null); assert.match(r.brews[6].warnings.join(), /doesn't use a coffee filter/);
  assert.deepEqual(r.recipes[0].filters, [used(wave)], "a shape that doesn't match is said, not refused"); assert.match(r.recipes[0].warnings.join(), /isn't a shape Test cone takes/);
  assert.match(prompt, /which is not the same as "No filter"/);
});

test("drafts: filters themselves, from the library when it has them", async () => {
  const r = await ask({ filters: [
    { ...noFilter, libraryId: "hario-v60-white", name: "Hario V60 White", size: "02", material: "metal", packSize: 100 },
    { ...noFilter, libraryId: "hario-v60-white", name: "Hario V60 White", size: "09" },
    { ...noFilter, name: "Corner shop paper", material: "paper", shape: "round-thing" },
    { ...noFilter, editId: slow.id, notes: "Rinse twice" }, { ...noFilter, editId: 9999, notes: "x" },
  ] });
  assert.equal(r.filters.length, 4); assert.match(r.warnings.join(), /filter you can't see/);
  const [a, b, c, d] = r.filters;
  assert.deepEqual([a.name, a.material, a.shape, a.packSize, a.libraryId], ["Hario V60 White 02", "paper", "cone-02", 100, "hario-v60-white"], "the library's facts, the person's pack");
  assert.equal(b.libraryId, null); assert.match(b.warnings.join(), /comes in 01, 02, 03/);
  assert.equal(c.shape, null); assert.match(c.warnings.join(), /isn't one Brewlab knows/);
  assert.equal(d.notes, "Rinse twice");
  assert.equal((await ask({})).filters.length, 0, "a reply without the list is fine");
});

test("what's on screen in Brew setup goes along", async () => {
  reply = { answer: "Yes.", sources: [], brews: [], recipes: [], gear: [], bags: [], waters: [], actions: [] };
  await ok("POST", "assistant", { messages: [{ role: "user", text: "Is it right?" }], focus: { kind: "setup", setup: { recipeId: recipe.id, doseG: 15, waterG: 250, filters: [used(fast)] } } });
  assert.match(prompt, /"onScreen":\{[^}]*"filter":"Fast paper"/); assert.match(prompt, /"recipeFilter":"Slow paper"/);
  const bad = await call("POST", "assistant", { messages: [{ role: "user", text: "Is it right?" }], focus: { kind: "setup", setup: { recipeId: recipe.id, filters: "junk" } } });
  assert.equal(bad.status, 200, "a filter it can't read is left out");
});

test("Recommend a brew: only one of your filters that fits the brewer", async () => {
  const plan = { name: "Suggested", brewerId: cone.id, grinderId: mill.id, method: "pourover", doseG: 15, waterG: 250, tempC: 93, grindSetting: 15, grindSecondary: null, notes: "", preparation: "", steps: [{ label: "Pour", detail: "", atSec: 0, targetWaterG: 250 }] };
  const rec = (o, brewers = [cone.id]) => { reply = { ...plan, ...o }; return call("POST", `inventory/${bag.id}/recommend-brew`, { brewers, grinders: [mill.id], notes: "" }); };
  let r = await rec({ filterId: fast.id });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.filters, [used(fast)]);
  assert.match(prompt, /Fast paper/); assert.doesNotMatch(prompt, /Wave paper/, "one that fits none of the picked brewers isn't sent");
  r = await rec({}); assert.equal(r.status, 200); assert.equal(r.body.filters ?? null, null, "none named: Brew setup starts as usual");
  assert.equal((await rec({ filterId: wave.id })).status, 502); assert.equal((await rec({ filterId: 9999 })).status, 502);
  assert.equal((await rec({ filterId: wave.id }, [cone.id, flat.id])).status, 502, "it fits another picked brewer, not this one");
  assert.equal((await rec({ filterId: wave.id, brewerId: flat.id }, [cone.id, flat.id])).status, 200);
});

test("metrics: brews and rating by filter, and how many are left", () => {
  const text = render(collect(db, new Date()));
  assert.match(text, /brewlab_brews_by_filter_total\{filter="Fast paper"\} 5/); assert.match(text, /brewlab_brews_by_filter_total\{filter="No filter"\} 1/);
  assert.match(text, /brewlab_brews_by_filter_total\{filter="none"\} 1/); assert.match(text, /brewlab_brew_rating_average_by_filter\{filter="Fast paper"\} 4/);
  assert.match(text, new RegExp(`brewlab_filter_left\\{id="${slow.id}",name="Slow paper",brand="none"\\} 5`));
  assert.doesNotMatch(text, /brewlab_filter_left\{[^}]*Fast paper/); assert.match(text, /brewlab_filters_running_low 1/);
});
