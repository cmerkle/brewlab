// Saving a brew twice with the same operation id (a lost reply, a brew kept while offline) never makes two; plus the
// address and compression fixes that came with it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-ops-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const db = openDb(path.join(tmp, "ops.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
};
const count = () => db.prepare("SELECT COUNT(*) n FROM brews").get().n;

test("the same save twice is one brew, and takes the coffee once", async () => {
  const bag = (await call("POST", "/api/inventory", { name: "Retry Test", amountG: 250 })).body;
  const body = { doseG: 20, waterG: 320, inventoryId: bag.id, rating: 4, brewedAt: "2026-12-01T08:00:00.000Z", opId: "retry-0001" };
  const a = await call("POST", "/api/brews", body);
  const b = await call("POST", "/api/brews", body);
  assert.equal(a.status, 200);
  assert.equal(a.body.repeated, undefined);
  assert.deepEqual([b.status, b.body.id, b.body.repeated, b.body.changed], [200, a.body.id, true, false]);
  assert.equal(count(), 1);
  assert.equal((await call("GET", `/api/inventory/${bag.id}`)).body.remainingG, 230);
  const c = await call("POST", "/api/brews", { ...body, rating: 5 });
  assert.deepEqual([c.body.id, c.body.changed, c.body.rating], [a.body.id, true, 5], "an edited form lands on the same brew");
  // Only the day corrected: that counts as an edit too.
  const day = await call("POST", "/api/brews", { ...body, rating: 5, brewedAt: "2026-11-28T17:00:00.000Z" });
  assert.deepEqual([day.body.id, day.body.changed, day.body.brewedAt], [a.body.id, true, "2026-11-28T17:00:00.000Z"]);
  assert.equal(count(), 1);
  assert.equal((await call("GET", `/api/inventory/${bag.id}`)).body.remainingG, 230);
});

test("a late repeat never overwrites what was edited in the log since", async () => {
  const body = { doseG: 15, waterG: 250, notes: "first", opId: "late-00001" };
  const { id } = (await call("POST", "/api/brews", body)).body;
  const fixed = { ...body, notes: "corrected" };
  await call("POST", "/api/brews", fixed); // its reply got lost
  await call("PUT", `/api/brews/${id}`, { notes: "from the log", rating: 4 });
  const again = await call("POST", "/api/brews", fixed);
  assert.deepEqual([again.status, again.body.changed, again.body.notes], [200, false, "from the log"]);
  const other = await call("POST", "/api/brews", { ...body, notes: "yet another" });
  assert.equal(other.status, 409);
  assert.match(other.body.error, /already in your log and was edited there/);
  assert.equal((await call("GET", "/api/brews")).body.find((b) => b.id === id).notes, "from the log");
});

test("a brew is only saved for the person who made it; whether an id got through can be asked", async () => {
  const n = count();
  const r = await call("POST", "/api/brews", { doseG: 15, waterG: 250, opId: "person-001", forUser: 2 });
  assert.deepEqual([r.status, r.body.otherPerson, count()], [409, true, n]);
  const ask = async (id) => (await call("GET", `/api/brews/ops/${id}`)).body;
  assert.deepEqual(await ask("person-001"), { known: false, saved: false });
  const { id } = (await call("POST", "/api/brews", { doseG: 15, waterG: 250, opId: "person-001", forUser: 1 })).body;
  assert.deepEqual(await ask("person-001"), { known: true, saved: true });
  db.prepare("INSERT INTO users (id, name, role, createdAt, updatedAt) VALUES (2, 'Sam', 'member', 'x', 'x')").run();
  db.prepare("UPDATE brew_ops SET userId=2 WHERE opId='person-001'").run();
  assert.deepEqual(await ask("person-001"), { known: false, saved: false }, "someone else's isn't told");
  await call("DELETE", `/api/brews/${id}`);
});

test("a drinker, bag, water and photo gone since: a repeat still answers, and an unsent brew can be saved without them", async () => {
  const bag = (await call("POST", "/api/inventory", { name: "Kept Bag", amountG: 250 })).body;
  const body = { doseG: 18, waterG: 300, drinkers: [2], opId: "gone-00001", inventoryId: bag.id };
  const first = await call("POST", "/api/brews", body);
  assert.equal(first.status, 200);
  db.prepare("DELETE FROM users WHERE id=2").run();
  assert.deepEqual([(await call("POST", "/api/brews", body)).body.id], [first.body.id], "already saved: answered before anything else is checked");
  const unsent = { ...body, opId: "gone-00002", brewerDrank: false, waterId: 9999, waterName: "Old Water", photos: ["/uploads/none.jpg"] };
  assert.equal((await call("POST", "/api/brews", unsent)).status, 400);
  const saved = await call("POST", "/api/brews", { ...unsent, repair: true });
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.body.inventoryId, saved.body.waterId, saved.body.waterName, saved.body.photos, saved.body.drinkers.length, saved.body.brewerDrank], [bag.id, null, "Old Water", [], 1, true], "what's still there stays linked");
  assert.equal((await call("POST", "/api/brews", unsent)).body.id, saved.body.id, "the same brew either way");
});

test("gear added again under a deleted one's name doesn't take over its waiting brews", async () => {
  const add = async () => (await call("POST", "/api/gear", { name: "Twin Grinder", type: "grinder", units: "clicks" })).body;
  const old = await add();
  await call("DELETE", `/api/gear/${old.id}`);
  const again = await add();
  assert.notEqual(again.id, old.id);
  const b = (await call("POST", "/api/brews", { doseG: 15, waterG: 250, grinderId: old.id, grinderName: "Twin Grinder", opId: "twin-00001" })).body;
  assert.deepEqual([b.grinderId, b.grinderName], [null, "Twin Grinder"]);
});

test("brew times are kept in UTC", async () => {
  const at = async (brewedAt) => (await call("POST", "/api/brews", { doseG: 15, waterG: 250, brewedAt })).body.brewedAt;
  assert.equal(await at("2026-12-10T15:00:00+02:00"), "2026-12-10T13:00:00.000Z");
  assert.equal(await at("2026-12-10"), new Date(2026, 11, 10, 12).toISOString());
});

test("a JSON restore keeps the ids: a repeat makes no second brew, and a deleted one stays deleted", async () => {
  const kept = { doseG: 15, waterG: 250, opId: "restore-01" }, gone = { doseG: 16, waterG: 250, opId: "restore-02" };
  const a = (await call("POST", "/api/brews", kept)).body, b = (await call("POST", "/api/brews", gone)).body;
  await call("DELETE", `/api/brews/${b.id}`);
  const file = (await call("GET", "/api/export")).body;
  const db2 = openDb(path.join(tmp, "restored.db"));
  const s2 = await new Promise((r) => { const s = createApp(db2).app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const to = async (url, body) => { const r = await fetch(`http://127.0.0.1:${s2.address().port}${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    assert.equal((await to("/api/setup/restore", file)).status, 200);
    const n = db2.prepare("SELECT COUNT(*) n FROM brews").get().n;
    assert.equal((await to("/api/brews", kept)).body.id, a.id);
    await to("/api/brews", { doseG: 20, waterG: 300 }); // may get the deleted brew's old id
    assert.equal((await to("/api/brews", gone)).status, 410);
    assert.equal(db2.prepare("SELECT COUNT(*) n FROM brews").get().n, n + 1);
  } finally { s2.close(); }
});

test("a deleted brew isn't made again; bad ids are refused; without an id nothing changes", async () => {
  const made = (await call("POST", "/api/brews", { doseG: 15, waterG: 250, opId: "retry-0002" })).body;
  await call("DELETE", `/api/brews/${made.id}`);
  assert.equal((await call("POST", "/api/brews", { doseG: 15, waterG: 250, opId: "retry-0002" })).status, 410);
  for (const opId of ["short", 5, "has spaces in it"]) assert.equal((await call("POST", "/api/brews", { doseG: 15, waterG: 250, opId })).status, 400, String(opId));
  const n = count();
  await call("POST", "/api/brews", { doseG: 15, waterG: 250 });
  await call("POST", "/api/brews", { doseG: 15, waterG: 250 });
  assert.equal(count(), n + 2);
});

test("a save that's refused leaves nothing behind, and the id can be used once it's right", async () => {
  const n = count();
  const bad = await call("POST", "/api/brews", { doseG: 15, waterG: 250, inventoryId: 9999, opId: "retry-0003" });
  assert.equal(bad.status, 400);
  assert.equal(count(), n);
  assert.equal((await call("POST", "/api/brews", { doseG: 15, waterG: 250, opId: "retry-0003" })).status, 200);
});

test("a broken upload address is not found, not an error; long JSON is compressed", async () => {
  assert.equal((await fetch(`${BASE}/uploads/%`)).status, 404);
  assert.equal((await fetch(`${BASE}/uploads/%E0%A4%A`)).status, 404);
  assert.equal((await call("GET", "/api/vocab")).headers.get("content-encoding"), "gzip");
});

test("the brew lookups have their indexes", () => {
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT SUM(doseG) FROM brews WHERE inventoryId=1").all().map((r) => r.detail).join(" ");
  assert.match(plan, /brews_bag/);
});
