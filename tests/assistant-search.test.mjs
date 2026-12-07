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
const reply = {
  answer: "The roaster lists it as a washed Ethiopia.", recipeDraft: null, gearDraft: null, draft: null,
  bagDraft: { name: "Example Lot", roaster: "Example Roasters", origin: "Ethiopia", processMethod: "Washed", roastLevel: "Light", roastDate: null, purchaseDate: null, tastingNotes: ["peach"], amountG: 340, price: 22, url: "https://roaster.example/lot", notes: null },
  sources: [{ title: "Example Lot — Example Roasters", url: "https://roaster.example/lot" }, { title: "Bad link", url: "javascript:alert(1)" }],
};
const provider = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => body += c);
  req.on("end", () => {
    request = JSON.parse(body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "resp_test", object: "response", created_at: 0, model: "test", status: "completed",
      output: [{ type: "message", id: "msg_test", role: "assistant", status: "completed", content: [{ type: "output_text", text: JSON.stringify(reply), annotations: [] }] }] }));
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
  assert.equal(on.body.bagDraft.origin, "Ethiopia");

  reply.bagDraft.url = null;
  assert.equal((await call("POST", "/api/assistant", message)).body.bagDraft.url, "https://roaster.example/lot", "a found coffee keeps the page it came from");
  assert.match(request.input, /set url to the product page/);
  await call("PUT", "/api/settings", { assistantWebSearch: false });
  const off = await call("POST", "/api/assistant", message);
  assert.equal(off.status, 200);
  assert.ok(!request.tools?.length, "no search tool when the setting is off");
  assert.match(request.input, /You cannot look anything up online/);
  assert.deepEqual(off.body.sources, [], "sources are dropped when search didn't run");
});
