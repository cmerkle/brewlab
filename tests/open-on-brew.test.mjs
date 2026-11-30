// Brewing from an unopened bag opens it: the opened date becomes the brew's day (not before the
// roast date). Already open or finished bags aren't touched.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-open-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { app } = createApp(openDb(path.join(tmp, "open.db")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const day = (iso) => { const d = new Date(iso); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const bag = async (o = {}) => (await call("POST", "/api/inventory", { name: `Bag ${Math.random()}`, amountG: 250, ...o })).body;
const get = async (id) => (await call("GET", `/api/inventory/${id}`)).body;
const brew = (o) => call("POST", "/api/brews", { doseG: 15, waterG: 250, ...o });

test("a brew from an unopened bag opens it on the brew's day", async () => {
  const b = await bag({ roastDate: "2026-11-01" });
  assert.equal(b.status, "unopened");
  const at = "2026-11-20T12:00:00.000Z";
  assert.equal((await brew({ inventoryId: b.id, brewedAt: at })).status, 200);
  const after1 = await get(b.id);
  assert.deepEqual([after1.status, after1.openedDate], ["open", day(at)]);
  // A brew logged later for an earlier day doesn't move it.
  await brew({ inventoryId: b.id, brewedAt: "2026-11-10T12:00:00.000Z" });
  assert.equal((await get(b.id)).openedDate, day(at), "already open: left as it is");
});

test("already open, finished, roasted after the brew, and moving a brew to another bag", async () => {
  const open = await bag({ openedDate: "2026-11-05" });
  await brew({ inventoryId: open.id, brewedAt: "2026-11-20T12:00:00.000Z" });
  assert.equal((await get(open.id)).openedDate, "2026-11-05");
  const done = await bag({ finishedDate: "2026-11-06" });
  await brew({ inventoryId: done.id, brewedAt: "2026-11-20T12:00:00.000Z" });
  const d = await get(done.id);
  assert.deepEqual([d.status, d.openedDate], ["finished", null], "a finished bag isn't reopened");
  const late = await bag({ roastDate: "2026-11-25" });
  await brew({ inventoryId: late.id, brewedAt: "2026-11-20T12:00:00.000Z" });
  assert.equal((await get(late.id)).openedDate, "2026-11-25", "not before its roast date");
  // Editing a brew to use another, unopened bag opens that one.
  const a = await bag(), b = await bag();
  const x = (await brew({ inventoryId: a.id, brewedAt: "2026-11-21T12:00:00.000Z" })).body;
  assert.equal((await call("PUT", `/api/brews/${x.id}`, { inventoryId: b.id })).status, 200);
  assert.deepEqual([(await get(b.id)).status, (await get(b.id)).openedDate], ["open", day("2026-11-21T12:00:00.000Z")]);
  // A brew without a bag changes nothing.
  assert.equal((await brew({ coffee: "Something else", brewedAt: "2026-11-22T12:00:00.000Z" })).status, 200);
});
