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
const { DEFAULT_AIDEN_WATER } = await import("../dist/shared/aidenwater.js");
const { adviceTrialScale, adviseFromRules, fitBracketToAiden, leansOf, somethingOff } = await import("../dist/shared/suggest.js");
const spec = JSON.parse(fs.readFileSync(new URL("./fixtures/spec-grinders.json", import.meta.url), "utf8"));
const zp6 = { id: "zp6", ...spec.zp6 };

const { app, db } = createApp(openDb(path.join(tmp, "advice.db")));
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

test("a poor filter brew needs a measurable AI grind trial", async () => {
  const { checkAiAdvice } = await import("../dist/server/advice.js");
  const grinder = { id: "clicks", name: "Example click grinder", grindRanges: {
    min: 0, max: 150, step: 1, methods: { pourover: { low: 80, high: 90 }, espresso: { low: 30, high: 45 } },
  } };
  const brew = input({ grinder, grindSetting: 88, ratings: [2.5], sliders: [{ extraction: 4, strength: 2 }] });
  const advice = (to, brewInput = brew, scale = 2) => checkAiAdvice({
    diagnosis: "over", headline: "Try coarser", note: null, changes: [{ kind: "grind", to, text: "Grind coarser", why: "A bit bitter" }],
  }, brewInput, vocab, scale).changes.map((c) => c.to);
  assert.deepEqual(advice(89), []);
  assert.deepEqual(advice(null), [], "text-only grind cannot bypass the dial guard when the starting setting is known");
  assert.deepEqual(advice(92), [92], "a clear move can leave the method's starting range");
  const worthwhile = { ...brew, ratings: [4.5] };
  assert.equal(adviceTrialScale(brew), 2);
  assert.equal(adviceTrialScale(worthwhile), 1);
  assert.deepEqual(advice(89, worthwhile, adviceTrialScale(worthwhile)), [89]);
  assert.deepEqual(advice(39, { ...brew, method: "espresso", grindSetting: 38 }), [39]);
});

test("rules: one noticeable grind trial, or temperature when the grind cannot move", () => {
  const bitter = adviseFromRules(input({ ratings: [2.5], tasteTags: ["Bitter"] }), vocab);
  assert.equal(bitter.diagnosis, "over");
  assert.deepEqual(bitter.changes.map((c) => [c.kind, c.from, c.to]), [["grind", 5, 5.3]]);
  const sour = adviseFromRules(input({ tasteTags: ["sour"], processTags: ["fast drawdown"] }), vocab);
  assert.equal(sour.diagnosis, "fast", "flow explains the taste, so it comes first");
  assert.deepEqual(sour.changes.map((c) => [c.kind, c.to]), [["grind", 4.7]]);
  assert.match(sour.changes[0].why, /Fast drawdown means the water ran through too fast/);
  assert.equal(adviseFromRules(input({ tasteTags: ["sour"] }), vocab, 4, 1).changes[0].to, 4.8);
  assert.deepEqual(adviseFromRules(input({ grindSetting: 8, tasteTags: ["bitter"] }), vocab).changes.map(c => [c.kind, c.to]), [["temp", 90]]);
  assert.deepEqual(adviseFromRules(input({ grindSetting: 8, tempC: 74, tasteTags: ["bitter"] }), vocab).changes, [], "a lower bound cannot turn cooling into heating");
});

test("rules: sour and bitter together is uneven extraction; weak → more coffee; tips from words", () => {
  const both = adviseFromRules(input({ tasteTags: ["sour", "bitter"] }), vocab);
  assert.equal(both.diagnosis, "uneven");
  assert.equal(both.changes[0].kind, "technique");
  const weak = adviseFromRules(input({ tasteTags: ["watery"] }), vocab);
  assert.deepEqual(weak.changes.map((c) => [c.kind, c.from, c.to]), [["dose", 18, 20.2]]);
  const walls = adviseFromRules(input({ processTags: ["grounds high on the walls"] }), vocab);
  assert.ok(walls.changes.some((c) => /swirl/i.test(c.text)), JSON.stringify(walls));
  assert.equal(walls.changes.length, 1);
  const espresso = adviseFromRules(input({ method: "espresso", waterG: 36, processTags: ["dry spots"] }), vocab);
  assert.match(espresso.changes[0].text, /basket before tamping/);
  const weakShot = adviseFromRules(input({ method: "espresso", waterG: 36, tasteTags: ["watery"] }), vocab);
  assert.deepEqual(weakShot.changes.map((c) => [c.kind, c.from, c.to]), [["water", 36, 31.7]]);
  assert.match(weakShot.changes[0].text, /1:1.8.*same dose/);
  const sourStrong = adviseFromRules(input({ method: "espresso", waterG: 36, tasteTags: ["sour", "too strong"] }), vocab);
  assert.deepEqual(sourStrong.changes.map((c) => [c.kind, c.to]), [["water", 40.3]], "a longer yield helps both symptoms");
  const bitterWeak = adviseFromRules(input({ method: "espresso", waterG: 36, tasteTags: ["bitter", "watery"] }), vocab);
  assert.deepEqual(bitterWeak.changes.map((c) => [c.kind, c.to]), [["water", 31.7]], "a shorter yield helps both symptoms");
  const bitterFast = adviseFromRules(input({ tasteTags: ["bitter"], processTags: ["fast drawdown"] }), vocab);
  assert.equal(bitterFast.diagnosis, "uneven");
  assert.equal(bitterFast.changes[0].kind, "technique");
  const slowSour = adviseFromRules(input({ tasteTags: ["sour"], targetSec: 180, totalTimeSec: 225 }), vocab);
  assert.equal(slowSour.diagnosis, "under", "time alone can't overrule the recorded taste");
});

test("filter advice can improve weak and bitter together and distinguish pour count from agitation", () => {
  const filter = input({ ratings: [2.5], doseG: 20, waterG: 323, tempC: 91,
    sliders: [{ extraction: 4, strength: 2, clarity: 2 }], targetSec: 180, totalTimeSec: 178 });
  const changes = (extra = {}) => adviseFromRules({ ...filter, ...extra }, vocab).changes;
  assert.deepEqual(changes().map(({ kind, to }) => [kind, to]), [["water", 303.6]]);
  assert.match(changes()[0].text, /same dose/);
  assert.equal(changes({ processTags: ["channeling"] })[0].kind, "technique");
  const steps = [{ label: "Bloom", targetWaterG: 55 }, { label: "First pour", targetWaterG: 150 },
    { label: "Second pour", targetWaterG: 230 }, { label: "Last pour", targetWaterG: 323 },
    { label: "Drawdown", targetWaterG: 323 }];
  assert.match(changes({ steps, processTags: ["too many pours"] })[0].text, /3 pours total/);
  assert.match(changes({ steps, processTags: ["over-agitated"] })[0].text, /Skip one swirl or stir/);
  assert.doesNotMatch(changes({ steps: steps.slice(0, 2), processTags: ["too many pours"] })[0]?.text ?? "", /Combine/);
});

test("rules: nothing off → nothing to change; low rating without tags → unclear; no grinder → words only", () => {
  assert.equal(adviseFromRules(input({ ratings: [4.5], tasteTags: ["sweet"] }), vocab).diagnosis, "good");
  const unclear = adviseFromRules(input({ ratings: [2] }), vocab);
  assert.deepEqual([unclear.diagnosis, unclear.changes.length], ["unclear", 0]);
  const noGrinder = adviseFromRules(input({ grinder: null, grindSetting: null, tasteTags: ["bitter"] }), vocab);
  assert.deepEqual([noGrinder.changes[0].kind, noGrinder.changes[0].to, noGrinder.changes[0].text], ["grind", null, "Grind a little coarser"]);
  assert.equal(somethingOff(input({ ratings: [4.5] }), vocab, { belowRating: 4 }), false);
  assert.equal(somethingOff(input({ ratings: [3.5] }), vocab, { belowRating: 4 }), true);
  const balanced = input({ ratings: [5], sliders: [{ extraction: 3, strength: 3 }], targetSec: 180, totalTimeSec: 145 });
  assert.equal(adviseFromRules(balanced, vocab).diagnosis, "good", "time alone does not outweigh a balanced cup");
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
  assert.deepEqual(s.advice.changes.map((c) => [c.kind, c.from, c.to, c.grinderId ?? null]), [["grind", 5, 4.7, grinder.id]]);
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
  const calibrated = await call("PUT", `/api/gear/${grinder.id}`, { ...grinder, grindRanges: { ...grinder.grindRanges, safeMin: 5 } });
  assert.equal(calibrated.status, 200);
  assert.equal((await call("GET", `/api/recipes/${recipe.id}/suggestion`)).body, null, "a pending rule cannot suggest a setting below the new minimum");
  assert.deepEqual((await call("GET", `/api/brews/${first.id}/suggestion`)).body.advice.changes, []);
  assert.equal((await call("PUT", `/api/gear/${grinder.id}`, grinder)).status, 200);
  assert.equal((await call("PUT", `/api/brews/${first.id}/suggestion`, { status: "next" })).body.status, "next");
  assert.equal((await call("PUT", `/api/brews/${first.id}/suggestion`, { status: "nope" })).status, 400);
  const second = (await call("POST", "/api/brews", { recipeId: recipe.id, doseG: 18, waterG: 300, tempC: 94, grinderId: grinder.id, grindSetting: 4.7, rating: 4.5, steps: recipe.steps, timeline: first.timeline, suggestionFrom: first.id, brewedAt: "2026-11-21T08:00:00.000Z" })).body;
  assert.deepEqual([second.followUp.better, second.followUp.before, second.followUp.after, second.followUp.recipeId], [true, 3, 4.5, recipe.id]);
  assert.equal(second.followUp.changes.length, 1);
  assert.equal(second.trialFrom, first.id);
  assert.deepEqual([(await call("GET", `/api/brews/${first.id}/suggestion`)).body.status, (await call("GET", `/api/brews/${first.id}/suggestion`)).body.appliedBrewId], ["applied", second.id]);
  await call("PUT", `/api/brews/${first.id}/suggestion`, { status: "kept" });
  assert.equal((await call("GET", "/api/brews")).body.find((b) => b.id === second.id).trialFrom, first.id, "the comparison link survives resolving the follow-up");
  assert.equal((await call("GET", `/api/recipes/${recipe.id}/suggestion`)).body, null, "the latest brew of the recipe has no suggestion waiting");
});

test("a trial that rated lower offers to go back to the earlier setup next time", async () => {
  const base = { method: "pourover", rating: 3, doseG: 20, waterG: 320, tempC: 91, sliders: { extraction: 4, strength: 2 },
    steps: [{ label: "Pour", atSec: 0, targetWaterG: 320 }], brewedAt: "2026-11-27T08:00:00.000Z" };
  const first = (await call("POST", "/api/brews", base)).body;
  const advice = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body.advice;
  const change = advice.changes[0];
  assert.ok(change && change.kind !== "technique", JSON.stringify(advice));
  const field = { grind: "grindSetting", temp: "tempC", dose: "doseG", water: "waterG" }[change.kind];
  const { scaleSteps } = await import("../dist/shared/brew.js");
  const trial = (await call("POST", "/api/brews", { ...base, [field]: change.to, rating: 2, suggestionFrom: first.id, brewedAt: "2026-11-28T08:00:00.000Z",
    ...(field === "waterG" ? { steps: scaleSteps(base.steps, 320, change.to) } : {}) })).body;
  assert.deepEqual([trial.followUp?.better, trial.followUp?.before, trial.followUp?.after], [false, 3, 2]);
  const back = await call("POST", `/api/brews/${trial.id}/follow-up/revert`, {});
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.deepEqual(back.body.advice.changes.map(({ kind, from, to }) => [kind, from, to]), [[change.kind, change.to, base[field]]]);
  assert.equal((await call("GET", `/api/brews/${first.id}/suggestion`)).body.status, "dismissed");
  assert.equal((await call("POST", `/api/brews/${trial.id}/follow-up/revert`, {})).status, 404, "only once");
  for (const b of [first, trial]) await call("DELETE", `/api/brews/${b.id}`);
});

test("comparable brews on opposite sides of the target lead to a smaller trial", async () => {
  const bag = (await call("POST", "/api/inventory", { name: "Bracket Test Lot", amountG: 250 })).body;
  const run = async (day, grindSetting, extraction, extra = {}) => {
    const result = await call("POST", "/api/brews", {
      inventoryId: bag.id, recipeId: recipe.id, method: "pourover", doseG: 18, waterG: 300,
      tempC: 94, grinderId: grinder.id, steps: recipe.steps, rating: 3, grindSetting,
      sliders: { extraction }, brewedAt: `2026-11-${day}T08:00:00.000Z`, ...extra,
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  const advice = async (brew) => (await call("POST", `/api/brews/${brew.id}/suggestion`, {})).body.advice;
  const sour = await run(23, 5.1, 2);
  const changedTwo = await run(24, 4.7, 4, { tempC: 95 });
  assert.doesNotMatch((await advice(changedTwo)).headline, /between those brews/);
  const delayed = await run(26, 4.7, 4, { timeline: { steps: [{ plannedSec: 0, startSec: 0 }, { plannedSec: 45, startSec: 90 }], finishSec: 210 } });
  assert.doesNotMatch((await advice(delayed)).headline, /between those brews/, "a different actual pour can't establish a bracket");
  const wider = await run(24, 5.4, 2);
  const bitter = await run(25, 4.7, 4);
  const bracket = await advice(bitter);
  assert.match(bracket.headline, /Try a grind between those brews/, JSON.stringify(bracket));
  assert.deepEqual(bracket.changes.map(({ kind, from, to }) => [kind, from, to]), [["grind", 4.7, 4.9]]);
  for (const b of [sour, changedTwo, delayed, wider, bitter]) await call("DELETE", `/api/brews/${b.id}`);
});

test("a water trial can scale pour targets and still be compared to the previous cup", async () => {
  const base = { method: "pourover", rating: 2.5, doseG: 20, waterG: 320, tempC: 91, sliders: { extraction: 4, strength: 2 },
    steps: [{ label: "Bloom to 60g", atSec: 0, targetWaterG: 60 }, { label: "Pour to 320g", atSec: 45, targetWaterG: 320 }] };
  const first = (await call("POST", "/api/brews", base)).body;
  const advice = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body.advice;
  assert.deepEqual(advice.changes.map(({ kind, to }) => [kind, to]), [["water", 300.8]]);
  const { scaleSteps } = await import("../dist/shared/brew.js");
  const result = (await call("POST", "/api/brews", { ...base, suggestionFrom: first.id, rating: 4, waterG: 300.8,
    steps: scaleSteps(base.steps, 320, 300.8) })).body;
  assert.equal(result.followUp?.better, true, "target grams in step labels can change with the recipe's water");
  assert.equal(result.followUp.changes[0].to, 300.8);
  await call("DELETE", `/api/brews/${result.id}`);
  await call("DELETE", `/api/brews/${first.id}`);
});

test("the follow-up still counts only the changes actually used from a saved multi-change suggestion", async () => {
  // Suggestions stored by older versions can carry more than one change.
  const old = {
    basis: "rules", diagnosis: "under", headline: "Under-extracted",
    changes: [
      { kind: "grind", from: 5, to: 4.9, grinderId: grinder.id, text: "Grind finer", why: "Sour" },
      { kind: "temp", from: 94, to: 96, text: "Hotter water", why: "Sour" },
    ],
  };
  const seed = () => db.prepare("UPDATE brew_suggestions SET advice=?, status='new', appliedBrewId=NULL WHERE brewId=?").run(JSON.stringify(old), first.id);
  seed();
  const other = (await call("POST", "/api/gear", { name: "Other grinder", type: "grinder", units: "rotations", grindRanges: spec.zp6.grindRanges })).body;
  const brew = (o) => call("POST", "/api/brews", { recipeId: recipe.id, doseG: 18, waterG: 300, rating: 4.5, steps: recipe.steps, timeline: first.timeline, suggestionFrom: first.id, brewedAt: "2026-11-25T08:00:00.000Z", ...o });
  const status = async () => (await call("GET", `/api/brews/${first.id}/suggestion`)).body.status;
  // Applied, then both changed back before logging: not followed, not marked.
  let b = (await brew({ tempC: 94, grinderId: grinder.id, grindSetting: 5 })).body;
  assert.equal(b.followUp, null);
  assert.equal(await status(), "new");
  await call("DELETE", `/api/brews/${b.id}`);
  // A different grind would confound the temperature trial. Reset to the source grind.
  b = (await brew({ tempC: 96, grinderId: grinder.id, grindSetting: 4.7 })).body;
  assert.equal(b.followUp, null);
  await call("DELETE", `/api/brews/${b.id}`);
  b = (await brew({ tempC: 96, grinderId: grinder.id, grindSetting: 5 })).body;
  assert.deepEqual(b.followUp.changes.map((c) => [c.kind, c.to]), [["temp", 96]]);
  assert.equal(await status(), "applied");
  await call("DELETE", `/api/brews/${b.id}`);
  seed(); // Same saved advice, fresh attempt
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

test("a comparable trial can receive a rating later and technique must be explicitly confirmed", async () => {
  const lot = (await call("POST", "/api/inventory", { name: "Later Rating Fixture", amountG: 250 })).body;
  const start = { inventoryId: lot.id, recipeId: recipe.id, method: "pourover", doseG: 18, waterG: 300,
    tempC: 94, grinderId: grinder.id, grindSetting: 5, steps: recipe.steps };
  const before = (await call("POST", "/api/brews", { ...start, rating: 3, processTags: ["channeling"] })).body;
  assert.equal((await call("POST", `/api/brews/${before.id}/suggestion`, {})).body.advice.changes[0].kind, "technique");
  const skipped = (await call("POST", "/api/brews", { ...start, suggestionFrom: before.id })).body;
  assert.equal(skipped.followUp, null);
  const changedDose = (await call("POST", "/api/brews", { ...start, doseG: 22, rating: 5, suggestionFrom: before.id, techniqueTried: true })).body;
  assert.equal(changedDose.followUp, null, "a changed dose confounds a technique trial");
  const trial = (await call("POST", "/api/brews", { ...start, suggestionFrom: before.id, techniqueTried: true })).body;
  assert.equal(trial.followUp.better, false);
  await call("PUT", `/api/brews/${trial.id}`, { rating: 4.5 });
  const result = (await call("GET", `/api/brews/${trial.id}/follow-up`)).body;
  assert.equal(result.better, true);
  assert.equal(result.changes[0].kind, "technique");
  for (const b of [before, skipped, changedDose, trial]) await call("DELETE", `/api/brews/${b.id}`);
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
  assert.deepEqual((await fresh()).advice.changes.map((c) => [c.kind, c.to]), [["dose", 20.2]]);
  let f = await follow({ doseG: 20.24 });
  assert.deepEqual(f.changes.map((c) => [c.kind, c.from, c.to]), [["dose", 18, 20.24]], "within 0.05 g: counted, as brewed");
  await fresh();
  assert.equal(await follow({ doseG: 20.26 }), null, "0.06 g off: not the suggested dose");
  // Water and temperature (an AI answer can suggest them).
  Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "coach-test", LLM_BASE_URL: `http://127.0.0.1:${ai.address().port}/v1` });
  await call("PUT", "/api/settings", { brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: true } });
  AI_FAIL = false;
  AI_REPLY = { diagnosis: "weak", headline: "Too weak", note: null, changes: [
    { kind: "water", to: 280, text: "Less water", why: "Use the same dose" },
  ] };
  assert.deepEqual((await fresh()).advice.changes.map((c) => [c.kind, c.to]), [["water", 280]]);
  f = await follow({ waterG: 280.5 });
  assert.deepEqual(f.changes.map((c) => [c.kind, c.to]), [["water", 280.5]]);
  await fresh();
  assert.equal(await follow({ waterG: 280.6 }), null);
  AI_REPLY = { diagnosis: "under", headline: "Sour", note: null, changes: [
    { kind: "temp", to: 96, text: "Hotter", why: "Try more extraction" },
  ] };
  assert.deepEqual((await fresh()).advice.changes.map((c) => [c.kind, c.to]), [["temp", 96]]);
  f = await follow({ tempC: 96.04 });
  assert.deepEqual(f.changes.map((c) => [c.kind, c.to]), [["temp", 96.04]]);
  await fresh();
  assert.equal(await follow({ tempC: 96.06 }), null);
  for (const k of ["LLM_PROVIDER", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];
  await call("DELETE", `/api/brews/${w.id}`);
});

test("AI suggestions: the prompt has the brew in full; the model picks the grind move; rules when it fails", async () => {
  Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "coach-test", LLM_BASE_URL: `http://127.0.0.1:${ai.address().port}/v1` });
  AI_REPLY = { diagnosis: "under", headline: "Under-extracted", note: null, changes: [
    { kind: "grind", to: 4.9, text: "Grind finer", why: "It tasted sour" },
  ] };
  await call("PUT", `/api/brews/${first.id}`, { sliders: { extraction: 2 } });
  await call("POST", "/api/brews", { recipeId: recipe.id, grinderId: grinder.id, doseG: 18, waterG: 300, rating: 2.5, tasteTags: ["thin"], brewedAt: "2026-11-10T08:00:00.000Z" });
  const s = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body;
  assert.equal(s.advice.diagnosis, "under");
  assert.equal(s.basis, "rules", "a single step isn't enough for this low-rated filter trial");
  assert.deepEqual(s.advice.changes.map((c) => [c.kind, c.from, c.to]), [["grind", 5, 4.7]]);
  assert.equal((await call("GET", "/api/setup")).body.settings.adjustmentSize, undefined);
  await call("PUT", `/api/brews/${first.id}`, { rating: 4.5 });
  const refined = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body;
  assert.deepEqual([refined.basis, refined.advice.changes[0].to], ["ai", 4.9], "a well-rated brew can use a small trial");
  await call("PUT", `/api/brews/${first.id}`, { rating: 3 });
  AI_REPLY.changes = [{ ...AI_REPLY.changes[0], to: 4.7 },
    { kind: "temp", to: 98, text: "Hotter water", why: "More extraction" }];
  const prompt = prompts.at(-1);
  for (const part of ["## The brew", "Test ZP6", "pourover", "Pour: started 0:38 (planned 0:45, 7 s early); poured to 300 g", "Finished at 2:30", "tasted: sour, blueberry", "process: fast drawdown", "Sour or bitter: a bit sour", "## Earlier brews of the same recipe", "tasted thin"])
    assert.ok(prompt.includes(part), `prompt has "${part}"`);
  AI_REPLY.changes[0].to = 4.4;
  const larger = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body;
  assert.deepEqual(larger.advice.changes.map((c) => c.to), [4.4], "the model can choose a larger move, with one trial at a time");
  AI_REPLY.changes = [{ ...AI_REPLY.changes[0], to: 5.4 }];
  const wrongDirection = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body;
  assert.equal(wrongDirection.basis, "rules", "a coarser move is rejected for this sour brew");
  AI_REPLY.changes = [{ kind: "grind", to: 0, text: "Grind finer", why: "Sour" }];
  assert.equal((await call("POST", `/api/brews/${first.id}/suggestion`, {})).body.basis, "rules", "an extreme grind target is rejected");
  db.prepare("UPDATE brew_suggestions SET basis='ai', advice=? WHERE brewId=?")
    .run(JSON.stringify({ ...s.advice, changes: [{ ...s.advice.changes[0], to: 0 }] }), first.id);
  assert.deepEqual((await call("GET", `/api/brews/${first.id}/suggestion`)).body.advice.changes, [], "a stored extreme target is also removed from pending advice");
  AI_REPLY.diagnosis = "over";
  AI_REPLY.changes = [{ kind: "temp", to: 90, text: "Cooler water", why: "Bitterness" }];
  assert.equal((await call("POST", `/api/brews/${first.id}/suggestion`, {})).body.basis, "rules", "changing the variable can't bypass the recorded sourness");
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
  const AI_REPLY0 = AI_REPLY;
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
  // A drink only for espresso or moka, in the list's spelling.
  AI_REPLY = { ...AI_REPLY, drink: "latte", milkG: 200, milkType: "oat milk" };
  let r = (await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).body;
  assert.deepEqual([r.drink, r.milkG, r.milkType], [null, null, null], "a pour-over recommendation has no drink");
  assert.match(prompts.at(-1), /Flat white \(about 110 g milk\)/, "the prompt lists the drinks");
  AI_REPLY = { ...AI_REPLY, method: "moka", doseG: 18, waterG: 36, steps: [{ label: "Pull", detail: "", atSec: 0, targetWaterG: 36 }], grindSetting: null };
  r = (await call("POST", `/api/inventory/${bag.id}/recommend-brew`, request)).body;
  assert.deepEqual([r.drink, r.milkG, r.milkType], ["Latte", 200, "Oat"], JSON.stringify(r));
  AI_REPLY = { ...AI_REPLY, method: "pourover", doseG: 18, waterG: 300, steps: AI_REPLY0.steps, grindSetting: 5, drink: null, milkG: null, milkType: null };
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

test("Save to recipe applies only the tested change to the recipe as it is", async () => {
  const { recipeEditsFromTrial } = await import("../dist/shared/brew-trial.js");
  const grinder = { id: "clicks", name: "Example click grinder", grindRanges: { min: 0, max: 150, step: 1, methods: { pourover: { low: 80, high: 90 } } } };
  const recipe = { grinderId: "clicks", grindSetting: 85, tempC: 93, doseG: 15, waterG: 250, steps: [], notes: "Bloom 30 s" };
  // The trial brew was at double dose: its 88 already held the dose adjustment. The recipe moves by the trial's step only.
  const grind = recipeEditsFromTrial(recipe, { doseG: 30, waterG: 500 }, [{ kind: "grind", from: 88, to: 86, grinderId: "clicks", text: "Grind finer", why: "" }], grinder);
  assert.deepEqual(grind.edits, [{ field: "grindSetting", from: 85, to: 83 }]);
  // A water trial keeps the recipe's dose and takes the tested ratio (1:16), not the brew's grams.
  const water = recipeEditsFromTrial(recipe, { doseG: 30, waterG: 480 }, [{ kind: "water", from: 500, to: 480, text: "Less water", why: "" }], grinder);
  assert.deepEqual(water.edits, [{ field: "waterG", from: 250, to: 240 }]);
  const dose = recipeEditsFromTrial(recipe, { doseG: 16, waterG: 250 }, [{ kind: "dose", from: 15, to: 16, text: "More coffee", why: "" }], grinder);
  assert.deepEqual(dose.edits, [{ field: "doseG", from: 15, to: 16 }]);
  const tech = recipeEditsFromTrial(recipe, { doseG: 15, waterG: 250 }, [{ kind: "technique", from: null, to: null, text: "Swirl the bloom once.", why: "" }], grinder);
  assert.deepEqual(tech.edits, [{ field: "notes", from: "Bloom 30 s", to: "Bloom 30 s\nSwirl the bloom once." }]);
  const other = recipeEditsFromTrial({ ...recipe, grinderId: "another" }, { doseG: 15, waterG: 250 }, [{ kind: "grind", from: 88, to: 86, grinderId: "clicks", text: "", why: "" }], grinder);
  assert.deepEqual(other, { edits: [], skipped: ["grind"] });
});

test("Save to recipe applies the trial once, on the server, and refuses a stale preview", async () => {
  const rec = (await call("POST", "/api/recipes", { name: "Keep once", method: "pourover", doseG: 20, waterG: 320, tempC: 91,
    steps: [{ label: "Pour", atSec: 0, targetWaterG: 320 }] })).body;
  const base = { recipeId: rec.id, method: "pourover", doseG: 20, waterG: 320, tempC: 91, steps: rec.steps, sliders: { extraction: 4, strength: 2 } };
  const first = (await call("POST", "/api/brews", { ...base, rating: 2.5, brewedAt: "2026-11-29T08:00:00.000Z" })).body;
  const change = (await call("POST", `/api/brews/${first.id}/suggestion`, {})).body.advice.changes[0];
  assert.equal(change.kind, "water");
  const { scaleSteps } = await import("../dist/shared/brew.js");
  const trial = (await call("POST", "/api/brews", { ...base, waterG: change.to, steps: scaleSteps(base.steps, 320, change.to), rating: 4, suggestionFrom: first.id, brewedAt: "2026-11-30T08:00:00.000Z" })).body;
  const edits = [{ field: "waterG", from: 320, to: change.to }];
  assert.equal((await call("POST", `/api/brews/${trial.id}/follow-up/keep`, { edits: [{ field: "waterG", from: 300, to: change.to }] })).status, 409, "a preview that no longer matches saves nothing");
  const kept = await call("POST", `/api/brews/${trial.id}/follow-up/keep`, { edits });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  const saved = (await call("GET", "/api/recipes")).body.find((r) => r.id === rec.id);
  assert.deepEqual([saved.waterG, saved.steps[0].targetWaterG, saved.doseG, saved.tempC], [change.to, change.to, 20, 91]);
  assert.equal((await call("POST", `/api/brews/${trial.id}/follow-up/keep`, { edits })).status, 409, "a retry doesn't apply it twice");
  assert.equal((await call("GET", "/api/recipes")).body.find((r) => r.id === rec.id).waterG, change.to);
});

test("a change between two brews becomes a half-step ratio on an Aiden, and stays as it is elsewhere", () => {
  const between = { basis: "rules", diagnosis: "weak", headline: "x", note: null, changes: [{ kind: "dose", from: 20, to: 20.7, text: "Split", why: "w" }] };
  const base = { ratings: [], tasteTags: [], processTags: [], doseG: 20, waterG: 320, tempC: 94, grindSetting: null, method: "pourover", grinder: null };
  assert.equal(fitBracketToAiden(between, base), between);
  assert.equal(fitBracketToAiden(null, base), null);
  const on = fitBracketToAiden(between, { ...base, programmed: true, aidenWater: DEFAULT_AIDEN_WATER });
  assert.equal(on.changes[0].kind, "dose"); assert.equal(Math.round(320 / on.changes[0].to * 2) / 2, 15.5);
});
