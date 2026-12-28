// Coffee filters: the library's rules, your own copies, the shapes a brewer takes, sharing, and export / restore.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-filters-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
const { createApp, prepareDb } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadFilterCatalog, loadCatalog, CatalogGear, libraryEntryFor } = await import("../dist/server/catalog.js");
const { visibleRows } = await import("../dist/server/sharing.js");
const { setSettings } = await import("../dist/server/settings.js");
const { deleteUser } = await import("../dist/server/auth.js");
const { filterFitsBrewer, brewersTaking } = await import("../dist/shared/coffeefilter.js");

const servers = [];
after(() => servers.forEach((s) => { s.closeAllConnections(); s.close(); }));
async function start(file) {
  const { app, db } = createApp(openDb(path.join(tmp, file)));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  servers.push(server);
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  return { db, call };
}

test("the filter library reads without problems, and a bad entry is explained", () => {
  const c = loadFilterCatalog(undefined, true);
  assert.deepEqual(c.errors, []);
  assert.ok(c.filters.length >= 25);
  for (const f of c.filters) assert.match(f.source, /^https:\/\//);
  const dir = fs.mkdtempSync(path.join(tmp, "cat-"));
  fs.mkdirSync(path.join(dir, "filters"));
  fs.writeFileSync(path.join(dir, "filter-fits.json"), JSON.stringify({ version: 1, shapes: [{ id: "cone", label: "Cone", group: "Cone" }] }));
  const put = (id, x) => fs.writeFileSync(path.join(dir, "filters", `${id}.json`), JSON.stringify({ id, version: 1, name: id, brand: "Example", material: "paper", source: "https://example.com", sizes: [{ label: "1", fits: ["cone"] }], ...x }));
  put("good"); put("unsourced", { source: undefined }); put("odd-shape", { sizes: [{ label: "1", fits: ["square"] }] }); put("twice", { sizes: [{ label: "1", fits: ["cone"] }, { label: "1", fits: ["cone"] }] });
  const bad = loadFilterCatalog(dir).errors.join("\n");
  assert.match(bad, /unsourced\.json: source/); assert.match(bad, /odd-shape\.json.*"square"/); assert.match(bad, /twice\.json: two sizes/); assert.doesNotMatch(bad, /good/);
});

test("every library filter fits a shape a library brewer takes, or one kept for gear of your own", () => {
  const taken = new Set(loadCatalog().gear.flatMap((g) => (g.filterFits ?? []).map((x) => x.fit)));
  const lone = [...new Set(loadFilterCatalog().filters.flatMap((f) => f.sizes.flatMap((s) => s.fits)))].filter((x) => !taken.has(x));
  assert.deepEqual(lone.sort(), ["basket-4-6", "wedge-1", "wedge-6"]);
  assert.equal(CatalogGear.safeParse({ ...loadCatalog().gear.find((g) => g.type === "grinder"), filterFits: [{ fit: "cone-02" }] }).success, false);
  assert.equal(CatalogGear.safeParse({ ...loadCatalog().gear.find((g) => g.id === "hario-v60-02"), filterFits: [{ fit: "nope" }] }).success, false);
});

test("what fits what: by shape, by grind category, and unknown when a brewer doesn't say", () => {
  const aiden = { type: "brewer", filterFits: [{ fit: "wedge-2", methods: ["pourover"] }, { fit: "basket-8-12", methods: ["batch"] }] };
  assert.equal(filterFitsBrewer(["wedge-2"], aiden), true);
  assert.equal(filterFitsBrewer(["wedge-2"], aiden, "pourover"), true);
  assert.equal(filterFitsBrewer(["wedge-2"], aiden, "batch"), false);
  assert.equal(filterFitsBrewer(["wedge-2"], { filterFits: [] }), null);
  assert.equal(filterFitsBrewer(["wedge-2"], {}), null);
  assert.deepEqual(brewersTaking(["basket-8-12"], [aiden, { type: "brewer" }, { type: "grinder" }]), [aiden]);
});

test("add from the library, edit, make your own, delete", async () => {
  const { call } = await start("crud.db");
  assert.deepEqual((await call("GET", "/filters")).body, []);
  assert.equal((await call("POST", "/filters/from-catalog", { catalogId: "nope" })).status, 404);
  assert.equal((await call("POST", "/filters/from-catalog", { catalogId: "hario-v60-white" })).status, 400);
  const a = (await call("POST", "/filters/from-catalog", { catalogId: "hario-v60-white", size: "02" })).body;
  assert.equal(a.name, "Hario V60 White 02"); assert.deepEqual(a.fits, ["cone-02"]); assert.equal(a.packSize, null);
  assert.equal((await call("POST", "/filters/from-catalog", { catalogId: "hario-v60-white", size: "02" })).body.name, "Hario V60 White 02 (2)");
  assert.equal((await call("POST", "/filters/from-catalog", { catalogId: "cafec-abaca-deep-27" })).body.packSize, 100);
  assert.deepEqual([a.catalogId, a.catalogSize], ["hario-v60-white", "02"], "how the library knows you have it");
  const edited = (await call("PUT", `/filters/${a.id}`, { ...a, name: "Tabbed Hario", fits: ["cone-02"], notes: " tab " })).body;
  assert.equal(edited.name, "Tabbed Hario"); assert.deepEqual(edited.fits, ["cone-02"]); assert.equal(edited.notes, "tab"); assert.equal(edited.catalogId, "hario-v60-white");
  assert.match((await call("POST", "/filters", { name: "X", material: "paper", fits: ["square"] })).body.error, /Unknown filter shape/);
  assert.match((await call("POST", "/filters", { name: "", material: "paper" })).body.error, /Name is required/);
  assert.equal((await call("POST", "/filters", { name: "X", material: "paper", source: "javascript:alert(1)" })).status, 400);
  assert.equal((await call("POST", "/filters", { name: "X", material: "paper", packSize: 1.5 })).status, 400);
  // White / natural is about paper: another material has no color, also after a change from paper.
  const tinted = (await call("POST", "/filters", { name: "Was paper", material: "paper", color: "white" })).body;
  assert.equal(tinted.color, "white");
  assert.equal((await call("PUT", `/filters/${tinted.id}`, { name: "Was paper", material: "metal", color: "white" })).body.color, null);
  await call("DELETE", `/filters/${tinted.id}`);
  const own = (await call("POST", "/filters", { name: "Cloth sock", material: "cloth" })).body;
  assert.deepEqual(own.fits, []);
  assert.equal((await call("DELETE", `/filters/${own.id}`)).status, 200);
  assert.equal((await call("DELETE", `/filters/${own.id}`)).status, 404);
  assert.equal((await call("PUT", `/filters/${own.id}`, own)).status, 404);
});

test("a brewer's shapes: filled from the library, kept for an older client, cleared ones stay cleared", async () => {
  const { db, call } = await start("fits.db");
  const g = (await call("POST", "/gear/from-catalog", { catalogId: "hario-v60-02" })).body;
  assert.deepEqual(g.filterFits, [{ fit: "cone-02" }]);
  const { filterFits: _f, ...old } = g;
  assert.deepEqual((await call("PUT", `/gear/${g.id}`, old)).body.filterFits, [{ fit: "cone-02" }]);
  assert.equal((await call("PUT", `/gear/${g.id}`, { ...g, filterFits: [{ fit: "square" }] })).status, 400);
  // Installed before brewers had shapes.
  db.prepare("UPDATE gear_items SET filterFits=NULL WHERE id=?").run(g.id);
  prepareDb(db);
  assert.deepEqual((await call("GET", "/gear")).body.find((x) => x.id === g.id).filterFits, [{ fit: "cone-02" }]);
  assert.deepEqual((await call("PUT", `/gear/${g.id}`, { ...g, filterFits: [] })).body.filterFits, []);
  prepareDb(db);
  assert.deepEqual((await call("GET", "/gear")).body.find((x) => x.id === g.id).filterFits, []);
  const entry = JSON.parse(libraryEntryFor({ ...g, id: "my-cone", catalogId: null, name: "My Cone", filterFits: [{ fit: "cone-01" }] }, {}).json);
  assert.deepEqual(entry.filterFits, [{ fit: "cone-01" }]);
});

test("export and restore carry filters and shapes; a filter alone means the install isn't empty", async () => {
  const a = await start("from.db");
  await a.call("POST", "/filters/from-catalog", { catalogId: "melitta-cone-natural", size: "#4" });
  const g = (await a.call("POST", "/gear", { name: "My dripper", type: "brewer", defaultMethod: "pourover", filterFits: [{ fit: "wedge-4", methods: ["pourover"] }] })).body;
  const file = (await a.call("GET", "/export")).body;
  const b = await start("to.db");
  assert.equal((await b.call("POST", "/setup/restore", file)).status, 200);
  assert.deepEqual((await b.call("GET", "/filters")).body, (await a.call("GET", "/filters")).body);
  assert.deepEqual((await b.call("GET", "/gear")).body.find((x) => x.id === g.id).filterFits, [{ fit: "wedge-4", methods: ["pourover"] }]);
  const c = await start("busy.db");
  await c.call("POST", "/filters", { name: "Mine", material: "paper" });
  assert.equal((await c.call("POST", "/setup/restore", file)).status, 409);
});

test("filters follow the gear sharing switch, and a removed person's go to the admin", async () => {
  const { db } = await start("house.db");
  const t = new Date().toISOString();
  db.prepare("INSERT INTO users (id, name, username, role, createdAt, updatedAt) VALUES (2, 'Sam', 'sam', 'member', ?, ?)").run(t, t);
  const add = db.prepare("INSERT INTO coffee_filters (name, ownerId, createdAt, updatedAt) VALUES (?, ?, ?, ?)");
  add.run("Admin's", 1, t, t); add.run("Sam's", 2, t, t);
  const seen = (uid) => visibleRows(db, uid, "filters", { order: "id" }).map((x) => x.name);
  const share = (gear) => setSettings(db, 1, { sharing: { gear, stash: true, water: true, recipes: "per-recipe", insights: false, ai: false } });
  assert.deepEqual(seen(2), ["Admin's", "Sam's"]);
  share(false);
  assert.deepEqual(seen(2), ["Sam's"]); assert.deepEqual(seen(1), ["Admin's"]);
  deleteUser(db, 2);
  assert.deepEqual(seen(1), ["Admin's", "Sam's"]);
});

test("seed files: filters from the library or written out, once however often it runs; a brewer's cleared shapes stay cleared", async () => {
  const { runSeed, counts } = await import("../dist/server/seed.js");
  const { markExistingInstallOnboarded } = await import("../dist/server/settings.js");
  const dir = fs.mkdtempSync(path.join(tmp, "seed-"));
  const write = (name, x) => fs.writeFileSync(path.join(dir, name), JSON.stringify(x));
  write("filters.json", { filters: [{ id: 1, library: "hario-v60-white", size: "02" }, { id: 2, name: "My cloth", material: "cloth", fits: ["cone-02"] }] });
  const d = openDb(path.join(tmp, "seeded.db"));
  assert.equal(runSeed(d, dir).filters, 2); runSeed(d, dir);
  assert.equal(counts(d).filters, 2);
  assert.deepEqual(d.prepare("SELECT name, catalogSize, fits FROM coffee_filters ORDER BY id").all(), [{ name: "Hario V60 White 02", catalogSize: "02", fits: '["cone-02"]' }, { name: "My cloth", catalogSize: null, fits: '["cone-02"]' }]);
  assert.equal(markExistingInstallOnboarded(d), true, "filters alone are data");
  write("setup.json", { gear: ["fellow-aiden"] });
  runSeed(d, dir);
  const fits = () => d.prepare("SELECT filterFits f FROM gear_items WHERE id='fellow-aiden'").get().f;
  assert.equal(JSON.parse(fits()).length, 2);
  for (const own of ["[]", '[{"fit":"cone-01"}]']) { d.prepare("UPDATE gear_items SET filterFits=? WHERE id='fellow-aiden'").run(own); runSeed(d, dir); assert.equal(fits(), own); }
  for (const bad of [{ id: 3, library: "hario-v60-white", size: "09" }, { id: 3, name: "X", material: "paper", fits: ["square"] }, { id: 3, material: "paper" }]) { write("filters.json", { filters: [bad] }); assert.throws(() => runSeed(d, dir), /filters\.json/); }
});
