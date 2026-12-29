// Photos in the assistant: the ones a person sends and the ones on their own brews, for every provider, and what a reply may do with them.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-assistant-photos-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-assistant-photos-seed-"));
process.env.DISABLE_CRON = "1";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"), B64 = PNG.toString("base64");
const empty = { answer: "Here you go.", sources: [], brews: [], recipes: [], gear: [], bags: [], waters: [], filters: [], actions: [] };
let reply = empty, lookup = null, refuse = null, seen = [];
/** Speaks each provider's format: one lookup first when `lookup` is set, then the reply. */
const provider = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => body += c);
  req.on("end", () => {
    const json = JSON.parse(body); seen.push(json);
    const send = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (refuse) return send({ error: { message: refuse, type: "invalid_request_error" } }, 400);
    const call = lookup && seen.length === 1 ? lookup : null, text = JSON.stringify(reply);
    if (req.url.includes("/messages")) {
      const content = call ? [{ type: "tool_use", id: "t1", name: call.name, input: call.input }] : [{ type: "text", text }];
      if (!json.stream) return send({ id: "m", type: "message", role: "assistant", model: "m", content, stop_reason: call ? "tool_use" : "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
      res.writeHead(200, { "content-type": "text/event-stream" });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev("message_start", { message: { id: "m", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } });
      ev("content_block_start", { index: 0, content_block: call ? { ...content[0], input: {} } : { type: "text", text: "" } });
      ev("content_block_delta", { index: 0, delta: call ? { type: "input_json_delta", partial_json: JSON.stringify(call.input) } : { type: "text_delta", text } });
      ev("content_block_stop", { index: 0 }); ev("message_delta", { delta: { stop_reason: call ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }); ev("message_stop", {});
      return res.end();
    }
    if (req.url.includes("/responses")) return send({ id: `r${seen.length}`, object: "response", created_at: 0, status: "completed", model: "m", output: call ? [{ type: "function_call", id: "f1", call_id: "c1", name: call.name, arguments: JSON.stringify(call.input), status: "completed" }]
      : [{ type: "message", id: "m1", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }] });
    if (req.url.includes(":generateContent")) return send({ candidates: [{ content: { role: "model", parts: call ? [{ functionCall: { id: "g1", name: call.name, args: call.input } }] : [{ text }] }, finishReason: "STOP" }] });
    return send({ id: "c", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, finish_reason: call ? "tool_calls" : "stop", message: { role: "assistant", content: call ? null : text, ...(call ? { tool_calls: [{ id: "c1", type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }] } : {}) } }] });
  });
});
await new Promise((r) => provider.listen(0, "127.0.0.1", r));
const at = `http://127.0.0.1:${provider.address().port}`;
const use = (p) => Object.assign(process.env, { LLM_PROVIDER: p, LLM_MODEL: "test", LLM_API_KEY: "test-key", LLM_BASE_URL: p === "openai" || p === "openai-compatible" ? `${at}/v1` : at });
use("openai-compatible");
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const db = openDb(path.join(tmp, "db.sqlite"));
const server = await new Promise((r) => { const s = createApp(db).app.listen(0, "127.0.0.1", () => r(s)); });
const base = `http://127.0.0.1:${server.address().port}`;
after(() => { server.close(); provider.close(); });
const client = () => { let cookie = ""; return async (method, p, body) => {
  const form = body instanceof FormData;
  const r = await fetch(base + p, { method, headers: { ...(form ? {} : { "content-type": "application/json" }), "sec-fetch-site": "same-origin", cookie }, ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }) });
  const c = r.headers.get("set-cookie"); if (c) cookie = c.split(";")[0];
  return { status: r.status, body: await r.json().catch(() => null) };
}; };
const me = client();
const PROVIDERS = ["anthropic", "openai", "gemini", "openai-compatible"];
const ask = async (who, messages) => { seen = []; return who("POST", "/api/assistant", { messages }); };
const sent = [{ role: "user", text: "What's this?", photos: [{ id: "p1", data: B64 }] }];
const count = (o) => JSON.stringify(o).split(B64).length - 1;
const upload = async (who) => { const f = new FormData(); f.append("photo", new Blob([PNG], { type: "image/png" }), "cup.png"); return (await who("POST", "/api/brew-photos", f)).body.photo; };
let latte, plain;
before(async () => {
  latte = (await me("POST", "/api/brews", { coffee: "Example Lot", doseG: 18, waterG: 36, drink: "Latte", milkG: 150, method: "espresso", photos: [await upload(me)] })).body;
  plain = (await me("POST", "/api/brews", { coffee: "Example Lot", doseG: 15, waterG: 250, photos: [await upload(me)] })).body;
});

test("every provider gets a sent photo next to the words, numbered", async () => {
  for (const p of PROVIDERS) {
    use(p); reply = empty; lookup = null;
    const r = await ask(me, sent);
    assert.equal(r.status, 200, `${p} ${JSON.stringify(r.body)}`);
    assert.equal(count(seen[0]), 1, p); assert.match(JSON.stringify(seen[0]), /Photo 1, sent by the person/, p);
    assert.match(JSON.stringify(seen[0]), /photosSent/, p);
    // No photo: the request is as it always was.
    await ask(me, [{ role: "user", text: "Hello" }]); assert.equal(count(seen[0]), 0);
  }
});

test("every provider gets brew photos with the lookup that asked for them, and the reply shows which", async () => {
  for (const p of PROVIDERS) {
    use(p); lookup = { name: "view_brew_photos", input: { limit: 1 } };
    const r = await ask(me, [{ role: "user", text: "How's my latte art?" }]);
    assert.equal(r.status, 200, `${p} ${JSON.stringify(r.body)}`);
    assert.equal(count(seen[0]), 0, `${p}: not sent until it's looked up`); assert.equal(count(seen.at(-1)), 1, p);
    assert.deepEqual(r.body.photos, [{ photo: latte.photos[0], brewId: latte.id }], `${p}: the milk drink's, not the filter brew's`);
    assert.deepEqual(r.body.lookups, ["a brew photo"]);
  }
  lookup = { name: "view_brew_photos", input: { brewIds: [plain.id, latte.id] } };
  assert.equal((await ask(me, sent)).body.photos.length, 2, "named brews, whatever the drink");
  lookup = null;
});

test("only the newest six photos are sent on, and bad ones are refused", async () => {
  use("openai-compatible");
  const many = [0, 1, 2].flatMap((n) => [{ role: "user", text: "More", photos: [0, 1, 2].map((k) => ({ id: `m${n}${k}`, data: B64 })) }, { role: "assistant", text: "Ok" }]).slice(0, 5);
  assert.equal((await ask(me, many)).status, 200); assert.equal(count(seen[0]), 6);
  assert.equal((await ask(me, [{ role: "user", text: "x", photos: [{ id: "a", data: Buffer.from("<svg onload=alert(1)>").toString("base64") }] }])).status, 400);
  assert.equal((await ask(me, [{ role: "user", text: "x", photos: Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, data: B64 })) }])).status, 400, "four to a message");
});

test("a sent photo can become an item's photo; a price read from it is kept and says so", async () => {
  const gear = { editId: null, name: "Example Kettle", type: "other", kind: "Kettle", url: null, acquiredDate: null, price: 165, priceCurrency: null, priceSource: "photo", retiredDate: null, brand: "Example", details: null, units: null, burrs: null, variants: null, defaultMethod: null, automatic: null, blade: null, photoNumber: 1, photoPages: [] };
  reply = { ...empty, gear: [gear, { ...gear, photoNumber: 4 }] };
  const [ok, missing] = (await ask(me, sent)).body.gear;
  assert.equal(ok.photoId, "p1"); assert.equal(ok.price, 165); assert.match(ok.warnings.join(" "), /read from your photo/); assert.equal("photoNumber" in ok, false);
  assert.equal(missing.photoId, null); assert.match(missing.warnings.join(" "), /isn't in this conversation/);
  // A pack of filters from the same receipt.
  const papers = { editId: null, libraryId: null, name: "Example Papers", brand: null, material: "paper", color: null, size: null, shape: null, packSize: 100, notes: null, acquiredDate: "2999-01-01", price: 9.5, priceCurrency: null, priceSource: "photo", photoNumber: null, photoPages: [] };
  reply = { ...empty, gear: [gear], filters: [papers] };
  const pack = (await ask(me, sent)).body.filters[0]; assert.equal(pack.price, 9.5); assert.equal(pack.acquiredDate, null); assert.match(pack.warnings.join(" "), /read from your photo.*|valid past day/);
  const none = (await ask(me, [{ role: "user", text: "Add my kettle" }])).body.gear[0];
  assert.equal(none.price, null, "no photo was sent, so the price came from nowhere"); assert.equal(none.photoId, null);
  reply = empty;
});

test("a model that can't look at pictures says so; other refusals stay general", async () => {
  use("openai-compatible");
  refuse = "This model does not support image input"; let r = await ask(me, sent);
  assert.equal(r.status, 502); assert.match(r.body.error, /can't look at photos/);
  r = await ask(me, [{ role: "user", text: "Hello" }]); assert.doesNotMatch(r.body.error, /can't look at photos/, "no photo was sent");
  refuse = "Something else broke"; assert.doesNotMatch((await ask(me, sent)).body.error, /can't look at photos/);
  refuse = null;
});

test("someone else's brew photos are never looked at", async () => {
  assert.equal((await me("POST", "/api/auth/enable", { name: "Admin", username: "admin", password: "adminpassword" })).status, 200);
  await me("POST", "/api/users", { name: "Member", username: "member", password: "memberpassword" });
  const sharing = (await me("GET", "/api/setup")).body.settings.sharing; await me("PUT", "/api/settings", { sharing: { ...sharing, ai: true, insights: true } });
  const member = client(); assert.equal((await member("POST", "/api/auth/login", { username: "member", password: "memberpassword" })).status, 200);
  for (const input of [{ limit: 6 }, { brewIds: [latte.id, plain.id] }]) {
    lookup = { name: "view_brew_photos", input };
    const r = await ask(member, [{ role: "user", text: "How's their latte art?" }]);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.photos, []); assert.equal(seen.reduce((n, x) => n + count(x), 0), 0);
  }
  lookup = null;
});
