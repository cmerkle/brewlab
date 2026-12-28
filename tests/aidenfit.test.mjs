// What a Fellow Aiden can brew: baskets, the batch basket's coffee limit, recipes fitted to it, what it really pours, and advice for a brewer that pours by itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as A from "../dist/shared/aiden.js";
import { aidenAmountsFor, aidenRatioTrial, aidenRatios, asAidenRecipe, ratioRan, withProgram } from "../dist/shared/aidenfit.js";
import { DEFAULT_AIDEN_WATER as W, aidenAmounts, aidenWaterText, basketAt, basketRanges } from "../dist/shared/aidenwater.js";
import { adviseFromRules } from "../dist/shared/suggest.js";
import { keptProgram, recipeEditsFromTrial, sameTrialPours } from "../dist/shared/brew-trial.js";
import { changesBetween, settingsKey } from "../dist/shared/dialin.js";
import { settingForMethod } from "../dist/shared/grind.js";

const pours = (list) => list.map(([atSec, targetWaterG], i) => ({ atSec, label: i ? `Pulse ${i}` : "Bloom", targetWaterG }));
const batch = { name: "Big", method: "batch", doseG: 62.5, waterG: 1000, tempC: 94, steps: pours([[0, 125], [45, 417], [90, 708], [135, 1000]]) };

test("the coffee limit is the basket's, whatever the water", () => {
  assert.deepEqual([450, 451].map(A.basketFor), ["ss", "batch"]);
  assert.deepEqual([A.maxDose("ss"), A.maxDose("batch"), A.maxDose("batch", true)], [null, 82.5, 110]);
  assert.deepEqual([aidenAmountsFor(90, 450, "dose", W, "batch").blocked, aidenAmountsFor(90, 450, "dose", W, "ss").over], [true, false], "450 ml is in both baskets");
  for (const [g, r] of [[1200, "15"], [1300, "16"], [1400, "17"], [1500, "18.5"]]) {
    assert.equal(aidenRatios(g, "batch")[0], Number(r));
    assert.match(A.aidenBrewText(), new RegExp(`1:${r.replace(".", "\\.")} or weaker at ${g} g`), "the AI is told the ratios that fit");
  }
});

/** Everything the Aiden asks of a recipe: its dial, half-step ratios, the basket's coffee, its limits, and steps that are its program. */
const brewable = (r, w = W) => {
  assert.ok(aidenAmounts(w, r.basket).some((a) => a.g === r.waterG), `${r.waterG} g is on the dial`);
  assert.ok(A.maxDose(r.basket) == null || r.doseG <= A.maxDose(r.basket), `${r.doseG} g fits the basket`);
  assert.deepEqual(A.aidenProblems(r.profile), []);
  assert.ok(Math.abs(r.waterG / r.doseG - r.profile.ratio) <= (r.profile.ratio * 0.051) / r.doseG + 1e-9, `${r.doseG} g / ${r.waterG} g is 1:${r.profile.ratio}`);
  assert.equal(r.method, A.BASKET_METHOD[r.basket]);
  assert.equal(r.tempC, A.basketTemp(r.profile, r.basket));
  assert.deepEqual(r.steps.filter((s) => s.targetWaterG), A.recipeFromProfile(r.profile, r.doseG, r.basket, r.waterG).steps);
};

test("a recipe for the Aiden is always one it can brew, and says what had to change", () => {
  assert.deepEqual(asAidenRecipe(batch, null, W).notes, [], "nothing to say when it already is");
  for (const id of ["aiden-batch", "aiden-single-serve"]) assert.deepEqual(asAidenRecipe(JSON.parse(fs.readFileSync(new URL(`../catalog/recipes/${id}.json`, import.meta.url))), null, W).notes, [], id);
  const cases = {
    "640 g": [{ ...batch, doseG: 40, waterG: 640 }, /640 g → 650 g/, [40.6, 650]],
    "a full tank at 1:16": [{ ...batch, doseG: 93.8, waterG: 1500 }, /82\.5 g.*1:18\.5.*same water/, [81.1, 1500]],
    "far too much coffee": [{ ...batch, doseG: 100, waterG: 600 }, /1:6 → 1:14/, [42.9, 600]],
    "ratio, uneven pours, a stir, too hot": [{ name: "Hand", method: "pourover", doseG: 18, waterG: 300, tempC: 100, steps: [...pours([[0, 50], [40, 120], [95, 300]]), { atSec: 100, label: "Stir", targetWaterG: null }] }, /1:16\.5.*Stir|Stir/, [18.2, 300]],
    "no amounts": [{ ...batch, doseG: null, waterG: null }, null, [18.8, 300]],
    "more than the tank": [{ ...batch, doseG: 125, waterG: 2000 }, /1500 g/, [81.1, 1500]],
  };
  for (const [name, [r, says, amounts]] of Object.entries(cases)) {
    const fit = asAidenRecipe(r, null, W);
    brewable(fit);
    if (says) assert.match(fit.notes.join(" "), says, name);
    assert.deepEqual([fit.doseG, fit.waterG], amounts, name);
    // Saved, it stays exactly that.
    const a = { profile: fit.profile, fromRecipe: A.recipeFingerprint({ ...r, ...fit }) }, again = asAidenRecipe({ ...r, ...fit }, a, W);
    assert.deepEqual([again.notes, again.profile, again.steps], [[], fit.profile, fit.steps], `${name}: nothing more to change`);
  }
  for (const g of aidenAmounts(W).map((x) => x.g)) for (const ratio of aidenRatios(g, A.basketFor(g))) brewable(asAidenRecipe({ ...batch, waterG: g, doseG: Math.round((g / ratio) * 10) / 10 }, null, W));
  assert.equal(aidenRatios(1500, "batch")[0], 18.5, "a full tank starts at 1:18.5");
  assert.equal(aidenRatios(300, "ss").length, 13);
});

test("the recipe is the profile: its name, ratio, temperature and steps are the program's", () => {
  const p = { ...A.aidenFromRecipe(batch).profile, title: "Old", ratio: 20, batchPulsesNumber: 2, batchPulseTemperatures: [94, 92] };
  const r = withProgram({ ...batch, name: "Café №1" }, p);
  assert.deepEqual([r.profile.ratio, r.tempC, r.steps.length], [16, 94, 3]);
  assert.equal(r.profile.title, A.aidenTitle("Café №1"));
  const prep = withProgram({ ...batch, steps: [{ atSec: 0, label: "Rinse the filter", targetWaterG: null }, ...batch.steps] }, p);
  assert.equal(prep.steps[0].label, "Rinse the filter", "what you do before the brew stays");
  const cold = asAidenRecipe({ ...batch, method: "coldbrew", doseG: 130, waterG: 1490 }, null, W);
  assert.deepEqual([cold.profile, cold.method], [null, "coldbrew"]);
  assert.ok(cold.doseG <= 110);
  assert.deepEqual([cold.waterG, cold.tempC, cold.steps], [1500, null, []], "its own profile decides the temperature, and hot pours aren't its steps");
});

test("changed outside the editor: a new temperature or dose keeps the program; new pours make a new one", () => {
  const p = { ...A.aidenFromRecipe(batch).profile, batchPulseTemperatures: [94, 93, 92] }, r = { ...batch, ...withProgram(batch, p) };
  const a = { profile: r.profile, fromRecipe: A.recipeFingerprint(r) };
  assert.deepEqual(A.recipeProgram({ ...r, tempC: 96 }, a).profile.batchPulseTemperatures, [96, 95, 94]);
  assert.deepEqual(A.recipeProgram({ ...r, doseG: r.doseG - 2 }, a).profile, r.profile);
  assert.equal(A.recipeProgram({ ...r, steps: pours([[0, 120], [45, 1000]]) }, a).profile.batchPulsesNumber, 1);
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

test("each basket has its own amounts, and none is on both", () => {
  const g = (k, w = W) => aidenAmounts(w, k).map((a) => a.g);
  assert.deepEqual([g("ss")[0], g("ss").at(-1), g("batch")[0], g("batch")[1], g("batch").at(-1)], [150, 450, 500, 550, 1500]);
  assert.equal(aidenAmounts(W).filter((a) => a.g === 450).length, 1, "once in the whole dial");
  const cups = { ...W, units: "cups" };
  assert.deepEqual([basketAt(450, "ss", W), basketAt(450, "batch", W), basketAt(450, "batch", cups), basketAt(300, "batch", W), basketAt(900, "ss", W), basketAt(475, "ss", W)], ["ss", "ss", "ss", "ss", "batch", "batch"]);
  assert.deepEqual([g("ss", cups).at(-1), g("batch", cups)[0]], [450, 525], "no amount is on both");
  // One list for both, saved before each basket had its own.
  const { mlBatch, cupsBatch, ...old } = W;
  assert.deepEqual(basketRanges({ ...old, ml: [{ from: 200, to: 1000, step: 100 }] }), { ss: [{ from: 200, to: 400, step: 100 }], batch: [{ from: 500, to: 1000, step: 100 }] });
  assert.deepEqual(basketRanges({ ...W, ml: [{ from: 200, to: 400, step: 50 }] }).batch, basketRanges(W).batch, "a single-serve list alone leaves the batch amounts");
  assert.match(aidenWaterText(W), /single-serve basket 150–450 by 10; batch basket 500–1500 by 50/);
});

test("own lists that overlap, 3 cups as a batch: the grind category says so, and both baskets get its pulses", () => {
  const p = A.AIDEN_START, r = { ...batch, name: "Small batch", doseG: 28.1, waterG: 450, tempC: 96, steps: [] };
  const C = { ...W, units: "cups", cupsBatch: [{ from: 3, to: 10, step: 0.5 }] };
  const b = asAidenRecipe(r, { profile: p }, C), s = asAidenRecipe({ ...r, method: "pourover" }, { profile: p }, C), ml = asAidenRecipe(r, { profile: p }, W);
  assert.deepEqual([ml.basket, ml.waterG], ["ss", 450], "in ml the batch basket starts at 500");
  assert.match(ml.notes.join(), /single-serve/);
  assert.deepEqual([b.basket, b.method, b.steps.length], ["batch", "batch", 2]);
  assert.deepEqual([b.profile.ssPulsesNumber, b.profile.batchPulsesNumber], [1, 1]);
  assert.deepEqual([s.basket, s.method, s.steps.length, s.profile.ssPulsesNumber, s.profile.batchPulsesNumber], ["ss", "pourover", 4, 3, 1], "as a single serve each keeps its own");
  assert.deepEqual(A.aidenProblems(b.profile), []);
  assert.deepEqual(asAidenRecipe({ ...b, name: r.name }, { profile: b.profile }, C).notes, [], "nothing left to change");
  assert.equal(asAidenRecipe({ ...r, waterG: 300, doseG: 18.8 }, { profile: p }, W).basket, "ss", "300 g isn't on the batch basket's dial");
  assert.equal(A.basketOf(1000, "pourover"), "batch");
});

test("uneven pours are said and made even", () => {
  const c = asAidenRecipe({ name: "Uneven", method: "pourover", doseG: 20, waterG: 320, tempC: 94, steps: pours([[0, 60], [40, 100], [75, 320]]) }, null, W);
  assert.match(c.notes.join(), /40 g, 220 g.*equal, about 130 g/);
  assert.deepEqual(c.steps.map((s) => s.targetWaterG), [60, 190, 320]);
});

test("a brew's amounts: the dial, the locks, the basket and the tank", () => {
  const at = (...a) => { const { g, dose, blocked, choose, over } = aidenAmountsFor(...a); return { g, dose, blocked, choose, over }; };
  assert.deepEqual(at(40, 640, "ratio", W, "batch"), { g: 650, dose: 40.6, blocked: false, choose: false, over: false });
  assert.deepEqual(at(40, 640, "dose", W, "batch"), { g: 650, dose: 40, blocked: false, choose: false, over: false }, "locked coffee stays");
  assert.equal(at(20, 315, "water", W, "ss").blocked, true, "locked water is the person's to change");
  assert.equal(at(20, 320, "water", W, "ss").blocked, false);
  assert.equal(at(93.8, 1500, "ratio", W, "batch").over, true);
  assert.equal(at(120, 1500, "ratio", W, "batch", true).over, true, "cold brew: 110 g");
  assert.equal(at(100, 1500, "ratio", W, "batch", true).over, false);
  const big = { ...W, ml: [{ from: 500, to: 2000, step: 100 }] };
  assert.equal(aidenAmounts(big).at(-1).g, 1500, "nothing above the tank, whatever the list says");
  assert.equal(aidenAmounts({ ...W, units: "cups", mlPerCup: 200 }).at(-1).g, 1500);
  assert.equal(at(100, 1800, "ratio", big, "batch", true).g, 1500);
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
  assert.deepEqual(aidenRatioTrial({ kind: "water", to: 337 }, 20, 320, "ss"), { kind: "dose", to: 18.8 }, "1:17, by the coffee: the water stays on the dial");
  assert.deepEqual(aidenRatioTrial({ kind: "dose", to: 20.2 }, 20, 320, "ss"), { kind: "dose", to: 20.6 }, "at least one half step");
  assert.equal(aidenRatioTrial({ kind: "dose", to: 85 }, 81.3, 1300, "batch"), null, "more than the basket takes");
  assert.equal(aidenRatioTrial({ kind: "water", to: 330 }, 16, 320, "ss"), null, "already its weakest ratio");
  assert.deepEqual(aidenRatioTrial({ kind: "dose", to: 95 }, 90, 1000, "batch", true), { kind: "dose", to: 95 }, "cold brew has no ratio of its own");
  assert.equal(aidenRatioTrial({ kind: "dose", to: 115 }, 105, 1000, "batch", true), null);
  const p = { ...A.aidenFromRecipe(batch).profile, batchPulseTemperatures: [94, 93, 92] };
  const brew = (q, id) => ({ id, waterG: 1000, tempC: A.basketTemp(q, "batch"), steps: A.aidenPours(q, 1000), timeline: null });
  const hotter = brew(A.programFor(p, "batch", { tempC: 96 }), 2);
  assert.equal(sameTrialPours(hotter, brew(p, 1), false, true), true, "every phase moved together");
  assert.equal(sameTrialPours(hotter, brew(p, 1), false), false, "but not for a trial of something else");
  assert.equal(sameTrialPours(brew({ ...p, batchPulseTemperatures: [96, 90, 92] }, 3), brew(p, 1), false, true), false, "another ramp isn't the same");
  // A ratio trial is sent to the Aiden, so its bloom changes with the coffee.
  const usual = { ...p, ratio: 16, bloomRatio: 2 }, at17 = A.programFor(usual, "batch", { ratio: 17 });
  const cup = (q, id, doseG) => ({ ...brew(q, id), doseG });
  assert.equal(at17.ratio, 17);
  assert.equal(A.programFor(usual, "batch", { ratio: 16 }), usual);
  assert.equal(sameTrialPours(cup(at17, 5, 58.8), cup(usual, 4, 62.5), false, false, true), true, "the bloom follows the coffee");
  assert.equal(sameTrialPours(cup(at17, 5, 58.8), cup(usual, 4, 62.5), false), false, "but not for a trial of something else");
  assert.equal(sameTrialPours(cup({ ...at17, bloomRatio: 3 }, 6, 58.8), cup(usual, 4, 62.5), false, false, true), false, "nor with another bloom");
  assert.equal(ratioRan(cup(usual, 4, 55), usual), 16, "less coffee than it asked for: it was still set to 1:16");
  assert.equal(ratioRan(cup(at17, 5, 58.8), usual), 17);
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

test("pours that end before the water are said", () => {
  const r = { ...batch, method: "pourover", doseG: 20, waterG: 320, steps: pours([[0, 60], [45, 170], [90, 280]]) };
  assert.match(asAidenRecipe(r, null, W).notes.join(" "), /pours end at 280 g; the Aiden pours all 320 g/);
  assert.doesNotMatch(asAidenRecipe({ ...r, steps: pours([[0, 60], [45, 190], [90, 320]]) }, null, W).notes.join(" "), /pours end/);
});

test("a temperature trial at the Aiden's ceiling still compares: phases by their temperature, not their words", () => {
  const p = { ...A.aidenFromRecipe(batch).profile, bloomTemperature: 97, batchPulseTemperatures: [97, 96, 96] };
  const brew = (q, id) => ({ id, waterG: 1000, tempC: A.basketTemp(q, "batch"), steps: A.aidenPours(q, 1000), timeline: null });
  const top = A.programFor(p, "batch", { tempC: 99 }), flat = { ...top, bloomTemperature: 99, batchPulseTemperatures: [99, 99, 99] };
  assert.equal(sameTrialPours(brew(flat, 2), brew({ ...p, batchPulseTemperatures: [97, 97, 97] }, 1), false, true), true);
  assert.equal(sameTrialPours(brew(flat, 2), brew(p, 1), false, true), true, "one temperature is written once, a ramp on each step");
  assert.equal(sameTrialPours(brew(p, 2), brew({ ...p, batchPulseTemperatures: [97, 90, 90] }, 1), false), false);
});

test("Save to recipe on an Aiden: the change goes into its settings, and the steps and temperature follow", () => {
  const made = asAidenRecipe({ ...batch, name: "Kept" }, null, W), recipe = { ...batch, name: "Kept", ...made, grindSetting: null, notes: "Mine", aidenProfile: { profile: made.profile, link: null } };
  const pulses = recipeEditsFromTrial(recipe, { doseG: 62.5, waterG: 1000 }, [{ kind: "technique", from: null, to: null, pulses: 2, text: "Set the Aiden to 2 pulses", why: "" }], null);
  assert.deepEqual(pulses, { edits: [{ field: "pulses", from: 3, to: 2 }], skipped: [] }, "a setting, not a note");
  const kept = keptProgram(recipe, recipe.aidenProfile, recipe, pulses.edits);
  assert.deepEqual([A.pulseCount(kept.profile, "batch"), kept.steps.length - 1, kept.steps.at(-1).targetWaterG], [2, 2, 1000]);
  const temp = keptProgram(recipe, recipe.aidenProfile, recipe, [{ field: "tempC", from: 94, to: 96 }]);
  assert.deepEqual([temp.tempC, A.basketTemp(temp.profile, "batch")], [96, 96]);
  // The ratio it was set to, not the one weighed out.
  const dose = recipeEditsFromTrial(recipe, { doseG: 60, waterG: 1000, aidenProgram: { ...made.profile, ratio: 17 } }, [{ kind: "dose", from: 62.5, to: 58.8, text: "Less", why: "" }], null).edits;
  assert.deepEqual(dose, [{ field: "doseG", from: 62.5, to: 58.8 }]);
  assert.equal(keptProgram(recipe, recipe.aidenProfile, { ...recipe, doseG: 58.8 }, dose).profile.ratio, 17);
});

test("two cups that differ only in the Aiden's pulses differ", () => {
  const p = A.aidenFromRecipe(batch).profile, q = A.programFor(p, "batch", { pulses: 2 }), fmt = { grind: (b, n) => String(n), temp: (c) => `${c} °C` };
  const cup = (id, x, stored) => ({ id, brewedAt: `2026-01-0${id}T08:00:00Z`, rating: 4, doseG: 62.5, waterG: 1000, method: "batch", tempC: 94, grinderId: null, grinderName: null, grindSetting: null, brewerName: "Aiden", recipeName: "Big", steps: A.aidenPours(x, 1000), aidenProgram: stored ? x : null });
  for (const stored of [true, false]) assert.match(changesBetween(cup(1, p, stored), cup(2, q, stored), fmt).map((c) => c.text).join(), /^Pulses 3 → 2$/, `stored: ${stored}`);
  assert.deepEqual(changesBetween(cup(1, p, true), cup(2, p, false), fmt), [], "an older log says the same");
  assert.notEqual(settingsKey(cup(1, p, true)), settingsKey(cup(2, q, true)));
  assert.equal(settingsKey(cup(1, p, true)), settingsKey(cup(2, p, false)));
  assert.equal(changesBetween({ ...cup(1, p), steps: [] }, cup(2, p), fmt).length, 0, "a cup with no pours recorded isn't called different");
});
