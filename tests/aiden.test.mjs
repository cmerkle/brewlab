// Fellow Aiden profiles: the recipe ↔ profile round trip, the limits, and the API against a stand-in for
// Fellow's service (tests/fixtures/fellow-stub.mjs) — never the real one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFellowStub } from "./fixtures/fellow-stub.mjs";

const stub = await startFellowStub();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-aiden-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.FELLOW_API_URL = stub.url;
const A = await import("../dist/shared/aiden.js");
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { SECRETS_FILE } = await import("../dist/server/secrets.js");
const { blocked } = await import("../dist/server/demo.js");

const singleServe = {
  name: "Aiden Single–Serve “House” café", doseG: 20, waterG: 320, tempC: 94,
  steps: [{ atSec: 0, label: "Bloom to 60g", targetWaterG: 60 }, { atSec: 45, label: "Pulse to 190g", targetWaterG: 190 }, { atSec: 90, label: "Pulse to 320g", targetWaterG: 320 }],
};

test("a recipe becomes a profile on the Aiden's own steps and limits", () => {
  const p = A.profileFromRecipe(singleServe);
  assert.deepEqual(A.aidenProblems(p), []);
  assert.equal(p.title, "Aiden Single-Serve House cafe", "accents, curly quotes and dashes made plain");
  assert.deepEqual([p.ratio, p.bloomEnabled, p.bloomRatio, p.bloomDuration, p.bloomTemperature], [16, true, 3, 45, 94]);
  assert.deepEqual([p.ssPulsesNumber, p.ssPulsesInterval, p.ssPulseTemperatures], [2, 45, [94, 94]]);
  assert.deepEqual([p.batchPulsesNumber, p.batchPulseTemperatures.length], [2, 2]);
  // Out-of-range numbers snap onto the limits; no steps → a default bloom and two pulses.
  const odd = A.profileFromRecipe({ name: "x".repeat(80), doseG: 10, waterG: 260, tempC: 101.3, steps: [] });
  assert.deepEqual(A.aidenProblems(odd), []);
  assert.deepEqual([odd.title.length, odd.ratio, odd.bloomTemperature, odd.ssPulsesNumber], [50, 20, 99, 2]);
});

test("the limits are checked, in words", () => {
  const p = A.profileFromRecipe(singleServe);
  assert.match(A.aidenProblems({ ...p, ratio: 13.7 })[0], /Ratio/);
  assert.match(A.aidenProblems({ ...p, title: "Café ☕" })[0], /title/);
  assert.match(A.aidenProblems({ ...p, ssPulseTemperatures: [94] })[0], /one temperature per pulse/);
  assert.match(A.aidenProblems({ ...p, bloomTemperature: 99.2 })[0], /Bloom temperature/);
  assert.deepEqual(A.resizeTemps([90, 92], 4, 94), [90, 92, 92, 92]);
  assert.deepEqual(A.resizeTemps([], 2, 94), [94, 94]);
});

test("a profile becomes a recipe whose steps end at the full water", () => {
  const p = A.profileFromRecipe(singleServe);
  const r = A.recipeFromProfile(p, 20);
  assert.deepEqual([r.doseG, r.waterG, r.tempC], [20, 320, 94]);
  assert.deepEqual(r.steps.map((s) => [s.atSec, s.targetWaterG]), [[0, 60], [45, 190], [90, 320]]);
  assert.equal(A.brewLinkId("https://brew.link/p/ws98"), "ws98");
  assert.equal(A.brewLinkId("ws98"), "ws98");
  assert.equal(A.brewLinkId("https://example.com/p/ws98"), null);
  assert.match(A.aidenProfileText(p), /Ratio 1:16\nBloom: 3× coffee, 45 s, 94°C/);
});

test("only pours become pulses: cues are left out and said; values moved to fit are said", () => {
  // Bloom, one pour, a stir and a Finish cue: one pulse after the bloom (not three, 60 s apart).
  const r = { name: "Stir and finish", doseG: 20, waterG: 320, tempC: 94, steps: [
    { atSec: 0, label: "Bloom to 40g", targetWaterG: 40 }, { atSec: 45, label: "Pour to 320g", targetWaterG: 320 },
    { atSec: 65, label: "Stir", targetWaterG: null }, { atSec: 180, label: "Finish", targetWaterG: null }] };
  const { profile: p, notes } = A.aidenFromRecipe(r);
  assert.deepEqual([p.bloomEnabled, p.bloomRatio, p.bloomDuration, p.ssPulsesNumber], [true, 2, 45, 1]);
  assert.ok(notes.some((n) => /Left out.*Stir at 1:05, Finish at 3:00/.test(n)), notes.join(" | "));
  // A prep cue before the bloom isn't the bloom.
  const prep = A.aidenFromRecipe({ ...r, steps: [{ atSec: 0, label: "Rinse the filter", targetWaterG: null }, ...r.steps.map((s) => ({ ...s, atSec: s.atSec + 10 }))] }).profile;
  assert.deepEqual([prep.bloomEnabled, prep.bloomDuration, prep.ssPulsesNumber], [true, 45, 1]);
  // A step holding the same water (a wait at 320 g) is a cue too.
  assert.equal(A.aidenFromRecipe({ ...r, steps: [...r.steps.slice(0, 2), { atSec: 90, label: "Hold", targetWaterG: 320 }] }).profile.ssPulsesNumber, 1);
  // Moved to fit: said.
  const hot = A.aidenFromRecipe({ ...singleServe, waterG: 304, tempC: 100 }).notes;
  assert.ok(hot.some((n) => /Temperature 100°C → 99°C/.test(n)), hot.join(" | "));
  assert.ok(hot.some((n) => /Ratio 1:15.2 → 1:15/.test(n)), hot.join(" | "));
  assert.deepEqual(A.aidenFromRecipe(singleServe).notes, [], "nothing to say for a recipe that fits");
  // Renaming a step to (or from) a bloom changes what the profile is made from.
  assert.notEqual(A.recipeFingerprint(r), A.recipeFingerprint({ ...r, steps: r.steps.map((s, i) => (i === 0 ? { ...s, label: "First pour" } : s)) }));
});

test("profiles from outside are read strictly: types as they are, only hot profiles; pulses 1 s apart; pulses off still brew at a temperature", () => {
  const p = A.profileFromRecipe(singleServe);
  assert.equal(A.readAidenProfile(p).problem, null);
  assert.match(A.readAidenProfile({ ...p, profileType: 7 }).problem, /can't take \(type 7/);
  assert.match(A.readAidenProfile({ ...p, bloomEnabled: "false" }).problem, /bloomEnabled must be true or false/);
  const { ssPulsesEnabled: _x, ...noSwitch } = p;
  assert.match(A.readAidenProfile(noSwitch).problem, /ssPulsesEnabled/);
  assert.match(A.readAidenProfile({ ...p, ratio: "16" }).problem, /ratio must be a number/);
  const { profileType: _t, ...noType } = p;
  assert.match(A.readAidenProfile(noType).problem, /not stated/);
  assert.equal(A.checkAidenProfile(noType, "x").problem, null, "the assistant may leave the type out (a hot one)");
  assert.match(A.checkAidenProfile({ ...p, bloomEnabled: "true" }, "x").problem, /bloomEnabled/);
  assert.deepEqual(A.aidenProblems({ ...p, ssPulsesInterval: 1, batchPulsesInterval: 1 }), [], "Fellow documents 1 s");
  const off = { ...p, ssPulsesEnabled: false, ssPulseTemperatures: [92, 92] };
  assert.equal(A.basketTemp(off, "ss"), 92);
  assert.match(A.aidenProfileText(off), /Single-serve: pulses off, brews at 92°C/);
  // The import follows the basket asked for.
  const batch = A.recipeFromProfile({ ...p, batchPulsesNumber: 4, batchPulsesInterval: 30, batchPulseTemperatures: [94, 94, 94, 94] }, 60, "batch");
  assert.deepEqual(batch.steps.map((s) => [s.atSec, s.targetWaterG]), [[0, 180], [45, 375], [75, 570], [105, 765], [135, 960]]);
  assert.deepEqual(A.recipeFromProfile(off, 20, "ss").steps.map((s) => [s.label, s.detail]), [["Bloom to 60g", "94°C for 45s"], ["Pour to 320g", "92°C"]]);
});

test("the demo blocks only what calls Fellow", () => {
  assert.ok(blocked("POST", "/api/aiden/recipes/3/send"));
  assert.ok(blocked("PUT", "/api/aiden/account"));
  assert.ok(blocked("GET", "/api/aiden/shared"));
  assert.ok(!blocked("PUT", "/api/recipes/3/aiden"), "saving a profile is local");
});

test("API: gear marks the Aiden, a recipe's profile goes to the Aiden as a brew.link, links import back", async () => {
  const db = openDb(path.join(tmp, "brewlab.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  const secrets = () => (fs.existsSync(SECRETS_FILE) ? JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")) : {});
  try {
    // The library's Aiden takes Aiden profiles; a save that leaves the field out keeps it; custom brewers can choose it.
    const aiden = (await call("POST", "/api/gear/from-catalog", { catalogId: "fellow-aiden" })).body;
    assert.equal(aiden.profiles, "aiden");
    const kept = (await call("PUT", `/api/gear/${aiden.id}`, { name: aiden.name, type: "brewer", defaultMethod: "batch", category: "batch-brewer" })).body;
    assert.equal(kept.profiles, "aiden", "an older client's save doesn't clear it");
    const custom = await call("POST", "/api/gear", { name: "Garage Aiden", type: "brewer", defaultMethod: "batch", profiles: "aiden" });
    assert.equal(custom.body.profiles, "aiden");
    assert.equal((await call("POST", "/api/gear", { name: "Bad", type: "brewer", defaultMethod: "batch", profiles: "nope" })).status, 400);
    assert.equal((await call("POST", `/api/gear/${custom.body.id}/library-entry`, {})).body.json.includes('"profiles": "aiden"'), true, "suggesting it to the library keeps the field");

    const recipe = (await call("POST", "/api/recipes", { ...singleServe, name: "Holiday Blend", brewerId: aiden.id, method: "batch" })).body;
    const profile = A.profileFromRecipe({ ...singleServe, name: "Holiday Blend" });

    // Saving the profile is local; sending needs a Fellow account.
    let r = await call("PUT", `/api/recipes/${recipe.id}/aiden`, { profile: { ...profile, ratio: 13 } });
    assert.equal(r.status, 400); assert.match(r.body.error, /Ratio/);
    r = await call("PUT", `/api/recipes/${recipe.id}/aiden`, { profile, fromRecipe: A.recipeFingerprint(singleServe) });
    assert.equal(r.status, 200); assert.equal(r.body.aidenProfile.profile.title, "Holiday Blend");
    assert.equal((await call("GET", "/api/aiden/account")).body.connected, false);
    r = await call("POST", `/api/aiden/recipes/${recipe.id}/send`);
    assert.equal(r.status, 400); assert.match(r.body.error, /Connect your Fellow account/);

    // Connecting tries the email and password first; a wrong one isn't kept.
    r = await call("PUT", "/api/aiden/account", { email: "pat@example.com", password: "wrong" });
    assert.equal(r.status, 400); assert.match(r.body.error, /didn't accept/);
    assert.equal(secrets().fellowUsers, undefined);
    r = await call("PUT", "/api/aiden/account", { email: "pat@example.com", password: "correct horse" });
    assert.equal(r.status, 200); assert.deepEqual(r.body.devices, [{ id: "dev-1", name: "Kitchen Aiden" }]);
    assert.deepEqual(secrets().fellowUsers, { 1: { email: "pat@example.com", password: "correct horse" } });
    assert.equal(fs.statSync(SECRETS_FILE).mode & 0o777, 0o600, "only the app can read it");
    const acct = await call("GET", "/api/aiden/account");
    assert.deepEqual(acct.body, { connected: true, email: "pat@example.com" });
    assert.ok(!JSON.stringify(acct.body).includes("correct horse"), "the password never comes back");

    // Send: saved on the Aiden, shared, the link kept on the recipe.
    r = await call("POST", `/api/aiden/recipes/${recipe.id}/send`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.deviceName, "Kitchen Aiden");
    assert.equal(r.body.recipe.aidenProfile.link, "https://brew.link/p/s1x");
    assert.equal(r.body.recipe.aidenProfile.deviceProfileId, "p0");
    assert.deepEqual(stub.state.profiles.get("p0"), profile, "exactly the profile's own fields");
    assert.ok(stub.state.requests.every((q) => !q.ua?.includes("CFNetwork")), "Brewlab says who it is");

    // A changed profile is marked until sent again, which updates the same Aiden profile (no duplicate).
    r = await call("PUT", `/api/recipes/${recipe.id}/aiden`, { profile: { ...profile, bloomDuration: 40 } });
    assert.equal(r.body.aidenProfile.stale, true);
    assert.equal(r.body.aidenProfile.link, "https://brew.link/p/s1x", "the old link stays until the new one exists");
    stub.state.expireTokens = true; // and the sign-in has expired meanwhile
    r = await call("POST", `/api/aiden/recipes/${recipe.id}/send`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(stub.state.profiles.size, 1, "updated, not added");
    assert.equal(stub.state.profiles.get("p0").bloomDuration, 40);
    assert.equal(r.body.recipe.aidenProfile.link, "https://brew.link/p/s2x");
    assert.equal(r.body.recipe.aidenProfile.stale, undefined);

    // Deleted on the Aiden since: sent again as a new one.
    stub.state.profiles.delete("p0");
    r = await call("POST", `/api/aiden/recipes/${recipe.id}/send`);
    assert.equal(r.body.recipe.aidenProfile.deviceProfileId, "p1");

    // Only a brew.link address is kept from Fellow's answer: anything else is refused, and the old link stays.
    for (const odd of ["https://evil.example/p/ab12", "https://brew.link.evil.example/p/ab12", "javascript:alert(1)"]) {
      stub.state.shareLink = odd;
      r = await call("POST", `/api/aiden/recipes/${recipe.id}/send`);
      assert.equal(r.status, 502, odd);
      assert.match(r.body.error, /making a brew\.link/);
    }
    stub.state.shareLink = "https://www.brew.link/p/ab12";
    r = await call("POST", `/api/aiden/recipes/${recipe.id}/send`);
    assert.equal(r.body.recipe.aidenProfile.link, "https://brew.link/p/ab12", "written the one way");
    stub.state.shareLink = null;

    // Copy recipe: the profile's settings come too; the link and the Aiden it was saved on don't.
    r = await call("POST", `/api/recipes/${recipe.id}/copy`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.aidenProfile, { profile: (await call("GET", "/api/recipes")).body.find((x) => x.id === recipe.id).aidenProfile.profile, fromRecipe: r.body.aidenProfile.fromRecipe });
    assert.equal(r.body.aidenProfile.link, undefined);
    assert.equal(r.body.aidenProfile.deviceProfileId, undefined);

    // Import: a brew.link reads back as a profile (Fellow's own fields only).
    r = await call("GET", `/api/aiden/shared?link=${encodeURIComponent("https://brew.link/p/s2x")}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.profile.bloomDuration, 40);
    assert.equal(r.body.profile.id, undefined);
    assert.equal(r.body.link, "https://brew.link/p/s2x");
    assert.equal((await call("GET", "/api/aiden/shared?link=nope!")).status, 400);
    assert.equal((await call("GET", "/api/aiden/shared?link=zz99")).status, 404);
    const copy = (await call("POST", "/api/recipes", { ...A.recipeFromProfile(r.body.profile), brewerId: aiden.id, method: "batch" })).body;
    const saved = (await call("PUT", `/api/recipes/${copy.id}/aiden`, { profile: r.body.profile, link: r.body.link })).body;
    assert.equal(saved.aidenProfile.link, "https://brew.link/p/s2x", "an imported recipe keeps the link it came from");
    assert.equal((await call("PUT", `/api/recipes/${copy.id}/aiden`, { profile: r.body.profile, link: "https://evil.example/p/x" })).body.aidenProfile.link, "https://brew.link/p/s2x");

    // A profile only for a recipe whose brewer takes them (removing one always works).
    const v60 = (await call("POST", "/api/gear", { name: "Cone", type: "brewer", defaultMethod: "pourover" })).body;
    const pour = (await call("POST", "/api/recipes", { ...singleServe, name: "Cone cup", brewerId: v60.id, method: "pourover" })).body;
    r = await call("PUT", `/api/recipes/${pour.id}/aiden`, { profile });
    assert.equal(r.status, 400); assert.match(r.body.error, /doesn't take Aiden profiles/);
    // A recipe moved off its Aiden keeps its profile (removable), but it can't be sent.
    await call("PUT", `/api/recipes/${copy.id}`, { ...A.recipeFromProfile(profile), name: copy.name, brewerId: v60.id, method: "batch" });
    r = await call("POST", `/api/aiden/recipes/${copy.id}/send`);
    assert.equal(r.status, 400); assert.match(r.body.error, /doesn't take Aiden profiles/);
    assert.equal((await call("PUT", `/api/recipes/${copy.id}/aiden`, { profile: null })).body.aidenProfile, null);

    // A recipe and its profile are saved together, or not at all.
    const bad = await call("POST", "/api/recipes", { ...singleServe, name: "With a bad profile", brewerId: aiden.id, method: "batch", aiden: { profile: { ...profile, ratio: 30 } } });
    assert.equal(bad.status, 400);
    assert.ok(!(await call("GET", "/api/recipes")).body.some((x) => x.name === "With a bad profile"), "no recipe without its profile");
    const both = await call("POST", "/api/recipes", { ...singleServe, name: "With its profile", brewerId: aiden.id, method: "batch", aiden: { profile, link: "https://brew.link/p/s2x" } });
    assert.equal(both.status, 200, JSON.stringify(both.body));
    assert.deepEqual([both.body.aidenProfile.profile.ratio, both.body.aidenProfile.link], [16, "https://brew.link/p/s2x"]);
    const put = await call("PUT", `/api/recipes/${both.body.id}`, { ...singleServe, name: "With its profile", brewerId: aiden.id, method: "batch", aiden: null });
    assert.equal(put.body.aidenProfile, null, "removed in the same save");

    // A brew.link of a kind Brewlab can't take (a cold brew's type), or with switches that aren't true/false, is refused.
    stub.state.sharedRaw.set("cold1", { ...profile, profileType: 7, bloomEnabled: "false" });
    r = await call("GET", "/api/aiden/shared?link=cold1");
    assert.equal(r.status, 422); assert.match(r.body.error, /type 7/);

    // The link fails after the profile is on the Aiden: recorded as saved there; sending again only makes the link.
    const fresh = (await call("POST", "/api/recipes", { ...singleServe, name: "Retry cup", brewerId: aiden.id, method: "batch", aiden: { profile: { ...profile, title: "Retry cup" } } })).body;
    const posts = () => stub.state.requests.filter((q) => q.method === "POST" && /\/profiles$/.test(q.path)).length;
    const before = posts();
    stub.state.shareStatus = 500;
    r = await call("POST", `/api/aiden/recipes/${fresh.id}/send`);
    assert.equal(r.status, 502); assert.match(r.body.error, /saved on Kitchen Aiden, but its brew\.link wasn't made/);
    assert.equal(r.body.recipe.aidenProfile.linkPending, true);
    assert.ok(r.body.recipe.aidenProfile.deviceProfileId);
    stub.state.shareStatus = null;
    r = await call("POST", `/api/aiden/recipes/${fresh.id}/send`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(posts(), before + 1, "one profile on the Aiden, not two");
    assert.equal(r.body.recipe.aidenProfile.linkPending, false);
    assert.ok(r.body.recipe.aidenProfile.link);
    assert.equal(r.body.recipe.aidenProfile.deviceName, "Kitchen Aiden");

    // Removed while it was being sent: it stays removed.
    let release; stub.state.holdShare = new Promise((ok) => { release = ok; });
    const sending = call("POST", `/api/aiden/recipes/${fresh.id}/send`).catch((e) => e);
    // Removed while Fellow answers.
    await new Promise((ok) => setTimeout(ok, 150));
    await call("PUT", `/api/recipes/${fresh.id}/aiden`, { profile: null });
    release(); stub.state.holdShare = null;
    r = await sending;
    assert.equal(r.status, 409, JSON.stringify(r.body)); assert.match(r.body.error, /removed while it was being sent/);
    assert.equal((await call("GET", "/api/recipes")).body.find((x) => x.id === fresh.id).aidenProfile, null, "not put back");

    // Several Aidens: the choice is asked for before anything is saved.
    stub.state.devices.push({ id: "dev-2", displayName: "Office Aiden" });
    const two = (await call("POST", "/api/recipes", { ...singleServe, name: "Two Aidens", brewerId: aiden.id, method: "batch", aiden: { profile: { ...profile, title: "Two Aidens" } } })).body;
    const n0 = posts();
    r = await call("POST", `/api/aiden/recipes/${two.id}/send`);
    assert.equal(r.status, 409); assert.deepEqual(r.body.devices.map((d) => d.name), ["Kitchen Aiden", "Office Aiden"]);
    assert.equal(posts(), n0, "nothing sent yet");
    r = await call("POST", `/api/aiden/recipes/${two.id}/send`, { deviceId: "dev-2" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.deviceName, r.body.recipe.aidenProfile.deviceId], ["Office Aiden", "dev-2"]);
    r = await call("POST", `/api/aiden/recipes/${two.id}/send`);
    assert.equal(r.status, 200, "then it goes to the Aiden it's on");
    stub.state.devices.pop();

    // Not in exports or backups; disconnecting removes it.
    assert.ok(!JSON.stringify((await call("GET", "/api/export")).body).includes("correct horse"));
    await call("DELETE", "/api/aiden/account");
    assert.equal(secrets().fellowUsers, undefined);
  } finally { server.close(); db.close(); await stub.close(); }
});

test("items files: gear says it takes Aiden profiles; a recipe's profile travels as settings only, and only with its brewer", async () => {
  const { buildItemsFile, bodyFor, emptyIdMap, FIELDS } = await import("../dist/shared/items.js");
  assert.ok(FIELDS.gear.includes("profiles"));
  const profile = A.profileFromRecipe(singleServe);
  const data = { gear: [{ id: "g1", name: "Aiden", type: "brewer", profiles: "aiden" }], waters: [], bags: [],
    recipes: [{ id: 5, name: "R", brewerId: "g1", doseG: 20, waterG: 320, steps: [], aidenProfile: { profile, link: "https://brew.link/p/ab12", deviceId: "dev-1", deviceProfileId: "p0" } }] };
  const file = buildItemsFile(data, { gear: "all", waters: "all", bags: "all", recipes: "all" }, { personal: false });
  assert.equal(file.gear[0].profiles, "aiden");
  assert.deepEqual(file.recipes[0].aiden, { profile }, "no link, no device ids");
  assert.ok(!JSON.stringify(file).includes("dev-1"));
  const ids = emptyIdMap();
  assert.equal(bodyFor("recipes", file.recipes[0], ids).aiden, undefined, "brewer not imported: no profile");
  ids.gear.set("g1", "g9");
  assert.deepEqual(bodyFor("recipes", file.recipes[0], ids).aiden, { profile });
});
