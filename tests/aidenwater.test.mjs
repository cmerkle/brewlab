// The water amounts a Fellow Aiden can be set to (src/shared/aidenwater.ts): the defaults, fitting a brew, and the settings.
import { test } from "node:test";
import assert from "node:assert/strict";
const W = await import("../dist/shared/aidenwater.js");
const { SettingsSchema, DEFAULT_SETTINGS } = await import("../dist/server/settings.js");
const ml = W.DEFAULT_AIDEN_WATER, cups = { ...ml, units: "cups" };

test("precise ml: tens to 450, then fifties from 500 to 1500", () => {
  const g = W.aidenAmounts(ml).map((a) => a.g);
  assert.deepEqual([g[0], g[1], g.at(-1), g.length], [150, 160, 1500, 31 + 21]);
  assert.ok(g.includes(450) && g.includes(500) && !g.includes(460) && !g.includes(640));
});
test("cups: half cups of 150 ml, 1 to 10", () => {
  const a = W.aidenAmounts(cups);
  assert.deepEqual([a[0], a[1], a.at(-1), a.length], [{ g: 150, label: "1 cup (150 ml)" }, { g: 225, label: "1½ cups (225 ml)" }, { g: 1500, label: "10 cups (1500 ml)" }, 19]);
  assert.equal(W.cupsWords(0.5), "½ cup");
});
test("a brew between two amounts: the nearest, a tie to the larger, the ratio kept", () => {
  const f = W.fitAidenWater(640, ml);
  assert.deepEqual([f.exact, f.nearest.g, f.below.g, f.above.g], [false, 650, 600, 650]);
  assert.equal(W.coffeeFor(650, 640 / 40), 40.6);
  assert.equal(W.fitAidenWater(320, ml).exact, true);
  assert.equal(W.fitAidenWater(475, ml).nearest.g, 500);
  assert.deepEqual([W.fitAidenWater(100, ml).nearest.g, W.fitAidenWater(100, ml).below], [150, null]);
  assert.deepEqual([W.fitAidenWater(1800, ml).nearest.g, W.fitAidenWater(1800, ml).above], [1500, null]);
  assert.equal(W.fitAidenWater(640, cups).nearest.g, 675);
  assert.equal(W.fitAidenWater(0, ml), null);
});
test("your own amounts: read from text and checked on save", () => {
  for (const k of ["ss", "batch"]) assert.deepEqual(W.parseRanges(W.rangesText(W.AIDEN_ML[k])), W.AIDEN_ML[k]);
  assert.deepEqual(W.parseRanges("300, 500 to 700 by 25"), [{ from: 300, to: 300, step: 1 }, { from: 500, to: 700, step: 25 }]);
  for (const bad of ["", "abc", "500-300 by 10", "100-200", "100-200 by 0"]) assert.equal(W.parseRanges(bad), null, bad);
  assert.equal(W.fitAidenWater(640, { ...ml, ml: [{ from: 150, to: 1500, step: 10 }] }).exact, true);
  const S = SettingsSchema.shape.aidenWater;
  assert.ok(S.safeParse(DEFAULT_SETTINGS.aidenWater).success);
  assert.ok(!S.safeParse({ ...ml, ml: [{ from: 1, to: 5000, step: 0 }] }).success && !S.safeParse({ ...ml, units: "oz" }).success);
  // Cups so big that a basket is left without an amount.
  const big = { ...cups, mlPerCup: 500 };
  assert.match(W.aidenWaterProblem(big), /single-serve basket no amount/);
  assert.ok(!S.safeParse(big).success);
  assert.equal(W.aidenWaterProblem(cups), null);
  assert.ok(W.aidenAmounts(big, "ss").length && W.fitAidenWater(320, big).nearest.g <= 450, "saved before that was checked: the defaults, never a full tank");
});
