// What your own brews say about coffee filters and time (src/shared/filtertime.ts), and a filter as the change to test next time.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-ftime-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const F = await import("../dist/shared/filtertime.js");
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");

const grinder = { id: "g", name: "Example Clicks", grindRanges: { min: 0, max: 100, step: 1, methods: { pourover: { low: 40, high: 60 } } } };
const used = (id, name) => [{ id, name, n: 1, place: null }];
const A = used(1, "Example Tabbed"), B = used(2, "Example Abaca");
let n = 0;
const cup = (filters, totalTimeSec, o = {}) => ({ id: ++n, brewedAt: `2026-01-${String((n % 28) + 1).padStart(2, "0")}T08:00:00Z`, recipeId: 7, recipeName: "Example Pour", brewerId: "b", grinderId: "g", method: "pourover", doseG: 15,
  grindSetting: 50, filters, totalTimeSec, ...o });
const mine = [{ id: 1, name: "Example Tabbed", fits: ["cone"] }, { id: 2, name: "Example Abaca", fits: ["cone"] }];
const brewer = { filterFits: [{ fit: "cone" }] };

test("last pour to finish: from the last pour's start, only as the timer measured it", () => {
  const steps = [{ plannedSec: 0, startSec: 0, plannedG: 50 }, { plannedSec: 90, startSec: 95, plannedG: 250 }, { plannedSec: 120, startSec: 125, plannedG: 250 }];
  assert.equal(F.drawdownSec({ timeline: { steps, finishSec: 200 } }), 105, "a drawdown step repeating the target is part of it");
  assert.equal(F.drawdownSec({ timeline: { steps, finishSec: 200, entered: true } }), null, "typed in");
  assert.equal(F.drawdownSec({ timeline: { steps, finishSec: null } }), null);
  assert.equal(F.drawdownSec({ timeline: { steps: [{ plannedSec: 0, startSec: 0 }], finishSec: 60 } }), null, "no water targets");
  assert.equal(F.drawdownSec({}), null);
});

test("only cups alike but for the filter are compared", () => {
  const now = cup(B, null);
  const slow = [cup(A, 210), cup(A, 215, { grindSetting: 51 }), cup(A, 205)], fast = [cup(B, 180), cup(B, 175), cup(B, 185)];
  assert.deepEqual(F.filterTimes([...slow, ...fast], now, B, A, grinder), { withSec: 180, withoutSec: 210, n: 3, than: 3 });
  assert.equal(F.filterTimeLine([...slow, ...fast], now, A, grinder), "Your brews of this recipe finished about 0:30 sooner with it.");
  assert.equal(F.filterTimeLine([...slow, ...fast], { ...now, filters: A }, B, grinder), "Your brews of this recipe finished about 0:30 later with it.");
  assert.equal(F.filterTimeLine([...slow, ...fast.map((b) => ({ ...b, totalTimeSec: 206 }))], now, A, grinder), "Your brews of this recipe took about as long with it.");
  for (const [why, o] of [["another recipe", { recipeId: 8 }], ["another grinder", { grinderId: "x" }], ["another brewer", { brewerId: "x" }], ["two steps coarser", { grindSetting: 52 }], ["twice the coffee", { doseG: 30 }],
    ["no time", { totalTimeSec: null }], ["not recorded", { filters: null }], ["no recipe", { recipeId: null }]])
    assert.equal(F.filterTimeLine([...slow, fast[0], fast[1], { ...fast[2], ...o }], now, A, grinder), null, why);
  assert.equal(F.filterTimeLine([...slow, ...fast], { ...now, filters: null }, A, grinder), null);
});

test("a filter to try: yours, fits, ran faster in your brews, after a coarser grind", () => {
  const slow = [cup(A, 210), cup(A, 215), cup(A, 205)], fast = [cup(B, 180), cup(B, 175), cup(B, 185)];
  const b = { ...cup(A, 212), brewedAt: "2026-02-10T08:00:00Z" }, finer = { ...cup(A, 260, { grindSetting: 45 }), brewedAt: "2026-02-09T08:00:00Z" };
  const all = [...slow, ...fast, b];
  const t = F.filterTrial(b, [...all, finer], mine, brewer, grinder);
  assert.deepEqual([t.kind, t.filters, t.fromFilters], ["filter", B, A]);
  assert.match(t.why, /about 0:30 sooner with Example Abaca \(3 cups\) than with Example Tabbed \(4 cups\)/);
  assert.equal(F.filterTrial(b, all, mine, brewer, grinder), null, "grind not tried yet");
  assert.equal(F.filterTrial(b, [...all, { ...finer, grindSetting: 55 }], mine, brewer, grinder), null, "that was coarser, so grind went finer");
  assert.equal(F.filterTrial(b, [...all, { ...finer, inventoryId: 4 }], mine, brewer, grinder), null, "tried on another coffee");
  assert.equal(F.filterTrial(b, [...all, finer], [mine[0], { ...mine[1], fits: ["wave"] }], brewer, grinder), null, "doesn't fit");
  assert.equal(F.filterTrial(b, [...all, finer], mine, {}, grinder), null, "nobody said what the brewer takes");
  assert.equal(F.filterTrial(b, [...all, finer], [mine[0], { ...mine[1], left: 0 }], brewer, grinder), null, "none left");
  assert.equal(F.filterTrial(b, [...all, finer], [mine[0]], brewer, grinder), null, "not yours");
  const bought = (x) => ({ ...x, preGround: true, grinderId: null, grindSetting: null });
  assert.ok(F.filterTrial(bought(b), all.map(bought), mine, brewer, null), "bought ground: its grind can't be tried");
});

test("Insights: findings from matched cups, times per filter", () => {
  const five = (f, s, o) => Array.from({ length: 5 }, (_, i) => cup(f, s + i, o));
  const [f] = F.filterFindings([...five(A, 210, { rating: 3.5 }), ...five(B, 180, { rating: 4.5 })], [grinder]);
  assert.deepEqual([f.a, f.b, f.sec, f.rating, f.aCups.length], ["Example Abaca", "Example Tabbed", 30, -1, 5], "the faster first");
  assert.deepEqual(F.filterFindings([...five(A, 210), ...five(B, 180, { grindSetting: 60 })], [grinder]), [], "ground differently");
  assert.deepEqual(F.filterFindings([...five(A, 210), ...five(B, 180).slice(1)], [grinder]), [], "four isn't enough");
  assert.deepEqual(F.filterFindings([...five(A, 210), ...five(B, 206)], [grinder]), [], "about the same");
  // An untimed cup like the others can't make timed cups of another dose comparable.
  assert.deepEqual(F.filterFindings([...five(A, 210), ...five(B, 260, { doseG: 30 }), cup(B, null), cup(A, null, { doseG: 30 })], [grinder]), [], "different doses");
  const [r] = F.filterFindings([...five(A, 210, { rating: null }), ...five(B, 180, { rating: null }), ...[1, 2, 3, 4].flatMap(() => [cup(A, null, { rating: 3 }), cup(B, null, { rating: 5 })])], [grinder]);
  assert.deepEqual([r.sec, r.rating, r.aCups.length, r.bCups.length], [30, null, 5, 5], "only the cups behind what's said");
  const rows = F.filterTimeRows([cup(A, 200), cup(A, 220), cup(B, 180), cup([...A, ...B], 300), cup([], 100), cup(null, 90)], F.brewSec);
  assert.deepEqual(rows.map((r) => [r.label, r.median, r.cups.length]), [["No filter", 100, 1], ["Example Abaca", 180, 1], ["Example Tabbed", 210, 2], ["Example Tabbed, Example Abaca", 300, 1]]);
  for (const [lo, hi] of [[180, 180], [175, 262], [20, 31], [43200, 64800]]) { const t = F.timeTicks(lo, hi); assert.ok(t[0] <= lo && t.at(-1) >= hi && t.length >= 2 && t.length <= 5, JSON.stringify(t)); }
});

test("For next time: suggest it, judge the trial, keep it in the recipe or go back", async () => {
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-ftime-db-")), "brewlab.db"));
  const server = await new Promise((r) => { const s = createApp(db).app.listen(0, "127.0.0.1", () => r(s)); });
  const raw = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const call = async (...a) => { const r = await raw(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.body)}`); return r.body; };
  try {
    const dripper = await call("POST", "/gear", { type: "brewer", name: "Example Dripper", defaultMethod: "pourover", filterFits: [{ fit: "cone-01" }] });
    const mill = await call("POST", "/gear", { type: "grinder", name: "Example Mill", units: "clicks", grindRanges: { min: 0, max: 100, step: 1, methods: { pourover: { low: 40, high: 60 } } } });
    const tabbed = await call("POST", "/filters", { name: "Example Tabbed", material: "paper", fits: ["cone-01"] }), abaca = await call("POST", "/filters", { name: "Example Abaca", material: "paper", fits: ["cone-01"] });
    const recipe = await call("POST", "/recipes", { name: "Example Pour", brewerId: dripper.id, grinderId: mill.id, method: "pourover", doseG: 15, waterG: 250, tempC: 93, grindSetting: 50, steps: [], filters: [{ id: tabbed.id }] });
    let day = 0;
    const brew = (filter, totalTimeSec, o = {}) => call("POST", "/brews", { recipeId: recipe.id, brewerId: dripper.id, grinderId: mill.id, method: "pourover", doseG: 15, waterG: 250, tempC: 93, grindSetting: 50, steps: [],
      filters: [{ id: filter.id }], totalTimeSec, brewedAt: `2026-01-${String(++day).padStart(2, "0")}T08:00:00.000Z`, ...o });
    for (const s of [180, 175, 185]) await brew(abaca, s);
    await brew(tabbed, 260, { grindSetting: 45 });
    for (const s of [210, 215]) await brew(tabbed, s);
    const slow = await brew(tabbed, 212, { rating: 3, processTags: ["clogged filter"] });
    const { advice } = await call("POST", `/brews/${slow.id}/suggestion`, {});
    assert.deepEqual(advice.changes.map((c) => [c.kind, c.fromFilters[0].name, c.filters[0].name]), [["filter", "Example Tabbed", "Example Abaca"]]);
    const plain = await brew(tabbed, 212, { rating: 3, tasteTags: ["bitter"] });
    assert.notEqual((await call("POST", `/brews/${plain.id}/suggestion`, {})).advice.changes[0]?.kind, "filter", "bitter alone isn't a slow filter");
    await call("DELETE", `/brews/${plain.id}`);

    // A rename follows; the trial is the filter, so a brew with it counts and one that also moved the grind doesn't.
    await call("PUT", `/filters/${abaca.id}`, { name: "Example Abaca Tabless", material: "paper", fits: ["cone-01"] });
    assert.equal((await call("GET", `/recipes/${recipe.id}/suggestion`)).advice.changes[0].filters[0].name, "Example Abaca Tabless");
    const both = await brew(abaca, 178, { rating: 4.5, suggestionFrom: slow.id, grindSetting: 48 });
    assert.equal(both.followUp, null); await call("DELETE", `/brews/${both.id}`);
    const same = await brew(tabbed, 212, { rating: 4.5, suggestionFrom: slow.id });
    assert.equal(same.followUp, null, "not tried"); await call("DELETE", `/brews/${same.id}`);
    const good = await brew(abaca, 178, { rating: 4.5, suggestionFrom: slow.id });
    assert.deepEqual([good.followUp.better, good.followUp.changes.map((c) => c.kind)], [true, ["filter"]]);
    const edit = { field: "filters", from: recipe.filters, to: [{ id: abaca.id, name: "Example Abaca Tabless", n: 1, place: null }] };
    assert.equal((await raw("POST", `/brews/${good.id}/follow-up/keep`, { edits: [] })).status, 409, "a stale preview");
    await call("POST", `/brews/${good.id}/follow-up/keep`, { edits: [edit] });
    const kept = (await call("GET", "/recipes")).find((r) => r.id === recipe.id);
    assert.deepEqual([kept.filters, kept.grindSetting, kept.tempC], [edit.to, 50, 93], "only the filter changed");

    // One that rated lower: go back to the earlier filter.
    const again = await brew(tabbed, 214, { rating: 4, processTags: ["slow drawdown"] });
    await call("POST", `/brews/${again.id}/suggestion`, {});
    const worse = await brew(abaca, 178, { rating: 3, suggestionFrom: again.id });
    const back = await call("POST", `/brews/${worse.id}/follow-up/revert`, {});
    assert.deepEqual([back.advice.changes[0].kind, back.advice.changes[0].filters[0].name], ["filter", "Example Tabbed"]);
    // Editing the brew it came from, or deleting the filter, voids a waiting one.
    await call("DELETE", `/filters/${tabbed.id}`);
    assert.deepEqual((await call("GET", `/brews/${worse.id}/suggestion`)).advice.changes, []);
  } finally { server.close(); db.close(); }
});
