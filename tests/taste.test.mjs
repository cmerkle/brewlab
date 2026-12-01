// Phase 3: Discover for everyone — taste summary, ranking without AI, avoid-rule toggles and
// suggestions, write-only AI credentials, and taste settings carried over from seed data.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-taste-"));
const noSeed = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = noSeed;
for (const k of ["LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"]) delete process.env[k];

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { tasteSummary, tasteProfileText, featuresOf } = await import("../dist/server/taste.js");
const { getSettings, setSettings, applySeedTaste } = await import("../dist/server/settings.js");
const { SECRETS_FILE } = await import("../dist/server/secrets.js");
const { runRefresh } = await import("../dist/server/routes-discover.js");
const { researchPrompt } = await import("../dist/server/llm.js");

async function start(file) {
  const db = openDb(path.join(tmp, file));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  const stop = () => { server.closeAllConnections(); server.close(); };
  return { db, call, stop };
}
const t0 = new Date().toISOString();
const tasting = (db, name, roaster, origin, processMethod, verdict, notes = null) =>
  db.prepare("INSERT INTO tastings (name, roaster, origin, processMethod, verdict, notes, createdAt) VALUES (?,?,?,?,?,?,?)").run(name, roaster, origin, processMethod, verdict, notes, t0);
const cand = (name, origin, processMethod, tastingNotes = "", kind = "pick") =>
  ({ kind, name, roaster: "Test Roasters", origin, processMethod, tastingNotes, roastLevel: "Light", priceAmount: 20, priceText: "$20", url: "", whyFit: "", brewTip: "", funkRisk: "low" });

test("queued coffees seed AI research without replacing discoveries; failures preserve the queue", async () => {
  const { db, stop } = await start("research-seeds.db");
  const insert = (c) => db.prepare("INSERT INTO refresh_candidates (data, createdAt, userId) VALUES (?, ?, 1)").run(JSON.stringify(c), t0);
  const queued = () => db.prepare("SELECT id, data FROM refresh_candidates WHERE userId=1 ORDER BY id").all();
  try {
    insert(cand("Suggested Coffee", "Ethiopia", "Washed", "", "wildcard"));
    let input;
    const deps = { researchSupported: () => true, llmConfig: () => ({ provider: "test", researchSupported: true }), researchCandidates: async (o) => {
      input = o;
      insert(cand("Added During Research", "Kenya", "Washed"));
      return { weekLabel: "test", seasonNote: "", candidates: [cand("Fresh Discovery", "Colombia", "Washed")] };
    } };
    const result = await runRefresh(db, 1, { trigger: "manual" }, deps);
    assert.equal(result.status, "published");
    assert.deepEqual(input.seeds.map((s) => s.name), ["Suggested Coffee"]);
    assert.equal(input.seeds[0].kind, "wildcard");
    assert.deepEqual(result.kept.map((c) => c.name), ["Fresh Discovery"], "a seed is not forced onto the board");
    assert.deepEqual(queued().map((r) => JSON.parse(r.data).name), ["Suggested Coffee", "Added During Research"], "unselected and newly added suggestions stay queued");
    assert.equal(result.suggestions[0].outcome, "retained");
    assert.match(researchPrompt(input), /alongside your own research/);
    assert.match(researchPrompt(input), /use its requested kind/);
    const failed = await runRefresh(db, 1, { trigger: "schedule" }, { ...deps, researchCandidates: async () => { throw new Error("provider unavailable"); } });
    assert.equal(failed.status, "error"); assert.equal(queued().length, 2);
    const empty = await runRefresh(db, 1, { trigger: "schedule" }, { ...deps, researchCandidates: async () => ({ weekLabel: "test", seasonNote: "", candidates: [] }) });
    assert.equal(empty.status, "nothing_to_publish"); assert.equal(queued().length, 2);
    const manual = await runRefresh(db, 1, { trigger: "manual" }, { ...deps, researchSupported: () => false });
    assert.equal(manual.status, "published"); assert.equal(manual.kept[0].name, "Added During Research"); assert.equal(queued().length, 0);
  } finally { stop(); db.close(); }
});

test("published suggestions are removed only if unchanged during research", async () => {
  const { db, stop } = await start("research-edit-race.db");
  try {
    const seed = cand("Suggested Coffee", "Ethiopia", "Washed");
    const id = Number(db.prepare("INSERT INTO refresh_candidates (data, createdAt, userId) VALUES (?, ?, 1)").run(JSON.stringify(seed), t0).lastInsertRowid);
    const deps = { researchSupported: () => true, llmConfig: () => ({ provider: "test", researchSupported: true }), researchCandidates: async () => {
      db.prepare("UPDATE refresh_candidates SET data=? WHERE id=?").run(JSON.stringify({ ...seed, whyFit: "Changed while researching" }), id);
      return { weekLabel: "test", seasonNote: "", candidates: [seed] };
    } };
    const result = await runRefresh(db, 1, { trigger: "manual" }, deps);
    assert.equal(result.status, "published");
    assert.equal(result.suggestions[0].outcome, "retained");
    assert.equal(JSON.parse(db.prepare("SELECT data FROM refresh_candidates WHERE id=?").get(id).data).whyFit, "Changed while researching");
  } finally { stop(); db.close(); }
});

test("refresh reports filtered suggestions and clears only those published", async () => {
  const { db, stop } = await start("research-outcomes.db");
  try {
    const insert = (c) => db.prepare("INSERT INTO refresh_candidates (data, createdAt, userId) VALUES (?, ?, 1)").run(JSON.stringify(c), t0);
    const filtered = cand("Excluded Coffee", "Ethiopia", "Washed");
    const accepted = cand("Accepted Coffee", "Kenya", "Washed");
    insert(filtered); insert(accepted);
    db.prepare("INSERT INTO avoids (name, roaster, userId) VALUES (?, ?, 1)").run(filtered.name, filtered.roaster);
    const deps = { researchSupported: () => true, llmConfig: () => ({ provider: "test", researchSupported: true }), researchCandidates: async () => ({ weekLabel: "test", seasonNote: "", candidates: [filtered, accepted] }) };
    const result = await runRefresh(db, 1, { trigger: "schedule" }, deps);
    assert.equal(result.status, "published");
    assert.match(result.suggestions.find((s) => s.name === filtered.name).reason, /avoid list/);
    assert.equal(result.suggestions.find((s) => s.name === accepted.name).outcome, "published");
    assert.match(db.prepare("SELECT lastNote FROM discover_state WHERE userId=1").get().lastNote, /Excluded Coffee.*avoid list/);
    const remaining = db.prepare("SELECT data FROM refresh_candidates WHERE userId=1").all();
    assert.deepEqual(remaining.map((r) => JSON.parse(r.data).name), [filtered.name]);
  } finally { stop(); db.close(); }
});

test("queued candidates can be edited without dropping legacy details", async () => {
  const { db, call, stop } = await start("edit-candidate.db");
  try {
    const made = await call("POST", "/api/discover/candidates", cand("Morning", "Ethiopia", "Washed"));
    const updated = await call("PUT", `/api/discover/candidates/${made.body.id}`, { ...made.body, priceAmount: 27 });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.priceAmount, 27);
    assert.equal(updated.body.priceText, "$20");
    assert.equal((await call("PUT", "/api/discover/candidates/999999", cand("Other", "Kenya", "Washed"))).status, 404);
    assert.equal((await call("GET", "/api/discover/board")).body.candidates[0].priceAmount, 27);
  } finally { stop(); db.close(); }
});

test("features: origin, process, roast and note keywords", () => {
  const f = featuresOf({ name: "Guji Natural", origin: "Guji", processMethod: "Natural", roastLevel: "Light", tastingNotes: "blueberry, jasmine" }).map((x) => `${x.kind}:${x.name}`);
  for (const want of ["origin:Ethiopia", "process:natural", "roast:light", "note:berry", "note:floral"]) assert.ok(f.includes(want), want);
});

test("stages: 0 rated → popular, 1–4 → mixed, 5+ → tailored; the prompt says which", async () => {
  const { db, stop } = await start("stages.db");
  let s = tasteSummary(db, 1);
  assert.equal(s.stage, "popular");
  assert.match(tasteProfileText(s, getSettings(db, 1)), /NO ratings yet.*widely loved, approachable/s);
  tasting(db, "Aricha", "A", "Ethiopia", "Natural", "loved");
  tasting(db, "Kochere", "B", "Ethiopia", "Natural", "loved");
  s = tasteSummary(db, 1);
  assert.equal(s.stage, "mixed");
  assert.ok(s.likes.some((a) => a.kind === "process" && a.name === "natural" && a.n === 2 && a.avg === 5));
  const text = tasteProfileText(s, getSettings(db, 1));
  assert.match(text, /about half the picks popular/);
  assert.match(text, /natural process: 2 coffees, avg 5★/);
  assert.match(text, /Never invent ratings/);
  for (const n of ["C", "D", "E"]) tasting(db, n, "X", "Brazil", "Washed", "liked");
  assert.equal(tasteSummary(db, 1).stage, "tailored");
  stop();
});

test("ratings merge across Stash, brews and tastings for the same coffee", async () => {
  const { db, stop } = await start("merge.db");
  const bag = db.prepare("INSERT INTO inventory_items (name, roaster, origin, processMethod, rating, status, source, createdAt, updatedAt) VALUES ('Hillside Natural','Salt & Pepper','Ethiopia','Natural',5,'open','manual',?,?)").run(t0, t0);
  (await import("../dist/server/bags.js")).moveBagNotes(db); // a bag rating is now its owner's own (as at startup)
  db.prepare("INSERT INTO brews (coffee, inventoryId, rating, brewedAt) VALUES ('Hillside Natural', ?, 3, ?)").run(bag.lastInsertRowid, t0);
  tasting(db, "Hillside Natural", "Salt and Pepper Coffee", "Ethiopia", "Natural", "loved");
  const cs = tasteSummary(db, 1).coffees;
  assert.equal(cs.length, 1);
  assert.equal(cs[0].score, 4.3); // (5 + 3 + 5) / 3
  assert.equal(cs[0].sources.length, 3);
  stop();
});

test("without AI: entered candidates are ranked by the taste summary, each with its reason", async () => {
  const { db, call, stop } = await start("rank.db");
  tasting(db, "Aricha", "A", "Ethiopia", "Natural", "loved");
  tasting(db, "Kochere", "B", "Ethiopia", "Natural", "loved");
  tasting(db, "Smoky", "C", "Sumatra", "Wet-hulled", "disliked");
  const r = await call("POST", "/api/discover/refresh", { candidates: [
    cand("Mandheling", "Sumatra", "Wet-hulled"), cand("Colombia Huila", "Colombia", "Washed"), cand("Banko Gotiti", "Ethiopia", "Natural"),
    cand("Wild one", "Panama", "Anaerobic", "", "wildcard"),
  ] });
  assert.equal(r.status, 200, r.text);
  const names = r.body.kept.map((c) => c.name);
  assert.deepEqual(names, ["Banko Gotiti", "Colombia Huila", "Mandheling", "Wild one"]); // wildcard stays last
  assert.match(r.body.kept[0].whyFit, /You rated 2 natural process coffees 5★ on average|You rated 2 Ethiopia coffees 5★/);
  assert.match(r.body.kept[2].whyFit, /Heads-up/);
  stop();
});

const P = (db) => getSettings(db, 1).prefs;
const tag = (p, sec, list, id) => p[sec][list].find((t) => t.id === id);
const withTag = (p, sec, list, id, patch) => ({ ...p, [sec]: { ...p[sec], [list]: p[sec][list].map((t) => (t.id === id ? { ...t, ...patch } : t)) } });

test("Do not include: built-in tags start off; suggestions are offered, never switched on silently", async () => {
  const { db, call, stop } = await start("rules.db");
  const p0 = P(db);
  assert.ok(tag(p0, "notes", "exclude", "cinnamon") && !tag(p0, "notes", "exclude", "cinnamon").on, "starts with the built-in tags, off");
  assert.ok(tag(p0, "processes", "exclude", "decaf") && tag(p0, "roasts", "prefer", "ultra-light"), "decaf under processes; ultra light under roasts");
  let check = (await call("POST", "/api/discover/rules/check", cand("Cinnamon Co-ferment", "Colombia", "Co-ferment", "cinnamon"))).body;
  assert.equal(check.kept.length, 1, "nothing excluded until the user switches tags on");
  tasting(db, "Cinnamon Bomb", "A", "Colombia", "Washed", "disliked", "very cinnamon");
  tasting(db, "Spice Cake", "B", "Colombia", "Washed", "not_for_me", "cinnamon heavy");
  const sug = (await call("GET", "/api/discover/taste")).body.suggestions.find((x) => x.id === "notes:cinnamon");
  assert.ok(sug, "suggests leaving cinnamon out");
  assert.match(sug.text, /You rated 2 of them 2★ or lower/);
  assert.equal(tag(P(db), "notes", "exclude", "cinnamon").on, false, "not applied silently");
  await call("POST", "/api/discover/suggestions/notes:cinnamon", { accept: true });
  assert.equal(tag(P(db), "notes", "exclude", "cinnamon").on, true);
  check = (await call("POST", "/api/discover/rules/check", cand("Cinnamon Thing", "Colombia", "Washed", "cinnamon"))).body;
  assert.equal(check.dropped[0].reason, "profile: tasting notes: cinnamon (“cinnamon”)");
  assert.ok(!(await call("GET", "/api/discover/taste")).body.suggestions.some((x) => x.id === "notes:cinnamon"));
  assert.equal((await call("POST", "/api/discover/suggestions/notes:nope", { accept: true })).status, 404);
  stop();
});

test("tags are yours: add, switch on or off, remove; each section looks at its own fields", async () => {
  const { db, call, stop } = await start("own-rules.db");
  let p = P(db);
  p = withTag(p, "notes", "exclude", "cinnamon", { on: true, words: ["cinnamon", "cardamom"] });
  p = { ...p, origins: { ...p.origins, exclude: [...p.origins.exclude.filter((t) => t.id !== "blends"), { id: "peaberries", label: "Peaberries", on: true, words: ["peaberry"] }] } };
  p = { ...p, roasts: { ...p.roasts, exclude: [...p.roasts.exclude, { id: "dark", label: "Dark", on: true }] } };
  let r = await call("PUT", "/api/settings", { prefs: p });
  assert.equal(r.status, 200, r.text);
  const drop = async (o) => (await call("POST", "/api/discover/rules/check", { kind: "pick", name: "X", roaster: "R", ...o })).body;
  assert.match((await drop({ name: "Kenya AA Peaberry", origin: "Kenya" })).dropped[0].reason, /peaberries \(“peaberry”\)/);
  assert.match((await drop({ name: "Spice Route", tastingNotes: "Cardamom, orange" })).dropped[0].reason, /cardamom/);
  assert.equal((await drop({ name: "House Blend", origin: "Brazil" })).kept.length, 1, "a removed tag no longer applies");
  assert.equal((await drop({ name: "Co-Fermented Lychee", processMethod: "Co-Fermented" })).kept.length, 1, "tags that are off don't apply");
  assert.match((await drop({ name: "Night Owl", roastLevel: "Dark" })).dropped[0].reason, /roast level: dark/);
  assert.equal((await drop({ name: "Choc", tastingNotes: "dark chocolate", roastLevel: "Light" })).kept.length, 1, "a roast tag doesn't look at tasting notes");
  r = await call("PUT", "/api/settings", { prefs: { ...p, notes: { ...p.notes, prefer: [{ id: "x", label: "", on: true }] } } });
  assert.equal(r.status, 400, "a tag needs a name");
  r = await call("PUT", "/api/settings", { prefs: { ...p, notes: { ...p.notes, prefer: [{ id: "x", label: "A", on: true }, { id: "x", label: "B", on: true }] } } });
  assert.equal(r.status, 400, "ids are unique in a list");
  const prompt = (await call("GET", "/api/discover/taste")).body.prompt;
  assert.match(prompt, /Origins: Peaberries \(peaberry\)/);
  assert.match(prompt, /Tasting notes: Cinnamon \(cinnamon, cardamom\)/);
  stop();
});

test("an install's taste settings carry over once from its seed taste.json", async () => {
  const db = openDb(path.join(tmp, "seeded-taste.db"));
  const dir = path.resolve("tests/fixtures/taste");
  assert.equal(applySeedTaste(db, dir), true);
  const s = getSettings(db, 1);
  assert.match(s.palateNotes, /bright, juicy washed/);
  const onIds = (p) => ["notes", "processes"].flatMap((sec) => p[sec].exclude.filter((t) => t.on).map((t) => t.id)).sort();
  // An old rule id switches on all the short tags that now cover it.
  assert.deepEqual(onIds(s.prefs), ["barrel-aged", "boozy", "cinnamon", "coferment", "flavoured", "funk", "infused", "solvent", "winey"]);
  setSettings(db, 1, { prefs: withTag(s.prefs, "notes", "exclude", "cinnamon", { on: false }) });
  assert.equal(applySeedTaste(db, dir), false, "only once — later edits stick");
  assert.deepEqual(onIds(getSettings(db, 1).prefs), ["barrel-aged", "boozy", "coferment", "flavoured", "funk", "infused", "solvent", "winey"]);
  db.close();
});

test("old taste settings move to tags once: what was on stays on, edits and deletions kept", async () => {
  const { migrateTastePrefs } = await import("../dist/server/settings.js");
  const db = openDb(path.join(tmp, "migrate-taste.db"));
  // As an older install leaves them once its settings are the admin's (user_settings, user 1).
  const put = db.prepare("INSERT INTO user_settings (userId, key, value) VALUES (1, ?, ?)");
  put.run("ruleDefs", JSON.stringify([
    { id: "cinnamon", label: "Cinnamon-forward coffees", keywords: ["cinnamon", "cardamom"] },
    { id: "decaf", label: "Decaf", keywords: ["decaf"] },
    { id: "my-peaberry", label: "Peaberries", keywords: ["peaberry"] },
  ])); // blends, robusta, smoky … deleted
  put.run("avoidRules", JSON.stringify(["cinnamon", "my-peaberry"]));
  put.run("tasteQuiz", JSON.stringify({ loves: ["Berries", "Strawberry jam"], dislikes: ["Earthy"], processes: ["Washed", "Not sure"], roasts: ["Light"] }));
  put.run("tastePrefs", JSON.stringify({ roasters: { prefer: ["Good Roasters"], avoid: [] }, origins: { prefer: [], avoid: ["Sumatra"] } }));
  put.run("dismissedSuggestions", JSON.stringify(["decaf"]));
  assert.equal(migrateTastePrefs(db), true);
  const s = getSettings(db, 1);
  const on = (sec, list) => s.prefs[sec][list].filter((t) => t.on).map((t) => t.label);
  assert.deepEqual(tag(s.prefs, "notes", "exclude", "cinnamon"), { id: "cinnamon", label: "Cinnamon", on: true, words: ["cinnamon", "cardamom"] });
  assert.equal(tag(s.prefs, "processes", "exclude", "decaf").on, false);
  assert.ok(!tag(s.prefs, "origins", "exclude", "blends"), "deleted starter rules stay gone");
  assert.equal(tag(s.prefs, "notes", "exclude", "my-peaberry").on, true, "your own rule becomes a tag");
  assert.deepEqual(on("notes", "prefer"), ["Berries", "Strawberry jam"]);
  assert.deepEqual(on("notes", "avoid"), ["Earthy"]);
  assert.deepEqual(on("processes", "prefer"), ["Washed"]);
  assert.deepEqual(on("roasts", "prefer"), ["Light"]);
  assert.deepEqual(on("roasters", "prefer"), ["Good Roasters"]);
  assert.deepEqual(on("origins", "avoid"), ["Sumatra"]);
  assert.deepEqual(s.dismissedSuggestions, ["processes:decaf"]);
  assert.equal(migrateTastePrefs(db), false, "only once");
  db.close();
});

test("AI credentials: saved in a separate file, never returned, not in the export; errors scrub the key", async () => {
  // A fake OpenAI-compatible server that rejects the key and echoes it (as real providers do).
  const fake = http.createServer((req, res) => {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Incorrect API key provided: sk-supersecret-123456. Check it." } }));
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const { call, stop } = await start("ai.db");
  assert.equal((await call("GET", "/api/ai")).body.source, "none");
  assert.equal((await call("PUT", "/api/ai", { provider: "openai", apiKey: "sk-x" })).status, 400, "OpenAI needs a model id");
  const saved = await call("PUT", "/api/ai", { provider: "openai-compatible", apiKey: "sk-supersecret-123456", model: "m", baseUrl: `http://127.0.0.1:${fake.address().port}/v1` });
  assert.equal(saved.status, 200, saved.text);
  assert.ok(!saved.text.includes("supersecret"), "PUT response has no key");
  const view = await call("GET", "/api/ai");
  assert.equal(view.body.source, "app");
  assert.equal(view.body.saved.hasKey, true);
  assert.ok(!view.text.includes("supersecret"), "GET has no key");
  assert.equal(fs.statSync(SECRETS_FILE).mode & 0o777, 0o600);
  assert.ok(!(await call("GET", "/api/export")).text.includes("supersecret"), "export has no key");
  assert.ok(!(await call("GET", "/api/health")).text.includes("supersecret"));
  // Blank key keeps the saved one.
  await call("PUT", "/api/ai", { provider: "openai-compatible", apiKey: "", model: "m2", baseUrl: `http://127.0.0.1:${fake.address().port}/v1` });
  assert.match(fs.readFileSync(SECRETS_FILE, "utf8"), /supersecret/);
  const t = await call("POST", "/api/ai/test");
  assert.equal(t.status, 502);
  assert.ok(!t.text.includes("supersecret"), `test error scrubbed: ${t.text}`);
  assert.match(t.body.error, /\[key\]/);
  // Environment variables take precedence over the saved settings.
  process.env.LLM_API_KEY = "env-key";
  assert.equal((await call("GET", "/api/ai")).body.source, "environment");
  delete process.env.LLM_API_KEY;
  assert.equal((await call("DELETE", "/api/ai")).body.source, "none");
  assert.ok(!fs.existsSync(SECRETS_FILE));
  stop();
  fake.closeAllConnections();
  fake.close();
});
