// Puck prep: what's done before the shot and with which tool.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-prep-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { getSettings } = await import("../dist/server/settings.js");
const P = await import("../dist/shared/puckprep.js");
const { changesBetween } = await import("../dist/shared/dialin.js");
const { bodyFor, emptyIdMap } = await import("../dist/shared/items.js");
const { loadBrewVocab } = await import("../dist/server/catalog.js");
const v = loadBrewVocab().vocab;

const db = openDb(path.join(process.env.DATA_DIR, "brewlab.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const call = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const find = async (what, id) => (await call("GET", `/${what}`)).body.find((r) => r.id === id);
test.after(() => { server.close(); db.close(); });
const s = (step, name = null, id = null) => ({ step, id, name });

test("the list's words, in your order, a step twice too", () => {
  assert.deepEqual(P.tidyPrep([s("Knock twice"), s("tamp"), s("stir", "Needles"), s("WDT")], v), [s("Knock twice"), s("Tamp"), s("WDT", "Needles"), s("WDT")]);
  assert.deepEqual(P.prepSteps([s("WDT"), s("Tamp"), s("WDT", "N")]), ["WDT", "Tamp"]);
  assert.equal(P.tidyPrep([], v), null);
  assert.equal(P.readPrep([s(" ")]), null);
  assert.equal(P.prepWords([s("WDT", "Needles"), s("Tamp")]), "WDT (Needles), Tamp");
  for (const d of v.prepSteps) for (const t of d.tools ?? []) assert.ok(v.accessories.some((a) => a.label === t), `${t} is an accessory type`);
});

test("what a brew and a tool start with", () => {
  const brews = [{ brewerId: "m", brewedAt: "2026-01-02", puckPrep: [s("Tamp", "A", "a")] }, { brewerId: "x", brewedAt: "2026-01-03", puckPrep: [s("Tamp", "B", "b")] }];
  assert.equal(P.startPrep({ plan: null, brewerId: "m", brews })[0].name, "A");
  assert.equal(P.startPrep({ plan: [s("WDT")], brewerId: "m", brews })[0].step, "WDT");
  assert.equal(P.startPrep({ plan: null, brewerId: "new", brews }), null);
  // A step's picker: its own kinds, then other puck prep tools and types of your own, never a kettle.
  const g = (id, kind) => ({ id, kind }), all = [g("k", "Kettle"), g("mine", "Funnel"), g("t", "Tamper"), g("w", "WDT tool")];
  assert.deepEqual(P.prepTools("WDT", all, v).map((x) => x.id), ["w", "mine", "t"]);
  assert.deepEqual(P.prepTools("Knock", all, v).map((x) => x.id), ["mine", "t", "w"]);
});

test("saved, followed when a tool is renamed or deleted, kept for older clients, dropped off espresso", async () => {
  const m = (await call("POST", "/gear", { type: "brewer", name: "Example Machine", defaultMethod: "espresso" })).body;
  const t = (await call("POST", "/gear", { type: "other", kind: "Tamper", name: "Example Tamper" })).body;
  const base = { name: "Example shot", brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, steps: [] };
  const r = (await call("POST", "/recipes", { ...base, puckPrep: [{ step: "tamp", id: t.id }, { step: "WDT" }] })).body;
  assert.deepEqual((await find("recipes", r.id)).puckPrep, [s("Tamp", "Example Tamper", t.id), s("WDT")]);
  const made = await call("POST", "/brews", { recipeId: r.id, brewerId: m.id, doseG: 18, waterG: 36, puckPrep: [{ step: "Tamp", id: t.id }] });
  assert.ok(made.status < 300, JSON.stringify(made.body));
  const b = (await call("GET", "/brews")).body[0];
  assert.deepEqual(b.puckPrep, [s("Tamp", "Example Tamper", t.id)]);
  assert.equal((await call("PUT", `/recipes/${r.id}`, { ...base, notes: "x" })).status, 200);
  assert.equal((await find("recipes", r.id)).puckPrep.length, 2, "a client that doesn't know the field keeps it");
  assert.equal((await call("PUT", `/brews/${b.id}`, { notes: "nice" })).status, 200);
  assert.equal((await find("brews", b.id)).puckPrep.length, 1);
  await call("PUT", `/gear/${t.id}`, { ...t, name: "New Tamper" });
  assert.equal((await find("brews", b.id)).puckPrep[0].name, "New Tamper");
  const about = JSON.stringify(assistantContext(db, 1, getSettings(db, 1)).tools.find((t) => t.name === "get_recipe").run({ id: r.id }).result);
  assert.match(about, /Tamp \(New Tamper\), WDT/);
  // Shared as CoffeeJSON and read back.
  const doc = (await call("GET", `/recipes/${r.id}/coffeejson`)).body, text = JSON.stringify(doc);
  assert.match(text, /Puck prep: Tamp \(New Tamper\), WDT\./);
  await call("DELETE", `/gear/${t.id}`);
  assert.deepEqual((await find("recipes", r.id)).puckPrep[0], s("Tamp", "New Tamper"));
  assert.equal((await call("POST", "/recipes", { ...base, name: "x", puckPrep: [{ step: " " }] })).status, 400);
  await call("PUT", `/recipes/${r.id}`, { ...base, method: "pourover" });
  assert.equal((await find("recipes", r.id)).puckPrep, null);
});

test("the tools used: each once a brew, steps by hand left out", () => {
  assert.deepEqual(P.prepToolNames([s("WDT", "Needles"), s("Tap"), s("Distribute", "needles"), s("Tamp", "Big")]).map((x) => x.toLowerCase()), ["needles", "big"]);
  assert.deepEqual(P.prepToolNames(null), []);
});

test("another prep is a change; one not recorded isn't; the note reads back; items relink", () => {
  const x = (puckPrep) => ({ puckPrep });
  assert.equal(P.samePrep([s("Tamp")], null), true);
  assert.equal(P.samePrep([s("Tamp", "A")], [s("Tamp", "B")]), false);
  assert.equal(P.samePrep([s("Tamp"), s("WDT")], [s("WDT"), s("Tamp")]), false, "another order is another prep");
  assert.ok(changesBetween({ id: 1, ...x([s("Tamp")]) }, { id: 2, ...x([s("WDT"), s("Tamp")]) }, []).some((c) => c.field === "prep"));
  for (const l of [[s("WDT", "Needles, 0.3 mm (new)"), s("Knock, twice")], [s("Tap (twice)", "Example Tool"), s("Tamp", "Big (58)")], [s("Tamp")]]) assert.deepEqual(P.readPrepNote(`Hello.\n\n${P.prepNote(l)}`).prep, l);
  assert.equal(P.readPrepNote("Puck prep: do it (well) and (twice)."), null);
  const ids = emptyIdMap(); ids.gear.set("a", "here");
  assert.deepEqual(bodyFor("recipes", { name: "R", puckPrep: [s("Tamp", "A", "a"), s("WDT", "B", "b")] }, ids).puckPrep.map((y) => y.id), ["here", null]);
});
