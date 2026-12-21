// A recipe's target time (when the brew should finish, in seconds): saved with recipes, kept by the brews made from them, scaled with the
// dose timing, said against the time a brew took, and pointing For next time at the grind when a brew ran short or long.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-target-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadBrewVocab, catalogRecipe, renderTemplate } = await import("../dist/server/catalog.js");
const { againstTarget, fmtTarget, scaleTarget, targetWords, DEFAULT_TARGET_MARGIN_PCT, marginSec } = await import("../dist/shared/target.js");
const { adviseFromRules, leansOf, somethingOff } = await import("../dist/shared/suggest.js");
const { FIELDS } = await import("../dist/shared/items.js");

const { app } = createApp(openDb(path.join(tmp, "target.db")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test("target words: short, on target (within the margin, a % of the target), over; formatting and scaling", () => {
  assert.equal(DEFAULT_TARGET_MARGIN_PCT, 10);
  assert.equal(marginSec(30), 3, "10% of a 0:30 shot");
  assert.equal(marginSec(195), 20, "10% of a 3:15 pour-over, to the whole second: ±20 s, as Settings says");
  assert.deepEqual(againstTarget(215, 195), { state: "in", diff: 20 }, "3:35 against 3:15 is on target");
  assert.deepEqual(againstTarget(22, 30), { state: "short", diff: -8 });
  assert.deepEqual(againstTarget(27, 30), { state: "in", diff: -3 });
  assert.deepEqual(againstTarget(33.4, 30), { state: "in", diff: 3 });
  assert.deepEqual(againstTarget(34, 30), { state: "long", diff: 4 });
  assert.deepEqual(againstTarget(214, 195), { state: "in", diff: 19 }, "the same margin is wider on a longer brew");
  assert.deepEqual(againstTarget(32, 30, 0), { state: "long", diff: 2 }, "a margin of 0 means exactly");
  assert.equal(targetWords(22, 30), "8 s short of 0:30");
  assert.equal(targetWords(30, 30), "on target (0:30)");
  assert.equal(targetWords(32, 30), "on target (2 s over 0:30)");
  assert.equal(targetWords(270, 195), "1:15 over 3:15");
  assert.equal(fmtTarget(195), "3:15");
  assert.equal(scaleTarget(195, 1.2), 234);
  assert.equal(scaleTarget(30, 1), 30);
  assert.equal(scaleTarget(null, 1.2), null);
});

const recipe = { name: "Test shot", doseG: 18, waterG: 36, tempC: 93, method: "espresso", steps: [{ label: "Pull", detail: null, atSec: 0, targetWaterG: 36 }] };

test("recipes save a target time; an edit that leaves it out keeps it, a copy carries it", async () => {
  const ok = await call("POST", "/api/recipes", { ...recipe, targetSec: 30 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.targetSec, 30);
  const none = await call("POST", "/api/recipes", { ...recipe, name: "No target" });
  assert.equal(none.body.targetSec, null);
  assert.equal((await call("POST", "/api/recipes", { ...recipe, name: "Too long", targetSec: 99999 })).status, 400);
  const kept = await call("PUT", `/api/recipes/${ok.body.id}`, { ...recipe, tempC: 94 });
  assert.equal(kept.status, 200);
  assert.deepEqual([kept.body.tempC, kept.body.targetSec], [94, 30]);
  const copy = await call("POST", `/api/recipes/${ok.body.id}/copy`);
  assert.equal(copy.body.targetSec, 30, "a copy keeps the target");
  const cleared = await call("PUT", `/api/recipes/${ok.body.id}`, { ...recipe, targetSec: null });
  assert.equal(cleared.body.targetSec, null);
});

test("a brew keeps the target it was brewed to; an edit that leaves it out keeps it", async () => {
  const b = await call("POST", "/api/brews", { recipeName: "Test shot", doseG: 18, waterG: 36, totalTimeSec: 25, targetSec: 30 });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal(b.body.targetSec, 30);
  const edited = await call("PUT", `/api/brews/${b.body.id}`, { totalTimeSec: 31 });
  assert.deepEqual([edited.body.totalTimeSec, edited.body.targetSec], [31, 30]);
});

test("the margin is a per-person setting (default 10% of the target, at most 50%)", async () => {
  assert.equal((await call("GET", "/api/setup")).body.settings.targetMarginPct, 10);
  assert.equal((await call("PUT", "/api/settings", { targetMarginPct: 7.5 })).status, 200);
  assert.equal((await call("GET", "/api/setup")).body.settings.targetMarginPct, 7.5);
  assert.equal((await call("PUT", "/api/settings", { targetMarginPct: 60 })).status, 400);
  await call("PUT", "/api/settings", { targetMarginPct: 10 });
});

test("For next time: short of the target (past the margin) points to fast flow, over it to slow; within it adds nothing", () => {
  const { vocab } = loadBrewVocab(undefined, true);
  const base = { ratings: [], tasteTags: [], processTags: [], doseG: 18, waterG: 36, tempC: 93, grindSetting: null, method: "espresso", grinder: null, targetSec: 30, targetMarginPct: 10 };
  assert.deepEqual(leansOf({ ...base, totalTimeSec: 22 }, vocab), [{ lean: "fast", words: ["8 s short of 0:30"] }]);
  assert.deepEqual(leansOf({ ...base, totalTimeSec: 40 }, vocab).map((l) => l.lean), ["slow"]);
  assert.deepEqual(leansOf({ ...base, totalTimeSec: 33 }, vocab), []);
  assert.deepEqual(leansOf({ ...base, totalTimeSec: 33, targetMarginPct: 5 }, vocab).map((l) => l.lean), ["slow"], "a tighter margin");
  assert.equal(somethingOff({ ...base, totalTimeSec: 22, ratings: [5] }, vocab, { belowRating: 4 }), false, "the clock alone does not outweigh a well-rated brew");
  const advice = adviseFromRules({ ...base, totalTimeSec: 22 }, vocab);
  assert.equal(advice.diagnosis, "fast");
  assert.match(advice.changes[0]?.why ?? "", /^8 s short of 0:30/);
});

test("library recipes carry only a time their own text states; items files keep it", () => {
  const shot = catalogRecipe("barista-express-espresso");
  assert.equal(shot.targetSec, 30);
  assert.match(JSON.stringify(shot.steps), /28–32 seconds/, "the middle of the time the recipe's steps say");
  assert.equal(renderTemplate(shot, []).targetSec, 30);
  assert.ok(FIELDS.recipes.includes("targetSec"));
});

test("time fields: m:ss (h:mm:ss from an hour) shown and typed, plain seconds still work, the value stays seconds", async () => {
  const { fmtClock, parseClock } = await import("../dist/shared/clock.js");
  assert.equal(fmtClock(195), "3:15");
  assert.equal(fmtClock(30), "0:30");
  assert.equal(fmtClock(3725), "1:02:05");
  assert.equal(fmtClock(null), "");
  assert.equal(parseClock("3:15"), 195);
  assert.equal(parseClock("0:30"), 30);
  assert.equal(parseClock(":45"), 45);
  assert.equal(parseClock("3:"), 180, "minutes alone while typing");
  assert.equal(parseClock("195"), 195, "plain seconds");
  assert.equal(parseClock("1:02:05"), 3725);
  assert.equal(parseClock(""), null);
  assert.ok(Number.isNaN(parseClock("3:75")), "seconds past 59 aren't a time");
  assert.ok(Number.isNaN(parseClock("1:75:00")));
  assert.ok(Number.isNaN(parseClock("abc")));
});

test("time fields fill digits from the right: 315 → 3:15, and past-59 values carry over", async () => {
  const { clockDigits, fmtDigits, digitsToSec } = await import("../dist/shared/clock.js");
  assert.equal(fmtDigits("3"), "0:03");
  assert.equal(fmtDigits("31"), "0:31");
  assert.equal(fmtDigits("315"), "3:15");
  assert.equal(fmtDigits("1230"), "12:30");
  assert.equal(fmtDigits("12345"), "1:23:45");
  assert.equal(fmtDigits(""), "");
  assert.equal(digitsToSec("315"), 195);
  assert.equal(digitsToSec("90"), 90, "90 seconds (shown as 1:30 once formatted)");
  assert.equal(digitsToSec("175"), 135, "1:75 carries to 2:15");
  assert.equal(digitsToSec("12345"), 5025);
  assert.equal(digitsToSec(""), null);
  assert.equal(clockDigits("3:15"), "315", "a pasted 3:15");
  assert.equal(clockDigits("0:03"), "3", "leading zeros dropped, so backspace on 0:03 empties it");
  assert.equal(clockDigits("1234567"), "234567", "at most six digits");
});
