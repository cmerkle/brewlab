// Brewlab items files: export chosen recipes, bags, gear and water from one install and import them into another,
// through the API, with links kept and duplicates skipped (src/shared/items.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-items-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { buildItemsFile, readItemsFile, planImport, runImport, linkedChoice, ITEM_KINDS } = await import("../dist/shared/items.js");

async function instance(name) {
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), `brewlab-items-${name}-`)), "brewlab.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error ?? res.status);
    return j;
  };
  const lists = async () => ({ gear: await call("GET", "/api/gear"), waters: await call("GET", "/api/water"), bags: await call("GET", "/api/inventory"), recipes: await call("GET", "/api/recipes") });
  return { call, lists, close: () => { server.close(); db.close(); } };
}
const ALL = Object.fromEntries(ITEM_KINDS.map((k) => [k, "all"]));

test("export from one install, import into another: links kept, personal details only when chosen, nothing twice", async () => {
  const a = await instance("a"), b = await instance("b");
  try {
    // A: a library grinder with ranges of its own, a custom brewer, a concentrate and a water using it, a bag, a recipe using all of them.
    const lib = (await a.call("GET", "/api/catalog")).gear.find((g) => g.type === "grinder" && g.methods.includes("pourover"));
    const grinder = await a.call("POST", "/api/gear/from-catalog", { catalogId: lib.id });
    const ranges = { ...grinder.grindRanges, methods: { ...grinder.grindRanges.methods, pourover: { low: 11, high: 22 } } };
    await a.call("PUT", `/api/gear/${grinder.id}`, { ...grinder, grindRanges: ranges });
    const brewer = await a.call("POST", "/api/gear", { name: "Example Dripper", type: "brewer", defaultMethod: "pourover", details: "Flat bottom" });
    const stock = await a.call("POST", "/api/water", { name: "Example Stock", volume: 1, volumeUnit: "L", concentrate: true, additives: [{ name: "Epsom salt", amount: 10, unit: "g", gh: 100, kh: 0 }] });
    const water = await a.call("POST", "/api/water", { name: "Example Brew Water", volume: 4, volumeUnit: "L", additives: [{ concentrateId: stock.id, name: "Example Stock", amount: 20, unit: "g" }] });
    const bag = await a.call("POST", "/api/inventory", { name: "Example Lot", roaster: "Example Roasters", variety: "Gesha", producer: "Example Farm", elevation: "1,800 m", amountG: 250, price: 21, notes: "Mine", rating: 4.5, purchaseDate: "2026-11-02" });
    const recipe = await a.call("POST", "/api/recipes", { name: "Example Recipe", brewerId: brewer.id, brewerName: brewer.name, method: "pourover", doseG: 15, waterG: 250, tempC: 94, grinderId: grinder.id, grinderName: grinder.name, grindSetting: 15, waterId: water.id, waterName: water.name, inventoryId: bag.id, steps: [{ label: "Bloom", targetWaterG: 50, atSec: 0 }, { label: "Pour", targetWaterG: 250, atSec: 45 }], notes: "Swirl." });

    const fromA = await a.lists();
    const plain = buildItemsFile(fromA, ALL, { personal: false, app: "test" });
    const exBag = plain.bags.find((x) => x.name === "Example Lot");
    assert.equal(exBag.variety, "Gesha");
    for (const k of ["price", "notes", "rating", "purchaseDate", "photo", "remainingG", "status"]) assert.ok(!(k in exBag), `${k} isn't exported without personal details`);
    assert.equal(buildItemsFile(fromA, ALL, { personal: true }).bags.find((x) => x.name === "Example Lot").price, 21);

    // B: round trip through the file's text.
    const read = readItemsFile(JSON.stringify(buildItemsFile(fromA, ALL, { personal: true })));
    assert.ok(read.ok);
    const plan = planImport(read.file, await b.lists());
    assert.ok(plan.findIndex((p) => p.item.name === "Example Stock") < plan.findIndex((p) => p.item.name === "Example Brew Water"), "a concentrate comes first");
    const out = await runImport(plan, new Set(), b.call);
    assert.deepEqual(out.filter((o) => !o.ok), []);

    const inB = await b.lists();
    const r = inB.recipes.find((x) => x.name === "Example Recipe");
    const g = inB.gear.find((x) => x.id === r.grinderId), br = inB.gear.find((x) => x.id === r.brewerId);
    const w = inB.waters.find((x) => x.id === r.waterId), bg = inB.bags.find((x) => x.id === r.inventoryId);
    assert.equal(g.catalogId, lib.id, "library gear stays linked to the library");
    assert.deepEqual(g.grindRanges.methods.pourover, { low: 11, high: 22 }, "with its own ranges");
    assert.equal(br.name, "Example Dripper");
    assert.equal(br.details, "Flat bottom");
    assert.equal(w.name, "Example Brew Water");
    assert.equal(w.additives[0].concentrateId, inB.waters.find((x) => x.name === "Example Stock").id, "the water adds B's copy of the concentrate");
    assert.deepEqual([bg.name, bg.producer, bg.price, bg.rating, bg.notes, bg.elevationLow], ["Example Lot", "Example Farm", 21, 4.5, "Mine", 1800], "elevation as metres, both ways");
    assert.deepEqual([r.grindSetting, r.tempC, r.steps.length, r.notes, r.method], [15, 94, 2, "Swirl.", "pourover"]);

    // Again: everything is already there.
    const again = planImport(read.file, inB);
    assert.ok(again.every((p) => p.existingId != null));
    assert.deepEqual(await runImport(again, new Set(), b.call), []);
    assert.equal((await b.lists()).recipes.length, inB.recipes.length);

    // Leaving an item out: what linked to it keeps the name only.
    const c = await instance("c");
    try {
      const p3 = planImport(read.file, await c.lists());
      const skip = new Set(p3.filter((p) => p.kind === "bags" || p.item.name === "Example Brew Water"));
      await runImport(p3, skip, c.call);
      const rc = (await c.lists()).recipes.find((x) => x.name === "Example Recipe");
      assert.deepEqual([rc.inventoryId, rc.waterId, rc.waterName], [null, null, "Example Brew Water"]);
      assert.equal((await c.lists()).bags.length, 0);
    } finally { c.close(); }
  } finally { a.close(); b.close(); }
});

test("reading a file: only Brewlab items files, with a reason otherwise", () => {
  const bad = (t) => { const r = readItemsFile(t); assert.equal(r.ok, false); return r.error; };
  assert.match(bad("nope"), /isn't JSON/);
  assert.match(bad(JSON.stringify({ kind: "brewlab-export" })), /full Brewlab export/);
  assert.match(bad(JSON.stringify({ coffeejson: "1.3", recipes: [] })), /tap \+ and choose Import from CoffeeJSON…/);
  assert.match(bad(JSON.stringify({ format: "brewlab-items", version: 2, recipes: [{ name: "x" }] })), /newer Brewlab/);
  assert.match(bad(JSON.stringify({ format: "brewlab-items", version: 1 })), /nothing in it/);
  assert.match(bad(JSON.stringify({ format: "brewlab-items", version: 1, bags: [{ roaster: "x" }] })), /aren't readable/);
  const ok = readItemsFile("﻿" + JSON.stringify({ format: "brewlab-items", version: 1, gear: [{ name: "G", type: "brewer" }] }));
  assert.ok(ok.ok);
  assert.deepEqual([ok.file.recipes, ok.file.bags], [[], []]);
});

test("one item's export: a recipe takes its gear, water (with its concentrate) and coffee; a bag its recipes", () => {
  const data = {
    gear: [{ id: "g-b", name: "Brewer" }, { id: "g-g", name: "Grinder" }, { id: "g-x", name: "Other" }],
    waters: [{ id: 1, name: "Stock", additives: [] }, { id: 2, name: "Brew water", additives: [{ concentrateId: 1 }] }, { id: 3, name: "Other", additives: [] }],
    bags: [{ id: 10, name: "Example Lot" }, { id: 11, name: "Other Lot" }],
    recipes: [{ id: 20, name: "R", brewerId: "g-b", grinderId: "g-g", waterId: 2, inventoryId: 10 }, { id: 21, name: "S", brewerId: "g-x", inventoryId: 11 }],
  };
  const ids = (c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, [...v].sort()]));
  assert.deepEqual(ids(linkedChoice(data, "recipes", 20, { links: true })), { gear: ["g-b", "g-g"], filters: [], waters: [1, 2], bags: [10], recipes: [20] });
  assert.deepEqual(ids(linkedChoice(data, "recipes", 20, { links: false })), { gear: [], filters: [], waters: [], bags: [], recipes: [20] });
  assert.deepEqual(ids(linkedChoice(data, "bags", 10, { links: true, recipes: true })), { gear: ["g-b", "g-g"], filters: [], waters: [1, 2], bags: [10], recipes: [20] });
  assert.deepEqual(ids(linkedChoice(data, "waters", 2, { links: true })), { gear: [], filters: [], waters: [1, 2], bags: [], recipes: [] });
  assert.deepEqual(ids(linkedChoice(data, "gear", "g-x", { links: true })), { gear: ["g-x"], filters: [], waters: [], bags: [], recipes: [] });
});

test("a grinder that states another version isn't the one you have: it's added, and its recipe keeps its own setting", async () => {
  const b = await instance("versions");
  try {
    const mine = await b.call("POST", "/api/gear", { name: "Example Mill", type: "grinder", variants: ["Gen 1"] });
    const file = (variants, extra = {}) => { const r = readItemsFile(JSON.stringify({ format: "brewlab-items", version: 1, gear: [{ id: "x", name: "Example Mill", type: "grinder", variants, ...extra }],
      recipes: [{ id: 1, name: `Cup ${variants}`, doseG: 15, waterG: 250, grinderId: "x", grindSetting: 12, steps: [{ label: "Pour", targetWaterG: 250, atSec: 0 }] }] })); assert.ok(r.ok); return r.file; };
    const run = async (f) => { const plan = planImport(f, await b.lists()); const out = await runImport(plan, new Set(), b.call); assert.ok(out.every((o) => o.ok), JSON.stringify(out)); return plan; };
    const plan = await run(file(["Gen 2"]));
    assert.deepEqual([plan[0].existingId, plan[0].label], [null, "Example Mill (Gen 2)"]);
    let { gear, recipes } = await b.lists();
    const other = gear.find((g) => g.variants?.[0] === "Gen 2");
    assert.ok(other && other.id !== mine.id);
    assert.deepEqual(recipes.map((r) => [r.grinderId, r.grindSetting]), [[other.id, 12]]);
    // Written differently, or not stated: one you have (the same version first), nothing added.
    assert.equal(planImport(file(["GEN-2"]), await b.lists())[0].existingId, other.id);
    assert.equal(planImport(file(["gen1"]), await b.lists())[0].existingId, mine.id);
    assert.ok(planImport(file(null), await b.lists())[0].existingId);
    // Library gear: an older file without a version gets the library's; one stating another version isn't the library's model.
    const lib = { catalogId: "fellow-ode", name: "Fellow Ode (Gen 1)" };
    await run(file(null, lib));
    ({ gear } = await b.lists());
    assert.deepEqual(gear.find((g) => g.catalogId === "fellow-ode").variants, ["Gen 1"]);
    await run(file(["Prototype"], lib));
    ({ gear } = await b.lists());
    assert.equal(gear.filter((g) => g.catalogId === "fellow-ode").length, 1);
    assert.deepEqual(gear.find((g) => g.variants?.[0] === "Prototype").catalogId, null);
  } finally { b.close(); }
});
