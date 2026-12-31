// Sync with the Aiden, both ways: reading what's on it, telling which side changed, and the API against the stand-in for Fellow's
// service (never the real one). Fictional names only.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFellowStub } from "./fixtures/fellow-stub.mjs";

const stub = await startFellowStub();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-aidensync-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.FELLOW_API_URL = stub.url;
const S = await import("../dist/shared/aidensync.js");
const A = await import("../dist/shared/aiden.js");
const W = await import("../dist/shared/aidenwater.js");
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { blocked } = await import("../dist/server/demo.js");

const program = { profileType: 0, title: "Morning Cup", ratio: 16, bloomEnabled: true, bloomRatio: 3, bloomDuration: 45, bloomTemperature: 94,
  ssPulsesEnabled: true, ssPulsesNumber: 2, ssPulsesInterval: 30, ssPulseTemperatures: [94, 94], batchPulsesEnabled: true, batchPulsesNumber: 2, batchPulsesInterval: 30, batchPulseTemperatures: [94, 94] };
const own = { ...program, id: "p1", folder: "Custom", isDefaultProfile: false };
const drop = { ...program, id: "d1", folder: "drops", isDefaultProfile: false, status: "ACTIVE", title: "Lantern Roasters, Hillside", ratio: 17, ssPulsesNumber: 3, ssPulsesInterval: 2, ssPulseTemperatures: [96, 95, 94] };
const light = { ...program, id: "plocal1", folder: "Fellow", isDefaultProfile: true, title: "Light Roast", ratio: 17, batchPulsesNumber: 1, batchPulsesInterval: null, batchPulseTemperatures: [99] };
const cold = { id: "plocal4", folder: "Fellow", isDefaultProfile: true, profileType: 1, title: "Cold Brew", ratio: 14, duration: 1.5, ssPulsesEnabled: false, ssPulsesNumber: null, ssPulsesInterval: null, ssPulseTemperatures: null };

test("what's on the Aiden is read: whose it is, one pulse without a time, cold brew, and what can't be taken", () => {
  assert.deepEqual([own, drop, light, cold].map((x) => S.readMachineProfile(x).group), ["yours", "drops", "fellow", "fellow"]);
  assert.equal(S.readMachineProfile(light).problem, null);
  assert.equal(S.readMachineProfile(light).profile.batchPulsesNumber, 1);
  assert.deepEqual([S.readMachineProfile(cold).cold, S.readMachineProfile(cold).profile], [{ ratio: 14 }, null]);
  assert.match(S.readMachineProfile({ ...own, batchPulsesInterval: null }).problem, /batchPulsesInterval/, "two pulses need the time between them");
  assert.ok(S.readMachineProfile({ ...own, ratio: 9 }).problem);
  for (const x of [null, 3, [], {}, { ...own, deletedAt: "2026-01-01" }]) assert.equal(S.readMachineProfile(x), null);
});

test("which side changed since they were the same", () => {
  const p = A.readAidenProfile(program).profile, q = { ...p, ratio: 17 }, r = { ...p, ratio: 18 };
  assert.equal(S.syncState({ profile: p, onMachine: p }, p), "same");
  assert.equal(S.syncState({ profile: p, onMachine: p }, q), "aiden");
  assert.equal(S.syncState({ profile: p }, q), "aiden", "sent before Brewlab kept what the Aiden had: the recipe is what it had");
  assert.equal(S.syncState({ profile: q, stale: true, onMachine: p }, p), "brewlab");
  assert.equal(S.syncState({ profile: q, stale: true, onMachine: p }, r), "both");
  assert.equal(S.syncState({ profile: q, stale: true }, p), "both", "not known: the person is asked");
  assert.equal(S.syncState({ profile: q, stale: true, onMachine: p }, q), "same", "the same change on both sides");
  assert.equal(S.syncState({ profile: q, oneOff: p, onMachine: q }, q), "same", "another ratio sent for one brew isn't a change on the Aiden");
  assert.ok(S.sameOnAiden({ ...p, batchPulsesNumber: 1, batchPulseTemperatures: [94], batchPulsesInterval: 23 }, { ...p, batchPulsesNumber: 1, batchPulseTemperatures: [94], batchPulsesInterval: 40 }));
  assert.deepEqual(S.aidenChanges(p, { ...q, bloomEnabled: false }).map((c) => [c.label, c.from, c.to]).slice(0, 2), [["Ratio", "1:16", "1:17"], ["Bloom", "3× for 0:45", "off"]]);
  assert.deepEqual(S.aidenChanges(p, p), []);
});

test("a profile becomes a recipe on the dial, and an update keeps the recipe's water", () => {
  const w = W.DEFAULT_AIDEN_WATER, m = S.readMachineProfile(drop);
  const x = S.recipeFromMachine(m, "ss", w);
  assert.deepEqual([x.waterG, x.doseG, x.method, x.name], [300, 17.6, "pourover", "Lantern Roasters, Hillside"]);
  const batch = S.recipeFromMachine(m, "batch", w);
  assert.equal(batch.method, "batch");
  assert.ok(W.aidenAmounts(w, "batch").some((a) => a.g === batch.waterG));
  assert.equal(S.recipeFromMachine(m, "ss", w, { waterG: 420, doseG: 26, steps: [] }).waterG, 420);
  const c = S.recipeFromMachine(S.readMachineProfile(cold), "ss", w);
  assert.equal(c.method, "coldbrew");
  assert.ok(Math.abs(c.waterG / c.doseG - 14) < 0.1);
});

test("a Stash bag is offered only when one clearly fits", () => {
  const bags = [{ id: 1, name: "Hillside", roaster: "Lantern Roasters" }, { id: 2, name: "Hill", roaster: "Lantern Roasters" }, { id: 3, name: "Hillside", roaster: null }];
  assert.equal(S.bagForProfile("Lantern Roasters, Hillside", bags)?.id, 1);
  assert.equal(S.bagForProfile("Lantern Roasters, Hillside", [...bags, { id: 4, name: "Hillside", roaster: "Lantern Roasters" }]), null);
  assert.equal(S.bagForProfile("Lantern Roasters, Hillside", [{ ...bags[0], finishedDate: "2026-01-01" }]), null);
});

test("a changed one of Fellow's gets a name of its own, once", () => {
  const p = S.readMachineProfile(light).profile, a = { profile: p, onMachine: p, deviceProfileId: "plocal1", source: { deviceId: "dev-1", profileId: "plocal1", group: "fellow" } };
  assert.equal(S.ownName({ name: "Light Roast", aidenProfile: a }), "Light Roast (mine)");
  assert.equal(S.ownName({ name: "My Light One", aidenProfile: a }), null);
  assert.equal(S.ownName({ name: "Light Roast", aidenProfile: { ...a, deviceProfileId: "p5" } }), null, "already the person's own");
  const long = "A very long Drop name that goes on right up to it 50", t = A.aidenTitle(long);
  assert.equal(A.aidenTitle(S.ownName({ name: long, aidenProfile: { ...a, onMachine: { ...p, title: t } } })).slice(-6), "(mine)", "also on the Aiden, where names are at most 50 characters");
});

let server, api, brewerId;
before(async () => {
  server = createApp(openDb(path.join(process.env.DATA_DIR, "brewlab.db"))).app.listen(0, "127.0.0.1");
  await new Promise((ok) => server.once("listening", ok));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  api = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  brewerId = (await api("POST", "gear/from-catalog", { catalogId: "fellow-aiden" })).body.id;
  stub.state.machine = [drop, light, cold];
});
after(() => { server?.close(); stub.close(); });
const list = async () => (await api("GET", "aiden/profiles?fresh=1")).body;
const writes = () => stub.state.requests.filter((r) => /profiles/.test(r.path) && r.method !== "GET");

test("API: without an account nothing is asked; the demo can't reach it", async () => {
  assert.equal((await api("GET", "aiden/profiles")).status, 400);
  for (const [m, p] of [["GET", "/api/aiden/profiles"], ["POST", "/api/aiden/import"], ["POST", "/api/aiden/recipes/1/pull"]]) assert.ok(blocked(m, p), p);
  assert.equal((await api("PUT", "aiden/account", { email: "pat@example.com", password: "correct horse" })).status, 200);
});

test("API: profiles become recipes that are already on the Aiden, once", async () => {
  const bag = (await api("POST", "inventory", { name: "Hillside", roaster: "Lantern Roasters" })).body;
  const at = (await list()).profiles;
  assert.deepEqual(at.map((p) => [p.id, p.recipe]), [["d1", null], ["plocal1", null], ["plocal4", null]]);
  const items = at.map((p) => ({ deviceId: p.deviceId, id: p.id, ...(p.id === "d1" ? { inventoryId: bag.id } : {}) }));
  const n = writes().length;
  const r = await api("POST", "aiden/import", { items, basket: "ss", brewerId });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.recipes.length, 3);
  const [d, , c] = r.body.recipes;
  assert.deepEqual([d.name, d.inventoryId, d.coffee, d.aidenProfile.deviceProfileId, d.grindSetting, !!d.aidenProfile.stale], [drop.title, bag.id, "Hillside", "d1", null, false]);
  assert.deepEqual([c.method, c.aidenProfile ?? null], ["coldbrew", null]);
  assert.ok((await list()).profiles.every((p) => p.recipe && !p.twin && (p.state ?? "same") === "same"));
  const again = await api("POST", "aiden/import", { items, basket: "ss", brewerId });
  assert.deepEqual([again.body.recipes.length, again.body.skipped.length], [0, 3]);
  assert.equal(writes().length, n, "adding them only reads the Aiden");
  assert.equal((await api("POST", "aiden/import", { items, brewerId: "nope" })).status, 400);
});

test("API: a changed Drop goes on the Aiden as your own; Fellow's is never written to", async () => {
  const d = (await api("GET", "recipes")).body.find((r) => r.name === drop.title);
  const p = { ...d.aidenProfile.profile, ratio: 16 };
  const put = await api("PUT", `recipes/${d.id}/aiden`, { profile: p, oneOff: d.aidenProfile.profile });
  assert.equal(put.body.aidenProfile.stale, true);
  const sent = await api("POST", `aiden/recipes/${d.id}/send`, { expect: p });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.notEqual(sent.body.recipe.aidenProfile.deviceProfileId, "d1");
  assert.ok(!writes().some((w) => /\/d1|\/plocal/.test(w.path)), "nothing was written to, or shared from, Fellow's own");
  assert.equal((await list()).profiles.find((x) => x.id === "d1").recipe.id, d.id, "the Drop isn't offered again");
});

test("API: changed on the Aiden: said, taken over, and never written over unseen", async () => {
  const made = (await api("POST", "recipes", { name: "Café Evening", brewerId, method: "pourover", doseG: 20, waterG: 320, tempC: 94, notes: "Keep me", steps: [{ atSec: 0, label: "Bloom", targetWaterG: 60 }, { atSec: 45, label: "Pour", targetWaterG: 320 }],
    aiden: { profile: { ...A.readAidenProfile(program).profile, title: "Cafe Evening" } } })).body;
  const sent = (await api("POST", `aiden/recipes/${made.id}/send`, {})).body.recipe, pid = sent.aidenProfile.deviceProfileId;
  const onMachine = (patch) => stub.state.profiles.set(pid, { ...stub.state.profiles.get(pid), ...patch });
  const mine = async () => (await list()).profiles.find((p) => p.id === pid);
  assert.equal((await mine()).state, "same");
  onMachine({ ratio: 17 });
  let m = await mine();
  assert.deepEqual([m.state, m.profile.ratio, m.was.ratio], ["aiden", 17, 16]);
  // What was looked at isn't what's there any more: nothing changes.
  assert.equal((await api("POST", `aiden/recipes/${made.id}/pull`, { expect: m.was })).status, 409);
  const pulled = (await api("POST", `aiden/recipes/${made.id}/pull`, { expect: m.profile })).body;
  assert.deepEqual([pulled.name, pulled.waterG, pulled.doseG, pulled.notes, pulled.aidenProfile.profile.ratio, pulled.aidenProfile.link], ["Café Evening", 320, 18.8, "Keep me", 17, null], "its name, water and notes stay");
  assert.equal((await mine()).state, "same");
  // Both changed: a send stops until the one there was seen.
  onMachine({ ratio: 18 });
  const p = { ...pulled.aidenProfile.profile, bloomDuration: 30 };
  await api("PUT", `recipes/${made.id}/aiden`, { profile: p });
  assert.equal((await mine()).state, "both");
  const stop = await api("POST", `aiden/recipes/${made.id}/send`, { expect: p });
  assert.deepEqual([stop.status, stop.body.onAiden.ratio, stub.state.profiles.get(pid).ratio], [409, 18, 18]);
  onMachine({ ratio: 19 });
  assert.equal((await api("POST", `aiden/recipes/${made.id}/send`, { expect: p, overwrite: stop.body.onAiden })).status, 409, "changed again since it was seen");
  assert.equal((await api("POST", `aiden/recipes/${made.id}/send`, { expect: p, overwrite: { ...stop.body.onAiden, ratio: 19 } })).status, 200);
  assert.deepEqual([stub.state.profiles.get(pid).ratio, (await mine()).state], [17, "same"]);
  // Renamed there: the recipe takes the name.
  onMachine({ title: "Late Cup" });
  assert.equal((await api("POST", `aiden/recipes/${made.id}/pull`, {})).body.name, "Late Cup");
  // Removed there.
  stub.state.profiles.delete(pid);
  assert.deepEqual((await list()).gone.map((g) => g.id), [made.id]);
  assert.equal((await api("POST", `aiden/recipes/${made.id}/pull`, {})).status, 409);
});

test("API: a recipe that's the same as one on the Aiden is linked to it, not added twice", async () => {
  const made = (await api("POST", "recipes", { name: "Morning Cup", brewerId, method: "pourover", doseG: 20, waterG: 320, tempC: 94, steps: [], aiden: { profile: A.readAidenProfile(program).profile } })).body;
  stub.state.profiles.set("p77", program);
  const m = (await list()).profiles.find((p) => p.id === "p77");
  assert.deepEqual([m.twin, m.recipe.id], [true, made.id]);
  const n = (await api("GET", "recipes")).body.length;
  const r = await api("POST", "aiden/import", { items: [{ deviceId: m.deviceId, id: m.id }], brewerId });
  assert.deepEqual([r.body.recipes[0].id, (await api("GET", "recipes")).body.length], [made.id, n]);
  assert.equal((await list()).profiles.find((p) => p.id === "p77").state, "same");
  // An export carries the settings, never which Aiden.
  assert.ok(!/dev-1|p77|onMachine/.test(JSON.stringify((await api("GET", "export")).body.recipes)));
});
