// How many filters are left (worked out from the brews), and setting one on past brews (src/server/routes-filters.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-fstock-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { deleteUser } = await import("../dist/server/auth.js");
const { isLow, leftWords } = await import("../dist/shared/coffeefilter.js");

async function instance() {
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-fstock-db-")), "brewlab.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const raw = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const call = async (...a) => { const r = await raw(...a); if (r.status !== 200) throw new Error(r.body.error ?? r.status); return r.body; };
  const left = async (id) => (await call("GET", "/filters")).find((f) => f.id === id).left;
  return { db, raw, call, left, close: () => { server.close(); db.close(); } };
}
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const ahead = (min) => ago(-min);
const brew = { doseG: 15, waterG: 250, method: "pourover" };

test("what's left follows the brews made since the count", async () => {
  const { raw, call, left, close } = await instance();
  try {
    const paper = await call("POST", "/filters", { name: "Example Cone", material: "paper", fits: [], packSize: 100 });
    assert.equal(paper.left, null, "not counted until asked");
    await call("POST", "/brews", { ...brew, filters: [{ id: paper.id }] });
    assert.equal((await raw("PUT", `/filters/${paper.id}/stock`, { add: 5, left: 0 })).status, 409, "nothing to add to yet");
    assert.equal((await call("PUT", `/filters/${paper.id}`, { name: "Example Cone", material: "paper", fits: [], packSize: 100, count: 40 })).left, 40, "earlier brews don't count");
    const one = await call("POST", "/brews", { ...brew, brewedAt: ahead(1), filters: [{ id: paper.id, n: 2 }] });
    assert.equal(await left(paper.id), 38);
    await call("POST", "/brews", { ...brew, brewedAt: ago(600), filters: [{ id: paper.id }] });
    assert.equal(await left(paper.id), 38, "a brew from before the count, logged late, was already gone");
    await call("PUT", `/brews/${one.id}`, { filters: [{ id: paper.id }] });
    assert.equal(await left(paper.id), 39, "an edit");
    assert.equal((await call("PUT", `/filters/${paper.id}/stock`, { add: 100, left: 39 })).left, 139);
    const again = await raw("PUT", `/filters/${paper.id}/stock`, { add: 100, left: 39 });
    assert.equal(again.status, 409, "the same tap twice adds one pack"); assert.match(again.body.error, /139 now/);
    // Not counted: the same request sent again (its reply was lost) is one purchase; another one the same day is a second.
    const plain = await call("POST", "/filters", { name: "Example Plain", material: "paper", fits: [] }), pack = (opId) => call("PUT", `/filters/${plain.id}/stock`, { price: 10.5, opId });
    await pack("pack-op-one"); assert.equal((await pack("pack-op-one")).packs.length, 1);
    assert.equal((await pack("pack-op-two")).packs.length, 2);
    assert.equal((await raw("PUT", `/filters/${paper.id}/stock`, { price: 1, opId: "pack-op-one" })).status, 409, "one filter's id isn't another's");
    await call("PUT", `/filters/${paper.id}`, { name: "Example Cone 02", material: "paper", fits: [] });
    assert.equal(await left(paper.id), 139, "saving the editor keeps the count");
    await call("DELETE", `/brews/${one.id}`);
    assert.equal(await left(paper.id), 140, "a deletion");
    for (const count of [-1, 1.5]) assert.equal((await raw("PUT", `/filters/${paper.id}`, { name: "Example Cone", material: "paper", fits: [], packSize: 100, count })).status, 400);
    for (const body of [{ add: 0, left: 140 }, {}]) assert.equal((await raw("PUT", `/filters/${paper.id}/stock`, body)).status, 400, JSON.stringify(body));
    assert.equal((await call("PUT", `/filters/${paper.id}`, { name: "Example Cone", material: "paper", fits: [], packSize: 100, count: null })).left, null);
    const mesh = await call("POST", "/filters", { name: "Example Mesh", material: "metal", fits: [], count: 3 });
    assert.equal(mesh.left, null, "reusable: nothing to count");
    assert.equal((await call("POST", "/filters", { name: "Example Wave", material: "paper", fits: [], count: 50 })).left, 50, "counted from the start");
    await call("PUT", `/filters/${paper.id}`, { name: "Example Cone", material: "paper", fits: [], packSize: 100, count: 9 });
    assert.equal((await call("PUT", `/filters/${paper.id}`, { name: "Example Cone 02", material: "cloth", fits: [] })).left, null);
    assert.deepEqual([leftWords(4), leftWords(0), leftWords(-2), isLow({ left: 10 }, 10), isLow({ left: 11 }, 10), isLow({ left: null }, 10)], ["4 left", "None left", "Count may be off", true, false, false]);
  } finally { close(); }
});

test("a removed person's brews stay used", async () => {
  const { db, call, left, close } = await instance();
  try {
    const paper = await call("POST", "/filters", { name: "Example Cone", material: "paper", fits: [] });
    await call("PUT", `/filters/${paper.id}`, { name: "Example Cone", material: "paper", fits: [], packSize: 100, count: 20 });
    const b = await call("POST", "/brews", { ...brew, brewedAt: ahead(1), filters: [{ id: paper.id, n: 3 }] });
    const t = new Date().toISOString();
    db.prepare("INSERT INTO users (id, name, role, createdAt, updatedAt) VALUES (2, 'Robin', 'member', ?, ?)").run(t, t);
    db.prepare("UPDATE brews SET userId=2 WHERE id=?").run(b.id);
    assert.equal(await left(paper.id), 17);
    deleteUser(db, 2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM brews").get().n, 0);
    assert.equal(await left(paper.id), 17);
  } finally { close(); }
});

test("past brews: only your own, only where nothing is recorded, and undo", async () => {
  const { db, call, left, close } = await instance();
  try {
    const paper = await call("POST", "/filters", { name: "Example Cone", material: "paper", fits: [] });
    const post = (o) => call("POST", "/brews", { ...brew, ...o });
    const old = await post({ brewedAt: ago(600) }), none = await post({ filters: [] }), other = await post({ filters: [{ name: "Another" }] }), theirs = await post({}), turkish = await post({ method: "turkish" });
    db.prepare("UPDATE brews SET userId=7 WHERE id=?").run(theirs.id);
    await call("PUT", `/filters/${paper.id}`, { name: "Example Cone", material: "paper", fits: [], packSize: 100, count: 30 });
    const late = await post({ brewedAt: ahead(1) }), used = await post({ brewedAt: ahead(1), filters: [{ id: paper.id }] });
    const ids = [old, none, other, theirs, turkish, late, used].map((b) => b.id);
    const r = await call("POST", `/filters/${paper.id}/past-brews`, { ids: [...ids, 9999] });
    assert.deepEqual(r.ids, [old.id, late.id]);
    assert.equal(r.filter.left, 29, "what's left doesn't move");
    const rows = () => Object.fromEntries(db.prepare("SELECT id, filters FROM brews").all().map((b) => [b.id, b.filters]));
    assert.deepEqual([rows()[none.id], rows()[theirs.id], rows()[turkish.id]], ["[]", null, null]);
    assert.match(rows()[other.id], /Another/);
    // One changed by hand since: Undo leaves it.
    await call("PUT", `/brews/${old.id}`, { filters: [] });
    assert.deepEqual((await call("POST", `/filters/${paper.id}/past-brews`, { ids: r.ids, undo: true })).ids, [late.id]);
    assert.deepEqual([rows()[old.id], rows()[late.id]], ["[]", null]);
    assert.match(rows()[used.id], /Example Cone/);
    assert.equal(await left(paper.id), 29);
  } finally { close(); }
});
