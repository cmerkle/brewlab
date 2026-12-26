#!/usr/bin/env node
// Checks the gear & recipe library (catalog/) with the same rules the app uses, and explains
// every problem in plain words. Run: npm run check:catalog   (CI runs it on every pull request)
import fs from "node:fs";
import path from "node:path";

const { loadCatalog, loadWaterCatalog, loadVocab, loadTasteDefaults, loadBrewVocab, loadGearCare, loadCoffeeJsonGear, loadFilterCatalog, CATALOG_DIR } = await import(new URL("../dist/server/catalog.js", import.meta.url));
const { hardness } = await import(new URL("../dist/shared/water.js", import.meta.url));
const c = loadCatalog(CATALOG_DIR, true);
const w = loadWaterCatalog(CATALOG_DIR, true);
const v = loadVocab(CATALOG_DIR, true);
const td = loadTasteDefaults(CATALOG_DIR, true);
const bv = loadBrewVocab(CATALOG_DIR, true);
const gc = loadGearCare(CATALOG_DIR, true);
const fl = loadFilterCatalog(CATALOG_DIR, true);
const problems = [...fl.errors, ...(gc.error ? [`gear-care.json: ${gc.error}`] : []), ...c.errors, ...w.errors, ...(v.error ? [`coffee-vocab.json: ${v.error}`] : []), ...(td.error ? [`taste-defaults.json: ${td.error}`] : []), ...(bv.error ? [`brew-vocab.json: ${bv.error}`] : [])];
const levelIds = v.vocab.roastLevels.map((l) => l.id);
if (new Set(levelIds).size !== levelIds.length) problems.push("coffee-vocab.json: two roast levels share an id");
// CoffeeJSON's gear registry (catalog/coffeejson-gear.json): every library coffeejsonId must be one of its current ids.
const cjGear = loadCoffeeJsonGear(CATALOG_DIR);
if (!cjGear.byId.size) problems.push("coffeejson-gear.json: missing or unreadable");
else for (const g of c.gear) if (g.coffeejsonId && !cjGear.byId.has(g.coffeejsonId))
  problems.push(`${g.id}: coffeejsonId ${g.coffeejsonId} isn't in CoffeeJSON's gear registry${cjGear.alias.has(g.coffeejsonId) ? ` (it's a former id of ${cjGear.alias.get(g.coffeejsonId)})` : ""}`);
// Grinders sharing one CoffeeJSON id must each name another version: a setting on that id is used as it is.
const { versionMatch } = await import(new URL("../dist/shared/variants.js", import.meta.url));
const shared = c.gear.filter((g) => g.type === "grinder" && g.coffeejsonId);
shared.forEach((g, i) => { for (const o of shared.slice(0, i)) if (o.coffeejsonId === g.coffeejsonId && versionMatch(o.variants, g.variants) !== "different")
  problems.push(`${g.id}: ${o.id} has the same coffeejsonId (${g.coffeejsonId}); give each its own version in "variants"`); });

// A water recipe's published GH/KH must match what its additives add up to (within 10%).
for (const t of w.recipes) {
  const h = hardness({ baseId: t.base, volume: t.volume, volumeUnit: t.volumeUnit, additives: t.additives.map((l) => ({ additiveId: l.additive, name: l.additive, amount: l.amount, unit: l.unit })) }, w);
  for (const k of ["gh", "kh"]) {
    const said = t.stated?.[k];
    if (said == null || h[k] == null) continue;
    if (Math.abs(h[k] - said) > Math.max(2, said * 0.1)) problems.push(`water/${t.id}.json: the source says ${k.toUpperCase()} ${said}, the additives add up to ${h[k]}`);
  }
}

// Templates must point at real gear, and gear ids must be unique case-insensitively.
const ids = new Set(c.gear.map((g) => g.id));
for (const t of c.recipes) {
  for (const id of [...t.brewer.ids, ...t.grind.preferredGrinders])
    if (!ids.has(id)) problems.push(`recipes/${t.id}.json: refers to gear "${id}", which isn't in catalog/gear/`);
  if (!t.brewer.ids.length && !t.brewer.categories.length) problems.push(`recipes/${t.id}.json: brewer needs ids or categories`);
}
const seen = new Map();
for (const f of fs.readdirSync(path.join(CATALOG_DIR, "gear"))) {
  const k = f.toLowerCase();
  if (seen.has(k)) problems.push(`gear/${f}: same id as gear/${seen.get(k)} (ids are case-insensitive)`);
  seen.set(k, f);
}

if (problems.length) {
  console.error(`✗ ${problems.length} problem(s) in the library:\n  - ${problems.join("\n  - ")}\n\nSee CONTRIBUTING.md for the format and the rules.`);
  process.exit(1);
}
const withRanges = c.gear.filter((g) => g.grindRanges && Object.keys(g.grindRanges.methods).length).length;
console.log(`✓ Library OK: ${c.gear.length} gear (${withRanges} with sourced grind ranges), ${c.recipes.length} recipe templates, ${w.recipes.length} water recipes (${w.additives.length} additives), ${fl.filters.length} filters.`);
