// Insights: the numbers behind the dashboard.
import { test } from "node:test";
import assert from "node:assert/strict";

const I = await import("../dist/shared/insights.js");

const now = new Date(2026, 10, 24, 15, 0); // Tue Nov 24 2026, 15:00 local
const at = (y, m, d, h = 8) => new Date(y, m - 1, d, h, 0).toISOString();
const brew = (o) => ({ brewedAt: at(2026, 11, 24), doseG: 15, waterG: 250, rating: null, brewerName: null, grinderName: null, recipeName: null, method: null, coffee: null, inventoryId: null, ...o });

test("periods: [from, to) ending today; previous period of the same length; all time from the first brew", () => {
  const r = I.periodRange("7d", now);
  assert.equal(I.dayKey(r.from), "2026-11-18");
  assert.equal(I.dayKey(r.to), "2026-11-25");
  const p = I.previousRange("7d", r);
  assert.equal(I.dayKey(p.from), "2026-11-11");
  assert.equal(I.dayKey(p.to), "2026-11-18");
  assert.equal(I.previousRange("all", r), null);
  assert.equal(I.dayKey(I.periodRange("all", now, new Date(2026, 0, 5)).from), "2026-01-05");
  assert.equal(I.autoUnit(I.periodRange("30d", now)), "day");
  assert.equal(I.autoUnit(I.periodRange("90d", now)), "week");
  assert.equal(I.autoUnit(I.periodRange("12m", now)), "month");
});

test("timeline: every day / week / month in the range, empty ones included", () => {
  const brews = [brew({ brewedAt: at(2026, 11, 24) }), brew({ brewedAt: at(2026, 11, 24, 18), doseG: 20 }), brew({ brewedAt: at(2026, 11, 20) }), brew({ brewedAt: at(2026, 10, 1) })];
  const r = I.periodRange("7d", now);
  const days = I.timeline(brews, r, "day");
  assert.equal(days.length, 7);
  assert.deepEqual(days.map((b) => b.brews), [0, 0, 1, 0, 0, 0, 2]); // Nov 18 … Nov 24
  assert.equal(days.at(-1).grams, 35);
  assert.equal(days.at(-1).label, "Nov 24");
  const months = I.timeline(brews, I.periodRange("90d", now), "month");
  assert.deepEqual(months.map((b) => [b.label, b.brews]), [["Aug 2026", 0], ["Sep 2026", 0], ["Oct 2026", 1], ["Nov 2026", 3]]);
  const weeks = I.timeline(brews, r, "week");
  assert.equal(weeks[0].start.getDay(), 1, "weeks start on Monday");
});

test("rankBy: largest first, case-insensitive, missing left out, the tail folds into Other", () => {
  const items = ["V60", "v60", "AeroPress", "Switch", null, "V60", "Orea", "Kalita", "Chemex", "Clever", "Origami", "Melitta"].map((n, i) => ({ n, r: i % 2 ? 4 : null }));
  const { rows, missing, total } = I.rankBy(items, (x) => x.n, (x) => x.r, 5);
  assert.equal(missing, 1);
  assert.equal(total, 11);
  assert.deepEqual(rows.map((r) => [r.label, r.count]), [["V60", 3], ["AeroPress", 1], ["Chemex", 1], ["Clever", 1], ["Other", 5]]);
  assert.equal(rows.at(-1).other, 5);
  assert.equal(Math.round(rows[0].share * 100), 27);
  const best = I.bestRated([{ o: "Kenya", r: 5 }, { o: "Kenya", r: 4 }, { o: "Brazil", r: 3 }, { o: "Brazil", r: 3 }, { o: "Peru", r: 5 }], (x) => x.o, (x) => x.r);
  assert.deepEqual(best.map((b) => [b.label, b.avgRating]), [["Kenya", 4.5], ["Brazil", 3]], "Peru has only one rating");
});

test("week × hour grid, ratings, ratio bins, streak", () => {
  const grid = I.weekHours([brew({ brewedAt: at(2026, 11, 23, 7) }), brew({ brewedAt: at(2026, 11, 23, 8) }), brew({ brewedAt: at(2026, 11, 29, 22) }), brew({ brewedAt: "2026-11-20" })]);
  assert.equal(grid[0][7].length, 1, "Monday 7–8");
  assert.equal(grid[0][8].length, 1, "Monday 8–9");
  assert.equal(grid[6][22].length, 1, "Sunday 22–23");
  assert.equal(grid[0].length, 24, "hourly");
  assert.equal(grid.flat(2).length, 3, "a date without a time isn't placed");
  assert.deepEqual(I.ratingCounts([brew({ rating: 5 }), brew({ rating: 5 }), brew({ rating: 2 })]).map((c) => c.count), [0, 1, 0, 0, 2]);
  const halves = I.ratingCounts([brew({ rating: 3.5 }), brew({ rating: 4 }), brew({ rating: 0.5 })]);
  assert.deepEqual(halves.map((c) => c.label), ["½★", "1★", "1.5★", "2★", "2.5★", "3★", "3.5★", "4★", "4.5★", "5★"], "half stars get their own columns once used");
  assert.deepEqual([halves[0].count, halves[6].count, halves[7].count], [1, 1, 1]);
  const bins = I.ratioCounts([brew({ doseG: 18, waterG: 36 }), brew({ doseG: 15, waterG: 250 }), brew({ doseG: 20, waterG: 320 }), brew({ doseG: 15, waterG: 300 }), brew({ doseG: null })]);
  assert.deepEqual(bins.map((b) => b.length), [1, 0, 0, 0, 0, 1, 1, 0, 1]); // 1:2, 1:16, 1:16.7 → 1:17, 1:20
  const days = [24, 23, 22, 20].map((d) => brew({ brewedAt: at(2026, 11, d) }));
  assert.equal(I.streak(days, now), 3);
  assert.equal(I.streak(days.slice(1), now), 2, "nothing today yet: the streak runs to yesterday");
  assert.equal(I.streak([], now), 0);
});

test("headline numbers for a period", () => {
  const r = I.periodRange("30d", now);
  const brews = [brew({ rating: 4, inventoryId: 1 }), brew({ rating: 5, inventoryId: 1, doseG: 18, waterG: 36 }), brew({ coffee: "Café X" }), brew({ brewedAt: at(2026, 1, 1), rating: 1 })];
  const bags = [
    { id: 1, name: "A", price: 20, purchaseDate: "2026-11-10", finishedDate: "2026-11-20", status: "finished" },
    { id: 2, name: "B", price: 15.5, purchaseDate: "2026-11-01", finishedDate: null, status: "open" },
    { id: 3, name: "C", price: 99, purchaseDate: "2026-01-01", finishedDate: null, status: "open" },
  ];
  const k = I.kpis(brews, bags, r);
  assert.deepEqual(k, { brews: 3, grams: 48, brewGrams: 48, avgRating: 4.5, avgRatio: 16.7, bagsFinished: 1, spent: 35.5, coffees: 2 });
});

test("axis ticks are round", () => {
  assert.deepEqual(I.niceTicks(7), [0, 2, 4, 6, 8]);
  assert.deepEqual(I.niceTicks(1), [0, 0.5, 1]);
  assert.deepEqual(I.niceTicks(23), [0, 10, 20, 30]);
  assert.deepEqual(I.niceTicks(0), [0, 1]);
});

test("cumulative: a running total per day; the last point is the period total; outside the range is ignored", () => {
  const r = I.periodRange("7d", now);
  const pts = I.cumulative(I.gramsEvents([brew({ brewedAt: at(2026, 11, 20), doseG: 15 }), brew({ brewedAt: at(2026, 11, 24), doseG: 20 }), brew({ brewedAt: at(2026, 11, 24, 18), doseG: 18.5 }), brew({ brewedAt: at(2026, 10, 1), doseG: 99 })]), r);
  assert.equal(pts.length, 7);
  assert.deepEqual(pts.map((p) => p.total), [0, 0, 15, 15, 15, 15, 53.5]);
  assert.equal(pts.at(-1).day, 38.5);
  const { events, skipped } = I.spendEvents([
    { id: 1, price: 20, purchaseDate: "2026-11-19" }, { id: 2, price: 15.5, purchaseDate: "2026-11-24" }, { id: 3, price: 30, purchaseDate: null }, { id: 4, price: null, purchaseDate: "2026-11-20" }, { id: 5, price: 99, purchaseDate: "2026-01-01" },
  ]);
  assert.equal(skipped, 2);
  assert.deepEqual(I.cumulative(events, r).map((p) => p.total), [0, 20, 20, 20, 20, 20, 35.5]);
  assert.equal(I.cumulative(events, r).at(-1).total, I.kpis([], events.map((e, i) => ({ id: i, price: e.value, purchaseDate: I.dayKey(e.date) })), r).spent, "agrees with the headline");
});

test("rankBy can weigh groups: grams of coffee per grinder, largest first, shares of the grams", () => {
  const brews = [["ZP6", 15], ["ZP6", 15], ["ZP6", 15], ["DF64", 18], ["DF64", 18], ["Ode", 60], [null, 20]].map(([g, d]) => brew({ grinderName: g, doseG: d }));
  const byCount = I.rankBy(brews, (b) => b.grinderName);
  assert.deepEqual(byCount.rows.map((r) => [r.label, r.value]), [["ZP6", 3], ["DF64", 2], ["Ode", 1]]);
  const byGrams = I.rankBy(brews, (b) => b.grinderName, (b) => b.rating, 8, (b) => b.doseG ?? 0);
  assert.deepEqual(byGrams.rows.map((r) => [r.label, r.value, r.count]), [["Ode", 60, 1], ["ZP6", 45, 3], ["DF64", 36, 2]]);
  assert.equal(byGrams.total, 141);
  assert.equal(Math.round(byGrams.rows[0].share * 100), 43);
  assert.equal(byGrams.missing, 1);
});

test("a brew for several people counts each person's share of the coffee", () => {
  const r = { from: new Date(2026, 0, 1), to: new Date(2026, 0, 31) };
  const brews = [
    { brewedAt: "2026-01-10T08:00:00", doseG: 20, waterG: 320, rating: null, brewerName: null, grinderName: null, share: 0.5 },
    { brewedAt: "2026-01-11T08:00:00", doseG: 15, waterG: 250, rating: null, brewerName: null, grinderName: null },
  ];
  assert.equal(I.gramsOf(brews[0]), 10);
  assert.equal(I.kpis(brews, [], r).grams, 25);
  assert.equal(I.gramsEvents(brews)[0].value, 10);
});

test("Use coffee taps count as coffee used (dated), never as brews", () => {
  const r = { from: new Date(2026, 0, 1), to: new Date(2026, 0, 31) };
  const brews = [{ brewedAt: "2026-01-10T08:00:00", doseG: 20, waterG: 320, rating: 4, inventoryId: 1 }];
  const uses = [
    { usedAt: new Date(2026, 0, 12, 9).toISOString(), grams: 15, inventoryId: 1 },
    { usedAt: new Date(2026, 1, 3, 9).toISOString(), grams: 99, inventoryId: 1 }, // after the period
  ];
  const k = I.kpis(brews, [], r, uses);
  assert.deepEqual([k.brews, k.grams, k.brewGrams, k.avgRating], [1, 35, 20, 4]);
  assert.equal(I.kpis(brews, [], r).grams, 20, "without uses, as before");
  assert.equal(I.usesInRange(uses, r).length, 1);
  assert.equal(I.cumulative(I.gramsEvents(brews, uses), r).at(-1).total, 35, "the running total agrees with the headline");
  // By grams a tap adds to its bag's coffee, but the brew count stays the brews.
  const items = [{ bag: "A", g: 20, use: false }, { bag: "A", g: 15, use: true }, { bag: "B", g: 10, use: true }];
  const ranked = I.rankBy(items, (x) => x.bag, () => null, 8, (x) => x.g, (x) => (x.use ? 0 : 1));
  assert.deepEqual(ranked.rows.map((x) => [x.label, x.value, x.count]), [["A", 35, 1], ["B", 10, 0]]);
});

test("cost of your coffee: a cup is your share priced by its bag; taps count per day, not as cups; no price = left out", () => {
  const bags = new Map([
    [1, { id: 1, price: 18, amountG: 250 }], // $0.072 a gram
    [2, { id: 2, price: 20, amountG: null }], // no size: unpriced
  ]);
  const brews = [
    brew({ brewedAt: at(2026, 11, 23), doseG: 20, inventoryId: 1 }), // $1.44
    brew({ brewedAt: at(2026, 11, 24), doseG: 20, inventoryId: 1, share: 0.5 }), // made for two: $0.72 is yours, still your cup
    brew({ brewedAt: at(2026, 11, 24, 12), doseG: 18, inventoryId: 1, share: 0 }), // made for someone else: not your cup, nothing
    brew({ brewedAt: at(2026, 11, 24, 18), doseG: 15, inventoryId: 2 }), // no size
    brew({ brewedAt: at(2026, 11, 22), doseG: 15 }), // no bag
  ];
  const c = I.costPerCup(brews, bags);
  assert.deepEqual([c.priced, c.unpriced], [2, 2]);
  assert.ok(Math.abs(c.avg - (1.44 + 0.72) / 2) < 1e-9, String(c.avg));
  assert.equal(I.costPerCup([], bags).avg, null);
  const r = I.periodRange("7d", now);
  const uses = [{ usedAt: at(2026, 11, 24, 9), grams: 10, inventoryId: 1 }, { usedAt: at(2026, 11, 24, 10), grams: 5, inventoryId: null }];
  const t = I.costTimeline(brews, uses, bags, r, "day");
  assert.equal(t.buckets.length, 7);
  assert.deepEqual(t.buckets.map((b) => b.cost), [0, 0, 0, 0, 0, 1.44, 1.44], "Nov 24: $0.72 + a 10 g tap ($0.72); the brew made for someone else costs nothing");
  assert.equal(t.total, 2.88);
  assert.deepEqual([t.buckets.at(-1).unpricedG, t.buckets[4].unpricedG, t.unpricedG], [20, 15, 35], "no size, no bag, an untagged tap");
  assert.equal(I.pricePerGram({ price: 10, amountG: 0 }), null);
});

test("what guests had counts as coffee you used and paid for, never as your cup", () => {
  const withGuest = brew({ userId: 1, share: 0.5, usedShare: 1, doseG: 30, inventoryId: 1, rating: 4 }), onlyGuests = brew({ userId: 1, brewerDrank: false, share: 0, usedShare: 1, doseG: 20, inventoryId: 1 });
  const forSam = brew({ userId: 1, brewerDrank: false, share: 0, usedShare: 0, doseG: 18, inventoryId: 1 }), log = [withGuest, onlyGuests, forSam];
  const drank = I.cupsDrank(log, 1), used = I.coffeeBrews(log, 1), bags = new Map([[1, { id: 1, price: 25, amountG: 250 }]]), r = I.periodRange("7d", now);
  assert.deepEqual([drank, used], [[withGuest], [withGuest, onlyGuests]]);
  assert.equal(I.kpis(log, [], r, [], drank, used).grams, 50);
  assert.equal(I.costPerCup(drank, bags).avg, 1.5, "your half of 30 g at $0.10");
  assert.equal(I.costPerCup([{ ...drank[0], share: 0.5, usedShare: 1 }, { ...drank[0], share: 0, usedShare: 1 }], bags, true).avg, 3, "the household's cost per brew: full doses, guests' included");
  assert.equal(I.costTimeline(used, [], bags, r, "day").total, 5);
  assert.deepEqual(I.coffeeBrews(log, "household"), log);
});

test("made and drank follow the person whose log was loaded, even when every row has mine false", () => {
  const shared = brew({ userId: 1, mine: false, rating: 4, share: 0.5 });
  const madeForOthers = brew({ userId: 2, mine: false, brewerDrank: false, share: 0 });
  const ownCup = brew({ userId: 2, mine: false, brewerDrank: true, rating: 5, share: 1 });
  const legacy = brew({ userId: 2, mine: false });
  const log = [shared, madeForOthers, ownCup, legacy];
  assert.deepEqual(I.brewsMade(log, 2), [madeForOthers, ownCup, legacy]);
  assert.deepEqual(I.cupsDrank(log, 2), [shared, ownCup, legacy]);
  assert.deepEqual(I.cupsDrank([brew({ userId: 2, brewerDrank: 0 })], 2), []);
  const household = log.map((b) => ({ ...b, share: 1 }));
  assert.deepEqual(I.brewsMade(household, "household"), household);
  assert.deepEqual(I.cupsDrank(household, "household"), household);
  const k = I.kpis(I.brewsMade(log, 2), [], I.periodRange("7d", now),
    [{ usedAt: at(2026, 11, 24), grams: 5 }], I.cupsDrank(log, 2));
  assert.deepEqual([k.brews, k.grams, k.avgRating], [3, 43, 4.5]);
});

test("origins group by trimmed case, use the common spelling and keep structured blend membership", async () => {
  const { facetOptions, matchesFilters, NO_FILTERS } = await import("../dist/shared/filters.js");
  const { groupsOf } = await import("../dist/shared/taste.js");
  const items = [
    { id: 1, bag: { origin: " ETHIOPIA " } },
    { id: 2, bag: { origin: "Ethiopia" } },
    { id: 3, bag: { origin: "Kenya, Ethiopia", components: [{ origin: "Kenya" }, { origin: "Ethiopia" }, { origin: " ethiopia " }] } },
    { id: 4, bag: { origin: "Brazil, Costa Rica" } },
  ];
  const expanded = I.byValue(items, "origin");
  const rank = I.rankBy(expanded, (x) => x.value);
  assert.deepEqual(rank.rows.map((row) => [row.label, row.count, row.items.map((x) => x.src.id)]),
    [["Ethiopia", 3, [1, 2, 3]], ["Brazil, Costa Rica", 1, [4]], ["Kenya", 1, [3]]]);
  const origin = (x) => I.coffeeValues(x.bag, "origin");
  const facet = { id: "origin", get: origin };
  assert.deepEqual(facetOptions(items, [facet], [], "origin", NO_FILTERS, () => true),
    rank.rows.map((r) => ({ value: r.label, count: r.count })));
  assert.ok(matchesFilters(items[1], [facet], [], { picked: { origin: [" ETHIOPIA "] }, dates: {} }));
  const tags = { id: "tags", get: (x) => x };
  assert.deepEqual(facetOptions([[" Umami ", "umami"], ["umami"], ["umami"]], [tags], [], "tags", NO_FILTERS, () => true),
    [{ value: "umami", count: 3 }]);
  assert.deepEqual(groupsOf(items, origin).map((g) => [g.label, g.cups.length]), rank.rows.map((r) => [r.label, r.count]));
});

test("folded drill items repeat neither multi-origin brews nor Use coffee taps", () => {
  const items = [
    { id: 1, bag: { components: [{ origin: "Kenya" }, { origin: "Peru" }] }, grams: 24 },
    { id: 2, bag: { components: [{ origin: "Kenya" }, { origin: "Peru" }] }, grams: 6, use: true },
    { id: 3, bag: { origin: "Ethiopia" }, grams: 40 },
  ];
  const ranked = I.rankBy(I.byValue(items, "origin"), (x) => x.value, () => null, 2, (x) => x.grams, (x) => x.use ? 0 : 1, (x) => x.src);
  const other = ranked.rows.at(-1);
  assert.equal(other.other, 2);
  assert.equal(other.foldedValue, 60);
  assert.deepEqual(other.items.map((x) => x.src.id), [1, 2]);
  assert.equal(other.count, other.items.filter((x) => !x.use).length);
  assert.equal(other.value, other.items.reduce((sum, x) => sum + x.grams, 0));
});

test("Overview marks retain the exact members used in their summaries", () => {
  const r = I.periodRange("7d", now);
  const rated = brew({ brewedAt: at(2026, 11, 24, 8), inventoryId: 1, doseG: 20, waterG: 320, rating: 4, share: 0.5 });
  const unpriced = brew({ brewedAt: at(2026, 11, 24, 8), inventoryId: 2 });
  const outside = brew({ brewedAt: at(2026, 11, 17, 8), inventoryId: 1, rating: 4 });
  const brews = [rated, unpriced, outside];
  const uses = [{ usedAt: at(2026, 11, 24, 8), inventoryId: 1, grams: 6 }];
  const priced = { id: 1, price: 20, amountG: 200, purchaseDate: "2026-11-24" };
  for (const unit of ["day", "week", "month"]) {
    const bucket = I.timeline(brews, r, unit).at(-1);
    assert.equal(bucket.brews, bucket.items.length);
    assert.deepEqual(bucket.items, [rated, unpriced]);
    assert.deepEqual(bucket.ratedItems, [rated]);
    assert.equal(bucket.rated, bucket.ratedItems.length);
    const cost = I.costTimeline(brews, uses, new Map([[1, priced]]), r, unit).buckets.at(-1);
    assert.deepEqual(cost.items, [{ brew: rated }, { use: uses[0] }]);
    assert.equal(cost.cost, 1.6);
    assert.deepEqual(I.eventTimeline(I.spendEvents([priced]).events, r, unit).at(-1).items, [priced]);
  }
  assert.deepEqual(I.weekHours(I.inRange(brews, r))[1][8], [rated, unpriced]);
  assert.deepEqual(I.ratioCounts(I.inRange(brews, r))[6 - 1], [rated]);
  const stars = I.ratingCounts(I.inRange(brews, r)).find((x) => x.stars === 4);
  assert.equal(stars.count, stars.items.length);
  assert.deepEqual(stars.items, [rated]);
  assert.deepEqual(I.cumulative(I.gramsEvents(brews, uses), r).at(-1).items, [{ brew: rated }, { brew: unpriced }, { use: uses[0] }]);
});

test("rankBy: exact values (a nine-origin blend is 100% of its grams, not 101%), and every group in `all`", () => {
  const items = Array.from({ length: 9 }, (_, i) => ({ k: `O${i}`, g: 17.9 / 5 }));
  const r = I.rankBy(items, (x) => x.k, () => null, 8, (x) => x.g);
  assert.equal(r.rows.length, 8);
  assert.equal(r.all.length, 9);
  assert.ok(r.all.every((x) => x.value === 17.9 / 5 && !x.other));
  assert.equal(I.rankBy(items.slice(0, 8), (x) => x.k).rows.length, 8, "eight groups fold nothing");
  // As one shared cup of a nine-origin blend plus a Use coffee tap: every origin, and Other, covers all of its grams once.
  const src = [{ id: 1 }, { id: 2 }], both = [...items.map((x) => ({ ...x, src: src[0] })), ...items.map((x) => ({ k: x.k, g: 6, src: src[1] }))];
  const b = I.rankBy(both, (x) => x.k, () => null, 8, (x) => x.g, () => 1, (x) => x.src), once = 17.9 / 5 + 6;
  assert.deepEqual([...b.all, b.rows.at(-1)].map((x) => I.pct(x.value / once)), Array(10).fill("100%"));
  assert.equal(b.rows.at(-1).other, 2);
  assert.ok(Math.abs(b.rows.at(-1).foldedValue - 2 * once) < 1e-9);
});

test("pct: equal amounts read the same whatever way they were added up; a small share is <1%, none is 0%", () => {
  const total = 0.2 + 0.7 + 0.9 + 178.2;
  assert.equal(I.pct((0.2 + 0.7) / total), I.pct(0.9 / total));
  assert.deepEqual([0, 1e-12, 0.0049, 0.005, 1 / 3, 0.995, 1].map(I.pct), ["0%", "<1%", "<1%", "1%", "33%", "100%", "100%"]);
});

test("ringShares: slivers widen, but a long tail of them hardly shrinks the big slice", () => {
  const sum = (xs) => xs.reduce((a, b) => a + b, 0), least = 2 / (76 * 2 * Math.PI);
  const few = I.ringShares([500, ...Array(8).fill(15), 0.1], least);
  assert.ok(Math.abs(sum(few) - 1) < 1e-9);
  assert.ok(few.at(-1) > least * 0.98, "a lone sliver gets its full width");
  const many = I.ringShares([500, ...Array(111).fill(0.1)], least), real = 500 / 511.1;
  assert.ok(real - many[0] < 0.04, `the 98% slice is drawn at ${many[0]}`);
  assert.ok(many[1] > 0.1 / 511.1);
  assert.deepEqual(I.ringShares([1, 1, 0, 2], least), [0.25, 0.25, 0, 0.5], "nothing small: exact, and nothing stays nothing");
  assert.deepEqual(I.ringShares([0, 0], least), [0, 0]);
});
