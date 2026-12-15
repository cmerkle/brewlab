// Brew timer: "Next step now" and "Wait" move the rest of the schedule; each step keeps its duration.
import { test } from "node:test";
import assert from "node:assert/strict";

const { stepTimes, timerState, nextStepNow } = await import("../dist/shared/brew.js");
const steps = [{ label: "Bloom", atSec: 0 }, { label: "Pour 1", atSec: 45 }, { label: "Pour 2", atSec: 75 }, { label: "Drawdown", atSec: 105 }];

test("next step now starts the next step at once; the steps after it keep their durations", () => {
  let sh = nextStepNow(steps, [], 0, 30); // bloom drained at 0:30
  assert.deepEqual(stepTimes(steps, sh), [0, 30, 60, 90]);
  assert.equal(timerState(stepTimes(steps, sh), 30).idx, 1);
  sh = nextStepNow(steps, sh, 1, 50); // pour 1 drained 10 s early too
  assert.deepEqual(stepTimes(steps, sh), [0, 30, 50, 80]);
  assert.equal(timerState(stepTimes(steps, sh), 50).idx, 2);
  assert.deepEqual(nextStepNow(steps, sh, 3, 90), sh, "nothing after the last step");
});

test("wait holds the next step past its time until next step now; later steps move later", () => {
  const times = stepTimes(steps, []);
  assert.deepEqual(timerState(times, 40, 1), { idx: 0, holding: false }, "armed, not due yet");
  assert.deepEqual(timerState(times, 60, 1), { idx: 0, holding: true }, "due: held on the bloom");
  assert.deepEqual(timerState(times, 200, 1), { idx: 0, holding: true }, "held, even past every later step");
  const sh = nextStepNow(steps, [], 0, 60);
  assert.deepEqual(stepTimes(steps, sh), [0, 60, 90, 120]);
  assert.deepEqual(timerState(stepTimes(steps, sh), 60), { idx: 1, holding: false });
});

test("timing for a different dose: percent per doubling, shrinks for a smaller dose, off at 0 or the recipe's dose", async () => {
  const { timeFactor, scaleStepTimes } = await import("../dist/shared/brew.js");
  assert.equal(timeFactor(20, 40, 20), 1.2);
  assert.ok(Math.abs(timeFactor(20, 10, 20) - 1 / 1.2) < 1e-12);
  assert.ok(Math.abs(timeFactor(20, 42.5, 20) - Math.pow(1.2, Math.log2(42.5 / 20))) < 1e-12);
  assert.equal(timeFactor(20, 20, 20), 1);
  assert.equal(timeFactor(20, 40, 0), 1);
  assert.equal(timeFactor(20, 40, null), 1);
  assert.equal(timeFactor(0, 40, 20), 1);
  assert.equal(timeFactor(20, null, 20), 1);
  const steps = [{ label: "Bloom", atSec: 0, targetWaterG: 50 }, { label: "Pour", atSec: 45, targetWaterG: 200 }, { label: "Note", atSec: null }];
  assert.deepEqual(scaleStepTimes(steps, 1.2).map((s) => s.atSec), [0, 54, null]);
  assert.equal(scaleStepTimes(steps, 1), steps);
});

test("step text that names a time is spotted (it isn't rescaled)", async () => {
  const { hasTimeText } = await import("../dist/shared/brew.js");
  assert.equal(hasTimeText([{ label: "Drawdown", detail: "Done by 2:30" }]), true);
  assert.equal(hasTimeText([{ label: "Bloom", detail: "Wait 30 seconds" }]), true);
  assert.equal(hasTimeText([{ label: "Steep 4 min" }]), true);
  assert.equal(hasTimeText([{ label: "Pour to 320g", detail: "Switch open — percolation half" }]), false);
  assert.equal(hasTimeText([{ label: "Use 93 °C water", detail: "2 scoops" }]), false);
  assert.equal(hasTimeText([{ label: "Pour", detail: "Aim for a ratio of 1:16" }]), false, "a ratio isn't a time");
  assert.equal(hasTimeText([{ label: "Pour", detail: "1:15 ratio overall" }]), false);
  assert.equal(hasTimeText([{ label: "Main pour", detail: "to 60% by 1:15" }]), true, "a time that looks like a ratio still counts");
});

// − / + on the timer: what was actually poured; later steps keep their targets, the log gets the water really used.
const { adjustPour, pouredWater, ratioEdit } = await import("../dist/shared/brew.js");
const pours = [{ label: "Bloom", atSec: 0, targetWaterG: 60 }, { label: "Wait", atSec: 30 }, { label: "Pour 1", atSec: 45, targetWaterG: 300 }, { label: "Pour 2", atSec: 75, targetWaterG: 500 }];

test("adjusting a pour records it; back to the target drops it; steps without a target and below 0 are refused", () => {
  let p = adjustPour(pours, {}, 0, 1);
  p = adjustPour(pours, p, 0, 1);
  assert.deepEqual(p, { 0: 62 });
  assert.deepEqual(adjustPour(pours, p, 0, -2), {});
  assert.deepEqual(adjustPour(pours, {}, 1, 5), {}, "no target, nothing to adjust");
  assert.deepEqual(adjustPour(pours, {}, 0, -100), { 0: 0 });
  assert.deepEqual(adjustPour(pours, {}, 3, 0.1), { 3: 500.1 }, "0.1 g steps stay exact");
  assert.deepEqual(adjustPour(pours, {}, 3, 10, 505), { 3: 505 }, "capped at the water limit");
});

test("the water poured moves only with the last pour", () => {
  assert.equal(pouredWater(pours, { 0: 70 }, 500), 500, "an early over-pour leaves the total to the last target");
  assert.equal(pouredWater(pours, { 0: 70, 3: 508 }, 500), 508);
  assert.equal(pouredWater(pours, { 3: 490 }, 520), 510, "relative to the water when the last target is short of it");
  assert.equal(pouredWater([{ label: "Steep", atSec: 0 }], {}, 300), 300);
});

test("the ratio card: one field is always locked (the ratio by default); the other two move each other", () => {
  const s = { dose: 20, water: 320, ratio: 16 };
  // Ratio locked (the default): amounts move together; a quick ratio still changes it, holding the amount edited last.
  assert.deepEqual(ratioEdit(s, "dose", 25, "ratio", null), { dose: 25, water: 400, ratio: 16 });
  assert.deepEqual(ratioEdit(s, "water", 400, "ratio", null), { dose: 25, water: 400, ratio: 16 });
  assert.deepEqual(ratioEdit(s, "ratio", 15, "ratio", null), { dose: 20, water: 300, ratio: 15 });
  assert.deepEqual(ratioEdit(s, "ratio", 15, "ratio", "water"), { dose: 21.3, water: 320, ratio: 15 });
  // Coffee locked: water and ratio move each other.
  assert.deepEqual(ratioEdit(s, "water", 300, "dose", null), { dose: 20, water: 300, ratio: 15 });
  assert.deepEqual(ratioEdit(s, "ratio", 17, "dose", "water"), { dose: 20, water: 340, ratio: 17 });
  assert.deepEqual(ratioEdit(s, "dose", 30, "dose", null), s, "the locked field doesn't change");
  // Water locked.
  assert.deepEqual(ratioEdit(s, "dose", 25, "water", null), { dose: 25, water: 320, ratio: 12.8 });
  assert.deepEqual(ratioEdit(s, "ratio", 15, "water", "dose"), { dose: 21.3, water: 320, ratio: 15 });
  // Empty fields: nothing to move.
  assert.deepEqual(ratioEdit({ dose: 20, water: null, ratio: null }, "ratio", 16, "dose", null), { dose: 20, water: null, ratio: 16 });
});

const { pourWeights } = await import("../dist/shared/brew.js");
test("a step repeating the previous target (drawdown) follows that step's adjusted weight", () => {
  const dd = [...pours, { label: "Drawdown", atSec: 105, targetWaterG: 500 }];
  assert.deepEqual(pourWeights(dd, { 3: 505 }), [60, null, 300, 505, 505]);
  assert.equal(pouredWater(dd, { 3: 505 }, 500), 505, "the log gets the drawdown's (followed) weight");
  assert.deepEqual(pourWeights(dd, { 0: 65, 2: 305 }), [65, null, 305, 500, 500], "a new target doesn't follow");
  // Adjusting the drawdown itself starts from the followed weight; landing back on it drops the entry.
  assert.deepEqual(adjustPour(dd, { 3: 505 }, 4, 1), { 3: 505, 4: 506 });
  assert.deepEqual(adjustPour(dd, { 3: 505, 4: 506 }, 4, -1), { 3: 505 });
});

// "Steps as brewed": the step record, editable after brewing, with the last pour following the water.
const T = await import("../dist/shared/timeline.js");
const planSteps = [{ label: "Bloom", atSec: 0, targetWaterG: 60 }, { label: "Pour 1", atSec: 45, targetWaterG: 300 }, { label: "Pour 2", atSec: 90, targetWaterG: 500 }, { label: "Drawdown", atSec: 150, targetWaterG: 500 }];

test("a planned record: every step as planned, entered by hand, nothing differs", () => {
  const tl = T.plannedTimeline(planSteps);
  assert.equal(tl.entered, true);
  assert.deepEqual(tl.steps.map((s) => [s.plannedSec, s.startSec, s.plannedG, s.pouredG]), [[0, 0, 60, null], [45, 45, 300, null], [90, 90, 500, null], [150, 150, 500, null]]);
  assert.equal(T.differsFromPlan(tl), false);
  assert.equal(T.plannedTimeline([]), null);
});

test("the last pour is the steps at the end sharing the last target, and follows the water", () => {
  const tl = T.plannedTimeline(planSteps);
  assert.deepEqual(T.lastPourGroup(tl), [2, 3]);
  const shown = T.withWater(tl, 506, 500);
  assert.deepEqual(shown.steps.map((s) => s.pouredG), [null, null, 506, 506]);
  assert.equal(T.baseWater(shown, 506), 500, "the setup water is the logged water less the last pour's difference");
  assert.equal(T.baseWater(null, 480), 480);
});

test("editing the last pour moves the water; editing an earlier step moves only it and the steps following it", () => {
  const tl = T.withWater(T.plannedTimeline(planSteps), 500, 500);
  const last = T.setStepGrams(tl, 3, 508, 500);
  assert.equal(last.water, 508);
  assert.deepEqual(T.withWater(last.timeline, last.water, 500).steps.map((s) => s.pouredG), [null, null, 508, 508]);
  const first = T.setStepGrams(tl, 0, 64, 500);
  assert.equal(first.water, 500);
  assert.deepEqual(first.timeline.steps.map((s) => s.pouredG), [64, null, null, null]);
  assert.equal(T.setStepGrams(tl, 0, 60, 500).timeline.steps[0].pouredG, null, "back to the plan = nothing recorded");
  const repeat = T.plannedTimeline([{ label: "Pour", atSec: 0, targetWaterG: 200 }, { label: "Swirl", atSec: 30, targetWaterG: 200 }, { label: "Pour 2", atSec: 60, targetWaterG: 400 }]);
  assert.deepEqual(T.setStepGrams(repeat, 0, 210, 400).timeline.steps.map((s) => s.pouredG), [210, 210, null], "a step repeating the target follows it");
  assert.equal(T.differsFromPlan(T.setStepStart(tl, 1, 52)), true);
});

test("differences in words: grams off the plan, and a late start only where the gap changed", () => {
  const tl = { steps: [{ plannedSec: 0, startSec: 0, plannedG: 60, pouredG: 66 }, { plannedSec: 45, startSec: 57, plannedG: 300, pouredG: null }, { plannedSec: 90, startSec: 102, plannedG: 500, pouredG: null }, { plannedSec: 150, startSec: 160, plannedG: 500, pouredG: 496 }], finishSec: 200 };
  assert.deepEqual(T.timelineDiffs(tl, planSteps), ["Bloom +6 g", "Pour 1 12 s late", "Drawdown −4 g"]);
  assert.deepEqual(T.timelineDiffs(null, planSteps), []);
  const lines = T.timelineLines(tl, planSteps);
  assert.equal(lines[0], "Bloom: started 0:00 as planned; poured to 66 g (planned 60 g, +6 g)");
  assert.equal(lines[1], "Pour 1: started 0:57 (planned 0:45, 12 s late); poured to 300 g as planned");
  assert.equal(lines.at(-1), "Finished at 3:20");
});
