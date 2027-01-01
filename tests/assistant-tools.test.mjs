// The assistant's read-only lookups: the tools themselves, and the lookup loop on every provider
// (one stub server speaks Chat Completions, Responses, Gemini and Anthropic's streamed Messages).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-assistant-tools-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-assistant-tools-seed-"));
process.env.DISABLE_CRON = "1";

const final = { answer: "Your finished bag rated well.", sources: [{ title: "Example", url: "https://example.com/x" }], brews: [], recipes: [], gear: [], bags: [], waters: [], actions: [] };
/** Each provider call: `next(body)` returns { call: [name, args] } for a lookup, { status } for an error, or nothing for the final answer. */
let next = () => null, requests = [];
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const provider = http.createServer((req, res) => {
  let raw = ""; req.on("data", (c) => raw += c);
  req.on("end", () => {
    const body = JSON.parse(raw || "{}");
    requests.push({ url: req.url, body });
    const step = next(body, requests.length) ?? {};
    if (step.status) { res.writeHead(step.status, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: step.message ?? "tools are not supported", code: step.status } })); }
    const [name, args] = step.call ?? [];
    const text = JSON.stringify(step.final ?? final);
    if (req.url.includes("/chat/completions")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ id: "c", object: "chat.completion", created: 0, model: "test", choices: [{ index: 0, finish_reason: name ? "tool_calls" : "stop",
        message: name ? { role: "assistant", content: null, tool_calls: [{ id: `call_${requests.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] } : { role: "assistant", content: text } }] }));
    }
    if (req.url.includes("/responses")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ id: `resp_${requests.length}`, object: "response", created_at: 0, model: "test", status: "completed",
        output: name ? [{ type: "function_call", id: `fc_${requests.length}`, call_id: `call_${requests.length}`, name, arguments: JSON.stringify(args), status: "completed" }]
          : [{ type: "message", id: "msg", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }] }));
    }
    if (req.url.includes(":generateContent")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ candidates: [{ index: 0, finishReason: "STOP", content: { role: "model", parts: name ? [{ functionCall: { id: `g_${requests.length}`, name, args } }] : [{ text }] },
        ...(step.grounding ? { groundingMetadata: { groundingChunks: step.grounding.map((title) => ({ web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/x", title } })) } } : {}) }] }));
    }
    // Anthropic Messages, streamed.
    res.writeHead(200, { "content-type": "text/event-stream" });
    const block = name ? { type: "tool_use", id: `tu_${requests.length}`, name, input: {} } : { type: "text", text: "" };
    const delta = name ? { type: "input_json_delta", partial_json: JSON.stringify(args) } : { type: "text_delta", text };
    res.end(sse([
      { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "test", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: block }, { type: "content_block_delta", index: 0, delta }, { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: name ? "tool_use" : step.stop ?? "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }, { type: "message_stop" },
    ]));
  });
});
await new Promise((r) => provider.listen(0, "127.0.0.1", r));
const host = `http://127.0.0.1:${provider.address().port}`;
const use = (p) => Object.assign(process.env, { LLM_PROVIDER: p, LLM_MODEL: "test", LLM_API_KEY: "test-key", LLM_BASE_URL: p.startsWith("openai") ? `${host}/v1` : host });
use("openai-compatible");

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { getSettings } = await import("../dist/server/settings.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { ToolRunner, TOOL_LIMITS } = await import("../dist/server/llm.js");
const db = openDb(path.join(tmp, "db.sqlite"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
after(() => { server.close(); provider.close(); });
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json() }; };
const ask = () => call("POST", "/api/assistant", { messages: [{ role: "user", text: "How did my finished coffee go?" }] });

const small = (await call("POST", "/api/gear", { name: "Small grinder", type: "grinder", units: "clicks", grindRanges: { min: 0, max: 40, methods: { pourover: { low: 10, high: 20 } } } })).body;
const big = (await call("POST", "/api/gear", { name: "Big grinder", type: "grinder", units: "clicks", grindRanges: { min: 0, max: 120, methods: { pourover: { low: 50, high: 90 } } } })).body;
const open = (await call("POST", "/api/inventory", { name: "Open lot", roaster: "Example Roasters", openedDate: "2020-03-01", amountG: 250 })).body;
const old = (await call("POST", "/api/inventory", { name: "Old lot", roaster: "Archive Roasters", origin: "Kenya", openedDate: "2020-01-01", finishedDate: "2020-02-01", amountG: 250 })).body;
for (const [rating, day] of [[4, "2020-01-05"], [5, "2020-01-10"], [3, "2020-01-20"]])
  assert.equal((await call("POST", "/api/brews", { coffee: "Old lot", inventoryId: old.id, doseG: 15, waterG: 250, rating, grinderId: small.id, grinderName: small.name, brewedAt: `${day}T08:00:00.000Z` })).status, 200);
const recipe = (await call("POST", "/api/recipes", { name: "Morning cone", doseG: 15, waterG: 250, steps: [{ label: "Bloom", atSec: 0, targetWaterG: 40 }] })).body;

test("the assistant estimates a person's share of logged caffeine and respects brew visibility", () => {
  const data = openDb(path.join(tmp, "caffeine.sqlite"));
  const stamp = new Date().toISOString();
  data.prepare("INSERT INTO users (id, name, createdAt, updatedAt) VALUES (2, 'Test Drinker', ?, ?)").run(stamp, stamp);
  data.prepare("INSERT INTO user_settings (userId, key, value) VALUES (2, 'dailyCaffeineLimitMg', '275')").run();
  const insert = data.prepare("INSERT INTO brews (userId, brewedAt, method, doseG, waterG, brewerDrank) VALUES (1, '2020-01-05', 'pourover', 20, 320, ?)");
  const shared = Number(insert.run(1).lastInsertRowid);
  const privateBrew = Number(insert.run(1).lastInsertRowid);
  data.prepare("INSERT INTO brew_drinkers (brewId, userId) VALUES (?, 2)").run(shared);
  const runner = new ToolRunner(assistantContext(data, 2, getSettings(data, 2)).tools);
  const intake = JSON.parse(runner.run("caffeine_intake", { from: "2020-01-05", to: "2020-01-06" }));
  assert.deepEqual([intake.estimatedTotalMg, intake.estimatedDailyAverageMg, intake.dailyLimitMg, intake.calendarDays], [108, 54, 275, 2]);
  assert.deepEqual(intake.perDay, [{ date: "2020-01-05", estimatedCaffeineMg: 108 }]);
  const brew = JSON.parse(runner.run("get_brew", { id: shared }));
  assert.deepEqual([brew.estimatedCaffeineMg, brew.estimatedCaffeineFullBrewMg], [108, 216]);
  assert.match(JSON.parse(runner.run("get_brew", { id: privateBrew })).error, /No brew/);
  data.close();
});

test("the snapshot is small and the tools reach the rest", () => {
  const ctx = assistantContext(db, 1, getSettings(db, 1));
  const snap = ctx.snapshot();
  assert.deepEqual(snap.stash.map((b) => b.name), ["Open lot"], "only the Stash is in the snapshot");
  assert.equal(snap.counts.finishedBags, 1); assert.equal(snap.counts.brews, 3);
  assert.ok(snap.latestBrews.length <= 5); assert.ok(!("steps" in snap.recipes[0]), "recipe names only");
  const runner = new ToolRunner(ctx.tools);
  const run = (name, args) => JSON.parse(runner.run(name, args));
  assert.deepEqual(run("search_bags", { status: "finished" }).items.map((b) => b.name), ["Old lot"]);
  assert.deepEqual(run("search_bags", { query: "kenya" }).items.map((b) => b.name), ["Old lot"], "search covers origin");
  const brews = run("search_brews", JSON.stringify({ bagId: old.id, sort: "rating" }));
  assert.equal(brews.total, 3); assert.equal(brews.avgRating, 4); assert.equal(brews.items[0].rating, 5);
  assert.equal(run("search_brews", { from: "2020-01-06", to: "2020-01-10" }).total, 1, "dates are inclusive days");
  const bag = run("get_bag", { id: old.id });
  assert.equal(bag.brewCount, 3); assert.equal(bag.finishedDate, "2020-02-01");
  assert.equal(run("get_recipe", { id: recipe.id }).steps[0].label, "Bloom");
  assert.match(run("get_recipe", { id: 999999 }).error, /No recipe/);
  assert.equal(run("get_brew", { id: brews.items[0].id }).rating, 5);
  const conv = run("convert_grind", { fromGrinderId: small.id, toGrinderId: big.id, method: "pourover", setting: 15 });
  assert.equal(conv.setting, 70, "Brewlab's own positional conversion");
  const upTo = run("brew_stats", { period: "7d", to: "2020-01-10" });
  assert.deepEqual([upTo.from, upTo.toExclusive], ["2020-01-04", "2020-01-11"], "to alone: the period ending that day");
  assert.match(run("convert_grind", { fromGrinderId: small.id, toGrinderId: "nope", method: "pourover", setting: 15 }).error, /grinders/);
  const stats = run("brew_stats", { period: "all", groupBy: "origin" });
  assert.equal(stats.totals.brews, 3); assert.equal(stats.groups[0].label, "Kenya"); assert.equal(stats.groups[0].count, 3);
  assert.deepEqual(runner.lookups.slice(0, 3), ["your bags", 'bags matching "kenya"', "your brews"]);
  const more = new ToolRunner(ctx.tools), run2 = (name, args) => JSON.parse(more.run(name, args));
  assert.ok(Array.isArray(run2("discover", {}).tried)); assert.ok(Array.isArray(run2("water_recipes", {}).items));
  assert.ok(Array.isArray(run2("gear_library", { query: "a" }).items));
  assert.match(run2("get_bag", { id: "x" }).error, /Invalid arguments/);
  assert.match(run2("search_bags", { limit: 500 }).error, /Invalid arguments/, "page sizes are capped");
  assert.match(run2("delete_everything", {}).error, /no tool/);
  while (more.calls < TOOL_LIMITS.calls) more.run("search_bags", {});
  assert.match(run2("search_bags", {}).error, /limit reached/, "calls per reply are capped");
});

for (const p of ["openai-compatible", "openai", "gemini", "anthropic"]) {
  test(`${p}: the model looks things up, then answers`, async () => {
    use(p); requests = [];
    next = (_body, n) => (n === 1 ? { call: ["search_bags", { status: "finished" }] } : null);
    const r = await ask();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.answer, final.answer); assert.deepEqual(r.body.lookups, ["your bags"]);
    assert.equal(requests.length, 2);
    const second = JSON.stringify(requests[1].body);
    assert.match(second, /Archive Roasters/, "the lookup's result goes back to the model");
    assert.doesNotMatch(JSON.stringify(requests[0].body), /Archive Roasters/, "a finished bag isn't in the first prompt");
    assert.ok(JSON.stringify(requests[0].body).includes("search_brews"), "the tools are offered");
    if (p === "openai") { assert.equal(requests[1].body.previous_response_id, "resp_1"); assert.equal(requests[1].body.input[0].type, "function_call_output"); }
    if (p === "anthropic") assert.equal(requests[1].body.messages.at(-1).content[0].type, "tool_result");
    if (p === "gemini") assert.ok(requests[1].body.contents.at(-1).parts[0].functionResponse);
  });
}

test("a model that keeps looking things up is made to answer", async () => {
  use("openai-compatible"); requests = [];
  next = (body) => (body.tool_choice === "none" ? null : { call: ["search_bags", {}] });
  const r = await ask();
  assert.equal(r.status, 200);
  assert.equal(requests.length, TOOL_LIMITS.rounds + 1);
});

test("a server that rejects tool_choice, or ignores it, still gets an answer from the lookups so far", async () => {
  use("openai-compatible");
  requests = []; next = (body) => (body.tool_choice ? { status: 400, message: "unknown parameter: tool_choice" } : body.tools ? { call: ["search_bags", {}] } : null);
  let r = await ask();
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.answer, final.answer);
  assert.match(requests.at(-1).body.messages[0].content, /Lookup results so far/); assert.equal(requests.at(-1).body.tools, undefined);
  requests = []; next = (body) => (body.tools ? { call: ["search_bags", {}] } : null);
  r = await ask();
  assert.equal(r.status, 200, "ignoring tool_choice ends in the plain request, not an error");
  assert.equal(requests.length, TOOL_LIMITS.rounds + 2);
});

test("openai-compatible without tool calls gets the main lookups up front", async () => {
  use("openai-compatible"); requests = [];
  next = (body) => (body.tools ? { status: 400 } : null);
  const r = await ask();
  assert.equal(r.status, 200);
  assert.equal(requests.length, 2);
  assert.match(requests[1].body.messages[0].content, /Lookups are not available/);
  assert.match(requests[1].body.messages[0].content, /Old lot/, "finished bags are in the preloaded lookups");
  assert.deepEqual(r.body.lookups, ["your bags"], "only what the question is about");
  // Another question, other lookups; one about none of them gets none (the snapshot covers the basics).
  requests = [];
  const sour = await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Why was my last brew sour?" }] });
  assert.deepEqual(sour.body.lookups, ["your brews"]);
  requests = [];
  const plain = await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Hello there" }] });
  assert.deepEqual(plain.body.lookups, []);
  assert.doesNotMatch(requests[1].body.messages[0].content, /"search_(bags|brews|recipes)"/, "no extra records sent for a question that doesn't need them");
});

test("openai-compatible: other provider errors don't resend with preloaded records", async () => {
  use("openai-compatible");
  for (const step of [{ status: 401, message: "invalid api key" }, { status: 429, message: "rate limited" }, { status: 500, message: "upstream failed" }, { status: 400, message: "context length exceeded" }, { status: 400, message: "Invalid schema for function 'search_bags': unexpected value" }]) {
    requests = []; next = () => step;
    const r = await ask();
    assert.notEqual(r.status, 200, `${step.status} fails`);
    // (the SDK may retry the same request; what must not happen is the fallback without tools)
    assert.ok(requests.every((x) => x.body.tools?.length), `${step.status} ${step.message}: no request with preloaded records`);
    assert.doesNotMatch(JSON.stringify(requests.map((x) => x.body)), /Lookups are not available/);
  }
});

test("gemini answers without search when it refuses search next to lookups", async () => {
  use("gemini"); requests = [];
  next = (body) => (body.tools?.some((t) => t.googleSearch) && body.tools.some((t) => t.functionDeclarations) ? { status: 400, message: "Search grounding is not supported with function calling" } : null);
  const r = await ask();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(requests.length, 2);
  assert.deepEqual(r.body.sources, [], "no sources when search didn't run");
  // Any other 400 is reported, not retried without search.
  requests = []; next = () => ({ status: 400, message: "Invalid JSON payload: function_declarations[0].parameters" });
  assert.equal((await ask()).status, 502); assert.equal(requests.length, 1);
  next = () => null;
});

test("sources come from Gemini's grounding, never the model's own URLs", async () => {
  use("gemini");
  requests = []; next = () => ({ grounding: ["example.com"] });
  assert.deepEqual((await ask()).body.sources, [{ title: "example.com", url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/x" }],
    "Gemini's own grounding links are the sources, not the URLs the model wrote");
  requests = []; next = () => null;
  assert.deepEqual((await ask()).body.sources, [], "no grounding, no sources");
});

test("brew_setup uses Brew setup's own numbers and brew_troubleshoot its rules of thumb", async () => {
  const cone = (await call("POST", "/api/recipes", { name: "Ranged cone", method: "pourover", doseG: 15, waterG: 250, grinderId: small.id, grinderName: small.name, grindSetting: 15,
    steps: [{ label: "Bloom", atSec: 0, targetWaterG: 50 }, { label: "Finish", atSec: 45, targetWaterG: 250 }] })).body;
  const ctx = assistantContext(db, 1, getSettings(db, 1)), runner = new ToolRunner(ctx.tools);
  assert.equal(ctx.snapshot().settings.defaultRatio, getSettings(db, 1).defaultRatio, "the snapshot carries the person's Brew setup settings");
  const same = JSON.parse(runner.run("brew_setup", { recipeId: cone.id }));
  assert.equal(same.grindSetting, 15); assert.equal(same.waterG, 250);
  const twice = JSON.parse(runner.run("brew_setup", { recipeId: cone.id, doseG: 30, grinderId: big.id }));
  assert.equal(twice.waterG, 500, "the ratio holds"); assert.equal(twice.steps[1].targetWaterG, 500, "pours scale with the water");
  assert.match(twice.why.join(" "), /Converted from Small grinder/);
  assert.match(twice.why.join(" "), /coarser for the dose/, "the dose nudge (on by default) moves the grind");
  assert.ok(twice.grindSetting > 70, "coarser than the plain conversion");
  const byWater = JSON.parse(runner.run("brew_setup", { recipeId: cone.id, waterG: 500 }));
  assert.deepEqual([byWater.doseG, byWater.waterG], [30, 500], "water alone moves the coffee, as in Brew setup");
  const loose = (await call("POST", "/api/recipes", { name: "No method", doseG: 15, waterG: 250, grinderId: small.id, grinderName: small.name, grindSetting: 15, steps: [] })).body;
  const moved = JSON.parse(runner.run("brew_setup", { recipeId: loose.id, grinderId: big.id }));
  assert.equal(moved.grindSetting, null, "no method: the old dial number isn't carried to another grinder");
  assert.match(moved.why.join(" "), /no method/);
  const brewId = JSON.parse(runner.run("search_brews", { bagId: old.id })).items[0].id;
  const fix = JSON.parse(runner.run("brew_troubleshoot", { brewId, tasteTags: ["sour"] }));
  assert.equal(fix.rulesOfThumb.diagnosis, "under"); assert.equal(fix.matched[0].word, "sour");
  assert.ok(fix.words.taste.includes("bitter"));
  // A shared recipe whose grinder this person can't see (here: none at all) gives no bare dial number.
  const noGrinder = (await call("POST", "/api/recipes", { name: "No grinder", method: "pourover", doseG: 15, waterG: 250, grindSetting: 22, steps: [] })).body;
  const bare = JSON.parse(new ToolRunner(ctx.tools).run("brew_setup", { recipeId: noGrinder.id }));
  assert.equal(bare.grindSetting, null); assert.match(bare.why.join(" "), /no grinder/);
  const lib = JSON.parse(runner.run("water_recipes", { library: true }));
  assert.ok(lib.library.additives.some((a) => a.id === "epsom-salt")); assert.ok(lib.library.bases.some((b) => b.id === "distilled"));
});

test("brew_setup sets a Fellow Aiden up as Brew setup does: basket, dial amounts, ratio, coffee typed over", async () => {
  const aiden = (await call("POST", "/api/gear/from-catalog", { catalogId: "fellow-aiden" })).body;
  const cup = (await call("POST", "/api/recipes", { name: "Tool cup", method: "pourover", brewerId: aiden.id, doseG: 20, waterG: 320, tempC: 94, grinderId: small.id, grinderName: small.name, grindSetting: 15, steps: [] })).body;
  const run = (args) => JSON.parse(new ToolRunner(assistantContext(db, 1, getSettings(db, 1)).tools).run("brew_setup", { recipeId: cup.id, ...args }));
  const plain = run({});
  assert.deepEqual([plain.method, plain.doseG, plain.waterG, plain.aiden.setRatio, plain.aiden.coffeeItAsksForG], ["pourover", 20, 320, "1:16", 20]);
  assert.match(plain.aiden.onTheAiden, /not set/);
  const off = run({ waterG: 333 });
  assert.notEqual(off.waterG, 333); assert.match(off.why.join(" "), /nearest water amount/);
  assert.equal(off.steps.at(-1).targetWaterG, off.waterG, "the pours end at the amount on the dial");
  const stronger = run({ aidenRatio: 15 });
  assert.deepEqual([stronger.waterG, stronger.aiden.setRatio, stronger.doseG], [320, "1:15", 21.3], "another ratio moves the coffee, never the water");
  const typed = run({ waterG: 320, doseG: 22 });
  assert.deepEqual([typed.doseG, typed.waterG, typed.aiden.setRatio, typed.aiden.coffeeItAsksForG], [22, 320, "1:16", 20], "coffee typed over leaves the water and ratio");
  assert.match(typed.aiden.note, /asks for 20 g/);
  const batch = run({ waterG: 900 });
  assert.equal(batch.method, "batch", "an amount only the batch basket takes");
  assert.equal(run({ waterG: 450, aidenBasket: "batch" }).method, "batch"); assert.equal(run({ waterG: 450, aidenBasket: "ss" }).method, "pourover");
  // From Brew setup's screen: the basket and ratio picked there reach the assistant.
  const seen = assistantContext(db, 1, getSettings(db, 1)).focusDetails({ kind: "setup", setup: { recipeId: cup.id, doseG: 28.1, waterG: 450, tempC: 92, aidenBasket: "batch", aidenRatio: 16, aidenPulses: 2 } });
  const as = seen.brewSetup.recipeAsSetUp;
  assert.deepEqual([as.method, as.tempC, as.aiden.setRatio], ["batch", 92, "1:16"]); assert.match(as.aiden.pours, /2 pulses/);
  const lib = JSON.parse(new ToolRunner(assistantContext(db, 1, getSettings(db, 1)).tools).run("gear_library", { query: "aiden" }));
  assert.equal(lib.items[0].takesAidenProfiles, true);
});

/** A bag action has none of caffeine's fields. */
const none = { name: null, mg: null, date: null, time: null };
test("drafts can change existing items, several at once, and actions are checked", async () => {
  use("openai-compatible");
  next = () => null;
  const brew = (await call("GET", "/api/brews")).body[0];
  const empty = { name: null, roaster: null, origin: null, processMethod: null, roastLevel: null, roastDate: null, purchaseDate: null, tastingNotes: [], amountG: null, price: null, url: null, notes: null };
  const noSize = (await call("POST", "/api/inventory", { name: "No size lot" })).body;
  const stock = (await call("POST", "/api/water", { name: "Test stock", concentrate: true, baseId: "distilled", volume: 1, volumeUnit: "L", additives: [] })).body;
  const plain = (await call("POST", "/api/water", { name: "Plain", baseId: "distilled", volume: 1, volumeUnit: "L", additives: [] })).body;
  Object.assign(final, {
    brews: [{ editId: brew.id, coffee: null, inventoryId: null, recipeId: null, waterId: stock.id, brewedOn: null, brewerId: null, grinderId: null, doseG: null, waterG: null, tempC: null, grindSetting: 45, rating: 4.5, tasteTags: [], processTags: [], notes: null, totalTimeSec: null },
      { editId: 999999, coffee: null, inventoryId: null, recipeId: null, brewedOn: null, brewerId: null, grinderId: null, doseG: null, waterG: null, tempC: null, grindSetting: null, rating: 2, tasteTags: [], processTags: [], notes: null, totalTimeSec: null }],
    bags: [{ ...empty, editId: open.id, price: 18 }, { ...empty, editId: 999999, name: "Ghost" }],
    waters: [{ editId: null, name: "Soft", baseId: "nope", volume: 1, volumeUnit: "L", additives: [{ concentrateId: null, additiveId: "epsom-salt", name: "Epsom salt", amount: 0.1, unit: "g" }, { concentrateId: null, additiveId: "made-up", name: "Mystery drops", amount: 2, unit: "drops" }, { concentrateId: null, additiveId: "epsom-salt", name: "Epsom salt", amount: 3, unit: "drops" },
      { concentrateId: stock.id, additiveId: null, name: "Test stock", amount: 5, unit: "g" }, { concentrateId: plain.id, additiveId: null, name: "Plain", amount: 5, unit: "g" }], notes: null }],
    actions: [{ type: "use_coffee", bagId: open.id, grams: 20, date: "2024-03-02" }, { type: "use_coffee", bagId: noSize.id, grams: 20 }, { type: "finish_bag", bagId: old.id, grams: null },
      { type: "add_caffeine", bagId: open.id, grams: 3, name: " Example latte ", mg: 75, date: "2024-03-02", time: "08:15" }, { type: "add_caffeine", name: "Later", mg: 50, date: "2999-01-01", time: "8am" },
      { type: "add_caffeine", name: "No amount", mg: null }, { type: "add_caffeine", name: "A vat", mg: 99999 }],
  });
  const reply = await ask(), r = reply.body;
  assert.equal(reply.status, 200, r.error);
  assert.equal(r.brews.length, 1, "a brew that isn't in your log can't be changed"); assert.equal(r.brews[0].editId, brew.id);
  assert.equal(r.brews[0].waterId, null, "a concentrate isn't brewed with"); assert.match(r.brews[0].warnings.join(" "), /isn't one of your water recipes/);
  assert.equal(r.brews[0].grindSetting, null, "a change is checked against the brew's own grinder");
  assert.match(r.brews[0].warnings.join(" "), /outside Small grinder's dial/, "a draft's note goes on that draft");
  assert.doesNotMatch(r.warnings.join(" "), /outside Small grinder's dial/, "…not on the reply");
  assert.deepEqual(r.bags[0].warnings, [], "the bag's editor doesn't get the brew's note");
  assert.equal(r.brews[0].rating, 4.5);
  assert.deepEqual(r.bags.map((b) => b.editId), [open.id]); assert.match(r.warnings.join(" "), /bag you can't see/);
  assert.equal(r.waters[0].baseId, null); assert.equal(r.waters[0].additives[0].additiveId, "epsom-salt"); assert.equal(r.waters[0].additives[1].additiveId, null);
  assert.match(r.waters[0].warnings.join(" "), /Mystery drops isn't an additive Brewlab knows/);
  assert.notEqual(r.waters[0].additives[2].unit, "drops", "a unit the additive can't be measured in is changed");
  assert.match(r.waters[0].warnings.join(" "), /not drops, so the unit was changed: check the amount/);
  assert.equal(r.waters[0].additives[3].concentrateId, stock.id, "your own concentrate stays linked"); assert.equal(r.waters[0].additives[3].additiveId, null);
  assert.equal(r.waters[0].additives[4].concentrateId, null, "a water that isn't a concentrate isn't one");
  assert.match(r.waters[0].warnings.join(" "), /Plain isn't one of your concentrates/);
  assert.deepEqual(r.actions, [{ type: "use_coffee", bagId: open.id, grams: 20, ...none, date: "2024-03-02" }, { type: "add_caffeine", bagId: null, grams: null, name: "Example latte", mg: 75, date: "2024-03-02", time: "08:15" },
    { type: "add_caffeine", bagId: null, grams: null, ...none, name: "Later", mg: 50 }], "no size, already finished, or no usable amount of caffeine: left out");
  assert.match(r.warnings.join(" "), /Later wasn't a valid past day/); assert.match(r.warnings.join(" "), /how many mg/); assert.match(r.warnings.join(" "), /A vat was left out/);
  assert.match(r.warnings.join(" "), /No size lot has no bag size/);
  assert.equal((await call("GET", `/api/inventory/${open.id}`)).body.unloggedG, 0, "an action never runs by itself");
  Object.assign(final, { brews: [], bags: [], waters: [], actions: [] });
});

test("a brew you made for others and didn't drink gets no rating or taste of yours", async () => {
  use("openai-compatible");
  next = () => null;
  const made = (await call("POST", "/api/brews", { doseG: 60, waterG: 1000, guests: 2, brewerDrank: false })).body;
  const d = { editId: made.id, coffee: null, inventoryId: null, recipeId: null, waterId: null, brewedOn: null, brewerId: null, grinderId: null, doseG: null, waterG: null, tempC: null, grindSetting: null, rating: 4, tasteTags: ["Sweet"], processTags: [], notes: null, totalTimeSec: null };
  Object.assign(final, { brews: [{ ...d, notes: "They liked it" }], bags: [], waters: [], actions: [] });
  let r = (await ask()).body;
  assert.deepEqual([r.brews[0].rating, r.brews[0].tasteTags, r.brews[0].notes], [null, [], "They liked it"]);
  assert.match(r.brews[0].warnings.join(" "), /didn't drink that brew/);
  Object.assign(final, { brews: [d] });
  r = (await ask()).body;
  assert.equal(r.brews.length, 0, "nothing else to change: no draft"); assert.match(r.warnings.join(" "), /didn't drink that brew/);
  await call("DELETE", `/api/brews/${made.id}`);
  Object.assign(final, { brews: [] });
});

test("bag actions are offered only for a bag they can change", async () => {
  use("openai-compatible");
  next = () => null;
  const mk = async (o) => (await call("POST", "/api/inventory", { name: "Action lot", ...o })).body;
  const fresh = await mk({ name: "Fresh lot" }), opened = await mk({ name: "Opened lot", openedDate: "2024-01-02" });
  const done = await mk({ name: "Done lot", openedDate: "2024-01-02", finishedDate: "2024-01-20" });
  const frozen = await mk({ name: "Frozen lot", frozenPeriods: [{ from: "2024-01-03T10:00:00.000Z", to: null }] });
  const act = (type, bag) => ({ ...none, type, bagId: bag.id, grams: null });
  Object.assign(final, { actions: [act("open_bag", fresh), act("open_bag", opened), act("unopen_bag", opened), act("unopen_bag", fresh), act("unfinish_bag", done)] });
  let r = (await ask()).body;
  assert.deepEqual(r.actions, [act("open_bag", fresh), act("unopen_bag", opened), act("unfinish_bag", done)]);
  assert.match(r.warnings.join(" "), /Opened lot is already open/); assert.match(r.warnings.join(" "), /Fresh lot isn't open/);
  Object.assign(final, { actions: [act("unfinish_bag", opened), act("freeze_bag", fresh), act("freeze_bag", frozen), act("thaw_bag", frozen), act("thaw_bag", fresh)] });
  r = (await ask()).body;
  assert.deepEqual(r.actions, [act("freeze_bag", fresh), act("thaw_bag", frozen)]);
  assert.match(r.warnings.join(" "), /Opened lot is already in your Stash/); assert.match(r.warnings.join(" "), /Frozen lot is already frozen/); assert.match(r.warnings.join(" "), /Fresh lot isn't frozen/);
  Object.assign(final, { actions: [act("freeze_bag", done)] });
  r = (await ask()).body;
  assert.deepEqual(r.actions, [], "a finished bag only goes back to the Stash");
  const sized = await mk({ name: "Sized lot", amountG: 200 });
  const left = (bag, grams) => ({ ...none, type: "set_remaining", bagId: bag.id, grams });
  Object.assign(final, { actions: [left(sized, 200), left(sized, 0), left(sized, 250), left(fresh, 100), left(sized, null)] });
  r = (await ask()).body;
  assert.deepEqual(r.actions, [left(sized, 200), left(sized, 0)], "what's left: 0 to the bag size, for a bag with a size");
  assert.match(r.warnings.join(" "), /between 0 and the bag size \(200 g\)/); assert.match(r.warnings.join(" "), /Fresh lot has no bag size, so what's left can't be set/);
  assert.equal((await call("GET", `/api/inventory/${fresh.id}`)).body.status, "unopened", "an action never runs by itself");
  Object.assign(final, { actions: [] });
});

test("the assistant knows what it was opened from and the page it's on", async () => {
  use("openai-compatible"); requests = []; next = () => null;
  await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Is this one resting?" }], page: "#/brew/stash", focus: { kind: "bag", id: old.id } });
  const prompt = requests[0].body.messages[0].content;
  assert.match(prompt, /opened the assistant on the Stash/); assert.match(prompt, /from this bag/); assert.match(prompt, /Archive Roasters/, "the bag's details come with it");
  // A page showing one item names it by id (the coffee page, a brew's page).
  for (const [page, re] of [["#/brew/stash/bag-12", /coffee's page \(bag id 12/], ["#/brew/log/brew-7", /brew's page \(brew id 7\)/], ["#/brew/stash/archive", /the Stash archive/]]) {
    requests = [];
    await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Hi" }], page });
    assert.match(requests[0].body.messages[0].content, re, page);
  }
  requests = [];
  await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Hi" }], focus: { kind: "bag", id: 999999 } });
  assert.doesNotMatch(requests[0].body.messages[0].content, /from this bag/, "a bag you can't see adds nothing");
  requests = [];
  const odd = await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Hi" }], focus: { kind: "bag", id: "not-a-number" } });
  assert.equal(odd.status, 200);
  assert.doesNotMatch(requests[0].body.messages[0].content, /from this bag/, "an id that doesn't parse adds nothing either");
  requests = [];
  await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Finer?" }], focus: { kind: "setup", setup: { recipeId: recipe.id, bagId: open.id, doseG: 30, waterG: 500 } } });
  assert.match(requests[0].body.messages[0].content, /Brew setup screen/); assert.match(requests[0].body.messages[0].content, /"recipeAsSetUp"/);
});

test("the reply can stream each lookup as it happens", async () => {
  use("openai-compatible"); requests = [];
  next = (_b, n) => (n === 1 ? { call: ["search_brews", {}] } : null);
  const r = await fetch(`${base}/api/assistant`, { method: "POST", headers: { "content-type": "application/json", accept: "application/x-ndjson", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ messages: [{ role: "user", text: "Hi" }] }) });
  assert.match(r.headers.get("content-type"), /ndjson/);
  const events = (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(events[0], { type: "lookup", label: "your brews" });
  assert.equal(events.at(-1).type, "done"); assert.equal(events.at(-1).answer, final.answer);
  next = () => ({ status: 500 });
  const failed = await fetch(`${base}/api/assistant`, { method: "POST", headers: { "content-type": "application/json", accept: "application/x-ndjson", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ messages: [{ role: "user", text: "Hi" }] }) });
  const last = JSON.parse((await failed.text()).trim().split("\n").at(-1));
  assert.equal(last.type, "error"); assert.equal(last.status, 502);
});

test("a cut-off reply says so, and an empty answer gets a line", async () => {
  use("anthropic");
  next = () => ({ stop: "max_tokens" });
  const cut = await ask();
  assert.equal(cut.status, 502); assert.match(cut.body.error, /too long and got cut off/);
  use("openai-compatible");
  next = () => ({ final: { ...final, answer: "  ", sources: [] } });
  const empty = await ask();
  assert.equal(empty.status, 200); assert.equal(empty.body.answer, "I don't have an answer for that.", "never an empty turn the next request would refuse");
  next = () => null;
});

test("Gemini's grounding links are sources, never a bag's link", async () => {
  use("gemini"); await call("PUT", "/api/settings", { assistantWebSearch: true });
  const bag = { editId: null, name: "Grounded lot", roaster: "Example Roasters", origin: null, processMethod: null, roastLevel: null, roastDate: null, purchaseDate: null, tastingNotes: [], amountG: null, price: null, url: null, notes: null };
  next = () => ({ final: { ...final, bags: [bag] }, grounding: ["roaster.example"] });
  const r = await ask();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sources.length, 1); assert.equal(r.body.bags[0].url, null);
  next = () => null; use("openai-compatible");
});

test("a reply that leaves out empty lists, and a long page hash, still work", async () => {
  use("openai-compatible");
  next = () => ({ final: { answer: "Fine." } });
  const r = await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Hi" }], page: `#/brew/${"x".repeat(500)}` });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.answer, "Fine."); assert.deepEqual(r.body.bags, []);
  next = () => null;
});

test("scales, freshness and dialing in reach the assistant; drafts carry only real scales", async () => {
  use("openai-compatible"); requests = [];
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const bag = (await call("POST", "/api/inventory", { name: "Dial lot", roaster: "Example Roasters", roastLevel: "Light", roastDate: day(45), openedDate: day(40), amountG: 250 })).body;
  const cups = [[14, 93, 3, { extraction: 1, strength: 3 }], [16, 93, 4.5, { extraction: 3, strength: 3, sweetness: 4 }], [16, 94, 4.5, { extraction: 3, strength: 4 }], [18, 94, 3, { extraction: 5, strength: 3 }]];
  for (const [i, [grind, tempC, rating, sliders]] of cups.entries())
    assert.equal((await call("POST", "/api/brews", { coffee: bag.name, inventoryId: bag.id, doseG: 15, waterG: 250, tempC, rating, sliders, grinderId: small.id, grinderName: small.name, grindSetting: grind, brewedAt: `${day(30 - i)}T08:00:00.000Z` })).status, 200);
  const ctx = assistantContext(db, 1, getSettings(db, 1)), runner = new ToolRunner(ctx.tools), run = (n, a) => JSON.parse(runner.run(n, a));

  // Scale answers in words, searchable.
  const brews = run("search_brews", { bagId: bag.id, sort: "oldest" }).items;
  assert.match(Object.values(brews[0].scales).join(" "), /sour/i, "extraction 1 reads as sour");
  assert.equal(run("search_brews", { query: "sour", bagId: bag.id }).total, 1);
  assert.ok(!("scales" in run("search_brews", { bagId: old.id }).items[0]), "a brew without answers has no scales field");

  // Freshness as the coffee page shows it, plus the open-bag rule and the settings behind it.
  const snap = ctx.snapshot(), mine = snap.stash.find((b) => b.name === "Dial lot");
  assert.equal(mine.restDays, 45); assert.ok(mine.window.peakUntilDay >= 45 || mine.window.widenedFromRatings, JSON.stringify(mine.window));
  assert.equal(mine.openDays, 40); assert.match(mine.openRule, /past the 30-day rule of thumb/);
  assert.deepEqual(snap.settings.freshness, { openBagDays: 30, ratedWellFrom: getSettings(db, 1).freshness.goodRating, widenWindowFromRatings: getSettings(db, 1).freshness.fromRatings });
  assert.equal(run("get_bag", { id: bag.id }).openDays, 40);

  // Dialing in: best cup, settings with the 2-cup rule, what changed, the recent scales.
  const dial = run("dial_in", { bagId: bag.id });
  assert.equal(dial.ratedCups, 4); assert.equal(dial.bestCup.rating, 4.5); assert.equal(dial.bestCup.sameSettingsCups, 1);
  const grind = dial.settings.find((s) => s.setting === "grind on Small grinder");
  assert.equal(grind.best, "16 clicks", "the only grind with 2+ cups"); assert.equal(grind.values.length, 3);
  assert.equal(dial.recentCups[0].changedBefore, "first cup"); assert.match(dial.recentCups[1].changedBefore.join(" "), /14.*16/);
  assert.match(Object.values(dial.scalesOfRecentCups[3].scales).join(" "), /bitter/i);
  // Next cup, as the card says it: the latest (3★ at 18) is below the best like it, so go back.
  assert.match(dial.nextCup.verdict, /go back/); assert.equal(dial.nextCup.cupsMadeThatWay, 1);
  assert.deepEqual(dial.nextCup.toGetBack, ["Grind 18 → 16 clicks"]); assert.ok(!dial.nextCup.warning, "one change: no warning");
  // Like the page: the cups weighed (4 cups, all one setup: Same setup), the latest and best ratings, Compare.
  assert.match(dial.cupsWeighed.which, /same setup/); assert.equal(dial.latestRating, 3); assert.equal(dial.bestRating, 4.5);
  assert.equal(dial.compare.previous.rating, 4.5); assert.deepEqual(dial.compare.previous.latestChanged, ["Grind 16 → 18 clicks"]);
  assert.equal(dial.compare.best.brewId, dial.compare.previous.brewId); assert.equal(dial.compare.previousIsAlsoBest, true);
  // Against a scale: unanswered cups left out and counted, never a neutral middle; no "best" for a scale.
  const sweet = run("dial_in", { bagId: bag.id, outcome: "sweetness" });
  assert.equal(sweet.cupsWeighed.withAnAnswer, 1); assert.equal(sweet.cupsWeighed.withoutAnAnswer, 3);
  const sour = run("dial_in", { bagId: bag.id, outcome: "extraction", cups: "all" });
  assert.equal(sour.outcome.id, "extraction"); assert.equal(sour.cupsWeighed.which, "all cups");
  const sg = sour.settings.find((s) => s.setting === "grind on Small grinder");
  assert.ok(!("best" in sg)); assert.deepEqual(sg.values.map((v) => v.avgScale), [1, 3, 5], "finer = sourer here");
  assert.match(run("dial_in", { bagId: bag.id, outcome: "nonsense" }).error, /Unknown outcome/);
  // get_bag: the coffee page's stat cards and coffee used without a brew.
  assert.equal((await call("POST", `/api/inventory/${bag.id}/use`, { grams: 12 })).status, 200);
  const full = assistantContext(db, 1, getSettings(db, 1));
  const gb = JSON.parse(new ToolRunner(full.tools).run("get_bag", { id: bag.id }));
  assert.equal(gb.stats.cups, 4); assert.equal(gb.stats.coffeeUsedG, 72); assert.equal(gb.stats.usualDoseG, 15); assert.equal(gb.stats.cupsLeft, Math.floor((250 - 72) / 15));
  assert.deepEqual(gb.usedWithoutBrew.map((u) => u.grams), [12]);
  assert.match(run("dial_in", { bagId: open.id }).note, /No rated cups/);
  assert.match(run("dial_in", { bagId: 999999 }).error, /No bag/);

  // brew_troubleshoot takes scale answers the person describes.
  assert.equal(run("brew_troubleshoot", { scales: [{ id: "extraction", stop: 1 }] }).rulesOfThumb.diagnosis, "under");

  // Drafts: unknown and retired scales are dropped with a warning; the prompt names the scales.
  const none = { editId: null, coffee: "Dial lot", inventoryId: bag.id, recipeId: null, brewedOn: null, brewerId: null, grinderId: null, doseG: 15, waterG: 250, tempC: null, grindSetting: null, rating: 4, tasteTags: [], processTags: [], notes: null, totalTimeSec: null };
  Object.assign(final, { brews: [{ ...none, scales: [{ id: "extraction", stop: 2 }, { id: "made-up", stop: 3 }, { id: "bitterness", stop: 2 }, { id: "extraction", stop: 4 }] }] });
  next = () => null;
  const r = (await ask()).body;
  assert.deepEqual(r.brews[0].scales, [{ id: "extraction", stop: 2 }]);
  assert.match(r.brews[0].warnings.join(" "), /scale Brewlab doesn't ask about/);
  assert.match(JSON.stringify(requests[0].body), /extraction = /, "the prompt lists the scales");
  Object.assign(final, { brews: [] });
});
