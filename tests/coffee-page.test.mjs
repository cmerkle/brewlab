// A coffee's page: ages at a brew, open days (frozen time left out), the window widened by your ratings, the
// timeline, the pace; bag fields producer / elevation / variety; taste sliders on brews; "What moves your ratings".
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-coffee-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { openAge, agesAt, ratedWindow, effectiveWindow, bagTimeline, pace, openDaysLeft, DEFAULT_FRESHNESS } = await import("../dist/shared/coffee.js");
const { varietiesOf, BAG_FACETS } = await import("../dist/shared/stash.js");
const { ratingDrivers } = await import("../dist/shared/insights.js");
const { importFromProductText } = await import("../dist/server/imports.js");

const LEVELS = [{ id: "light", label: "Light", aliases: [], rest: 14, peakEnd: 45 }, { id: "medium", label: "Medium", aliases: [], rest: 7, peakEnd: 30 }];
const local = (d, h = 12) => new Date(`${d}T${String(h).padStart(2, "0")}:00:00`);

test("open days leave out frozen time after opening", () => {
  assert.equal(openAge(null), null);
  assert.equal(openAge("2026-11-10", [], local("2026-11-09")), null, "not opened yet");
  assert.equal(Math.round(openAge("2026-11-10", [], local("2026-11-20", 0))), 10);
  const frozen = [{ from: local("2026-11-12", 0).toISOString(), to: local("2026-11-17", 0).toISOString() }];
  assert.equal(Math.round(openAge("2026-11-10", frozen, local("2026-11-20", 0))), 5);
  const bag = { roastDate: "2026-11-01", openedDate: "2026-11-10", frozenPeriods: frozen };
  const a = agesAt(bag, local("2026-11-20", 0));
  assert.deepEqual([Math.round(a.day), Math.round(a.open)], [14, 5], "days off roast also leave the freeze out");
  assert.equal(openDaysLeft(30, 5), 25);
  assert.equal(openDaysLeft(null, 5), null);
});

test("a window is widened (never narrowed) to include brews rated well", () => {
  const base = { rest: 14, peakEnd: 45 };
  assert.deepEqual(ratedWindow(base, [{ day: 20, rating: 2 }], 4), { ...base, earlier: null, later: null });
  const w = ratedWindow(base, [{ day: 9.6, rating: 4 }, { day: 11, rating: 5 }, { day: 60.2, rating: 4.5 }, { day: 70, rating: 3.5 }], 4);
  // Whole days, the ones the page names: a cup on day 60.2 is "day 60", and the window runs through day 60.
  assert.deepEqual([w.rest, w.peakEnd, w.earlier.day, w.later.day], [9, 60, 9.6, 60.2]);

  const brews = [{ id: 1, inventoryId: 7, brewedAt: local("2026-12-20").toISOString(), rating: 5 }, { id: 2, inventoryId: 8, brewedAt: local("2026-12-30").toISOString(), rating: 5 }];
  const bag = { id: 7, roastDate: "2026-11-01", openedDate: "2026-11-05", roastLevel: "Light", restWindow: null };
  assert.equal(DEFAULT_FRESHNESS.fromRatings, false, "widening from ratings is off by default");
  const on = { ...DEFAULT_FRESHNESS, fromRatings: true };
  const e = effectiveWindow(bag, brews, LEVELS, {}, on);
  assert.equal(e.peakEnd, 49, "day 49.5 → through day 49; the other bag's brew doesn't count");
  assert.deepEqual(e.base, { rest: 14, peakEnd: 45 });
  assert.equal(effectiveWindow(bag, brews, LEVELS, {}, DEFAULT_FRESHNESS).peakEnd, 45, "off (the default): the level's window");
  assert.equal(effectiveWindow(bag, brews, LEVELS, { light: { rest: 10, peakEnd: 60 } }, on).peakEnd, 60, "your override already covers it");
  const own = effectiveWindow({ ...bag, restWindow: { rest: 5, peakEnd: 20 } }, brews, LEVELS, {}, DEFAULT_FRESHNESS);
  assert.deepEqual([own.rest, own.peakEnd, own.own], [5, 20, true], "a bag's own window is left as it is");
});

test("timeline: every dated event, oldest first; a date before that day's brews, finished after them", () => {
  const ev = bagTimeline(
    { roastDate: "2026-11-01", purchaseDate: "2026-11-03", openedDate: "2026-11-05", finishedDate: "2026-11-20",
      frozenPeriods: [{ from: local("2026-11-08").toISOString(), to: local("2026-11-10").toISOString() }] },
    [{ id: 2, brewedAt: local("2026-11-20", 8).toISOString(), rating: 4, recipeName: "R" }, { id: 1, brewedAt: local("2026-11-05", 9).toISOString(), rating: null }],
    [{ usedAt: local("2026-11-12").toISOString(), grams: 15 }],
  );
  assert.deepEqual(ev.map((e) => e.kind), ["roasted", "bought", "opened", "brew", "frozen", "thawed", "use", "brew", "finished"]);
  assert.equal(ev[3].brewId, 1);
});

test("pace: grams a day since opening, and when it runs out", () => {
  assert.equal(pace(200, 0, 10), null, "nothing used yet");
  assert.equal(pace(200, 100, 0.5), null, "opened today");
  const p = pace(200, 100, 10, local("2026-12-01"));
  assert.equal(p.perDay, 10);
  assert.equal(p.emptyOn, "2026-12-21");
});

test("varieties are a list for filters and the ratings card", () => {
  assert.deepEqual(varietiesOf("Caturra, Castillo & Colombia / caturra"), ["Caturra", "Castillo", "Colombia"]);
  assert.deepEqual(varietiesOf(null), []);
  assert.deepEqual(BAG_FACETS.find((f) => f.id === "variety").get({ variety: "SL28 and SL34" }), ["SL28", "SL34"]);
});

test("what moves your ratings: each value's average against yours; most-rated values per group", () => {
  const items = [
    { r: 5, p: "Washed", v: ["A", "B"] }, { r: 4, p: "Washed", v: ["A"] }, { r: 2, p: "Natural", v: ["B"] }, { r: null, p: "Honey", v: [] }, { r: 3, p: "Natural", v: [] },
  ];
  const out = ratingDrivers(items, (x) => x.r, [{ id: "process", label: "Process", get: (x) => x.p }, { id: "variety", label: "Variety", get: (x) => x.v }, { id: "one", label: "One", get: () => "x" }]);
  assert.equal(out.overall, 3.5);
  assert.equal(out.rated, 4);
  const proc = out.dims.find((d) => d.id === "process").rows;
  assert.deepEqual(proc.map((r) => [r.label, r.avg, r.diff, r.n]), [["Washed", 4.5, 1, 2], ["Natural", 2.5, -1, 2]], "unrated Honey left out");
  assert.deepEqual(out.dims.find((d) => d.id === "variety").rows.map((r) => [r.label, r.avg]), [["A", 4.5], ["B", 3.5]]);
  assert.ok(!out.dims.some((d) => d.id === "one"), "a group with one value says nothing");
  assert.deepEqual(ratingDrivers([{ r: null }], (x) => x.r, []), { overall: null, rated: 0, dims: [] });
});

test("product text: variety, producer and elevation fill their own fields; region stays in the notes", () => {
  const r = importFromProductText("Coffee: Example Lot\nOrigin: Colombia\nRegion: Huila\nProducer: Finca Example\nVariety: Pink Bourbon\nAltitude: 1,900 masl\nProcess: Washed");
  assert.ok(r.found);
  assert.equal(r.draft.variety, "Pink Bourbon");
  assert.equal(r.draft.producer, "Finca Example");
  assert.equal(r.draft.elevation, "1,900 masl");
  assert.equal(r.draft.details, "Region: Huila");
});

test("API: bag fields, brew sliders (each drinker's own), the freshness setting", async () => {
  const db = openDb(path.join(tmp, "brewlab.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  try {
    let r = await call("POST", "/api/inventory", { name: "Fields Test", variety: "Gesha", producer: "Example Farm", elevationLow: 1700 });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.variety, r.body.producer, r.body.elevationLow, r.body.elevationHigh], ["Gesha", "Example Farm", 1700, null]);
    r = await call("PUT", `/api/inventory/${r.body.id}`, { variety: null });
    assert.deepEqual([r.body.variety, r.body.producer], [null, "Example Farm"], "an edit changes only what's sent");
    assert.equal((await call("POST", "/api/inventory", { name: "Too long", elevation: "x".repeat(101) })).status, 400);

    r = await call("POST", "/api/brews", { doseG: 15, waterG: 250, sliders: { acidity: 4, body: 2 } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.sliders, { acidity: 4, body: 2 });
    const id = r.body.id;
    for (const bad of [{ acidity: 6 }, { acidity: 2.5 }, { "Not An Id": 3 }]) assert.equal((await call("PUT", `/api/brews/${id}`, { sliders: bad })).status, 400, JSON.stringify(bad));
    r = await call("PUT", `/api/brews/${id}`, { sliders: { clarity: 5 } });
    assert.deepEqual(r.body.sliders, { clarity: 5 });
    r = await call("PUT", `/api/brews/${id}`, { rating: 4 });
    assert.deepEqual(r.body.sliders, { clarity: 5 }, "kept when not sent");
    // A stored value that isn't a whole 1–5 is never served.
    db.prepare("UPDATE brews SET sliders=? WHERE id=?").run(JSON.stringify({ clarity: 5, body: 9, x: "y" }), id);
    assert.deepEqual((await call("GET", "/api/brews")).body.find((b) => b.id === id).sliders, { clarity: 5 });

    const s = (await call("GET", "/api/setup")).body.settings ?? (await call("GET", "/api/settings")).body;
    assert.deepEqual(s.freshness, DEFAULT_FRESHNESS);
    r = await call("PUT", "/api/settings", { freshness: { openDays: null, fromRatings: false, goodRating: 4.5 } });
    assert.equal(r.status, 200);
    assert.equal((await call("PUT", "/api/settings", { freshness: { openDays: 0, fromRatings: true, goodRating: 4 } })).status, 400);
    assert.equal((await call("PUT", "/api/settings", { freshness: { openDays: 30, fromRatings: true, goodRating: 4.2 } })).status, 400);
  } finally {
    server.close();
    db.close();
  }
});

test("dialing in: a number group keeps its values in order (grind per grinder), not best first", () => {
  const brews = [
    { r: 3, g: "B", s: 20, t: 96 }, { r: 5, g: "A", s: 12, t: 92 }, { r: 4, g: "A", s: 10, t: 92 }, { r: 2, g: "A", s: 14, t: 99 },
  ];
  const out = ratingDrivers(brews, (x) => x.r, [
    { id: "grind", label: "Grind", get: (x) => `${x.g} ${x.s}`, order: (x) => [x.g, x.s] },
    { id: "temp", label: "Temperature", get: (x) => `${x.t}°C`, order: (x) => [x.t] },
  ]);
  assert.deepEqual(out.dims.find((d) => d.id === "grind").rows.map((r) => r.label), ["A 10", "A 12", "A 14", "B 20"]);
  assert.deepEqual(out.dims.find((d) => d.id === "temp").rows.map((r) => [r.label, r.avg]), [["92°C", 4.5], ["96°C", 3], ["99°C", 2]]);
});

test("scales: words for each stop, dial-in answers point to causes like the words do", async () => {
  const { stepWord, offTarget, leansOf, adviseFromRules } = await import("../dist/shared/suggest.js");
  const { loadBrewVocab } = await import("../dist/server/catalog.js");
  const { vocab, error } = loadBrewVocab(undefined, true);
  assert.equal(error, null);
  const ext = vocab.sliders.find((d) => d.id === "extraction"), clar = vocab.sliders.find((d) => d.id === "clarity");
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => stepWord(ext, n)), ["very sour", "a bit sour", "balanced", "a bit bitter", "very bitter"]);
  assert.deepEqual([1, 3, 5].map((n) => stepWord(clar, n)), ["muddy", "between muddy and clean", "clean"]);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => stepWord(vocab.sliders.find((d) => d.id === "sweetness"), n)), ["not sweet", "leaning not sweet", "between not sweet and sweet", "leaning sweet", "sweet"]);
  assert.deepEqual(offTarget(ext, 2), { by: 1, leans: ["under"] });
  assert.deepEqual(offTarget(clar, 5), { by: 0, leans: [] });
  assert.deepEqual(offTarget(vocab.sliders.find((d) => d.id === "acidity"), 1), { by: 0, leans: [] }, "flavour scales point nowhere");
  assert.deepEqual(leansOf({ tasteTags: [], processTags: [], sliders: [{ extraction: 1, strength: 3 }] }, vocab).map((l) => l.lean), ["under"]);
  assert.deepEqual(leansOf({ tasteTags: [], processTags: [], sliders: [{ extraction: 2 }, { extraction: 5 }] }, vocab).map((l) => l.lean), ["uneven"], "sour for one drinker and bitter for another");
  const a = adviseFromRules({ ratings: [3], tasteTags: [], processTags: [], sliders: [{ extraction: 2 }], doseG: 15, waterG: 250, tempC: 93, grindSetting: 20, method: null, grinder: null }, vocab);
  assert.equal(a.diagnosis, "under");
  assert.deepEqual(a.changes.map((c) => c.kind), ["grind"], "extraction guides one trial even when the brew method is unknown");
  assert.ok(!vocab.sliders.find((d) => d.id === "bitterness").kind || vocab.sliders.find((d) => d.id === "bitterness").retired, "bitterness is retired");
});

test("dialing in: best cup, what changed, the compass, a setting's strip", async () => {
  const { bestCup, dialSteps, compassPoints, settingStrip, ratioOf } = await import("../dist/shared/dialin.js");
  const cup = (i, o) => ({ id: i, brewedAt: `2026-12-0${i}T08:00:00Z`, rating: 4, doseG: 15, waterG: 240, tempC: 94, grinderId: "g", grinderName: "Example Grinder", grindSetting: 24, brewerName: "Example Brewer", recipeName: "Example Recipe", waterName: null, ...o });
  const brews = [cup(1, { rating: 3.5 }), cup(2, { rating: 4, waterG: 255 }), cup(3, { rating: 4.5, waterG: 255, grindSetting: 25 }), cup(4, { rating: 4.5, waterG: 255, grindSetting: 25 }), cup(5, { rating: null, tempC: 90 })];
  assert.equal(ratioOf(brews[1]), 17);
  const best = bestCup(brews);
  assert.equal(best.brew.id, 4, "the latest of the best");
  assert.deepEqual([best.same, best.avg], [2, 4.5]);
  const fmt = { grind: (_b, n) => `${n} clicks`, temp: (c) => `${c}°C` };
  const steps = dialSteps(brews, fmt);
  assert.deepEqual(steps.map((s) => [s.n, s.changes.map((c) => c.text), s.delta]), [[1, [], null], [2, ["Ratio 1:16 → 1:17"], 0.5], [3, ["Grind 24 → 25 clicks"], 0.5], [4, [], 0]]);
  const other = dialSteps([cup(1, {}), cup(2, { grinderId: "h", grinderName: "Other Grinder", grindSetting: 5, tempC: 96 })], fmt)[1].changes.map((c) => c.text);
  assert.deepEqual(other, ["Grinder → Other Grinder at 5 clicks", "Water 94 → 96°C"]);
  const pts = compassPoints([cup(2, { sliders: { extraction: 2, strength: 3, clarity: 1 } }), cup(1, { sliders: { extraction: 4, strength: 5 } }), cup(3, { sliders: { extraction: 3 } })]);
  assert.deepEqual(pts.map((p) => [p.n, p.brew.id, p.x, p.y, p.ring]), [[1, 1, 1, 2, null], [2, 2, -1, 0, 1]]);
  const s = settingStrip(brews, (b) => b.grindSetting);
  assert.equal(s.points.length, 4, "rated cups only");
  assert.equal(s.best, 25);
  assert.equal(settingStrip(brews.slice(0, 2), (b) => b.grindSetting).best, null, "one value: nothing to compare");
  const lone = [cup(1, { rating: 3.5 }), cup(2, { rating: 4 }), cup(3, { rating: 5, grindSetting: 26 })];
  assert.equal(settingStrip(lone, (b) => b.grindSetting).best, 24, "a value with one 5★ cup isn't best over one with two cups");
  assert.equal(settingStrip([cup(1, {}), cup(2, { grindSetting: 26 })], (b) => b.grindSetting).best, null, "one cup per value: too few to tell");
});

test("dialing in: a grind or temperature that reads the same isn't a change", async () => {
  const { changesBetween } = await import("../dist/shared/dialin.js");
  const cup = (o) => ({ id: 1, brewedAt: "2026-12-01T08:00:00Z", rating: 4, doseG: 15, waterG: 240, tempC: 94, grinderId: "g", grinderName: "Example Grinder", grindSetting: 7, brewerName: null, recipeName: null, waterName: null, ...o });
  const fmt = { grind: (_b, n) => `${Math.round(n)} clicks`, temp: (c) => `${Math.round(c * 1.8 + 32)}°F` };
  assert.deepEqual(changesBetween(cup({ grindSetting: 6.9, tempC: 94 }), cup({ grindSetting: 7.1, tempC: 94.1 }), fmt), []);
  assert.deepEqual(changesBetween(cup({}), cup({ grindSetting: 8 }), fmt).map((c) => c.text), ["Grind 7 → 8 clicks"]);
});

test("coffee page stats: used, cups left, cost per cup, last brewed, usual recipe", async () => {
  const { bagStats } = await import("../dist/shared/coffee.js");
  const bag = { price: 20, amountG: 250, remainingG: 160, status: "open" };
  const brews = [
    { doseG: 15, brewedAt: "2026-12-01T08:00:00Z", recipeName: "Example Recipe" },
    { doseG: 15, share: 0.5, brewedAt: "2026-12-03T08:00:00Z", recipeName: "Example Recipe" },
    { doseG: 20, brewedAt: "2026-12-02T08:00:00Z", recipeName: "Other Recipe" },
  ];
  const s = bagStats(bag, brews, [{ grams: 10 }]);
  assert.equal(s.usedG, 15 + 7.5 + 20 + 10);
  assert.equal(s.cups, 3);
  assert.equal(s.usualDose, 15, "the median dose");
  assert.equal(s.cupsLeft, 10);
  assert.equal(s.costPerCup.toFixed(2), "1.20");
  assert.equal(s.lastBrewed, "2026-12-03T08:00:00Z");
  assert.deepEqual(s.usualRecipe, { name: "Example Recipe", n: 2 });
  const none = bagStats({ price: null, amountG: null, remainingG: null, status: "finished" }, [], []);
  assert.deepEqual([none.usualDose, none.cupsLeft, none.costPerCup, none.lastBrewed, none.usualRecipe], [null, null, null, null, null]);
});

test("dialing in: settings that can't exist on the dial are left out, never rewritten", async () => {
  const { onDial } = await import("../dist/shared/dialin.js");
  const ode = { grindRanges: { min: 1, max: 11, step: 1 / 3 } };
  assert.ok(onDial(16 / 3, ode) && onDial(5, ode) && onDial(5.67, ode) && onDial(11, ode));
  assert.ok(!onDial(5.5, ode), "not a third");
  assert.ok(!onDial(100, ode), "off the dial");
  assert.ok(!onDial(0.5, ode), "below the dial");
  assert.ok(onDial(4.8, { grindRanges: { min: 0, max: 120 } }), "a clicks grinder takes any value inside");
  assert.ok(onDial(42, null), "unknown grinder: kept");
});

test("dialing in: outcomes, scatter points, group averages and filters", async () => {
  const { outcomesOf, outcomeOf, scatterOf, bestGroup, applyFilter, comparableTo, filterOptions, ANY } = await import("../dist/shared/dialin.js");
  const outs = outcomesOf([{ id: "extraction", low: "Sour", high: "Bitter", middle: "Balanced" }, { id: "aroma", label: "Aroma intensity", low: "Faint", high: "Pronounced", middle: "Moderate", named: true }, { id: "bitterness", low: "Not bitter", high: "Bitter", retired: true }]);
  assert.deepEqual(outs.map((o) => o.label), ["Overall rating", "Sour / Bitter", "Aroma intensity"], "retired scales aren't offered and aroma uses its scale name");
  const cup = (id, o) => ({ id, brewedAt: `2026-01-0${id}T08:00:00Z`, rating: 4, doseG: 15, waterG: 250, tempC: 94, grinderId: "g1", grinderName: "G1", grindSetting: 20, brewerId: "v60", brewerName: "V60", recipeName: "R", recipeId: 1, waterId: null, waterName: null, sliders: {}, ...o });
  const brews = [cup(1, { grindSetting: 18, rating: 3, sliders: { extraction: 2 } }), cup(2, { grindSetting: 20, rating: 4.5, sliders: { extraction: 3 } }), cup(3, { grindSetting: 20, rating: 3.5 }),
    cup(4, { grindSetting: null, rating: 5 }), cup(5, { grindSetting: 22, rating: null, brewerId: "kalita", brewerName: "Kalita" })];
  assert.equal(outcomeOf(brews[2], "extraction"), null, "an unanswered scale is not a neutral 3");
  const r = scatterOf(brews, (b) => b.grindSetting, "rating");
  assert.equal(r.points.length, 3);
  assert.deepEqual(r.groups, [{ x: 20, n: 2, avg: 4 }], "an average only where 2+ cups share a setting");
  assert.equal(r.noOutcome, 1); assert.equal(r.noSetting, 1);
  const e = scatterOf(brews, (b) => b.grindSetting, "extraction");
  assert.equal(e.points.length, 2); assert.equal(e.noOutcome, 3, "cups without the answer are counted as left out");
  assert.equal(bestGroup(r.groups).x, 20); assert.equal(bestGroup([]), null);
  assert.equal(applyFilter(brews, ANY).length, 5);
  const like = comparableTo(brews[0]);
  assert.equal(like.grinder, "g1", "same gear: brewer and grinder");
  assert.equal(like.recipe, null, "recipe varies"); assert.equal(like.water, null, "water varies");
  assert.deepEqual(applyFilter(brews, like).map((b) => b.id), [1, 2, 3, 4]);
  const more = [...brews, cup(6, { grinderId: "g2", grinderName: "G2" }), cup(7, { recipeName: "Other", recipeId: 2, waterId: 3, waterName: "W" })];
  assert.deepEqual(applyFilter(more, like).map((b) => b.id), [1, 2, 3, 4, 7], "another grinder is left out; another recipe or water is kept");
  assert.deepEqual(filterOptions(brews, "brewer").map((o) => [o.label, o.n]), [["V60", 4], ["Kalita", 1]]);
  assert.equal(filterOptions(brews, "water")[0].label, "No water recipe");
});

test("dialing in: next cup repeats the best, goes back to it, or adjusts; flags several changes at once", async () => {
  const { nextCup } = await import("../dist/shared/dialin.js");
  const fmt = { grind: (_b, n) => `${n} clicks`, temp: (c) => `${c}°C` };
  const cup = (id, o) => ({ id, brewedAt: `2026-01-${String(id).padStart(2, "0")}T08:00:00Z`, rating: 4, doseG: 15, waterG: 250, tempC: 94, grinderId: "g1", grinderName: "G1", grindSetting: 20, brewerId: "v60", brewerName: "V60", recipeName: "R", recipeId: 1, waterId: null, waterName: null, ...o });
  assert.equal(nextCup([], fmt, 4), null);
  let n = nextCup([cup(1, { rating: 3 }), cup(2, { rating: 4.5, grindSetting: 22 }), cup(3, { rating: 4.5, grindSetting: 22 })], fmt, 4);
  assert.equal(n.kind, "repeat"); assert.equal(n.support, 2); assert.equal(n.avg, 4.5);
  n = nextCup([cup(1, { rating: 4.5, grindSetting: 22 }), cup(2, { rating: 3, grindSetting: 24, tempC: 90 })], fmt, 4);
  assert.equal(n.kind, "back"); assert.equal(n.target.id, 1);
  assert.deepEqual(n.back.map((c) => c.field), ["grind", "temp"]);
  assert.deepEqual(n.multi.map((c) => c.field), ["grind", "temp"], "two things changed at once");
  // A better cup with exactly the latest's settings: the settings weren't the difference.
  n = nextCup([cup(1, { rating: 3 }), cup(2, { rating: 5, grindSetting: 22 }), cup(3, { rating: 3, grindSetting: 22 })], fmt, 4);
  assert.equal(n.kind, "same"); assert.equal(n.target.id, 2); assert.equal(n.support, 2); assert.equal(n.avg, 4); assert.deepEqual(n.back, []);
  n = nextCup([cup(1, { rating: 3 }), cup(2, { rating: 3.5, grindSetting: 21 })], fmt, 4);
  assert.equal(n.kind, "adjust"); assert.equal(n.multi.length, 0, "one change is fine");
  // A better cup on another brewer doesn't count against this setup.
  n = nextCup([cup(1, { rating: 5, brewerId: "kalita", brewerName: "Kalita" }), cup(2, { rating: 3 }), cup(3, { rating: 3.5, grindSetting: 21 })], fmt, 4);
  assert.equal(n.kind, "adjust"); assert.ok(n.comparable); assert.equal(n.pool, 2);
});

test("dialing in: compare picks the most comparable previous cup and the best earlier one", async () => {
  const { comparePair } = await import("../dist/shared/dialin.js");
  const cup = (id, o) => ({ id, brewedAt: `2026-01-${String(id).padStart(2, "0")}T08:00:00Z`, rating: 4, doseG: 15, waterG: 250, tempC: 94, grinderId: "g1", grinderName: "G1", grindSetting: 20, brewerId: "v60", brewerName: "V60", recipeName: "R", recipeId: 1, waterId: null, waterName: null, ...o });
  const brews = [cup(1, { rating: 4.5 }), cup(2, { rating: 3 }), cup(3, { brewerId: "kalita", brewerName: "Kalita", rating: 5 }), cup(4, { rating: 3.5 })];
  assert.equal(comparePair(brews.slice(0, 1), "previous"), null);
  let p = comparePair(brews, "previous");
  assert.equal(p.latest.id, 4); assert.equal(p.other.id, 2, "skips the Kalita cup in between"); assert.ok(p.comparable);
  p = comparePair(brews, "best");
  assert.equal(p.other.id, 1, "the best like it, not the 5★ on another brewer");
  p = comparePair([cup(1, { brewerId: "kalita", brewerName: "Kalita" }), cup(2, {})], "previous");
  assert.equal(p.other.id, 1); assert.equal(p.comparable, false);
});

test("trend line: a point per value when few, else up to six groups that never split a value", async () => {
  const { trendOf } = await import("../dist/shared/dialin.js");
  const few = [{ x: 1, y: 3 }, { x: 1, y: 5 }, { x: 2, y: 4 }];
  assert.deepEqual(trendOf(few).map((t) => [t.x, t.avg, t.n]), [[1, 4, 2], [2, 4, 1]]);
  assert.deepEqual(trendOf([{ x: 1, y: 3 }]), [], "one point = no line");
  const many = Array.from({ length: 60 }, (_, i) => ({ x: i, y: i < 30 ? 3 : 5 }));
  const t = trendOf(many);
  assert.equal(t.length, 6);
  assert.deepEqual(t.map((g) => g.n), [10, 10, 10, 10, 10, 10]);
  assert.equal(t[0].avg, 3); assert.equal(t[5].avg, 5);
  const tied = Array.from({ length: 30 }, (_, i) => ({ x: i < 20 ? 0 : i, y: 4 }));
  assert.ok(trendOf(tied).filter((g) => g.lo <= 0 && g.hi >= 0).length === 1, "the shared value stays in one group");
  assert.deepEqual(trendOf(Array.from({ length: 9 }, (_, i) => ({ x: i, y: 4 }))), [], "too few cups to group");
});

test("Notes you found: the latest score breaks ties by brew id", async () => {
  const { roasterNoteSummary } = await import("../dist/shared/roaster-notes.js");
  const at = "2026-11-01T08:00:00.000Z";
  const [row] = roasterNoteSummary([{ id: 9, brewedAt: at, roasterNoteScores: [{ note: "plum", score: 5 }] }, { id: 3, brewedAt: at, roasterNoteScores: [{ note: "plum", score: 1 }] }]);
  assert.deepEqual([row.latest, row.mean, row.n], [5, 3, 2]);
});

test("a shared pot isn't one cup: cost per cup and cups left go by your share, as Insights does", async () => {
  const { bagStats } = await import("../dist/shared/coffee.js");
  const bag = { price: 14, amountG: 500, remainingG: 440, status: "open" }, pot = { doseG: 60, share: 0.5, brewedAt: "2026-12-01T08:00:00Z", recipeName: null };
  const s = bagStats(bag, [pot], []);
  assert.deepEqual([s.usualDose, s.serving, s.cupsLeft, s.costPerCup.toFixed(2)], [60, 30, 14, "0.84"]);
  const others = bagStats(bag, [{ ...pot, share: 0, usedShare: 1 }], []);
  assert.deepEqual([others.usedG, others.serving, others.cupsLeft, others.costPerCup], [60, null, null, null], "only made for others: used, but no cup of yours to go by");
});
