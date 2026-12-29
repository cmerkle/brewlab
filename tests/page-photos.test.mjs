// "Get photo from link" and the assistant's photo suggestions: pictures from a product page, through the private-address guard.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-page-photos-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-page-photos-seed-"));
process.env.DISABLE_CRON = "1";
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { imagesInHtml, shopifyImages, pagePhoto, pagePhotos } = await import("../dist/server/page-photos.js");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const hits = [];
const pages = {
  "/plain": `<meta property="og:image" content="/img/front.png"><meta name="twitter:image" content="/img/front.png">`,
  "/none": `<img src="/img/logo.png"><meta property="og:image" content="/img/logo.png">`,
  "/trap": `<meta property="og:image" content="http://10.0.0.8/router.png"><meta property="og:image" content="file:///etc/passwd"><meta property="og:image" content="/img/fake.png"><meta property="og:image" content="/img/huge.png"><meta property="og:image" content="/img/sneaky.png">`,
};
const shop = http.createServer((req, res) => {
  hits.push(req.url);
  if (req.url === "/moved") return res.writeHead(302, { location: "/plain" }).end();
  if (req.url === "/inside") return res.writeHead(302, { location: "http://10.0.0.8/" }).end();
  if (req.url === "/blocked") return res.writeHead(429).end();
  if (req.url === "/refused") return res.writeHead(403).end();
  if (req.url === "/img/sneaky.png") return res.writeHead(302, { location: "http://10.0.0.8/x.png" }).end();
  if (req.url === "/img/fake.png") return res.writeHead(200, { "content-type": "image/png" }).end("<script>alert(1)</script>");
  if (req.url === "/img/huge.png") return res.writeHead(200, { "content-type": "image/png" }).end(Buffer.concat([PNG, Buffer.alloc(12_500_000)]));
  if (req.url === "/img/direct.png") return res.writeHead(200, { "content-type": "image/png" }).end(PNG);
  if (req.url.startsWith("/img/")) return res.writeHead(200, { "content-type": "application/octet-stream" }).end(PNG);
  if (pages[req.url]) return res.writeHead(200, { "content-type": "text/html" }).end(pages[req.url]);
  res.writeHead(404).end();
});
let base, site, server;
before(async () => {
  await new Promise((r) => shop.listen(0, "127.0.0.1", r));
  site = `http://127.0.0.1:${shop.address().port}`;
  process.env.IMPORT_ALLOW_HOSTS = "127.0.0.1";
  server = await new Promise((r) => { const s = createApp(openDb(path.join(tmp, "db.sqlite"))).app.listen(0, "127.0.0.1", () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); shop.close(); });
const find = async (url) => { const r = await fetch(`${base}/api/import/page-photos`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) }); return { status: r.status, body: await r.json() }; };

test("a page's own product pictures, best first, each once and without logos", () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"Organization","image":"/team.jpg"},{"@type":"Product","image":[{"@type":"ImageObject","url":"/a.jpg"},"/b.jpg"]}]}</script>
    <script type="application/ld+json">{broken</script><meta property="og:image" content="https://shop.example/a.jpg?v=2"><meta property="og:image" content="/assets/logo.png"><meta property="og:image" content="javascript:alert(1)">`;
  assert.deepEqual(imagesInHtml(html, "https://shop.example/products/kettle"), ["https://shop.example/a.jpg", "https://shop.example/b.jpg"]);
  assert.deepEqual(shopifyImages({ featured_image: "//cdn.shopify.com/s/k_800x.jpg?v=1", images: ["//cdn.shopify.com/s/k.jpg?v=1", { src: "//cdn.shopify.com/s/k2.jpg" }] }, "https://shop.example/products/k"),
    ["https://cdn.shopify.com/s/k_800x.jpg?v=1&width=1200", "https://cdn.shopify.com/s/k2.jpg?width=1200"]);
  assert.deepEqual(shopifyImages(null, "https://shop.example"), []);
});

test("finds the picture, follows a redirect, and serves it by token only to the person who asked", async () => {
  for (const p of ["/plain", "/moved", "/img/direct.png"]) assert.equal((await find(site + p)).status, 200, p);
  const { body } = await find(`${site}/plain`);
  assert.equal(body.photos.length, 1);
  assert.ok(!JSON.stringify(body).includes("/img/"), "the browser never gets the shop's address for it");
  const got = await fetch(`${base}/api/import/page-photos/${body.photos[0]}`);
  assert.equal(got.status, 200); assert.equal(got.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), PNG);
  const mine = await pagePhotos(`${site}/plain`, 1);
  assert.equal(await pagePhoto(mine.photos[0], 2), null, "someone else's token");
  assert.equal((await fetch(`${base}/api/import/page-photos/made-up`)).status, 404);
});

test("a page read a moment ago isn't asked for again", async () => {
  await find(`${site}/plain`); const n = hits.length;
  await find(`${site}/plain`); assert.equal(hits.length, n);
});

test("private addresses, other schemes, fakes and oversized files are refused", async () => {
  const trap = await find(`${site}/trap`);
  assert.equal(trap.status, 200);
  assert.equal(trap.body.photos.length, 4, "file: isn't offered");
  for (const t of trap.body.photos) assert.equal((await fetch(`${base}/api/import/page-photos/${t}`)).status, 404);
  for (const url of ["http://10.0.0.8/", "http://[::1]/", `${site}/inside`]) { const r = await find(url); assert.equal(r.status, 422, url); assert.match(r.body.error, /private|Couldn't open/); }
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "kettle", "https://me:secret@shop.example/"]) assert.match((await find(url)).body.error, /web link/, url);
});

test("says why when there's nothing", async () => {
  assert.match((await find(`${site}/none`)).body.error, /No product photo/);
  assert.match((await find(`${site}/blocked`)).body.error, /limiting requests/);
  assert.equal((await find(`${site}/blocked`)).body.busy, true);
  const refused = (await find(`${site}/refused`)).body; assert.match(refused.error, /blocks automatic requests/); assert.equal(refused.busy, false);
  assert.match((await find(`${site}/gone`)).body.error, /no page at that link/);
  assert.equal((await find("")).status, 400);
});
