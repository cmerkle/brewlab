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
const { imagesInHtml, priceInHtml, shopifyImages, pagePhoto, pagePhotos } = await import("../dist/server/page-photos.js");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const hits = [];
const pages = {
  "/": `<meta property="og:image" content="/img/banner.png">`,
  "/priced": `<meta property="og:image" content="/img/front.png"><meta property="product:price:amount" content="49.90"><meta property="product:price:currency" content="USD">`,
  "/plain": `<meta property="og:image" content="/img/front.png"><meta name="twitter:image" content="/img/front.png">`,
  "/none": `<img src="/img/logo.png"><meta property="og:image" content="/img/logo.png">`,
  "/trap": `<meta property="og:image" content="http://10.0.0.8/router.png"><meta property="og:image" content="file:///etc/passwd"><meta property="og:image" content="/img/fake.png"><meta property="og:image" content="/img/huge.png"><meta property="og:image" content="/img/sneaky.png">`,
};
const shop = http.createServer((req, res) => {
  hits.push(req.url);
  if (req.url === "/products/dropped") return res.writeHead(302, { location: "/" }).end();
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

test("a page that states no picture: microdata, then its gallery's photos of this product, not a related one's", () => {
  const at = "https://shop.example/products/x", all = (html) => imagesInHtml(html, at);
  assert.deepEqual(all('<img itemprop="image" src="/a.jpg"><link rel="image_src" href="/b.jpg">'), ["https://shop.example/a.jpg", "https://shop.example/b.jpg"]);
  const body = `<header><img src="/example-gravity-distributor.jpg"></header><h1>Example Gravity Distributor</h1>
    <img alt="Example Gravity Distributor, side" data-src="/one.jpg" src="data:image/gif;base64,R0"><img src="/s.jpg" srcset="/s.jpg 300w, /l.jpg 1200w" alt="Gravity distributor by Example">
    <img src="/example-calibrated-tamper.jpg" alt="Example Tamper"><img src="/pay.png" alt="Visa">`;
  assert.deepEqual(all(body), ["https://shop.example/one.jpg", "https://shop.example/l.jpg"]);
  assert.deepEqual(all(`<meta property="og:image" content="/main.jpg">${body}`), ["https://shop.example/main.jpg"], "what the page states comes first");
});

test("a page's price only when it states one, with its currency", async () => {
  const ld = (offers) => `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", offers })}</script>`;
  assert.deepEqual(priceInHtml(ld({ price: "49.90", priceCurrency: "USD" })), { amount: 49.9, currency: "USD" });
  assert.deepEqual(priceInHtml(ld([{ price: 49, priceCurrency: "EUR" }, { price: "49.00", priceCurrency: "EUR" }])), { amount: 49, currency: "EUR" });
  assert.deepEqual(priceInHtml(ld({ "@type": "AggregateOffer", offers: [{ priceSpecification: { price: 30, priceCurrency: "CAD" } }] })), { amount: 30, currency: "CAD" });
  assert.equal(priceInHtml(ld([{ price: 49, priceCurrency: "EUR" }, { price: 59, priceCurrency: "EUR" }])), null, "sizes at different prices");
  assert.equal(priceInHtml(ld({ lowPrice: 20, highPrice: 40, priceCurrency: "EUR" })), null, "a range");
  const sum = { "@type": "AggregateOffer", priceCurrency: "EUR", offers: [{ price: 20, priceCurrency: "EUR" }] };
  assert.equal(priceInHtml(ld({ ...sum, lowPrice: 20, highPrice: 40 })), null, "a range that lists one of its offers");
  assert.deepEqual(priceInHtml(ld({ ...sum, lowPrice: 20, highPrice: 20 })), { amount: 20, currency: "EUR" });
  assert.equal(priceInHtml(ld({ price: 49 })), null, "no currency"); assert.equal(priceInHtml("<p>$49</p>"), null);
  const { body } = await find(`${site}/priced`); assert.equal(body.price, 49.9); assert.match(body.notes[0], /^Price found at .*change it if you paid something else/);
  const plain = (await find(`${site}/plain`)).body; assert.equal(plain.price, null); assert.deepEqual(plain.notes, []);
});

test("a dropped product that leads to the shop's front page isn't a photo", async () => {
  assert.match((await find(`${site}/products/dropped`)).body.error, /no page at that link/);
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
