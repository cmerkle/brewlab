// What a Fellow Aiden can brew: baskets, the batch basket's coffee limit, recipes fitted to it, what it really pours, and advice for a brewer that pours by itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as A from "../dist/shared/aiden.js";
import { checkAiden, largestBatch } from "../dist/shared/aidenfit.js";
import { DEFAULT_AIDEN_WATER as W } from "../dist/shared/aidenwater.js";
import { adviseFromRules } from "../dist/shared/suggest.js";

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
