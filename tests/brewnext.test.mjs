// "What should I brew?": the order of bags, the recipe for each, and running low.
import { test } from "node:test";
import assert from "node:assert/strict";
import { brewNext, stashLow, usualDose } from "../dist/shared/brewnext.js";

const bag = (id, o = {}) => ({ id, name: `Bag ${id}`, status: "open", remainingG: 200, roastLevel: "Light", rest: "peak", frozen: false, daysToPeakEnd: 20, daysToRest: -5, ...o });
const brew = (inventoryId, recipeId, rating, o = {}) => ({ inventoryId, recipeId, rating, doseG: 20, brewedAt: "2026-12-10T08:00:00.000Z", ...o });
const recipe = (id, o = {}) => ({ id, name: `Recipe ${id}`, doseG: 20, inventoryId: null, ...o });
const ids = (p) => p.map((x) => x.bagId);

test("open before unopened, peak before past, the end of a peak first", () => {
  const bags = [bag(1, { status: "unopened" }), bag(2, { rest: "past", daysToPeakEnd: -3 }), bag(3), bag(4, { daysToPeakEnd: 2 }), bag(5, { status: "unopened", rest: "past", daysToPeakEnd: -9 })];
  assert.deepEqual(ids(brewNext(bags, [], [], 9)), [4, 3, 2, 1, 5]);
  assert.match(brewNext(bags, [], [])[0].why, /peak window for 2 more days/);
  assert.equal(brewNext(bags, [], []).length, 3);
});

test("finished, frozen and empty bags aren't suggested; a resting one only when nothing else is ready", () => {
  const no = [bag(1, { status: "finished" }), bag(2, { frozen: true }), bag(3, { remainingG: 0 }), bag(4, { remainingG: 10 })];
  assert.deepEqual(brewNext(no, [], []), []);
  const resting = [bag(5, { rest: "resting", daysToRest: 6 }), bag(6, { rest: "resting", daysToRest: 1 })];
  assert.deepEqual(ids(brewNext([...no, ...resting], [], [])), [6, 5]);
  assert.match(brewNext(resting, [], [])[0].why, /1 day to go/);
  assert.deepEqual(ids(brewNext([...resting, bag(7)], [], [])), [7]);
  assert.deepEqual(brewNext([bag(8, { remainingG: null, rest: null })], [], [])[0].cupsLeft, null, "no size or roast date still counts");
});

test("the recipe: best with this coffee, linked, best with that roast, most used, none", () => {
  const recipes = [recipe(1), recipe(2), recipe(3, { inventoryId: 1 }), recipe(9, { mine: false })];
  const pick = (brews, rs = recipes) => brewNext([bag(1), bag(2, { status: "finished" })], brews, rs)[0];
  assert.equal(pick([brew(1, 1, 4), brew(1, 2, 4.5), brew(1, 9, 5)]).recipeId, 2, "someone else's recipe isn't picked");
  assert.equal(pick([brew(1, 1, 2)]).recipeId, 3, "a poor cup doesn't recommend its recipe");
  const unlinked = recipes.slice(0, 2);
  const alike = pick([brew(2, 1, 4), brew(2, 1, 5), brew(2, 2, 5)], unlinked);
  assert.deepEqual([alike.recipeId, alike.recipeWhy], [1, "4.5★ with light roasts"]);
  assert.equal(pick([brew(null, 2, null), brew(null, 2, null), brew(null, 1, null)], unlinked).recipeId, 2);
  assert.equal(pick([], unlinked).recipeId, null);
});

test("a recipe is only suggested when there's enough coffee for it", () => {
  const rs = [recipe(1, { doseG: 30, inventoryId: 1 }), recipe(2, { doseG: 15 })];
  const only = (r, brews = []) => brewNext([bag(1, { remainingG: 19 })], brews, r)[0];
  assert.deepEqual([only(rs.slice(0, 1)).recipeId, only(rs.slice(0, 1)).cupsLeft], [null, 1], "choose one yourself");
  assert.equal(only(rs, [brew(1, 1, 5, { doseG: 15 }), brew(null, 2, 3, { doseG: 15 })]).recipeId, 2);
  assert.equal(brewNext([bag(1, { remainingG: null })], [], rs)[0].recipeId, 1, "an unknown size: not held against it");
  assert.equal(usualDose(1, []), 18);
});

test("running low: grams left against the last four weeks", () => {
  const now = new Date("2026-12-20T12:00:00.000Z");
  const brews = Array.from({ length: 14 }, (_, i) => brew(1, 1, null, { brewedAt: new Date(now.getTime() - (i + 0.5) * 86_400_000).toISOString() }));
  const low = stashLow([bag(1, { remainingG: 100 }), bag(2, { status: "finished", remainingG: 900 })], brews, 7, now);
  assert.deepEqual(low, { grams: 100, days: 4 });
  assert.equal(stashLow([bag(1, { remainingG: 100 })], brews, 0, now), null, "0 = never");
  assert.equal(stashLow([bag(1, { remainingG: 900 })], brews, 7, now), null);
  assert.equal(stashLow([bag(1, { remainingG: 100 }), bag(2, { remainingG: null })], brews, 7, now), null, "an unknown size: no guess");
  assert.equal(stashLow([bag(1, { remainingG: 100 })], brews.slice(0, 2), 7, now), null, "too few brews for a pace");
});
