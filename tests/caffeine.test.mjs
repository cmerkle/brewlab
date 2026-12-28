import { test } from "node:test";
import assert from "node:assert/strict";
import { beverageMl, drankShares, estimateCaffeineMg, caffeineShareMg } from "../dist/shared/caffeine.js";
import { calendarDateForZone, dailyCaffeine, householdCaffeine, dayKey, periodRange } from "../dist/shared/insights.js";
import { separateDecaffeination } from "../dist/shared/decaffeination.js";
import { openDb } from "../dist/server/db.js";
import { tidyBags } from "../dist/server/bags.js";
import { loadVocab } from "../dist/server/catalog.js";

const model = loadVocab().vocab.caffeine;

test("caffeine estimates use the dose, bean species, decaf and blend composition", () => {
  const brew = { doseG: 20, method: "pourover" };
  assert.equal(estimateCaffeineMg(brew, undefined, model), 216);
  assert.equal(estimateCaffeineMg(brew, { species: "Coffea canephora" }, model), 396);
  assert.equal(estimateCaffeineMg(brew, { processMethod: "Decaf (Swiss Water)" }, model), 10.8);
  assert.equal(estimateCaffeineMg(brew, { decaf: true, species: "Robusta" }, model), 10.8);
  assert.equal(estimateCaffeineMg({ ...brew, coffee: "Half-caff" }, undefined, model), 113.4);
  assert.equal(estimateCaffeineMg({ ...brew, coffee: "Old Decaf Name" }, { name: "Corrected Regular Coffee", processMethod: "Washed" }, model), 216);
  assert.equal(estimateCaffeineMg(brew, { components: [{ species: "Robusta", pct: 25 }, { species: "Arabica" }] }, model), 261);
  assert.equal(estimateCaffeineMg(brew, {
    processMethod: "Washed, Decaf (Swiss Water)",
    components: [{ processMethod: "Washed" }, { processMethod: "Decaf (Swiss Water)" }],
  }, model), 113.4);
  assert.equal(estimateCaffeineMg({ doseG: null }, undefined, model), null);
});

test("decaffeination is independent of processing and can be set per component", () => {
  const brew = { doseG: 20, method: "pourover" };
  assert.deepEqual(separateDecaffeination("Natural, then EA Decaf"), { processMethod: "Natural", decaffeination: "ea" });
  assert.deepEqual(separateDecaffeination("Decaf (Swiss Water)"), { processMethod: null, decaffeination: "swiss-water" });
  assert.equal(estimateCaffeineMg(brew, { processMethod: "Natural", decaffeination: "ea" }, model), 10.8);
  assert.equal(estimateCaffeineMg(brew, { name: "Old Decaf Label", processMethod: "Natural", decaffeination: "none" }, model), 216);
  assert.equal(estimateCaffeineMg(brew, { components: [
    { processMethod: "Natural", decaffeination: "ea", pct: 50 }, { processMethod: "Washed", pct: 50 },
  ] }, model), 113.4);
});

test("caffeine day boundaries follow the configured zone, while date-only logs keep their day", () => {
  const utc = calendarDateForZone("UTC");
  const ny = calendarDateForZone("America/New_York");
  const brew = { brewedAt: "2026-12-21T03:00:00Z", caffeineMg: 216 };
  const now = "2026-12-21T05:30:00Z";
  assert.equal(dayKey(ny("2026-12-21")), "2026-12-21");
  assert.equal(dailyCaffeine([brew], periodRange("7d", utc(now)), "day", utc).today, 216);
  const newYork = dailyCaffeine([brew], periodRange("7d", ny(now)), "day", ny);
  assert.equal(newYork.today, 0);
  assert.equal(newYork.buckets.at(-2).value, 216);
});

test("legacy decaf processes split on upgrade and keep the original blend process", () => {
  const db = openDb(":memory:");
  try {
    const insert = db.prepare("INSERT INTO inventory_items (name, processMethod, components, createdAt, updatedAt) VALUES (?, ?, ?, 't', 't')");
    insert.run("Example Single", "Natural EA Decaf", null);
    insert.run("Example Blend", "Natural, Decaf (Swiss Water)", JSON.stringify([
      { name: "First", processMethod: "Natural" }, { name: "Second", processMethod: "Decaf (Swiss Water)" },
    ]));
    tidyBags(db);
    const read = () => db.prepare("SELECT processMethod, decaffeination, components FROM inventory_items ORDER BY id").all();
    const [single, blend] = read();
    assert.deepEqual(single, { processMethod: "Natural", decaffeination: "ea", components: null });
    assert.equal(blend.processMethod, "Natural");
    assert.equal(blend.decaffeination, null);
    assert.equal(JSON.parse(blend.components)[1].decaffeination, "swiss-water");
    tidyBags(db);
    assert.deepEqual(read(), [single, blend], "running the migration again keeps both settings");
  } finally { db.close(); }
});

test("daily average uses the entire person's interval, including days without a cup", () => {
  const cups = [
    { brewedAt: "2026-12-18", caffeineMg: 200, share: 0.5 },
    { brewedAt: "2026-12-20", caffeineMg: 180, share: 1 },
    { brewedAt: "2026-12-20", caffeineMg: 180, share: 0 },
    { brewedAt: "2026-12-01", caffeineMg: 300 },
  ];
  const result = dailyCaffeine(cups, periodRange("7d", new Date(2026, 11, 20)));
  assert.deepEqual(result.buckets.map((day) => day.value), [0, 0, 0, 0, 100, 0, 180]);
  assert.equal(result.average, 40);
});

test("espresso yield and drinkers' equal shares affect the estimate", () => {
  const brew = { doseG: 20, method: "espresso" };
  const caffeineMg = estimateCaffeineMg({ ...brew, waterG: 40 }, undefined, model);
  assert.equal(caffeineMg, 192);
  assert.ok(estimateCaffeineMg({ ...brew, waterG: 20 }, undefined, model) < caffeineMg);
  assert.ok(estimateCaffeineMg({ ...brew, waterG: 60 }, undefined, model) > caffeineMg);
  assert.equal(caffeineShareMg({ caffeineMg, share: 0.5 }), 96);
  assert.equal(caffeineShareMg({ caffeineMg, share: 0 }), 0);
});

test("blend components with a 0% share don't count, and the bag name guides only components without their own status", () => {
  const brew = { method: "pourover", doseG: 20, waterG: 320 };
  const half = { name: "Fictional Half Caff", components: [{ species: "Arabica", pct: 100 }] };
  assert.equal(estimateCaffeineMg(brew, half, model), 113.4);
  assert.equal(estimateCaffeineMg(brew, { ...half, components: [...half.components, { species: "Arabica", pct: 0, decaffeination: "swiss-water" }] }, model), 113.4,
    "a 0% decaf component changes nothing");
  // One component regular by its own status, the other without: the name's half-caf applies only to the second.
  const mixed = estimateCaffeineMg(brew, { name: "Fictional Half Caff", components: [{ species: "Arabica", pct: 50, decaffeination: "none" }, { species: "Arabica", pct: 50 }] }, model);
  assert.equal(Math.round(mixed * 10) / 10, Math.round((216 + 113.4) / 2 * 10) / 10);
});

test("a measured variety or species replaces the Arabica value, in a bag and in a blend component", () => {
  const brew = { method: "pourover", doseG: 20, waterG: 320 };
  const mg = (bag) => Math.round(estimateCaffeineMg(brew, bag, model) * 10) / 10;
  assert.equal(mg({ name: "Fictional Lot", species: "Arabica", variety: "Laurina" }), 126, "Laurina 7 mg/g");
  assert.equal(mg({ name: "Fictional Lot", species: "Arabica", variety: "Bourbon Pointu" }), 126, "an alias finds it");
  assert.equal(mg({ name: "Fictional Lot", species: "Arabica", variety: "Laurina, Bourbon" }), 171, "Laurina with an unmeasured variety averages them");
  assert.equal(mg({ name: "Fictional Lot", species: "Eugenioides" }), 91.8, "Eugenioides 5.1 mg/g");
  assert.equal(mg({ name: "Fictional Blend", components: [{ species: "Arabica", variety: "Laurina", pct: 50 }, { species: "Arabica", variety: "Typica", pct: 50 }] }), 171);
  assert.equal(mg({ name: "Fictional Decaf", species: "Arabica", variety: "Laurina", decaffeination: "swiss-water" }), 10.8, "decaf still wins");
});

test("how much each person drank: said in ml of what the brew came to, else an even share of it, never more than the brew", () => {
  const model = loadVocab().vocab.caffeine;
  assert.equal(beverageMl({ doseG: 60, waterG: 1000, method: "batch" }, model), 880, "the grounds keep some of the water");
  assert.equal(beverageMl({ doseG: 18, waterG: 36, method: "espresso" }, model), 36, "espresso's water is its yield");
  assert.equal(beverageMl({ doseG: 60, waterG: null }, model), null);
  assert.deepEqual(drankShares([null], 880), [1]);
  assert.deepEqual(drankShares([220], 880), [0.25]);
  assert.deepEqual(drankShares([null, null], 880), [0.5, 0.5]);
  assert.deepEqual(drankShares([220, null], 880), [0.25, 0.5], "not saying is an even share, not all the rest");
  assert.deepEqual(drankShares([660, null], 880), [0.75, 0.25], "but no more than what's left");
  assert.deepEqual(drankShares([880, 880], 880), [0.5, 0.5]);
  assert.deepEqual(drankShares([2000], 880), [1]);
  assert.deepEqual(drankShares([300], null), [1], "an amount means nothing without the brew's");
  assert.equal(caffeineShareMg({ caffeineMg: 600, share: 1, drankShare: 0.25 }), 150);
});

test("the daily average starts at the first cup ever logged", () => {
  const cup = (d) => ({ brewedAt: new Date(2026, 11, d, 9).toISOString(), caffeineMg: 300 }), range = periodRange("30d", new Date(2026, 11, 20, 12));
  assert.equal(dailyCaffeine([cup(20)], range).average, 300);
  assert.equal(dailyCaffeine([cup(18)], range).average, 100);
  assert.equal(dailyCaffeine([{ ...cup(1), brewedAt: new Date(2026, 9, 1).toISOString() }, cup(20)], range).average, 10, "brewing for longer than the period: all of it");
});

test("the household's average is per person: each by what they drank, then the mean", () => {
  const range = periodRange("7d", new Date(2026, 11, 20, 12)), at = (d) => new Date(2026, 11, d, 9).toISOString();
  const cups = [
    { brewedAt: at(19), caffeineMg: 300, drinkers: [{ id: 1, drankShare: 2 / 3 }, { id: 2, drankShare: 1 / 3 }] },
    { brewedAt: at(20), caffeineMg: 100, drinkers: [{ id: 1, drank: false, drankShare: 0 }, { id: 2, drankShare: 1 }] },
  ];
  const h = householdCaffeine(cups, range);
  assert.equal(h.people, 2);
  assert.equal(Math.round(h.average), 100, "200 mg over two days, and 200 mg over two days");
  assert.equal(householdCaffeine([], range), null);
});
