// Accessories (kettles, scales, puck prep tools …), and what gear cost, when it was bought and when it stopped being used.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-accessories-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadBrewVocab, loadGearCare } = await import("../dist/server/catalog.js");
const { accessoryGroups, accessoryKind, offered, ownKinds } = await import("../dist/shared/gear.js");
const { saysAmount } = await import("../dist/shared/money.js");
const { gearCost, gearSpendEvents, filterSpendEvents, spentIn } = await import("../dist/shared/insights.js");
const { buildItemsFile, ITEM_KINDS } = await import("../dist/shared/items.js");
const { careFits } = await import("../dist/shared/care.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { ToolRunner } = await import("../dist/server/llm.js");
const { getSettings } = await import("../dist/server/settings.js");
const kinds = loadBrewVocab().vocab.accessories;

const db = openDb(path.join(process.env.DATA_DIR, "brewlab.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const call = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
test.after(() => { server.close(); db.close(); });

test("types: the list's spelling, your own kept, headings in the list's order", () => {
  assert.equal(accessoryKind(" gooseneck  kettle ", kinds), "Kettle");
  assert.equal(accessoryKind("Knock box", kinds), "Knock box");
  assert.equal(accessoryKind("blind shaker", kinds), "Blind shaker");
  assert.equal(kinds.find((k) => k.label === "Blind shaker").group, "Puck prep");
  assert.deepEqual([accessoryKind("dose cup", kinds), kinds.find((k) => k.label === "Dosing cup").group, accessoryKind("milk jug", kinds)], ["Dosing cup", "Puck prep", "Milk pitcher"]);
  assert.deepEqual([accessoryKind("rdt spray bottle", kinds), kinds.find((k) => k.label === "RDT atomizer").group], ["RDT atomizer", "Puck prep"]);
  assert.equal(accessoryKind("  ", kinds), null);
  const items = [{ kind: null }, { kind: "knock box" }, { kind: "WDT tool" }, { kind: "Scale" }, { kind: "Tamper" }, { kind: "Knock box" }, { kind: "Kettle" }];
  assert.deepEqual(accessoryGroups(items, kinds).map((g) => [g.title, g.items.length]), [["Kettles", 1], ["Scales", 1], ["Puck prep", 2], ["knock box", 2], ["Other", 1]]);
  assert.equal(ownKinds(items, kinds).length, 1);
  assert.deepEqual(offered([{ id: "a" }, { id: "b", retiredDate: "2026-01-01" }, { id: "c", retiredDate: "2026-01-01" }], "c", null).map((g) => g.id), ["a", "c"]);
});

test("saving one: type matched, http links only, an older client's save keeps the rest, never another kind of gear", async () => {
  const made = await call("POST", "/gear", { type: "other", name: "Example Kettle", kind: "electric kettle", brand: "Example", url: "https://example.com/kettle", price: 120.5, acquiredDate: "2026-03-01" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const k = made.body;
  assert.deepEqual([k.kind, k.price, k.acquiredDate, k.retiredDate], ["Kettle", 120.5, "2026-03-01", null]);
  assert.equal((await call("PUT", `/gear/${k.id}`, { type: "other", name: "Example Kettle", url: "javascript:alert(1)" })).status, 400);
  const old = (await call("PUT", `/gear/${k.id}`, { type: "other", name: "Renamed Kettle" })).body;
  assert.deepEqual([old.name, old.kind, old.url, old.price, old.acquiredDate], ["Renamed Kettle", "Kettle", "https://example.com/kettle", 120.5, "2026-03-01"]);
  assert.equal((await call("PUT", `/gear/${k.id}`, { type: "brewer", name: "Renamed Kettle" })).status, 400);
  assert.equal((await call("PUT", `/gear/${k.id}`, { type: "other", name: "Renamed Kettle", retiredDate: "2026-02-01" })).status, 400, "not before it was bought");
  const cleared = (await call("PUT", `/gear/${k.id}`, { type: "other", name: "Renamed Kettle", price: null, acquiredDate: "" })).body;
  assert.deepEqual([cleared.price, cleared.acquiredDate], [null, null]);
  assert.equal((await call("POST", "/gear", { type: "grinder", name: "Example Grinder", kind: "Kettle" })).body.kind, null, "only accessories have a type of their own");
});

test("an item from before accessories can still be made the brewer it is", async () => {
  const old = (await call("POST", "/gear", { type: "other", name: "Old thing" })).body;
  assert.equal(old.kind, null);
  assert.equal((await call("PUT", `/gear/${old.id}`, { type: "brewer", name: "Old thing", defaultMethod: "pourover" })).body.type, "brewer");
});

test("no longer used: no care reminders, no library recipes, and recipes keep it", async () => {
  const b = (await call("POST", "/gear/from-catalog", { catalogId: "hario-v60-02" })).body;
  const r = (await call("POST", "/recipes", { name: "Kept", brewerId: b.id, method: "pourover", doseG: 15, waterG: 250, steps: [] })).body;
  const templates = async () => (await call("GET", `/setup/templates?brewerId=${b.id}`)).body;
  const count = (t) => (t.templates ?? t.recipes ?? t).length;
  assert.ok(count(await templates()) > 0);
  assert.equal((await call("PUT", `/gear/${b.id}`, { ...b, retiredDate: "2026-06-01" })).body.retiredDate, "2026-06-01");
  assert.equal(count(await templates()), 0);
  assert.equal((await call("GET", "/recipes")).body.find((x) => x.id === r.id).brewerId, b.id);
  const care = (await call("GET", "/care")).body;
  assert.equal(JSON.stringify(care.items ?? care).includes(`"${b.id}"`), false);
});

test("care: a kettle is offered descaling by days; a scale isn't", async () => {
  const { tasks } = loadGearCare();
  assert.deepEqual(tasks.filter((t) => t.id === "descale-kettle" && careFits({ type: "other", kind: "Kettle" }, t)).map((t) => [t.amount, t.days]), [[null, 90]]);
  assert.equal(tasks.some((t) => careFits({ type: "other", kind: "Scale" }, t)), false);
});

test("exports leave price and dates out unless personal details are chosen", () => {
  const data = { ...Object.fromEntries(ITEM_KINDS.map((k) => [k, []])), gear: [{ id: "k", type: "other", name: "Kettle", kind: "Kettle", url: "https://example.com", price: 90, acquiredDate: "2026-01-02", retiredDate: null }] };
  const all = Object.fromEntries(ITEM_KINDS.map((k) => [k, "all"]));
  const plain = buildItemsFile(data, all, { personal: false, currency: "USD" }).gear[0], full = buildItemsFile(data, all, { personal: true, currency: "USD" }).gear[0];
  assert.deepEqual([plain.kind, plain.url, "price" in plain, "acquiredDate" in plain], ["Kettle", "https://example.com", false, false]);
  assert.deepEqual([full.price, full.acquiredDate], [90, "2026-01-02"]);
});

test("what gear cost: in use only; spending counts what's retired too", () => {
  const gear = [{ t: "A", price: 100, acquiredDate: "2026-01-10" }, { t: "A", price: 50, acquiredDate: "2025-01-10", retiredDate: "2026-01-01" }, { t: "B", price: 300 }, { t: "B", price: null, acquiredDate: "2026-01-11" }];
  const c = gearCost(gear, (g) => g.t);
  assert.deepEqual([c.total, c.unpriced, c.retired, c.rows.map((r) => [r.label, r.value])], [400, 1, 1, [["B", 300], ["A", 100]]]);
  const s = gearSpendEvents(gear);
  assert.equal(s.skipped, 2);
  assert.equal(spentIn(s.events, { from: new Date(2024, 0, 1), to: new Date(2027, 0, 1) }), 150);
  assert.equal(spentIn(s.events, { from: new Date(2026, 0, 1), to: new Date(2027, 0, 1) }), 100);
});

test("the assistant sees all gear, with what was paid, and gear spending in a period", async () => {
  const s = (await call("POST", "/gear", { type: "other", name: "Example Scale", kind: "Scale", price: 80, acquiredDate: "2026-04-02", retiredDate: "2026-05-02", details: "0.1 g" })).body;
  const ctx = assistantContext(db, 1, getSettings(db, 1)), run = (name, args) => JSON.parse(new ToolRunner(ctx.tools).run(name, args));
  const seen = ctx.snapshot();
  assert.ok(seen.accessoryKinds.includes("Kettle"));
  const g = seen.gear.find((x) => x.id === s.id);
  assert.deepEqual([g.accessory, g.pricePaid, g.acquiredOn, g.noLongerUsedSince], ["Scale", 80, "2026-04-02", "2026-05-02"]);
  assert.match(JSON.stringify(run("get_gear", { id: s.id })), /0\.1 g/);
  assert.match(JSON.stringify(run("brew_stats", { from: "2026-04-01", to: "2026-04-30" })), /"gearSpent":80/);
  assert.match(JSON.stringify(run("brew_stats", { from: "2026-05-01", to: "2026-05-30" })), /"gearSpent":0/);
});

test("all-time gear spending counts what was bought before the first brew", () => {
  db.prepare("INSERT INTO brews (userId, brewedAt, doseG) VALUES (1, '2026-06-01T08:00:00.000Z', 18)").run();
  const ctx = assistantContext(db, 1, getSettings(db, 1)), stats = JSON.parse(new ToolRunner(ctx.tools).run("brew_stats", { period: "all" }));
  const all = db.prepare("SELECT SUM(price) n FROM gear_items WHERE acquiredDate IS NOT NULL").get().n;
  assert.ok(all >= 80);
  assert.equal((stats.result ?? stats).totals.gearSpent, all);
});

test("an upgrade cut short finishes the gear columns on the next start", () => {
  const file = path.join(process.env.DATA_DIR, "half.db");
  const first = openDb(file);
  for (const c of ["url", "acquiredDate", "price", "retiredDate"]) first.exec(`ALTER TABLE gear_items DROP COLUMN ${c}`);
  first.close();
  const again = openDb(file), cols = again.prepare("PRAGMA table_info(gear_items)").all().map((c) => c.name);
  again.close();
  for (const c of ["kind", "url", "acquiredDate", "price", "retiredDate"]) assert.ok(cols.includes(c), c);
});

test("a price in someone's words", () => {
  for (const [text, n, yes] of [["I paid $1,299 for it", 1299, true], ["1.299,00 €", 1299, true], ["49,95 EUR", 49.95, true], ["about 1.2k", 1200, true], ["1 299 kr", 1299, true], ["40 2 years ago", 40, true],
    ["$165.", 165, true], ["what did my kettle cost?", 165, false], ["I paid 140", 40, false], ["$40.50", 40, false]]) assert.equal(saysAmount(text, n), yes, `${text}: ${n}`);
});

test("filters have a price and a date acquired: kept when left out, personal in exports, in spending and the assistant", async () => {
  const f = (await call("POST", "/filters", { name: "Example Papers", material: "paper", packSize: 100, price: 9.5, acquiredDate: "2026-07-03" })).body;
  assert.deepEqual([f.price, f.acquiredDate], [9.5, "2026-07-03"]);
  const kept = (await call("PUT", `/filters/${f.id}`, { name: "Example Papers", material: "paper" })).body;
  assert.deepEqual([kept.price, kept.acquiredDate], [9.5, "2026-07-03"], "an older app's save keeps them");
  assert.equal((await call("POST", "/filters", { name: "Odd", material: "paper", price: -1 })).status, 400);
  const ctx = assistantContext(db, 1, getSettings(db, 1)), run = (name, args) => new ToolRunner(ctx.tools).run(name, args);
  assert.match(run("coffee_filters", { query: "Example Papers" }), /"pricePaid":9.5,"acquiredOn":"2026-07-03"/);
  assert.match(run("brew_stats", { from: "2026-07-01", to: "2026-07-31" }), /"gearSpent":0,"filtersSpent":9.5/);
  const data = { ...Object.fromEntries(ITEM_KINDS.map((k) => [k, []])), filters: [kept] }, all = Object.fromEntries(ITEM_KINDS.map((k) => [k, "all"]));
  assert.equal("price" in buildItemsFile(data, all, { personal: false }).filters[0], false);
  assert.equal(buildItemsFile(data, all, { personal: true, currency: "USD" }).filters[0].price, 9.5);
  // Used up and bought again: every pack is spending on its own day.
  const twice = (await call("PUT", `/filters/${f.id}/stock`, { price: 10.25, date: "2026-08-04" })).body;
  assert.deepEqual([twice.price, twice.packs, twice.left], [9.5, [{ date: "2026-08-04", price: 10.25 }], null], "a filter that isn't counted only takes the cost");
  assert.equal((await call("PUT", `/filters/${f.id}/stock`, {})).status, 400);
  assert.equal((await call("PUT", `/filters/${f.id}/stock`, { add: 5, left: 0, price: 3 })).status, 409, "and no count");
  await call("PUT", `/filters/${f.id}`, { name: "Example Papers", material: "paper", count: 10 });
  const counted = (await call("PUT", `/filters/${f.id}/stock`, { add: 100, left: 10, price: 11, date: "2026-07-20" })).body;
  assert.deepEqual([counted.left, counted.packs.map((p) => p.date)], [110, ["2026-07-20", "2026-08-04"]]);
  const spend = filterSpendEvents([counted, { name: "No price" }]);
  assert.deepEqual([spend.events.map((e) => e.value).sort(), spend.skipped], [[10.25, 11, 9.5], 1]);
  assert.match(new ToolRunner(assistantContext(db, 1, getSettings(db, 1)).tools).run("brew_stats", { from: "2026-08-01", to: "2026-08-31" }), /"filtersSpent":10.25/);
  assert.deepEqual((await call("PUT", `/filters/${f.id}`, { name: "Example Papers", material: "paper", packs: [{ date: "2026-08-04", price: 10.25 }] })).body.packs.length, 1);
  const cleared = (await call("PUT", `/filters/${f.id}`, { name: "Example Papers", material: "paper", price: null, acquiredDate: null })).body;
  assert.deepEqual([cleared.price, cleared.acquiredDate], [null, null]);
});
