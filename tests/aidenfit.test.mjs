// What a Fellow Aiden can brew: baskets, the batch basket's coffee limit, recipes fitted to it, what it really pours, and advice for a brewer that pours by itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as A from "../dist/shared/aiden.js";
import { aidenAmountsFor, aidenRatioTrial, checkAiden, largestBatch } from "../dist/shared/aidenfit.js";
import { DEFAULT_AIDEN_WATER as W, aidenAmounts } from "../dist/shared/aidenwater.js";
import { adviseFromRules } from "../dist/shared/suggest.js";
import { sameTrialPours } from "../dist/shared/brew-trial.js";
import { settingForMethod } from "../dist/shared/grind.js";

const pours = (list) => list.map(([atSec, targetWaterG], i) => ({ atSec, label: i ? `Pulse ${i}` : "Bloom", targetWaterG }));
const batch = { name: "Big", method: "batch", doseG: 62.5, waterG: 1000, tempC: 94, steps: pours([[0, 125], [45, 417], [90, 708], [135, 1000]]) };

test("the basket and its coffee limit follow the water", () => {
  assert.deepEqual([450, 451].map(A.basketFor), ["ss", "batch"]);
  assert.deepEqual([A.maxDose(300), A.maxDose(1000), A.maxDose(1000, true)], [null, 82.5, 110]);
  assert.equal(largestBatch(16, W).g, 1300, "1:16 fits up to 1300 g (81.3 g)");
  assert.equal(largestBatch(18.5, W).g, 1500);
});

test("a recipe that fits has nothing to say; the library's Aiden recipes fit", () => {
  assert.deepEqual(checkAiden(batch, W).problems, []);
  for (const id of ["aiden-batch", "aiden-single-serve"]) assert.deepEqual(checkAiden(JSON.parse(fs.readFileSync(new URL(`../catalog/recipes/${id}.json`, import.meta.url))), W).problems, [], id);
});

test("fitting changes what it must, and the result fits", () => {
  const cases = {
    "640 g": { ...batch, doseG: 40, waterG: 640, steps: pours([[0, 80], [45, 360], [90, 640]]) },
    "a full tank at 1:16": { ...batch, doseG: 93.8, waterG: 1500, steps: pours([[0, 188], [45, 844], [90, 1500]]) },
    "ratio 1:16.7, uneven pours, a stir, too hot": { ...batch, name: "Hand", method: "batch", doseG: 15, waterG: 250, tempC: 100,
      steps: [{ atSec: 0, label: "Rinse the filter", targetWaterG: null }, ...pours([[0, 45], [40, 120], [95, 250]]), { atSec: 110, label: "Stir", targetWaterG: null }] },
    "no water targets": { ...batch, steps: [{ atSec: 0, label: "Pour it all", targetWaterG: null }] },
    "pour-over category for a batch": { ...batch, method: "pourover" },
  };
  for (const [name, r] of Object.entries(cases)) {
    const c = checkAiden(r, W);
    assert.ok(c.problems.length, `${name}: something to say`);
    assert.deepEqual(checkAiden({ ...r, ...c.fitted }, W).problems, [], `${name}: fits once fitted`);
  }
  assert.deepEqual((({ doseG, waterG }) => [doseG, waterG])(checkAiden(cases["640 g"], W).fitted), [40.6, 650]);
  assert.deepEqual((({ doseG, waterG }) => [doseG, waterG])(checkAiden(cases["a full tank at 1:16"], W).fitted), [81.3, 1300]);
  const hand = checkAiden(cases["ratio 1:16.7, uneven pours, a stir, too hot"], W).fitted;
  assert.equal(hand.steps[0].label, "Rinse the filter", "what you do before the first pour is kept");
  assert.ok(!hand.steps.some((s) => s.label === "Stir") && hand.method === "pourover" && hand.tempC === 99);
  // Every amount and ratio the Aiden has: rounding to grams alone is never a complaint.
  for (const waterG of [150, 230, 450, 500, 1050]) for (let ratio = 14; ratio <= 20; ratio += 0.5) {
    const doseG = Math.round((waterG / ratio) * 10) / 10;
    if (doseG > 82.5) continue;
    const p = { ...A.aidenFromRecipe(batch).profile, ratio, bloomRatio: 2.5 };
    const r = A.recipeFromProfile(p, doseG, A.basketFor(waterG), waterG);
    assert.deepEqual(checkAiden({ ...r, method: A.BASKET_METHOD[A.basketFor(waterG)] }, W).problems, [], `${waterG} g at 1:${ratio}`);
  }
});

test("a recipe that comes with a profile is fitted to the profile", () => {
  const p = { ...A.aidenFromRecipe(batch).profile, ratio: 17, batchPulsesNumber: 2, batchPulseTemperatures: [94, 92] };
  const c = checkAiden(batch, W, p);
  assert.ok(c.problems.some((x) => /ratio is 1:17/.test(x)) && c.problems.some((x) => /steps/.test(x)));
  assert.deepEqual(checkAiden({ ...batch, ...c.fitted }, W, p).problems, []);
  assert.equal(c.fitted.steps.length, 3);
});

test("what the Aiden pours follows its water and the profile's ratio, not the coffee weighed", () => {
  const p = A.aidenFromRecipe(batch).profile;
  assert.deepEqual(A.aidenPours(p, 1000).map((s) => [s.label, s.targetWaterG, s.detail]), [["Bloom", 125, null], ["Pulse 1", 417, null], ["Pulse 2", 708, null], ["Pulse 3", 1000, null]]);
  const hot = A.shiftProfileTemp({ ...p, batchPulseTemperatures: [94, 93, 92] }, 96, "batch");
  assert.deepEqual([hot.bloomTemperature, ...hot.batchPulseTemperatures], [96, 96, 95, 94]);
  assert.ok(A.aidenPours(hot, 1000).every((s) => /°C/.test(s.detail)), "a ramp is written on the steps");
});

test("a changed recipe is only behind its profile when filling again gives another one", () => {
  const a = { profile: { ...A.aidenFromRecipe(batch).profile, title: "Mine" }, fromRecipe: A.recipeFingerprint(batch) };
  assert.equal(A.profileBehind(batch, a), false);
  assert.equal(A.profileBehind({ ...batch, doseG: 50, waterG: 800, steps: pours([[0, 100], [45, 333], [90, 567], [135, 800]]) }, a), false, "scaled at the same ratio: the same profile");
  assert.equal(A.profileBehind({ ...batch, tempC: 96 }, a), true);
});

test("advice for a brewer that pours by itself never asks for a hand technique; temperatures stay on its steps", () => {
  const vocab = JSON.parse(fs.readFileSync(new URL("../catalog/brew-vocab.json", import.meta.url)));
  const brew = (processTags, more = {}) => ({ ratings: [2], tasteTags: [], processTags, steps: [], doseG: 20, waterG: 320, tempC: 98.5, grindSetting: null, method: "pourover", grinder: null, ...more });
  for (const tag of ["dry spots", "bypass", "over-agitated"]) {
    const text = (more) => JSON.stringify(adviseFromRules(brew([tag], more), vocab).changes);
    assert.doesNotMatch(text({ programmed: true }), /swirl|stir|stream|gentler pour/i, tag);
  }
});

test("uneven pours are said and made even; coffee that is only over at a wrong ratio keeps its water", () => {
  const uneven = { name: "Uneven", method: "pourover", doseG: 20, waterG: 320, tempC: 94, steps: pours([[0, 60], [40, 100], [75, 320]]) };
  const c = checkAiden(uneven, W);
  assert.match(c.problems.join(), /40 g, 220 g.*equal, about 130 g/);
  assert.deepEqual(c.fitted.steps.map((s) => s.targetWaterG), [60, 190, 320]);
  const heavy = checkAiden({ name: "Heavy", method: "batch", doseG: 100, waterG: 600, tempC: 94, steps: pours([[0, 150], [45, 375], [90, 600]]) }, W);
  assert.deepEqual([heavy.fitted.doseG, heavy.fitted.waterG], [42.9, 600]);
  assert.ok(heavy.problems.some((p) => /82\.5 g/.test(p)));
  // Against a tuned profile: the same number of pours at other times or temperatures isn't a fit.
  const p = A.aidenFromRecipe(batch).profile, slow = checkAiden(batch, W, { ...p, batchPulsesInterval: 60 });
  assert.ok(slow.problems.some((x) => /steps/.test(x)));
  const cooler = checkAiden(batch, W, A.shiftProfileTemp(p, 90, "batch"));
  assert.match(cooler.problems.join(), /brews at 90°C, the recipe says 94°C/);
  assert.equal(cooler.fitted.tempC, 90);
});

test("a brew's amounts: the dial, the locks, the basket and the tank", () => {
  const at = (...a) => { const { g, dose, blocked, choose, over } = aidenAmountsFor(...a); return { g, dose, blocked, choose, over }; };
  assert.deepEqual(at(40, 640, "ratio", W), { g: 650, dose: 40.6, blocked: false, choose: false, over: false });
  assert.deepEqual(at(40, 640, "dose", W), { g: 650, dose: 40, blocked: false, choose: false, over: false }, "locked coffee stays");
  assert.equal(at(20, 315, "water", W).blocked, true, "locked water is the person's to change");
  assert.equal(at(20, 320, "water", W).blocked, false);
  assert.equal(at(93.8, 1500, "ratio", W).over, true);
  assert.equal(at(120, 1500, "ratio", W, true).over, true, "cold brew: 110 g");
  assert.equal(at(100, 1500, "ratio", W, true).over, false);
  const big = { ...W, ml: [{ from: 500, to: 2000, step: 100 }] };
  assert.equal(aidenAmounts(big).at(-1).g, 1500, "nothing above the tank, whatever the list says");
  assert.equal(aidenAmounts({ ...W, units: "cups", mlPerCup: 200 }).at(-1).g, 1500);
  assert.equal(at(100, 1800, "ratio", big, true).g, 1500);
});

test("one program per brew: its basket's first pulse is the temperature, pulses change the count, the rest stays", () => {
  const p = { ...A.aidenFromRecipe(batch).profile, bloomTemperature: 96, ssPulseTemperatures: [90, 90, 90], batchPulseTemperatures: [94, 93, 92] };
  assert.equal(A.programFor(p, "batch", { tempC: 94 }), p, "already there: untouched");
  assert.deepEqual(A.programFor(p, "batch", { tempC: 97 }).batchPulseTemperatures, [97, 96, 95], "from the basket this brew uses");
  assert.deepEqual(A.programFor(p, "ss", { tempC: 97 }).ssPulseTemperatures, [97, 97, 97]);
  const fewer = A.programFor(p, "batch", { pulses: 2 });
  assert.deepEqual([fewer.batchPulsesNumber, fewer.batchPulseTemperatures, fewer.ssPulsesNumber], [2, [94, 93], 3]);
  assert.deepEqual(A.aidenProblems(fewer), []);
  assert.equal(A.recipeFromProfile(p, 60, "batch").tempC, 94, "an imported recipe takes the same temperature");
  assert.equal(A.pulsesLogged(A.aidenPours(fewer, 1000)), 2);
  assert.equal(A.pulsesLogged([{ label: "Swirl" }]), null, "not an Aiden's own steps");
});

test("trials the Aiden can run, and count afterwards", () => {
  assert.deepEqual(aidenRatioTrial({ kind: "water", to: 337 }, 20, 320, W), { kind: "water", to: 340 });
  assert.deepEqual(aidenRatioTrial({ kind: "water", to: 463.5 }, 28.1, 450, W), { kind: "dose", to: 27.3 }, "never across the baskets: the coffee makes the ratio");
  assert.equal(aidenRatioTrial({ kind: "water", to: 309 }, 18.8, 300, { ...W, units: "cups" }).kind, "dose", "half a cup is far more than the trial asked for");
  assert.equal(aidenRatioTrial({ kind: "dose", to: 85 }, 80, 1300, W), null, "more than the basket takes");
  const p = { ...A.aidenFromRecipe(batch).profile, batchPulseTemperatures: [94, 93, 92] };
  const brew = (q, id) => ({ id, waterG: 1000, tempC: A.basketTemp(q, "batch"), steps: A.aidenPours(q, 1000), timeline: null });
  const hotter = brew(A.programFor(p, "batch", { tempC: 96 }), 2);
  assert.equal(sameTrialPours(hotter, brew(p, 1), false, true), true, "every phase moved together");
  assert.equal(sameTrialPours(hotter, brew(p, 1), false), false, "but not for a trial of something else");
  assert.equal(sameTrialPours(brew({ ...p, batchPulseTemperatures: [96, 90, 92] }, 3), brew(p, 1), false, true), false, "another ramp isn't the same");
  const vocab = JSON.parse(fs.readFileSync(new URL("../catalog/brew-vocab.json", import.meta.url)));
  const many = adviseFromRules({ ratings: [2], tasteTags: [], processTags: ["too many pours"], steps: A.aidenPours(p, 1000), doseG: 62.5, waterG: 1000, tempC: 94, grindSetting: null, method: "batch", grinder: null, programmed: true, aidenWater: W }, vocab);
  assert.equal(many.changes[0].pulses, 2);
  assert.match(many.changes[0].text, /2 pulses instead of 3/);
});

test("the other basket's grind is the same place in its own range", () => {
  const g = { id: "g", name: "G", grindRanges: { min: 0, max: 100, step: 1, methods: { pourover: { low: 40, high: 60 }, batch: { low: 60, high: 90 } } } };
  assert.equal(settingForMethod(50, g, "pourover", "batch"), 75);
  assert.equal(settingForMethod(50, { ...g, grindRanges: { ...g.grindRanges, methods: { pourover: { low: 40, high: 60 } } } }, "pourover", "batch"), null);
});
