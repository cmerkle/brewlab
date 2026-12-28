// The household's currency: formatting, exchange rates (a local stand-in for the ECB file) and prices converted on their way in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-money-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const day = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
const XML = (d = day) => `<?xml version="1.0"?><gesmes:Envelope><Cube><Cube time='${d}'><Cube currency='USD' rate='1.2'/><Cube currency='GBP' rate='0.9'/><Cube currency='JPY' rate='180'/></Cube></Cube></gesmes:Envelope>`;
let hits = 0, asked = [], answer = () => XML();
const ecb = http.createServer((req, res) => { hits++; asked.push({ url: req.url, headers: req.headers }); const x = answer(); if (x == null) res.statusCode = 503; res.end(x ?? ""); });
await new Promise((r) => ecb.listen(0, "127.0.0.1", r));
process.env.RATES_URL = `http://127.0.0.1:${ecb.address().port}/daily.xml`;

const M = await import("../dist/shared/money.js");
const R = await import("../dist/server/rates.js");
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { buildItemsFile, readItemsFile, planImport, runImport, ITEM_KINDS } = await import("../dist/shared/items.js");
const { bagMatches } = await import("../dist/shared/stash.js");

const db = openDb(path.join(process.env.DATA_DIR, "brewlab.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
after(() => { server.close(); ecb.close(); });
const call = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const currency = (c) => call("PUT", "/api/settings", { currency: c });

test("amounts are written with the currency's own symbol and decimals", () => {
  const f = (n, c, o) => M.fmtMoney(n, c, { locale: "en-US", ...o });
  assert.equal(f(18.5, "USD"), "$18.50"); assert.equal(f(18, "USD", { whole: true }), "$18"); assert.equal(f(18.5, "USD", { whole: true }), "$18.50");
  assert.equal(f(18.5, "GBP"), "£18.50"); assert.equal(f(1900, "JPY"), "¥1,900"); assert.equal(f(18, "CAD", { named: true, whole: true }), "CA$18"); assert.equal(f(18, "CAD", { whole: true }), "$18");
  assert.equal(M.currencyCode(" gbp "), "GBP"); for (const x of ["", "£", "XQZ", null, 5]) assert.equal(M.currencyCode(x), null);
  assert.equal(M.roundMoney(1234.56, "JPY"), 1235); assert.equal(M.roundMoney(1.005, "USD"), 1.01);
});

test("rates: read only when needed, kept, and never guessed", async () => {
  hits = 0; R.forgetRates();
  const same = { price: 20, priceCurrency: "USD" }; await R.settlePrice(same, "USD");
  const none = { price: 20 }; await R.settlePrice(none, "GBP");
  assert.deepEqual([same, none, hits], [{ price: 20, priceCurrency: "USD" }, { price: 20 }, 0], "nothing to convert, nothing fetched");
  const d = { price: 24, priceCurrency: "USD" }; await R.settlePrice(d, "GBP");
  assert.deepEqual(d, { price: 18, priceCurrency: "GBP", priceFrom: { amount: 24, currency: "USD", rate: 0.75, date: day } });
  assert.equal((await R.convertPrice(9, "GBP", "EUR")).price, 10); assert.equal((await R.convertPrice(10, "EUR", "JPY")).price, 1800);
  assert.equal(await R.convertPrice(10, "KWD", "GBP"), null, "a currency the bank doesn't list");
  assert.equal(hits, 1, "one file for them all");
  assert.equal(asked[0].url, "/daily.xml"); assert.doesNotMatch(JSON.stringify(asked[0]), /GBP|USD/, "the request doesn't say what is converted");
  for (const bad of [() => null, () => "<html>busy</html>", () => XML("2020-01-02")]) { R.forgetRates(); answer = bad; assert.equal(await R.convertPrice(10, "USD", "GBP"), null); }
  answer = () => XML(); R.forgetRates();
});

test("the setting: checked, the household's, and it leaves saved prices alone", async () => {
  const bag = (await call("POST", "/api/inventory", { name: "Example Lot", roaster: "Example Roasters", price: 18.5 })).body;
  assert.equal((await call("GET", "/api/setup")).body.settings.currency, "USD");
  assert.equal((await currency("gbp")).status, 400); assert.equal((await currency("XQZ")).status, 400);
  assert.equal((await currency("GBP")).body.currency, "GBP");
  assert.equal((await call("GET", "/api/inventory")).body.find((b) => b.id === bag.id).price, 18.5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM user_settings WHERE key='currency'").get().n, 0);
  assert.equal((await call("POST", "/api/inventory", { name: "Won lot", price: 25000 })).status, 200, "currencies with large numbers fit");
  assert.ok(bagMatches({ name: "x", price: 18.5 }, "£18.50", undefined, "GBP")); assert.ok(!bagMatches({ name: "x", price: 18.5 }, "$18.50", undefined, "GBP"));
});

test("Discover: a pick keeps the roaster's price and converts it when it goes in the Stash", async () => {
  await currency("GBP");
  const add = async (x) => (await call("POST", "/api/inventory/add-from-recommendation", { roaster: "Example Roasters", ...x })).body.item;
  const a = await add({ name: "From abroad", priceAmount: 24, priceCurrency: "USD" });
  assert.equal(a.price, 18); assert.match(a.notes, /Listed at (US)?\$24\.00, converted at the European Central Bank's rate/);
  const b = await add({ name: "Unlisted currency", priceAmount: 5, priceCurrency: "KWD" });
  assert.equal(b.price, null); assert.match(b.notes, /Listed at KWD/);
  assert.equal((await add({ name: "At home", priceAmount: 12 })).price, 12);
  assert.equal((await call("POST", "/api/inventory/add-from-recommendation", { name: "Bad", priceAmount: 5, priceCurrency: "pounds" })).status, 400);
  // A typed candidate is in today's currency, and stays in it when the setting changes.
  const c = (await call("POST", "/api/discover/candidates", { name: "Typed", roaster: "Example Roasters", priceAmount: 9 })).body;
  await currency("EUR");
  await call("POST", "/api/discover/refresh", {});
  const pick = db.prepare("SELECT * FROM picks WHERE name='Typed'").get();
  assert.ok(c && pick, "published"); assert.deepEqual([pick.priceAmount, pick.priceCurrency], [9, "GBP"]);
  await call("POST", `/api/discover/picks/${pick.id}/add-to-inventory`, {});
  assert.equal(db.prepare("SELECT price FROM inventory_items WHERE name='Typed'").get().price, 10);
});

test("a Brewlab items file brings its currency; an older one was USD", async () => {
  const all = Object.fromEntries(ITEM_KINDS.map((k) => [k, "all"]));
  const data = { gear: [], waters: [], recipes: [], bags: [{ id: 1, name: "Moved lot", roaster: "Example Roasters", price: 24 }] };
  assert.equal(buildItemsFile(data, all, { personal: false, currency: "USD" }).currency, undefined);
  const file = readItemsFile(JSON.stringify(buildItemsFile(data, all, { personal: true, currency: "USD" }))).file;
  assert.equal(file.currency, "USD");
  await currency("GBP");
  const api = async (m, u, b) => { const r = await call(m, u, b); if (r.status >= 400) throw new Error(r.body.error); return r.body; };
  const run = (f, from) => runImport(planImport(f, { gear: [], waters: [], bags: [], recipes: [] }), new Set(), api, { from, to: "GBP" });
  const [ok] = await run(file, "USD"); assert.match(ok.note, /converted from .*24.* to .*18/);
  assert.equal(db.prepare("SELECT price FROM inventory_items WHERE name='Moved lot'").get().price, 18);
  const [left] = await run({ ...file, bags: [{ ...file.bags[0], name: "No rate" }] }, "KWD"); assert.ok(left.ok); assert.match(left.note, /without its price/);
  assert.equal(db.prepare("SELECT price FROM inventory_items WHERE name='No rate'").get().price, null);
});

test("metrics name the currency", async () => {
  await call("PUT", "/api/settings", { metrics: true });
  const text = await (await fetch(`http://127.0.0.1:${server.address().port}/metrics`)).text();
  assert.match(text, /brewlab_currency_info\{currency="GBP"\} 1/);
});

test("the online demo never asks for rates", async () => {
  const { currentRates, forgetRates } = await import("../dist/server/rates.js");
  forgetRates();
  process.env.DEMO = "1";
  try { let asked = 0; assert.equal(await currentRates(async () => { asked++; throw new Error("no"); }), null); assert.equal(asked, 0); }
  finally { delete process.env.DEMO; forgetRates(); }
});

/** Another install, to restore or seed into. */
const other = async (file) => {
  const d = openDb(path.join(process.env.DATA_DIR, file)), { app: a } = createApp(d);
  const s = await new Promise((r) => { const x = a.listen(0, "127.0.0.1", () => r(x)); });
  after(() => { s.closeAllConnections(); s.close(); });
  return { db: d, call: async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${s.address().port}${url}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() }; } };
};

test("a full export brings the currency its prices are in, and what the household shares; an older one changes neither", async () => {
  const sharing = { ...(await call("GET", "/api/setup")).body.settings.sharing, gear: false, recipes: "all" };
  assert.equal((await call("PUT", "/api/settings", { currency: "JPY", sharing })).status, 200);
  await call("POST", "/api/inventory", { name: "Harbor Blend", price: 1800 });
  const file = (await call("GET", "/api/export")).body;
  assert.deepEqual(file.household, { currency: "JPY", sharing });
  const b = await other("restored.db");
  assert.equal((await b.call("POST", "/api/setup/restore", file)).status, 200);
  const set = (await b.call("GET", "/api/setup")).body.settings;
  assert.deepEqual([set.currency, set.sharing], ["JPY", sharing]);
  assert.equal((await b.call("GET", "/api/inventory")).body.find((x) => x.name === "Harbor Blend").price, 1800);
  for (const [i, household] of [undefined, { currency: "nope", sharing: { gear: "yes" } }].entries()) {
    const c = await other(`older-${i}.db`);
    assert.equal((await c.call("POST", "/api/setup/restore", { ...file, household })).status, 200);
    const s = (await c.call("GET", "/api/setup")).body.settings;
    assert.deepEqual([s.currency, s.sharing.gear], ["USD", true]);
  }
  await call("PUT", "/api/settings", { currency: "USD", sharing: { ...sharing, gear: true, recipes: "per-recipe" } });
});

test("an items import uses the household's currency as it is now, not what an open page last knew", async () => {
  await currency("JPY");
  const plan = [{ kind: "bags", label: "Stale Tab", existingId: null, item: { name: "Stale Tab", price: 24 } }];
  const run = async (to) => { const seen = []; const out = await runImport(plan, new Set(), async (m, u, b) => { const r = await call(m, u, b); if (u === "/api/inventory") seen.push(b.price); if (r.status >= 300) throw new Error(r.body.error); return r.body; }, { from: "USD", to }); return [seen[0], out[0].note]; };
  for (const to of ["USD", "GBP", "JPY"]) { const [price, note] = await run(to); assert.equal(price, 3600, `page thought ${to}`); assert.match(note, /¥3,600/); }
  await currency("USD");
  assert.deepEqual(await run("JPY"), [24, undefined], "the same currency: nothing converted or said");
});

test("a candidate changed by an older client keeps its price's currency, and answers say what's saved", async () => {
  await currency("GBP");
  const made = (await call("POST", "/api/discover/candidates", { name: "Dune", roaster: "Example", priceAmount: 9 })).body;
  assert.equal(made.priceCurrency, "GBP");
  await currency("JPY");
  const put = async (b) => (await call("PUT", `/api/discover/candidates/${made.id}`, { name: "Dune 2", roaster: "Example", priceAmount: 9, ...b })).body.priceCurrency;
  assert.equal(await put({}), "GBP");
  assert.equal(await put({ priceCurrency: "EUR" }), "EUR");
  assert.equal(await put({ priceCurrency: null }), "JPY", "null = the household's");
  await currency("USD");
});

test("seeded picks keep a stated currency; one without was USD", async () => {
  const { runSeed } = await import("../dist/server/seed.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-picks-"));
  const pick = (id, x) => ({ id, name: `Pick ${id}`, roaster: "Example", ...x });
  fs.writeFileSync(path.join(dir, "recommendations-board.json"), JSON.stringify({ latestEdition: { id: 1, weekLabel: "Week 1", picks: [pick(1, { priceAmount: 25, priceCurrency: "EUR" }), pick(2, { priceAmount: 20 }), pick(3, {})] } }));
  const d = openDb(path.join(process.env.DATA_DIR, "seeded.db"));
  runSeed(d, dir);
  assert.deepEqual(d.prepare("SELECT priceCurrency c FROM picks ORDER BY id").all().map((x) => x.c), ["EUR", "USD", null]);
});

test("prices read from pages and labels: the amount as written, with its own currency", async () => {
  const I = await import("../dist/server/imports.js");
  for (const [x, n] of [[24, 24], ["24.50", 24.5], ["24,50", 24.5], ["€ 1.234,50", 1234.5], ["1,234.50", 1234.5], ["1,900", 1900], ["1.234.567", 1234567], ["", null], ["free", null], [0, null], ["1,2,3", null]]) assert.equal(I.readAmount(x), n, String(x));
  const page = (offers, meta = "", more = "") => I.extractFromHtml(`<html><head><meta property="og:type" content="product">${meta}<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Hillside Coffee", description: `Washed coffee from Kenya. ${more}`, offers })}</script></head><body><main>Origin: Kenya</main></body></html>`, "https://example.com/x").draft;
  const og = (a, c) => `<meta property="product:price:amount" content="${a}"><meta property="product:price:currency" content="${c}">`;
  const money = (d) => [d.price, d.priceCurrency];
  assert.deepEqual(money(page({ price: "24,50", priceCurrency: "EUR" })), [24.5, "EUR"]);
  assert.deepEqual(money(page({ price: 24 }, og("18", "GBP"))), [24, undefined], "another price's currency isn't this one's");
  assert.deepEqual(money(page({ price: 24 }, og("24.00", "GBP"))), [24, "GBP"], "the same price: its currency is");
  assert.deepEqual(money(page(undefined, og("18", "GBP"))), [18, "GBP"]);
  const label = (t) => money(I.draftFromOcrText(`Coffee: Hillside\n${t}\n250 g`));
  assert.deepEqual(label("Price: USD 24.00"), [24, "USD"]); assert.deepEqual(label("PRICE £12.50"), [12.5, "GBP"]); assert.deepEqual(label("Price: 9,50 €"), [9.5, "EUR"]);
  assert.deepEqual(label("Price: $14"), [14, undefined]); assert.deepEqual(label("Priced to share"), [undefined, undefined]);
});
