import test from "node:test";
import assert from "node:assert/strict";
import { freshnessAge, validateFrozenPeriods, restState } from "../dist/shared/stash.js";
import { DEFAULT_DOSE_NUDGE, DEFAULT_ROAST_NUDGE, dosePercent, shiftGrind, doseGrindMove, moveGrind, roastGrindMove } from "../dist/shared/grind.js";

test("dose adjustments are symmetric, method-specific, and use grinder reference spans and direction", () => {
  assert.equal(dosePercent("pourover", 15, 30), 40);
  assert.equal(dosePercent("pourover", 30, 15), -40);
  assert.ok(Math.abs(dosePercent("pourover", 20, 15) - 40 * Math.log2(0.75)) < 1e-10);
  assert.equal(dosePercent("rapid", 15, 30), 20);
  assert.equal(dosePercent("espresso", 15, 30), 0);
  assert.equal(dosePercent("pourover", 0, 30), 0);
  const g = { id: "test", name: "Test", grindRanges: { step: 1, min: 0, max: 100, methods: { pourover: { low: 70, high: 100 } }, adjustmentSpans: { pourover: 10 } } };
  assert.equal(shiftGrind(g, "pourover", 85, 40).dial, 89);
  assert.equal(shiftGrind({ ...g, grindRanges: { ...g.grindRanges, direction: "finer-up" } }, "pourover", 85, 40).dial, 81);
  assert.equal(shiftGrind({ ...g, grindRanges: { ...g.grindRanges, adjustmentSpans: {} } }, "pourover", 85, 40).dial, 97);
  assert.equal(shiftGrind(g, "pourover", 99, 40).dial, 100);
});

test("dose and roast use the actual starting grind and can move beyond the method range", () => {
  const g = { id: "test", name: "Test grinder", grindRanges: { step: 1, min: 0, max: 160, methods: { pourover: { low: 80, high: 90 } } } };
  const m = "pourover";
  const percentages = { test: { [m]: 5 } };
  const dose = (dial, size, to, entered) =>
    moveGrind(g, dial, doseGrindMove(g, m, dial, 30, to, { ...DEFAULT_DOSE_NUDGE, percentages: entered }, size))?.dial;
  assert.equal(dose(85, "noticeable", 60), 94);
  assert.equal(dose(85, "gentle", 60), 89);
  assert.equal(dose(85, "noticeable", 60, percentages), 89);
  assert.equal(dose(40, "noticeable", 60, percentages), 42);
  assert.equal(dose(110, "noticeable", 60, percentages), 116);
  assert.equal(dose(85, "gentle", 15, percentages), 81);
  assert.equal(dose(159, "gentle", 60, percentages), 160);
  const levels = [{ id: "light" }, { id: "medium-light" }, { id: "medium" }];
  const cfg = { ...DEFAULT_ROAST_NUDGE, enabled: true, percentages };
  assert.equal(roastGrindMove(g, m, 85, levels[0], levels[2], levels, cfg, "gentle").move, -8.5);
  assert.equal(roastGrindMove(g, m, 40, levels[0], levels[2], levels, cfg, "gentle").move, -4);
});

test("freezing pauses age across multiple cycles and validates corrections", () => {
  const periods = [{ from: "2026-01-11T00:00:00Z", to: "2026-03-12T00:00:00Z" }, { from: "2026-03-17T00:00:00Z", to: null }];
  // Local dates: the age is calendar days where you are; freezer time is real time (a clock change in it is an hour off).
  const start = new Date(2026, 0, 1).getTime();
  const a = new Date(2026, 0, 11).toISOString();
  const b = new Date(2026, 2, 12).toISOString();
  const c = new Date(2026, 2, 17).toISOString();
  const history = [{from:a, to:b}, {from:c, to:null}];
  const age = freshnessAge("2026-01-01", history, new Date(2026, 2, 27));
  const near = (x, y) => assert.ok(Math.abs(x - y) <= 1 / 24 + 1e-9, `${x} ≈ ${y}`);
  near(age.effective, 15);
  near(age.frozenDays, 70);
  assert.equal(age.frozen, true);
  assert.equal(validateFrozenPeriods(history, "2026-01-01", start + 90 * 86400000), null);
  assert.match(validateFrozenPeriods([periods[1], periods[0]], "2026-01-01", Date.parse("2027-01-01")), /ordered/);
  assert.match(validateFrozenPeriods([{from:"2025-12-31T00:00:00Z",to:null}], "2026-01-01", Date.parse("2027-01-01")), /before/);
  const levels = [{ id:"light", label:"Light", aliases:["light"], rest:14, peakEnd:45 }];
  assert.equal(restState("2026-01-01", "Light", "2026-01-10", levels), "resting");
  assert.equal(restState("2026-01-01", "Light", "2026-01-15", levels), "peak");
  assert.equal(restState("2026-01-01", "Light", "2026-02-16", levels), "past");
});
