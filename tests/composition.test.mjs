// A bag's species and a blend's components (src/shared/composition.ts): saved through the API with a summary in the
// bag's own fields, checked (two or more, shares optional but adding up to 100 when all are given), and counted once
// per component value by filters, Insights and metrics. Fictional coffees only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-composition-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const C = await import("../dist/shared/composition.js");
const { BAG_FACETS, bagMatches, varietiesOf } = await import("../dist/shared/stash.js");
const { BREW_FACETS, withBags } = await import("../dist/shared/brewfilter.js");
const { byValue, coffeeValues, rankBy } = await import("../dist/shared/insights.js");
const { FIELDS } = await import("../dist/shared/items.js");
const { loadVocab } = await import("../dist/server/catalog.js");

const db = openDb(path.join(tmp, "composition.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
await call("POST", "/api/setup/complete", {});

const BLEND = [
  { origin: "Brazil", processMethod: "Natural", species: "Arabica", variety: "Yellow Catuaí", producer: "Fazenda Exemplo", elevation: "1,100 m", pct: 60 },
  { origin: "Ethiopia", processMethod: "Washed", species: "Arabica", variety: "Heirloom", pct: 30 },
  { origin: "Vietnam", processMethod: "Natural", species: "Robusta (Canephora)", pct: 10 },
];

test("species are data: the list from the coffee words file", () => {
  assert.deepEqual(loadVocab().vocab.species, ["Arabica", "Robusta (Canephora)", "Liberica", "Excelsa", "Eugenioides", "Stenophylla"]);
});

test("components: tidied, checked (shares optional, all = 100, some < 100), summarised once per value", () => {
  assert.deepEqual(C.tidyComponents([{ origin: "  Brazil ", pct: 60.04 }, { origin: "", name: " " }]), [{ name: null, origin: "Brazil", processMethod: null, variety: null, species: null, producer: null, elevationLow: null, elevationHigh: null, pct: 60 }], "trimmed, empty dropped");
  assert.equal(C.componentsProblem(C.tidyComponents(BLEND)), null);
  assert.equal(C.componentsProblem(C.tidyComponents(BLEND.map((c) => ({ ...c, pct: null })))), null, "no shares at all is fine");
  assert.equal(C.componentsProblem(C.tidyComponents([{ origin: "Brazil", pct: 70 }, { origin: "Ethiopia" }])), null, "some shares under 100 is fine");
  assert.match(C.componentsProblem(C.tidyComponents([{ origin: "Brazil", pct: 70 }, { origin: "Ethiopia", pct: 20 }])), /add up to 90%/);
  assert.match(C.componentsProblem(C.tidyComponents([{ origin: "Brazil", pct: 100 }, { origin: "Ethiopia" }])), /nothing for the components without one/);
  assert.match(C.componentsProblem(C.tidyComponents([{ origin: "Brazil" }, { processMethod: "Washed" }])), /Component 2 needs an origin or a name/);
  assert.match(C.componentsProblem(C.tidyComponents([{ origin: "Brazil" }])), /at least two/);
  assert.equal(C.componentsProblem(C.tidyComponents([{ origin: "Brazil", pct: 33.3 }, { origin: "Peru", pct: 33.3 }, { origin: "Kenya", pct: 33.4 }])), null, "decimals that add up");
  const sum = C.summaryOf(C.tidyComponents([...BLEND, { origin: "Brazil", variety: "Yellow Catuaí, Bourbon", species: "Arabica" }]));
  assert.equal(sum.origin, "Brazil, Ethiopia, Vietnam", "each origin once, in order");
  assert.equal(sum.processMethod, "Natural, Washed");
  assert.equal(sum.species, "Arabica, Robusta (Canephora)");
  assert.equal(sum.variety, "Yellow Catuaí, Heirloom, Bourbon");
  // Elevation: old text read as metres; the bag spans its components (lowest to highest).
  const tall = C.tidyComponents([{ origin: "Brazil", elevation: "1,100 m" }, { origin: "Ethiopia", elevationLow: 1900, elevationHigh: 2100 }, { origin: "Peru", elevation: "high up" }], []);
  assert.deepEqual(tall.map((c) => [c.elevationLow, c.elevationHigh]), [[1100, null], [1900, 2100], [null, null]]);
  assert.deepEqual([C.summaryOf(tall).elevationLow, C.summaryOf(tall).elevationHigh], [1100, 2100]);
  assert.deepEqual(C.elevationsOf({ components: tall }), [1100, 2000], "each component once, a range by its middle");
  const unread = []; C.tidyComponents([{ origin: "Peru", elevation: "high up" }], unread);
  assert.deepEqual(unread, ["Elevation (Peru): high up"]);
  assert.equal(C.blendWords({ components: C.tidyComponents(BLEND) }), "Blend · Brazil 60% · Ethiopia 30% · Vietnam 10%");
  assert.equal(C.blendWords({ origin: "Brazil" }), null, "a single origin isn't a blend");
  assert.equal(C.unstatedWords(C.tidyComponents([{ origin: "Brazil", pct: 80 }, { origin: "Peru" }])), "20% not stated");
  assert.equal(varietiesOf("Caturra, Castillo & Colombia").length, 3, "varietiesOf moved, same behaviour");
});

test("the API saves species and a blend's components, with the summary in the bag's own fields", async () => {
  const single = await call("POST", "/api/inventory", { name: "Test Single", roaster: "Example Roasters", origin: "Kenya", species: "Arabica" });
  assert.equal(single.status, 200);
  assert.equal(single.body.species, "Arabica");
  assert.equal(single.body.components, null);

  const r = await call("POST", "/api/inventory", { name: "Test Blend", roaster: "Example Roasters", origin: "ignored", components: BLEND });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.origin, "Brazil, Ethiopia, Vietnam", "the summary, not what was typed");
  assert.equal(r.body.species, "Arabica, Robusta (Canephora)");
  assert.equal(r.body.producer, "Fazenda Exemplo");
  assert.equal(r.body.components.length, 3);
  assert.equal(r.body.components[2].species, "Robusta (Canephora)");

  // A PUT without components keeps them; shares that don't add up are refused with the reason.
  const kept = await call("PUT", `/api/inventory/${r.body.id}`, { name: "Test Blend renamed" });
  assert.equal(kept.body.components.length, 3);
  const bad = await call("PUT", `/api/inventory/${r.body.id}`, { components: BLEND.map((c, i) => ({ ...c, pct: i ? 10 : 60 })) });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /add up to 80%/);

  // One component left is a single origin: its fields become the bag's.
  const one = await call("PUT", `/api/inventory/${r.body.id}`, { components: [BLEND[1]] });
  assert.equal(one.status, 200);
  assert.equal(one.body.components, null);
  assert.equal(one.body.origin, "Ethiopia");
  assert.equal(one.body.processMethod, "Washed");
  // null = back to a single origin, keeping the fields sent.
  const back = await call("PUT", `/api/inventory/${r.body.id}`, { components: BLEND });
  assert.equal(back.body.components.length, 3);
  const flat = await call("PUT", `/api/inventory/${r.body.id}`, { components: null, origin: "Peru", species: "Arabica" });
  assert.equal(flat.body.components, null);
  assert.equal(flat.body.origin, "Peru");
});

test("filters, search, Insights and metrics count each component's values once; percentages don't weight", async () => {
  const blend = (await call("POST", "/api/inventory", { name: "Facet Blend", roaster: "Sample Coffee Co.", components: BLEND })).body;
  const single = (await call("POST", "/api/inventory", { name: "Facet Single", roaster: "Sample Coffee Co.", origin: "Ethiopia", processMethod: "Washed", species: "Arabica", variety: "Heirloom" })).body;
  const old = { ...single, id: 999, origin: "Blend (several origins)" };
  const facet = (id) => BAG_FACETS.find((f) => f.id === id).get;
  assert.deepEqual(facet("origin")(blend), ["Brazil", "Ethiopia", "Vietnam"]);
  assert.deepEqual(facet("process")(blend), ["Natural", "Washed"]);
  assert.deepEqual(facet("species")(blend), ["Arabica", "Robusta (Canephora)"]);
  assert.deepEqual(facet("variety")(blend), ["Yellow Catuaí", "Heirloom"]);
  assert.equal(facet("blend")(blend), "Blend");
  assert.equal(facet("blend")(single), "Single origin");
  assert.equal(facet("blend")(old), "Blend", "an origin that says blend (components unknown)");
  assert.ok(bagMatches(blend, "vietnam robusta"), "search reaches components");

  const brews = withBags([{ id: 1, inventoryId: blend.id, rating: 5 }, { id: 2, inventoryId: single.id, rating: 3 }], new Map([[blend.id, blend], [single.id, single]]));
  assert.deepEqual(BREW_FACETS.find((f) => f.id === "species").get(brews[0]), ["Arabica", "Robusta (Canephora)"]);

  // Insights: the blend's 5★ counts once toward Ethiopia (with the single's 3★), once toward Brazil and Vietnam.
  const items = brews.map((b) => ({ ...b, bag: b.bag }));
  assert.deepEqual(coffeeValues(blend, "species"), ["Arabica", "Robusta (Canephora)"]);
  // Varieties (Your coffee's card): each component's, each once; a list splits.
  assert.deepEqual(coffeeValues({ id: 7, name: "B", components: [{ origin: "Kenya", variety: "SL28, SL34" }, { origin: "Peru", variety: "SL28" }] }, "variety"), ["SL28", "SL34"]);
  assert.deepEqual(coffeeValues({ id: 8, name: "S", variety: "Bourbon, Typica" }, "variety"), ["Bourbon", "Typica"]);
  assert.deepEqual(coffeeValues({ id: 9, name: "N" }, "variety"), []);
  const r = rankBy(byValue(items, "origin"), (x) => x.value, (x) => x.rating);
  const eth = r.rows.find((x) => x.label === "Ethiopia");
  assert.equal(eth.count, 2);
  assert.equal(eth.avgRating, 4, "unweighted by the blend's 30%");
  assert.equal(r.rows.find((x) => x.label === "Vietnam").count, 1);

  assert.equal((await call("PUT", "/api/settings", { metrics: true })).status, 200);
  const res = await fetch(`${BASE}/metrics`);
  assert.equal(res.status, 200);
  const m = await res.text();
  assert.match(m, /bags_by_species_total\{species="Robusta \(Canephora\)"\} 1\b/);
  assert.match(m, /bags_by_blend_total\{blend="Blend"\} \d/);
  assert.match(m, /bags_by_origin_total\{origin="Vietnam"\} 1\b/);
});

test("variety suggestions: every bag's (blend components too), most used first, in the spelling used most", async () => {
  const bags = [
    { variety: "Gesha, Caturra" }, { variety: "gesha" }, { variety: "Gesha" },
    { variety: "Mixed", components: [{ origin: "Brazil", variety: "Catuaí" }, { origin: "Colombia", variety: "Caturra; Castillo" }] },
    { variety: null },
  ];
  assert.deepEqual(C.varietySuggestions(bags).map((x) => x.name), ["Gesha", "Caturra", "Castillo", "Catuaí"]);
  assert.deepEqual(C.varietySuggestions([]), []);
  // The common list comes after: a bag's own spelling of a listed variety stands for it, and every spelling finds it.
  const common = [{ name: "Gesha", aliases: ["Geisha"], species: "Arabica" }, { name: "Bourbon", aliases: [], species: "Arabica" }, { name: "Conilon", aliases: ["Kouillou"], species: "Robusta (Canephora)" }];
  const mixed = C.varietySuggestions([{ variety: "Geisha" }], common);
  assert.deepEqual(mixed, [{ name: "Geisha", aliases: ["Gesha"] }, { name: "Bourbon", aliases: [] }, { name: "Conilon", aliases: ["Kouillou"] }]);
  const F = await import("../dist/shared/filters.js");
  assert.deepEqual(F.suggestMatches("ges", mixed, []), ["Geisha"]); // their spelling, found by the listed one
  assert.deepEqual(F.suggestMatches("kou", mixed, []), ["Conilon"]);
  assert.deepEqual(F.suggestMatches("geisha", mixed, []), []); // typed in full: nothing to complete
  assert.deepEqual(F.suggestMatches("b", mixed, ["SL28", "bourbon "]), []); // already in the list
  // The vocab's own list: names unique across spellings, each with one of the species.
  const v = JSON.parse(fs.readFileSync(new URL("../catalog/coffee-vocab.json", import.meta.url)));
  assert.ok(v.varieties.length >= 40);
  for (const x of v.varieties) assert.ok(v.species.includes(x.species), x.name);
});

test("suggestions as you type: used values most used first, your Discover lists, gear library brands and burrs", async () => {
  const { ranked } = await import("../dist/server/routes-brew.js");
  assert.deepEqual(ranked(["Hillside", " hillside ", "Hillside", "Ápex", "Apex", null, "", "Bay"]), ["Hillside", "Ápex", "Bay"]);
  await call("POST", "/api/inventory", { name: "Suggest Lot", roaster: "Suggest Roasters", producer: "Finca Ejemplo" });
  await call("POST", "/api/inventory", { name: "Suggest Blend", roaster: "Suggest Roasters", components: [{ origin: "Brazil", producer: "Fazenda Um" }, { origin: "Colombia", producer: "Finca Ejemplo" }] });
  const s = (await call("GET", "/api/suggestions")).body;
  assert.ok(s.roasters.includes("Suggest Roasters") && s.coffees.includes("Suggest Lot"));
  // A blend's producers count per component (not its "Fazenda Um; Finca Ejemplo" summary); used twice ranks above once.
  assert.ok(!s.producers.some((p) => p.includes(";")));
  assert.ok(s.producers.indexOf("Finca Ejemplo") >= 0 && s.producers.indexOf("Finca Ejemplo") < s.producers.indexOf("Fazenda Um"));
  assert.ok(s.brands.includes("Comandante") && s.burrs.length > 0, "the gear library's brands and burrs");
});

test("elevation: text read as metres (ranges, feet, no unit = metres), shown in the person's unit; old values converted once", async () => {
  const E = await import("../dist/shared/elevation.js");
  const p = (t) => { const r = E.parseElevation(t); return r && [Math.round(r.low), r.high == null ? null : Math.round(r.high)]; };
  assert.deepEqual(p("1,900 m"), [1900, null]);
  assert.deepEqual(p("1800-2000 masl"), [1800, 2000]);
  assert.deepEqual(p("1.800 – 2.000 msnm"), [1800, 2000], "dots as thousands");
  assert.equal(p("2000–1800 m"), null, "a range written top first isn't guessed at (numbers that way round are refused too)");
  assert.deepEqual(E.readElevation("2000–1800 m"), { elevationLow: null, elevationHigh: null, note: "Elevation: 2000–1800 m" });
  assert.deepEqual(p("5,000 ft"), [1524, null]);
  assert.deepEqual(p("about 1900"), [1900, null], "no unit: metres");
  assert.deepEqual([p("high up"), p(""), p("12000 m")], [null, null, null]);
  // Only a number or a range, in m or ft (on one end or both); anything else is never guessed at (it goes to the notes).
  assert.deepEqual(p("5,000 ft–6,000 ft"), [1524, 1829], "a unit on both ends");
  assert.deepEqual(p("1,800 m to 2,000 m"), [1800, 2000]);
  assert.deepEqual([p("up to 1900 m"), p("1,8 km"), p("2 lots at 1900 m"), p("-120 m"), p("1800 m–6000 ft")], [null, null, null, null, null], "one end, km, other numbers, negative, mixed units");
  assert.equal(E.parseElevation("1,900 m").exact, true);
  assert.equal(E.parseElevation("approx. 1,900 m").exact, false, "a hedge is read, and flagged");
  assert.deepEqual(E.readElevation("about 1900 m"), { elevationLow: 1900, elevationHigh: null, note: "Elevation as written: about 1900 m" });
  assert.deepEqual(E.readElevation("up to 1900 m", "Kenya"), { elevationLow: null, elevationHigh: null, note: "Elevation (Kenya): up to 1900 m" });
  assert.equal(E.readElevation("1,900 m").note, null);
  assert.equal(E.fmtElevation({ elevationLow: 1900.2, elevationHigh: 1900.4 }), "1,900 m", "ends that round alike show once");
  assert.equal(E.fmtElevation({ elevationLow: 1800, elevationHigh: 2000 }), "1,800–2,000 m");
  assert.equal(E.fmtElevation({ elevationLow: 6000 * E.M_PER_FT, elevationHigh: null }, "ft"), "6,000 ft", "feet typed come back as typed");
  assert.deepEqual(E.tidyElevation(null, 1500), { elevationLow: 1500, elevationHigh: null }, "a high alone is the low");
  assert.deepEqual(E.tidyElevation(2000, 1800), { elevationLow: 2000, elevationHigh: null }, "a high below the low is dropped");

  // The API: numbers; old text read (an older client or items file); what can't be read goes to the notes.
  let r = await call("POST", "/api/inventory", { name: "Elev Numbers", elevationLow: 1800, elevationHigh: 2000 });
  assert.deepEqual([r.body.elevationLow, r.body.elevationHigh], [1800, 2000]);
  r = await call("POST", "/api/inventory", { name: "Elev Text", elevation: "5,000 ft", notes: "Mine." });
  assert.equal(Math.round(r.body.elevationLow), 1524);
  r = await call("POST", "/api/inventory", { name: "Elev Unread", elevation: "very high", notes: "Mine." });
  assert.equal(r.body.elevationLow, null);
  assert.equal(r.body.notes, "Mine.\nElevation: very high");
  r = await call("POST", "/api/inventory", { name: "Elev Hedge", elevation: "around 1,600 m" });
  assert.deepEqual([r.body.elevationLow, r.body.notes], [1600, "Elevation as written: around 1,600 m"], "a hedge: read, and kept as written");
  // A range the wrong way round is refused, not saved as its bottom alone.
  r = await call("POST", "/api/inventory", { name: "Elev Reversed", elevationLow: 1900, elevationHigh: 1800 });
  assert.equal(r.status, 400); assert.match(r.body.error, /top of the elevation range is below the bottom/);
  assert.equal((await call("POST", "/api/inventory", { name: "Elev Reversed Part", components: [{ origin: "Kenya", elevationLow: 2000, elevationHigh: 1500 }, { origin: "Peru" }] })).status, 400);
  assert.equal((await call("POST", "/api/inventory", { name: "Too high", elevationLow: 9000 })).status, 400);
  const num = (await call("POST", "/api/inventory", { name: "Elev Edit", elevationLow: 1200 })).body;
  assert.equal((await call("PUT", `/api/inventory/${num.id}`, { elevation: "1,500-1,700 m" })).body.elevationHigh, 1700, "text from an older client replaces the numbers");
  assert.equal((await call("PUT", `/api/inventory/${num.id}`, { name: "Elev Edit 2" })).body.elevationLow, 1500, "a PUT without elevation keeps it");
  // Clearing only the bottom of a range is refused (it used to save the top as the elevation).
  r = await call("PUT", `/api/inventory/${num.id}`, { elevationLow: null, elevationHigh: 1700 });
  assert.equal(r.status, 400); assert.match(r.body.error, /bottom of the elevation range/);
  // Old text an older client sends on an edit that can't be read goes to the person's notes, after what's there.
  await call("PUT", `/api/inventory/${num.id}`, { notes: "Mine." });
  r = await call("PUT", `/api/inventory/${num.id}`, { elevation: "very high" });
  assert.deepEqual([r.status, r.body.notes, r.body.elevationLow], [200, "Mine.\nElevation: very high", null]);

  // An install from before: text in the old column (and in components) becomes numbers at startup, once.
  const { tidyBags } = await import("../dist/server/bags.js");
  const id = Number(db.prepare("INSERT INTO inventory_items (name, elevation, components, status, createdAt, updatedAt, ownerId) VALUES ('Old Lot', '1700-1900 masl', ?, 'unopened', 'x', 'x', 1)")
    .run(JSON.stringify([{ origin: "Brazil", elevation: "1,100 m" }, { origin: "Peru", elevation: "on a hill" }])).lastInsertRowid);
  assert.equal(tidyBags(db).elevation, 1);
  const row = db.prepare("SELECT elevation, elevationLow, elevationHigh, components FROM inventory_items WHERE id=?").get(id);
  // A blend's own elevation is its components' summary, worked out again once their text is numbers.
  assert.deepEqual([row.elevation, row.elevationLow, row.elevationHigh], [null, 1100, null]);
  assert.deepEqual(JSON.parse(row.components).map((c) => c.elevationLow), [1100, null]);
  assert.equal(db.prepare("SELECT notes FROM bag_notes WHERE bagId=?").get(id).notes, "Elevation (Peru): on a hill", "the unreadable one in the owner's notes");
  assert.equal(tidyBags(db).elevation, 0, "once");
  // Components written pretty-printed (a hand-edited restore) are found too: they're read as JSON, not searched as text.
  const pretty = Number(db.prepare("INSERT INTO inventory_items (name, components, status, createdAt, updatedAt, ownerId) VALUES ('Pretty Lot', ?, 'unopened', 'x', 'x', 1)")
    .run(JSON.stringify([{ origin: "Kenya", elevation: "1,700 m" }, { origin: "Peru", elevation: "1,900 m" }], null, 2)).lastInsertRowid);
  assert.equal(tidyBags(db).elevation, 1);
  assert.deepEqual(JSON.parse(db.prepare("SELECT components FROM inventory_items WHERE id=?").get(pretty).components).map((c) => [c.elevationLow, "elevation" in c]), [[1700, false], [1900, false]]);
  assert.equal(tidyBags(db).elevation, 0, "and only once");

  // Notes still on the bag (an older install) and the owner's own notes are both kept: neither is dropped.
  const { moveBagNotes } = await import("../dist/server/bags.js");
  const old = Number(db.prepare("INSERT INTO inventory_items (name, elevation, notes, status, createdAt, updatedAt, ownerId) VALUES ('Old Notes', 'High on the ridge', 'old note', 'unopened', 'x', 'x', 1)").run().lastInsertRowid);
  db.prepare("INSERT INTO bag_notes (bagId, userId, notes) VALUES (?, 1, 'current note')").run(old);
  tidyBags(db); moveBagNotes(db);
  assert.equal(db.prepare("SELECT notes FROM bag_notes WHERE bagId=?").get(old).notes, "current note\nold note\nElevation: High on the ridge");

  // The unit is each person's setting.
  assert.equal((await call("GET", "/api/setup")).body.settings.elevationUnit, "m");
  assert.equal((await call("PUT", "/api/settings", { elevationUnit: "ft" })).status, 200);
  assert.equal((await call("PUT", "/api/settings", { elevationUnit: "km" })).status, 400);
  await call("PUT", "/api/settings", { elevationUnit: "m" });
});

test("elevation bands: in the person's unit and band size, ordered low to high; facets, Your coffee and group-by read them", async () => {
  const E = await import("../dist/shared/elevation.js");
  const { BAG_FACETS } = await import("../dist/shared/stash.js");
  const { BREW_FACETS, withBags } = await import("../dist/shared/brewfilter.js");
  const { facetOptions } = await import("../dist/shared/filters.js");
  const { coffeeValues } = await import("../dist/shared/insights.js");
  const { groupsOf } = await import("../dist/shared/taste.js");
  assert.equal(E.elevationBand(1800), "1,750–1,999 m", "default 250 m");
  assert.equal(E.elevationBand(1800, "ft"), "5,000–5,999 ft", "default 1,000 ft");
  assert.equal(E.elevationBand(1800, "m", 500), "1,500–1,999 m");
  const blend = { components: C.tidyComponents([{ origin: "Brazil", elevationLow: 1100 }, { origin: "Ethiopia", elevationLow: 1900, elevationHigh: 2100 }]) };
  assert.deepEqual(C.elevationBandsOf(blend), ["1,000–1,249 m", "2,000–2,249 m"], "each component's middle");
  const bags = C.withElevationBands([{ id: 1, name: "A", elevationLow: 1950 }, { id: 2, name: "B", elevationLow: 1200 }, { id: 3, name: "C" }, { id: 4, name: "D", ...blend }], "m", 500);
  assert.deepEqual(bags.map((b) => b.elevationBands), [["1,500–1,999 m"], ["1,000–1,499 m"], [], ["1,000–1,499 m", "2,000–2,499 m"]]);
  assert.deepEqual(facetOptions(bags, BAG_FACETS, [], "elevation", { picked: {}, dates: {} }, () => true).map((o) => o.value), ["1,000–1,499 m", "1,500–1,999 m", "2,000–2,499 m"], "low to high, not by count");
  const brews = withBags([{ inventoryId: 1, rating: 4 }, { inventoryId: 2, rating: 3 }, { inventoryId: 4, rating: 5 }], new Map(bags.map((b) => [b.id, b])));
  const bf = BREW_FACETS.find((f) => f.id === "elevation");
  assert.deepEqual(groupsOf(brews, (b) => bf.get(b), "band").map((g) => [g.label, g.cups.length]), [["1,000–1,499 m", 2], ["1,500–1,999 m", 1], ["2,000–2,499 m", 1]]);
  assert.deepEqual(coffeeValues(bags[3], "elevation"), ["1,000–1,499 m", "2,000–2,499 m"]);
  assert.deepEqual(coffeeValues({ id: 9, name: "Plain", elevationLow: 1300 }, "elevation"), ["1,250–1,499 m"], "without worked-out bands: metres, default band");
  const { sortBags } = await import("../dist/shared/stash.js");
  assert.deepEqual(sortBags(bags.map((b) => ({ ...b, ...(b.components ? C.summaryOf(b.components) : {}), status: "open" })), "elevation", "desc").map((b) => b.name), ["A", "D", "B", "C"],
    "highest first by the middle (D's components span 1,100–2,100 m: 1,600), no elevation last");
  assert.deepEqual(sortBags(bags.map((b) => ({ ...b, status: "open" })), "elevation", "asc").map((b) => b.name).at(-1), "C", "missing stays last either way");
  // The sea-level band (0–249 m) sorts first, not last as if missing.
  const low = C.withElevationBands([{ id: 11, name: "Low", elevationLow: 100 }, { id: 12, name: "Mid", elevationLow: 600 }, { id: 13, name: "Mid2", elevationLow: 300 }], "m");
  assert.deepEqual(facetOptions(low, BAG_FACETS, [], "elevation", { picked: {}, dates: {} }, () => true).map((o) => o.value), ["0–249 m", "250–499 m", "500–749 m"]);
  // Search finds a numeric elevation, in metres or feet, and a band.
  const { bagMatches } = await import("../dist/shared/stash.js");
  assert.ok(bagMatches({ name: "Hill", elevationLow: 1900 }, "1900") && bagMatches({ name: "Hill", elevationLow: 1900 }, "1,900"), "metres");
  assert.ok(bagMatches({ name: "Hill", elevationLow: 1828.8 }, "6000"), "feet");
  assert.ok(bagMatches(bags[0], "1,500–1,999"), "its band");
  assert.ok(!bagMatches({ name: "Hill", elevationLow: 1900 }, "2100"));
  assert.equal((await call("PUT", "/api/settings", { elevationBand: 5 })).status, 400);
  assert.equal((await call("PUT", "/api/settings", { elevationBand: 300 })).status, 200);
  await call("PUT", "/api/settings", { elevationBand: null });
});

test("Discover: a candidate's species, variety, producer and elevation go to its pick and into the Stash", async () => {
  const c = await call("POST", "/api/discover/candidates", { name: "Elev Candidate", roaster: "Example Roasters", processMethod: "Natural", decaffeination: "ea", species: "Arabica", variety: "Gesha", producer: "Example Farm", elevationLow: 1900, elevationHigh: 2100 });
  assert.equal(c.status, 200);
  assert.equal((await call("POST", "/api/discover/candidates", { name: "X", roaster: "Y", elevationLow: 9000 })).status, 400);
  await call("PUT", "/api/settings", { discoverEnabled: true });
  const r = await call("POST", "/api/discover/refresh", {});
  assert.ok(r.status < 300, JSON.stringify(r.body));
  const pick = db.prepare("SELECT * FROM picks WHERE name='Elev Candidate' ORDER BY id DESC").get();
  assert.deepEqual([pick.processMethod, pick.decaffeination], ["Natural", "ea"]);
  assert.deepEqual([pick.species, pick.variety, pick.producer, pick.elevationLow, pick.elevationHigh], ["Arabica", "Gesha", "Example Farm", 1900, 2100]);
  const added = await call("POST", `/api/discover/picks/${pick.id}/add-to-inventory`, {});
  const bag = added.body.item;
  assert.deepEqual([bag.processMethod, bag.decaffeination], ["Natural", "ea"]);
  assert.deepEqual([bag.species, bag.variety, bag.producer, bag.elevationLow, bag.elevationHigh], ["Arabica", "Gesha", "Example Farm", 1900, 2100]);
});

test("Discover: a blend candidate's components go to its pick and into the Stash; ones that don't add up are refused", async () => {
  const parts = [{ origin: "Brazil", processMethod: "Natural", pct: 60, elevationLow: 1100 }, { origin: "Ethiopia", processMethod: "Washed", variety: "Heirloom", pct: 40 }];
  assert.equal((await call("POST", "/api/discover/candidates", { name: "Bad Blend", roaster: "Example Roasters", components: [{ origin: "Brazil", pct: 70 }, { origin: "Peru", pct: 70 }] })).status, 400);
  const c = await call("POST", "/api/discover/candidates", { name: "Candidate Blend", roaster: "Example Roasters", components: parts });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const r = await call("POST", "/api/discover/refresh", {});
  assert.ok(r.status < 300, JSON.stringify(r.body));
  const ed = (await call("GET", "/api/discover/board")).body;
  const pick = ed.latestEdition.picks.find((p) => p.name === "Candidate Blend");
  const row = db.prepare("SELECT * FROM picks WHERE name='Candidate Blend' ORDER BY id DESC").get();
  assert.deepEqual(JSON.parse(row.components).map((x) => [x.origin, x.pct]), [["Brazil", 60], ["Ethiopia", 40]]);
  assert.equal(row.origin, "Brazil, Ethiopia", "a blend's own origin is its components' summary, as on a bag");
  assert.equal(pick.components.length, 2, "the board sends the components parsed");
  const bag = (await call("POST", `/api/discover/picks/${row.id}/add-to-inventory`, {})).body.item;
  assert.deepEqual(bag.components.map((x) => [x.origin, x.processMethod, x.pct]), [["Brazil", "Natural", 60], ["Ethiopia", "Washed", 40]]);
  assert.deepEqual([bag.processMethod, bag.variety, bag.elevationLow], ["Natural, Washed", "Heirloom", 1100]);
  // AI research's blends: shares that don't add up are dropped, never failing the refresh.
  const { coffeeWithComponents } = C;
  const lenient = coffeeWithComponents({ components: [{ origin: "Brazil", pct: 70 }, { origin: "Peru", pct: 70 }] }, true);
  assert.deepEqual([lenient.components.map((x) => x.pct), /shares/.test(lenient.dropped)], [[null, null], true]);
  assert.equal(coffeeWithComponents({ components: [{ pct: 50 }, { pct: 50 }] }, true).components, null, "components with no origin or name can't be kept");
});

test("Brewlab JSON item files carry species and components, and gear its CoffeeJSON id", () => {
  assert.ok(FIELDS.bags.includes("species") && FIELDS.bags.includes("components"));
  assert.ok(FIELDS.gear.includes("coffeejsonId"));
});

test("a folded Other counts a blend's brew once, however many of its origins fold into it", () => {
  // Nine single origins and one brew of a blend of three small ones: the blend's origins all fold into Other.
  const bags = Array.from({ length: 9 }, (_, i) => ({ id: i + 1, origin: `Origin ${i + 1}` }));
  const blend = { id: 99, origin: "Blend", components: JSON.stringify([{ origin: "Tiny A" }, { origin: "Tiny B" }, { origin: "Tiny C" }]) };
  const items = [...bags.flatMap((b, i) => Array.from({ length: 10 - i }, () => ({ bag: b, rating: 4, doseG: 15 }))), { bag: { ...blend, components: JSON.parse(blend.components) }, rating: 5, doseG: 15 }];
  const byOrigin = byValue(items, "origin");
  const r = rankBy(byOrigin, (x) => x.value, (x) => x.rating, 8, undefined, () => 1, (x) => x.src);
  const other = r.rows.find((x) => x.label === "Other");
  // Origins 8 and 9 (3 and 2 brews) and the blend's three: 6 brews, not 8.
  assert.equal(other.count, 6);
  assert.equal(other.foldedValue, 8, "donut geometry uses the category counts while the table deduplicates the brews");
  assert.equal(other.rated, 6);
  assert.equal(other.avgRating, Math.round(((3 + 2) * 4 + 5) / 6 * 10) / 10);
});

test("CoffeeJSON altitudes Brewlab can't take as numbers (above 5,000 m, top below bottom) go to the notes with a warning", async () => {
  const { readCoffeeJson } = await import("../dist/shared/coffeejson.js");
  const { registryLookup, cjVocab } = await import("../dist/server/routes-coffeejson.js");
  const ctx = { gear: [], libraryGrinder: () => null, registry: registryLookup(), vocab: cjVocab(), langs: ["en"], countryName: (c) => c };
  const read = (altitude) => readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "Alt Lot", origin: { type: "single", items: [{ country: "KE", altitude }] } }] }, ctx).beans[0];
  const high = read({ value: 7000, unit: "meter" });
  assert.equal(high.draft.elevationLow, null);
  assert.ok(high.warnings.some((w) => /altitude/i.test(w) && /outside 0/.test(w)), high.warnings.join(" | "));
  assert.match(high.draft.notes ?? "", /Altitude/);
  const rev = read({ min: 2000, max: 1800, unit: "meter" });
  assert.equal(rev.draft.elevationLow, null);
  assert.ok(rev.warnings.some((w) => /top is below its bottom/.test(w)), rev.warnings.join(" | "));
  const ok = read({ min: 5000, max: 6000, unit: "foot" });
  assert.deepEqual([Math.round(ok.draft.elevationLow), Math.round(ok.draft.elevationHigh)], [1524, 1829]);
  assert.ok(!ok.warnings.some((w) => /altitude/i.test(w)));
});

test("research keeps good blend fields, folds a singleton and reports omissions", async () => {
  const { runRefresh } = await import("../dist/server/routes-discover.js");
  const queued = { name: "Queued Blend", roaster: "Sample Roasters", components: [{ origin: "Brazil" }, { origin: "Ethiopia" }] };
  db.prepare("INSERT INTO refresh_candidates (userId, data, createdAt) VALUES (1, ?, CURRENT_TIMESTAMP)").run(JSON.stringify(queued));
  const result = await runRefresh(db, 1, { trigger: "manual" }, {
    researchSupported: () => true,
    llmConfig: () => ({ provider: "fixture" }),
    researchCandidates: async ({ seeds }) => {
      assert.deepEqual(seeds.find((s) => s.name === queued.name).components, queued.components);
      return { seasonNote: "", candidates: [
        { name: "Research Blend", roaster: queued.roaster, components: [
          { origin: "Brazil", name: "x".repeat(201), species: "a".repeat(80), pct: 60, elevationLow: 2000, elevationHigh: 1800 },
          { origin: "Ethiopia", processMethod: false, species: "b".repeat(80), pct: 50, elevationHigh: 2100 },
          "bad component",
        ] },
        { name: "Research Single", roaster: queued.roaster, elevationLow: 1700, elevationHigh: 2400,
          components: [{ origin: "Kenya", species: "Arabica", producer: "Example Farm", elevationLow: 1900 }] },
      ] };
    },
  });
  assert.equal(result.status, "published", result.note);
  assert.match(result.note, /component 1's name.*component 1's elevation.*component 2's processMethod.*component 2's elevation.*component 3.*blend's shares/);
  assert.deepEqual(result.kept[0].components.map((p) => [p.origin, p.pct, p.elevationLow, p.elevationHigh]), [["Brazil", null, null, null], ["Ethiopia", null, null, null]]);
  assert.equal(result.kept[0].species.length, 100, "the summary fits the candidate schema");
  const single = result.kept[1];
  assert.deepEqual([single.origin, single.species, single.producer, single.elevationLow, single.elevationHigh, single.components], ["Kenya", "Arabica", "Example Farm", 1900, null, null]);
  const stored = db.prepare("SELECT origin, elevationLow, elevationHigh FROM picks WHERE editionId=? ORDER BY rank").all(result.editionId);
  assert.deepEqual(stored, [{ origin: "Brazil, Ethiopia", elevationLow: null, elevationHigh: null }, { origin: "Kenya", elevationLow: 1900, elevationHigh: null }]);
});

test("seeds keep board blends and treat a singleton's elevation as one pair", async () => {
  const { runSeed } = await import("../dist/server/seed.js");
  const dir = fs.mkdtempSync(path.join(tmp, "seed-"));
  const seedDb = openDb(path.join(dir, "seed.db"));
  const input = [{ origin: "Brazil", elevationLow: 2000, elevationHigh: 1800 }, { origin: "Ethiopia", elevationHigh: 2100 }];
  fs.writeFileSync(path.join(dir, "assistant-inventory.json"), JSON.stringify({ items: [
    { id: 1, name: "Seed Single", elevationLow: 1700, elevationHigh: 2400, components: [{ origin: "Kenya", elevationLow: 1900 }] },
    { id: 2, name: "Seed Blend", components: input },
  ] }));
  fs.writeFileSync(path.join(dir, "recommendations-board.json"), JSON.stringify({ latestEdition: {
    id: 1, weekLabel: "Example Week", picks: [{ id: 1, name: "Seed Pick", components: input }],
  } }));
  try {
    runSeed(seedDb, dir);
    runSeed(seedDb, dir);
    assert.deepEqual(seedDb.prepare("SELECT elevationLow, elevationHigh FROM inventory_items WHERE id=1").get(), { elevationLow: 1900, elevationHigh: null });
    const bag = seedDb.prepare("SELECT components, notes FROM inventory_items WHERE id=2").get();
    assert.match(bag.notes, /Brazil.*2000 to 1800.*\n.*Ethiopia.*no bottom to 2100/);
    for (const row of [bag, seedDb.prepare("SELECT components FROM picks WHERE id=1").get()]) {
      assert.deepEqual(JSON.parse(row.components).map((p) => [p.origin, p.elevationLow, p.elevationHigh]), [["Brazil", null, null], ["Ethiopia", null, null]]);
    }
  } finally { seedDb.close(); }
});

test("Discover excludes a blend using both its stated process and its components", async () => {
  const { emptyPrefs } = await import("../dist/shared/prefs.js");
  const { runRefresh } = await import("../dist/server/routes-discover.js");
  const prefs = emptyPrefs();
  prefs.processes.exclude.push({ id: "decaf", label: "Decaf", on: true });
  const settings = (await call("GET", "/api/setup")).body.settings;
  await call("PUT", "/api/settings", { prefs });
  const blend = { roaster: "Sample Roasters", kind: "pick", components: [{ origin: "Brazil" }, { origin: "Colombia" }] };
  const candidates = [
    { ...blend, name: "Decaf at blend level", processMethod: "Swiss Water Decaf" },
    { ...blend, name: "Decaf component", components: [{ origin: "Brazil" }, { origin: "Colombia", processMethod: "Swiss Water Decaf" }] },
  ];
  try {
    const manual = await call("POST", "/api/discover/refresh", { candidates });
    assert.equal(manual.body.status, "nothing_to_publish");
    assert.equal(manual.body.dropped.filter((x) => /decaf/i.test(x.reason)).length, 2);
    const researched = await runRefresh(db, 1, { trigger: "manual" }, {
      researchSupported: () => true,
      researchCandidates: async () => ({ candidates, seasonNote: "", weekLabel: "Fixture" }),
      llmConfig: () => ({ provider: "fixture" }),
    });
    assert.equal(researched.status, "nothing_to_publish");
    assert.equal(researched.dropped.filter((x) => /decaf/i.test(x.reason)).length, 2);
  } finally {
    await call("PUT", "/api/settings", { prefs: settings.prefs });
  }
});
