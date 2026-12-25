// Gear care reminders: off by default, intervals from the catalog, Settings and one piece of gear, usage, done and undo.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-care-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadGearCare } = await import("../dist/server/catalog.js");
const { careItems } = await import("../dist/server/routes-care.js");
const { careInterval, careIntervalWords, careProgress, careTasksFor } = await import("../dist/shared/care.js");
const db = openDb(path.join(tmp, "care.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const care = async () => (await call("GET", "/api/care")).body;
const item = (c, gearId, task) => c.items.find((i) => i.gearId === gearId && i.task === task);
const save = async (gearCare) => call("PUT", "/api/settings", { gearCare });
const { tasks } = loadGearCare();
const grinder = (await call("POST", "/api/gear", { name: "Test Grinder", type: "grinder", units: "clicks", category: "hand-grinder" })).body;
const machine = (await call("POST", "/api/gear", { name: "Test Machine", type: "brewer", category: "espresso-machine", defaultMethod: "espresso" })).body;
const cone = (await call("POST", "/api/gear", { name: "Test Cone", type: "brewer", category: "cone-dripper", defaultMethod: "pourover" })).body;
const brew = (o) => call("POST", "/api/brews", { doseG: 18, waterG: 40, grinderId: grinder.id, brewerId: machine.id, ...o });

test("the catalog's tasks are valid and go to the right gear", () => {
  assert.equal(loadGearCare().error, null);
  const ids = (g, own) => careTasksFor(g, own, tasks).map((t) => t.id);
  assert.deepEqual([ids(grinder), ids(machine), ids(cone)], [["grinder"], ["machine"], []], "one global task each; drippers none");
  assert.deepEqual(ids(machine, { descale: { amount: 1, days: 1 }, "own-1": { label: "Gasket", amount: 1, days: 1 }, unknown: { amount: 1, days: 1 } }), ["machine", "descale", "own-1"]);
});

test("off by default; on counts from now, not from old brews", async () => {
  await brew({ doseG: 500, waterG: 900, brewedAt: "2026-01-01T08:00:00.000Z" });
  assert.deepEqual((await care()).items, []);
  assert.ok((await care()).tasks.length, "the settings card still gets the tasks");
  const s = (await save({ enabled: true, since: "2020-01-01T00:00:00.000Z", intervals: {} })).body.gearCare;
  assert.ok(Date.now() - Date.parse(s.since) < 60_000, "the server's clock, not the client's value");
  const c = await care();
  assert.deepEqual([item(c, grinder.id, "grinder").used, item(c, grinder.id, "grinder").due], [0, false]);
  assert.equal(item(c, machine.id, "backflush"), undefined, "only on gear it was added to");
  assert.equal(c.items.filter((i) => i.gearId === cone.id).length, 0);
  // Changing an interval doesn't restart the count.
  assert.equal((await save({ enabled: true, since: null, intervals: {} })).body.gearCare.since, s.since);
});

test("Settings' interval, then the gear's own, then off for that gear", async () => {
  await save({ enabled: true, since: null, intervals: { grinder: { amount: 30, days: null }, machine: { amount: 2, days: null } } });
  await brew(); await brew();
  let c = await care();
  assert.deepEqual([item(c, grinder.id, "grinder").used, item(c, grinder.id, "grinder").due], [36, true]);
  assert.deepEqual([item(c, machine.id, "machine").used, item(c, machine.id, "machine").due], [2, true]);

  await call("PUT", `/api/gear/${grinder.id}`, { name: grinder.name, type: "grinder", units: "clicks", care: { grinder: { amount: 1000, days: 14 } } });
  let i = item(await care(), grinder.id, "grinder");
  assert.deepEqual([i.interval, i.own, i.due], [{ amount: 1000, days: 14 }, true, false]);
  // An editor or older app that doesn't send `care` keeps it.
  const kept = (await call("PUT", `/api/gear/${grinder.id}`, { name: "Renamed", type: "grinder", units: "clicks" })).body;
  assert.deepEqual(kept.care, { grinder: { amount: 1000, days: 14 } });
  await call("PUT", `/api/gear/${machine.id}`, { name: machine.name, type: "brewer", defaultMethod: "espresso", care: { machine: { amount: null, days: null } } });
  assert.equal(item(await care(), machine.id, "machine"), undefined, "off for this one");
  await call("PUT", `/api/gear/${machine.id}`, { name: machine.name, type: "brewer", defaultMethod: "espresso", care: {} });
  assert.equal(item(await care(), machine.id, "machine").due, true, "back to Settings'");
  for (const bad of [{ grinder: { amount: 0, days: null } }, { grinder: { amount: 10 } }, { "Bad Id": { amount: 1, days: 1 } }, { "own-1": { amount: 1, days: 1 } }])
    assert.equal((await call("PUT", `/api/gear/${grinder.id}`, { name: "Renamed", type: "grinder", care: bad })).status, 400);
});

test("done restarts the count, an earlier day counts brews since, and undo puts it back", async () => {
  const before = item(await care(), machine.id, "machine").used;
  let c = (await call("POST", `/api/gear/${machine.id}/care`, { task: "machine" })).body;
  assert.deepEqual([item(c, machine.id, "machine").used, item(c, machine.id, "machine").due, item(c, machine.id, "machine").history.length], [0, false, 1]);
  c = (await call("DELETE", `/api/care/${item(c, machine.id, "machine").history[0].id}`)).body;
  assert.equal(item(c, machine.id, "machine").used, before);
  c = (await call("POST", `/api/gear/${machine.id}/care`, { task: "machine", doneAt: "2025-12-31T12:00:00.000Z" })).body;
  assert.equal(item(c, machine.id, "machine").used, 3, "every brew since that day, the old one too");
  assert.equal((await call("POST", `/api/gear/${machine.id}/care`, { task: "grinder" })).status, 400);
  assert.equal((await call("POST", `/api/gear/${machine.id}/care`, { task: "machine", doneAt: "2999-01-01T00:00:00Z" })).status, 400);
  assert.equal((await call("POST", "/api/gear/nope/care", { task: "machine" })).status, 404);
  assert.equal((await call("DELETE", "/api/care/99999")).status, 404);
});

test("a machine can have a backflush, a descale and a reminder of its own, each with its own log", async () => {
  const put = (care) => call("PUT", `/api/gear/${machine.id}`, { name: machine.name, type: "brewer", defaultMethod: "espresso", care });
  const own = { machine: { amount: null, days: null }, backflush: { amount: 1, days: 14 }, descale: { amount: 300, days: 90 }, "own-gasket": { label: "Replace the gasket", amount: null, days: 365 } };
  assert.deepEqual((await put(own)).body.care, own);
  let c = await care();
  const mine = () => c.items.filter((i) => i.gearId === machine.id);
  assert.deepEqual(mine().map((i) => [i.task, i.label, i.due]), [["backflush", "Backflush with detergent", true], ["descale", "Descale", false], ["own-gasket", "Replace the gasket", false]]);
  c = (await call("POST", `/api/gear/${machine.id}/care`, { task: "backflush" })).body;
  assert.deepEqual(mine().map((i) => [i.used > 0, i.history.length]), [[false, 1], [true, 0], [true, 0]]);
  assert.equal((await call("POST", `/api/gear/${machine.id}/care`, { task: "own-gasket" })).status, 200);
  // A dripper has no global reminder, but can be given one.
  await call("PUT", `/api/gear/${cone.id}`, { name: cone.name, type: "brewer", category: "cone-dripper", defaultMethod: "pourover", care: { "deep-clean": { amount: 30, days: null } } });
  assert.equal(item(await care(), cone.id, "deep-clean").due, false);
  await put({});
  assert.deepEqual((await care()).items.filter((i) => i.gearId === machine.id).map((i) => i.task), ["machine"]);
});

test("days make a task due without a single brew; whichever comes first", () => {
  const i = careItems(db, 1, new Date(Date.now() + 15 * 86_400_000)).find((x) => x.gearId === grinder.id);
  assert.deepEqual([i.days, i.due], [15, true]);
  assert.equal(careProgress({ amount: 100, days: 10 }, 50, 8), 0.8);
  assert.equal(careIntervalWords({ amount: 2500, days: 90 }, "g"), "every 2,500 g or 90 days");
  assert.equal(careIntervalWords({ amount: 1, days: null }, "brews"), "every 1 brew");
  assert.deepEqual(careInterval(tasks[0], null, {}), { amount: tasks[0].amount, days: tasks[0].days });
});

test("the export carries it, and removing the gear takes its care log along", async () => {
  const x = (await call("GET", "/api/export")).body;
  assert.equal(x.gear_care.length, 3);
  assert.ok(x.gear_items.find((g) => g.id === grinder.id).care);
  await call("DELETE", `/api/gear/${machine.id}`);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM gear_care").get().n, 0);
});

test("usage goes by the real time of a brew, not its text, and not before it's made; intervals are whole numbers", async () => {
  await save({ enabled: true, since: null, intervals: {} });
  const m = (await call("POST", "/api/gear", { name: "Clock Machine", type: "brewer", category: "espresso-machine", defaultMethod: "espresso", care: { machine: { amount: 5, days: null } } })).body;
  const doneAt = new Date(Date.now() - 3 * 3_600_000);
  await call("POST", `/api/gear/${m.id}/care`, { task: "machine", doneAt: doneAt.toISOString() });
  const used = async () => item(await care(), m.id, "machine").used;
  const add = (at) => db.prepare("INSERT INTO brews (doseG, waterG, brewerId, brewedAt, userId) VALUES (18, 36, ?, ?, 1)").run(m.id, at);
  const east = (t) => new Date(t + 5 * 3_600_000).toISOString().replace("Z", "+05:00"); // the same moment, written with an offset
  add(east(doneAt.getTime() - 3_600_000));
  assert.equal(await used(), 0, "an hour before it was done");
  add(east(doneAt.getTime() + 3_600_000));
  assert.equal(await used(), 1);
  add(new Date(Date.now() + 2 * 86_400_000).toISOString());
  assert.equal(await used(), 1, "not made yet");
  for (const bad of [{ amount: null, days: 1.2 }, { amount: 2.5, days: null }])
    assert.equal((await call("PUT", `/api/gear/${m.id}`, { name: "Clock Machine", type: "brewer", care: { machine: bad } })).status, 400);
});
