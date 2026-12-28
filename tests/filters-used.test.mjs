// Coffee filters on recipes and brews: recording, renaming and deleting, comparisons, and what leaves in files (src/shared/coffeefilter.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-fused-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const C = await import("../dist/shared/coffeefilter.js");
const D = await import("../dist/shared/dialin.js");
const { sameTrialSetup, bracketAdvice } = await import("../dist/shared/brew-trial.js");
const { linkedChoice, buildItemsFile, readItemsFile, planImport, runImport } = await import("../dist/shared/items.js");
const { BREW_FACETS } = await import("../dist/shared/brewfilter.js");
const { loadBrewVocab } = await import("../dist/server/catalog.js");
const vocab = loadBrewVocab().vocab;

async function instance() {
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-fused-db-")), "brewlab.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error ?? res.status);
    return j;
  };
  return { db, call, close: () => { server.close(); db.close(); } };
}
const used = (name, o = {}) => ({ id: null, name, n: 1, place: null, ...o });

test("three states, and what a list can hold", async () => {
  const { call, db, close } = await instance();
  try {
    const paper = await call("POST", "/api/filters", { name: "Example Cone", material: "paper", fits: ["cone-02"] });
    const brew = { doseG: 15, waterG: 250, method: "pourover" };
    const unsaid = await call("POST", "/api/brews", brew), none = await call("POST", "/api/brews", { ...brew, filters: [] });
    assert.deepEqual([unsaid.filters, none.filters], [null, []]);
    const with1 = await call("POST", "/api/brews", { ...brew, filters: [{ id: paper.id, place: "top" }] });
    assert.deepEqual(with1.filters, [{ id: paper.id, name: "Example Cone", n: 1, place: null }], "named by the server; no place on a pour-over");
    const under = await call("POST", "/api/brews", { ...brew, method: "aeropress", filters: [{ id: paper.id }, { id: paper.id, place: "bottom" }] });
    assert.deepEqual(under.filters, [{ id: paper.id, name: "Example Cone", n: 2, place: "bottom" }], "under the coffee unless it says otherwise");
    assert.equal(C.filtersKey([{ id: 1, name: "A", n: 1, place: null }]), C.filtersKey([{ id: 1, name: "A", n: 1, place: "bottom" }]));
    const A = { id: 1, name: "A", n: 1, place: "bottom" }, B = { id: 2, name: "B", n: 1, place: "bottom" }, T = { id: 3, name: "T", n: 1, place: "top" };
    assert.deepEqual(C.tidyFilters([T, A, B, A]), [A, B, A, T], "from the bottom up, and the same one apart is another layer");
    assert.notEqual(C.filtersKey([A, B]), C.filtersKey([B, A]), "the order of a stack counts");
    assert.equal(C.filtersKey([A, B].map((f) => ({ ...f, place: null }))), C.filtersKey([B, A].map((f) => ({ ...f, place: null }))), "but not where no place is asked");
    const shot = await call("POST", "/api/brews", { ...brew, method: "espresso", filters: [{ id: paper.id, place: "bottom" }, { id: paper.id, place: "bottom" }, { name: "Mesh screen", place: "top" }] });
    assert.deepEqual(shot.filters, [{ id: paper.id, name: "Example Cone", n: 2, place: "bottom" }, { id: null, name: "Mesh screen", n: 1, place: "top" }]);
    assert.equal(C.filtersWords(shot.filters), "2 × Example Cone, Mesh screen (top)");
    await assert.rejects(call("POST", "/api/brews", { ...brew, filters: Array.from({ length: 10 }, (_, i) => ({ name: `x${i}` })) }), /At most 9 filters/);
    assert.equal(C.tidyFilters([A, B, A, T]).length, 4, "a fourth line isn't dropped (the forms offer three)");
    assert.deepEqual(C.filterNames([{ ...A, name: "Paper" }, { ...B, name: "PAPER" }]), ["Paper"], "names that differ in capitals count a brew once");
    // An older client's edit leaves them; null clears them.
    assert.equal((await call("PUT", `/api/brews/${shot.id}`, { rating: 4 })).filters.length, 2);
    assert.equal((await call("PUT", `/api/brews/${shot.id}`, { filters: null })).filters, null);
    const r = await call("POST", "/api/recipes", { name: "R", ...brew, filters: [{ id: paper.id }] });
    const { filters: _f, ...old } = r;
    assert.equal((await call("PUT", `/api/recipes/${r.id}`, { ...old, notes: "x" })).filters[0].name, "Example Cone", "a PUT without filters keeps the recipe's");
    assert.equal((await call("POST", `/api/recipes/${r.id}/copy`)).filters[0].id, paper.id);
    await call("POST", "/api/recipes", { name: "R", ...brew, notes: "x" }); // the same but for its filter: not a duplicate

    // A new name reaches every brew and recipe; deleting keeps the name without the link.
    await call("PUT", `/api/filters/${paper.id}`, { ...paper, name: "Renamed Cone" });
    const at = async (id) => (await call("GET", "/api/brews")).find((b) => b.id === id).filters;
    assert.equal((await at(with1.id))[0].name, "Renamed Cone");
    await call("DELETE", `/api/filters/${paper.id}`);
    assert.deepEqual(await at(with1.id), [used("Renamed Cone")]);
    assert.deepEqual((await call("GET", "/api/recipes")).find((x) => x.id === r.id).filters, [used("Renamed Cone")]);
    assert.equal(await at(unsaid.id), null);
    assert.equal(db.prepare("SELECT filters FROM brews WHERE id=?").get(none.id).filters, "[]");
    // A brew sent from a phone after the filter was deleted keeps its name.
    assert.deepEqual((await call("POST", "/api/brews", { ...brew, filters: [{ id: paper.id, name: "Renamed Cone" }] })).filters, [used("Renamed Cone")]);
  } finally { close(); }
});

test("not recorded counts as the same; a recorded change is a change", () => {
  const cup = (id, rating, filters, o = {}) => ({ id, brewedAt: `2026-01-${String(id).padStart(2, "0")}T08:00:00Z`, rating, doseG: 15, waterG: 250, tempC: 93, grinderId: "g", grinderName: "G", grindSetting: 5, brewerId: "b", brewerName: "B", recipeName: "R", filters, ...o });
  const a = [used("Tabbed")], b = [used("Abaca")];
  const fmt = { grind: (_, n) => String(n), temp: (c) => `${c} °C` };
  assert.ok(C.sameFilters(null, a) && C.sameFilters(a, [used("tabbed", { id: 4 })]) && !C.sameFilters(a, b) && !C.sameFilters([], a));
  assert.ok(C.sameFilters([used("x"), used("y")], [used("y"), used("x")]), "in any order");
  assert.deepEqual(D.changesBetween(cup(1, 4, a), cup(2, 4, b), fmt), [{ field: "filter", text: "Filter Tabbed → Abaca" }]);
  assert.deepEqual(D.changesBetween(cup(1, 4, a), cup(2, 4, []), fmt).map((x) => x.text), ["Filter Tabbed → none"]);
  assert.deepEqual(D.changesBetween(cup(1, 4, null), cup(2, 4, b), fmt), []);
  const cups = [cup(1, 4, null), cup(2, 5, a), cup(3, 3, b)];
  assert.deepEqual(D.applyFilter(cups, D.comparableTo(cups[2])).map((x) => x.id), [1, 3], "that filter, and the cups that don't say");
  assert.deepEqual(D.applyFilter(cups, { ...D.ANY, filter: D.FILTER_KEYS.filter(cups[1]) }).map((x) => x.id), [2], "picked by hand: exactly it");
  // The first cup after a switch is weighed against all of them; going back names the filter.
  const next = D.nextCup([cup(1, 5, a), cup(2, 4.5, a), cup(3, 3, b)], fmt, 4);
  assert.deepEqual([next.kind, next.comparable, next.back.map((x) => x.text)], ["back", false, ["Filter Abaca → Tabbed"]]);
  assert.equal(D.bestCup([cup(1, 5, a), cup(2, 5, b), cup(3, 4, null)]).same, 2);
  assert.deepEqual(BREW_FACETS.find((f) => f.id === "filter").get(cup(1, 4, [])), ["No filter"]);
});

test("another paper is never credited to the grind", () => {
  const trial = (id, grindSetting, extraction, filters) => ({ id, userId: 1, brewedAt: `2026-01-0${id}T08:00:00Z`, inventoryId: 1, recipeId: 1, brewerId: "b", brewerName: "B", grinderId: "g", method: "pourover", waterId: null, waterName: null,
    doseG: 15, waterG: 250, tempC: 93, grindSetting, sliders: { extraction }, processTags: [], steps: [], filters });
  const grinder = { id: "g", name: "G", units: "clicks", grindRanges: { min: 0, max: 40, step: 1, methods: { pourover: { low: 15, high: 25 } } } };
  const pair = (x, y) => [trial(2, 24, 1, y), trial(1, 18, 5, x)];
  const say = ([l, p]) => bracketAdvice(l, [p], grinder, vocab)?.changes.map((c) => c.kind) ?? null;
  assert.deepEqual(say(pair(null, null)), ["grind"]);
  assert.deepEqual(say(pair([used("A")], null)), ["grind"], "one that doesn't say still compares");
  assert.equal(say(pair([used("A")], [used("B")])), null);
  assert.equal(sameTrialSetup(...pair([], [used("B")])), false);
});

test("what Brew setup starts with", () => {
  const mine = [{ id: 1, name: "Cone A", fits: ["cone-02"] }, { id: 2, name: "Disc", fits: ["disc-58"] }];
  const v60 = { id: "v60", filterFits: [{ fit: "cone-02" }] };
  const go = (o) => { const s = C.startFilters({ plan: null, brews: [], mine, brewer: v60, method: "pourover", vocab, ...o }); return [s.why, s.filters?.map((f) => f.name) ?? null]; };
  assert.deepEqual(go({}), ["only", ["Cone A"]]);
  assert.deepEqual(go({ mine: [...mine, { id: 3, name: "Cone B", fits: ["cone-02"] }] }), [null, null], "two fit: not guessed");
  const last = { brewerId: "v60", method: "pourover", brewedAt: "2026-01-02", filters: [used("Disc", { id: 2 })] };
  assert.deepEqual(go({ brews: [last, { ...last, brewedAt: "2026-01-03", filters: null }, { ...last, method: "immersion", brewedAt: "2026-01-04", filters: [] }] }), ["last", ["Disc"]]);
  assert.deepEqual(go({ plan: [], brews: [last] }), ["recipe", []], "the recipe says none");
  assert.deepEqual(go({ plan: [used("Gone", { id: 9 })], brews: [last] }), ["last", ["Disc"]], "one you don't have isn't filled in");
  assert.deepEqual(go({ method: "turkish", plan: [used("Cone A", { id: 1 })] }), [null, null]);
  assert.deepEqual(go({ method: "espresso", brewer: { id: "e", filterFits: [{ fit: "disc-58" }] } }), [null, null], "a paper under a shot is a choice, never assumed");
  assert.equal(C.filterField("immersion", { filterFits: [] }, vocab), "quiet");
  assert.equal(C.filterField("immersion", v60, vocab), "shown");
});

test("the Aiden's other basket: a filter that only goes in one isn't used in the other", () => {
  const aiden = { id: "a", filterFits: [{ fit: "wave", methods: ["pourover"] }, { fit: "basket", methods: ["batch"] }] };
  const mine = [{ id: 1, name: "Small", fits: ["wave"] }, { id: 2, name: "Large", fits: ["basket"] }, { id: 3, name: "Mesh", fits: [] }];
  const go = (o) => { const s = C.startFilters({ plan: [used("Small", { id: 1 })], planMethod: "pourover", method: "batch", brews: [], mine, brewer: aiden, vocab, ...o }); return [s.why, s.filters?.map((f) => f.name) ?? null]; };
  assert.deepEqual(go({}), ["only", ["Large"]]);
  const cup = (name, id, brewedAt) => ({ brewerId: "a", method: "batch", brewedAt, filters: [used(name, { id })] });
  assert.deepEqual(go({ brews: [cup("Small", 1, "2026-02-01")] }), ["only", ["Large"]], "last time's was the wrong basket's: passed over");
  assert.deepEqual(go({ brews: [cup("Small", 1, "2026-02-01"), cup("Mesh", 3, "2026-01-01")] }), ["last", ["Mesh"]], "the latest that isn't");
  assert.deepEqual(go({ method: "pourover" }), ["recipe", ["Small"]]);
  assert.deepEqual(go({ mine: [mine[0]] }), [null, null], "better not set than wrong");
  assert.deepEqual(go({ plan: [used("Mesh", { id: 3 })] }), ["recipe", ["Mesh"]], "nobody said it doesn't fit");
  assert.deepEqual(go({ planMethod: "batch" }), ["recipe", ["Small"]], "a batch recipe that says so keeps it");
  assert.deepEqual(go({ plan: [] }), ["recipe", []]);
});

test("two filters of one name stay two; No filter isn't a name", async () => {
  const { call, close } = await instance();
  try {
    const a = await call("POST", "/api/filters", { name: "Example A", material: "paper", fits: [], count: 50 });
    const b = await call("POST", "/api/filters", { name: "Example B", material: "paper", fits: [], count: 50 });
    const both = await call("POST", "/api/brews", { doseG: 15, waterG: 250, method: "pourover", filters: [{ id: a.id }, { id: b.id }] });
    await call("PUT", `/api/filters/${b.id}`, { ...b, name: "Example A" });
    const now = (await call("GET", "/api/brews")).find((x) => x.id === both.id).filters;
    assert.deepEqual(now.map((f) => [f.id, f.name, f.n]), [[a.id, "Example A", 1], [b.id, "Example A", 1]]);
    assert.deepEqual((await call("GET", "/api/filters")).map((f) => f.left), [49, 49]);
    await assert.rejects(call("POST", "/api/filters", { name: "no filter", material: "paper", fits: [] }), /Give it another name/);
    assert.deepEqual(C.tidyFilters([used("No filter")]), []);
  } finally { close(); }
});

test("CoffeeJSON and Brewlab JSON carry the filter", async () => {
  const a = await instance(), b = await instance();
  try {
    const v60 = await a.call("POST", "/api/gear/from-catalog", { catalogId: "hario-v60-02" });
    const paper = await a.call("POST", "/api/filters/from-catalog", { catalogId: "hario-v60-white", size: "02" });
    const mesh = await a.call("POST", "/api/filters", { name: "Example Mesh", material: "metal", fits: [] });
    const base = { name: "R", doseG: 15, waterG: 250, method: "pourover", brewerId: v60.id };
    const one = await a.call("POST", "/api/recipes", { ...base, filters: [{ id: paper.id }] });
    const two = await a.call("POST", "/api/recipes", { ...base, name: "Two", notes: "Mine.", filters: [{ id: mesh.id }, { id: paper.id }] });
    const doc1 = (await a.call("GET", `/api/recipes/${one.id}/coffeejson`)).document, doc2 = (await a.call("GET", `/api/recipes/${two.id}/coffeejson`)).document;
    assert.deepEqual(doc1.recipes[0].filter, { material: "paper", label: paper.name });
    assert.equal(doc1.recipes[0].notes, undefined);
    assert.deepEqual([doc2.recipes[0].filter, doc2.recipes[0].notes], [{ material: "metal", label: "Example Mesh" }, `Mine.\n\nFilters: Example Mesh, ${paper.name}.`]);
    const open = async (on, doc) => (await on.call("POST", "/api/coffeejson/read", { text: JSON.stringify(doc) })).recipes[0];
    // Several come back from Brewlab's own paragraph, which follows them when shared on.
    const many = await open(a, doc2);
    assert.deepEqual([many.draft.filters.map((f) => f.id), many.draft.notes], [[mesh.id, paper.id], "Mine."]);
    const kept = await a.call("POST", "/api/recipes", { ...many.draft, name: "Three", coffeejson: many.carried });
    const shared = async () => { const r = (await a.call("GET", `/api/recipes/${kept.id}/coffeejson`)).document.recipes[0]; return [r.filter?.label, r.notes]; };
    assert.deepEqual(await shared(), ["Example Mesh", `Mine.\n\nFilters: Example Mesh, ${paper.name}.`]);
    await a.call("PUT", `/api/recipes/${kept.id}`, { ...kept, filters: [{ id: paper.id }] });
    assert.deepEqual(await shared(), [paper.name, "Mine."], "the removed one isn't named any more");
    await a.call("PUT", `/api/recipes/${kept.id}`, { ...kept, notes: "Changed.", filters: [{ id: paper.id }, { id: mesh.id }] });
    assert.deepEqual(await shared(), [paper.name, `Changed.\n\nFilters: ${paper.name}, Example Mesh.`]);
    const own = structuredClone(doc2); own.recipes[0].notes = "Filters: any flat ones will do.";
    assert.equal((await open(a, own)).draft.notes, "Filters: any flat ones will do.", "the sender's own words stay");
    assert.deepEqual((await open(a, doc1)).draft.filters, [{ id: paper.id, name: paper.name, n: 1, place: null }], "linked by its exact name");
    const there = await open(b, doc1);
    assert.deepEqual(there.draft.filters, [used(paper.name)]);
    // Saved and shared on: as it came, until the filter changes.
    const carriedOn = await b.call("POST", "/api/recipes", { ...there.draft, coffeejson: there.carried });
    const again = async () => (await b.call("GET", `/api/recipes/${carriedOn.id}/coffeejson`)).document.recipes[0];
    assert.deepEqual((await again()).filter, { material: "paper", label: paper.name });
    const cloth = await b.call("POST", "/api/filters", { name: "Cloth", material: "cloth", fits: [] });
    const { coffeejson: _c, ...rec } = (await b.call("GET", "/api/recipes")).find((x) => x.id === carriedOn.id);
    await b.call("PUT", `/api/recipes/${carriedOn.id}`, { ...rec, filters: [{ id: cloth.id }] });
    assert.deepEqual((await again()).filter, { material: "cloth", label: "Cloth" });
    const plain = await open(b, { ...doc1, recipes: [{ ...doc1.recipes[0], filter: { material: "paper" } }] });
    assert.ok(!plain.draft.filters && /Filter: paper filter\./.test(plain.draft.notes), "a material alone stays in the notes");

    // Brewlab JSON: a brewer takes the filters it brews with along; a recipe takes its own.
    const lists = async (x) => ({ gear: await x.call("GET", "/api/gear"), filters: await x.call("GET", "/api/filters"), waters: [], bags: [], recipes: await x.call("GET", "/api/recipes") });
    const data = await lists(a);
    assert.deepEqual([...linkedChoice(data, "gear", v60.id, { links: true }).filters], [paper.id]);
    const picked = linkedChoice(data, "recipes", two.id, { links: true });
    assert.deepEqual([...picked.filters].sort(), [paper.id, mesh.id].sort());
    const read = readItemsFile(JSON.stringify(buildItemsFile(data, picked, { personal: false })));
    assert.ok(read.ok);
    await b.call("POST", "/api/filters", { name: "Example Mesh", material: "metal", fits: [] });
    const out = await runImport(planImport(read.file, await lists(b)), new Set(), b.call);
    assert.deepEqual(out.filter((o) => !o.ok), []);
    const mine = await b.call("GET", "/api/filters"), got = (await b.call("GET", "/api/recipes")).find((r) => r.name === "Two");
    assert.equal(mine.filter((f) => f.name === "Example Mesh").length, 1, "one it has isn't added again");
    assert.equal(mine.find((f) => f.name === paper.name).catalogId, "hario-v60-white");
    assert.deepEqual(got.filters.map((f) => mine.find((m) => m.id === f.id)?.name), ["Example Mesh", paper.name]);
  } finally { a.close(); b.close(); }
});
