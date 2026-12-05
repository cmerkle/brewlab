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
