// Fellow Aiden profiles: the recipe ↔ profile round trip, the limits, and the API against a stand-in for
// Fellow's service (tests/fixtures/fellow-stub.mjs) — never the real one.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFellowStub } from "./fixtures/fellow-stub.mjs";

const stub = await startFellowStub();
after(() => stub.close());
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
    assert.deepEqual(r.body.aidenProfile, { profile: (await call("GET", "/api/recipes")).body.find((x) => x.id === recipe.id).aidenProfile.profile, fromRecipe: r.body.aidenProfile.fromRecipe, gen: r.body.aidenProfile.gen });
    assert.equal(r.body.aidenProfile.link, undefined);
    assert.equal(r.body.aidenProfile.deviceProfileId, undefined);

    const copiedId = r.body.id;
    assert.ok(r.body.aidenProfile.gen);
    assert.notEqual(r.body.aidenProfile.gen, JSON.parse(db.prepare("SELECT aidenProfile FROM recipes WHERE id=?").get(recipe.id).aidenProfile).gen);
    stub.state.sameNames = true;
    for (const legacy of [false, true]) {
      const id = legacy ? (await call("POST", "/api/recipes", { ...singleServe, name: "Legacy Cup", brewerId: aiden.id, method: "batch", aiden: { profile } })).body.id : copiedId;
      if (legacy) db.prepare("UPDATE recipes SET aidenProfile=? WHERE id=?").run(JSON.stringify({ profile }), id);
      let release, entered;
      const held = new Promise((resolve) => { entered = resolve; });
      const wait = new Promise((resolve) => { release = resolve; });
      stub.state.holdDevices = () => { entered(); return wait; };
      const sent = call("POST", `/api/aiden/recipes/${id}/send`);
      const count = stub.state.profiles.size;
      try {
        await Promise.race([held, sent.then((reply) => assert.fail(`Send finished before the device list was held (${reply.status}).`))]);
        const during = JSON.parse(db.prepare("SELECT aidenProfile FROM recipes WHERE id=?").get(id).aidenProfile);
        assert.ok(during.gen, "generation stored before Fellow answers");
        const changed = await call("PUT", `/api/recipes/${id}/aiden`, { profile: { ...profile, title: "Edited Cup" } });
        assert.equal(changed.body.aidenProfile.gen, during.gen);
      } finally {
        stub.state.holdDevices = null;
        release();
        await sent;
      }
      const first = await sent;
      assert.equal(first.status, 200, JSON.stringify(first.body));
      const binding = first.body.recipe.aidenProfile;
      assert.equal(binding.profile.title, "Edited Cup");
      assert.equal(binding.stale, true);
      assert.equal(stub.state.profiles.size, count + 1);
      const next = await call("POST", `/api/aiden/recipes/${id}/send`);
      assert.equal(next.body.recipe.aidenProfile.deviceProfileId, binding.deviceProfileId);
      assert.equal(stub.state.profiles.get(binding.deviceProfileId).title, "Edited Cup");
      assert.equal(stub.state.profiles.size, count + 1, "sending again updates the same remote profile");
    }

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
    assert.equal(r.status, 400); assert.match(r.body.error, /isn't a Fellow Aiden/);
    // A recipe moved off its Aiden keeps its profile (removable), but it can't be sent.
    await call("PUT", `/api/recipes/${copy.id}`, { ...A.recipeFromProfile(profile), name: copy.name, brewerId: v60.id, method: "batch" });
    r = await call("POST", `/api/aiden/recipes/${copy.id}/send`);
    assert.equal(r.status, 400); assert.match(r.body.error, /isn't a Fellow Aiden/);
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
    const patches = () => stub.state.requests.filter((q) => q.method === "PATCH").length;
    const p0 = patches();
    r = await call("POST", `/api/aiden/recipes/${fresh.id}/send`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(posts(), before + 1, "one profile on the Aiden, not two");
    assert.equal(patches(), p0, "only the link was missing: shared as it is, the profile not written again");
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
    assert.equal(r.status, 409, JSON.stringify(r.body)); assert.match(r.body.error, /removed or replaced while it was being sent/);
    assert.equal((await call("GET", "/api/recipes")).body.find((x) => x.id === fresh.id).aidenProfile, null, "not put back");

    // Removed and made again while the old one was being sent: the new profile isn't given the old one's Aiden or link.
    await call("PUT", `/api/recipes/${fresh.id}/aiden`, { profile: { ...profile, title: "Retry cup" } });
    stub.state.holdShare = new Promise((ok) => { release = ok; });
    const again = call("POST", `/api/aiden/recipes/${fresh.id}/send`).catch((e) => e);
    await new Promise((ok) => setTimeout(ok, 150));
    await call("PUT", `/api/recipes/${fresh.id}/aiden`, { profile: null });
    await call("PUT", `/api/recipes/${fresh.id}/aiden`, { profile: { ...profile, title: "Retry cup 2" } });
    release(); stub.state.holdShare = null;
    r = await again;
    assert.equal(r.status, 409, JSON.stringify(r.body)); assert.match(r.body.error, /removed or replaced/);
    const remade = (await call("GET", "/api/recipes")).body.find((x) => x.id === fresh.id).aidenProfile;
    assert.deepEqual([remade.profile.title, remade.link ?? null, remade.deviceProfileId ?? null, remade.linkPending ?? null], ["Retry cup 2", null, null, null]);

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
    // Its Aiden gone, with one other left: asked, not sent to the other one silently.
    await call("PUT", `/api/recipes/${two.id}/aiden`, { profile: { ...profile, title: "Two Aidens", bloomDuration: 45 } });
    const n1 = posts();
    r = await call("POST", `/api/aiden/recipes/${two.id}/send`);
    assert.equal(r.status, 409, JSON.stringify(r.body)); assert.deepEqual(r.body.devices.map((d) => d.name), ["Kitchen Aiden"]);
    assert.equal(posts(), n1, "nothing sent");
    r = await call("POST", `/api/aiden/recipes/${two.id}/send`, { deviceId: "dev-1" });
    assert.equal(r.status, 200, JSON.stringify(r.body));

    // Fellow wrote the profile but did not return the id. A normal retry must never write another copy.
    const uncertain = (await call("POST", "/api/recipes", { ...singleServe, name: "Uncertain Cup", brewerId: aiden.id, method: "batch", aiden: { profile: { ...profile, title: "Uncertain Cup" } } })).body;
    const uncertainUrl = `/api/aiden/recipes/${uncertain.id}/send`;
    const beforeCreate = posts();
    stub.state.dropCreateResponse = true;
    r = await call("POST", uncertainUrl);
    assert.equal(r.status, 409);
    assert.equal(r.body.recipe.aidenProfile.createPending.deviceId, "dev-1");
    assert.equal(posts(), beforeCreate + 1);
    assert.equal((await call("POST", uncertainUrl)).status, 409);
    assert.equal(posts(), beforeCreate + 1, "no second remote creation");
    for (const [id, item] of stub.state.profiles) if (item.title === "Uncertain Cup") stub.state.profiles.delete(id);
    r = await call("POST", uncertainUrl, { retryCreate: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.recipe.aidenProfile.createPending, undefined);
    assert.equal(posts(), beforeCreate + 2);

    // Not in exports or backups; disconnecting removes it.
    assert.ok(!JSON.stringify((await call("GET", "/api/export")).body).includes("correct horse"));
    let releaseConnection, startedConnection;
    const waiting = new Promise((resolve) => { startedConnection = resolve; });
    const paused = new Promise((resolve) => { releaseConnection = resolve; });
    stub.state.holdDevices = () => { startedConnection(); return paused; };
    const late = call("PUT", "/api/aiden/account", { email: "pat@example.com", password: "correct horse" });
    try {
      await Promise.race([waiting, late.then((response) => assert.fail(`Connect finished early: ${response.status}`))]);
      await call("DELETE", "/api/aiden/account");
    } finally {
      stub.state.holdDevices = null;
      releaseConnection();
    }
    assert.equal((await late).status, 409);
    assert.equal(secrets().fellowUsers, undefined);
  } finally { server.close(); db.close(); }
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

test("what the Aiden can't keep is said: a wait before the first pour, gaps a few seconds uneven; extra pulse temperatures are checked", () => {
  // The first pour is more than half the water, so it's a pulse, not a bloom.
  const pours = (starts) => ({ name: "Timed", doseG: 20, waterG: 320, tempC: 94, steps: starts.map((at, i) => ({ atSec: at, label: `Pour ${i + 1}`, targetWaterG: i === starts.length - 1 ? 320 : 170 + Math.round(150 * i / (starts.length - 1)) })) });
  const delayed = A.aidenFromRecipe(pours([45, 75, 105])).notes;
  assert.ok(delayed.some((n) => /first pour is at 0:45/.test(n)), delayed.join(" | "));
  const lateBloom = A.aidenFromRecipe({ ...singleServe, steps: singleServe.steps.map((s) => ({ ...s, atSec: s.atSec + 45 })) });
  assert.equal(lateBloom.profile.bloomDuration, 45);
  assert.ok(lateBloom.notes.some((n) => /first pour is at 0:45.*starts its bloom/.test(n)));
  assert.ok(A.aidenFromRecipe(pours([0, 0])).notes.some((n) => /pulses start together/.test(n)));
  const untimed = A.aidenFromRecipe(pours([0, null, 90]));
  assert.equal(untimed.profile.ssPulsesInterval, 25);
  assert.ok(untimed.notes.some((n) => /no start time.*default interval/.test(n)));
  const uneven = A.aidenFromRecipe(pours([0, 30, 60, 93])).notes;
  assert.ok(uneven.some((n) => /30 s, 30 s, 33 s apart/.test(n)), uneven.join(" | "));
  assert.deepEqual(A.aidenFromRecipe(pours([0, 30, 60])).notes.filter((n) => !/pulses equal/.test(n)), [], "evenly spaced, from the start: only the uneven amounts are said");
  // The assistant's profile: a temperature beyond the pulses is still checked (refused when out of range, not trimmed unseen).
  const p = A.profileFromRecipe(singleServe);
  const extra = A.checkAidenProfile({ ...p, ssPulseTemperatures: [...p.ssPulseTemperatures, 120] }, "X");
  assert.equal(extra.profile, null); assert.match(extra.problem, /single-serve pulse temperature \(120\)/);
  const fine = A.checkAidenProfile({ ...p, ssPulseTemperatures: [...p.ssPulseTemperatures, 93] }, "X");
  assert.equal(fine.profile.ssPulseTemperatures.length, p.ssPulsesNumber, "a good extra is trimmed to the pulses");
});

test("items import: a recipe whose Aiden profile can't be taken here is saved without it, and the result says why; other errors still fail it", async () => {
  const { runImport } = await import("../dist/shared/items.js");
  const profile = A.profileFromRecipe(singleServe);
  const item = { kind: "recipes", label: "R", item: { id: 5, name: "R", brewerId: null, doseG: 20, waterG: 320, steps: [], aiden: { profile } }, existingId: null };
  const plan = (brewerId) => [{ kind: "gear", label: "Aiden", item: { id: "g1", name: "Aiden", type: "brewer" }, existingId: "g9" }, { ...item, item: { ...item.item, brewerId } }];
  const calls = [];
  const callWith = (err) => async (method, url, body) => {
    calls.push(body);
    if (body.aiden) throw Object.assign(new Error(err.error), { body: err });
    return { id: 77 };
  };
  const recipeOnly = await runImport([item], new Set(), callWith({}));
  assert.deepEqual(recipeOnly.map((o) => [o.ok, o.note]), [[true, "saved without its Aiden settings (the brewer wasn't imported or matched)"]]);
  assert.equal(calls.at(-1).aiden, undefined);
  let out = await runImport(plan("g1"), new Set(), callWith({ error: "This recipe's brewer doesn't take Aiden profiles.", field: "aiden" }));
  assert.deepEqual(out.map((o) => [o.ok, o.note]), [[true, "saved without its Aiden settings (This recipe's brewer doesn't take Aiden profiles)"]]);
  assert.equal(calls.at(-1).aiden, undefined);
  out = await runImport(plan("g1"), new Set(), callWith({ error: "Name is required" }));
  assert.deepEqual(out.map((o) => [o.ok, o.error]), [[false, "Name is required"]], "not the profile's problem: the recipe isn't saved without it");
});

test("API: a profile changed for one brew keeps the usual one, a kept trial makes it the recipe's, and trials follow what the Aiden ran", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-aiden-trial-"));
  const db = openDb(path.join(dir, "t.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  try {
    const aiden = (await call("POST", "/api/gear/from-catalog", { catalogId: "fellow-aiden" })).body;
    const recipe = (await call("POST", "/api/recipes", { ...singleServe, name: "Trial Cup", brewerId: aiden.id, method: "pourover" })).body;
    const usual = { ...A.profileFromRecipe({ ...singleServe, name: "Trial Cup" }), bloomTemperature: 96, ssPulseTemperatures: [94, 92] };
    const fp = A.recipeFingerprint(recipe);
    assert.equal(usual.ssPulsesNumber, 2);
    const put = (profile, more = {}) => call("PUT", `/api/recipes/${recipe.id}/aiden`, { profile, fromRecipe: fp, ...more });
    const now = async () => (await call("GET", "/api/recipes")).body.find((r) => r.id === recipe.id);
    await put(usual);
    const hot = A.programFor(usual, "ss", { tempC: 96 });
    assert.deepEqual((await put(hot, { oneOff: usual })).body.aidenProfile.oneOff, usual);
    assert.equal((await put(hot, { oneOff: { ...usual, ratio: 3 } })).status, 400, "checked like any profile");
    assert.deepEqual((await call("POST", `/api/recipes/${recipe.id}/copy`)).body.aidenProfile.profile, usual, "a copy takes the usual one");
    assert.equal((await put(usual, { oneOff: usual })).body.aidenProfile.oneOff, undefined, "back to the usual: nothing to put back");
    await put(hot, { oneOff: usual });
    assert.equal((await put(hot)).body.aidenProfile.oneOff, undefined, "saved as the recipe's own");

    // A brew at 94, a trial at 96 with every phase moved: it counts, and keeping it makes the tried profile the recipe's.
    const log = (p, o) => call("POST", "/api/brews", { recipeId: recipe.id, brewerId: aiden.id, method: "pourover", doseG: recipe.doseG, waterG: 320, tempC: A.basketTemp(p, "ss"), steps: A.aidenPours(p, 320), ...o });
    const suggest = (id, change) => db.prepare("INSERT OR REPLACE INTO brew_suggestions (brewId, userId, basis, advice, status, createdAt) VALUES (?, 1, 'rules', ?, 'new', '2026-01-01T00:00:00Z')")
      .run(id, JSON.stringify({ basis: "rules", diagnosis: "under", headline: "x", changes: [{ from: null, to: null, text: "Trial", why: "", ...change }] }));
    const first = (await log(usual, { rating: 3, brewedAt: "2026-01-02T08:00:00.000Z" })).body;
    suggest(first.id, { kind: "temp", from: 94, to: 96 });
    await put(hot, { oneOff: usual });
    const trial = (await log(hot, { rating: 4.5, suggestionFrom: first.id, brewedAt: "2026-01-03T08:00:00.000Z" })).body;
    assert.deepEqual(trial.followUp?.changes.map((c) => [c.kind, c.to]), [["temp", 96]], "a ramp's temperature trial can be judged");
    assert.equal((await call("POST", `/api/brews/${trial.id}/follow-up/keep`, { edits: [{ field: "tempC", from: 94, to: 96 }] })).status, 200);
    let r = await now();
    assert.deepEqual([r.tempC, r.aidenProfile.oneOff, r.aidenProfile.profile.ssPulseTemperatures], [96, undefined, [96, 94]]);
    assert.equal(A.profileBehind(r, r.aidenProfile), false, "and it isn't called out of date");

    // Pulses: judged by what was poured, with nothing to tick.
    suggest(trial.id, { kind: "technique", pulses: 1, text: "Set the profile to one pulse instead of 2." });
    const one = A.programFor(hot, "ss", { pulses: 1 });
    const same = (await log(hot, { rating: 5, suggestionFrom: trial.id, techniqueTried: true, brewedAt: "2026-01-04T08:00:00.000Z" })).body;
    assert.equal(same.followUp, null, "the same two pulses: not tried, whatever was ticked");
    const pulsed = (await log(one, { rating: 5, suggestionFrom: trial.id, brewedAt: "2026-01-05T08:00:00.000Z" })).body;
    assert.deepEqual(pulsed.followUp?.changes.map((c) => c.pulses), [1]);

    // The settings that ran are kept with the brew, without anything about the machine; a corrected temperature moves them.
    const ran = (await log(one, { rating: 4, aidenProgram: { ...one, deviceId: "d" }, brewedAt: "2026-01-06T08:00:00.000Z" })).body;
    assert.deepEqual(ran.aidenProgram, one);
    assert.equal((await call("PUT", `/api/brews/${ran.id}`, { rating: 5 })).body.aidenProgram.ssPulsesNumber, 1, "an edit that doesn't send them keeps them");
    assert.equal(A.basketTemp((await call("PUT", `/api/brews/${ran.id}`, { tempC: 90 })).body.aidenProgram, "ss"), 90);
    assert.equal((await log(one, { aidenProgram: { ratio: 99 } })).body.aidenProgram, null, "never a reason to refuse a brew");

    // Kept after the usual settings were put back: the recipe gets the pulses, and has to be sent.
    db.prepare("UPDATE recipes SET aidenProfile=? WHERE id=?").run(JSON.stringify({ ...(await now()).aidenProfile, deviceId: "d", deviceName: "Kitchen", deviceProfileId: "p1", link: "https://brew.link/p/ab12" }), recipe.id);
    assert.equal((await call("POST", `/api/brews/${pulsed.id}/follow-up/keep`, { edits: [{ field: "pulses", from: 2, to: 1 }] })).status, 200);
    r = await now();
    assert.deepEqual([r.aidenProfile.profile.ssPulsesNumber, r.steps.length - 1, r.aidenProfile.stale, r.notes], [1, 1, true, recipe.notes]);
    assert.equal(A.profileBehind(r, r.aidenProfile), false);

    // An older app saves the recipe without its settings: what's on the Aiden isn't the recipe any more.
    const { aidenProfile, ...old } = r;
    db.prepare("UPDATE recipes SET aidenProfile=? WHERE id=?").run(JSON.stringify({ ...aidenProfile, stale: undefined }), recipe.id);
    assert.equal((await call("PUT", `/api/recipes/${recipe.id}`, { ...old, notes: "Only a note" })).body.aidenProfile.stale, undefined);
    assert.equal((await call("PUT", `/api/recipes/${recipe.id}`, { ...old, tempC: 90 })).body.aidenProfile.stale, true);
    // … and a save made from an older reading of the recipe never replaces a newer one.
    const seen = (await now()).updatedAt;
    await new Promise((ok) => setTimeout(ok, 5));
    await call("PUT", `/api/recipes/${recipe.id}`, { ...old, notes: "Newer" });
    for (const url of [`/api/recipes/${recipe.id}`, `/api/recipes/${recipe.id}/aiden`]) {
      const late = await call("PUT", url, { ...old, ifUpdatedAt: seen, profile: aidenProfile.profile, fromRecipe: null });
      assert.deepEqual([late.status, late.body.changed], [409, true], url);
    }
    assert.equal((await now()).notes, "Newer");

    // The same numbers with other settings for the other basket is another recipe; its links and device don't count.
    const twin = { ...singleServe, name: "Twin", brewerId: aiden.id, method: "pourover" }, tp = A.profileFromRecipe(twin);
    assert.equal((await call("POST", "/api/recipes", { ...twin, aiden: { profile: tp } })).status, 200);
    assert.equal((await call("POST", "/api/recipes", { ...twin, aiden: { profile: tp, link: "https://brew.link/p/zz99" } })).status, 409);
    assert.equal((await call("POST", "/api/recipes", { ...twin, aiden: { profile: A.programFor(tp, "batch", { pulses: 5 }) } })).status, 200);

    // Exports: the settings, never which Aiden; a restored recipe has to be sent again (older exports too).
    db.prepare("UPDATE recipes SET aidenProfile=? WHERE id=?").run(JSON.stringify({ profile: hot, oneOff: usual, link: "https://brew.link/p/ab12", deviceId: "secret-device", deviceName: "Kitchen Aiden", deviceProfileId: "p1" }), recipe.id);
    for (const url of ["/api/export", "/api/export/mine"]) {
      const text = JSON.stringify((await call("GET", url)).body);
      assert.doesNotMatch(text, /secret-device|Kitchen Aiden|deviceProfileId/, url);
    }
    const ex = (await call("GET", "/api/export")).body;
    ex.recipes = ex.recipes.map((x) => (x.id === recipe.id ? { ...x, aidenProfile: (db.prepare("SELECT aidenProfile FROM recipes WHERE id=?").get(recipe.id)).aidenProfile } : x));
    const db2 = openDb(path.join(dir, "r.db")), s2 = await new Promise((ok) => { const s = createApp(db2).app.listen(0, "127.0.0.1", () => ok(s)); });
    try {
      const res = await fetch(`http://127.0.0.1:${s2.address().port}/api/setup/restore`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ex) });
      assert.equal(res.status, 200, await res.clone().text());
      const back = JSON.parse(db2.prepare("SELECT aidenProfile FROM recipes WHERE id=?").get(recipe.id).aidenProfile);
      assert.deepEqual([back.profile, back.oneOff, back.deviceId, back.deviceProfileId, back.link], [usual, undefined, undefined, undefined, null]);
    } finally { s2.close(); db2.close(); }
  } finally { server.close(); db.close(); }
});

test("API: a recipe changed while it's being sent: the brew runs what was sent, and the recipe says it changed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-aiden-race-"));
  const db = openDb(path.join(dir, "t.db"));
  const server = await new Promise((r) => { const s = createApp(db).app.listen(0, "127.0.0.1", () => r(s)); });
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  try {
    const aiden = (await call("POST", "/api/gear/from-catalog", { catalogId: "fellow-aiden" })).body;
    assert.equal((await call("PUT", "/api/aiden/account", { email: "pat@example.com", password: "correct horse" })).status, 200);
    const p = A.profileFromRecipe({ ...singleServe, name: "Race" }), other = A.programFor(p, "ss", { tempC: 90 });
    const recipe = (await call("POST", "/api/recipes", { ...singleServe, name: "Race", brewerId: aiden.id, method: "pourover", aiden: { profile: p } })).body, url = `/api/recipes/${recipe.id}`;
    let go;
    stub.state.holdShare = new Promise((ok) => { go = ok; });
    const sending = call("POST", `/api/aiden${url.slice(4)}/send`, { expect: p });
    for (let i = 0; i < 200 && !stub.state.requests.at(-1)?.path.endsWith("/share"); i++) await new Promise((ok) => setTimeout(ok, 10));
    await call("PUT", `${url}/aiden`, { profile: other, fromRecipe: null });
    go(); stub.state.holdShare = null;
    const out = await sending;
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.deepEqual([out.body.sent, out.body.recipe.aidenProfile.profile, out.body.recipe.aidenProfile.stale], [p, other, true]);
    // Changed since it was looked at: refused before anything goes out.
    const before = stub.state.requests.length, late = await call("POST", `/api/aiden${url.slice(4)}/send`, { expect: p });
    assert.deepEqual([late.status, late.body.changed, stub.state.requests.length], [409, true, before]);
  } finally { stub.state.holdShare = null; server.close(); db.close(); }
});

test("a restore keeps a brewer's \"none\" for brew profiles; only gear from an export without the field is filled from the library", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-aiden-restore-"));
  const db = openDb(path.join(dir, "r.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const t = "2026-01-01T00:00:00.000Z";
    const g = (id, extra) => ({ id, name: id, type: "brewer", catalogId: "fellow-aiden", defaultMethod: "batch", ownerId: 1, createdAt: t, updatedAt: t, ...extra });
    const ex = { app: "brewlab", gear_items: [g("chose-none", { profiles: null }), g("old-export", {})], users: [{ id: 1, name: "Admin" }] };
    const r = await fetch(`${base}/api/setup/restore`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ex) });
    assert.equal(r.status, 200, await r.text());
    const rows = Object.fromEntries(db.prepare("SELECT id, profiles FROM gear_items").all().map((x) => [x.id, x.profiles]));
    assert.deepEqual(rows, { "chose-none": null, "old-export": "aiden" });
  } finally { server.close(); db.close(); }
});

test("API: library recipes for an Aiden are saved as it brews them, and amounts it can't take are neither saved with settings nor sent", async () => {
  const { app } = createApp(openDb(path.join(tmp, "library.db")));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  try {
    const aiden = (await call("POST", "/gear/from-catalog", { catalogId: "fellow-aiden" })).body;
    const made = (await call("POST", "/recipes/from-templates", { items: ["aiden-batch", "aiden-single-serve"].map((id) => ({ id, brewerId: aiden.id })) })).body.created;
    assert.equal(made.length, 2);
    for (const r of made) {
      assert.deepEqual(A.aidenProblems(r.aidenProfile.profile), []);
      assert.equal(A.profileBehind(r, r.aidenProfile), false, "the recipe and its settings say the same");
    }
    const listed = (await call("GET", "/setup/templates")).body.find((x) => x.id === "aiden-batch"), batch = made.find((r) => r.name === listed.name);
    assert.deepEqual([listed.doseG, listed.waterG], [batch.doseG, batch.waterG], "the picker shows the amounts it saves");

    const big = { name: "Too much", brewerId: aiden.id, method: "batch", doseG: 93.8, waterG: 1500, tempC: 94, steps: [] };
    const profile = A.profileFromRecipe(big);
    const no = await call("POST", "/recipes", { ...big, aiden: { profile } });
    assert.equal(no.status, 400); assert.equal(no.body.field, "aiden"); assert.match(no.body.error, /82\.5 g/);
    // Saved without them (an older client), then given a profile: not sent.
    const old = (await call("POST", "/recipes", big)).body;
    await call("PUT", `/recipes/${old.id}/aiden`, { profile, fromRecipe: null });
    const before = stub.state.requests.length, send = await call("POST", `/aiden/recipes/${old.id}/send`);
    assert.equal(send.status, 400); assert.match(send.body.error, /82\.5 g/); assert.equal(stub.state.requests.length, before, "nothing goes out");
  } finally { server.closeAllConnections(); server.close(); }
});
