// Links from people, imports and AI answers are http(s) only, so nothing stored can run as
// javascript: (or open data:) when someone in the household clicks it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-links-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { httpUrl } = await import("../dist/shared/url.js");
const { app } = createApp(openDb(path.join(tmp, "links.db")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const BAD = ["javascript:alert(1)", "JavaScript:alert(1)", " javascript:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "file:///etc/passwd", "not a url"];

test("httpUrl keeps http(s) links and refuses the rest", () => {
  assert.equal(httpUrl("https://example.com/beans"), "https://example.com/beans");
  assert.equal(httpUrl(" http://example.com "), "http://example.com/");
  for (const u of [...BAD, "", null, undefined, 42]) assert.equal(httpUrl(u), null, String(u));
});

test("bags, avoids and Discover candidates refuse non-http links; empty stays empty", async () => {
  for (const u of BAD) {
    assert.equal((await call("POST", "/api/inventory", { name: "Linky", url: u })).status, 400, `bag ${u}`);
    assert.equal((await call("POST", "/api/discover/avoids", { name: "Linky", url: u })).status, 400, `avoid ${u}`);
  }
  const ok = await call("POST", "/api/inventory", { name: "Linky", url: "https://roaster.example/beans" });
  assert.equal(ok.body.url, "https://roaster.example/beans");
  assert.equal((await call("POST", "/api/inventory", { name: "Linkless", url: "" })).body.url, null);
});
