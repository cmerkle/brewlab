// The accessories a recipe or brew used: a record, never a setting.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-used-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { getSettings } = await import("../dist/server/settings.js");
const A = await import("../dist/shared/accessories.js");
const { changesBetween } = await import("../dist/shared/dialin.js");
const { bodyFor, emptyIdMap } = await import("../dist/shared/items.js");
const { loadBrewVocab } = await import("../dist/server/catalog.js");
const v = loadBrewVocab().vocab;

const db = openDb(path.join(process.env.DATA_DIR, "brewlab.db"));
const server = await new Promise((r) => { const s = createApp(db).app.listen(0, "127.0.0.1", () => r(s)); });
const call = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const find = async (what, id) => (await call("GET", `/${what}`)).body.find((r) => r.id === id);
test.after(() => { server.close(); db.close(); });

test("each piece once, unpicked rows left out", () => {
  assert.deepEqual(A.readAccessories([{ id: "k", name: "Kettle" }, { id: null, name: "" }, { id: "k", name: "Kettle" }, { id: null, name: " Old scale " }]), [{ id: "k", name: "Kettle" }, { id: null, name: "Old scale" }]);
  for (const x of [null, [], "nonsense", [{ id: null, name: "" }]]) assert.equal(A.readAccessories(x), null);
  assert.equal(A.accessoryWords([{ id: "a", name: "Kettle" }, { id: "b", name: "kettle" }, { id: "c", name: "Scale" }]), "kettle, Scale");
  assert.equal(A.accessoriesKey([{ id: "a", name: "Kettle" }, { id: "b", name: "Scale" }]), A.accessoriesKey([{ id: "x", name: "scale" }, { id: "y", name: "kettle" }]));
});

test("what's offered, and what a brew starts with", () => {
  const g = (id, kind, type = "other") => ({ id, kind, type });
  assert.deepEqual(A.usableAccessories([g("k", "Kettle"), g("t", "Tamper"), g("c", "Dosing cup"), g("mine", "Thermometer"), g("none", null), g("m", null, "brewer")], v).map((x) => x.id), ["k", "mine", "none"]);
  const gear = [{ id: "k" }, { id: "s", retiredDate: "2026-01-01" }], u = (id) => ({ id, name: id });
  const brews = [{ brewerId: "m", brewedAt: "2026-01-01", accessories: [u("k"), u("s"), u("gone")] }, { brewerId: "m", brewedAt: "2026-01-02", accessories: null }, { brewerId: "x", brewedAt: "2026-01-03", accessories: [u("s")] }];
  assert.deepEqual(A.startAccessories({ plan: null, brewerId: "m", brews, gear }), [u("k")], "only what's still used");
  assert.deepEqual(A.startAccessories({ plan: [u("s")], brewerId: "m", brews, gear }), [u("s")], "the recipe's as they are");
  assert.equal(A.startAccessories({ plan: null, brewerId: "x", brews, gear }), null);
  assert.equal(A.startAccessories({ plan: null, brewerId: null, brews, gear }), null);
});

test("saved, followed when renamed or deleted, kept for older clients, copied with the recipe", async () => {
  const m = (await call("POST", "/gear", { type: "brewer", name: "Example Dripper", defaultMethod: "pourover" })).body;
  const k = (await call("POST", "/gear", { type: "other", kind: "Kettle", name: "Example Kettle" })).body;
  const base = { name: "Example cup", brewerId: m.id, method: "pourover", doseG: 15, waterG: 250, steps: [] };
  const r = (await call("POST", "/recipes", { ...base, accessories: [{ id: k.id }, { id: m.id, name: "a brewer" }, { id: "nope", name: "Someone's scale" }] })).body;
  const want = [{ id: k.id, name: "Example Kettle" }, { id: null, name: "a brewer" }, { id: null, name: "Someone's scale" }];
  assert.deepEqual((await find("recipes", r.id)).accessories, want, "only an accessory you can see is linked");
  await call("POST", "/brews", { recipeId: r.id, brewerId: m.id, doseG: 15, waterG: 250, accessories: [{ id: k.id }] });
  const b = (await call("GET", "/brews")).body[0];
  assert.deepEqual(b.accessories, [{ id: k.id, name: "Example Kettle" }]);
  assert.equal((await call("PUT", `/recipes/${r.id}`, { ...base, notes: "x" })).status, 200);
  assert.deepEqual((await find("recipes", r.id)).accessories, want);
  assert.equal((await call("PUT", `/brews/${b.id}`, { notes: "nice" })).status, 200);
  assert.equal((await find("brews", b.id)).accessories.length, 1);
  const copy = (await call("POST", `/recipes/${r.id}/copy`)).body;
  if (copy?.id) assert.deepEqual((await find("recipes", copy.id)).accessories, want);
  await call("PUT", `/gear/${k.id}`, { ...k, name: "New Kettle" });
  for (const what of ["brews", "recipes"]) assert.equal((await find(what, what === "brews" ? b.id : r.id)).accessories[0].name, "New Kettle");
  const tools = assistantContext(db, 1, getSettings(db, 1)).tools, said = (name, args) => JSON.stringify(tools.find((t) => t.name === name).run(args).result);
  assert.match(said("get_recipe", { id: r.id }), /"accessories":"New Kettle/);
  assert.match(said("brew_stats", { period: "all", groupBy: "accessory" }), /New Kettle/);
  assert.match(said("brew_setup", { recipeId: r.id }), /"accessories":"New Kettle/);
  await call("DELETE", `/gear/${k.id}`);
  assert.deepEqual((await find("brews", b.id)).accessories, [{ id: null, name: "New Kettle" }]);
  await call("PUT", `/recipes/${r.id}`, { ...base, accessories: null });
  assert.equal((await find("recipes", r.id)).accessories, null);
});

test("another accessory isn't another setup; items relink", () => {
  const b = (id, accessories) => ({ id, brewerId: "m", brewedAt: `2026-01-0${id}`, doseG: 15, waterG: 250, accessories });
  assert.deepEqual(changesBetween(b(1, [{ id: "k", name: "K" }]), b(2, null), []), []);
  const ids = emptyIdMap(); ids.gear.set("a", "here");
  assert.deepEqual(bodyFor("recipes", { name: "R", accessories: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }, ids).accessories.map((x) => x.id), ["here", null]);
});
