// Brewers that brew by themselves once started (gear `automatic`): the setting, older installs and exports, and what follows from it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-automatic-"));
process.env.DATA_DIR = dir;
process.env.SEED_DIR = path.join(dir, "none");
const { openDb } = await import("../dist/server/db.js");
const { createApp } = await import("../dist/server/app.js");
const { fillGearAutomatic } = await import("../dist/server/seed.js");
const { loadCatalog } = await import("../dist/server/catalog.js");
const { machineSteps, scaleSteps } = await import("../dist/shared/brew.js");
const { FIELDS } = await import("../dist/shared/items.js");

const start = async (file) => {
  const db = openDb(path.join(dir, file));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { db, call, stop: () => { server.close(); db.close(); } };
};

test("the library: drip machines brew by themselves; the OXO Rapid Brewer and everything you pour or press don't", () => {
  const brewers = loadCatalog().gear.filter((g) => g.type === "brewer");
  for (const g of brewers) assert.equal(g.automatic === true, g.category === "batch-brewer", g.id);
  assert.equal(brewers.find((g) => g.id === "oxo-rapid-brewer").automatic, undefined);
  assert.ok(FIELDS.gear.includes("automatic"));
});

test("gear: from the library, by kind, chosen, and kept by a client that doesn't send it", async () => {
  const { call, stop } = await start("gear.db");
  try {
    assert.equal((await call("POST", "/api/gear/from-catalog", { catalogId: "hamilton-beach-drip" })).body.automatic, true);
    assert.equal((await call("POST", "/api/gear/from-catalog", { catalogId: "oxo-rapid-brewer" })).body.automatic, false);
    const own = (await call("POST", "/api/gear", { name: "Office drip", type: "brewer", category: "batch-brewer" })).body;
    assert.equal(own.automatic, true, "a new drip machine starts as one");
    assert.equal((await call("POST", "/api/gear", { name: "Big cone", type: "brewer", defaultMethod: "batch" })).body.automatic, false, "the grind category alone doesn't make it one");
    const off = (await call("PUT", `/api/gear/${own.id}`, { ...own, automatic: false })).body;
    assert.equal(off.automatic, false);
    const { automatic: _a, ...older } = off;
    assert.equal((await call("PUT", `/api/gear/${own.id}`, older)).body.automatic, false, "an older client's save keeps the choice");
    const entry = (await call("POST", `/api/gear/${own.id}/library-entry`, {})).body.json;
    assert.equal(entry.includes("automatic"), false);
    await call("PUT", `/api/gear/${own.id}`, { ...own, automatic: true });
    assert.equal((await call("POST", `/api/gear/${own.id}/library-entry`, {})).body.json.includes('"automatic": true'), true);
  } finally { stop(); }
});

test("older installs and exports are filled once: the library's value, else by kind; a choice stays", async () => {
  const { db, call, stop } = await start("older.db");
  try {
    const t = "2026-01-01T00:00:00.000Z", g = (id, extra) => ({ id, name: id, type: "brewer", ownerId: 1, createdAt: t, updatedAt: t, ...extra });
    const r = await call("POST", "/api/setup/restore", { app: "brewlab", users: [{ id: 1, name: "Admin" }], gear_items: [
      g("drip", { catalogId: "hamilton-beach-drip", category: "batch-brewer" }), g("own-drip", { category: "batch-brewer" }), g("cone", { category: "cone-dripper" }),
      g("by-hand", { category: "batch-brewer", automatic: 0 }), g("rapid", { catalogId: "oxo-rapid-brewer", category: "rapid-brewer", defaultMethod: "rapid" })] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const now = () => Object.fromEntries(db.prepare("SELECT id, automatic FROM gear_items").all().map((x) => [x.id, x.automatic]));
    assert.deepEqual(now(), { drip: 1, "own-drip": 1, cone: 0, "by-hand": 0, rapid: 0 });
    assert.deepEqual(fillGearAutomatic(db), []);
  } finally { stop(); }
});

test("a recipe's steps at a machine: filling it is the screen's own step, the rest is listed", () => {
  const steps = [{ atSec: 0, label: "Fill reservoir to 1200g and start the brewer", targetWaterG: 1200, detail: "Half-batch switch off" }, { atSec: 360, label: "Stir the carafe", targetWaterG: 1200 }];
  assert.deepEqual(machineSteps(steps, 1200), { before: [], fill: "Half-batch switch off", after: [steps[1]], pours: 0 });
  // Anything more than "fill it and start" in its label is kept, and what comes first is listed first.
  const half = { atSec: 0, label: "Set the half-batch switch, then fill with 600 g of water and start", targetWaterG: 600 }, rinse = { atSec: 0, label: "Rinse the filter", targetWaterG: null };
  assert.deepEqual(machineSteps([rinse, half], 600), { before: [rinse], fill: half.label, after: [], pours: 0 });
  // A recipe written for pouring by hand: the machine pours, so only its other steps are said.
  const swirl = { atSec: 0, label: "Rinse", targetWaterG: null }, end = { atSec: 200, label: "Swirl", targetWaterG: null };
  assert.deepEqual(machineSteps([swirl, { atSec: 0, label: "Bloom", targetWaterG: 60 }, { atSec: 40, label: "Pour", targetWaterG: 650 }, end], 650), { before: [swirl], fill: null, after: [end], pours: 2 });
  assert.equal(machineSteps([{ atSec: 0, label: "Pour to 600g", targetWaterG: 600 }], 600).fill, null);
  assert.equal(machineSteps(scaleSteps(steps, 1200, 900), 900).after.length, 1, "at another amount too");
  assert.deepEqual(machineSteps([], 300), { before: [], fill: null, after: [], pours: 0 });
});

test("For next time on a drip machine never asks for a pouring technique", async () => {
  const { call, stop } = await start("advice.db");
  try {
    const drip = (await call("POST", "/api/gear/from-catalog", { catalogId: "hamilton-beach-drip" })).body, cone = (await call("POST", "/api/gear", { name: "Cone", type: "brewer", category: "cone-dripper" })).body;
    await call("PUT", "/api/settings", { brewAdvice: { enabled: false, when: "always", belowRating: 4, useAi: false } });
    const advise = async (brewerId) => {
      const b = (await call("POST", "/api/brews", { brewerId, method: "pourover", doseG: 20, waterG: 320, tempC: 94, rating: 2, processTags: ["dry spots"], steps: [] })).body;
      return JSON.stringify((await call("POST", `/api/brews/${b.id}/suggestion`, {})).body);
    };
    assert.match(await advise(cone.id), /swirl/i);
    assert.doesNotMatch(await advise(drip.id), /swirl|pour/i);
  } finally { stop(); }
});
