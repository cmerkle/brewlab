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
  const b = await call("POST", "/api/brews", { ...body, brewedAt: "2026-12-01T08:01:00.000Z" });
  assert.equal(a.status, 200);
  assert.equal(a.body.repeated, undefined);
  assert.deepEqual([b.status, b.body.id, b.body.repeated, b.body.changed], [200, a.body.id, true, false], "only the time of the retry differs");
  assert.equal(count(), 1);
  assert.equal((await call("GET", `/api/inventory/${bag.id}`)).body.remainingG, 230);
  const c = await call("POST", "/api/brews", { ...body, rating: 5 });
  assert.deepEqual([c.body.id, c.body.changed, c.body.rating], [a.body.id, true, 4], "an edited form is told apart, and nothing is overwritten by the repeat itself");
  assert.equal(count(), 1);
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
