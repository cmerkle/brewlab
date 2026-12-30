// The assistant's web search: on with a provider that has one (here an OpenAI Responses stub), off by setting.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-assistant-search-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-assistant-search-seed-"));
process.env.DISABLE_CRON = "1";
let request = null;
/** The pages the stub's web search "returned" (a web_search_call item, as the Responses API sends with include). */
let searched = ["https://roaster.example/lot"];
const reply = {
  answer: "The roaster lists it as a washed Ethiopia.", recipes: [], gear: [], brews: [], waters: [], actions: [],
  bags: [{ editId: null, name: "Example Lot", roaster: "Example Roasters", origin: "Ethiopia", processMethod: "Washed", roastLevel: "Light", roastDate: null, purchaseDate: null, tastingNotes: ["peach"], amountG: 340, price: 22, url: "https://roaster.example/lot", notes: null }],
  sources: [{ title: "Example Lot — Example Roasters", url: "https://roaster.example/lot" }, { title: "Bad link", url: "javascript:alert(1)" }],
};
const provider = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => body += c);
  req.on("end", () => {
    request = JSON.parse(body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "resp_test", object: "response", created_at: 0, model: "test", status: "completed",
      output: [...(request.tools?.some((t) => t.type === "web_search") && searched.length ? [{ type: "web_search_call", id: "ws_test", status: "completed", action: { type: "search", query: "Example Lot", sources: searched.map((url) => ({ type: "url", url })) } }] : []),
        { type: "message", id: "msg_test", role: "assistant", status: "completed", content: [{ type: "output_text", text: JSON.stringify(reply), annotations: [] }] }] }));
  });
});
await new Promise((r) => provider.listen(0, "127.0.0.1", r));
Object.assign(process.env, { LLM_PROVIDER: "openai", LLM_MODEL: "test", LLM_API_KEY: "test-key", LLM_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1` });
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { app } = createApp(openDb(path.join(tmp, "db.sqlite")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
after(() => { server.close(); provider.close(); });
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json() }; };
const message = { messages: [{ role: "user", text: "Look up Example Lot from Example Roasters and add it" }] };

test("assistant searches the web when the provider can and the setting allows", async () => {
  const on = await call("POST", "/api/assistant", message);
  assert.equal(on.status, 200);
  assert.ok(request.tools?.some((t) => t.type === "web_search"), "the provider's web search tool is offered");
  assert.match(request.input, /You can search the web/);
  assert.deepEqual(on.body.sources, [{ title: "Example Lot — Example Roasters", url: "https://roaster.example/lot" }], "only http(s) sources are returned");
  assert.equal(on.body.bags[0].origin, "Ethiopia");

  reply.bags[0].url = null;
  assert.equal((await call("POST", "/api/assistant", message)).body.bags[0].url, "https://roaster.example/lot", "a found coffee keeps the page it came from");
  assert.match(request.input, /set url to the product page/);
  assert.deepEqual(request.include, ["web_search_call.action.sources"], "the search's own results are asked for");

  // A source the search never returned (written from memory) isn't a citation, and with no source a new bag gets no page —
  // even when the search found another page on the same site.
  searched = ["https://roaster.example/other-lot", "https://other.example/page"];
  const unfound = (await call("POST", "/api/assistant", message)).body;
  assert.deepEqual(unfound.sources, [], "sources must come from the search's results");
  assert.equal(unfound.bags[0].url, null);
  searched = ["https://roaster.example/lot"];

  // The bag's own link: a page the search returned is kept; one from the model's memory is dropped with a note,
  // unless the person wrote it in the conversation.
  reply.bags[0].url = "https://roaster.example/remembered";
  const remembered = (await call("POST", "/api/assistant", message)).body;
  assert.equal(remembered.bags[0].url, "https://roaster.example/lot", "a link the search never returned isn't kept (the one page used is)");
  assert.match(remembered.bags[0].warnings.join(" "), /wasn't a page the search found/);
  const typed = (await call("POST", "/api/assistant", { ...message, messages: [{ role: "user", text: "Add the coffee at https://roaster.example/remembered please" }] })).body;
  assert.equal(typed.bags[0].url, "https://roaster.example/remembered", "a link the person wrote is kept");
  // A later turn (no search) keeps the link an earlier reply's draft carried.
  searched = [];
  const later = (await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Look up Example Lot" },
    { role: "assistant", text: `Found it.\nDrafts for context: ${JSON.stringify({ bags: [{ name: "Example Lot", url: "https://roaster.example/remembered" }] })}` },
    { role: "user", text: "Make the price $20" }] })).body;
  assert.equal(later.bags[0].url, "https://roaster.example/remembered", "a link from an earlier checked draft is kept");
  const said = (await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Find it" }, { role: "assistant", text: "See https://roaster.example/remembered" }, { role: "user", text: "Add it" }] })).body;
  assert.equal(said.bags[0].url, null, "a link only in the model's own answer text isn't");
  searched = ["https://roaster.example/lot"];
  reply.bags[0].url = null;

  // Two new bags and one page: which bag the page is for isn't known, so neither gets it.
  reply.bags.push({ ...reply.bags[0], name: "Second Lot", url: null });
  const two = (await call("POST", "/api/assistant", message)).body;
  assert.deepEqual(two.bags.map((b) => b.url), [null, null], "a page isn't given to a bag it may not be for");
  reply.bags.pop();
  await call("PUT", "/api/settings", { assistantWebSearch: false });
  const off = await call("POST", "/api/assistant", message);
  assert.equal(off.status, 200);
  assert.ok(!request.tools?.some((t) => t.type === "web_search"), "no search tool when the setting is off");
  assert.match(request.input, /You cannot look anything up online/);
  assert.deepEqual(off.body.sources, [], "sources are dropped when search didn't run");
});

test("looked-up gear prices keep only with a page the search found, and say they aren't what was paid", async () => {
  await call("PUT", "/api/settings", { assistantWebSearch: true });
  const kettle = (await call("POST", "/api/gear", { type: "other", name: "Example Kettle", kind: "Kettle" })).body, scale = (await call("POST", "/api/gear", { type: "other", name: "Example Scale", kind: "Scale" })).body;
  const was = { bags: reply.bags, gear: reply.gear, sources: reply.sources };
  const draft = (o) => ({ editId: null, name: null, type: null, brand: null, details: null, units: null, burrs: null, defaultMethod: null, ...o });
  searched = ["https://shop.example/kettle"];
  Object.assign(reply, { bags: [], sources: [{ title: "Kettle", url: "https://shop.example/kettle" }], gear: [draft({ editId: kettle.id, price: 165, priceCurrency: "USD", priceSource: "https://shop.example/kettle" }),
    draft({ editId: scale.id, price: 80, priceCurrency: "USD", priceSource: "https://shop.example/remembered" }), draft({ name: "Example Tamper", type: "other", kind: "Tamper", price: 40 }),
    draft({ name: "Example Grinder Brush", type: "other", kind: "Brush", price: 12 })] });
  const { gear } = (await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Look up prices for all my gear, and add my tamper: I paid $40.00" }] })).body;
  assert.match(request.input, /search for each piece/);
  assert.equal(gear[0].price, 165);
  assert.match(gear[0].warnings.join(" "), /Price found at shop\.example: change it if you paid something else/);
  assert.equal(gear[1].price, null);
  assert.match(gear[1].warnings.join(" "), /wasn't from a page the search found/);
  assert.deepEqual([gear[2].price, gear[2].kind, gear[2].warnings], [40, "Tamper", []], "a price the person stated needs no page");
  assert.equal(gear[3].price, null, "a price from nowhere isn't kept");
  assert.match(gear[3].warnings.join(" "), /didn't come from you or a page/);
  Object.assign(reply, was);
});

test("a draft's photo page is kept only when it's a page the search found, the person gave, or the item's own link", async () => {
  const kept = reply.bags;
  searched = ["https://roaster.example/lot"];
  const own = (await call("POST", "/api/gear", { name: "Example Kettle", type: "other", url: "https://maker.example/kettle" })).body;
  reply.bags = [{ ...kept[0], photoPages: ["https://roaster.example/lot"] }];
  const g = (editId, ...photoPages) => ({ editId, name: null, type: null, kind: null, url: null, acquiredDate: null, price: null, priceSource: null, retiredDate: null, brand: null, details: null, units: null, burrs: null, variants: null, defaultMethod: null, automatic: null, blade: null, photoPages });
  reply.gear = [g(own.id, "https://maker.example/kettle", "https://maker.example/kettle?other", "https://roaster.example/lot", "https://elsewhere.example/x"), g(own.id, "https://elsewhere.example/made-up")];
  try {
    const r = await call("POST", "/api/assistant", message);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.bags[0].photoPages, ["https://roaster.example/lot"]);
    assert.deepEqual(r.body.gear[0].photoPages, ["https://maker.example/kettle", "https://roaster.example/lot"], "the item's own link and a page found, one per site");
    assert.deepEqual(r.body.gear[1].photoPages, [], "a page from nowhere");
    assert.match(r.body.gear[1].warnings.join(" "), /page for its photo/);
  } finally { reply.bags = kept; reply.gear = []; await call("DELETE", `/api/gear/${own.id}`); }
});

const newGear = (o) => ({ editId: null, name: "Example Gravity Distributor 53.3 mm", type: "other", kind: "Distributor", url: null, acquiredDate: null, price: null, priceCurrency: null, priceSource: null, retiredDate: null, brand: "Example", details: null, units: null, burrs: null, variants: null, defaultMethod: null, automatic: null, blade: null, photoPages: [], ...o });
test("a new item gets every page the search found for it, and a link among them", async () => {
  const was = { bags: reply.bags, gear: reply.gear };
  searched = ["https://www.maker.example/collections/tools/products/gravity-distributor-53-3mm?variant=12&utm_source=openai", "https://shop.example/gravity-distributor", "https://shop.example/another-gravity-distributor", "https://blog.example/blog/best-gravity-distributor", "https://other.example/products/tamper"];
  try {
    Object.assign(reply, { bags: [], gear: [newGear({ url: "https://made-up.example/x", photoPages: ["https://maker.example/products/gravity-distributor-53-3mm"], price: 45, priceCurrency: "USD", priceSource: "https://maker.example/products/gravity-distributor-53-3mm?variant=99" })] });
    const [g] = (await call("POST", "/api/assistant", { messages: [{ role: "user", text: "Add my distributor" }] })).body.gear;
    assert.deepEqual(g.photoPages, ["https://maker.example/products/gravity-distributor-53-3mm", "https://shop.example/gravity-distributor"], "the same product under another link counts; a blog, another product and a second page of one shop don't");
    assert.equal(g.price, 45); assert.equal(g.url, "https://maker.example/products/gravity-distributor-53-3mm?variant=99", "its link is the page its price came from");
    assert.doesNotMatch(g.warnings.join(" "), /link wasn't/);
    assert.match(request.input, /complete draft without being asked/);
  } finally { Object.assign(reply, was); }
});

test("one item can be searched for by itself: other shops, and a price only from a page found", async () => {
  const was = { bags: reply.bags, gear: reply.gear }, find = (o) => call("POST", "/api/assistant/product", { kind: "gear", name: "Example Kettle", brand: "Example", tried: ["maker.example"], ...o });
  searched = ["https://maker.example/kettle", "https://shop.example/products/kettle"];
  try {
    Object.assign(reply, { bags: [], gear: [newGear({ name: "Example Kettle", photoPages: ["https://maker.example/kettle", "https://made-up.example/kettle"], price: 80, priceCurrency: "USD", priceSource: "https://shop.example/products/kettle" })] });
    let r = await find(); assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.pages, ["https://shop.example/products/kettle"], "not a shop already tried, nor a page from memory");
    assert.equal(r.body.price, 80); assert.match(r.body.notes.join(" "), /Price found at shop\.example/);
    assert.match(request.input, /didn't work: \["maker\.example"\]/); assert.ok(!request.input.includes("snapshot"), "nothing about the household goes along");
    reply.gear[0].priceSource = "https://made-up.example/kettle"; r = await find(); assert.equal(r.body.price, null); assert.deepEqual(r.body.notes, []);
    reply.gear[0].priceSource = "https://shop.example/products/kettle"; assert.equal((await find({ kind: "bags" })).body.price, null, "a coffee's price goes by its bag size");
    assert.equal((await find({ name: "" })).status, 400);
    await call("PUT", "/api/settings", { assistantWebSearch: false }); assert.equal((await find()).status, 403);
  } finally { Object.assign(reply, was); await call("PUT", "/api/settings", { assistantWebSearch: true }); }
});
