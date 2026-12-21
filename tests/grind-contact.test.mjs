// Grind moves are a percentage of the distance from burr contact (grindRanges.contactDial); when that isn't known the burrs
// are assumed to touch at 0. The library fills the contact point into installed grinders once.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-contact-"));
const { grindMagnitude, trialGrindMove, doseGrindMove, contactAssumed } = await import("../dist/shared/grind.js");
const { loadCatalog } = await import("../dist/server/catalog.js");
const { openDb } = await import("../dist/server/db.js");
const { syncGearWithLibrary } = await import("../dist/server/seed.js");

const ranges = (extra = {}) => ({ min: 0, max: 40, step: 1, methods: { pourover: { low: 20, high: 26 } }, ...extra });
const grinder = (extra) => ({ id: "g", name: "Example", units: "clicks", grindRanges: ranges(extra) });

test("moves are measured from the burr contact point", () => {
  assert.equal(grindMagnitude(grinder({ contactDial: 0 }), 24), 24);
  assert.equal(grindMagnitude(grinder({ contactDial: 4 }), 24), 20, "a dial whose contact is at 4 counts from there");
  assert.equal(grindMagnitude(grinder({}), 24), 24, "unknown: the burrs are assumed to touch at 0");
  assert.equal(contactAssumed(grinder({})), true);
  assert.equal(contactAssumed(grinder({ contactDial: 0 })), false);
  assert.equal(trialGrindMove(grinder({ contactDial: 0 }), "pourover", 24, 10), 2);
  assert.equal(trialGrindMove(grinder({ contactDial: 0 }), "pourover", 24, 1), 1, "a trial always moves at least one step");
  const cfg = { enabled: true, percent: 20, methods: ["pourover"], percentages: { g: { pourover: 10 } } };
  assert.equal(doseGrindMove(grinder({ contactDial: 0 }), "pourover", 24, 15, 30, cfg), 2.4);
});

test("startup fills the library's contact point into installed grinders, never over yours", () => {
  const db = openDb();
  const lib = loadCatalog().gear.find((g) => g.id === "k-ultra");
  assert.equal(lib.grindRanges.contactDial, 0);
  const { contactDial: _c, ...withoutContact } = lib.grindRanges;
  const edited = { ...withoutContact, methods: { ...withoutContact.methods, pourover: { low: 60, high: 75 } } };
  const ins = db.prepare("INSERT INTO gear_items (id, type, name, units, grindRanges, catalogId, catalogVersion, createdAt, updatedAt) VALUES (?, 'grinder', ?, ?, ?, 'k-ultra', ?, '2026-01-01', '2026-01-01')");
  ins.run("mine-edited", "Edited", lib.units, JSON.stringify(edited), lib.version);
  ins.run("mine-cleared", "Cleared", lib.units, JSON.stringify({ ...withoutContact, contactDial: null }), lib.version);
  ins.run("mine-set", "Set", lib.units, JSON.stringify({ ...withoutContact, contactDial: 3 }), lib.version);
  const out = syncGearWithLibrary(db);
  const get = (id) => JSON.parse(db.prepare("SELECT grindRanges FROM gear_items WHERE id=?").get(id).grindRanges);
  assert.ok(out.contact.includes("mine-edited"));
  assert.equal(get("mine-edited").contactDial, 0);
  assert.deepEqual(get("mine-edited").methods.pourover, { low: 60, high: 75 }, "your ranges are kept");
  assert.equal(get("mine-cleared").contactDial, null);
  assert.equal(get("mine-set").contactDial, 3);
  assert.equal(syncGearWithLibrary(db).contact.length, 0, "runs once");
});
