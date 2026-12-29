// Domain checks for maths that must be exact. Run: npm run build:server && npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { settingCount, tooFewSettings, convertSetting, parseSetting, validateRanges, recommend, canGrind, rangeFor, toGrindNumber, dialToValue, valueToDial, fmtGrind, fmtGrindMove, snapDial, stepDial, fmtDialReference, doseAdjustedGrind, shiftGrind, roastPercent, roastShift, dosePercent, DEFAULT_ROAST_NUDGE, activeGrindInCurrentUnits } from "../dist/shared/grind.js";
import { scaleSteps, applyRatio, validateBrewPlan, hasUnscaledQuantities, incompleteWaterTarget, noWaterTargets } from "../dist/shared/brew.js";
import { applyMatchingRules } from "../dist/server/rules.js";
import { switchOnExcludes } from "../dist/server/settings.js";
import { loadTasteDefaults } from "../dist/server/catalog.js";
import fs from "node:fs";
import { catalogRecipe } from "../dist/server/catalog.js";

// Example grinders and ranges (tests/fixtures/spec-grinders.json) — the worked examples are
// about the converter, not about what the gear library happens to ship.
const SPEC = JSON.parse(fs.readFileSync(new URL("./fixtures/spec-grinders.json", import.meta.url), "utf8"));
const lib = (id) => ({ id, name: SPEC[id].name, units: SPEC[id].units, grindRanges: SPEC[id].grindRanges });
const G = (id, name, units, grindRanges = null) => ({ id, name, units, grindRanges });
const zp6 = lib("zp6");
const k6 = lib("k6");
const kul = lib("k-ultra");
const ode = lib("ode-gen2");

test("conversion respects direction, usable ticks, safe limits, and requires ranges", () => {
  const source = G("s", "Source", "clicks", { direction: "finer-up", methods: { pourover: { low: 0, high: 10 } } });
  const target = G("t", "Target", "clicks", { step: 0.2, min: 0, max: 0.95, safeMin: 0.2, methods: { pourover: { low: 0, high: 1 } } });
  assert.equal(convertSetting(0, source, target, "pourover").value, 0.8);
  assert.equal(convertSetting(10, source, target, "pourover").value, 0.2);
  const reversedTarget = { ...target, grindRanges: { ...target.grindRanges, direction: "finer-up" } };
  assert.equal(convertSetting(10, source, reversedTarget, "pourover").value, 0.8);
  assert.equal(shiftGrind(target, "pourover", 0.4, -100).dial, 0.2);
  const unsafeRange = G("u", "Unsafe", "clicks", { step: 1, safeMin: 15, methods: { pourover: { low: 0, high: 10 } } });
  assert.equal(recommend(unsafeRange, "pourover").startValue, 15);
  const point = G("p", "Point", "clicks", { methods: { pourover: { low: 1, high: 1 } } });
  assert.equal(convertSetting(1, point, target, "pourover").ok, false);
  assert.equal(convertSetting(1, source, point, "pourover").ok, false);
});

test("active brew snapshots are converted only for a migrated grinder and only once", () => {
  const grinder = { ...zp6, units: "clicks", grindUnitMigrationFactor: 10, grindUnitMigratedAt: "2026-01-01T00:00:00Z" };
  assert.equal(activeGrindInCurrentUnits(4.5, grinder), 45);
  assert.equal(activeGrindInCurrentUnits(45, grinder, 1), 45);
  const newerMigration = { ...grinder, grindUnitMigrationVersion: 2 };
  assert.equal(activeGrindInCurrentUnits(4.5, newerMigration, 1), 45);
  assert.equal(activeGrindInCurrentUnits(45, newerMigration, 2), 45);
  assert.equal(activeGrindInCurrentUnits(4.5, newerMigration, 2, null), 45);
  assert.equal(activeGrindInCurrentUnits(45, newerMigration, 2, "2026-01-01T00:00:00Z"), 45);
  assert.equal(activeGrindInCurrentUnits(4.5, zp6), 4.5);
  assert.equal(activeGrindInCurrentUnits(null, grinder), null);
  assert.equal(fmtDialReference(45, { ...grinder, grindRanges: { methods: {}, dialDivisor: 10 } }), "4.5 dial units from zero");
  assert.equal(fmtDialReference(45, zp6), null);
});

test("worked example: ZP6 5.0 → K6 90, K-Ultra 72, Ode 5", () => {
  const a = convertSetting(5.0, zp6, k6, "pourover");
  assert.ok(a.ok); assert.equal(a.value, 90); assert.equal(a.display, "90 clicks");
  const b = convertSetting(5.0, zp6, kul, "pourover");
  assert.ok(b.ok); assert.equal(b.value, 72); assert.equal(b.display, "72 clicks");
  const c = convertSetting(5.0, zp6, ode, "pourover");
  assert.ok(c.ok); assert.equal(c.value, 5); assert.equal(c.display, "5"); assert.equal("microns" in c, false);
  // and back
  const d = convertSetting(90, k6, zp6, "pourover");
  assert.ok(d.ok); assert.equal(d.display, "5.0 rotations");
});

test("conversion warns and extrapolates outside source ranges, including physical limits", () => {
  for (const [setting, expected] of [[23, 29], [85, 106]]) {
    const result = convertSetting(setting, kul, k6, "espresso");
    assert.equal(result.ok, true);
    assert.equal(result.value, expected);
    assert.match(result.warning, /outside.*Espresso range \(24 clicks–36 clicks\)/);
  }
  const clamped = convertSetting(500, kul, k6, "espresso");
  assert.equal(clamped.value, 240);
  assert.equal(clamped.clamped, true);
  assert.ok(clamped.warning);
  assert.equal(convertSetting(24, kul, k6, "espresso").warning, undefined);
  assert.equal(convertSetting(36, kul, k6, "espresso").value, 45);
  const custom = G("custom", "Custom", "clicks", { methods: { espresso: { low: 80, high: 90 } } });
  assert.equal(convertSetting(85, custom, k6, "espresso").value, 38);
  assert.equal(convertSetting(85, custom, G("empty", "Empty", "clicks"), "espresso").reason, "no-data");
  assert.match(convertSetting(7, ode, zp6, "pourover").warning, /range \(4–6\)/);
  assert.equal(convertSetting(NaN, kul, k6, "espresso").reason, "invalid");
});

test("unsupported combos show the guide note instead of a setting", () => {
  const r = convertSetting(30, kul, zp6, "espresso");
  assert.equal(r.ok, false); assert.equal(r.reason, "unsupported"); assert.match(r.message, /espresso/);
  const o = convertSetting(30, kul, ode, "espresso");
  assert.equal(o.ok, false); assert.equal(o.reason, "unsupported");
});

test("user grinder without ranges → no conversion data yet; with ranges → midpoint", () => {
  const none = G("new-one", "New One", "clicks");
  const r = convertSetting(5.0, zp6, none, "pourover");
  assert.equal(r.ok, false); assert.equal(r.reason, "no-data"); assert.match(r.message, /No conversion data yet/);
  const withR = G("c40", "Comandante C40", "clicks", { step: 1, methods: { pourover: { low: 20, high: 30 } } });
  const m = convertSetting(5.0, zp6, withR, "pourover");
  assert.ok(m.ok); assert.equal(m.value, 25);
  const back = convertSetting(25, withR, zp6, "pourover");
  assert.ok(back.ok); assert.equal(back.value, 5);
  assert.equal(recommend(none, "pourover").ok, false);
});

test("range validation names the method", () => {
  assert.match(validateRanges({ pourover: { low: 30, high: 20 } }), /Pour-over \(V60\).*above/);
  assert.match(validateRanges({ immersion: { low: 10, high: null } }), /French press \/ immersion.*both/);
  assert.equal(validateRanges({ pourover: { low: 20, high: 30 }, espresso: {} }), null);
});

test("parseSetting handles recorded strings", () => {
  assert.equal(parseSetting("5.0 rotations", zp6), 5);
  assert.equal(parseSetting("ZP6: 4.5-5", zp6), 4.75);
  assert.equal(parseSetting("72 clicks (dial 7.2)", kul), 72);
  assert.ok(Math.abs(parseSetting("setting 5.1", ode) - (5 + 1 / 3)) < 1e-9);
});

test("grind settings are plain numbers: the dial reading (an Ode in exact thirds, shown as fractions)", () => {
  assert.equal(toGrindNumber("72 clicks (dial 7.2)", kul), 72);
  assert.equal(toGrindNumber("ZP6: 4.5-5", zp6), 4.8); // midpoint, rounded to the 0.1 step
  for (const t of ["setting 5.1", "5.1", "5⅓", "5 1/3"]) assert.ok(Math.abs(toGrindNumber(t, ode) - 16 / 3) < 1e-9, t);
  assert.equal(toGrindNumber("5.1", zp6), 5.1);
  assert.equal(toGrindNumber("88"), 88);
  assert.equal(toGrindNumber(5.5), 5.5);
  assert.equal(toGrindNumber("fine"), null);
  assert.equal(toGrindNumber(""), null);
  assert.equal(dialToValue(ode, 5.67), 17 / 3, "a rounded third is the third");
  assert.equal(dialToValue(ode, 5.5), 5.5, "between two thirds stays as recorded");
  assert.equal(valueToDial(ode, 5.6), 17 / 3);
  assert.equal(valueToDial(ode, 5.99), 6);
  assert.equal(fmtGrind(5, zp6), "5.0 rotations");
  assert.equal(fmtGrind(88, kul), "88 clicks");
  assert.deepEqual([16 / 3, 17 / 3, 6, 1 / 3, 5.5].map((n) => fmtGrind(n, ode)), ["5⅓", "5⅔", "6", "⅓", "5.5"]);
  assert.deepEqual([fmtGrindMove(2 / 3, ode), fmtGrindMove(-4 / 3, ode)], ["⅔ coarser", "1⅓ finer"]);
  // Ode → ZP6 reads the Ode dial on its linear scale first
  const t = convertSetting(16 / 3, ode, zp6, "pourover");
  assert.ok(t.ok); assert.equal(t.value, 5.2); // 5⅓ is ⅔ through 4–6 → ⅔ through 4.5–5.5 = 5.17 → 5.2
});

test("a typed setting goes to the nearest one the grinder has; − and + move one step", () => {
  const near = (a, b) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a} is ${b}`);
  const lim = (g, x) => ({ ...g, grindRanges: { ...g.grindRanges, ...x } });
  const o = lim(ode, { min: 1, max: 11 });
  for (const [typed, is] of [[5.3, 16 / 3], [5.5, 17 / 3], [5.1, 5], [5.7, 17 / 3], [5.9, 6], [0, 1], [40, 11]]) near(snapDial(o, typed), is);
  near(stepDial(o, 5, 1), 16 / 3); near(stepDial(o, 16 / 3, 1), 17 / 3); near(stepDial(o, 17 / 3, 1), 6); near(stepDial(o, 5, -1), 14 / 3);
  near(stepDial(o, 5.5, 1), 17 / 3); near(stepDial(o, 5.5, -1), 16 / 3);
  assert.deepEqual([stepDial(o, 11, 1), stepDial(o, 1, -1), stepDial(o, null, 1)], [null, null, null], "the ends, and an empty field");
  assert.deepEqual([snapDial(kul, 72.4), stepDial(kul, 72, 1), stepDial(kul, 0, -1)], [72, 73, null]);
  assert.deepEqual([snapDial(zp6, 5.04), stepDial(zp6, 5.2, 1)], [5, 5.3]);
  // Steps count from the min: what the editor counts is what can be set.
  const odd = { id: "odd", name: "Odd", units: "", grindRanges: { step: 2, min: 1, max: 9, methods: { pourover: { low: 3, high: 7 } } } }, seen = [snapDial(odd, 0)];
  while (stepDial(odd, seen.at(-1), 1) != null) seen.push(stepDial(odd, seen.at(-1), 1));
  assert.deepEqual([seen, settingCount(odd.grindRanges), stepDial(odd, 1, -1)], [[1, 3, 5, 7, 9], 5, null]);
  assert.deepEqual([snapDial(odd, 6.2), valueToDial(odd, 4.4), convertSetting(5, odd, odd, "pourover").value, fmtGrindMove(2, odd)], [7, 5, 5, "2 coarser"]);
  const half = { id: "h", name: "H", units: "", grindRanges: { step: 1, min: 0.5, max: 10, methods: {} } };
  assert.deepEqual([snapDial(half, 3.2), fmtGrind(3.5, half), stepDial(half, 9.5, 1), settingCount(half.grindRanges)], [3.5, "3.5", null, 10]);
  // Stepless: typed settings are kept (inside the dial), and shown as typed.
  const free = { id: "f", name: "F", units: "", grindRanges: { step: 1, stepless: true, min: 0, max: 90, methods: {} } };
  // Numbers that can't be right (step = the number of clicks, min = max): anything typed is kept.
  for (const r of [{ step: 40, min: 1, max: 40 }, { step: 40, min: 0, max: 40 }, { step: 40, max: 40 }, { step: 1, min: 40, max: 40 }])
    assert.deepEqual([tooFewSettings(r), snapDial({ id: 9, name: "x", grindRanges: r }, 20), stepDial({ id: 9, name: "x", grindRanges: r }, 40, -1)], [true, 20, null], JSON.stringify(r));
  assert.deepEqual([[50, 0, 100], [25, 0, 100], [1, 1, 40], [1 / 3, 1, 11], [0.1, 0, 1], [40, 0, 40]].map(([step, min, max]) => [settingCount({ step, min, max }), tooFewSettings({ step, min, max })]),
    [[3, true], [5, false], [40, false], [31, false], [11, false], [2, true]]);
  for (const r of [{ step: 1, min: 1, max: 11 }, { step: 1 / 3, min: 1, max: 11 }, { step: 1, min: 0 }, { step: 40 }, {}, null]) assert.equal(tooFewSettings(r), false, JSON.stringify(r));
  assert.deepEqual([snapDial(free, 15.5), snapDial(free, 95), stepDial(free, 15.5, 1), stepDial(free, 89.5, 1), stepDial(free, 90, 1)], [15.5, 90, 16.5, 90, null]);
  assert.deepEqual([fmtGrind(15.5, free), fmtGrind(15, free)], ["15.5", "15"]);
  // No step: nothing to go by.
  assert.deepEqual([snapDial(G("x", "X", "clicks"), 7.77), stepDial(G("x", "X", "clicks"), 7, 1), snapDial(null, 3.3)], [7.77, null, 3.3]);
});

test("dose nudge: drip methods go coarser for a bigger dose, finer for a smaller one", () => {
  // K-Ultra fixture pour-over 64–80 (16 clicks): doubling the dose → +40% → +6.4 → 6 clicks
  const up = doseAdjustedGrind(kul, "pourover", 72, 20, 40);
  assert.deepEqual(up, { dial: 78, delta: 6 });
  const down = doseAdjustedGrind(kul, "pourover", 72, 20, 10);
  assert.equal(down.dial, 66);
  assert.equal(doseAdjustedGrind(kul, "pourover", 72, 20, 20), null); // same dose
  assert.equal(doseAdjustedGrind(kul, "immersion", 80, 20, 40), null); // immersion isn't nudged
  assert.equal(doseAdjustedGrind(kul, "espresso", 30, 18, 20), null);
  assert.equal(doseAdjustedGrind(kul, "pourover", 72, 20, 21), null); // rounds away at a 1-click step
  // ZP6 fixture 4.5–5.5 rotations: 20 g → 30 g = +0.4 × log2(1.5) ≈ +0.234 → +0.2
  assert.equal(doseAdjustedGrind(zp6, "pourover", 5.0, 20, 30).dial, 5.2);
  // Ode thirds: 4–6 range, doubling → +0.8 → lands on the second third
  assert.equal(doseAdjustedGrind(ode, "pourover", 5, 20, 40).dial, 17 / 3);
  // No range for the method → no nudge
  assert.equal(doseAdjustedGrind(G("x", "X", "clicks"), "pourover", 10, 20, 40), null);
  // The settings: off, a different share per doubling, other methods.
  assert.equal(doseAdjustedGrind(kul, "pourover", 72, 20, 40, { enabled: false, percent: 20, methods: ["pourover"] }), null);
  assert.deepEqual(doseAdjustedGrind(kul, "pourover", 72, 20, 40, { enabled: true, percent: 50, methods: ["pourover"] }), { dial: 80, delta: 8 });
  assert.equal(doseAdjustedGrind(kul, "pourover", 72, 20, 40, { enabled: true, percent: 20, methods: ["immersion"] }), null);
  assert.ok(doseAdjustedGrind(kul, "immersion", 85, 20, 40, { enabled: true, percent: 20, methods: ["immersion"] }));
});

test("roast nudge: the grind moves by the bag's roast shift minus the recipe's (else the baseline's)", () => {
  const L = [
    { id: "light", label: "Light", grindShift: -5 }, { id: "medium-light", label: "Medium-light", grindShift: 0 },
    { id: "medium", label: "Medium", grindShift: 5 }, { id: "dark", label: "Dark", grindShift: 15 },
  ];
  const [light, ml, med, dark] = L;
  assert.equal(roastPercent("pourover", light, null, L), null); // off by default
  const ON = { ...DEFAULT_ROAST_NUDGE, enabled: true };
  // No recipe roast → the baseline (medium-light): a light bag goes 5% finer, a dark one 15% coarser.
  assert.deepEqual(roastPercent("pourover", light, null, L, ON), { percent: -5, from: ml, assumed: true });
  assert.equal(roastPercent("pourover", dark, null, L, ON).percent, 15);
  // A recipe written for medium: a light bag is 10% finer than it; the same roast → nothing.
  assert.deepEqual(roastPercent("pourover", light, med, L, ON), { percent: -10, from: med, assumed: false });
  assert.equal(roastPercent("pourover", med, med, L, ON), null);
  assert.equal(roastPercent("pourover", ml, null, L, ON), null); // bag = baseline
  assert.equal(roastPercent("pourover", null, med, L, ON), null); // the bag's roast isn't a known level
  // Settings: off, other methods, your own shifts, another baseline.
  assert.equal(roastPercent("pourover", light, null, L, { ...ON, enabled: false }), null);
  assert.equal(roastPercent("espresso", light, null, L, { ...ON, methods: ["pourover"] }), null);
  assert.equal(roastPercent("pourover", light, null, L, { ...ON, shifts: { light: -12 } }).percent, -12);
  assert.equal(roastShift(light, { ...ON, shifts: { light: -12 } }), -12);
  assert.equal(roastPercent("pourover", light, null, L, { ...ON, baseline: "dark" }).percent, -20);
  assert.equal(roastPercent("pourover", light, null, L, { ...ON, baseline: "nope" }), null);
  // Applied to a grinder: K-Ultra fixture pour-over 64–80 (16 clicks), −10% → −1.6 → 2 clicks finer.
  assert.deepEqual(shiftGrind(kul, "pourover", 72, -10), { dial: 70, delta: -2 });
  assert.equal(shiftGrind(kul, "pourover", 72, 0), null);
  // Roast and dose add up before rounding: −10% (lighter) + 20% (double dose) = +10% → +1.6 → 2 clicks coarser.
  assert.equal(shiftGrind(kul, "pourover", 72, -10 + dosePercent("pourover", 20, 40)).dial, 77);
});

test("Work Horse scaled to 35g / 460g pours ~229g then lands on 460g — not 560g", () => {
  const wh = catalogRecipe("work-horse");
  const s = scaleSteps(wh.steps, wh.waterG, 460);
  const targets = s.map((x) => x.targetWaterG);
  assert.ok(Math.abs(targets[0] - 229) <= 1, `first pour ${targets[0]}`);
  assert.equal(Math.max(...targets), 460);
  assert.equal(targets.at(-1), 460);
  assert.match(s[1].label, /460g/);
});

test("ratio toggles hold whichever amount was edited last (coffee by default)", () => {
  assert.deepEqual(applyRatio(20, 320, 2, null), { doseG: 20, waterG: 40 });
  assert.deepEqual(applyRatio(20, 320, 15, "dose"), { doseG: 20, waterG: 300 });
  assert.deepEqual(applyRatio(20, 320, 16, "water"), { doseG: 20, waterG: 320 });
  assert.deepEqual(applyRatio(20, 320, 13, "water"), { doseG: 24.6, waterG: 320 });
});

test("matching rules drop tried, avoided, and whatever switched-on Do-not-include tags match (cinnamon / co-ferment / funk)", () => {
  const ctx = {
    tastings: [{ name: "Finca Ejemplo", roaster: "Salt & Pepper Coffee Roasters" }],
    avoids: [{ name: "'Tis the Sample 2026", roaster: "Salt & Pepper Coffee Roasters" }],
    stash: [{ name: "Holiday Blend 2026", roaster: "Equator Coffees", status: "unopened" }],
    prefs: switchOnExcludes(loadTasteDefaults().prefs, ["cinnamon", "coferment", "funk"]),
  };
  const c = (o) => ({ kind: "pick", name: "X", roaster: "R", ...o });
  const { kept, dropped } = applyMatchingRules(
    [
      c({ name: "Finca Ejemplo", roaster: "Salt and Pepper" }),
      c({ name: "Tis the Sample 2026", roaster: "Salt & Pepper" }),
      c({ name: "Spiced Lot", processMethod: "Cinnamon anaerobic" }),
      c({ name: "Fruit Bomb", processMethod: "Red-fruits co-ferment" }),
      c({ name: "Holiday Blend 2026", roaster: "Equator" }),
      c({ name: "Clean Ethiopia", roaster: "Onyx", processMethod: "Washed", tastingNotes: "peach, jasmine" }),
      c({ name: "Anaerobic Gesha", roaster: "Onyx", processMethod: "Anaerobic natural", tastingNotes: "strawberry, cacao", funkRisk: "Moderate — clean anaerobic" }),
    ],
    ctx,
  );
  assert.deepEqual(kept.map((k) => k.name), ["Clean Ethiopia", "Anaerobic Gesha"]);
  assert.equal(dropped.length, 5);
});

import { extractFromHtml, draftFromOcrText, importFromProductText, importLinkWithSearch } from "../dist/server/imports.js";

test("label and product imports keep processing and explicit decaffeination", () => {
  const label = "Coffee: Test Lot\nOrigin: Colombia\nProcess: Washed\nDecaffeination: Swiss Water";
  const url = "https://roaster.example/products/test";
  const results = [
    draftFromOcrText(label),
    importFromProductText(label).draft,
    extractFromHtml(label.split("\n").map((line) => `<p>${line}</p>`).join(""), url).draft,
  ];
  for (const draft of results) {
    assert.equal(draft?.processMethod, "Washed");
    assert.equal(draft?.decaffeination, "swiss-water");
  }
});

test("link import: JSON-LD product with a one-paragraph description splits fields at sentence ends", () => {
  const h = `<html><head><meta property="og:type" content="product"><script type="application/ld+json">{"@type":"Product","name":"Kenya Kiambu AA","brand":{"name":"Example Roasters"},"description":"Tasting notes: blackcurrant, grapefruit, demerara. Origin: Kenya. Process: Washed. Roast level: Light. 12 oz bag.","offers":{"price":"24.00"}}</script></head><body><main>x</main></body></html>`;
  const r = extractFromHtml(h, "http://x");
  assert.ok(r.found);
  assert.deepEqual(
    { ...r.draft, url: undefined },
    { name: "Kenya Kiambu AA", roaster: "Example Roasters", origin: "Kenya", processMethod: "Washed", roastLevel: "Light", tastingNotes: "blackcurrant, grapefruit, demerara", amountG: 340, price: 24, url: undefined },
  );
});

test("link import preserves explicitly stated currency without guessing USD", () => {
  const html = (currency) => `<html><head><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Morning coffee", offers: { price: 25, ...(currency ? { priceCurrency: currency } : {}) } })}</script></head></html>`;
  assert.equal(extractFromHtml(html("USD"), "https://example.org/").draft.priceCurrency, "USD");
  assert.equal(extractFromHtml(html("CAD"), "https://example.org/").draft.priceCurrency, "CAD");
  assert.equal(extractFromHtml(html(""), "https://example.org/").draft.priceCurrency, undefined);
});

test("link import: labelled page text works; never invents a name without product markup", () => {
  const r = extractFromHtml('<html><body><main><h1>Ethiopia Guji</h1><p>Origin: Ethiopia, Guji zone</p><p>Process: Natural</p><p>Tasting Notes: Blueberry, jasmine | 12 oz</p></main></body></html>', "http://y");
  assert.ok(r.found);
  assert.equal(r.draft.origin, "Ethiopia, Guji zone");
  assert.equal(r.draft.processMethod, "Natural");
  assert.equal(r.draft.name, undefined);
});

test("link import: non-product page → honest empty state", () => {
  const r = extractFromHtml('<html><head><meta property="og:type" content="website"><meta property="og:title" content="About us"></head><body><main><p>We make furniture.</p></main></body></html>', "http://z");
  assert.equal(r.found, false);
  assert.equal(r.message, "No coffee details were found on that page.");
});

test("photo OCR text → draft", () => {
  const d = draftFromOcrText("ONYX COFFEE LAB\nCoffee: Southern Weather\nRoaster: Onyx Coffee Lab\nOrigin: Colombia\nProcess: Washed\nMedium Light Roast\nRoasted on: 11/10/2026\nNet wt 12 oz");
  assert.equal(d.name, "Southern Weather");
  assert.equal(d.roaster, "Onyx Coffee Lab");
  assert.equal(d.roastDate, "2026-11-10");
  assert.equal(d.amountG, 340);
});

import { extractFromShopify, importFromLink } from "../dist/server/imports.js";
import http from "node:http";

const SHOP_PRODUCT = {
  title: "Selfnovation – Costa Rican Milenio Single Origin",
  vendor: "Turtle Beans",
  type: "Coffee",
  tags: ["Costa Rica", "Experimental", "Light Roast", "Single Origin"],
  price: 2400,
  variants: [{ title: "12 oz / Whole Bean", option1: "12 oz", price: 2400, available: true }, { title: "2 lb / Whole Bean", option1: "2 lb", price: 6000, available: true }],
  // Label and value in separate elements — the layout the old extractor missed.
  description: "<p>A bright, sweet lot from the Milenio farm.</p><div class='specs'><div><h5>Region</h5><p>Tarrazú</p></div><div><h5>Producer</h5><p>Finca Milenio</p></div><div><h5>Variety</h5><p>Catuaí, Caturra</p></div><div><h5>Altitude</h5><p>1,700 masl</p></div><div><h5>Process</h5><p>Anaerobic Honey</p></div><div><h5>Tasting Notes</h5><p>Strawberry, panela, cacao nib</p></div></div>",
};

test("Shopify product data: separate-element labels, tags, variants, price", () => {
  const d = extractFromShopify(SHOP_PRODUCT, "https://x/products/selfnovation");
  assert.equal(d.name, "Selfnovation – Costa Rican Milenio Single Origin");
  assert.equal(d.roaster, "Turtle Beans");
  assert.equal(d.origin, "Costa Rica"); // from tags (description has no Origin label)
  assert.equal(d.processMethod, "Anaerobic Honey");
  assert.equal(d.tastingNotes, "Strawberry, panela, cacao nib");
  assert.equal(d.roastLevel, "Light");
  assert.equal(d.price, 24);
  assert.equal(d.amountG, 340);
  assert.equal(d.details, "Region: Tarrazú");
  assert.equal(d.producer, "Finca Milenio");
  assert.equal(d.variety, "Catuaí, Caturra");
  assert.equal(d.elevation, "1,700 masl");
  assert.equal(d.evidence, true);
});

test("page markup: <dt>/<dd> list and table rows", () => {
  const dl = extractFromHtml('<html><head><meta property="og:type" content="product"><meta property="og:title" content="Gesha Village"></head><body><main><h1>Gesha Village</h1><dl><dt>Origin</dt><dd>Ethiopia</dd><dt>Process</dt><dd>Natural</dd><dt>Tasting notes</dt><dd>Jasmine, bergamot</dd></dl></main></body></html>', "http://y");
  assert.ok(dl.found);
  assert.equal(dl.draft.origin, "Ethiopia");
  assert.equal(dl.draft.processMethod, "Natural");
  assert.equal(dl.draft.tastingNotes, "Jasmine, bergamot");
  const tbl = extractFromHtml('<html><head><meta property="og:type" content="product"><meta property="og:title" content="Kenya AA coffee"></head><body><main><table><tr><td>Country</td><td>Kenya</td></tr><tr><td>Varietal</td><td>SL28</td></tr><tr><td>Roast</td><td>Light</td></tr></table></main></body></html>', "http://z");
  assert.equal(tbl.draft.origin, "Kenya");
  assert.equal(tbl.draft.roastLevel, "Light");
  assert.equal(tbl.draft.variety, "SL28");
});

test("link import end-to-end: Shopify data used even when the page itself is blocked (429)", async () => {
  const srv = http.createServer((req, res) => {
    if (req.url.endsWith(".js")) { res.writeHead(200, { "content-type": "application/javascript" }); return res.end(JSON.stringify(SHOP_PRODUCT)); }
    res.writeHead(429, { "content-type": "text/plain" }); res.end("Too Many Requests");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  process.env.IMPORT_ALLOW_HOSTS = "127.0.0.1";
  try {
    const r = await importFromLink(`http://127.0.0.1:${srv.address().port}/products/selfnovation-costa-rican-milenio-single-origin`);
    assert.ok(r.found, r.message);
    assert.equal(r.draft.origin, "Costa Rica");
    assert.equal(r.draft.processMethod, "Anaerobic Honey");
    assert.equal(r.draft.amountG, 340);
    assert.ok(r.fields.length >= 8, `fields: ${r.fields.join(", ")}`);
  } finally {
    delete process.env.IMPORT_ALLOW_HOSTS;
    srv.close();
  }
});

test("rate-limited product pages offer a pasted-text fallback", async () => {
  const srv = http.createServer((_req, res) => { res.writeHead(429); res.end(); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  process.env.IMPORT_ALLOW_HOSTS = "127.0.0.1";
  try {
    const r = await importFromLink(`http://127.0.0.1:${srv.address().port}/products/example`);
    assert.equal(r.found, false);
    assert.equal(r.rateLimited, true);
    assert.match(r.message, /429/);
    const pasted = importFromProductText("Coffee: Morning Lot\nRoaster: Example Roasters\nOrigin: Ethiopia\nProcess: Washed\nTasting notes: peach, jasmine\nBag size: 250 g");
    assert.equal(pasted.found, true);
    assert.deepEqual({ name: pasted.draft.name, roaster: pasted.draft.roaster, origin: pasted.draft.origin, process: pasted.draft.processMethod, tasting: pasted.draft.tastingNotes, amount: pasted.draft.amountG },
      { name: "Morning Lot", roaster: "Example Roasters", origin: "Ethiopia", process: "Washed", tasting: "peach, jasmine", amount: 250 });
    assert.equal(importFromProductText("A lovely morning").found, false);
  } finally { delete process.env.IMPORT_ALLOW_HOSTS; srv.close(); }
});

test("link AI search fills gaps only from the requested product and keeps safe fallbacks", async () => {
  const page = { found: true, source: "link", message: "ok", fields: ["name", "origin"], draft: { name: "Morning Lot", origin: "Ethiopia", url: "https://roaster.example/products/morning" } };
  const hit = { found: true, url: "https://roaster.example/products/morning", name: "Different name", roaster: "Example Roasters", origin: "Kenya", processMethod: "Washed", roastLevel: "", tastingNotes: "peach", details: "", amountG: null, price: null };
  let request;
  const deps = { fetchPage: async () => page, available: () => true, checkHost: async () => {}, search: async (o) => { request = o; return hit; } };
  const r = await importLinkWithSearch("https://roaster.example/products/morning?token=secret#x", deps);
  assert.equal(request.url, "https://roaster.example/products/morning");
  assert.equal(r.draft.name, "Morning Lot"); assert.equal(r.draft.origin, "Ethiopia");
  assert.equal(r.draft.processMethod, "Washed"); assert.match(r.message, /AI web search/);
  const price = await importLinkWithSearch("https://roaster.example/products/morning", { ...deps, fetchPage: async () => ({ ...page, draft: { ...page.draft, price: 25 } }), search: async () => ({ ...hit, price: 25, priceCurrency: "gbp" }) });
  assert.equal(price.draft.priceCurrency, "GBP");
  const unsaid = await importLinkWithSearch("https://roaster.example/products/morning", { ...deps, fetchPage: async () => ({ ...page, draft: { ...page.draft, price: 25 } }), search: async () => ({ ...hit, price: 25, priceCurrency: null }) });
  assert.equal(unsaid.draft.priceCurrency, undefined, "no currency stated: none assumed");
  const foreign = await importLinkWithSearch("https://roaster.example/products/morning", { ...deps, fetchPage: async () => ({ ...page, draft: { ...page.draft, price: 25, priceCurrency: "CAD" } }), search: async () => ({ ...hit, price: 25 }) });
  assert.equal(foreign.draft.priceCurrency, "CAD");
  const blocked = { found: false, source: "link", message: "429", rateLimited: true };
  const fallback = await importLinkWithSearch("https://roaster.example/products/morning", { ...deps, fetchPage: async () => blocked });
  assert.equal(fallback.found, true); assert.equal(fallback.draft.name, "Different name");
  const wrongProduct = await importLinkWithSearch("https://roaster.example/products/morning", { ...deps, fetchPage: async () => blocked, search: async () => ({ ...hit, url: "https://roaster.example/products/other" }) });
  assert.deepEqual(wrongProduct, blocked);
  const privateHost = await importLinkWithSearch("http://127.0.0.1/private", { ...deps, fetchPage: async () => blocked, checkHost: async () => { throw new Error("private"); }, search: async () => { throw new Error("should not search"); } });
  assert.deepEqual(privateHost, blocked);
  const unavailable = await importLinkWithSearch("https://roaster.example/products/morning", { ...deps, available: () => false, search: async () => { throw new Error("should not search"); } });
  assert.deepEqual(unavailable, page);
  const error = await importLinkWithSearch("https://roaster.example/products/morning", { ...deps, search: async () => { throw new Error("provider down"); } });
  assert.deepEqual(error, page);
});

test("non-product page with an infobox table (label/value cells) stays an honest empty state", () => {
  const r = extractFromHtml('<html><head><meta property="og:type" content="website"><meta property="og:title" content="Espresso"></head><body><main><h1>Espresso</h1><table class="infobox"><tr><th>Country of origin</th><td>Italy</td></tr><tr><th>Process</th><td>Pressurised brewing</td></tr><tr><th>Notes</th><td>Strong coffee</td></tr></table><p>Espresso is a concentrated form of coffee.</p></main></body></html>', "https://en.wikipedia.org/wiki/Espresso");
  assert.equal(r.found, false, JSON.stringify(r.draft));
  assert.equal(r.message, "No coffee details were found on that page.");
});

test("can-do: a method the grinder can't do has no range and says so in conversions", () => {
  const filter = { id: "f", name: "Filter Mill", units: "clicks", grindRanges: { methods: { pourover: { low: 20, high: 30 }, espresso: { low: 1, high: 2 } }, unsupported: ["espresso"], notes: { espresso: "Burrs too coarse." } } };
  const any = { id: "a", name: "Any Mill", units: "clicks", grindRanges: { methods: { pourover: { low: 60, high: 80 }, espresso: { low: 10, high: 20 } } } };
  assert.equal(canGrind(filter, "espresso"), false);
  assert.equal(canGrind(filter, "pourover"), true);
  assert.equal(rangeFor(filter, "espresso"), null); // a stray range is ignored
  const r = convertSetting(15, any, filter, "espresso");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "unsupported");
  assert.equal(r.message, "Filter Mill can't grind for Espresso. Burrs too coarse.");
  assert.equal(recommend(filter, "espresso").reason, "unsupported");
  assert.equal(convertSetting(70, any, filter, "pourover").ok, true);
});


test("recommended plans validate steps and flag water quantities that cannot be scaled safely", () => {
  const steps = [{ label: "Prepare", atSec: 0, targetWaterG: 0 }, { label: "Bloom", atSec: 0, targetWaterG: 50, detail: "Pour 50 g over 20 seconds" }, { label: "Finish", atSec: 45, targetWaterG: 300 }];
  assert.equal(validateBrewPlan("Morning", 18, 300, steps), null);
  assert.equal(incompleteWaterTarget(steps, 300), false);
  assert.equal(incompleteWaterTarget(steps.slice(0, 2), 300), true);
  assert.equal(incompleteWaterTarget([{ label: "Steep", targetWaterG: null }], 300), false);
  assert.equal(noWaterTargets([{ label: "Bloom", atSec: 0, targetWaterG: null }, { label: "Pour", atSec: 30, targetWaterG: null }]), true);
  assert.equal(noWaterTargets(steps), false);
  assert.equal(noWaterTargets([]), false);
  assert.equal(hasUnscaledQuantities(steps), true);
  assert.equal(hasUnscaledQuantities([{ label: "Wait 30 seconds", detail: "Use 93 °C water" }]), false);
  // A label's own target is rewritten when scaled, so it isn't flagged; other amounts still are.
  assert.equal(hasUnscaledQuantities([{ label: "Pour to 320g", detail: "Switch open — percolation half", targetWaterG: 320 }]), false);
  assert.equal(hasUnscaledQuantities([{ label: "Pour to 320 g", targetWaterG: 320 }]), false);
  assert.equal(hasUnscaledQuantities([{ label: "Pour to 320g", detail: "Then 50 g more", targetWaterG: 320 }]), true);
  assert.equal(hasUnscaledQuantities([{ label: "Bloom with 60g", targetWaterG: 50 }]), true);
  assert.match(validateBrewPlan("", 18, 300, steps), /name/i);
  assert.match(validateBrewPlan("Morning", 18, 300, []), /at least one/i);
  assert.match(validateBrewPlan("Morning", 18, 300, [steps[2], steps[1]]), /step 2.*time/i);
  assert.match(validateBrewPlan("Morning", 18, 300, [steps[2], { ...steps[1], atSec: 50 }]), /step 2.*water/i);
  assert.match(validateBrewPlan("Morning", 18, 200, steps), /step 3.*water/i);
  assert.match(validateBrewPlan("Morning", 18, 300, [{ label: "Bloom", atSec: 0 }, { label: "Finish", atSec: null }]), /step 2.*start time.*seconds/i);
});

test("assistant answers drop Markdown and inline citations", async () => {
  const { plainText } = await import("../dist/shared/assistant.js");
  assert.equal(plainText("The roaster lists it at $25 USD. ([roaster.example](https://roaster.example/products/lot))"), "The roaster lists it at $25 USD.");
  assert.equal(plainText("It's **light** — see [the page](https://roaster.example/lot) for more."), "It's light — see the page for more.");
  assert.equal(plainText("## Notes\n* peach\n* `fig`"), "Notes\n- peach\n- fig");
  assert.equal(plainText("Ratio 1:16, then 3:00 total."), "Ratio 1:16, then 3:00 total.", "ordinary text is untouched");
});

test("a fraction typed as a decimal (a phone's number pad has no slash) is the exact one", async () => {
  const { fractionOf, snapDial, stepDial, fmtGrindNumber } = await import("../dist/shared/grind.js");
  for (const [n, ...texts] of [[1 / 3, "0.33", ".333", "0.3333"], [2 / 3, "0.66", "0.67", "0.667"], [1 / 6, "0.16", "0.17", "0.167"], [5 / 6, "0.83", "0.833"], [1 / 7, "0.14", "0.143"], [1 / 9, "0.11", "0.111"], [1 / 12, "0.083"]])
    for (const t of texts) assert.equal(fractionOf(t), n, t);
  for (const t of ["", "0.", "0.3", "0.1", "0.2", "0.25", "0.5", "0.125", "0.05", "0.08", "0.01", "0.34", "1", "1.33", "5"]) assert.equal(fractionOf(t), null, t);
  const dial = { units: "", grindRanges: { step: 1 / 6, min: 0, max: 10, methods: {} } };
  let v = 5; const seen = [];
  for (let i = 0; i < 6; i++) { v = stepDial(dial, v, 1); seen.push(fmtGrindNumber(v, dial)); }
  assert.deepEqual(seen, ["5⅙", "5⅓", "5½", "5⅔", "5⅚", "6"]);
  assert.equal(snapDial(dial, 5.2), 31 / 6);
  const twelfths = { units: "", grindRanges: { step: 1 / 12, min: 0, max: 10, methods: {} } };
  assert.match(fmtGrindNumber(stepDial(twelfths, 5, 1), twelfths), /1\/12/);
});
