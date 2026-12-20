// Insights → What affects your cups: the aggregation rules behind the taste charts.
import { test } from "node:test";
import assert from "node:assert/strict";

const T = await import("../dist/shared/taste.js");

let id = 0;
const cup = (o) => ({ id: ++id, brewedAt: new Date(2026, 9, 1 + (id % 28), 8).toISOString(), rating: null, sliders: {}, inventoryId: null, coffee: null, ...o });

test("weighting: by brew every cup counts, by coffee each coffee's mean counts once (the prototype's example)", () => {
  const cups = [
    ...Array.from({ length: 20 }, () => cup({ inventoryId: 1, rating: 5 })),
    cup({ inventoryId: 2, rating: 3 }), cup({ inventoryId: 2, rating: 3 }),
    cup({ inventoryId: 3, rating: 3 }), cup({ inventoryId: 3, rating: 3 }),
  ];
  const byBrew = T.summarize(cups, (b) => b.rating, "brew"), byCoffee = T.summarize(cups, (b) => b.rating, "coffee");
  assert.equal(byBrew.mean.toFixed(2), "4.67");
  assert.equal(byCoffee.mean.toFixed(2), "3.67");
  assert.equal(byCoffee.n, 24, "counts describe the cups underneath");
  assert.equal(byCoffee.coffees, 3);
  assert.deepEqual([byCoffee.q1, byCoffee.q3], [3, 4], "the range is over coffee means, the same unit as the mean");
});

test("roaster-note averages keep their precision and share one set of five-stop chart buckets", () => {
  const low = cup({ roasterNoteScore: 2.25, rating: 3, sliders: { extraction: 2 } });
  const high = cup({ roasterNoteScore: 4.5, rating: 4, sliders: { extraction: 3 } });
  const skipped = cup({ rating: 5, sliders: { extraction: 3 } });
  const cups = [low, high, skipped];
  const scale = "roaster-notes";
  assert.deepEqual(cups.map((b) => T.answerOf(b, scale)), [2.25, 4.5, null]);
  assert.equal(T.summarize(cups, (b) => T.answerOf(b, scale), "brew").mean, 3.375);
  assert.deepEqual(T.distributionOf(cups, scale), { counts: [0, 1, 0, 0, 1], n: 2, unanswered: 1 });
  assert.deepEqual(T.stopsOf(cups, scale, "brew")[4].cups, [high]);
  assert.deepEqual(T.compassGrid(cups, scale, "extraction").find((c) => c.x === 5 && c.y === 3).cups, [high]);
});

test("a coffee is its bag, else its name (case and accents aside); a cup with neither is never counted as a coffee", () => {
  assert.equal(T.coffeeKey(cup({ inventoryId: 7, coffee: "X" })), "bag:7");
  assert.equal(T.coffeeKey(cup({ coffee: " Café Lot " })), T.coffeeKey(cup({ coffee: "cafe lot" })));
  const lone = cup({});
  assert.equal(T.knownCoffee(lone), null);
  assert.equal(T.coffeeKey(lone), `cup:${lone.id}`, "…but by coffee it averages on its own");
  // The staging case: 8 bags and 8 cups without a coffee were "16 coffees".
  const cups = [...Array.from({ length: 8 }, (_, i) => cup({ inventoryId: i + 1, rating: 4 })), ...Array.from({ length: 8 }, () => cup({ rating: 2 }))];
  assert.equal(T.coffeesIn(cups), 8);
  assert.equal(T.noCoffee(cups), 8);
  const s = T.summarize(cups, (b) => b.rating, "coffee");
  assert.equal(s.coffees, 8); assert.equal(s.units, 16);
  assert.equal(s.mean, 3, "unrecorded cups count once each, never averaged together");
});

test("unanswered scales are left out of that scale only and counted, never read as the middle", () => {
  const cups = [cup({ sliders: { extraction: 1 } }), cup({ sliders: { extraction: 5 } }), cup({ sliders: { body: 2 } }), cup({ sliders: { extraction: 9 } })];
  const s = T.summarize(cups, (b) => T.answerOf(b, "extraction"), "brew");
  assert.equal(s.n, 2, "out-of-range and missing answers don't count");
  assert.equal(s.mean, 3);
  const d = T.distributionOf(cups, "extraction");
  assert.deepEqual(d.counts, [1, 0, 0, 0, 1]);
  assert.equal(d.unanswered, 2);
  assert.equal(T.answerOf(cups[0], "rating"), null);
});

test("comparisons: 4.5★+ vs the rest / vs all, and the interpolated quarters, with minimum sizes", () => {
  const ratings = [1, 2, 3, 3.5, 4, 4.5, 5, 5, 4.5];
  const cups = [...ratings.map((r) => cup({ rating: r })), cup({})];
  const rest = T.comparisonOf(cups, "high-rest");
  assert.equal(rest.ok, true);
  assert.deepEqual([rest.a.length, rest.b.length], [4, 5], "the rest = rated below 4.5★ (unrated cups aren't in either)");
  const all = T.comparisonOf(cups, "high-all");
  assert.equal(all.b.length, 10, "vs all cups includes unrated cups");
  const q = T.comparisonOf(cups, "quarters");
  assert.equal(q.ok, true);
  assert.deepEqual(q.a.map((b) => b.rating).sort(), [4.5, 4.5, 5, 5]);
  assert.deepEqual(q.b.map((b) => b.rating), [1, 2, 3]);
  assert.match(q.aLabel, /4\.5★\+/);
});

test("comparisons: too few rated cups, ratings that don't split, or a side too small → nothing to compare, with a reason", () => {
  const few = T.comparisonOf([4, 5, 5].map((r) => cup({ rating: r })), "high-rest");
  assert.equal(few.ok, false); assert.match(few.why, /8 rated cups/);
  const alike = T.comparisonOf(Array.from({ length: 10 }, () => cup({ rating: 4 })), "quarters");
  assert.equal(alike.ok, false); assert.match(alike.why, /too alike/);
  const allHigh = T.comparisonOf(Array.from({ length: 10 }, () => cup({ rating: 5 })), "high-all");
  assert.equal(allHigh.ok, false, "every rated cup is high: the same as all cups");
  const noneHigh = T.comparisonOf(Array.from({ length: 10 }, () => cup({ rating: 3 })), "high-rest");
  assert.equal(noneHigh.ok, false);
});

test("findings: a scale difference only from 0.5 stops, 10 answers and 3 coffees a side, the same way by cup and by coffee", () => {
  const mk = (n, rating, sweet, bags) => Array.from({ length: n }, (_, i) => cup({ rating, inventoryId: bags[i % bags.length], sliders: { sweetness: sweet, body: 3 } }));
  const cups = [...mk(12, 5, 4, [1, 2, 3]), ...mk(12, 3, 3, [4, 5, 6])];
  const g = T.comparisonOf(cups, "high-rest");
  const f = T.scaleFindings(g, ["sweetness", "body"], "brew");
  assert.equal(f.length, 1); assert.equal(f[0].scale, "sweetness"); assert.equal(f[0].diff, 1);
  // Too few cups on a side.
  assert.equal(T.scaleFindings(T.comparisonOf([...mk(12, 5, 4, [1, 2, 3]), ...mk(6, 3, 3, [4, 5, 6])], "high-rest"), ["sweetness"], "brew").length, 0);
  // Too few coffees on a side.
  assert.equal(T.scaleFindings(T.comparisonOf([...mk(12, 5, 4, [1, 2]), ...mk(12, 3, 3, [4, 5, 6])], "high-rest"), ["sweetness"], "brew").length, 0);
  // A small difference.
  assert.equal(T.scaleFindings(T.comparisonOf([...mk(12, 5, 3.4, [1, 2, 3]), ...mk(12, 3, 3, [4, 5, 6])].map((b) => ({ ...b, sliders: { sweetness: b.rating === 5 ? (b.id % 2 ? 4 : 3) : 3 } })), "high-rest"), ["sweetness"], "brew").length, 1, "4/3 mix = +0.5 is reported");
  // By cup one way, by coffee the other: one coffee with many sweet top cups, two with fewer, less sweet.
  const flip = [
    ...Array.from({ length: 10 }, () => cup({ rating: 5, inventoryId: 1, sliders: { sweetness: 5 } })),
    cup({ rating: 5, inventoryId: 2, sliders: { sweetness: 1 } }), cup({ rating: 5, inventoryId: 3, sliders: { sweetness: 1 } }),
    ...mk(12, 3, 3, [4, 5, 6]),
  ];
  const fl = T.comparisonOf(flip, "high-rest");
  assert.ok(T.summarize(fl.a, (b) => T.answerOf(b, "sweetness"), "brew").mean > 3.5 && T.summarize(fl.a, (b) => T.answerOf(b, "sweetness"), "coffee").mean < 3, "the setup disagrees by weighting");
  assert.equal(T.scaleFindings(fl, ["sweetness"], "brew").length, 0, "directions disagree: not reported");
  assert.equal(T.scaleFindings({ ...g, ok: false }, ["sweetness"], "brew").length, 0, "no comparison, no findings");
});

test("findings: scale pairs from |ρ| 0.3 over 40 cups; settings must agree within coffees", () => {
  const cups = Array.from({ length: 45 }, (_, i) => cup({ inventoryId: (i % 5) + 1, rating: 3 + (i % 5) / 2, doseG: 15 + (i % 5), sliders: { clarity: 1 + (i % 5), sweetness: 1 + (i % 5), body: 1 + (Math.floor(i / 5) % 5) } }));
  const p = T.pairFindings(cups, ["clarity", "sweetness", "body"]);
  assert.deepEqual(p.map((x) => [x.x, x.y]), [["clarity", "sweetness"]]);
  assert.equal(T.pairFindings(cups.slice(0, 39), ["clarity", "sweetness"]).length, 0, "under 40 pairs");
  // Dose tracks the rating only because each coffee has its own dose and rating: within a coffee nothing varies.
  const between = T.settingFindings(cups, [{ id: "dose", cups, x: (b) => b.doseG }]);
  assert.equal(between.length, 1); assert.equal(between[0].within, null, "no within-coffee variation to tell");
  // Within coffees the dose goes the other way: not reported.
  const against = Array.from({ length: 60 }, (_, i) => { const bag = i % 3, k = Math.floor(i / 3) % 4; return cup({ inventoryId: 10 + bag, rating: bag + 2 + (k % 2) * 0.5, doseG: 10 + bag * 10 - (k % 2) * 4 }); });
  assert.ok(T.spearman(against, (b) => b.doseG, (b) => b.rating).r > 0.3, "across coffees, dose and rating rise together");
  assert.equal(T.settingFindings(against, [{ id: "dose", cups: against, x: (b) => b.doseG }]).length, 0, "…within coffees they don't");
});

test("a rating axis starts at ½★ only when a value is below 1★", () => {
  assert.equal(T.ratingFloor([3, 4.5, null]), 1);
  assert.equal(T.ratingFloor([0.5, 4]), 0.5);
});

test("stops: the rating at each stop, empty stops stay empty", () => {
  const cups = [cup({ rating: 3, sliders: { extraction: 2 } }), cup({ rating: 5, sliders: { extraction: 3 } }), cup({ rating: 4, sliders: { extraction: 3 } }), cup({ sliders: { extraction: 3 } })];
  const s = T.stopsOf(cups, "extraction", "brew");
  assert.deepEqual(s.map((x) => x.rating.mean), [null, 3, 4.5, null, null]);
  assert.equal(s[2].cups.length, 3, "an unrated cup is still at its stop");
  assert.equal(s[2].rating.n, 2, "…but only rated cups make its average");
});

test("groups: a list value puts the cup in each group; blank values make no group", () => {
  const cups = [cup({ v: ["Bourbon", "Caturra"] }), cup({ v: ["bourbon"] }), cup({ v: [] }), cup({ v: null })];
  const g = T.groupsOf(cups, (b) => b.v);
  assert.deepEqual(g.map((x) => [x.label, x.cups.length]), [["Bourbon", 2], ["Caturra", 1]]);
});

test("centred: each cup against its own coffee's average over the cups given; one-answer coffees and unrecorded cups left out", () => {
  const cups = [cup({ inventoryId: 1, rating: 3 }), cup({ inventoryId: 1, rating: 5 }), cup({ inventoryId: 2, rating: 4 }), cup({ rating: 2 }), cup({ rating: 4 })];
  const c = T.centredBy(cups, "rating");
  assert.deepEqual([...c.values()], [-1, 1]);
  assert.equal(c.has(cups[2].id), false);
  assert.equal(c.has(cups[3].id), false, "two unrecorded cups are not one coffee");
  // Filters change the baseline: drop the 3★ cup and the 5★ cup has no other cup of its coffee to compare with.
  assert.equal(T.centredBy(cups.slice(1), "rating").size, 0);
});

test("Spearman: tied ranks, a minimum of 25 pairs, nothing for a constant side", () => {
  assert.deepEqual(T.ranks([10, 20, 20, 30]), [1, 2.5, 2.5, 4]);
  const rising = Array.from({ length: 30 }, (_, i) => ({ x: i, y: i * 2 + (i % 3) }));
  assert.equal(T.spearman(rising, (t) => t.x, (t) => t.y).r > 0.95, true);
  assert.equal(T.spearman(rising, (t) => t.x, (t) => -t.y).r < -0.95, true);
  assert.equal(T.spearman(rising.slice(0, 24), (t) => t.x, (t) => t.y).r, null, "under 25 pairs");
  assert.equal(T.spearman(rising, (t) => t.x, () => 3).r, null, "a side that never varies");
  const gaps = rising.map((t, i) => ({ ...t, y: i % 2 ? null : t.y }));
  assert.equal(T.spearman(gaps, (t) => t.x, (t) => t.y).n, 15, "pairwise complete only");
});

test("compass grid: 25 cells, rating summaries only with 5+ rated cups", () => {
  const cups = [
    ...Array.from({ length: 5 }, (_, i) => cup({ rating: i < 2 ? 5 : 4, sliders: { extraction: 3, strength: 3 } })),
    cup({ rating: 2, sliders: { extraction: 1, strength: 5 } }),
  ];
  const g = T.compassGrid(cups, "extraction", "strength");
  assert.equal(g.length, 25);
  const mid = g.find((c) => c.x === 3 && c.y === 3), corner = g.find((c) => c.x === 1 && c.y === 5);
  assert.equal(mid.meanRating, 4.4); assert.equal(mid.highShare, 0.4);
  assert.equal(corner.cups.length, 1); assert.equal(corner.meanRating, null, "one cup: counted, not summarised");
  assert.equal(g[0].y, 5, "rows run from the top (5) down");
});

test("over time: every period from the first cup to the last, gaps stay empty", () => {
  const at = (m, d) => new Date(2026, m - 1, d, 9).toISOString();
  const cups = [cup({ brewedAt: at(1, 10), rating: 4 }), cup({ brewedAt: at(3, 2), rating: 5 }), cup({ brewedAt: at(3, 20), rating: 3 })];
  const m = T.overTime(cups, "rating", "month", "brew");
  assert.deepEqual(m.map((x) => [x.key, x.s.mean]), [["2026-01", 4], ["2026-02", null], ["2026-03", 4]]);
  assert.deepEqual(T.overTime(cups, "rating", "quarter", "brew").map((x) => x.key), ["2026-Q1"]);
  const w = T.overTime(cups, "rating", "week", "brew");
  assert.equal(w[0].key, "2026-01-05", "weeks start on Monday");
  assert.equal(w.at(-1).key, "2026-03-16");
  assert.equal(w.filter((x) => x.s.mean != null).length, 3);
});
