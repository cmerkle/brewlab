// Server-side safety & data tests: SSRF guard, backups/rotation, schema migration.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import dns from "node:dns";
import http from "node:http";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-test-"));
process.env.DATA_DIR = tmp;
process.env.BACKUP_DIR = path.join(tmp, "backups");
process.env.BACKUP_KEEP = "3";

const { isPrivateAddress, importFromLink } = await import("../dist/server/imports.js");
const { openDb } = await import("../dist/server/db.js");
const { createBackup, listBackups, exportAll } = await import("../dist/server/backup.js");

test("private / local addresses are refused by the link importer", () => {
  for (const ip of ["10.1.2.3", "127.0.0.1", "0.0.0.0", "100.64.0.1", "100.127.255.1", "169.254.169.254", "172.16.0.1", "172.31.9.9", "192.168.1.1", "224.0.0.1", "::1", "::", "fd12::1", "fe80::1", "::ffff:192.168.0.1", "[::1]",
    // Other spellings of loopback / private: mapped IPv4 in hex, NAT64, 6to4, Teredo, documentation, benchmarking, broadcast, zone ids.
    "::ffff:7f00:1", "[::ffff:7f00:1]", "::ffff:a00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:db8::1", "198.18.0.1", "255.255.255.255", "fe80::1%eth0", "not-an-ip"])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "100.63.255.255", "100.128.0.1", "172.32.0.1", "2606:4700::1111"])
    assert.equal(isPrivateAddress(ip), false, ip);
});

test("link import refuses local targets but honours IMPORT_ALLOW_HOSTS", async () => {
  for (const u of ["http://127.0.0.1:9/", "http://localhost/", "http://[::1]/", "http://printer.local/", "http://10.0.0.5/admin"]) {
    const r = await importFromLink(u);
    assert.equal(r.found, false);
    assert.match(r.message, /private or local network/, u);
  }
  process.env.IMPORT_ALLOW_HOSTS = "127.0.0.1";
  const r = await importFromLink("http://127.0.0.1:9/");
  assert.doesNotMatch(r.message, /private or local network/); // allowed through (then fails to connect)
  delete process.env.IMPORT_ALLOW_HOSTS;
});

/** A local "internal service" that must never be reached: counts requests. */
async function sentinel() {
  let hits = 0;
  const srv = http.createServer((_req, res) => { hits++; res.writeHead(200, { "content-type": "text/html" }); res.end("<h1>internal</h1>"); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { port: srv.address().port, hits: () => hits, close: () => srv.close() };
}

test("the importer can't reach loopback through other address spellings (mapped IPv6 in hex)", async () => {
  const s = await sentinel();
  try {
    for (const u of [`http://[::ffff:7f00:1]:${s.port}/api/health`, `http://[::ffff:127.0.0.1]:${s.port}/`, `http://2130706433:${s.port}/`, `http://0x7f.1:${s.port}/`]) {
      const r = await importFromLink(u);
      assert.match(r.message ?? "", /private or local network/, u);
    }
    assert.equal(s.hits(), 0, "the private endpoint received no request");
  } finally { s.close(); }
});

test("DNS rebinding, mixed DNS answers and redirects to private addresses are refused at connect time", async () => {
  const s = await sentinel();
  const real = dns.lookup;
  let calls = 0;
  // rebind.test answers public for the first lookup, loopback afterwards; mixed.test answers both at once.
  dns.lookup = (host, opts, cb) => {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    const answer = (list) => (opts?.all ? cb(null, list) : cb(null, list[0].address, list[0].family));
    if (host === "rebind.test") return answer(calls++ === 0 ? [{ address: "93.184.216.34", family: 4 }] : [{ address: "127.0.0.1", family: 4 }]);
    if (host === "mixed.test") return answer([{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }]);
    if (host === "nxdomain.test") return cb(Object.assign(new Error("not found"), { code: "ENOTFOUND" }));
    return real(host, opts, cb);
  };
  // An allowed fixture host that redirects to a private address.
  const hop = http.createServer((req, res) => {
    res.writeHead(302, { location: req.url === "/to-mapped" ? `http://[::ffff:7f00:1]:${s.port}/` : `http://rebind.test:${s.port}/` });
    res.end();
  });
  await new Promise((r) => hop.listen(0, "127.0.0.1", r));
  try {
    calls = 0;
    const rebind = await importFromLink(`http://rebind.test:${s.port}/products/x`);
    assert.match(rebind.message ?? "", /private or local network/, "rebinding after the first check");
    assert.ok(calls >= 2, "the connection did its own lookup");
    assert.match((await importFromLink(`http://mixed.test:${s.port}/`)).message ?? "", /private or local network/, "any private answer refuses");
    const nx = await importFromLink(`http://nxdomain.test:${s.port}/`);
    assert.equal(nx.found, false, "lookup errors fail closed");
    process.env.IMPORT_ALLOW_HOSTS = "127.0.0.1";
    for (const path of ["/to-mapped", "/to-rebind"]) {
      calls = 1; // rebind.test now answers loopback
      const r = await importFromLink(`http://127.0.0.1:${hop.address().port}${path}`);
      assert.match(r.message ?? "", /private or local network/, path);
    }
    assert.equal(s.hits(), 0, "the private endpoint received no request");
    // The allowlist still reaches its own host.
    const ok = await importFromLink(`http://127.0.0.1:${s.port}/page`);
    assert.doesNotMatch(ok.message ?? "", /private or local network/);
    assert.ok(s.hits() >= 1, "allow-listed fixture host is reachable");
  } finally {
    dns.lookup = real;
    delete process.env.IMPORT_ALLOW_HOSTS;
    hop.close(); s.close();
  }
});

test("migration adds inventory_items.photo to a database created by an older version", () => {
  const file = path.join(tmp, "old.db");
  const old = new Database(file);
  old.exec("CREATE TABLE inventory_items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, roaster TEXT, origin TEXT, processMethod TEXT, roastLevel TEXT, roastDate TEXT, purchaseDate TEXT, openedDate TEXT, finishedDate TEXT, amountG REAL, price REAL, url TEXT, rating INTEGER, notes TEXT, source TEXT NOT NULL DEFAULT 'manual', status TEXT NOT NULL DEFAULT 'unopened', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)");
  old.prepare("INSERT INTO inventory_items (name, createdAt, updatedAt) VALUES ('Old bag', 'x', 'x')").run();
  old.close();
  const db = openDb(file);
  const cols = db.prepare("PRAGMA table_info(inventory_items)").all().map((c) => c.name);
  assert.ok(cols.includes("photo"));
  assert.equal(db.prepare("SELECT name FROM inventory_items").get().name, "Old bag"); // data kept
  openDb(file).close(); // idempotent
  db.close();
});

test("older avoid lists gain optional origin and process fields without losing entries", () => {
  const file = path.join(tmp, "old-avoids.db");
  const old = new Database(file);
  old.exec("CREATE TABLE avoids (id INTEGER PRIMARY KEY, name TEXT NOT NULL, roaster TEXT, reason TEXT, url TEXT); INSERT INTO avoids (id, name, roaster) VALUES (1, 'Old Coffee', 'Example Roasters')");
  old.close();
  const db = openDb(file);
  const row = db.prepare("SELECT name, origin, processMethod FROM avoids WHERE id=1").get();
  assert.deepEqual(row, { name: "Old Coffee", origin: null, processMethod: null });
  db.close();
  openDb(file).close();
});

test("backups are valid SQLite copies and rotate to BACKUP_KEEP", async () => {
  const db = openDb(path.join(tmp, "live.db"));
  db.prepare("INSERT INTO tastings (name, verdict, createdAt) VALUES ('Test', 'liked', 'x')").run();
  for (let i = 0; i < 5; i++) {
    await createBackup(db, "manual");
    await new Promise((r) => setTimeout(r, 1100)); // distinct timestamped names
  }
  const list = listBackups();
  assert.equal(list.length, 3);
  const copy = new Database(path.join(process.env.BACKUP_DIR, list[0].name), { readonly: true });
  assert.equal(copy.prepare("SELECT COUNT(*) n FROM tastings").get().n, 1);
  assert.equal(copy.pragma("integrity_check", { simple: true }), "ok");
  copy.close();
  const ex = exportAll(db);
  assert.equal(ex.app, "brewlab");
  assert.equal(ex.tastings.length, 1);
  db.close();
});

/* ---------- look a bag up online after reading the label ---------- */
import { lookupOnline } from "../dist/server/imports.js";

test("online lookup fills in decaffeination alongside the page's original process", async () => {
  const saved = { ...process.env };
  process.env.LLM_API_KEY = "k"; delete process.env.LLM_PROVIDER; delete process.env.LLM_BASE_URL;
  try {
    const r = await lookupOnline({ name: "Test Lot" }, {
      fetchPage: async () => ({ found: true, draft: { processMethod: "Washed" } }),
      search: async () => ({ found: true, url: "https://roaster.example/products/test", decaffeination: "swiss-water" }),
    });
    assert.equal(r.draft.processMethod, "Washed");
    assert.equal(r.draft.decaffeination, "swiss-water");
    assert.equal(r.sources.decaffeination, "search");
  } finally {
    process.env = saved;
  }
});

test("lookup: product page beats the search summary; empty stays empty; only fields with a source", async () => {
  const saved = { ...process.env };
  process.env.LLM_API_KEY = "k"; delete process.env.LLM_PROVIDER; delete process.env.LLM_BASE_URL; // anthropic default → search supported
  try {
    const search = async () => ({ found: true, url: "https://roaster.example/products/hillside", name: "Hillside", roaster: "Sample Roasters", origin: "Ethiopia (search)", processMethod: "Natural", roastLevel: "", tastingNotes: "blueberry", details: "", amountG: null, price: 25, priceCurrency: "USD" });
    const fetchPage = async (url) => ({ found: true, source: "link", message: "", fields: ["origin", "price"], draft: { origin: "Ethiopia, Guji", price: 22, url } });
    const r = await lookupOnline({ name: "Hillside", roaster: "Sample Roasters" }, { search, fetchPage });
    assert.equal(r.found, true);
    assert.equal(r.url, "https://roaster.example/products/hillside");
    assert.equal(r.draft.origin, "Ethiopia, Guji"); assert.equal(r.sources.origin, "page");
    assert.equal(r.draft.price, 22); assert.equal(r.sources.price, "page");
    assert.equal(r.draft.tastingNotes, "blueberry"); assert.equal(r.sources.tastingNotes, "search");
    assert.ok(!("roastLevel" in r.draft) && !("amountG" in r.draft), "nothing invented for fields the page didn't state");

    const blocked = await lookupOnline({ name: "Hillside" }, { search, fetchPage: async () => { throw new Error("429"); } });
    assert.equal(blocked.draft.origin, "Ethiopia (search)", "a rate-limited page falls back to what search reported");
    assert.equal(blocked.draft.priceCurrency, "USD");
    assert.equal(blocked.sources.priceCurrency, "search");
    const cad = await lookupOnline({ name: "Hillside" }, { search, fetchPage: async (url) => ({ found: true, source: "link", message: "", fields: ["price"], draft: { price: 25, priceCurrency: "CAD", url } }) });
    assert.equal(cad.draft.priceCurrency, "CAD", "AI cannot relabel an explicitly non-USD price");
    const matching = await lookupOnline({ name: "Hillside" }, { search, fetchPage: async (url) => ({ found: true, source: "link", message: "", fields: ["price"], draft: { price: 25, url } }) });
    assert.equal(matching.draft.priceCurrency, "USD");
    assert.equal(matching.sources.priceCurrency, "search");
    const differing = await lookupOnline({ name: "Hillside" }, { search, fetchPage });
    assert.equal(differing.draft.priceCurrency, undefined, "a different search price does not identify the page price's currency");

    const miss = await lookupOnline({ name: "Nope" }, { search: async () => ({ found: false, url: "", name: "", roaster: "", origin: "", processMethod: "", roastLevel: "", tastingNotes: "", details: "", amountG: null, price: null }), fetchPage });
    assert.equal(miss.found, false);
    assert.match(miss.message, /Couldn't find this coffee/);
    assert.match((await lookupOnline({}, { search, fetchPage })).message, /at least the coffee or roaster/);
  } finally {
    for (const k of ["LLM_API_KEY", "LLM_PROVIDER", "LLM_BASE_URL"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

test("lookup: without a search-capable provider it says so instead of guessing", async () => {
  const saved = process.env.LLM_API_KEY; delete process.env.LLM_API_KEY;
  try {
    const r = await lookupOnline({ name: "X" }, { search: async () => { throw new Error("should not be called"); }, fetchPage: async () => ({ found: false }) });
    assert.equal(r.found, false);
    assert.match(r.message, /needs an AI provider with web search/);
  } finally { if (saved !== undefined) process.env.LLM_API_KEY = saved; }
});
