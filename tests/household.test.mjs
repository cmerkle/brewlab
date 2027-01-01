// Sign-in and the household: off by default (everything is the admin's, like a one-person
// install); once the admin turns it on, everyone signs in and their recipes, brews, Discover and
// settings are their own while gear, the stash and water are shared.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-house-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { hashPassword, checkPassword, resetSigninLimits } = await import("../dist/server/auth.js");

const { app, db } = createApp(openDb(path.join(tmp, "house.db")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

/** A browser: keeps its session cookie; same-origin like the app's own fetches. */
const browser = () => {
  let cookie = "";
  const call = async (method, url, body, headers = {}) => {
    const r = await fetch(BASE + url, {
      method, headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", cookie, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.get("set-cookie");
    if (set) cookie = /Max-Age=0/.test(set) ? "" : set.split(";")[0];
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, body: json, set };
  };
  call.cookie = () => cookie;
  return call;
};
const plain = (method, url, body, headers = {}) =>
  fetch(BASE + url, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

const recipe = (name) => ({ name, doseG: 15, waterG: 250, steps: [] });

test("passwords are scrypt hashes, checked in constant time", async () => {
  const h = await hashPassword("correct horse");
  assert.match(h, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await checkPassword("correct horse", h), true);
  assert.equal(await checkPassword("wrong horse", h), false);
  assert.equal(await checkPassword("anything", null), false);
  assert.notEqual(await hashPassword("correct horse"), h, "salted");
});

test("sign-in starts off: every request is the admin's, like before households", async () => {
  const me = await (await plain("GET", "/api/auth/me")).json();
  assert.equal(me.signin, false);
  assert.deepEqual(me.user, { id: 1, name: "Me", username: null, role: "admin", avatar: null });
  assert.equal((await plain("POST", "/api/recipes", recipe("Morning V60"))).status, 200);
  assert.equal((await plain("GET", "/api/backups")).status, 200);
  // Members need sign-in first; tokens too.
  assert.equal((await plain("POST", "/api/users", { name: "Sam", username: "sam", password: "longenough" })).status, 400);
  assert.equal((await plain("POST", "/api/auth/tokens", { name: "cron" })).status, 400);
});

test("simultaneous enable requests cannot overwrite the first admin password", async () => {
  const isolated = openDb(":memory:");
  const app2 = createApp(isolated).app;
  const server2 = await new Promise((resolve) => { const s = app2.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server2.address().port}`;
  const post = (body) => fetch(`${base}/api/auth/enable`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const results = await Promise.all([post({ username: "first", password: "first-password" }), post({ username: "second", password: "second-password" })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const winner = results[0].status === 200 ? ["first", "first-password"] : ["second", "second-password"];
    const row = isolated.prepare("SELECT username, passwordHash FROM users WHERE id=1").get();
    assert.equal(row.username, winner[0]);
    assert.equal(await checkPassword(winner[1], row.passwordHash), true);
  } finally { server2.close(); isolated.close(); }
});

test("turning off sign-in rechecks whether a person was added during password verification", async () => {
  const isolated = openDb(":memory:");
  const app2 = createApp(isolated).app;
  const server2 = await new Promise((resolve) => { const s = app2.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server2.address().port}`;
  try {
    const enabled = await fetch(`${base}/api/auth/enable`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alex", password: "alex-password" }) });
    const cookie = enabled.headers.get("set-cookie").split(";")[0];
    const prepare = isolated.prepare.bind(isolated);
    let inserted = false;
    isolated.prepare = (sql) => {
      if (!inserted && sql === "SELECT passwordHash, ldapOnly, localDisabled FROM users WHERE id=?") {
        inserted = true;
        queueMicrotask(() => prepare("INSERT INTO users (name, username, role, createdAt, updatedAt) VALUES ('Sam', 'sam', 'member', ?, ?)").run(new Date().toISOString(), new Date().toISOString()));
      }
      return prepare(sql);
    };
    const response = await fetch(`${base}/api/auth/disable`, { method: "POST", headers: { "content-type": "application/json", cookie, "sec-fetch-site": "same-origin" }, body: JSON.stringify({ password: "alex-password" }) });
    assert.equal(response.status, 409);
    assert.equal((await (await fetch(`${base}/api/auth/me`)).json()).signin, true);
    assert.equal(isolated.prepare("SELECT COUNT(*) n FROM users").get().n, 2);
  } finally { server2.close(); isolated.close(); }
});

const admin = browser();
const sam = browser();


test("the admin turns sign-in on and stays signed in on that device", async () => {
  assert.equal((await admin("POST", "/api/auth/enable", { username: "alex", password: "short" })).status, 400);
  assert.equal((await admin("POST", "/api/auth/enable", { username: "no spaces", password: "longenough1" })).status, 400);
  const on = await admin("POST", "/api/auth/enable", { name: "Alex", username: "alex", password: "longenough1" });
  assert.equal(on.status, 200);
  assert.match(on.set, /^brewlab_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=15552000/);
  assert.equal(on.body.user.name, "Alex");
  assert.equal((await admin("GET", "/api/recipes")).body.length, 1, "what was there is the admin's");
  // Without a session: 401, except what the sign-in screen and health checks need.
  assert.equal((await plain("GET", "/api/recipes")).status, 401);
  assert.equal((await (await plain("GET", "/api/recipes")).json()).signin, true);
  assert.equal((await plain("GET", "/uploads/bag-1.jpg")).status, 401);
  assert.equal((await plain("GET", "/metrics")).status, 401);
  // The router matches any case and a trailing slash; so must the sign-in check (an uppercase path once reached the backups).
  for (const path of ["/API/backups", "/Api/backups/", "/API/brews", "/api/BREWS/", "/UPLOADS/avatars/x.jpg", "/METRICS", "/API/users"])
    assert.equal((await plain("GET", path)).status, 401, path);
  assert.deepEqual(Object.keys(await (await plain("GET", "/api/health")).json()).sort(), ["ok", "version"]);
  assert.equal((await plain("GET", "/api/about")).status, 200);
  assert.equal((await (await plain("GET", "/api/auth/me")).json()).user, null);
  assert.equal((await plain("PUT", "/api/auth/me", { name: "Nobody" })).status, 401, "the public account read does not expose account writes");
  // The session table holds a hash, never the cookie's token.
  const token = decodeURIComponent(admin.cookie().split("=")[1]);
  assert.ok(!db.prepare("SELECT 1 FROM sessions WHERE tokenHash=?").get(token));
});

test("the admin adds a member, who signs in with their own password", async () => {
  const add = await admin("POST", "/api/users", { name: "Sam", username: "sam", password: "samspassword" });
  assert.equal(add.status, 200);
  assert.equal(add.body.role, "member");
  assert.equal(add.body.hasPassword, true);
  assert.equal((await admin("POST", "/api/users", { name: "Sam 2", username: "SAM", password: "samspassword" })).status, 409, "usernames ignore case");
  assert.equal((await sam("POST", "/api/auth/login", { username: "sam", password: "nope-nope" })).status, 401);
  const ok = await sam("POST", "/api/auth/login", { username: "Sam", password: "samspassword" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.name, "Sam");
  const me = (await sam("GET", "/api/auth/me")).body;
  assert.deepEqual(me.household.map((u) => u.name), ["Alex", "Sam"]);
});

test("an OIDC-only admin can be removed when another admin remains", async () => {
  const id = Number(db.prepare("INSERT INTO users (name, username, role, authSource, externalId, createdAt, updatedAt) VALUES ('Directory admin', 'directory-admin', 'admin', 'oidc', 'test-oidc', ?, ?)").run(new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
  assert.equal((await admin("DELETE", `/api/users/${id}`)).status, 200);
});

test("an admin can revoke another person's devices without deleting their account", async () => {
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  assert.equal((await sam("DELETE", "/api/users/1/sessions")).status, 403);
  assert.equal((await admin("DELETE", `/api/users/${samId}/sessions`)).status, 200);
  assert.equal((await sam("GET", "/api/recipes")).status, 401);
  assert.equal((await sam("POST", "/api/auth/login", { username: "sam", password: "samspassword" })).status, 200);
});

test("recipes, brews, settings and Discover are each person's; gear, stash and water are shared", async () => {
  // Shared: a bag and a grinder Sam adds are the admin's to see too.
  const bag = (await sam("POST", "/api/inventory", { name: "Kiambu AA", roaster: "Hillside", amountG: 250 })).body;
  assert.ok((await admin("GET", "/api/inventory")).body.some((b) => b.id === bag.id));
  const water = (await admin("POST", "/api/water", { name: "Soft", volume: 1, volumeUnit: "L", additives: [] }));
  assert.equal(water.status, 200, JSON.stringify(water.body));
  assert.ok((await sam("GET", "/api/water")).body.some((w) => w.name === "Soft"));
  // A use of a shared bag is the person's own to change.
  assert.equal((await sam("POST", `/api/inventory/${bag.id}/use`, { grams: 12 })).status, 200);
  const use = (await sam("GET", "/api/coffee-uses")).body.find((u) => u.inventoryId === bag.id);
  const seen = (await admin("GET", `/api/inventory/${bag.id}/usage`)).body;
  assert.deepEqual([seen.entries.length, seen.entries[0].mine, seen.entries[0].by, seen.undatedG], [1, false, null, 0], "someone else's use counts, without a name while brew logs aren't shared");
  await sam("POST", `/api/inventory/${bag.id}/remaining`, { remainingG: 230 });
  const fix = (await sam("GET", `/api/inventory/${bag.id}/usage`)).body.entries.find((e) => e.kind === "correction");
  assert.equal(fix.grams, 8);
  assert.equal((await admin("DELETE", `/api/bag-corrections/${fix.id}`)).status, 404);
  assert.equal((await sam("DELETE", `/api/bag-corrections/${fix.id}`)).status, 200);
  assert.deepEqual([(await admin("PUT", `/api/coffee-uses/${use.id}`, { grams: 1 })).status, (await admin("DELETE", `/api/coffee-uses/${use.id}`)).status], [404, 404]);
  assert.equal((await sam("DELETE", `/api/coffee-uses/${use.id}`)).status, 200);
  assert.equal((await sam("GET", `/api/inventory/${bag.id}`)).body.remainingG, 250);
  // Personal: recipes and brews.
  const r = (await sam("POST", "/api/recipes", recipe("Sam's AeroPress"))).body;
  assert.deepEqual((await sam("GET", "/api/recipes")).body.map((x) => x.name), ["Sam's AeroPress"]);
  assert.ok(!(await admin("GET", "/api/recipes")).body.some((x) => x.id === r.id));
  assert.equal((await admin("GET", `/api/recipes/${r.id}`)).status, 404);
  assert.equal((await admin("PUT", `/api/recipes/${r.id}`, recipe("Hijacked"))).status, 404);
  assert.equal((await admin("DELETE", `/api/recipes/${r.id}`)).status, 404);
  assert.equal((await sam("GET", `/api/recipes/${r.id}`)).body.name, "Sam's AeroPress");
  // Both can save a recipe with the same name.
  assert.equal((await admin("POST", "/api/recipes", recipe("Sam's AeroPress"))).status, 200);
  const brew = (await sam("POST", "/api/brews", { doseG: 18, waterG: 300, inventoryId: bag.id, rating: 4 })).body;
  assert.equal((await admin("GET", "/api/brews")).body.length, 0);
  assert.equal((await sam("GET", "/api/brews")).body.length, 1);
  await admin("DELETE", `/api/brews/${brew.id}`);
  assert.equal((await sam("GET", "/api/brews")).body.length, 1, "the admin can't delete Sam's brew");
  // The bag's remaining counts everyone's brews; its page lists your own.
  assert.equal((await admin("GET", `/api/inventory/${bag.id}`)).body.remainingG, 232);
  assert.equal((await admin("GET", `/api/inventory/${bag.id}`)).body.brews.length, 0);
  // Settings: personal ones are yours, household ones only the admin changes.
  await sam("PUT", "/api/settings", { defaultRatio: 14, tempUnit: "F" });
  assert.equal((await admin("GET", "/api/setup")).body.settings.defaultRatio, 16);
  assert.equal((await sam("GET", "/api/setup")).body.settings.tempUnit, "F");
  assert.equal((await sam("PUT", "/api/settings", { metrics: true })).status, 403);
  assert.equal((await admin("PUT", "/api/settings", { metrics: true })).status, 200);
  assert.equal((await sam("GET", "/api/setup")).body.settings.metrics, true, "household settings are everyone's");
  // Discover: tastings, avoids, candidates and boards.
  const tasting = (await sam("POST", "/api/discover/tastings", { name: "Sidama", roaster: "Hillside", verdict: "loved" })).body;
  const tastingEdit = { name: "Sidama", roaster: "Hillside", verdict: "liked", notes: "Updated" };
  assert.equal((await admin("PUT", `/api/discover/tastings/${tasting.id}`, tastingEdit)).status, 404);
  const updatedTasting = (await sam("PUT", `/api/discover/tastings/${tasting.id}`, tastingEdit)).body;
  assert.equal(updatedTasting.createdAt, tasting.createdAt);
  assert.equal(updatedTasting.notes, "Updated");
  const avoid = (await sam("POST", "/api/discover/avoids", { name: "Other coffee", roaster: "Hillside" })).body;
  const avoidEdit = { name: "Other coffee", roaster: "Hillside", origin: "Ethiopia", reason: "Updated" };
  assert.equal((await admin("PUT", `/api/discover/avoids/${avoid.id}`, avoidEdit)).status, 404);
  assert.equal((await sam("PUT", `/api/discover/avoids/${avoid.id}`, avoidEdit)).body.origin, "Ethiopia");
  assert.equal((await admin("GET", "/api/discover/tastings")).body.length, 0);
  await sam("POST", "/api/discover/candidates", { name: "Gesha", roaster: "Hillside" });
  const pub = await sam("POST", "/api/discover/refresh", {});
  assert.equal(pub.body.status, "published");
  assert.equal((await sam("GET", "/api/discover/board")).body.latestEdition.picks[0].name, "Gesha");
  assert.equal((await admin("GET", "/api/discover/board")).body.latestEdition, null);
  const pick = (await sam("GET", "/api/discover/board")).body.latestEdition.picks[0];
  assert.equal((await admin("PATCH", `/api/discover/picks/${pick.id}`, { status: "saved" })).status, 404);
  assert.equal((await sam("GET", "/api/discover/taste")).body.rated >= 1, true);
  assert.equal((await admin("GET", "/api/discover/taste")).body.rated, 0);
});

test("members can't do the household's admin jobs", async () => {
  for (const [m, u] of [["GET", "/api/users"], ["GET", "/api/backups"], ["POST", "/api/backups"], ["GET", "/api/export"],
    ["POST", "/api/setup/restore"], ["PUT", "/api/ai?scope=household"], ["GET", "/api/ai?scope=household"], ["POST", "/api/about/check"], ["GET", "/metrics"]]) {
    assert.equal((await sam(m, u, m === "GET" ? undefined : {})).status, 403, `${m} ${u}`);
  }
  assert.equal((await admin("GET", "/api/users")).status, 200);
});

test("sharing: the admin chooses what the household shares", async () => {
  const share = async (patch) => {
    const r = await admin("PUT", "/api/settings", { sharing: { ...(await admin("GET", "/api/setup")).body.settings.sharing, ...patch } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  assert.deepEqual((await sam("GET", "/api/setup")).body.settings.sharing, { gear: true, stash: true, water: true, recipes: "per-recipe", insights: false, ai: false });
  assert.equal((await sam("PUT", "/api/settings", { sharing: { gear: false, stash: true, water: true, recipes: "all", insights: true } })).status, 403);

  // Gear: shared, then each person's own (items stay with whoever added them; older ones are the admin's).
  const grinder = (await sam("POST", "/api/gear/from-catalog", { catalogId: "comandante-c40" })).body;
  assert.equal(grinder.name, "Comandante C40");
  await share({ gear: false });
  assert.deepEqual((await sam("GET", "/api/gear")).body.map((g) => g.id), [grinder.id]);
  assert.ok(!(await admin("GET", "/api/gear")).body.some((g) => g.id === grinder.id));
  assert.equal((await admin("PUT", `/api/gear/${grinder.id}`, { name: "Mine now", type: "grinder" })).status, 404);
  const own = (await admin("POST", "/api/gear/from-catalog", { catalogId: "comandante-c40" })).body;
  assert.equal(own.name, "Comandante C40", "no (2): Sam's isn't the admin's to see");
  assert.equal((await admin("GET", "/api/catalog")).body.gear.find((g) => g.id === "comandante-c40").owned, true);
  await share({ gear: true });
  assert.ok((await admin("GET", "/api/gear")).body.some((g) => g.id === grinder.id), "on again: everyone's gear together");

  // Stash and water work the same way.
  const bag = (await sam("POST", "/api/inventory", { name: "Sam's Huila", roaster: "Hillside" })).body;
  await share({ stash: false, water: false });
  assert.ok(!(await admin("GET", "/api/inventory")).body.some((b) => b.id === bag.id));
  assert.equal((await admin("GET", `/api/inventory/${bag.id}`)).status, 404);
  assert.equal((await admin("POST", `/api/inventory/${bag.id}/recommend-brew`, { brewers: ["other"], grinders: ["other"] })).status, 404, "recommendations cannot read another person's private bag");
  assert.equal((await admin("POST", "/api/brews", { doseG: 15, waterG: 250, inventoryId: bag.id })).status, 400, "can't brew from a bag you don't see");
  assert.ok((await sam("GET", "/api/inventory")).body.some((b) => b.id === bag.id));
  assert.ok(!(await sam("GET", "/api/water")).body.some((w) => w.name === "Soft"), "the admin's water is theirs alone");
  // Suggestions as you type come only from what you can see: Sam's private bag isn't suggested to the admin.
  assert.ok((await sam("GET", "/api/suggestions")).body.roasters.includes("Hillside"));
  assert.ok(!(await admin("GET", "/api/suggestions")).body.roasters.includes("Hillside"));
  assert.ok(!(await admin("GET", "/api/suggestions")).body.coffees.includes("Sam's Huila"));
  await share({ stash: true, water: true });
  assert.ok((await admin("GET", "/api/suggestions")).body.roasters.includes("Hillside"), "shared: the household's bags");

  // Recipes: off, recipe by recipe, or all.
  const mine = (await sam("POST", "/api/recipes", recipe("Sam's Switch"))).body;
  assert.equal(mine.shared, false);
  assert.ok(!(await admin("GET", "/api/recipes")).body.some((r) => r.id === mine.id), "per recipe: private until shared");
  assert.equal((await admin("PATCH", `/api/recipes/${mine.id}/shared`, { shared: true })).status, 404, "only the owner shares it");
  await sam("PATCH", `/api/recipes/${mine.id}/shared`, { shared: true });
  const seen = (await admin("GET", "/api/recipes")).body.find((r) => r.id === mine.id);
  assert.equal(seen.owner, "Sam");
  assert.equal(seen.mine, false);
  assert.equal((await admin("PUT", `/api/recipes/${mine.id}`, recipe("Edited"))).status, 404, "only the owner edits");
  const copy = (await admin("POST", `/api/recipes/${mine.id}/copy`)).body;
  assert.equal(copy.name, "Sam's Switch");
  assert.equal(copy.userId, 1, "a copy is the admin's own");
  const b = (await admin("POST", "/api/brews", { doseG: 15, waterG: 250, recipeId: mine.id })).body;
  assert.equal(b.recipeName, "Sam's Switch", "you can brew from a shared recipe");
  // Its Aiden profile: the settings and the brew.link, but not a link that still gives older settings, nor which Aiden or a trial.
  const asStored = (a) => db.prepare("UPDATE recipes SET aidenProfile=? WHERE id=?").run(JSON.stringify(a), mine.id);
  const theirs = async () => (await admin("GET", "/api/recipes")).body.find((r) => r.id === mine.id).aidenProfile;
  const link = "https://brew.link/p/ab12", kept = { profile: { title: "Cup" }, link, deviceId: "d", deviceName: "Kitchen", deviceProfileId: "p1", oneOff: { title: "Usual" } };
  asStored(kept);
  assert.deepEqual(await theirs(), { profile: { title: "Usual" }, link: null }, "set for one brew: the recipe's own settings, and no link to the other ones");
  delete kept.oneOff;
  asStored(kept);
  assert.deepEqual(await theirs(), { profile: { title: "Cup" }, link });
  for (const more of [{ stale: true }, { linkPending: true }]) { asStored({ ...kept, ...more }); assert.deepEqual(await theirs(), { profile: { title: "Cup" }, link: null }); }
  db.prepare("UPDATE recipes SET aidenProfile=NULL WHERE id=?").run(mine.id);
  await share({ recipes: "off" });
  assert.ok(!(await admin("GET", "/api/recipes")).body.some((r) => r.id === mine.id), "off: even shared ones are private");
  await share({ recipes: "all" });
  assert.ok((await admin("GET", "/api/recipes")).body.some((r) => r.name === "Sam's AeroPress"), "all: every recipe");
  await share({ recipes: "per-recipe" });

  // Insights and brew logs.
  assert.equal((await admin("GET", "/api/brews?who=household")).status, 403);
  await share({ insights: true });
  const all = (await admin("GET", "/api/brews?who=household")).body;
  assert.deepEqual([...new Set(all.map((x) => x.userId))].sort(), [1, 2]);
  assert.ok((await admin("GET", "/api/brews?who=2")).body.every((x) => x.userId === 2));
  assert.ok((await admin("GET", "/api/brews")).body.every((x) => x.userId === 1), "your own log is still just yours");
  await share({ insights: false });
});

test("another site can't act with someone's session", async () => {
  assert.equal((await sam("POST", "/api/recipes", recipe("CSRF"), { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await sam("POST", "/api/recipes", recipe("CSRF"), { "sec-fetch-site": "same-site" })).status, 403);
  const noFetchMeta = await fetch(BASE + "/api/recipes", {
    method: "POST", headers: { "content-type": "application/json", cookie: sam.cookie(), origin: "http://evil.example" }, body: JSON.stringify(recipe("CSRF")),
  });
  assert.equal(noFetchMeta.status, 403);
  assert.equal((await sam("GET", "/api/recipes", undefined, { "sec-fetch-site": "cross-site" })).status, 200, "reads are fine");
});

test("who drank this: one brew in each drinker's log, each with their own rating and notes", async () => {
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  const bag = (await admin("POST", "/api/inventory", { name: "Shared Sidama", roaster: "Hillside", amountG: 250 })).body;
  assert.equal((await admin("POST", "/api/brews", { doseG: 20, waterG: 320, inventoryId: bag.id, drinkers: [999] })).status, 400, "only people in the household");
  const made = await admin("POST", "/api/brews", { doseG: 20, waterG: 320, inventoryId: bag.id, rating: 4, notes: "Sweet", drinkers: [samId] });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual(made.body.drinkers.map((d) => d.name), ["Alex", "Sam"]);
  assert.equal(made.body.share, 0.5);
  // Sam's log has it, made by Alex, without Alex's rating.
  let mine = (await sam("GET", "/api/brews")).body.find((b) => b.id === made.body.id);
  assert.deepEqual([mine.brewedBy, mine.mine, mine.rating, mine.notes, mine.share], ["Alex", false, null, null, 0.5]);
  // Sam rates it; dose changes are ignored (it's Alex's brew).
  const rated = await sam("PUT", `/api/brews/${made.body.id}`, { rating: 2.5, notes: "Too bright for me", doseG: 99 });
  assert.equal(rated.status, 200, JSON.stringify(rated.body));
  assert.deepEqual([rated.body.rating, rated.body.notes, rated.body.doseG], [2.5, "Too bright for me", 20]);
  const alexView = (await admin("GET", "/api/brews")).body.find((b) => b.id === made.body.id);
  assert.deepEqual([alexView.rating, alexView.notes, alexView.mine], [4, "Sweet", true]);
  assert.equal(alexView.caffeineMg, 216);
  assert.equal(mine.caffeineMg * mine.share, 108, "split the full dose estimate evenly");
  // How it tasted is each drinker's own; how it went is the brewer's; suggestions are the brewer's.
  await admin("PUT", `/api/brews/${made.body.id}`, { tasteTags: ["sweet"], processTags: ["stalled"] });
  const tagged = await sam("PUT", `/api/brews/${made.body.id}`, { tasteTags: ["Bitter"], processTags: ["fast drawdown"] });
  assert.deepEqual([tagged.body.tasteTags, tagged.body.processTags], [["bitter"], ["stalled"]], "Sam's own taste; the brewer's process stays");
  const both = (await admin("GET", "/api/brews")).body.find((b) => b.id === made.body.id);
  assert.deepEqual([both.tasteTags, both.drinkers.map((d) => d.tasteTags)], [["sweet"], [["sweet"], ["bitter"]]]);
  assert.equal((await sam("POST", `/api/brews/${made.body.id}/suggestion`, {})).status, 404, "only the brewer gets suggestions");
  const forAlex = (await admin("POST", `/api/brews/${made.body.id}/suggestion`, {})).body;
  assert.ok(forAlex.advice.changes.some((c) => c.kind === "grind"), "Sam's 'bitter' and Alex's 'stalled' count");
  // The bag loses the coffee once.
  assert.equal((await admin("GET", `/api/inventory/${bag.id}`)).body.remainingG, 230);
  // Sam's taste counts Sam's rating.
  const coffees = (await sam("GET", "/api/discover/taste")).body.coffees;
  assert.ok(coffees.some((c) => c.name === "Shared Sidama" && c.sources.includes("1 brew avg 2.5★")), JSON.stringify(coffees));
  // Alex takes Sam off; Sam's row goes. Adding back starts unrated.
  await admin("PUT", `/api/brews/${made.body.id}`, { drinkers: [] });
  assert.ok(!(await sam("GET", "/api/brews")).body.some((b) => b.id === made.body.id));
  await admin("PUT", `/api/brews/${made.body.id}`, { drinkers: [samId] });
  // Sam takes it out of their own log only.
  await sam("DELETE", `/api/brews/${made.body.id}`);
  assert.ok(!(await sam("GET", "/api/brews")).body.some((b) => b.id === made.body.id));
  assert.ok((await admin("GET", "/api/brews")).body.some((b) => b.id === made.body.id), "still Alex's");
});

test("a late retry of the brewer's save doesn't undo what a drinker said since", async () => {
  const samId = (await sam("GET", "/api/auth/me")).body.user.id, body = { opId: "drinker-late-0001", doseG: 60, waterG: 1000, method: "batch", drinkers: [samId], drinkerMl: { [samId]: 60 } };
  const made = (await admin("POST", "/api/brews", body)).body;
  assert.equal((await sam("PUT", `/api/brews/${made.id}`, { drankMl: 85 })).status, 200);
  assert.equal((await admin("POST", "/api/brews", body)).status, 200, "the very same save again just answers");
  assert.equal((await admin("POST", "/api/brews", { ...body, notes: "Added offline" })).status, 409);
  assert.equal((await sam("GET", "/api/brews")).body.find((b) => b.id === made.id).drankMl, 85);
  await admin("DELETE", `/api/brews/${made.id}`);
});

test("a filter that stops being shared stays on what already uses it, and a late retry doesn't take off one set on past brews", async () => {
  const before = (await admin("GET", "/api/setup")).body.settings.sharing;
  const paper = (await admin("POST", "/api/filters", { name: "Example Household Cone", material: "paper", fits: [] })).body;
  const said = [{ id: paper.id, name: paper.name, n: 1, place: null }], base = { doseG: 15, waterG: 250, method: "pourover" };
  const brew = (await sam("POST", "/api/brews", { ...base, filters: said })).body, recipe = (await sam("POST", "/api/recipes", { ...base, name: "Example shared filter", filters: said })).body;
  await admin("PUT", "/api/settings", { sharing: { ...before, gear: false } });
  assert.deepEqual((await sam("PUT", `/api/brews/${brew.id}`, { notes: "x" })).body.filters, said);
  assert.deepEqual((await sam("PUT", `/api/brews/${brew.id}`, { filters: said, rating: 4 })).body.filters, said);
  const { filters: _f, ...older } = recipe;
  assert.deepEqual((await sam("PUT", `/api/recipes/${recipe.id}`, { ...older, notes: "x" })).body.filters, said);
  assert.equal((await sam("POST", "/api/brews", { ...base, filters: said })).body.filters[0].id, null, "a new one can't link what they don't see");
  await admin("PUT", "/api/settings", { sharing: before });

  const body = { opId: "past-late-000001", ...base }, made = (await admin("POST", "/api/brews", body)).body;
  assert.deepEqual((await admin("POST", `/api/filters/${paper.id}/past-brews`, { ids: [made.id] })).body.ids, [made.id]);
  assert.equal((await admin("POST", "/api/brews", { ...body, notes: "Added offline" })).status, 409);
  assert.equal((await admin("GET", "/api/brews")).body.find((b) => b.id === made.id).filters[0].id, paper.id);
  await admin("DELETE", `/api/brews/${made.id}`); await admin("DELETE", `/api/filters/${paper.id}`);
});

test("how much each drank changes their caffeine only: not the coffee used, nor each other's answer", async () => {
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  const big = { doseG: 60, waterG: 1000, method: "batch", coffee: "Big Pot" };
  const mg = (b) => b.caffeineMg * b.drankShare;
  const made = (await admin("POST", "/api/brews", { ...big, drankMl: 220 })).body;
  assert.deepEqual([made.drankMl, made.drankShare, made.share], [220, 0.25, 1], "the coffee still counts whole");
  for (const drankMl of [0, 6000, "a mug"]) assert.equal((await admin("POST", "/api/brews", { ...big, drankMl })).status, 400);
  const kept = (await admin("PUT", `/api/brews/${made.id}`, { rating: 4 })).body;
  assert.equal(kept.drankMl, 220, "an edit that doesn't mention it keeps it");
  const shared = (await admin("PUT", `/api/brews/${made.id}`, { drinkers: [samId] })).body;
  const sams = async () => (await sam("GET", "/api/brews")).body.find((b) => b.id === made.id);
  assert.deepEqual([(await sams()).drankMl, (await sams()).drankShare], [null, 0.5], "Sam hasn't said: an even share, and doesn't see Alex's as theirs");
  assert.equal((await sam("PUT", `/api/brews/${made.id}`, { drankMl: 440 })).body.drankShare, 0.5);
  assert.equal((await sam("PUT", `/api/brews/${made.id}`, { drankMl: 88 })).body.drankShare, 0.1);
  assert.equal((await sam("PUT", `/api/brews/${made.id}`, { rating: 3 })).body.drankMl, 88);
  const alexs = (await admin("GET", "/api/brews")).body.find((b) => b.id === made.id);
  assert.deepEqual([alexs.drankMl, alexs.drankShare, mg(alexs)], [220, 0.25, shared.caffeineMg / 4]);
  // The brewer may have poured everyone's: they can say it for others, who can still change their own.
  const poured = (await admin("PUT", `/api/brews/${made.id}`, { drinkerMl: { [samId]: 440, 999: 100 } })).body;
  assert.deepEqual(poured.drinkers.map((d) => [d.drankMl, d.drankShare]), [[220, 0.25], [440, 0.5]], "someone who didn't drink it is ignored");
  assert.equal((await sams()).drankMl, 440);
  assert.equal((await admin("PUT", `/api/brews/${made.id}`, { drinkerMl: { [samId]: 0 } })).status, 400);
  assert.equal((await sam("PUT", `/api/brews/${made.id}`, { drankMl: 88, drinkerMl: { 1: 5 } })).body.drankShare, 0.1);
  assert.equal((await admin("PUT", `/api/brews/${made.id}`, { notes: "Pot" })).body.drinkers[1].drankMl, 88, "an edit that doesn't mention it keeps Sam's");
  assert.equal((await admin("GET", "/api/brews")).body.find((b) => b.id === made.id).drankMl, 220, "a drinker changes only their own");
  const fresh = (await admin("POST", "/api/brews", { ...big, drinkers: [samId], drinkerMl: { [samId]: 220 } })).body;
  assert.deepEqual(fresh.drinkers.map((d) => d.drankShare), [0.5, 0.25]);
  await admin("DELETE", `/api/brews/${fresh.id}`);
  const notHers = (await admin("PUT", `/api/brews/${made.id}`, { brewerDrank: false })).body;
  assert.deepEqual([notHers.drankMl, notHers.drankShare], [null, 0], "made for Sam: none of it is Alex's");
  assert.equal((await sams()).drankShare, 0.1);
  await admin("DELETE", `/api/brews/${made.id}`);
});

test("daily caffeine limits are personal and follow Insights sharing", async () => {
  const { settings } = (await admin("GET", "/api/setup")).body;
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  const before = (await sam("GET", "/api/caffeine-limit")).body.limitMg;
  try {
    assert.equal((await sam("PUT", "/api/settings", { dailyCaffeineLimitMg: 275 })).status, 200);
    assert.equal((await sam("GET", "/api/caffeine-limit")).body.limitMg, 275);
    assert.equal((await admin("GET", "/api/caffeine-limit")).body.limitMg, settings.dailyCaffeineLimitMg);
    await admin("PUT", "/api/settings", { sharing: { ...settings.sharing, insights: false } });
    assert.equal((await admin("GET", `/api/caffeine-limit?who=${samId}`)).status, 403);
    await admin("PUT", "/api/settings", { sharing: { ...settings.sharing, insights: true } });
    assert.deepEqual((await admin("GET", `/api/caffeine-limit?who=${samId}`)).body, { limitMg: 275 });
  } finally {
    await sam("PUT", "/api/settings", { dailyCaffeineLimitMg: before });
    await admin("PUT", "/api/settings", { sharing: settings.sharing });
  }
});

test("made for someone else: the brewer didn't drink it, so no rating of theirs and none of the coffee", async () => {
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  const bag = (await admin("POST", "/api/inventory", { name: "Made For Sam Lot", roaster: "Hillside", amountG: 250 })).body;
  // Someone has to drink it.
  const nobody = await admin("POST", "/api/brews", { doseG: 18, waterG: 300, inventoryId: bag.id, brewerDrank: false });
  assert.equal(nobody.status, 400);
  assert.match(nobody.body.error, /Tick who drank it/);
  // Alex's tasting isn't kept on a brew Alex didn't drink; how it went and notes are.
  const made = await admin("POST", "/api/brews", { doseG: 18, waterG: 300, inventoryId: bag.id, brewerDrank: false, drinkers: [samId],
    rating: 5, tasteTags: ["sweet"], sliders: { acidity: 2 }, processTags: ["stalled"], notes: "Ground a bit finer" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const b = made.body;
  assert.deepEqual([b.brewerDrank, b.rating, b.tasteTags, b.sliders, b.processTags, b.notes], [false, null, [], {}, ["stalled"], "Ground a bit finer"]);
  assert.deepEqual(b.drinkers.map((d) => [d.name, d.drank ?? true]), [["Alex", false], ["Sam", true]], "Alex listed first, as not having drunk it");
  assert.equal(b.share, 0, "none of the coffee is Alex's in Insights");
  const forSam = (await sam("GET", "/api/brews")).body.find((x) => x.id === b.id);
  assert.deepEqual([forSam.brewedBy, forSam.share], ["Alex", 1], "all of it is Sam's");
  assert.equal(forSam.caffeineMg, b.caffeineMg);
  assert.equal((await admin("GET", `/api/inventory/${bag.id}`)).body.remainingG, 232, "the bag still loses the dose once");
  // An edit can't leave nobody who drank it; ticking Alex again brings Alex's rating back.
  assert.equal((await admin("PUT", `/api/brews/${b.id}`, { drinkers: [] })).status, 400);
  assert.equal((await admin("PUT", `/api/brews/${b.id}`, { rating: 4 })).body.rating, null, "a rating sent while not drunk isn't kept");
  const both = (await admin("PUT", `/api/brews/${b.id}`, { brewerDrank: true, rating: 4 })).body;
  assert.deepEqual([both.brewerDrank, both.rating, both.share, both.drinkers[0].drank ?? true], [true, 4, 0.5, true]);
  await admin("DELETE", `/api/brews/${b.id}`);
});

test("guests: a part of the brew each, their coffee the brewer's, their caffeine nobody's", async () => {
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  const pot = { doseG: 60, waterG: 1000, method: "batch", coffee: "Guest Pot" }, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is ${b}`);
  const sams = async (id) => (await sam("GET", "/api/brews")).body.find((b) => b.id === id);
  // Alex, Sam and two guests: a quarter each; the guests' half of the coffee is Alex's.
  const made = (await admin("POST", "/api/brews", { ...pot, drinkers: [samId], guests: 2, rating: 4 })).body;
  assert.deepEqual([made.guests, made.guestMl, made.share, made.usedShare, made.drankShare, made.drinkers.length], [2, null, 0.25, 0.75, 0.25, 2]);
  const hers = await sams(made.id);
  assert.deepEqual([hers.share, hers.usedShare, hers.drankShare, hers.guests], [0.25, 0.25, 0.25, 2]);
  const sharing = (await admin("GET", "/api/setup")).body.settings.sharing;
  await admin("PUT", "/api/settings", { sharing: { ...sharing, insights: true } });
  const house = (await admin("GET", "/api/brews?who=household")).body.find((b) => b.id === made.id);
  await admin("PUT", "/api/settings", { sharing });
  assert.deepEqual([house.share, house.usedShare, house.drankShare], [0.5, 1, 0.5], "the household had half, and used it all");
  // The guests had 660 of its 880 ml: the other 220 is Alex's and Sam's.
  const said = (await admin("PUT", `/api/brews/${made.id}`, { guestMl: 660 })).body;
  near(said.drankShare, 0.125); near((await sams(made.id)).drankShare, 0.125);
  assert.equal((await admin("PUT", `/api/brews/${made.id}`, { notes: "Party" })).body.guestMl, 660, "an edit that doesn't mention them keeps them");
  assert.equal((await sam("PUT", `/api/brews/${made.id}`, { rating: 3, guests: 5 })).body.guests, 2, "only the brewer says how many");
  // Less than the brew came to: the rest is nobody's.
  const less = (await admin("PUT", `/api/brews/${made.id}`, { drankMl: 220, drinkerMl: { [samId]: 220 }, guestMl: 220 })).body;
  assert.deepEqual(less.drinkers.map((d) => d.drankShare), [0.25, 0.25]); assert.equal(less.usedShare, 0.75);
  assert.deepEqual([(await admin("PUT", `/api/brews/${made.id}`, { guests: 0 })).body].map((b) => [b.guests, b.guestMl, b.share, b.usedShare]), [[0, null, 0.5, 0.5]]);
  for (const guests of [-1, 1.5, 21, "two"]) assert.equal((await admin("POST", "/api/brews", { ...pot, guests })).status, 400);
  // Only for guests: no rating, no cup, no caffeine, all of the coffee.
  const only = await admin("POST", "/api/brews", { ...pot, guests: 1, brewerDrank: false, rating: 5 });
  assert.equal(only.status, 200, JSON.stringify(only.body));
  assert.deepEqual([only.body.brewerDrank, only.body.rating, only.body.share, only.body.usedShare, only.body.drankShare, only.body.drinkers[0].drank], [false, null, 0, 1, 0, false]);
  assert.equal((await admin("PUT", `/api/brews/${only.body.id}`, { guests: 0 })).status, 400, "someone has to have drunk it");
  // Made only for Sam, who takes it out of their log: the brewer's again, and editable. With a guest left, the guest's.
  const forSam = (await admin("POST", "/api/brews", { ...pot, drinkers: [samId], brewerDrank: false })).body, both = (await admin("POST", "/api/brews", { ...pot, drinkers: [samId], guests: 1, brewerDrank: false })).body;
  for (const b of [forSam, both]) assert.equal((await sam("DELETE", `/api/brews/${b.id}`)).status, 200);
  const mine = (await admin("PUT", `/api/brews/${forSam.id}`, { notes: "Still mine" })), theirs = (await admin("PUT", `/api/brews/${both.id}`, { notes: "For company" }));
  assert.deepEqual([mine.status, mine.body.brewerDrank, mine.body.share, mine.body.drankShare], [200, true, 1, 1]);
  assert.deepEqual([theirs.status, theirs.body.brewerDrank, theirs.body.share, theirs.body.usedShare], [200, false, 0, 1]);
  for (const id of [made.id, only.body.id, forSam.id, both.id]) await admin("DELETE", `/api/brews/${id}`);
});

test("someone else's private recipe or gear: a re-brew keeps the names, not the links", async () => {
  const before = (await admin("GET", "/api/setup")).body.settings.sharing;
  await admin("PUT", "/api/settings", { sharing: { ...before, stash: false, water: false, recipes: "off" } });
  const r = (await admin("POST", "/api/recipes", recipe("Alex's secret recipe"))).body;
  const bag = (await admin("POST", "/api/inventory", { name: "Alex's own bag", amountG: 250 })).body;
  const water = (await admin("POST", "/api/water", { name: "Alex's water", baseId: "distilled", volume: 1, volumeUnit: "L", additives: [] })).body;
  assert.ok(r.id && bag.id && water.id, JSON.stringify([r, bag, water]));
  const b = await sam("POST", "/api/brews", { doseG: 15, waterG: 250, recipeId: r.id, recipeName: "Alex's secret recipe", coffee: "Alex's own bag", waterName: "Alex's water" });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.deepEqual([b.body.recipeId, b.body.recipeName, b.body.coffee, b.body.waterName], [null, "Alex's secret recipe", "Alex's own bag", "Alex's water"]);
  // A bag or water you don't see is still refused (the app leaves them off a re-brew).
  assert.equal((await sam("POST", "/api/brews", { doseG: 15, waterG: 250, inventoryId: bag.id })).status, 400);
  assert.equal((await sam("POST", "/api/brews", { doseG: 15, waterG: 250, waterId: water.id })).status, 400);
  await sam("DELETE", `/api/brews/${b.body.id}`);
  await admin("PUT", "/api/settings", { sharing: before });
});

test("everyone can download their own data; the household's metrics count everyone's ratings", async () => {
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  const roles = (await sam("GET", "/api/auth/me")).body.household.map((u) => [u.name, u.role]);
  assert.deepEqual(roles, [["Alex", "admin"], ["Sam", "member"]], "a member sees who's in the household and who's admin");
  const made = (await admin("POST", "/api/brews", { doseG: 18, waterG: 300, rating: 4, drinkers: [samId], brewedAt: "2099-01-01T08:00:00.000Z" })).body;
  await sam("PUT", `/api/brews/${made.id}`, { rating: 5, notes: "Lovely" });
  const res = await fetch(BASE + "/api/export/mine", { headers: { cookie: sam.cookie() } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition") ?? "", /attachment; filename="brewlab-sam-\d{4}-\d{2}-\d{2}\.json"/);
  const mine = await res.json();
  assert.equal(mine.kind, "brewlab-personal-export");
  assert.equal(mine.person.name, "Sam");
  const it = mine.brews.find((x) => x.id === made.id);
  assert.deepEqual([it.rating, it.notes, it.brewedBy], [5, "Lovely", "Alex"], "brews made for Sam carry Sam's rating");
  assert.ok(!mine.recipes.some((x) => x.userId !== samId), "only Sam's recipes");
  assert.ok(!JSON.stringify(mine).includes("scrypt$"));
  // Metrics: the household's rating of that brew is the average of Alex's 4 and Sam's 5.
  await admin("PUT", "/api/settings", { metrics: true });
  const text = await (await fetch(BASE + "/metrics", { headers: { cookie: admin.cookie() } })).text();
  assert.match(text, /^brewlab_last_brew_rating 4\.5$/m);
  await admin("PUT", "/api/settings", { metrics: false });
  await admin("DELETE", `/api/brews/${made.id}`);
});

test("a shared bag: each person's own rating and notes", async () => {
  const bag = (await admin("POST", "/api/inventory", { name: "Gesha Lot 7", roaster: "Hillside", rating: 4, notes: "Jasmine" })).body;
  assert.deepEqual([bag.rating, bag.notes], [4, "Jasmine"]);
  const samSees = (await sam("GET", "/api/inventory")).body.find((b) => b.id === bag.id);
  assert.deepEqual([samSees.rating, samSees.notes], [null, null], "Sam hasn't rated it");
  const r = await sam("PUT", `/api/inventory/${bag.id}`, { rating: 2, notes: "Not for me" });
  assert.deepEqual([r.body.rating, r.body.notes], [2, "Not for me"]);
  // A change to the bag itself keeps everyone's notes.
  await sam("PUT", `/api/inventory/${bag.id}`, { amountG: 200 });
  const alex = (await admin("GET", `/api/inventory/${bag.id}`)).body;
  assert.deepEqual([alex.rating, alex.notes, alex.amountG], [4, "Jasmine", 200]);
  assert.deepEqual(alex.household, [{ name: "Sam", rating: 2, notes: "Not for me" }]);
  assert.equal(db.prepare("SELECT rating, notes FROM inventory_items WHERE id=?").get(bag.id).rating, null, "nothing per-person on the bag itself");
});

test("AI keys: each person's own, or the household's when the admin shares it", async () => {
  const { SECRETS_FILE } = await import("../dist/server/secrets.js");
  const key = (k) => ({ provider: "anthropic", apiKey: k });
  // The admin's key is the household's.
  assert.equal((await admin("PUT", "/api/ai", key("sk-ant-household-0000"))).status, 200);
  assert.equal((await admin("GET", "/api/ai")).body.using, "household");
  // Sam has none until the admin shares it.
  assert.equal((await sam("GET", "/api/ai")).body.using, "none");
  assert.equal((await sam("GET", "/api/ai")).body.enabled, false);
  await admin("PUT", "/api/settings", { sharing: { ...(await admin("GET", "/api/setup")).body.settings.sharing, ai: true } });
  const shared = (await sam("GET", "/api/ai")).body;
  assert.deepEqual([shared.using, shared.enabled, shared.saved], ["household", true, null], "Sam doesn't see the household's key details");
  // Sam's own key wins, and is Sam's alone.
  const own = await sam("PUT", "/api/ai", key("sk-ant-sams-own-1111"));
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.deepEqual([own.body.source, own.body.saved.hasKey], ["own", true]);
  assert.equal((await sam("GET", "/api/ai")).body.using, "own");
  assert.equal((await admin("GET", "/api/ai")).body.using, "household");
  assert.ok(!JSON.stringify((await sam("GET", "/api/ai?scope=own")).body).includes("sk-ant"), "keys are never sent back");
  const file = JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8"));
  assert.equal(file.aiUsers[String((await sam("GET", "/api/auth/me")).body.user.id)].apiKey, "sk-ant-sams-own-1111");
  assert.equal(file.ai.apiKey, "sk-ant-household-0000");
  assert.equal((await sam("DELETE", "/api/ai")).status, 200);
  assert.equal((await sam("GET", "/api/ai")).body.using, "household");
  await admin("PUT", "/api/settings", { sharing: { ...(await admin("GET", "/api/setup")).body.settings.sharing, ai: false } });
  assert.equal((await sam("GET", "/api/ai")).body.using, "none");
  await admin("DELETE", "/api/ai");
});

test("profile pictures: checked by their bytes, shown to the household", async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
  const put = (body, type, b = sam) => fetch(BASE + "/api/auth/me/avatar", { method: "PUT", headers: { "content-type": type, cookie: b.cookie(), "sec-fetch-site": "same-origin" }, body });
  assert.equal((await put(Buffer.from("<svg onload=alert(1)>"), "image/jpeg")).status, 400, "not really an image");
  const r = await put(jpeg, "image/jpeg");
  assert.equal(r.status, 200);
  const url = (await r.json()).user.avatar;
  assert.match(url, /^\/uploads\/avatars\/u\d+-[0-9a-f]{12}\.jpg$/);
  assert.equal((await fetch(BASE + url)).status, 401, "pictures need sign-in");
  assert.equal((await fetch(BASE + url, { headers: { cookie: admin.cookie() } })).status, 200);
  assert.ok((await admin("GET", "/api/auth/me")).body.household.some((u) => u.avatar === url));
  assert.equal((await sam("DELETE", "/api/auth/me/avatar")).body.user.avatar, null);
  assert.equal((await fetch(BASE + url, { headers: { cookie: admin.cookie() } })).status, 404, "the old file is gone");
});

test("a new member gets their own welcome once; the admin doesn't", async () => {
  assert.equal((await admin("GET", "/api/auth/me")).body.account.welcomed, true, "the admin did the household's setup");
  assert.equal((await sam("GET", "/api/auth/me")).body.account.welcomed, false);
  assert.equal((await sam("POST", "/api/auth/me/welcomed")).status, 200);
  assert.equal((await sam("GET", "/api/auth/me")).body.account.welcomed, true);
});

test("security headers: no framing by other sites, no MIME sniffing", async () => {
  for (const url of ["/", "/api/health", "/api/recipes", "/uploads/nope.jpg"]) {
    const r = await fetch(BASE + url);
    assert.equal(r.headers.get("x-frame-options"), "DENY", url);
    assert.equal(r.headers.get("content-security-policy"), "frame-ancestors 'none'", url);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", url);
    assert.equal(r.headers.get("referrer-policy"), "same-origin", url);
  }
});

test("API tokens work for scripts, are shown once and can be revoked", async () => {
  const t = (await admin("POST", "/api/auth/tokens", { name: "nightly backup" })).body;
  assert.match(t.token, /^blt_[A-Za-z0-9_-]{32}$/);
  const list = (await admin("GET", "/api/auth/tokens")).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].hint, t.token.slice(-4));
  assert.ok(!JSON.stringify(list).includes(t.token));
  const auth = { authorization: `Bearer ${t.token}` };
  assert.equal((await plain("POST", "/api/backups", {}, auth)).status, 200);
  // Tokens skip the same-site check (no cookie to ride on).
  assert.equal((await plain("POST", "/api/recipes", recipe("From cron"), { ...auth, origin: "http://elsewhere.example" })).status, 200);
  assert.equal((await plain("GET", "/api/recipes", undefined, { authorization: "Bearer blt_nope" })).status, 401);
  await admin("DELETE", `/api/auth/tokens/${t.id}`);
  assert.equal((await plain("GET", "/api/recipes", undefined, auth)).status, 401);
  // A member's token is a member: no admin jobs.
  const st = (await sam("POST", "/api/auth/tokens", { name: "shortcut" })).body;
  assert.equal((await plain("GET", "/api/backups", undefined, { authorization: `Bearer ${st.token}` })).status, 403);
  // Expiry: chosen when it's made (never, the default, or 30/90/180/365 days); an expired token stops working.
  assert.equal(st.expiresAt, null, "never expires by default");
  assert.equal((await admin("POST", "/api/auth/tokens", { name: "odd", expiresDays: 7 })).status, 400);
  const short = (await admin("POST", "/api/auth/tokens", { name: "prometheus", expiresDays: 30 })).body;
  const days = (Date.parse(short.expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 29.9 && days <= 30, String(days));
  const sauth = { authorization: `Bearer ${short.token}` };
  assert.equal((await plain("GET", "/api/recipes", undefined, sauth)).status, 200);
  assert.equal((await admin("GET", "/api/auth/tokens")).body.find((x) => x.id === short.id).expiresAt, short.expiresAt);
  db.prepare("UPDATE api_tokens SET expiresAt=? WHERE id=?").run(new Date(Date.now() - 1000).toISOString(), short.id);
  assert.equal((await plain("GET", "/api/recipes", undefined, sauth)).status, 401, "expired");
  await admin("DELETE", `/api/auth/tokens/${short.id}`);
});

test("passwords: change your own, the admin resets others' (signing them out)", async () => {
  const other = browser();
  await other("POST", "/api/auth/login", { username: "sam", password: "samspassword" });
  assert.equal((await sam("PUT", "/api/auth/me", { currentPassword: "wrong", password: "samsnewpassword" })).status, 401);
  assert.equal((await sam("PUT", "/api/auth/me", { currentPassword: "samspassword", password: "samsnewpassword" })).status, 200);
  assert.equal((await sam("GET", "/api/recipes")).status, 200, "this device stays signed in");
  assert.equal((await other("GET", "/api/recipes")).status, 401, "other devices are signed out");
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  assert.equal((await admin("PUT", `/api/users/${samId}`, { password: "resetbyadmin" })).status, 200);
  assert.equal((await sam("GET", "/api/recipes")).status, 401, "a reset signs them out everywhere");
  assert.equal((await sam("POST", "/api/auth/login", { username: "sam", password: "resetbyadmin" })).status, 200);
  assert.equal((await sam("PUT", "/api/auth/me", { name: "Samira" })).body.user.name, "Samira");
});

test("sign-in sessions: the admin sets how long a device stays signed in without use", async () => {
  const before = (await admin("GET", "/api/setup")).body.settings.sessions;
  assert.deepEqual(before, { minutes: 180 * 1440 }, "180 days without use, by default");
  assert.equal((await sam("PUT", "/api/settings", { sessions: { minutes: 15 } })).status, 403, "a member can't change it");
  assert.equal((await admin("PUT", "/api/settings", { sessions: { minutes: 2 } })).status, 400, "at least 5 minutes");
  assert.equal((await admin("PUT", "/api/settings", { sessions: { minutes: 367 * 1440 } })).status, 400, "at most a year");
  // An older two-part value saved before is read as the shorter of the two.
  db.prepare("INSERT INTO settings (key, value) VALUES ('sessions', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify({ days: 30, idleMinutes: 60 }));
  assert.deepEqual((await admin("GET", "/api/setup")).body.settings.sessions, { minutes: 60 });
  db.prepare("UPDATE settings SET value=? WHERE key='sessions'").run(JSON.stringify({ days: 7, idleMinutes: null }));
  assert.deepEqual((await admin("GET", "/api/setup")).body.settings.sessions, { minutes: 7 * 1440 });
  const fresh = async () => {
    const c = ((await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alex", password: "longenough1" }) })).headers.get("set-cookie") ?? "").split(";")[0];
    return { c, hash: crypto.createHash("sha256").update(c.split("=")[1]).digest("hex") };
  };
  const seen = (hash, msAgo) => db.prepare("UPDATE sessions SET lastSeenAt=? WHERE tokenHash=?").run(new Date(Date.now() - msAgo).toISOString(), hash);
  const status = (c) => fetch(`${BASE}/api/recipes`, { headers: { cookie: c } }).then((r) => r.status);
  // A short limit: 15 minutes.
  assert.equal((await admin("PUT", "/api/settings", { sessions: { minutes: 15 } })).status, 200);
  assert.equal((await (await fetch(`${BASE}/api/auth/me`, { headers: { cookie: admin.cookie() } })).json()).idleMinutes, 15, "the app is told the limit");
  let s1 = await fresh();
  seen(s1.hash, 10 * 60_000);
  assert.equal(await status(s1.c), 200, "used 10 minutes ago: still signed in");
  const after = db.prepare("SELECT lastSeenAt FROM sessions WHERE tokenHash=?").get(s1.hash).lastSeenAt;
  assert.ok(Date.now() - Date.parse(after) < 60_000, "and that use counts (minute by minute for a short limit)");
  seen(s1.hash, 16 * 60_000);
  assert.equal(await status(s1.c), 401, "16 minutes without use: signed out");
  assert.equal(db.prepare("SELECT 1 FROM sessions WHERE tokenHash=?").get(s1.hash), undefined, "and the session is gone");
  // A long limit, shortened: applies to devices already signed in.
  assert.equal((await admin("PUT", "/api/settings", { sessions: { minutes: 30 * 1440 } })).status, 200);
  s1 = await fresh();
  seen(s1.hash, 29 * 86_400_000);
  assert.equal(await status(s1.c), 200, "29 days without use with a 30-day rule: still signed in");
  seen(s1.hash, 31 * 86_400_000); // its stored expiry is still in the future
  assert.equal(await status(s1.c), 401, "31 days: signed out");
  // API tokens aren't sessions.
  const tok = (await admin("POST", "/api/auth/tokens", { name: "cron" })).body;
  db.prepare("UPDATE api_tokens SET lastUsedAt=? WHERE id=?").run(new Date(Date.now() - 400 * 86_400_000).toISOString(), tok.id);
  assert.equal((await fetch(`${BASE}/api/recipes`, { headers: { authorization: `Bearer ${tok.token}` } })).status, 200, "a token works regardless");
  await admin("DELETE", `/api/auth/tokens/${tok.id}`);
  await admin("PUT", "/api/settings", { sessions: before });
});

test("signing out with a session that already expired still clears the browser", async () => {
  const c = (await (await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alex", password: "longenough1" }) })).headers.get("set-cookie") ?? "").split(";")[0];
  assert.match(c, /^brewlab_session=/);
  const hash = crypto.createHash("sha256").update(c.split("=")[1]).digest("hex");
  db.prepare("UPDATE sessions SET expiresAt=? WHERE tokenHash=?").run(new Date(Date.now() - 1000).toISOString(), hash); // only this one
  assert.equal((await fetch(`${BASE}/api/recipes`, { headers: { cookie: c } })).status, 401, "expired");
  const r = await fetch(`${BASE}/api/auth/logout`, { method: "POST", headers: { cookie: c, "sec-fetch-site": "same-origin" } });
  assert.equal(r.status, 200, "sign-out still answers OK (the app then shows the sign-in screen)");
  assert.match(r.headers.get("set-cookie") ?? "", /brewlab_session=;.*Max-Age=0/, "and clears the cookie");
});

test("sessions: list your devices and sign out the others", async () => {
  const phone = browser();
  await phone("POST", "/api/auth/login", { username: "alex", password: "longenough1" });
  const list = (await admin("GET", "/api/auth/sessions")).body;
  assert.equal(list.length, 2);
  assert.equal(list.filter((s) => s.current).length, 1);
  await admin("DELETE", "/api/auth/sessions/others");
  assert.equal((await phone("GET", "/api/recipes")).status, 401);
  assert.equal((await admin("GET", "/api/recipes")).status, 200);
  assert.equal((await phone("POST", "/api/auth/logout")).status, 200);
});

test("ten wrong passwords lock that address out for a while", async () => {
  resetSigninLimits();
  const b = browser();
  for (let i = 0; i < 10; i++) assert.equal((await b("POST", "/api/auth/login", { username: "alex", password: `wrong-${i}-pw` })).status, 401);
  assert.equal((await b("POST", "/api/auth/login", { username: "alex", password: "longenough1" })).status, 429);
  resetSigninLimits();
  assert.equal((await b("POST", "/api/auth/login", { username: "alex", password: "longenough1" })).status, 200);
});

test("parallel password attempts cannot bypass the sign-in limit", async () => {
  resetSigninLimits();
  const attempts = await Promise.all(Array.from({ length: 20 }, (_, i) => plain("POST", "/api/auth/login", { username: "alex", password: `wrong-${i}-pw` })));
  assert.equal(attempts.filter((r) => r.status === 401).length, 10);
  assert.equal(attempts.filter((r) => r.status === 429).length, 10);
  resetSigninLimits();
});

test("water usage is each person's own: shared water never shows someone else's private activity", async () => {
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  const before = (await admin("GET", "/api/setup")).body.settings.sharing;
  const setSharing = (patch) => admin("PUT", "/api/settings", { sharing: { ...before, water: true, ...patch } });
  await setSharing({ recipes: "per-recipe", insights: false });
  const w = (await admin("POST", "/api/water", { name: "Private test water", baseId: "distilled", volume: 1, volumeUnit: "L", additives: [] })).body;
  const r1 = (await admin("POST", "/api/recipes", { ...recipe("Alex's water recipe"), waterId: w.id })).body;
  await admin("POST", "/api/brews", { doseG: 15, waterG: 250, waterId: w.id, rating: 5 });
  await admin("POST", "/api/brews", { doseG: 15, waterG: 250, waterId: w.id, rating: 4, drinkers: [samId] });
  const shared = (await admin("GET", "/api/brews")).body.find((b) => b.waterId === w.id && b.drinkers.length > 1);
  await sam("PUT", `/api/brews/${shared.id}`, { rating: 2 });
  const usage = async (who) => (await who("GET", "/api/water")).body.find((x) => x.id === w.id).usage;
  assert.deepEqual(await usage(admin), { recipes: 1, brews: 2, rated: 2, avgRating: 4.5 }, "Alex: Alex's own");
  assert.deepEqual(await usage(sam), { recipes: 0, brews: 1, rated: 1, avgRating: 2 }, "Sam: the brew made for Sam, with Sam's rating; not Alex's private recipe");
  await admin("PATCH", `/api/recipes/${r1.id}/shared`, { shared: true });
  assert.equal((await usage(sam)).recipes, 1, "a recipe shared with Sam counts");
  await admin("PATCH", `/api/recipes/${r1.id}/shared`, { shared: false });
  await setSharing({ recipes: "all", insights: true });
  assert.deepEqual(await usage(sam), { recipes: 1, brews: 1, rated: 1, avgRating: 2 }, "all recipes shared: counted; brews stay Sam's own even with Insights shared");
  await setSharing({ recipes: "off", insights: false });
  assert.equal((await usage(sam)).recipes, 0);
  // Changes come back with the same, per-person usage.
  const edited = (await sam("PUT", `/api/water/${w.id}`, { name: "Private test water", baseId: "distilled", volume: 1, volumeUnit: "L", additives: [], notes: "x" })).body;
  assert.deepEqual(edited.usage, await usage(sam));
  await admin("PUT", "/api/settings", { sharing: before });
});

test("photos: a bag's photo only for those who see the bag; a new upload only for its uploader", async () => {
  const before = (await admin("GET", "/api/setup")).body.settings.sharing;
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
  const form = new FormData();
  form.append("photo", new Blob([png], { type: "image/png" }), "bag.png");
  const up = await fetch(`${BASE}/api/import/photo?read=0`, { method: "POST", headers: { cookie: admin.cookie(), "sec-fetch-site": "same-origin" }, body: form });
  const photo = (await up.json()).photo;
  assert.match(photo, /^\/uploads\/bag-u1-[0-9a-f]{32}\.png$/, "an unguessable name");
  const get = (who, p = photo) => fetch(`${BASE}${p}`, { headers: { cookie: who.cookie() } }).then((r) => r.status);
  assert.equal(await get(admin), 200, "the uploader");
  assert.equal(await get(sam), 404, "not someone else, before a bag uses it");
  const bag = (await admin("POST", "/api/inventory", { name: "Photo bag", photo })).body;
  await admin("PUT", "/api/settings", { sharing: { ...before, stash: true } });
  assert.equal(await get(sam), 200, "a shared bag's photo");
  await admin("PUT", "/api/settings", { sharing: { ...before, stash: false } });
  assert.equal(await get(sam), 404, "not when the stash isn't shared");
  assert.equal(await get(admin), 200);
  // Sam saw the photo's address while the stash was shared. Attaching it to Sam's own bag (new or
  // edited) must not open it again.
  const borrow = await sam("POST", "/api/inventory", { name: "Borrowed", photo });
  assert.equal(borrow.status, 403, "can't attach a photo Sam can't open");
  const own = (await sam("POST", "/api/inventory", { name: "Sam's own bag" })).body;
  assert.equal((await sam("PUT", `/api/inventory/${own.id}`, { photo })).status, 403, "not by editing either");
  assert.equal(await get(sam), 404, "still not visible to Sam");
  // Sam's own upload, and a photo on a bag Sam can see (Duplicate), still work.
  const sform = new FormData();
  sform.append("photo", new Blob([png], { type: "image/png" }), "mine.png");
  const mine = (await (await fetch(`${BASE}/api/import/photo?read=0`, { method: "POST", headers: { cookie: sam.cookie(), "sec-fetch-site": "same-origin" }, body: sform })).json()).photo;
  assert.equal((await sam("PUT", `/api/inventory/${own.id}`, { photo: mine })).status, 200);
  assert.equal((await admin("POST", "/api/inventory", { name: "Alex's copy", photo })).status, 200, "the owner may reuse it (Duplicate)");
  for (const b of (await admin("GET", "/api/inventory")).body.filter((x) => x.name === "Alex's copy")) await admin("DELETE", `/api/inventory/${b.id}`);
  await sam("DELETE", `/api/inventory/${own.id}`);
  assert.equal(await get(sam, "/uploads/..%2Fbrewlab.db"), 404);
  assert.equal(await get(sam, "/uploads/nested/x.png"), 404);
  await admin("DELETE", `/api/inventory/${bag.id}`);
  await admin("PUT", "/api/settings", { sharing: before });
});

for (const [area, body] of [["gear", { name: "Photo Dripper", type: "brewer", defaultMethod: "pourover" }], ["filters", { name: "Photo Papers", material: "paper" }]])
test(`${area}: a photo is seen by those who see the item, kept by a save without it, and its file goes with it`, async () => {
  const before = (await admin("GET", "/api/setup")).body.settings.sharing;
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
  const upload = async (who, data = png) => {
    const form = new FormData(); form.append("photo", new Blob([data], { type: "image/png" }), "gear.png");
    const r = await fetch(`${BASE}/api/gear-photos`, { method: "POST", headers: { cookie: who.cookie(), "sec-fetch-site": "same-origin" }, body: form });
    return { status: r.status, photo: (await r.json()).photo };
  };
  const get = (who, p) => fetch(`${BASE}${p}`, { headers: { cookie: who.cookie() } }).then((r) => r.status);
  assert.equal((await upload(admin, Buffer.from("not a picture"))).status, 400);
  const { photo } = await upload(admin);
  assert.match(photo, /^\/uploads\/gear-u1-[0-9a-f]{32}\.png$/);
  assert.deepEqual([await get(admin, photo), await get(sam, photo)], [200, 404], "only its uploader until gear uses it");
  await admin("PUT", "/api/settings", { sharing: { ...before, gear: false } });
  const gear = (await admin("POST", `/api/${area}`, { ...body, photo })).body;
  assert.equal(gear.photo, photo);
  assert.equal(await get(sam, photo), 404, "not when gear isn't shared");
  assert.equal((await sam("POST", `/api/${area}`, { ...body, name: "Borrowed", photo })).status, 403, "nor by putting it on their own");
  await admin("PUT", "/api/settings", { sharing: { ...before, gear: true } });
  assert.equal(await get(sam, photo), 200, "shared gear's photo");
  assert.equal((await sam("PUT", `/api/${area}/${gear.id}`, { ...body, brand: "From Sam", photo })).body.photo, photo, "someone else can save the gear as it is");
  assert.equal((await admin("PUT", `/api/${area}/${gear.id}`, body)).body.photo, photo, "an older client's save keeps it");
  assert.equal((await admin("PUT", `/api/${area}/${gear.id}`, { ...body, photo: "/uploads/../brewlab.db" })).status, 400);
  const next = (await upload(admin)).photo;
  assert.equal((await admin("PUT", `/api/${area}/${gear.id}`, { ...body, photo: next })).body.photo, next);
  const gone = async (p) => { for (let i = 0; i < 40 && await get(admin, p) !== 404; i++) await new Promise((r) => setTimeout(r, 25)); return await get(admin, p) === 404; };
  assert.ok(await gone(photo), "a replaced photo's file is removed");
  assert.equal((await admin("PUT", `/api/${area}/${gear.id}`, { ...body, photo: null })).body.photo, null);
  assert.ok(await gone(next), "a removed one too");
  const last = (await upload(admin)).photo;
  await admin("PUT", `/api/${area}/${gear.id}`, { ...body, photo: last });
  await admin("DELETE", `/api/${area}/${gear.id}`);
  assert.ok(await gone(last), "and with the gear");
  await admin("PUT", "/api/settings", { sharing: before });
});

test("brew photos follow the brew's visibility and only the brewer attaches them", async () => {
  const before = (await admin("GET", "/api/setup")).body.settings.sharing;
  const users = (await admin("GET", "/api/users")).body;
  const samId = users.find((u) => u.username === "sam").id;
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
  const upload = async (data) => {
    const form = new FormData();
    form.append("photo", new Blob([data], { type: "image/png" }), "photo.png");
    return fetch(`${BASE}/api/brew-photos`, { method: "POST", headers: { cookie: admin.cookie(), "sec-fetch-site": "same-origin" }, body: form });
  };
  const get = (who, photo) => fetch(`${BASE}${photo}`, { headers: { cookie: who.cookie() } });
  assert.equal((await upload("<html>not an image</html>")).status, 400);
  const response = await upload(png);
  assert.equal(response.status, 201);
  const { photo } = await response.json();
  const replacement = (await (await upload(png)).json()).photo;
  assert.match(photo, /^\/uploads\/brew-u1-[a-f0-9]{32}\.png$/);
  assert.equal((await get(admin, photo)).status, 200);
  assert.equal((await get(sam, photo)).status, 404, "only its uploader before attachment");
  await admin("PUT", "/api/settings", { sharing: { ...before, insights: false } });
  const log = { doseG: 18, waterG: 38, photos: [photo, replacement] };
  const added = await admin("POST", "/api/brews", log);
  assert.equal(added.status, 200);
  assert.deepEqual(added.body.photos, log.photos);
  const url = `/api/brews/${added.body.id}`;
  const view = await get(admin, photo);
  assert.match(view.headers.get("cache-control"), /private.*no-store/);
  assert.equal((await get(sam, photo)).status, 404);
  assert.equal((await sam("POST", "/api/brews", log)).status, 403);
  await admin("PUT", "/api/settings", { sharing: { ...before, insights: true } });
  assert.equal((await get(sam, photo)).status, 200);
  assert.equal((await sam("POST", "/api/brews", log)).status, 403, "seeing another person's photo doesn't allow attaching it");
  await admin("PUT", "/api/settings", { sharing: { ...before, insights: false } });
  await admin("PUT", url, { drinkers: [samId] });
  assert.equal((await get(sam, photo)).status, 200, "a drinker keeps access to their shared cup");
  assert.deepEqual((await sam("PUT", url, { photos: [], rating: 4 })).body.photos, log.photos, "a drinker can rate the brew without changing photos");
  assert.deepEqual((await admin("PUT", url, { photos: [replacement] })).body.photos, [replacement]);
  assert.equal((await get(sam, photo)).status, 404, "access ends when the photo is removed");
  await admin("DELETE", url);
  assert.equal((await get(sam, replacement)).status, 404);
  await admin("PUT", "/api/settings", { sharing: before });
});

test("roaster note scores belong to each drinker and give the household one result per brew", async () => {
  const before = (await admin("GET", "/api/setup")).body.settings.sharing;
  const samId = (await sam("GET", "/api/auth/me")).body.user.id;
  await admin("PUT", "/api/settings", { sharing: { ...before, stash: false, insights: true } });
  try {
    const bag = (await admin("POST", "/api/inventory", { name: "Tasting Lot", tastingNotes: ["Blueberry", "Vanilla", "Cacao"] })).body;
    const scores = [{ note: "blueberry", score: 1 }, { note: "vanilla", score: 3 }];
    const made = await admin("POST", "/api/brews", { doseG: 18, waterG: 300, inventoryId: bag.id, drinkers: [samId], roasterNoteScores: scores });
    assert.equal(made.status, 200);
    assert.deepEqual(made.body.roasterNotes, ["blueberry", "vanilla", "cacao"]);
    const url = `/api/brews/${made.body.id}`;
    const read = async (browser, suffix = "") => (await browser("GET", "/api/brews" + suffix)).body.find((b) => b.id === made.body.id);
    assert.equal((await sam("GET", `/api/inventory/${bag.id}`)).status, 404);
    assert.equal((await read(sam)).roasterNoteScore, null);
    for (const roasterNoteScores of [
      [{ note: "lemon", score: 5 }], [{ note: "blueberry", score: 0 }],
      [{ note: "blueberry", score: 2 }, { note: "Blueberry", score: 3 }],
    ]) assert.equal((await sam("PUT", url, { roasterNoteScores })).status, 400);
    const theirScores = [{ note: "blueberry", score: 5 }];
    assert.deepEqual((await sam("PUT", url, { roasterNoteScores: theirScores })).body.roasterNoteScores, theirScores);
    assert.equal((await read(admin)).roasterNoteScore, 2, "two answers, with cacao skipped");
    assert.equal((await read(admin, `?who=${samId}`)).roasterNoteScore, 5);
    assert.equal((await read(admin, "?who=household")).roasterNoteScore, 3.5, "each drinker's mean counts once");
    await admin("PUT", `/api/inventory/${bag.id}`, { name: bag.name, tastingNotes: ["Citrus"] });
    await sam("PUT", url, { rating: 4 });
    assert.deepEqual((await read(sam)).roasterNoteScores, theirScores, "editing an unrelated field keeps scores");
    await admin("DELETE", `/api/inventory/${bag.id}`);
    assert.deepEqual((await read(sam)).roasterNotes, made.body.roasterNotes, "the recorded notes survive bag changes and deletion");
    assert.equal((await admin("PUT", url, { brewerDrank: false })).body.roasterNoteScore, null);
    assert.equal((await read(admin, "?who=household")).roasterNoteScore, 5);
    assert.equal((await sam("PUT", url, { roasterNoteScores: [] })).body.roasterNoteScore, null);
    assert.equal((await read(admin, "?who=household")).roasterNoteScore, null);
    await admin("DELETE", url);
    // A bag with no notes yet: the brew keeps that empty list, so notes added to the bag later aren't offered on it.
    const plain = (await admin("POST", "/api/inventory", { name: "No Notes Lot" })).body;
    const early = (await admin("POST", "/api/brews", { doseG: 18, waterG: 300, inventoryId: plain.id })).body;
    assert.deepEqual(early.roasterNotes, []);
    await admin("PUT", `/api/inventory/${plain.id}`, { name: plain.name, tastingNotes: ["Plum"] });
    assert.equal((await admin("PUT", `/api/brews/${early.id}`, { roasterNoteScores: [{ note: "plum", score: 4 }] })).status, 400);
    await admin("DELETE", `/api/brews/${early.id}`);
    await admin("DELETE", `/api/inventory/${plain.id}`);
  } finally {
    await admin("PUT", "/api/settings", { sharing: before });
  }
});

test("the household keeps an admin; removing a member keeps the stash right", async () => {
  const users = (await admin("GET", "/api/users")).body;
  const samId = users.find((u) => u.username === "sam").id;
  assert.equal((await admin("PUT", "/api/users/1", { role: "member" })).status, 409, "the last admin stays an admin");
  assert.equal((await admin("DELETE", "/api/users/1")).status, 409, "you can't remove yourself");
  assert.equal((await admin("POST", "/api/auth/disable", { password: "longenough1" })).status, 409, "not while others are in the household");
  const bag = (await admin("GET", "/api/inventory")).body.find((b) => b.name === "Kiambu AA");
  assert.equal(bag.remainingG, 232);
  assert.equal((await admin("DELETE", `/api/users/${samId}`)).status, 200);
  assert.equal((await sam("GET", "/api/recipes")).status, 401);
  for (const t of ["recipes", "brews", "tastings", "board_editions", "picks", "refresh_candidates", "user_settings", "sessions", "api_tokens"])
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE userId=?`).get(samId).n, 0, t);
  assert.equal((await admin("GET", `/api/inventory/${bag.id}`)).body.remainingG, 232, "their brews' coffee stays used");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM inventory_items WHERE ownerId=?").get(samId).n, 0, "what they added is the admin's now");
});

test("export leaves out passwords; the admin can turn sign-in off again when alone", async () => {
  const ex = (await admin("GET", "/api/export")).body;
  assert.deepEqual(ex.users.map((u) => u.username), ["alex"]);
  assert.ok(!JSON.stringify(ex).includes("scrypt$"));
  assert.ok(Array.isArray(ex.user_settings) && Array.isArray(ex.discover_state));
  assert.equal((await admin("POST", "/api/auth/disable", { password: "wrong" })).status, 401);
  assert.equal((await admin("POST", "/api/auth/disable", { password: "longenough1" })).body.signin, false);
  assert.equal((await plain("GET", "/api/recipes")).status, 200);
});

test("an install from before households: data and settings become the admin's", async () => {
  const file = path.join(tmp, "old.db");
  const Database = (await import("better-sqlite3")).default;
  const old = new Database(file);
  old.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE refresh_state (id INTEGER PRIMARY KEY CHECK (id = 1), lastRunAt TEXT, lastStatus TEXT, lastNote TEXT);
    INSERT INTO settings VALUES ('defaultRatio', '15'), ('metrics', 'true');
    INSERT INTO refresh_state VALUES (1, '2026-01-05T08:00:00.000Z', 'published', 'old board');`);
  old.close();
  const d = openDb(file);
  assert.equal(d.prepare("SELECT role FROM users WHERE id=1").get().role, "admin");
  const { getSettings } = await import("../dist/server/settings.js");
  assert.equal(getSettings(d, 1).defaultRatio, 15);
  assert.equal(getSettings(d, 1).metrics, true);
  assert.equal(getSettings(d, 2).defaultRatio, 16, "someone new starts from the defaults");
  assert.equal(getSettings(d, 2).metrics, true, "… with the household's settings");
  assert.equal(d.prepare("SELECT lastNote FROM discover_state WHERE userId=1").get().lastNote, "old board");
  d.close();
});
