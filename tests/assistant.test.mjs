import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-assistant-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-assistant-seed-"));
process.env.DISABLE_CRON = "1";
let prompt = "", reply = { answer: "I can help.", sources: [], draft: null, recipeDraft: null, gearDraft: null, bagDraft: null };
/** The reply as the model sends it: lists of drafts (these tests write one of each kind, new). */
/** Every note in a reply: the reply's own and each draft's. */
const notes = (b) => [...(b.warnings ?? []), ...["brews", "recipes", "gear", "bags", "waters"].flatMap((k) => (b[k] ?? []).flatMap((d) => d.warnings ?? []))].join(" ");
const shape = (r) => ({ answer: r.answer, sources: r.sources, actions: r.actions ?? [], waters: [], ...Object.fromEntries([["brews", r.draft], ["recipes", r.recipeDraft], ["gear", r.gearDraft], ["bags", r.bagDraft]].map(([k, d]) => [k, d ? [{ editId: null, ...(k === "recipes" ? { coffee: null } : {}), ...d }] : []])) });
const provider = http.createServer((req, res) => { let body = ""; req.on("data", (chunk) => body += chunk); req.on("end", () => { prompt = JSON.parse(body).messages[0].content; res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "test", object: "chat.completion", created: 0, model: "test", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(shape(reply)) } }] })); }); });
await new Promise((r) => provider.listen(0, "127.0.0.1", r));
Object.assign(process.env, { LLM_PROVIDER: "openai-compatible", LLM_MODEL: "test", LLM_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1` });
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { blocked } = await import("../dist/server/demo.js");
const db = openDb(path.join(tmp, "db.sqlite"));
const { app } = createApp(db);
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { ToolRunner } = await import("../dist/server/llm.js");
const { getSettings } = await import("../dist/server/settings.js");
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
after(() => { server.close(); provider.close(); });
const base = `http://127.0.0.1:${server.address().port}`;
function client() { let cookie = ""; return async (method, path, body) => { const r = await fetch(base + path, { method, headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", cookie }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); const set = r.headers.get("set-cookie"); if (set) cookie = set.split(";")[0]; return { status: r.status, body: await r.json() }; }; }
const admin = client(), member = client();
const message = { messages: [{ role: "user", text: "How was my coffee?" }] };
test("assistant respects household visibility and only proposes reviewed drafts", async () => {
  assert.equal(blocked("POST", "/api/assistant"), true);
  assert.equal((await admin("POST", "/api/auth/enable", { name: "Admin", username: "admin", password: "adminpassword" })).status, 200);
  assert.equal((await admin("POST", "/api/users", { name: "Member", username: "member", password: "memberpassword" })).status, 200);
  assert.equal((await member("POST", "/api/auth/login", { username: "member", password: "memberpassword" })).status, 200);
  const sharing = (await admin("GET", "/api/setup")).body.settings.sharing;
  await admin("PUT", "/api/settings", { sharing: { ...sharing, ai: true, stash: false, gear: false } });
  const hidden = (await admin("POST", "/api/inventory", { name: "Private bag" })).body;
  const own = (await member("POST", "/api/inventory", { name: "Visible bag" })).body;
  const grinder = (await member("POST", "/api/gear", { name: "Member grinder", type: "grinder", units: "clicks", burrs: null, defaultMethod: null })).body;
  const before = (await member("GET", "/api/brews")).body.length;
  await member("POST", "/api/inventory", { name: "Finished bag", openedDate: "2020-01-01", finishedDate: "2020-02-01" });
  await member("POST", "/api/assistant", message);
  // Lookups run as the person asking: someone else's unshared bag can't be searched or opened.
  const memberId = (await member("GET", "/api/auth/me")).body.user.id;
  const lookup = new ToolRunner(assistantContext(db, memberId, getSettings(db, memberId)).tools);
  const found = lookup.run("search_bags", { status: "all", limit: 50 });
  assert.match(found, /Visible bag/); assert.match(found, /Finished bag/); assert.doesNotMatch(found, /Private bag/);
  assert.match(lookup.run("get_bag", { id: hidden.id }), /No bag with that id/);
  assert.doesNotMatch(lookup.run("search_brews", {}) + lookup.run("discover", {}), /Private bag/);
  assert.match(prompt, /Visible bag/); assert.doesNotMatch(prompt, /Finished bag/, "finished bags are a lookup away, not in the prompt");
  assert.match(prompt, /"finishedBags":1/, "the snapshot says how many there are");
  assert.equal((await member("POST", "/api/assistant", message)).status, 200);
  assert.match(prompt, /Visible bag/); assert.doesNotMatch(prompt, /Private bag/);
  assert.match(prompt, /elapsed start time in seconds for every step/);
  assert.match(prompt, /transcribing an existing recipe whose timing is unknown/);
  assert.match(prompt, /You cannot look anything up online/, "openai-compatible has no web search");
  assert.match(prompt, /fill every field you can/); assert.match(prompt, /You can look at photos/); assert.match(prompt, /Never give a score or rating/);
  assert.match(prompt, /plain text/); assert.match(prompt, /temperatures in Celsius/); assert.match(prompt, /Today is \d{4}-\d{2}-\d{2}/);
  await member("PUT", "/api/settings", { tempUnit: "F" });
  await member("POST", "/api/recipes", { name: "Member recipe", doseG: 15, waterG: 250, steps: [] });
  await member("POST", "/api/assistant", message);
  assert.match(prompt, /temperatures in Fahrenheit/, "answers follow the person's units"); assert.match(prompt, /Member recipe/, "visible recipes are included");
  await member("PUT", "/api/settings", { tempUnit: "C" });
  assert.equal((await member("GET", "/api/brews")).body.length, before);
  reply = { answer: "Review this brew.", sources: [], recipeDraft: null, gearDraft: null, bagDraft: null, draft: { coffee: "Visible bag", inventoryId: own.id, recipeId: null, brewedOn: null, brewerId: null, grinderId: grinder.id, doseG: 18, waterG: 300, tempC: 94, grindSetting: 40, rating: 4, tasteTags: ["sweet"], processTags: [], notes: null, totalTimeSec: null } };
  const draft = await member("POST", "/api/assistant", message);
  assert.equal(draft.status, 200); assert.equal(draft.body.brews[0].inventoryId, own.id);
  assert.equal((await member("GET", "/api/brews")).body.length, before, "a draft never saves itself");
  reply.draft.inventoryId = hidden.id;
  let cleared = await member("POST", "/api/assistant", message);
  assert.equal(cleared.status, 200, "a hidden bag id doesn't fail the answer");
  assert.equal(cleared.body.brews[0].inventoryId, null, "hidden bag ids are cleared");
  assert.match(notes(cleared.body), /isn't in your Stash/);
  reply.draft.inventoryId = own.id; reply.draft.brewedOn = "2999-01-01"; reply.draft.recipeId = 999999;
  cleared = await member("POST", "/api/assistant", message);
  assert.equal(cleared.body.brews[0].brewedOn, null, "a future brew date is dropped");
  assert.equal(cleared.body.brews[0].recipeId, null, "an unknown recipe id is dropped");
  reply.draft.brewedOn = "2020-02-30"; reply.draft.recipeId = null;
  assert.equal((await member("POST", "/api/assistant", message)).body.brews[0].brewedOn, null, "a day that doesn't exist is dropped");
  reply.draft.brewedOn = "2020-02-03";
  assert.equal((await member("POST", "/api/assistant", message)).body.brews[0].brewedOn, "2020-02-03", "a past brew date is kept");
  reply = { answer: "Review your recipe.", sources: [], draft: null, gearDraft: null, bagDraft: null, recipeDraft: { name: "Test recipe", brewerId: null, grinderId: grinder.id, inventoryId: hidden.id, method: "pourover", roastLevel: "Light", doseG: 18, waterG: 300, tempC: 94, grindSetting: 40, notes: null, steps: [] } };
  cleared = await member("POST", "/api/assistant", message);
  assert.equal(cleared.body.recipes[0].inventoryId, null, "recipe drafts cannot reference hidden bags");
  reply.recipeDraft.inventoryId = own.id;
  assert.equal((await member("POST", "/api/assistant", message)).status, 200);
  // A grind outside the dial, or for a method the grinder can't do, is left for the person to fill in.
  const ranged = (await member("POST", "/api/gear", { name: "Ranged grinder", type: "grinder", units: "clicks", grindRanges: { min: 0, max: 30, methods: { pourover: { low: 10, high: 20 } }, unsupported: ["espresso"] } })).body;
  reply.recipeDraft = { ...reply.recipeDraft, grinderId: ranged.id, grindSetting: 45 };
  cleared = await member("POST", "/api/assistant", message);
  assert.equal(cleared.body.recipes[0].grindSetting, null); assert.match(notes(cleared.body), /outside Ranged grinder's dial/);
  reply.recipeDraft = { ...reply.recipeDraft, method: "espresso", grindSetting: 5 };
  cleared = await member("POST", "/api/assistant", message);
  assert.equal(cleared.body.recipes[0].grindSetting, null); assert.match(notes(cleared.body), /can't grind/);
  // For coffee bought ground: no grinder or setting. Naming a grinder for such a recipe makes it whole beans again.
  const kept = reply.recipeDraft;
  reply.recipeDraft = { ...kept, method: "pourover", preGround: true, grindSize: "medium" };
  const forGround = (await member("POST", "/api/assistant", message)).body.recipes[0];
  assert.deepEqual([forGround.preGround, forGround.grindSize, forGround.grinderId, forGround.grindSetting], [true, "medium", null, null]);
  const groundRecipe = (await member("POST", "/api/recipes", { name: "Ground cone", method: "pourover", doseG: 18, waterG: 300, steps: [], preGround: true, grindSize: "fine" })).body;
  const none = { ...kept, editId: groundRecipe.id, inventoryId: null, method: null, grinderId: null, grindSetting: null };
  reply.recipeDraft = { ...none, grindSize: "coarse" };
  assert.equal((await member("POST", "/api/assistant", message)).body.recipes[0].grindSize, "coarse", "its size alone can change");
  reply.recipeDraft = { ...none, grinderId: ranged.id, grindSetting: 15 };
  const whole = (await member("POST", "/api/assistant", message)).body.recipes[0];
  assert.deepEqual([whole.preGround, whole.grinderId, whole.grindSetting], [false, ranged.id, 15]);
  reply.recipeDraft = kept;
  reply.recipeDraft = { ...reply.recipeDraft, method: "pourover", grindSetting: 15 };
  assert.equal((await member("POST", "/api/assistant", message)).body.recipes[0].grindSetting, 15, "a grind inside the method's range is kept");
  reply = { answer: "Review the gear.", sources: [], draft: null, recipeDraft: null, bagDraft: null, gearDraft: { name: "Test mill", type: "grinder", brand: null, details: null, units: "clicks", burrs: null, defaultMethod: null } };
  const gearBefore = (await member("GET", "/api/gear")).body.length;
  assert.equal((await member("POST", "/api/assistant", message)).body.gear[0].name, "Test mill");
  assert.equal((await member("GET", "/api/gear")).body.length, gearBefore, "gear drafts never save themselves");
  reply = { answer: "Review the coffee.", sources: [], draft: null, recipeDraft: null, gearDraft: null, bagDraft: { name: "Test coffee", roaster: null, origin: null, processMethod: "Natural, then EA Decaf", roastLevel: null, roastDate: null, purchaseDate: null, tastingNotes: [], amountG: null, price: null, url: null, notes: null } };
  const bagsBefore = (await member("GET", "/api/inventory")).body.length;
  const bagDraft = (await member("POST", "/api/assistant", message)).body.bags[0];
  assert.deepEqual([bagDraft.name, bagDraft.processMethod, bagDraft.decaffeination], ["Test coffee", "Natural", "ea"]);
  assert.equal((await member("GET", "/api/inventory")).body.length, bagsBefore, "coffee drafts never save themselves");
  reply.bagDraft = { ...reply.bagDraft, roastDate: "2999-01-01", purchaseDate: "2020-05-06" };
  const dated = await member("POST", "/api/assistant", message);
  assert.equal(dated.body.bags[0].roastDate, null, "a future roast date is dropped"); assert.equal(dated.body.bags[0].purchaseDate, "2020-05-06");
  assert.match(notes(dated.body), /roast date/);
  assert.match(prompt, /roast levels Ultra light, Light, Medium-light/, "Brewlab's own coffee words are offered"); assert.match(prompt, /A brewer draft needs defaultMethod/);
  reply.bagDraft = { ...reply.bagDraft, roastDate: null, purchaseDate: null };
  reply.gearDraft = { name: "Test mill", type: "grinder", brand: null, details: null, units: "clicks", burrs: null, defaultMethod: null };
  const both = (await member("POST", "/api/assistant", message)).body;
  assert.equal(both.bags.length + both.gear.length, 2, "several drafts can come in one reply");
  // Gear stays what it is: an edit that would turn a grinder into a brewer keeps its other changes only.
  const mill = (await member("POST", "/api/gear", { name: "Type mill", type: "grinder", units: "clicks" })).body;
  reply.bagDraft = null;
  const blankGear = { editId: mill.id, name: null, type: "brewer", brand: "Example", details: null, units: null, burrs: null, defaultMethod: null };
  reply.gearDraft = blankGear;
  const typed = (await member("POST", "/api/assistant", message)).body;
  assert.deepEqual([typed.gear.length, typed.gear[0].type, typed.gear[0].brand], [1, null, "Example"]); assert.match(notes(typed), /stays a grinder/);
  reply.gearDraft = { ...blankGear, brand: null };
  assert.equal((await member("POST", "/api/assistant", message)).body.gear.length, 0, "nothing else to change: no draft");
  assert.equal((await member("PUT", `/api/gear/${mill.id}`, { name: "Type mill", type: "brewer" })).status, 400);
  assert.equal((await member("GET", "/api/gear")).body.find((g) => g.id === mill.id).type, "grinder");
  // Someone else's shared recipe can be read but not changed: an edit draft for it is left out.
  const theirs = (await admin("POST", "/api/recipes", { name: "Admin shared recipe", doseG: 15, waterG: 250, steps: [] })).body;
  assert.equal((await admin("PATCH", `/api/recipes/${theirs.id}/shared`, { shared: true })).status, 200);
  reply = { answer: "Changed.", sources: [], draft: null, gearDraft: null, bagDraft: null, recipeDraft: { editId: theirs.id, name: null, brewerId: null, grinderId: null, inventoryId: null, method: null, roastLevel: null, doseG: 16, waterG: null, tempC: null, grindSetting: null, notes: null, steps: [] } };
  const refused = (await member("POST", "/api/assistant", message)).body;
  assert.equal(refused.recipes.length, 0); assert.match(notes(refused), /Admin shared recipe is someone else's recipe/, "it's visible but not theirs");
  assert.equal((await admin("GET", "/api/recipes")).body.find((x) => x.id === theirs.id).doseG, 15, "nothing changed");
  await member("PUT", "/api/settings", { assistantEnabled: false });
  assert.equal((await member("POST", "/api/assistant", message)).status, 403, "the per-user switch also blocks the endpoint");
  await member("PUT", "/api/settings", { assistantEnabled: true });
  assert.equal((await member("POST", "/api/assistant", { messages: [{ role: "assistant", text: "Hi" }] })).status, 400);
  await admin("PUT", "/api/settings", { sharing: { ...sharing, ai: false, stash: false, gear: false } });
  assert.equal((await member("POST", "/api/assistant", message)).status, 503, "members cannot use an unshared household provider");
});

test("assistant: Fellow Aiden profiles on recipe drafts (only for an Aiden, only within its limits)", async () => {
  const msg = { messages: [{ role: "user", text: "Make me an Aiden recipe" }] };
  const recipeKeys = { editId: null, brewerId: null, grinderId: null, inventoryId: null, method: null, roastLevel: null, doseG: null, waterG: null, tempC: null, grindSetting: null, notes: null, steps: [] };
  const profile = { title: "Café Ñandú – batch", ratio: 16, bloomEnabled: true, bloomRatio: 2, bloomDuration: 45, bloomTemperature: 94,
    ssPulsesEnabled: true, ssPulsesNumber: 3, ssPulsesInterval: 30, ssPulseTemperatures: [94],
    batchPulsesEnabled: true, batchPulsesNumber: 2, batchPulsesInterval: 40, batchPulseTemperatures: [93, 92] };
  // Without an Aiden the prompt says to leave it out.
  reply = { answer: "Hi.", sources: [], draft: null, gearDraft: null, bagDraft: null, recipeDraft: null };
  await admin("POST", "/api/assistant", msg);
  assert.match(prompt, /Leave aidenProfile null/);
  const aiden = (await admin("POST", "/api/gear/from-catalog", { catalogId: "fellow-aiden" })).body;
  const v60 = (await admin("POST", "/api/gear", { name: "Plain dripper", type: "brewer", defaultMethod: "pourover" })).body;
  await admin("POST", "/api/assistant", msg);
  assert.match(prompt, /takesAidenProfiles/); assert.match(prompt, /ratio 1:14–20 in steps of 0\.5/); assert.match(prompt, /You cannot send it/);
  assert.match(prompt, /"takesAidenProfiles":true/, "the snapshot marks the Aiden");

  // Kept, tidied: the title made acceptable, the single-serve temperatures fitted to its 3 pulses.
  reply.recipeDraft = { ...recipeKeys, name: "Aiden test", brewerId: aiden.id, method: "batch", doseG: 20, waterG: 320, tempC: 94, aidenProfile: profile };
  let r = (await admin("POST", "/api/assistant", msg)).body;
  const kept = r.recipes[0].aidenProfile;
  assert.equal(kept.title, "Cafe Nandu - batch"); assert.deepEqual(kept.ssPulseTemperatures, [94, 94, 94]); assert.deepEqual(kept.batchPulseTemperatures, [93, 92]);
  assert.equal(kept.profileType, 0);

  // Outside the limits: left out with the reason; the recipe draft stays.
  reply.recipeDraft = { ...reply.recipeDraft, aidenProfile: { ...profile, ratio: 25 } };
  r = (await admin("POST", "/api/assistant", msg)).body;
  assert.equal(r.recipes[0].aidenProfile, null); assert.match(notes(r), /Aiden settings were left out: Ratio must be 1:14/);
  // On another brewer: left out.
  reply.recipeDraft = { ...reply.recipeDraft, brewerId: v60.id, method: "pourover", aidenProfile: profile };
  r = (await admin("POST", "/api/assistant", msg)).body;
  assert.equal(r.recipes[0].aidenProfile, null); assert.match(notes(r), /only go with a recipe for a Fellow Aiden/);

  // Gear drafts say whether a brewer brews by itself (null when it isn't said).
  reply.recipeDraft = null;
  reply.gearDraft = { name: "Office drip", type: "brewer", brand: null, details: null, units: null, burrs: null, defaultMethod: "batch", automatic: true };
  assert.equal((await admin("POST", "/api/assistant", msg)).body.gear[0].automatic, true);
  delete reply.gearDraft.automatic;
  assert.equal((await admin("POST", "/api/assistant", msg)).body.gear[0].automatic, null);
  reply.gearDraft = null;

  // A profile for an existing recipe on the Aiden (editId only): kept; get_recipe shows the current profile without device ids.
  const recipe = (await admin("POST", "/api/recipes", { name: "Aiden existing", brewerId: aiden.id, method: "batch", doseG: 20, waterG: 320, tempC: 94, steps: [] })).body;
  reply.recipeDraft = { ...recipeKeys, editId: recipe.id, name: null, aidenProfile: profile };
  r = (await admin("POST", "/api/assistant", msg)).body;
  assert.equal(r.recipes[0].aidenProfile.title, "Cafe Nandu - batch", "the recipe's own brewer counts");
  await admin("PUT", `/api/recipes/${recipe.id}/aiden`, { profile: kept });
  db.prepare("UPDATE recipes SET aidenProfile=? WHERE id=?").run(JSON.stringify({ profile: kept, link: "https://brew.link/p/abc", deviceId: "dev-secret", deviceProfileId: "prof-secret" }), recipe.id);
  const adminId = (await admin("GET", "/api/auth/me")).body.user.id;
  const got = new ToolRunner(assistantContext(db, adminId, getSettings(db, adminId)).tools).run("get_recipe", { id: recipe.id });
  assert.match(got, /"hasBrewLink":true/); assert.match(got, /"brewLinkOutOfDate":false/); assert.doesNotMatch(got, /dev-secret|prof-secret/);
  await admin("POST", "/api/assistant", msg);
  assert.match(prompt, /"name":"Aiden existing"[^}]*"aidenProfile":true/, "the snapshot says which recipes have one");
});
