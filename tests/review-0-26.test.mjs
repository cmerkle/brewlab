// Filters, thirds dials and the Aiden's basket through the API, as older pages and older brews send them.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-review-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = path.join(tmp, "none");
process.env.DISABLE_CRON = "1";
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { placeFilters } = await import("../dist/server/routes-filters.js");
const { fmtGrindMove, valueToDial, inThirds } = await import("../dist/shared/grind.js");

let n = 0;
async function withApp(run) {
  const { app, db } = createApp(openDb(path.join(tmp, `${n++}.db`)));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const out = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(out)}`);
    return out;
  };
  try { await run({ call, db }); } finally { server.closeAllConnections(); server.close(); }
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} is not ${b}`);

test("a filter without a place gets the one it was shown with, once; past brews get it too and can be undone after an edit", () => withApp(async ({ call, db }) => {
  const paper = await call("POST", "/filters", { name: "Round Paper", material: "paper", fits: ["aeropress"] });
  const b = await call("POST", "/brews", { doseG: 15, waterG: 220, method: "aeropress", filters: [{ id: paper.id }] });
  db.prepare("UPDATE brews SET filters=? WHERE id=?").run(JSON.stringify([{ id: paper.id, name: "Round Paper", n: 1, place: null }]), b.id);
  assert.equal(placeFilters(db), 1);
  assert.equal(JSON.parse(db.prepare("SELECT filters FROM brews WHERE id=?").get(b.id).filters)[0].place, "bottom");
  assert.equal(placeFilters(db), 0, "and not again");
  const old = await call("POST", "/brews", { doseG: 15, waterG: 220, method: "aeropress" });
  assert.deepEqual((await call("POST", `/filters/${paper.id}/past-brews`, { ids: [old.id] })).ids, [old.id]);
  const set = (await call("GET", "/brews")).find((x) => x.id === old.id);
  assert.equal(set.filters[0].place, "bottom");
  await call("PUT", `/brews/${old.id}`, { notes: "Edited since", filters: set.filters });
  assert.deepEqual((await call("POST", `/filters/${paper.id}/past-brews`, { ids: [old.id], undo: true })).ids, [old.id]);
}));

test("a page from before thirds sends 5.1 for 5⅓: read as that on a thirds dial, anywhere else kept", () => withApp(async ({ call }) => {
  const g = (name, step) => call("POST", "/gear", { type: "grinder", name, units: "", grindRanges: { min: 1, max: 11, step, methods: { pourover: { low: 4, high: 6 } } } });
  const thirds = await g("Thirds Dial", 1 / 3), tenths = await g("Tenths Dial", 0.1);
  const base = { doseG: 15, waterG: 250, method: "pourover" };
  near((await call("POST", "/brews", { ...base, grinderId: thirds.id, grindSetting: 5.1 })).grindSetting, 16 / 3);
  near((await call("POST", "/brews", { ...base, grinderId: tenths.id, grindSetting: 5.1 })).grindSetting, 5.1);
  const r = await call("POST", "/recipes", { ...base, name: "Old page", steps: [], grinderId: thirds.id, grindSetting: 5.2 });
  near(r.grindSetting, 17 / 3);
}));

test("steps of 1/8 and 2/3 are shown and moved exactly", () => {
  const dial = (step) => ({ id: "d", name: "D", units: "", grindRanges: { step, min: 0, max: 10, methods: {} } }), eighth = dial(0.125), two = dial(2 / 3);
  assert.match(fmtGrindMove(0.125, eighth), /^0\.125 coarser/);
  near(valueToDial(two, 0.66), 2 / 3);
  assert.equal(inThirds(dial(1 / 3)), true); assert.equal(inThirds(two), false, "only a dial marked in thirds had 5.1 for 5⅓");
});

test("an Aiden brew's basket follows its water when it's made or its amount changes; editing its notes leaves it", () => withApp(async ({ call, db }) => {
  const aiden = await call("POST", "/gear", { type: "brewer", name: "Test Machine", defaultMethod: "batch", profiles: "aiden", automatic: true });
  const small = await call("POST", "/brews", { doseG: 20, waterG: 320, method: "batch", brewerId: aiden.id });
  assert.equal(small.method, "pourover");
  assert.equal((await call("POST", "/brews", { doseG: 60, waterG: 1000, method: "pourover", brewerId: aiden.id })).method, "batch");
  db.prepare("UPDATE brews SET method='batch' WHERE id=?").run(small.id); // as an older version logged it
  assert.equal((await call("PUT", `/brews/${small.id}`, { notes: "Sweet" })).method, "batch");
  assert.equal((await call("PUT", `/brews/${small.id}`, { waterG: 340 })).method, "pourover");
}));

test("filter names with commas and marks survive CoffeeJSON", () => withApp(async ({ call }) => {
  const a = await call("POST", "/filters", { name: "Paper, thin (top)", material: "paper", fits: ["aeropress"] });
  const b = await call("POST", "/filters", { name: "Mesh", material: "metal", fits: ["aeropress"] });
  const r = await call("POST", "/recipes", { name: "Two filters", doseG: 15, waterG: 220, method: "aeropress", steps: [], filters: [{ id: a.id, place: "bottom" }, { id: b.id, place: "top" }] });
  const { document } = await call("GET", `/recipes/${r.id}/coffeejson`);
  const read = await call("POST", "/coffeejson/read", { text: JSON.stringify(document), langs: ["en"], today: "2026-12-27" });
  assert.deepEqual(read.recipes[0].draft.filters.map((f) => [f.name, f.place ?? "bottom"]), [["Paper, thin (top)", "bottom"], ["Mesh", "top"]]);
}));
