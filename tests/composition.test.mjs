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
  assert.deepEqual(C.tidyComponents([{ origin: "  Brazil ", pct: 60.04 }, { origin: "", name: " " }]), [{ name: null, origin: "Brazil", processMethod: null, variety: null, species: null, producer: null, elevation: null, pct: 60 }], "trimmed, empty dropped");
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

test("Brewlab JSON item files carry species and components", () => {
  assert.ok(FIELDS.bags.includes("species") && FIELDS.bags.includes("components"));
});
