// First-run setup API: an empty install (no seed-data) onboards a stranger with their own gear.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-setup-"));
const emptySeed = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = emptySeed; // a public install ships no personal seed data

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { catalogGear } = await import("../dist/server/catalog.js");
const { readItemsFile } = await import("../dist/shared/items.js");

async function start(file) {
  const { app } = createApp(openDb(path.join(tmp, file)));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  return { server, call, base };
}

test("avoid-list origin and process survive export and restore", async () => {
  const a = await start("avoid-details.db");
  const made = await a.call("POST", "/api/discover/avoids", { name: "Test Coffee", roaster: "Example", origin: "Custom Region", processMethod: "Washed" });
  assert.equal(made.status, 200);
  const exported = (await a.call("GET", "/api/export")).body;
  const b = await start("avoid-details-restored.db");
  assert.equal((await b.call("POST", "/api/setup/restore", exported)).status, 200);
  const row = (await b.call("GET", "/api/discover/avoids")).body.find((x) => x.name === "Test Coffee");
  assert.equal(row.origin, "Custom Region"); assert.equal(row.processMethod, "Washed");
  a.server.closeAllConnections(); a.server.close(); b.server.closeAllConnections(); b.server.close();
});

test("secondary grind settings survive edits, copies, and export/restore", async () => {
  const a = await start("secondary.db");
  const input = { name: "Morning coffee", doseG: 15, waterG: 250, grindSetting: 8, grindSecondary: "E", steps: [] };
  const made = await a.call("POST", "/api/recipes", input);
  assert.equal(made.status, 200);
  assert.equal(made.body.grindSecondary, "E");
  const { grindSecondary: _old, ...oldClient } = input;
  assert.equal((await a.call("PUT", `/api/recipes/${made.body.id}`, oldClient)).body.grindSecondary, "E");
  assert.equal((await a.call("POST", `/api/recipes/${made.body.id}/copy`)).body.grindSecondary, "E");
  const brew = await a.call("POST", "/api/brews", { recipeId: made.body.id, doseG: 15, waterG: 250, grindSetting: 8, grindSecondary: "F" });
  assert.equal(brew.status, 200);
  assert.equal((await a.call("PUT", `/api/brews/${brew.body.id}`, { notes: "Tasty" })).body.grindSecondary, "F");
  const exported = (await a.call("GET", "/api/export")).body;
  const b = await start("secondary-restore.db");
  assert.equal((await b.call("POST", "/api/setup/restore", exported)).status, 200);
  assert.equal((await b.call("GET", "/api/recipes")).body.find((x) => x.id === made.body.id).grindSecondary, "E");
  assert.equal((await b.call("GET", "/api/brews")).body.find((x) => x.id === brew.body.id).grindSecondary, "F");
  a.server.close(); b.server.close();
});

test("secondary adjustment can be configured without grind ranges", async () => {
  const a = await start("secondary-gear.db");
  const gear = await a.call("POST", "/api/gear", { name: "Custom mill", type: "grinder", units: "clicks", grindRanges: { methods: {}, secondaryLabel: "Fine dial" } });
  assert.equal(gear.status, 200);
  assert.equal(gear.body.grindRanges.secondaryLabel, "Fine dial");
  const saved = await a.call("PUT", `/api/gear/${gear.body.id}`, { ...gear.body, grindRanges: { methods: {}, secondaryLabel: "" } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.grindRanges.secondaryLabel, "");
  const exported = (await a.call("GET", "/api/export")).body;
  const b = await start("secondary-gear-restore.db");
  assert.equal((await b.call("POST", "/api/setup/restore", exported)).status, 200);
  assert.equal((await b.call("GET", "/api/gear")).body.find((g) => g.id === gear.body.id).grindRanges.secondaryLabel, "");
  a.server.closeAllConnections(); a.server.close(); b.server.closeAllConnections(); b.server.close();
});

test("fresh install: empty, not onboarded, default settings", async () => {
  const { server, call } = await start("fresh.db");
  const s = (await call("GET", "/api/setup")).body;
  assert.equal(s.onboarded, false);
  assert.equal(s.empty, true);
  assert.deepEqual(
    { tempUnit: s.settings.tempUnit, waterUnit: s.settings.waterUnit, defaultRatio: s.settings.defaultRatio, discoverEnabled: s.settings.discoverEnabled, onExcludes: Object.values(s.settings.prefs).flatMap((x) => x.exclude.filter((t) => t.on)).length },
    { tempUnit: "C", waterUnit: "g", defaultRatio: 16, discoverEnabled: true, onExcludes: 0 },
  );
  assert.equal((await call("PUT", "/api/settings", { tempUnit: "F", defaultRatio: 15 })).body.tempUnit, "F");
  assert.equal((await call("PUT", "/api/settings", { tempUnit: "K" })).status, 400);
  assert.equal((await call("GET", "/api/setup")).body.settings.defaultRatio, 15);
  // Dose → grind adjustment is a setting (on, 20% per doubling, drip methods by default).
  assert.deepEqual(s.settings.doseNudge, { enabled: true, percent: 20, methods: ["rapid", "pourover", "batch"], coefficients: { rapid: 20, pourover: 40, batch: 40, espresso: 0, aeropress: 0, moka: 0, immersion: 0, coldbrew: 0, turkish: 0 } });
  const dn = { enabled: false, percent: 35, methods: ["pourover", "immersion"] };
  assert.deepEqual((await call("PUT", "/api/settings", { doseNudge: dn })).body.doseNudge, dn);
  assert.equal((await call("PUT", "/api/settings", { doseNudge: { ...dn, percent: 150 } })).status, 400);
  assert.equal((await call("PUT", "/api/settings", { doseNudge: { ...dn, methods: ["siphon"] } })).status, 400);
  // Dose → timing adjustment: off, 20% per doubling by default.
  assert.deepEqual(s.settings.timeNudge, { enabled: false, percent: 20 });
  assert.deepEqual((await call("PUT", "/api/settings", { timeNudge: { enabled: true, percent: 12.5 } })).body.timeNudge, { enabled: true, percent: 12.5 });
  assert.equal((await call("PUT", "/api/settings", { timeNudge: { enabled: true, percent: 150 } })).status, 400);
  assert.equal((await call("PUT", "/api/settings", { timeNudge: { enabled: true, percent: -5 } })).status, 400);
  // Roast → grind adjustment: off, medium-light baseline, the vocab's shifts, every method by default.
  assert.deepEqual({ ...s.settings.roastNudge, methods: s.settings.roastNudge.methods.length }, { enabled: false, baseline: "medium-light", shifts: {}, methods: 9 });
  const rn = { enabled: false, baseline: "medium", shifts: { light: -8, dark: 12.5 }, methods: ["pourover"] };
  assert.deepEqual((await call("PUT", "/api/settings", { roastNudge: rn })).body.roastNudge, rn);
  assert.equal((await call("PUT", "/api/settings", { roastNudge: { ...rn, shifts: { light: -80 } } })).status, 400);
  assert.equal((await call("PUT", "/api/settings", { roastNudge: { ...rn, baseline: "Medium Light" } })).status, 400);
  // Every roast level in the data has a grind shift; lighter is never coarser than darker.
  const levels = (await call("GET", "/api/vocab")).body.roastLevels;
  assert.ok(levels.length && levels.every((l, i) => typeof l.grindShift === "number" && (i === 0 || l.grindShift >= levels[i - 1].grindShift)));
  // A recipe keeps the roast it was written for (matched to a level like a bag's), and its copy too.
  const rec = { name: "Roast test", doseG: 15, waterG: 250, steps: [], roastLevel: "light-medium" };
  const made = await call("POST", "/api/recipes", rec);
  assert.equal(made.body.roastLevel, "Medium-light");
  assert.equal((await call("PUT", `/api/recipes/${made.body.id}`, { ...rec, roastLevel: null })).body.roastLevel, null);
  await call("PUT", `/api/recipes/${made.body.id}`, { ...rec, roastLevel: "Dark" });
  assert.equal((await call("POST", `/api/recipes/${made.body.id}/copy`)).body.roastLevel, "Dark");
  server.closeAllConnections(); server.close();
});

test("V60 + a custom Comandante (calibrated pour-over range) → Hoffmann in Comandante clicks", async () => {
  const { server, call } = await start("stranger.db");
  assert.equal((await call("POST", "/api/gear/from-catalog", { catalogId: "hario-v60-02" })).status, 200);
  const c40 = (await call("POST", "/api/gear", {
    name: "Comandante C40", type: "grinder", category: "hand-grinder", units: "clicks",
    grindRanges: { step: 1, methods: { pourover: { low: 22, high: 28 } } },
  })).body;
  assert.equal(c40.category, "hand-grinder");
  const tpls = (await call("GET", "/api/setup/templates")).body;
  const hoff = tpls.find((t) => t.id === "hoffmann-v60");
  assert.ok(hoff, "Hoffmann offered for a V60");
  assert.equal(hoff.grinderName, "Comandante C40");
  assert.equal(hoff.grindSetting, 24); // position 0.3 inside 22–28 → 23.8 → 24
  assert.equal(tpls.filter((t) => t.name === "Show Horse" || t.name.startsWith("Show Horse")).length, 1, "one Show Horse per brewer");
  assert.ok(!tpls.some((t) => /aeropress|french/i.test(t.id)), "only recipes this gear can brew");
  const made = (await call("POST", "/api/recipes/from-templates", { ids: ["hoffmann-v60", "kasuya-4-6"] })).body;
  assert.equal(made.created.length, 2);
  assert.equal(made.created[0].grindSetting, 24);
  assert.equal((await call("POST", "/api/recipes/from-templates", { ids: ["hoffmann-v60"] })).body.skipped, 1, "no duplicates");
  assert.equal((await call("GET", "/api/setup/templates")).body.find((t) => t.id === "hoffmann-v60").alreadyAdded, true);
  assert.equal((await call("POST", "/api/recipes/from-templates", { ids: ["aeropress-default"] })).status, 400);
  assert.equal((await call("POST", "/api/setup/demo")).status, 409, "demo only into an empty install");
  await call("POST", "/api/setup/complete");
  assert.equal((await call("GET", "/api/setup")).body.onboarded, true);
  server.closeAllConnections(); server.close();
});

test("library recipes per brewer: a second V60 gets its own, and items add to the brewer named", async () => {
  const { server, call } = await start("perbrewer.db");
  const a = (await call("POST", "/api/gear/from-catalog", { catalogId: "hario-v60-02" })).body;
  const b = (await call("POST", "/api/gear/from-catalog", { catalogId: "hario-v60-02" })).body;
  assert.notEqual(a.id, b.id);
  const all = (await call("GET", "/api/setup/templates")).body;
  assert.ok(all.some((t) => t.id === "hoffmann-v60" && t.brewerId === a.id) && all.some((t) => t.id === "hoffmann-v60" && t.brewerId === b.id), "each V60 is offered Hoffmann");
  const onlyB = (await call("GET", `/api/setup/templates?brewerId=${b.id}`)).body;
  assert.ok(onlyB.length > 0 && onlyB.every((t) => t.brewerId === b.id), "?brewerId= lists that brewer's only");
  const made = (await call("POST", "/api/recipes/from-templates", { items: [{ id: "hoffmann-v60", brewerId: b.id }] })).body;
  assert.equal(made.created.length, 1);
  assert.equal(made.created[0].brewerId, b.id, "added for the brewer named, not the first V60");
  const again = (await call("GET", `/api/setup/templates?brewerId=${b.id}`)).body;
  assert.equal(again.find((t) => t.id === "hoffmann-v60").alreadyAdded, true);
  assert.equal((await call("GET", `/api/setup/templates?brewerId=${a.id}`)).body.find((t) => t.id === "hoffmann-v60").alreadyAdded, false, "the other V60 still can");
  assert.equal((await call("POST", "/api/recipes/from-templates", { items: [{ id: "aeropress-default", brewerId: a.id }] })).status, 400, "a recipe that brewer can't brew");
  assert.equal((await call("POST", "/api/recipes/from-templates", { items: [{ id: "hoffmann-v60" }] })).status, 400, "items need a brewer");
  assert.equal((await call("GET", "/api/setup/templates?brewerId=nope")).body.length, 0);
  server.closeAllConnections(); server.close();
});

test("demo data loads into an empty install and is fictional", async () => {
  const { server, call } = await start("demo.db");
  const r = await call("POST", "/api/setup/demo");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const gear = (await call("GET", "/api/gear")).body;
  assert.ok(gear.length >= 4 && gear.every((g) => g.catalogId));
  const bags = (await call("GET", "/api/inventory")).body;
  assert.ok(bags.every((b) => /Example Roasters|Sample Coffee Co\./.test(b.roaster)));
  server.closeAllConnections(); server.close();
});

test("restore an export into an empty install; refused when data exists", async () => {
  const a = await start("src.db");
  await a.call("POST", "/api/setup/demo");
  const exported = await (await fetch(a.server.address() && `http://127.0.0.1:${a.server.address().port}/api/export`)).json();
  assert.equal((await a.call("POST", "/api/setup/restore", exported)).status, 409);
  a.server.closeAllConnections(); a.server.close();
  const b = await start("dst.db");
  assert.equal((await b.call("POST", "/api/setup/restore", { hello: 1 })).status, 400);
  const r = await b.call("POST", "/api/setup/restore", exported);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await b.call("GET", "/api/recipes")).body.length, exported.recipes.length);
  assert.equal((await b.call("GET", "/api/setup")).body.onboarded, true);
  b.server.closeAllConnections(); b.server.close();
});

test("restoring an old grinder export converts linked settings once across another export and restore", async () => {
  const a = await start("legacy-click-restore.db");
  const t = new Date().toISOString();
  const old = { app: "brewlab", gear_items: [{ id: "legacy", name: "Old grinder", type: "grinder", units: "", grindRanges: JSON.stringify({ step: 0.1, methods: { pourover: { low: 4, high: 5 } } }), catalogId: "zp6", catalogVersion: 4, createdAt: t, updatedAt: t }],
    recipes: [{ id: 1, name: "Recipe", doseG: 15, waterG: 250, grinderId: "legacy", grindSetting: "4.5", steps: "[]", createdAt: t, updatedAt: t }],
    brews: [{ id: 1, grinderId: "legacy", grindSetting: "4.8", brewedAt: t }] };
  const restored = await a.call("POST", "/api/setup/restore", old);
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.equal((await a.call("GET", "/api/gear")).body[0].units, "clicks");
  assert.equal((await a.call("GET", "/api/recipes")).body[0].grindSetting, 45);
  assert.equal((await a.call("GET", "/api/brews")).body[0].grindSetting, 48);
  const exported = (await a.call("GET", "/api/export")).body;
  const b = await start("new-click-restore.db");
  assert.equal((await b.call("POST", "/api/setup/restore", exported)).status, 200);
  assert.equal((await b.call("GET", "/api/recipes")).body[0].grindSetting, 45);
  assert.equal((await b.call("GET", "/api/brews")).body[0].grindSetting, 48);
  a.server.closeAllConnections(); a.server.close(); b.server.closeAllConnections(); b.server.close();
});

test("C3 ESP upgrade preserves linked and customized settings through export and restore", async () => {
  const a = await start("c3-restore.db");
  const t = new Date().toISOString();
  const old = { app: "brewlab", gear_items: [{ id: "legacy-c3", name: "Directory grinder", type: "grinder", units: "rotations", grindRanges: JSON.stringify({ step: 0.2, adjustmentSpans: { pourover: 0.5 }, methods: { pourover: { low: 1.4, high: 2 } } }), catalogId: "timemore-c3-esp", catalogVersion: 1, createdAt: t, updatedAt: t }], recipes: [{ id: 1, name: "Recipe", doseG: 15, waterG: 250, grinderId: "legacy-c3", grindSetting: "1.5", steps: "[]", createdAt: t, updatedAt: t }], brews: [{ id: 1, grinderId: "legacy-c3", grindSetting: "1.8", brewedAt: t }] };
  assert.equal((await a.call("POST", "/api/setup/restore", old)).status, 200);
  const grinder = (await a.call("GET", "/api/gear")).body[0];
  assert.equal(grinder.units, "clicks");
  assert.equal(grinder.grindRanges.step, 6);
  assert.equal(grinder.grindRanges.adjustmentSpans.pourover, 15);
  assert.equal((await a.call("GET", "/api/recipes")).body[0].grindSetting, 45);
  assert.equal((await a.call("GET", "/api/brews")).body[0].grindSetting, 54);
  const exported = (await a.call("GET", "/api/export")).body;
  const b = await start("c3-restore-again.db");
  assert.equal((await b.call("POST", "/api/setup/restore", exported)).status, 200);
  assert.equal((await b.call("GET", "/api/recipes")).body[0].grindSetting, 45);
  assert.equal((await b.call("GET", "/api/brews")).body[0].grindSetting, 54);
  a.server.closeAllConnections(); a.server.close(); b.server.closeAllConnections(); b.server.close();
});

test("library range reset refuses to mix differing units", async () => {
  const a = await start("different-units.db");
  const t = new Date().toISOString();
  const old = { app: "brewlab", gear_items: [{ id: "custom", name: "Custom grinder", type: "grinder", units: "rotations", grindRanges: JSON.stringify({ methods: { pourover: { low: 1, high: 2 } } }), catalogId: "zp6", catalogVersion: 4, createdAt: t, updatedAt: t }],
    recipes: [{ id: 1, name: "Recipe", doseG: 15, waterG: 250, grinderId: "custom", grindSetting: "1.5", steps: "[]", createdAt: t, updatedAt: t }] };
  assert.equal((await a.call("POST", "/api/setup/restore", old)).status, 200);
  const result = await a.call("POST", "/api/gear/custom/reset-ranges", {});
  assert.equal(result.status, 400);
  assert.match(result.body.error, /different units/);
  const saved = (await a.call("GET", "/api/gear")).body[0];
  assert.equal(saved.units, "rotations");
  assert.deepEqual(saved.grindRanges.methods.pourover, { low: 1, high: 2 });
  const relabel = await a.call("PUT", "/api/gear/custom", { ...saved, units: "clicks" });
  assert.equal(relabel.status, 400);
  assert.match(relabel.body.error, /saved grind settings/);
  assert.equal((await a.call("POST", "/api/gear/custom/convert-to-clicks", { from: "wrong", factor: 90 })).status, 409);
  assert.equal((await a.call("POST", "/api/gear/custom/convert-to-clicks", { from: "rotations", factor: 0 })).status, 400);
  assert.equal((await a.call("POST", "/api/gear/custom/convert-to-clicks", { from: "rotations", factor: 90 })).status, 200);
  assert.equal((await a.call("GET", "/api/recipes")).body[0].grindSetting, 135);
  assert.equal((await a.call("GET", "/api/gear")).body[0].units, "clicks");
  assert.equal((await a.call("POST", "/api/gear/custom/convert-to-clicks", { from: "rotations", factor: 90 })).status, 400);
  a.server.closeAllConnections(); a.server.close();
});

test("an existing install migrates old grinder and linked records on startup only once", async () => {
  const file = path.join(tmp, "old-click-startup.db");
  const db = openDb(file);
  const t = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seededAt', ?)").run(t);
  db.prepare("INSERT INTO gear_items (id, name, type, units, grindRanges, catalogId, catalogVersion, createdAt, updatedAt) VALUES ('legacy', 'Old grinder', 'grinder', '', ?, 'zp6', 4, ?, ?)")
    .run(JSON.stringify({ step: 0.1, methods: { pourover: { low: 4, high: 5 } } }), t, t);
  db.prepare("INSERT INTO recipes (name, doseG, waterG, grinderId, grindSetting, createdAt, updatedAt) VALUES ('Recipe', 15, 250, 'legacy', '4.5', ?, ?)").run(t, t);
  db.prepare("INSERT INTO brews (grinderId, grindSetting, brewedAt) VALUES ('legacy', '4.8', ?)").run(t);
  db.close();
  const a = await start("old-click-startup.db");
  assert.equal((await a.call("GET", "/api/recipes")).body[0].grindSetting, 45);
  assert.equal((await a.call("GET", "/api/brews")).body[0].grindSetting, 48);
  a.server.closeAllConnections(); a.server.close();
  const b = await start("old-click-startup.db");
  assert.equal((await b.call("GET", "/api/recipes")).body[0].grindSetting, 45);
  assert.equal((await b.call("GET", "/api/brews")).body[0].grindSetting, 48);
  b.server.closeAllConnections(); b.server.close();
});

test("an existing install with data is never shown first-run setup", async () => {
  const db = openDb(path.join(tmp, "old.db"));
  const t = new Date().toISOString();
  db.prepare("INSERT INTO gear_items (id, name, type, builtin, createdAt, updatedAt) VALUES ('x','X','other',0,?,?)").run(t, t);
  db.prepare("INSERT INTO meta (key, value) VALUES ('seededAt', ?)").run(t);
  db.close();
  const { server, call } = await start("old.db");
  assert.equal((await call("GET", "/api/setup")).body.onboarded, true);
  server.closeAllConnections(); server.close();
});

test("a dial in thirds saved as 5.1 becomes 5⅓, once, everywhere it's kept", async () => {
  const db = openDb(path.join(tmp, "thirds.db")), t = new Date().toISOString();
  const near = (a, b, m) => assert.ok(Math.abs(Number(a) - b) < 1e-9, `${m ?? ""} ${a} is ${b}`);
  const ode = catalogGear("ode-gen2").grindRanges;
  const add = (id, catalogId, version, r) => db.prepare("INSERT INTO gear_items (id, name, type, units, catalogId, catalogVersion, grindRanges, createdAt, updatedAt) VALUES (?, ?, 'grinder', '', ?, ?, ?, ?, ?)").run(id, id, catalogId, version, JSON.stringify(r), t, t);
  add("mine", "ode-gen2", 5, { ...ode, notation: "thirds" }); // as the library had it
  add("own", null, null, { step: 0.333333, notation: "thirds", contactDial: 1.2, scale: "numbers (5.1 = 5⅓, 5.2 = 5⅔)", methods: { pourover: { low: 4, high: 6 } } });
  add("tenths", null, null, { step: 0.1, notation: "decimal", methods: {} });
  const brew = db.prepare("INSERT INTO brews (recipeName, grinderId, grindSetting, doseG, waterG, brewedAt) VALUES ('B', ?, ?, 20, 320, ?)");
  const ids = [["mine", 5.1], ["mine", 5.2], ["mine", 6], ["mine", 5.5], ["own", 4.1], ["tenths", 5.1]].map(([g, n]) => brew.run(g, n, t).lastInsertRowid);
  const rid = db.prepare("INSERT INTO recipes (name, doseG, waterG, steps, grinderId, grindSetting, coffeejson, createdAt, updatedAt) VALUES ('R', 15, 250, '[]', 'mine', 5.2, ?, ?, ?)").run(JSON.stringify({ raw: {}, base: { grinder: "mine", grindSetting: 5.2 } }), t, t).lastInsertRowid;
  db.prepare("INSERT INTO brew_suggestions (brewId, userId, basis, advice, createdAt) VALUES (?, 1, 'rules', ?, ?)").run(ids[0], JSON.stringify({ changes: [{ kind: "grind", grinderId: "mine", from: 5.1, to: 5.2 }] }), t);
  db.close();
  for (let start = 1; start <= 2; start++) {
    const { db: d } = createApp(openDb(path.join(tmp, "thirds.db")));
    const got = ids.map((id) => d.prepare("SELECT grindSetting g FROM brews WHERE id=?").get(id).g);
    [16 / 3, 17 / 3, 6, 5.5, 13 / 3, 5.1].forEach((n, i) => near(got[i], n, `start ${start}, brew ${i}`));
    const r = d.prepare("SELECT grindSetting, coffeejson FROM recipes WHERE id=?").get(rid);
    near(r.grindSetting, 17 / 3); near(JSON.parse(r.coffeejson).base.grindSetting, 17 / 3);
    const c = JSON.parse(d.prepare("SELECT advice FROM brew_suggestions").get().advice).changes[0];
    near(c.from, 16 / 3); near(c.to, 17 / 3);
    const ranges = (id) => JSON.parse(d.prepare("SELECT grindRanges FROM gear_items WHERE id=?").get(id).grindRanges);
    for (const id of ["mine", "own", "tenths"]) assert.ok(!("notation" in ranges(id)), id);
    near(ranges("own").step, 1 / 3); near(ranges("own").contactDial, 5 / 3); assert.equal(ranges("own").scale, "numbers");
    d.close();
  }
  // An items file from before says so itself.
  const old = { format: "brewlab-items", version: 1, gear: [{ id: "g", name: "G", type: "grinder", grindRanges: { step: 1 / 3, notation: "thirds", methods: {} } }], recipes: [{ id: 1, name: "R", grinderId: "g", grindSetting: 5.1 }, { id: 2, name: "S", grinderId: "h", grindSetting: 5.1 }] };
  const { file } = readItemsFile(JSON.stringify(old));
  near(file.recipes[0].grindSetting, 16 / 3); assert.equal(file.recipes[1].grindSetting, 5.1); assert.ok(!("notation" in file.gear[0].grindRanges));
});

test("a stepless dial: the library's word for it is filled in, and yours is kept", async () => {
  const db = openDb(path.join(tmp, "stepless.db")), t = new Date().toISOString(), lib = catalogGear("niche-zero");
  const { stepless, ...was } = lib.grindRanges;
  assert.equal(stepless, true);
  const add = (id, r) => db.prepare("INSERT INTO gear_items (id, name, type, units, catalogId, catalogVersion, grindRanges, createdAt, updatedAt) VALUES (?, ?, 'grinder', '', 'niche-zero', ?, ?, ?, ?)").run(id, id, lib.version - 1, JSON.stringify(r), t, t);
  add("same", was); add("edited", { ...was, methods: { ...was.methods, pourover: { low: 30, high: 41 } } }); add("off", { ...was, stepless: false });
  db.close();
  const { db: d } = createApp(openDb(path.join(tmp, "stepless.db")));
  assert.deepEqual(["same", "edited", "off"].map((id) => JSON.parse(d.prepare("SELECT grindRanges FROM gear_items WHERE id=?").get(id).grindRanges).stepless), [true, true, false]);
  d.close();
});

test("grind settings are numbers: older text is converted at startup; the API takes and returns numbers", async () => {
  const file = path.join(tmp, "oldgrind.db");
  const db = openDb(file);
  const t = new Date().toISOString();
  db.prepare("INSERT INTO gear_items (id, name, type, units, grindRanges, createdAt, updatedAt) VALUES (?, ?, 'grinder', ?, ?, ?, ?)")
    .run("acme-thirds", "Acme Thirds", "", JSON.stringify({ step: 1 / 3, notation: "thirds", methods: { pourover: { low: 4, high: 6 } } }), t, t);
  db.prepare("INSERT INTO gear_items (id, name, type, units, grindRanges, createdAt, updatedAt) VALUES (?, ?, 'grinder', 'clicks', ?, ?, ?)")
    .run("acme-hand", "Acme Hand 2", JSON.stringify({ step: 1, methods: { pourover: { low: 60, high: 80 } } }), t, t);
  const ins = db.prepare("INSERT INTO brews (recipeName, grinderId, grindSetting, doseG, waterG, brewedAt) VALUES ('Old', ?, ?, 20, 320, ?)");
  ins.run("acme-hand", "Acme Hand 2: 72 clicks (dial 7.2)", t);
  ins.run("acme-thirds", "setting 5.1", t);
  ins.run(null, "4.5-5 rotations", t);
  ins.run(null, "fine-ish", t);
  db.close();

  const { server, call } = await start("oldgrind.db");
  const brews = (await call("GET", "/api/brews")).body;
  assert.deepEqual(brews.map((b) => b.grindSetting).sort(), [4.75, 16 / 3, 72, null].sort());
  const r = await call("POST", "/api/brews", { recipeName: "New", doseG: 20, waterG: 320, grindSetting: 88.5 });
  assert.equal(r.status, 200); assert.equal(r.body.grindSetting, 88.5);
  const legacy = await call("POST", "/api/brews", { recipeName: "Old client", doseG: 20, waterG: 320, grindSetting: "70 clicks" });
  assert.equal(legacy.body.grindSetting, 70);
  const bad = await call("POST", "/api/brews", { recipeName: "Bad", doseG: 20, waterG: 320, grindSetting: "medium" });
  assert.equal(bad.status, 400); assert.match(bad.body.error, /Grind setting must be a number/);
  server.closeAllConnections(); server.close();
});

test("every library entry can be rebuilt as custom gear with the same fields (nothing is library-only)", async () => {
  const { server, call } = await start("replicate.db");
  try {
    const { loadCatalog } = await import("../dist/server/catalog.js");
    const FIELDS = ["name", "brand", "type", "category", "details", "units", "burrs", "variants", "defaultMethod", "automatic", "profiles", "filterFits", "baskets", "basketName", "coffeejsonId", "grindRanges", "rangeInfo"];
    const norm = (v) => Array.isArray(v) ? (v.length ? v.map(norm) : undefined)
      : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]).filter(([, x]) => x !== undefined))
      : v === null || v === "" ? undefined : v;
    const entries = loadCatalog().gear;
    assert.ok(entries.length > 40);
    for (const e of entries) {
      const lib = (await call("POST", "/api/gear/from-catalog", { catalogId: e.id })).body;
      // A custom item made from the same JSON the library file holds (minus id/version).
      const { id, version, ...fields } = e;
      const made = await call("POST", "/api/gear", fields);
      assert.ok(made.status < 300 && made.body.id, `${e.id}: ${JSON.stringify(made.body)}`);
      const mine = (await call("GET", "/api/gear")).body.find((g) => g.id === made.body.id);
      for (const k of FIELDS) assert.deepEqual(norm(mine[k]), norm(lib[k]), `${e.id}.${k}`);
      assert.equal(mine.catalogId ?? null, null);
    }
  } finally {
    server.close();
  }
});

test("can-do per method: unticked methods drop their range; the old espresso flag migrates", async () => {
  const { server, call } = await start("cando.db");
  try {
    const made = (await call("POST", "/api/gear", { name: "Filter Mill", type: "grinder", category: "hand-grinder", units: "clicks",
      grindRanges: { methods: { espresso: { low: 1, high: 2 }, pourover: { low: 20, high: 30 } }, unsupported: ["espresso", "turkish"] } })).body;
    const g = (await call("GET", "/api/gear")).body.find((x) => x.id === made.id);
    assert.deepEqual(g.grindRanges.methods, { pourover: { low: 20, high: 30 } });
    assert.deepEqual(g.grindRanges.unsupported, ["turkish", "espresso"]);
    assert.equal("espressoCapable" in g, false);
    // An older client's "not espresso-capable" means the same thing.
    const old = (await call("POST", "/api/gear", { name: "Old Client Mill", type: "grinder", espressoCapable: false,
      grindRanges: { methods: { pourover: { low: 20, high: 30 } } } })).body;
    assert.deepEqual((await call("GET", "/api/gear")).body.find((x) => x.id === old.id).grindRanges.unsupported, ["espresso"]);
  } finally {
    server.close();
  }
  const { openDb } = await import("../dist/server/db.js");
  const { migrateEspressoCapable } = await import("../dist/server/seed.js");
  const db = openDb(path.join(tmp, "cando-migrate.db"));
  const t = new Date().toISOString();
  const ins = db.prepare("INSERT INTO gear_items (id, name, type, espressoCapable, grindRanges, createdAt, updatedAt) VALUES (?, ?, 'grinder', ?, ?, ?, ?)");
  ins.run("a", "A", 0, JSON.stringify({ methods: { pourover: { low: 1, high: 2 } } }), t, t);
  ins.run("b", "B", 0, null, t, t);
  ins.run("c", "C", 1, JSON.stringify({ methods: { espresso: { low: 1, high: 2 } } }), t, t);
  ins.run("d", "D", 0, JSON.stringify({ methods: { espresso: { low: 1, high: 2 } } }), t, t); // has a range: keep it usable
  assert.deepEqual(migrateEspressoCapable(db).sort(), ["a", "b"]);
  const gr = (id) => JSON.parse(db.prepare("SELECT grindRanges FROM gear_items WHERE id=?").get(id).grindRanges ?? "null");
  assert.deepEqual(gr("a").unsupported, ["espresso"]);
  assert.deepEqual(gr("b"), { methods: {}, unsupported: ["espresso"] });
  assert.equal(gr("c").unsupported, undefined);
  assert.equal(gr("d").unsupported, undefined);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM gear_items WHERE espressoCapable IS NOT NULL").get().n, 0);
  assert.deepEqual(migrateEspressoCapable(db), []); // runs once
});

test("a detached brew keeps its last bag inputs through export and restore", async (t) => {
  const a = await start("caffeine-before.db");
  const b = await start("caffeine-after.db");
  t.after(() => { a.server.close(); b.server.close(); });
  const bag = (await a.call("POST", "/api/inventory", { name: "Test Coffee", decaffeination: "swiss-water" })).body;
  const doseG = 20, waterG = 300;
  const brew = (await a.call("POST", "/api/brews", { inventoryId: bag.id, doseG, waterG })).body;
  assert.equal(brew.caffeineMg, 10.8);
  assert.equal((await a.call("PUT", `/api/brews/${brew.id}`, { inventoryId: null })).body.caffeineMg, 10.8);
  await a.call("PUT", `/api/brews/${brew.id}`, { inventoryId: bag.id });
  assert.equal((await a.call("DELETE", `/api/inventory/${bag.id}`)).status, 200);
  const exported = (await a.call("GET", "/api/export")).body;
  assert.equal((await b.call("POST", "/api/setup/restore", exported)).status, 200);
  const [restored] = (await b.call("GET", "/api/brews")).body;
  assert.equal(restored.inventoryId, null);
  assert.equal(restored.caffeineMg, 10.8);
  assert.equal((await b.call("PUT", `/api/brews/${restored.id}`, { doseG: 40 })).body.caffeineMg, 21.6);
});

test("a bag's variety reaches the caffeine estimate, live and after the bag is deleted", async (t) => {
  const a = await start("caffeine-variety.db");
  t.after(() => a.server.close());
  const bag = (await a.call("POST", "/api/inventory", { name: "Fictional Pointu", species: "Arabica", variety: "Laurina" })).body;
  const brew = (await a.call("POST", "/api/brews", { inventoryId: bag.id, doseG: 20, waterG: 320, method: "pourover" })).body;
  const listed = async () => (await a.call("GET", "/api/brews")).body.find((x) => x.id === brew.id).caffeineMg;
  assert.equal(await listed(), 126, "Laurina 7 mg/g × 20 g × 0.9");
  assert.equal((await a.call("DELETE", `/api/inventory/${bag.id}`)).status, 200);
  assert.equal(await listed(), 126, "the snapshot keeps the variety");
});

test("photo exports restore the bytes and reject photos with no matching row", async (t) => {
  const a = await start("photos-before.db");
  const b = await start("photos-after.db");
  t.after(() => { a.server.close(); b.server.close(); });
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const largePng = Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]);
  const upload = async (route, image) => {
    const form = new FormData();
    form.append("photo", new Blob([image], { type: "image/png" }), "fixture.png");
    const response = await fetch(a.base + route, { method: "POST", body: form });
    assert.ok(response.ok);
    return (await response.json()).photo;
  };
  const brewPhoto = await upload("/api/brew-photos", largePng);
  const bagPhoto = await upload("/api/import/photo?read=0", png);
  assert.equal((await a.call("POST", "/api/brews", { doseG: 20, waterG: 300, photos: [brewPhoto] })).status, 200);
  assert.equal((await a.call("POST", "/api/inventory", { name: "Test Coffee", photo: bagPhoto })).status, 200);
  const gearPhoto = await upload("/api/gear-photos", png);
  assert.equal((await a.call("POST", "/api/gear", { name: "Test Dripper", type: "brewer", defaultMethod: "pourover", photo: gearPhoto })).body.photo, gearPhoto);
  const filterPhoto = await upload("/api/gear-photos", png);
  assert.equal((await a.call("POST", "/api/filters", { name: "Test Papers", material: "paper", photo: filterPhoto })).body.photo, filterPhoto);
  assert.equal((await a.call("GET", "/api/export")).body.photos, undefined);
  const exported = (await a.call("GET", "/api/export?photos=1")).body;
  assert.deepEqual(new Set(exported.photos.map(({ photo }) => photo)), new Set([brewPhoto, bagPhoto, gearPhoto, filterPhoto]));
  const { UPLOAD_DIR } = await import("../dist/server/db.js");
  for (const photo of [brewPhoto, bagPhoto, gearPhoto, filterPhoto]) fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(photo)));
  const unlinked = { ...exported, brews: [] };
  assert.notEqual((await b.call("POST", "/api/setup/restore", unlinked)).status, 200);
  assert.ok(!fs.existsSync(path.join(UPLOAD_DIR, path.basename(bagPhoto))));
  assert.equal((await b.call("POST", "/api/setup/restore", exported)).status, 200);
  for (const photo of [brewPhoto, bagPhoto, gearPhoto, filterPhoto]) {
    const response = await fetch(b.base + photo);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), photo === brewPhoto ? largePng : png);
  }
});
