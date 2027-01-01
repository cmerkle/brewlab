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

test("every temperature that differs is listed, basket by basket", () => {
  const p = { ...A.readAidenProfile(program).profile, ssPulsesNumber: 3, batchPulsesNumber: 3, ssPulseTemperatures: [93, 93, 95], batchPulseTemperatures: [93, 93, 95] };
  const said = (q) => S.aidenChanges(p, { ...p, ...q }).map((c) => `${c.label}: ${c.from} → ${c.to}`);
  assert.deepEqual(said({ ssPulseTemperatures: [94, 94, 95], batchPulseTemperatures: [93, 95, 95] }), ["Single-serve temperature: 94°C, 93°C, 95°C → 94°C, 95°C", "Batch temperature: 94°C, 93°C, 93°C, 95°C → 94°C, 93°C, 95°C, 95°C"]);
  assert.equal(said({ ssPulseTemperatures: [93, 95, 95] }).length, 1);
  assert.equal(said({ ssPulseTemperatures: [93, 95, 95], batchPulseTemperatures: [95, 93, 95] }).length, 2);
});

test("the water a recipe changes to is known beforehand", () => {
  const w = W.DEFAULT_AIDEN_WATER, r = { waterG: 1500, method: "batch" }, to = S.waterMoves(r, { ratio: 14 }, w);
  assert.equal(to.to, S.recipeFromMachine({ name: "x", profile: { ...A.readAidenProfile(program).profile, ratio: 14 }, cold: null }, "batch", w, { ...r, doseG: 88, steps: [] }).waterG);
  assert.ok(to.to < 1500);
  assert.equal(S.waterMoves({ waterG: 420, method: "pourover" }, { ratio: 17 }, w), null);
});

test("a Stash bag is offered only when one clearly fits", () => {
  const bags = [{ id: 1, name: "Hillside", roaster: "Lantern Roasters" }, { id: 2, name: "Hill", roaster: "Lantern Roasters" }, { id: 3, name: "Hillside", roaster: null }];
  assert.equal(S.bagForProfile("Lantern Roasters, Hillside", bags)?.id, 1);
  assert.equal(S.bagForProfile("Lantern Roasters, Hillside", [...bags, { id: 4, name: "Hillside", roaster: "Lantern Roasters" }]), null);
  assert.equal(S.bagForProfile("Lantern Roasters, Hillside", [{ ...bags[0], finishedDate: "2026-01-01" }]), null);
});

test("once a changed one of Fellow's went on as your own, Fellow's can be added again", () => {
  const m = { ...S.readMachineProfile(light), id: "plocal1", deviceId: "dev-1" }, p = m.profile;
  const changed = { ...p, bloomDuration: 20 };
  const r = (id, more) => ({ name: "Light Roast", aidenProfile: { profile: changed, onMachine: changed, ...more, deviceId: "dev-1", deviceProfileId: id, source: { deviceId: "dev-1", profileId: "plocal1", group: "fellow" } } });
  assert.equal(S.recipeOnMachine(m, [r("plocal1")]).how, "linked");
  assert.equal(S.recipeOnMachine(m, [r("p5")]), null);
  assert.equal(S.recipeOnMachine(m, [r("p5", { oneOff: p })]).how, "linked", "changed for one brew only: still Fellow's");
});

test("changing how one of Fellow's brews asks for a copy; anything else, or a recipe of your own, doesn't", () => {
  const p = S.readMachineProfile(light).profile, a = { profile: p, onMachine: p, deviceProfileId: "plocal1", source: { deviceId: "dev-1", profileId: "plocal1", group: "fellow" } }, r = { name: "Light Roast", aidenProfile: a };
  const other = { ...p, bloomDuration: p.bloomDuration + 5 };
  assert.equal(S.copyForChange(r, { ...p }, "Light Roast", []), null);
  assert.equal(S.copyForChange(r, other, "Light Roast", ["Light Roast"]), "Light Roast (mine)");
  assert.equal(S.copyForChange(r, other, "Light Roast", ["light roast (MINE)"]), "Light Roast (mine 2)");
  assert.equal(S.copyForChange(r, { ...other, title: "Sunday" }, "Sunday", []), "Sunday");
  assert.equal(S.copyForChange(r, null, "Light Roast", []), "Light Roast (mine)", "another brewer");
  assert.equal(S.copyForChange({ ...r, aidenProfile: { ...a, deviceProfileId: "p5" } }, other, "Light Roast", []), null);
  assert.equal(S.copyForChange(null, other, "New", []), null);
  // Renamed by a send that failed: its own name back is no change to Fellow's.
  const renamed = { name: "Light Roast (mine)", aidenProfile: { ...a, stale: true, profile: { ...p, title: "Light Roast (mine)" } } };
  assert.equal(S.copyForChange(renamed, { ...p }, "Light Roast", []), null);
  assert.equal(S.nothingToSend(a, { ...p }), true);
  assert.equal(S.nothingToSend(a, other), false);
  assert.equal(S.nothingToSend({ ...a, createPending: {} }, p), false);
  assert.equal(S.nothingToSend({ profile: p }, p), false, "never sent");
});

test("a changed one of Fellow's gets a name of its own, once", () => {
  const p = S.readMachineProfile(light).profile, a = { profile: p, onMachine: p, deviceProfileId: "plocal1", source: { deviceId: "dev-1", profileId: "plocal1", group: "fellow" } };
  assert.equal(S.ownName({ name: "Light Roast", aidenProfile: a }), "Light Roast (mine)");
  assert.equal(S.ownName({ name: "My Light One", aidenProfile: a }), null);
  assert.equal(S.ownName({ name: "Light Roast", aidenProfile: { ...a, deviceProfileId: "p5" } }), null, "already the person's own");
  const long = "A very long Drop name that goes on right up to it 50", t = A.aidenTitle(long);
  assert.equal(A.aidenTitle(S.ownName({ name: long, aidenProfile: { ...a, onMachine: { ...p, title: t } } })).slice(-6), "(mine)", "also on the Aiden, where names are at most 50 characters");
});

let server, api, brewerId, db;
before(async () => {
  db = openDb(path.join(process.env.DATA_DIR, "brewlab.db"));
  server = createApp(db).app.listen(0, "127.0.0.1");
  await new Promise((ok) => server.once("listening", ok));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  api = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  brewerId = (await api("POST", "gear/from-catalog", { catalogId: "fellow-aiden" })).body.id;
  stub.state.machine = [drop, light, cold];
});
after(() => { server?.close(); stub.close(); });
const recipe = async (id) => (await api("GET", "recipes")).body.find((r) => r.id === id);
const change = (pid, patch) => stub.state.profiles.set(pid, { ...stub.state.profiles.get(pid), ...patch });
/** A recipe that's on the Aiden. */
const onIt = async (name) => {
  const { id } = (await api("POST", "recipes", { name, brewerId, method: "pourover", doseG: 20, waterG: 320, tempC: 94, steps: [], aiden: { profile: { ...A.readAidenProfile(program).profile, title: name } } })).body;
  const sent = await api("POST", `aiden/recipes/${id}/send`, {});
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  return { id, pid: sent.body.recipe.aidenProfile.deviceProfileId };
};
/** Take over what's on the Aiden, as the sheet does. */
const take = async (id, pid) => { const m = (await list()).profiles.find((p) => p.id === pid); return api("POST", `aiden/recipes/${id}/pull`, { expect: m.profile, ifUpdatedAt: m.recipe.updatedAt }); };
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
  const p = { ...d.aidenProfile.profile, title: "Hillside (mine)", ratio: 16 };
  const put = await api("PUT", `recipes/${d.id}/aiden`, { profile: p, oneOff: d.aidenProfile.profile });
  assert.equal(put.body.aidenProfile.stale, true);
  // A name that's on the Aiden already is said as such, and nothing was made.
  stub.state.profiles.set("p99", { ...program, title: "Hillside (mine)" });
  const clash = await api("POST", `aiden/recipes/${d.id}/send`, { expect: p });
  assert.equal(clash.status, 409);
  assert.match(clash.body.error, /There's already a “Hillside \(mine\)” on your Aiden/);
  assert.ok(!(await api("GET", "recipes")).body.find((r) => r.id === d.id).aidenProfile.createPending);
  stub.state.profiles.delete("p99");
  const sent = await api("POST", `aiden/recipes/${d.id}/send`, { expect: p });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.notEqual(sent.body.recipe.aidenProfile.deviceProfileId, "d1");
  assert.ok(!writes().some((w) => /\/d1|\/plocal/.test(w.path)), "nothing was written to, or shared from, Fellow's own");
  assert.equal((await list()).profiles.find((x) => x.id === "d1").recipe.id, d.id, "the Drop isn't offered again");
});

test("API: a recipe can be deleted from the Aiden too, never Fellow's own, unseen changes or half of it", async () => {
  assert.ok(blocked("POST", "/api/aiden/recipes/1/delete"));
  const del = (id, body = {}) => api("POST", `aiden/recipes/${id}/delete`, body), deletes = () => stub.state.requests.filter((r) => r.method === "DELETE").length;
  const fellows = (await api("GET", "recipes")).body.find((r) => r.aidenProfile?.deviceProfileId === "plocal1");
  assert.equal((await del(fellows.id)).status, 409);
  const { id, pid } = await onIt("Short Lived");
  // Another recipe linked to the same one.
  const other = (await api("POST", "recipes", { name: "Also this", brewerId, method: "pourover", doseG: 20, waterG: 320, tempC: 94, steps: [] })).body;
  db.prepare("UPDATE recipes SET aidenProfile=(SELECT aidenProfile FROM recipes WHERE id=?) WHERE id=?").run(id, other.id);
  assert.equal((await del(id)).status, 409);
  await api("DELETE", `recipes/${other.id}`);
  assert.ok(stub.state.profiles.has(pid), "deleting a recipe alone leaves the Aiden as it is");
  change(pid, { ratio: 15 });
  const stop = await del(id);
  assert.deepEqual([stop.status, stop.body.onAiden.ratio], [409, 15]);
  assert.equal(deletes(), 0, "nothing was deleted so far");
  stub.state.deleteStatus = 500;
  assert.ok((await del(id, { seen: stop.body.onAiden })).status >= 500);
  assert.ok(await recipe(id), "the Aiden couldn't: the recipe stays");
  stub.state.deleteStatus = null;
  assert.equal((await del(id, { seen: stop.body.onAiden })).status, 200);
  assert.ok(!stub.state.profiles.has(pid) && !(await recipe(id)));
  // Gone there already: only the recipe is left to delete.
  const gone = await onIt("Gone Already"); stub.state.profiles.delete(gone.pid);
  assert.equal((await del(gone.id)).status, 200);
  assert.ok(!(await recipe(gone.id)));
});

test("API: a recipe renamed in Brewlab renames the same one on the Aiden", async () => {
  const { id, pid } = await onIt("First Name"), n = stub.state.profiles.size, r = await recipe(id);
  assert.equal((await api("PUT", `recipes/${id}`, { ...r, name: "Second Name", aiden: { profile: { ...r.aidenProfile.profile, title: "Second Name" } } })).status, 200);
  assert.ok((await recipe(id)).aidenProfile.stale, "there's something to send");
  assert.equal((await api("POST", `aiden/recipes/${id}/send`, {})).status, 200);
  assert.deepEqual([stub.state.profiles.get(pid).title, stub.state.profiles.size, (await recipe(id)).aidenProfile.deviceProfileId], ["Second Name", n, pid]);
  assert.equal((await api("POST", `aiden/recipes/${id}/delete`, {})).status, 200);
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
  assert.equal((await api("POST", `aiden/recipes/${made.id}/pull`, { expect: m.was, ifUpdatedAt: m.recipe.updatedAt })).status, 409);
  const pulled = (await api("POST", `aiden/recipes/${made.id}/pull`, { expect: m.profile, ifUpdatedAt: m.recipe.updatedAt })).body;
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
  assert.equal((await api("POST", `aiden/recipes/${made.id}/pull`, {})).status, 400, "nothing is taken over that wasn't looked at");
  assert.equal((await take(made.id, pid)).body.name, "Late Cup");
  // Removed there.
  stub.state.profiles.delete(pid);
  assert.deepEqual((await list()).gone.map((g) => g.id), [made.id]);
  assert.equal((await api("POST", `aiden/recipes/${made.id}/pull`, { expect: m.profile, ifUpdatedAt: (await recipe(made.id)).updatedAt })).status, 409);
});

test("API: nothing is sent when the Aiden can't be looked at first, or can't be read", async () => {
  const { id, pid } = await onIt("Quiet Cup");
  await api("PUT", `recipes/${id}/aiden`, { profile: { ...(await recipe(id)).aidenProfile.profile, bloomDuration: 30 } });
  const was = JSON.stringify(stub.state.profiles.get(pid));
  stub.state.listStatus = 503;
  const r = await api("POST", `aiden/recipes/${id}/send`, {});
  stub.state.listStatus = null;
  assert.equal(r.status, 502);
  assert.match(r.body.error, /^Nothing was sent/);
  assert.equal(JSON.stringify(stub.state.profiles.get(pid)), was);
  // A setting Brewlab doesn't know was set there.
  change(pid, { ratio: 9 });
  assert.equal((await api("POST", `aiden/recipes/${id}/send`, {})).status, 409);
  assert.equal(stub.state.profiles.get(pid).ratio, 9);
  // Deleted there: it's added again.
  stub.state.profiles.delete(pid);
  assert.equal((await api("POST", `aiden/recipes/${id}/send`, {})).status, 200);
});

test("API: a recipe changed since an older version sent it isn't sent over the Aiden's unseen", async () => {
  const { id, pid } = await onIt("Older Cup");
  await api("PUT", `recipes/${id}/aiden`, { profile: { ...(await recipe(id)).aidenProfile.profile, bloomDuration: 30 } });
  const { onMachine: _, ...older } = (await recipe(id)).aidenProfile;
  db.prepare("UPDATE recipes SET aidenProfile=? WHERE id=?").run(JSON.stringify(older), id);
  const r = await api("POST", `aiden/recipes/${id}/send`, {});
  assert.deepEqual([r.status, r.body.onAiden?.bloomDuration, stub.state.profiles.get(pid).bloomDuration], [409, 45, 45]);
});

test("API: Update Aiden writes the recipe there, also when it has no brew.link yet", async () => {
  const pid = "p80";
  stub.state.profiles.set(pid, { ...program, title: "Linkless" });
  const id = (await api("POST", "aiden/import", { items: [{ deviceId: "dev-1", id: pid }], brewerId })).body.recipes[0].id;
  change(pid, { ratio: 18 });
  const stop = await api("POST", `aiden/recipes/${id}/send`, {});
  assert.equal(stop.status, 409);
  const sent = await api("POST", `aiden/recipes/${id}/send`, { overwrite: stop.body.onAiden });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(stub.state.profiles.get(pid).ratio, 16);
  assert.equal(stub.state.shares.get(sent.body.recipe.aidenProfile.link.split("/").pop()).ratio, 16, "and the link gives that");
});

test("API: a recipe changed while the Aiden is read keeps its change", async () => {
  const { id, pid } = await onIt("Busy Cup");
  change(pid, { ratio: 18 });
  const m = (await list()).profiles.find((p) => p.id === pid);
  let go, reached; const wait = new Promise((r) => { go = r; }), there = new Promise((r) => { reached = r; });
  stub.state.holdList = () => { reached(); return wait; };
  const pull = api("POST", `aiden/recipes/${id}/pull`, { expect: m.profile, ifUpdatedAt: m.recipe.updatedAt });
  await there;
  await api("PUT", `recipes/${id}/aiden`, { profile: { ...m.was, bloomDuration: 60 } });
  stub.state.holdList = null; go();
  assert.equal((await pull).status, 409);
  assert.deepEqual([(await recipe(id)).aidenProfile.profile.bloomDuration, (await recipe(id)).aidenProfile.profile.ratio], [60, 16]);
});

test("API: a recipe edited while it's being deleted from the Aiden is kept", async () => {
  const { id, pid } = await onIt("Edited Cup");
  const edit = async (notes) => { const was = await recipe(id); return (await api("PUT", `recipes/${id}`, { ...was, notes })).status; };
  const during = async (hook) => {
    let go, reached; const wait = new Promise((r) => { go = r; }), there = new Promise((r) => { reached = r; });
    stub.state[hook] = () => { reached(); return wait; };
    const del = api("POST", `aiden/recipes/${id}/delete`, {});
    await there; assert.equal(await edit(hook), 200);
    stub.state[hook] = null; go();
    return del;
  };
  const before = await during("holdList");
  assert.deepEqual([before.status, before.body.changed, stub.state.profiles.has(pid), (await recipe(id)).notes], [409, true, true, "holdList"], "nothing was deleted");
  const after = await during("holdDelete");
  assert.deepEqual([after.status, after.body.goneThere, stub.state.profiles.has(pid), (await recipe(id)).notes], [409, true, false, "holdDelete"], "gone there, but the edit stays");
  assert.equal((await api("POST", `aiden/recipes/${id}/delete`, {})).status, 200);
});

test("API: a recipe that's brewed another way now is left out of the sync", async () => {
  const { id, pid } = await onIt("Handmade Cup"), v60 = (await api("POST", "gear", { type: "brewer", name: "Cone", defaultMethod: "pourover" })).body.id;
  assert.ok(v60);
  await api("PUT", `recipes/${id}`, { ...(await recipe(id)), brewerId: v60 });
  assert.equal((await recipe(id)).brewerId, v60);
  change(pid, { ratio: 18 });
  const l = await list(), m = l.profiles.find((p) => p.id === pid);
  assert.deepEqual([m.recipe.id, m.state], [id, null]);
  assert.equal((await api("POST", `aiden/recipes/${id}/pull`, { expect: m.profile, ifUpdatedAt: m.recipe.updatedAt })).status, 409);
  stub.state.profiles.delete(pid);
  assert.ok(!(await list()).gone.some((g) => g.id === id));
});

test("API: a send whose answer was lost is linked to what it made, not added again", async () => {
  const { id, pid } = await onIt("Lost Cup");
  stub.state.profiles.delete(pid);
  await api("PUT", `recipes/${id}/aiden`, { profile: { ...(await recipe(id)).aidenProfile.profile, bloomDuration: 30 } });
  stub.state.dropCreateResponse = true;
  assert.equal((await api("POST", `aiden/recipes/${id}/send`, {})).status, 409);
  const l = await list(), m = l.profiles.find((p) => p.name === "Lost Cup");
  assert.deepEqual([m.twin, m.recipe.id, l.gone.some((g) => g.id === id)], [true, id, false]);
  const r = await api("POST", "aiden/import", { items: [{ deviceId: m.deviceId, id: m.id }], brewerId });
  assert.deepEqual([r.body.recipes[0].id, r.body.recipes[0].aidenProfile.createPending ?? null, r.body.recipes[0].aidenProfile.link], [id, null, null]);
  assert.equal((await list()).profiles.find((p) => p.id === m.id).state, "same");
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

// Last: it turns sign-in on.
test("API: two people don't write the same profile at once", async () => {
  const { id, pid } = await onIt("Shared Cup");
  assert.equal((await api("POST", "auth/enable", { username: "pat", password: "a-long-password" })).status, 200);
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const person = () => { let cookie = ""; return async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
    return { status: r.status, body: await r.json() };
  }; };
  const pat = person(), sam = person();
  assert.equal((await pat("POST", "auth/login", { username: "pat", password: "a-long-password" })).status, 200);
  assert.ok((await pat("POST", "users", { name: "Sam", username: "sam", password: "longenough" })).status < 300);
  assert.equal((await sam("POST", "auth/login", { username: "sam", password: "longenough" })).status, 200);
  assert.equal((await sam("PUT", "aiden/account", { email: "pat@example.com", password: "correct horse" })).status, 200);
  const theirs = (await sam("POST", "aiden/import", { items: [{ deviceId: "dev-1", id: pid }], brewerId })).body.recipes[0];
  const mine = (await pat("GET", "recipes")).body.find((r) => r.id === id);
  await pat("PUT", `recipes/${id}/aiden`, { profile: { ...mine.aidenProfile.profile, bloomDuration: 30 } });
  await sam("PUT", `recipes/${theirs.id}/aiden`, { profile: { ...theirs.aidenProfile.profile, bloomDuration: 60 } });
  const both = await Promise.all([pat("POST", `aiden/recipes/${id}/send`, {}), sam("POST", `aiden/recipes/${theirs.id}/send`, {})]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 429]);
  const late = both[0].status === 200 ? [sam, theirs.id] : [pat, id];
  assert.equal((await late[0]("POST", `aiden/recipes/${late[1]}/send`, {})).status, 409, "then the other sees what's there now");
});
