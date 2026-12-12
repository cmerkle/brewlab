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

    // Not in exports or backups; disconnecting removes it.
    assert.ok(!JSON.stringify((await call("GET", "/api/export")).body).includes("correct horse"));
    await call("DELETE", "/api/aiden/account");
    assert.equal(secrets().fellowUsers, undefined);
  } finally { server.close(); db.close(); await stub.close(); }
});
