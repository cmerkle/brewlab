// Brew improvement suggestions ("For next time"): tags on brews, the rules of thumb (no AI), the
// setting (off by default; "only when something's off"), the AI path (checked and clamped, rules
// when it fails), Brew setup's pending suggestion and the follow-up after a brew that used it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-advice-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadBrewVocab } = await import("../dist/server/catalog.js");
const { adviseFromRules, leansOf, somethingOff } = await import("../dist/shared/suggest.js");
const spec = JSON.parse(fs.readFileSync(new URL("./fixtures/spec-grinders.json", import.meta.url), "utf8"));
const zp6 = { id: "zp6", ...spec.zp6 };

const { app } = createApp(openDb(path.join(tmp, "advice.db")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

// An AI provider stub (openai-compatible chat completions): replies with AI_REPLY, or fails.
let AI_REPLY = null;
let AI_FAIL = false;
const prompts = [];
let ai;
before(async () => {
  ai = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const json = JSON.parse(body || "{}");
      prompts.push(json.messages?.[0]?.content ?? "");
      if (AI_FAIL) { res.writeHead(500, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "boom" } })); }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "c1", object: "chat.completion", created: 0, model: json.model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(AI_REPLY) } }] }));
    });
  });
  await new Promise((r) => ai.listen(0, "127.0.0.1", r));
});
after(() => ai.close());

const { vocab, error } = loadBrewVocab(undefined, true);
const input = (o = {}) => ({ ratings: [], tasteTags: [], processTags: [], doseG: 18, waterG: 300, tempC: 94, grindSetting: 5, method: "pourover", grinder: zp6, ...o });

test("the brew words and rules of thumb load and are valid", () => {
  assert.equal(error, null);
  assert.ok(vocab.taste.some((w) => w.label === "bitter") && vocab.process.some((w) => w.label === "stalled"));
});

test("rules: bitter → coarser and cooler; sour + fast drawdown → finer and hotter", () => {
  const bitter = adviseFromRules(input({ ratings: [2.5], tasteTags: ["Bitter"] }), vocab);
  assert.equal(bitter.diagnosis, "over");
  assert.deepEqual(bitter.changes.map((c) => [c.kind, c.from, c.to]), [["grind", 5, 5.1], ["temp", 94, 92]]);
  const sour = adviseFromRules(input({ tasteTags: ["sour"], processTags: ["fast drawdown"] }), vocab);
  assert.equal(sour.diagnosis, "fast", "flow explains the taste, so it comes first");
  assert.deepEqual(sour.changes.map((c) => [c.kind, c.to]), [["grind", 4.9], ["temp", 96]]);
  assert.match(sour.changes[0].why, /Fast drawdown means the water ran through too fast/);
});

test("rules: sour and bitter together is uneven extraction; weak → more coffee; tips from words", () => {
  const both = adviseFromRules(input({ tasteTags: ["sour", "bitter"] }), vocab);
  assert.equal(both.diagnosis, "uneven");
  assert.equal(both.changes[0].kind, "technique");
  const weak = adviseFromRules(input({ tasteTags: ["watery"] }), vocab);
  assert.deepEqual(weak.changes.map((c) => [c.kind, c.from, c.to]), [["dose", 18, 19.1]]);
  const walls = adviseFromRules(input({ processTags: ["grounds high on the walls"] }), vocab);
  assert.ok(walls.changes.some((c) => /swirl/i.test(c.text)), JSON.stringify(walls));
  assert.ok(walls.changes.length <= vocab.limits.maxChanges + 1);
});

test("rules: nothing off → nothing to change; low rating without tags → unclear; no grinder → words only", () => {
  assert.equal(adviseFromRules(input({ ratings: [4.5], tasteTags: ["sweet"] }), vocab).diagnosis, "good");
  const unclear = adviseFromRules(input({ ratings: [2] }), vocab);
  assert.deepEqual([unclear.diagnosis, unclear.changes.length], ["unclear", 0]);
  const noGrinder = adviseFromRules(input({ grinder: null, grindSetting: null, tasteTags: ["bitter"] }), vocab);
  assert.deepEqual([noGrinder.changes[0].kind, noGrinder.changes[0].to, noGrinder.changes[0].text], ["grind", null, "Grind a little coarser"]);
  assert.equal(somethingOff(input({ ratings: [4.5] }), vocab, { belowRating: 4 }), false);
  assert.equal(somethingOff(input({ ratings: [3.5] }), vocab, { belowRating: 4 }), true);
  assert.equal(somethingOff(input({ ratings: [5], processTags: ["stalled"] }), vocab, { belowRating: 4 }), true);
  assert.deepEqual(leansOf({ tasteTags: ["Too Acidic"], processTags: [] }, vocab).map((l) => l.lean), ["under"], "aliases count");
});

let grinder, recipe, first;
test("brews keep how they tasted and went, and the timer's timeline", async () => {
  grinder = (await call("POST", "/api/gear", { name: "Test ZP6", type: "grinder", units: "rotations", grindRanges: spec.zp6.grindRanges })).body;
  recipe = (await call("POST", "/api/recipes", { name: "Test V60", doseG: 18, waterG: 300, tempC: 94, method: "pourover", grinderId: grinder.id, grindSetting: 5, steps: [{ label: "Bloom", atSec: 0, targetWaterG: 50 }, { label: "Pour", atSec: 45, targetWaterG: 300 }] })).body;
  const r = await call("POST", "/api/brews", {
    recipeId: recipe.id, method: "pourover", doseG: 18, waterG: 300, tempC: 94, grinderId: grinder.id, grindSetting: 5, rating: 3,
    tasteTags: ["Sour", "sour", "blueberry"], processTags: ["fast drawdown"], timeline: { steps: [{ plannedSec: 0, startSec: 0 }, { plannedSec: 45, startSec: 38 }], finishSec: 150 },
    steps: recipe.steps, brewedAt: "2026-11-20T08:00:00.000Z",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  first = r.body;
  assert.deepEqual([first.tasteTags, first.processTags, first.timeline.finishSec], [["sour", "blueberry"], ["fast drawdown"], 150]);
  assert.equal(first.followUp, null);
  assert.equal((await call("POST", "/api/brews", { doseG: 18, waterG: 300, tasteTags: Array(31).fill("x").map((x, i) => x + i) })).status, 400, "at most 30 tags");
});

test("suggestions are off by default; on, 'only when something's off' uses the rules", async () => {
  assert.deepEqual((await call("GET", "/api/setup")).body.settings.brewAdvice, { enabled: false, when: "off", belowRating: 4, useAi: true });
  assert.equal((await call("POST", `/api/brews/${first.id}/suggestion`, { auto: true })).body, null, "off: nothing after a brew");
  await call("PUT", "/api/settings", { brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: true } });
  const s = (await call("POST", `/api/brews/${first.id}/suggestion`, { auto: true })).body;
  assert.equal(s.basis, "rules", "no AI provider: rules of thumb");
  assert.deepEqual(s.advice.changes.map((c) => [c.kind, c.from, c.to, c.grinderId ?? null]), [["grind", 5, 4.9, grinder.id], ["temp", 94, 96, null]]);
  assert.equal(s.status, "new");
  // A good brew under "only when something's off": nothing; asked for anyway: nothing to change.
  const good = (await call("POST", "/api/brews", { recipeId: recipe.id, doseG: 18, waterG: 300, rating: 5, tasteTags: ["sweet"], brewedAt: "2026-11-01T08:00:00.000Z" })).body;
  assert.equal((await call("POST", `/api/brews/${good.id}/suggestion`, { auto: true })).body, null);
  assert.equal((await call("POST", `/api/brews/${good.id}/suggestion`, {})).body.advice.diagnosis, "good");
  await call("DELETE", `/api/brews/${good.id}`);
});

test("Brew setup's pending suggestion, Use next time, and the follow-up when it worked", async () => {
  const p = (await call("GET", `/api/recipes/${recipe.id}/suggestion`)).body;
  assert.equal(p.brewId, first.id);
  assert.equal((await call("PUT", `/api/brews/${first.id}/suggestion`, { status: "next" })).body.status, "next");
  assert.equal((await call("PUT", `/api/brews/${first.id}/suggestion`, { status: "nope" })).status, 400);
  const second = (await call("POST", "/api/brews", { recipeId: recipe.id, doseG: 18, waterG: 300, tempC: 96, grinderId: grinder.id, grindSetting: 4.9, rating: 4.5, suggestionFrom: first.id, brewedAt: "2026-11-21T08:00:00.000Z" })).body;
  assert.deepEqual([second.followUp.better, second.followUp.before, second.followUp.after, second.followUp.recipeId], [true, 3, 4.5, recipe.id]);
  assert.equal(second.followUp.changes.length, 2);
  assert.deepEqual([(await call("GET", `/api/brews/${first.id}/suggestion`)).body.status, (await call("GET", `/api/brews/${first.id}/suggestion`)).body.appliedBrewId], ["applied", second.id]);
  assert.equal((await call("GET", `/api/recipes/${recipe.id}/suggestion`)).body, null, "the latest brew of the recipe has no suggestion waiting");
});

test("the follow-up counts only what the brew actually used", async () => {
  // A fresh suggestion for the first brew: grind 5 → 4.9 (this grinder), temp 94 → 96.
  await call("PUT", "/api/settings", { brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: false } });
  const s = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body;
  assert.deepEqual(s.advice.changes.map((c) => [c.kind, c.to]), [["grind", 4.9], ["temp", 96]]);
  const other = (await call("POST", "/api/gear", { name: "Other grinder", type: "grinder", units: "rotations", grindRanges: spec.zp6.grindRanges })).body;
  const brew = (o) => call("POST", "/api/brews", { recipeId: recipe.id, doseG: 18, waterG: 300, rating: 4.5, suggestionFrom: first.id, brewedAt: "2026-11-25T08:00:00.000Z", ...o });
  const status = async () => (await call("GET", `/api/brews/${first.id}/suggestion`)).body.status;
  // Applied, then both changed back before logging: not followed, not marked.
  let b = (await brew({ tempC: 94, grinderId: grinder.id, grindSetting: 5 })).body;
  assert.equal(b.followUp, null);
  assert.equal(await status(), "new");
  await call("DELETE", `/api/brews/${b.id}`);
  // Partial: the temperature kept, the grind edited to something else.
  b = (await brew({ tempC: 96, grinderId: grinder.id, grindSetting: 4.7 })).body;
  assert.deepEqual(b.followUp.changes.map((c) => [c.kind, c.to]), [["temp", 96]]);
  assert.equal(await status(), "applied");
  await call("DELETE", `/api/brews/${b.id}`);
  await call("POST", `/api/brews/${first.id}/suggestion`, {}); // fresh again
  // The grind value on a different grinder doesn't count.
  b = (await brew({ tempC: 94, grinderId: other.id, grindSetting: 4.9 })).body;
  assert.equal(b.followUp, null);
  await call("DELETE", `/api/brews/${b.id}`);
  // Both as suggested, on the same grinder: both.
  b = (await brew({ tempC: 96, grinderId: grinder.id, grindSetting: 4.9 })).body;
  assert.deepEqual(b.followUp.changes.map((c) => c.kind), ["grind", "temp"]);
  await call("DELETE", `/api/brews/${b.id}`);
  await call("PUT", "/api/settings", { brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: true } });
});

test("the follow-up keeps the brewed value, at the edges of the tolerance", async () => {
  await call("PUT", "/api/settings", { brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: false } });
  const w = (await call("POST", "/api/brews", { recipeId: recipe.id, doseG: 18, waterG: 300, tempC: 94, rating: 3, tasteTags: ["watery"], brewedAt: "2026-11-26T08:00:00.000Z" })).body;
  const fresh = async () => (await call("POST", `/api/brews/${w.id}/suggestion`, {})).body;
  const follow = async (o) => {
    const b = (await call("POST", "/api/brews", { recipeId: recipe.id, doseG: 18, waterG: 300, tempC: 94, rating: 4.5, suggestionFrom: w.id, brewedAt: "2026-11-27T08:00:00.000Z", ...o })).body;
    await call("DELETE", `/api/brews/${b.id}`);
    return b.followUp;
  };
  assert.deepEqual((await fresh()).advice.changes.map((c) => [c.kind, c.to]), [["dose", 19.1]]);
  let f = await follow({ doseG: 19.14 });
  assert.deepEqual(f.changes.map((c) => [c.kind, c.from, c.to]), [["dose", 18, 19.14]], "within 0.05 g: counted, as brewed");
  await fresh();
  assert.equal(await follow({ doseG: 19.16 }), null, "0.06 g off: not the suggested dose");
  // Water and temperature (an AI answer can suggest them).
  Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "coach-test", LLM_BASE_URL: `http://127.0.0.1:${ai.address().port}/v1` });
  await call("PUT", "/api/settings", { brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: true } });
  AI_FAIL = false;
  AI_REPLY = { diagnosis: "weak", headline: "Too weak", note: null, changes: [
    { kind: "water", to: 320, text: "More water", why: "x" }, { kind: "temp", to: 96, text: "Hotter", why: "y" },
  ] };
  assert.deepEqual((await fresh()).advice.changes.map((c) => [c.kind, c.to]), [["water", 320], ["temp", 96]]);
  f = await follow({ waterG: 320.5, tempC: 96.04 });
  assert.deepEqual(f.changes.map((c) => [c.kind, c.to]), [["water", 320.5], ["temp", 96.04]], "within 0.5 g and 0.05 °C: the brewed values");
  await fresh();
  f = await follow({ waterG: 320.6, tempC: 96.06 });
  assert.equal(f, null, "just outside both: nothing counted");
  for (const k of ["LLM_PROVIDER", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];
  await call("DELETE", `/api/brews/${w.id}`);
});

test("AI suggestions: the prompt has the brew in full; numbers are kept in range; rules when it fails", async () => {
  Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "coach-test", LLM_BASE_URL: `http://127.0.0.1:${ai.address().port}/v1` });
  AI_REPLY = { diagnosis: "under", headline: "Under-extracted", note: null, changes: [
    { kind: "grind", to: 99, text: "Grind finer", why: "It tasted sour" },
    { kind: "temp", to: 150, text: "Hotter water", why: "More extraction" },
    { kind: "technique", to: 3, text: "Swirl after the bloom", why: "Even bed" },
  ] };
  await call("POST", "/api/brews", { recipeId: recipe.id, doseG: 18, waterG: 300, rating: 2.5, tasteTags: ["thin"], brewedAt: "2026-11-10T08:00:00.000Z" });
  const s = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body;
  assert.deepEqual([s.basis, s.model, s.advice.diagnosis], ["ai", "coach-test", "under"]);
  assert.deepEqual(s.advice.changes.map((c) => [c.kind, c.from, c.to]), [["grind", 5, 8], ["temp", 94, 100], ["technique", null, null]], "grind inside the dial, temperature ≤ 100");
  const prompt = prompts.at(-1);
  for (const part of ["## The brew", "Test ZP6", "pourover", "Pour: started 0:38 (planned 0:45, 7 s early); poured to 300 g", "Finished at 2:30", "tasted: sour, blueberry", "process: fast drawdown", "## Earlier brews of the same recipe", "tasted thin"])
    assert.ok(prompt.includes(part), `prompt has "${part}"`);
  // A reply that isn't the expected shape: rules of thumb, said so.
  AI_REPLY = { verdict: "make it better", changes: "lots" };
  const odd = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body;
  assert.equal(odd.basis, "rules");
  assert.match(odd.advice.note, /AI couldn't answer/);
  AI_FAIL = true;
  const fallback = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body;
  assert.equal(fallback.basis, "rules");
  assert.match(fallback.advice.note, /AI couldn't answer.*rules of thumb/);
  AI_FAIL = false;
  await call("PUT", "/api/settings", { brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: false } });
  assert.equal((await call("POST", `/api/brews/${first.id}/suggestion`, {})).body.basis, "rules", "rules only when asked");
  for (const k of ["LLM_PROVIDER", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];
});

test("suggestions are in the export and go with their brew", async () => {
  const ex = (await call("GET", "/api/export")).body;
  assert.ok(ex.brew_suggestions.some((s) => s.brewId === first.id));
  await call("DELETE", `/api/brews/${first.id}`);
  assert.equal((await call("GET", `/api/brews/${first.id}/suggestion`)).body, null);
  assert.equal((await call("POST", `/api/brews/${first.id}/suggestion`, {})).status, 404);
});

test("stash recommendations use selected gear and brew history, and reject unsafe AI results", async () => {
  const brewer = (await call("POST", "/api/gear", { name: "Test Brewer", type: "brewer", defaultMethod: "pourover" })).body;
  const bag = (await call("POST", "/api/inventory", { name: "Morning Lot", roaster: "Example Roasters", roastLevel: "Light", tastingNotes: ["peach"] })).body;
  await call("POST", "/api/brews", { inventoryId: bag.id, doseG: 18, waterG: 300, rating: 3, tasteTags: ["sour"], processTags: ["fast drawdown"] });
  const request = { brewers: [brewer.id], grinders: [grinder.id], notes: "Try a sweeter cup" };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).status, 503);
  Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "recipe-test", LLM_BASE_URL: `http://127.0.0.1:${ai.address().port}/v1` });
  AI_REPLY = { name: "Morning pour-over", brewerId: brewer.id, grinderId: grinder.id, method: "pourover", doseG: 18, waterG: 300, tempC: 94, grindSetting: 5, grindSecondary: null, notes: "Adjust to taste", preparation: "Rinse the filter", steps: [{ label: "Bloom", detail: "Pour gently", atSec: 0, targetWaterG: 50 }, { label: "Pour", detail: "Finish pouring", atSec: 45, targetWaterG: 300 }] };
  const result = await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.inventoryId, bag.id);
  assert.equal(result.body.grinderName, "Test ZP6");
  assert.equal(result.body.targetSec, null, "a reply without a target time has none");
  AI_REPLY = { ...AI_REPLY, targetSec: 194.6 };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).body.targetSec, 195, "a suggested target time is kept, in whole seconds");
  AI_REPLY = { ...AI_REPLY, targetSec: -5 };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).body.targetSec, null, "an impossible target is dropped, the plan kept");
  AI_REPLY = { ...AI_REPLY, targetSec: null };
  AI_REPLY = { ...AI_REPLY, grindSecondary: "invented secondary dial" };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).body.grindSecondary, null, "a grinder without a separate adjustment cannot receive a secondary setting");
  const dual = (await call("POST", "/api/gear", { name: "Dual dial test grinder", type: "grinder", units: "rotations", grindRanges: { ...spec.zp6.grindRanges, secondaryLabel: "Fine dial" } })).body;
  AI_REPLY = { ...AI_REPLY, grinderId: dual.id, grindSecondary: "B" };
  const dualResult = await call("POST", `/api/inventory/${bag.id}/recommend-brew`, { ...request, grinders: [dual.id] });
  assert.equal(dualResult.status, 200);
  assert.equal(dualResult.body.grindSecondary, "B", "a real secondary dial is preserved");
  AI_REPLY = { ...AI_REPLY, grinderId: grinder.id, grindSecondary: null };
  assert.match(prompts.at(-1), /Start with the coffee/);
  assert.match(prompts.at(-1), /Do not simply reproduce or anchor on an earlier recipe/);
  assert.match(prompts.at(-1), /Follow the drinker.s notes/);
  assert.match(prompts.at(-1), /Try a sweeter cup/);
  assert.match(prompts.at(-1), /fast drawdown/);
  assert.match(prompts.at(-1), /sour/);
  assert.match(prompts.at(-1), /"effectiveDays":null/);
  assert.match(prompts.at(-1), /"asOf":/);
  assert.deepEqual(result.body.steps[0], { label: "Before starting", detail: "Rinse the filter", atSec: 0, targetWaterG: null }, "preparation comes before the timed steps");
  assert.doesNotMatch(prompts.at(-1), /"ownerId"|"createdAt"|"catalogVersion"/, "the prompt carries no owners, timestamps or library bookkeeping");
  const frozen = (await call("POST", "/api/inventory", { name: "Frozen Lot", roastLevel: "Light", roastDate: "2020-01-01", frozenPeriods: [{ from: "2020-01-11T00:00:00Z", to: "2020-03-11T00:00:00Z" }], restWindow: { rest: 14, peakEnd: 45 } })).body;
  assert.equal((await call("POST", `/api/inventory/${frozen.id}/recommend-brew`, request)).status, 200);
  const context = JSON.parse(prompts.at(-1).split("\n\n").find((part) => part.startsWith('{"coffee":')));
  assert.equal(context.freshness.totalFrozenDays, 60);
  assert.equal(context.freshness.frozen, false);
  assert.ok(Math.abs(context.freshness.chronologicalDays - context.freshness.effectiveDays - 60) < 0.001);
  assert.deepEqual(context.freshness.estimatedWindow, { rest: 14, peakEnd: 45 });
  AI_REPLY = { ...AI_REPLY, method: "percolator" };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).status, 502, "an unknown grind category is refused");
  AI_REPLY = { ...AI_REPLY, method: "pourover", brewerId: "someone-elses" };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).status, 502, "gear that wasn't selected is refused");
  AI_REPLY = { ...AI_REPLY, brewerId: brewer.id };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, { ...request, grinders: ["not-visible"] })).status, 400);
  AI_REPLY = { ...AI_REPLY, grindSetting: 99 };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).status, 502);
  AI_REPLY = { ...AI_REPLY, grindSetting: 5, method: "espresso" };
  assert.equal((await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).status, 502);
  for (const k of ["LLM_PROVIDER", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];
});
