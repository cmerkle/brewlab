// Single sign-on: OpenID Connect against a stand-in provider (shaped like authentik's) and LDAP
// against a stand-in directory. Brewlab passwords keep working alongside.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-sso-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
process.env.OIDC_ALLOW_HTTP = "1"; // the stand-in provider is plain http on loopback

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { setLdapClientFactory, escapeFilter, ageOidcFlows, personFor, ldapSignIn } = await import("../dist/server/sso.js");
const { resetSigninLimits } = await import("../dist/server/auth.js");
const { SECRETS_FILE } = await import("../dist/server/secrets.js");

const { app, db } = createApp(openDb(path.join(tmp, "sso.db")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;

/* ---------- a stand-in OpenID provider ---------- */
const people = {
  "jo-code": { sub: "uuid-jo", preferred_username: "jo", name: "Jo", email: "jo@example.test", groups: ["brewlab-users"] },
  "kim-code": { sub: "uuid-kim", preferred_username: "kim", name: "Kim", email: "kim@example.test", groups: ["brewlab-users", "brewlab-admins"] },
  "out-code": { sub: "uuid-out", preferred_username: "out", name: "Outsider", groups: [] },
};
const issued = new Map(); // code → { person, nonce, challenge }
let lastAuthorize = null;
// The provider signs ID tokens (RS256) with this key and publishes it; "forged" uses another key.
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const forger = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", use: "sig", alg: "RS256" };
const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (claims, key = privateKey) => {
  const head = `${enc({ alg: "RS256", kid: "k1", typ: "JWT" })}.${enc(claims)}`;
  return `${head}.${crypto.sign("sha256", Buffer.from(head), key).toString("base64url")}`;
};
/** authentik without a signing key: HS256 with the client secret. */
const signHs = (claims, secret = "s3cret") => {
  const head = `${enc({ alg: "HS256", typ: "JWT" })}.${enc(claims)}`;
  return `${head}.${crypto.createHmac("sha256", secret).update(head).digest("base64url")}`;
};
let ALG = "RS256"; // what the stand-in provider signs ID tokens with: RS256 | HS256 | HS256-wrong
let ADVERTISED = ["RS256", "HS256"]; // what its discovery document says it signs with
let sidN = 0;
const idp = http.createServer(async (req, res) => {
  const u = new URL(req.url, IDP);
  const json = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (u.pathname === "/application/o/brewlab/.well-known/openid-configuration")
    return json({ issuer: `${IDP}/application/o/brewlab/`, authorization_endpoint: `${IDP}/authorize`, token_endpoint: `${IDP}/token`, userinfo_endpoint: `${IDP}/userinfo`, jwks_uri: `${IDP}/jwks`, end_session_endpoint: `${IDP}/end-session/`, id_token_signing_alg_values_supported: ADVERTISED });
  if (u.pathname === "/jwks") return json({ keys: [jwk] });
  if (u.pathname === "/token") {
    let body = "";
    for await (const c of req) body += c;
    const f = new URLSearchParams(body);
    const g = issued.get(f.get("code"));
    const verifierOk = g && crypto.createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") === g.challenge;
    if (!g || !verifierOk || f.get("client_secret") !== "s3cret" || f.get("client_id") !== "brewlab") return json({ error: "invalid_grant" }, 400);
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: g.iss ?? `${IDP}/application/o/brewlab/`, aud: "brewlab", iat: now, exp: now + 300, nonce: g.nonce, sid: `sid-${++sidN}`, ...people[f.get("code")] };
    const idToken = ALG === "HS256" ? signHs(claims) : ALG === "HS256-wrong" ? signHs(claims, "not-the-secret") : sign(claims, g.forged ? forger : privateKey);
    return json({ access_token: "at", token_type: "Bearer", id_token: idToken });
  }
  if (u.pathname === "/userinfo") return json({ sub: people[[...issued.keys()].at(-1)]?.sub });
  res.writeHead(404); res.end();
});
await new Promise((r) => idp.listen(0, "127.0.0.1", r));
const IDP = `http://127.0.0.1:${idp.address().port}`;
after(() => { server.close(); idp.close(); fs.rmSync(SECRETS_FILE, { force: true }); });

const cookieNamed = (r, name) => (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).find((c) => c.startsWith(`${name}=`)) ?? null;
const join = (...c) => c.filter(Boolean).join("; ");

test("first directory sign-in links only an unambiguous existing account", () => {
  const d = openDb(":memory:");
  const add = (name, username, email) => Number(d.prepare("INSERT INTO users (name, username, email, role, passwordHash, createdAt, updatedAt) VALUES (?, ?, ?, 'admin', 'local', '2026-01-01', '2026-01-01')").run(name, username, email).lastInsertRowid);
  const a = add("Alex", "alex-match", "alex@example.test");
  const b = add("Sam", "sam-match", "sam@example.test");
  const c = add("Casey", "casey-match", "casey@example.test");
  const cfg = { adminGroup: null, allowedGroup: null };
  const ident = (overrides) => ({ source: "oidc", externalId: "subject-1", username: "ALEX-MATCH", name: "Alex", email: null, groups: [], ...overrides });
  assert.equal(personFor(d, ident({ email: "unverified@example.test", emailVerified: false }), cfg), a, "username links case-insensitively");
  assert.equal(d.prepare("SELECT role FROM users WHERE id=?").get(a).role, "admin");
  assert.equal(d.prepare("SELECT email FROM users WHERE id=?").get(a).email, "alex@example.test", "an unverified email does not overwrite the saved email");
  assert.equal(personFor(d, ident({ username: "changed" }), cfg), a, "subsequent sign-in uses the identity");
  assert.throws(() => personFor(d, ident({ externalId: "subject-2", username: "sam-match", email: "casey@example.test", emailVerified: true }), cfg), /two different/);
  assert.equal(personFor(d, ident({ externalId: "subject-3", username: "different", email: "sam@example.test", emailVerified: true }), cfg), b, "verified email links");
  const unverified = personFor(d, ident({ externalId: "subject-4", username: "other", email: "alex@example.test", emailVerified: false }), cfg);
  assert.notEqual(unverified, a, "unverified email does not link");
  assert.notEqual(personFor(d, ident({ externalId: "subject-5", username: "casey-match" }), { ...cfg, linkExisting: false }), c, "automatic linking can be disabled");
  assert.throws(() => personFor(d, ident({ externalId: "subject-6", username: "casey-match" }), { ...cfg, allowedGroup: "members" }), /Only members/);
  d.close();
});

test("one account can sign in with both OIDC and LDAP without changing its data", () => {
  const d = openDb(":memory:");
  const cfg = { adminGroup: null, allowedGroup: null };
  const oidc = { source: "oidc", externalId: "subject-one", username: "shared-name", name: "Alex", email: null, groups: [] };
  const ldap = { source: "ldap", externalId: "directory-one", username: "shared-name", name: "Alex", email: null, groups: [] };
  const uid = personFor(d, oidc, cfg);
  d.prepare("UPDATE users SET role='admin' WHERE id=?").run(uid);
  assert.equal(personFor(d, ldap, cfg), uid);
  assert.equal(personFor(d, oidc, cfg), uid);
  assert.equal(personFor(d, ldap, cfg), uid);
  assert.equal(d.prepare("SELECT role FROM users WHERE id=?").get(uid).role, "admin");
  assert.deepEqual(d.prepare("SELECT source FROM user_identities WHERE userId=? ORDER BY source").all(uid).map((x) => x.source), ["ldap", "oidc"]);
  assert.throws(() => personFor(d, { ...ldap, externalId: "other-directory" }, cfg), /already linked/);
  d.close();
});

test("existing single-provider identities are preserved by the startup migration", () => {
  const file = path.join(tmp, "identity-migration.db");
  let d = openDb(file);
  d.prepare("UPDATE users SET authSource='oidc', externalId='legacy-oidc' WHERE id=1").run();
  d.close();
  d = openDb(file);
  assert.equal(d.prepare("SELECT userId FROM user_identities WHERE source='oidc' AND externalId='legacy-oidc'").get().userId, 1);
  d.close();
  d = openDb(file);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM user_identities WHERE userId=1").get().n, 1);
  d.close();
});

test("authentication method preferences survive a database reopen", () => {
  const file = path.join(tmp, "method-preferences.db");
  let d = openDb(file);
  d.prepare("UPDATE users SET localDisabled=1, oidcDisabled=1, ldapDisabled=0 WHERE id=1").run();
  d.close();
  d = openDb(file);
  assert.deepEqual(d.prepare("SELECT localDisabled, oidcDisabled, ldapDisabled FROM users WHERE id=1").get(), { localDisabled: 1, oidcDisabled: 1, ldapDisabled: 0 });
  d.close();
});

/** Brewlab → the provider: start a sign-in (or, with a session, a link) in a browser with this binding cookie. */
async function startFlow({ session = "", browser = "", link = false } = {}) {
  const r = link
    ? await fetch(`${BASE}/api/auth/oidc/link`, { method: "POST", headers: { cookie: join(session, browser), "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}" })
    : await fetch(`${BASE}/api/auth/oidc/start`, { redirect: "manual", headers: { cookie: join(session, browser) } });
  const target = link ? (await r.json()).url : r.headers.get("location");
  const to = new URL(target, BASE);
  return { to, browser: cookieNamed(r, "brewlab_oidc") ?? browser, error: to.href.startsWith(IDP) ? null : decodeURIComponent(to.searchParams.get("sso_error") ?? "") };
}
/** The provider → Brewlab (we play the provider's login for `code`). */
async function finishFlow(flow, code, { session = "", browser = flow.browser, tamper, state } = {}) {
  const q = flow.to.searchParams;
  issued.set(code, { nonce: tamper === "nonce" ? "other" : q.get("nonce"), challenge: q.get("code_challenge"), iss: tamper === "iss" ? "https://evil.example/" : undefined, forged: tamper === "sig" });
  const back = await fetch(`${BASE}/api/auth/oidc/callback?code=${code}&state=${state ?? q.get("state")}`, { redirect: "manual", headers: { cookie: join(session, browser) } });
  const loc = back.headers.get("location");
  return { location: loc, cookie: cookieNamed(back, "brewlab_session"), error: loc?.includes("sso_error") ? decodeURIComponent(new URL(loc, BASE).searchParams.get("sso_error")) : null };
}

/** The whole round trip in one browser. */
async function oidcSignIn(code, { cookie = "", link = false, tamper } = {}) {
  const flow = await startFlow({ session: cookie, link });
  if (flow.error) return { error: flow.error };
  lastAuthorize = flow.to;
  return finishFlow(flow, code, { session: cookie, tamper, state: tamper === "state" ? "forged" : undefined });
}
const H = (cookie) => ({ "content-type": "application/json", cookie, "sec-fetch-site": "same-origin" });
const call = async (cookie, method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: H(cookie), body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0] };
};

let admin = "";
test("SSO needs sign-in on, and the admin's settings keep secrets write-only", async () => {
  assert.equal((await call("", "PUT", "/api/auth/sso/oidc", { issuer: `${IDP}/application/o/brewlab/` })).status, 400, "sign-in off");
  admin = (await call("", "POST", "/api/auth/enable", { name: "Alex", username: "alex", password: "alexpassword" })).cookie;
  assert.equal((await call(admin, "PUT", "/api/auth/sso/oidc", { issuer: "not a url", clientId: "x", publicUrl: BASE })).status, 400);
  const r = await call(admin, "PUT", "/api/auth/sso/oidc", {
    issuer: `${IDP}/application/o/brewlab/`, clientId: "brewlab", clientSecret: "s3cret", publicUrl: `${BASE}/`, label: "authentik",
    adminGroup: "brewlab-admins", allowedGroup: "brewlab-users",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.oidc.hasSecret, true);
  assert.equal(r.body.oidc.redirectUri, `${BASE}/api/auth/oidc/callback`);
  assert.ok(!JSON.stringify(r.body).includes("s3cret"));
  // Saving again without the secret keeps it.
  await call(admin, "PUT", "/api/auth/sso/oidc", { ...r.body.oidc, clientSecret: "" });
  assert.equal((await call(admin, "GET", "/api/auth/sso")).body.oidc.hasSecret, true);
  assert.equal(JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")).sso.oidc.clientSecret, "s3cret");
  assert.equal((fs.statSync(SECRETS_FILE).mode & 0o777).toString(8), "600");
  assert.deepEqual((await (await fetch(`${BASE}/api/auth/me`)).json()).sso, { oidc: "authentik", ldap: false, email: false }, "the sign-in screen shows the button");
});

test("OIDC first sign-in joins an existing account and keeps its data and role", async () => {
  const added = await call(admin, "POST", "/api/users", { name: "Existing", username: "existing", email: "existing@example.test", password: "fictionalpassword", role: "admin" });
  assert.equal(added.status, 200);
  people["existing-code"] = { sub: "existing-subject", preferred_username: "EXISTING", email: "existing@example.test", email_verified: true, name: "Directory name", groups: ["brewlab-users"] };
  const before = (await call(admin, "GET", "/api/users")).body.length;
  const signed = await oidcSignIn("existing-code");
  assert.equal(signed.error, null);
  const me = (await call(signed.cookie, "GET", "/api/auth/me")).body;
  assert.equal(me.user.id, added.body.id);
  assert.equal(me.user.role, "admin");
  assert.equal(me.user.name, "Existing");
  assert.equal((await call(admin, "GET", "/api/users")).body.length, before);
  assert.equal((await call(admin, "DELETE", `/api/users/${added.body.id}`)).status, 200);
});

test("provider password recovery links are optional, public and limited to web URLs", async () => {
  const config = (await call(admin, "GET", "/api/auth/sso")).body.oidc;
  const invalid = await call(admin, "PUT", "/api/auth/sso/oidc", { ...config, recoveryUrl: "javascript:alert(1)" });
  assert.equal(invalid.status, 400);
  const updated = await call(admin, "PUT", "/api/auth/sso/oidc", { ...config, recoveryUrl: "https://identity.example.test/recover" });
  assert.equal(updated.status, 200);
  assert.equal((await call("", "GET", "/api/auth/me")).body.sso.oidcRecoveryUrl, "https://identity.example.test/recover");
  await call(admin, "PUT", "/api/auth/sso/oidc", { ...config, recoveryUrl: "" });
});

test("OIDC: the first sign-in creates the person; the admin group makes an admin", async () => {
  const jo = await oidcSignIn("jo-code");
  assert.equal(jo.error, null);
  assert.equal(jo.location, "/");
  assert.match(lastAuthorize.search, /code_challenge_method=S256/);
  assert.equal(lastAuthorize.searchParams.get("redirect_uri"), `${BASE}/api/auth/oidc/callback`);
  const me = (await call(jo.cookie, "GET", "/api/auth/me")).body;
  assert.deepEqual([me.user.name, me.user.username, me.user.role, me.account.linked], ["Jo", "jo", "member", "oidc"]);
  assert.equal((await call(jo.cookie, "DELETE", "/api/auth/me/link/oidc")).status, 409, "cannot unlink the only usable sign-in method");
  assert.deepEqual((await call(jo.cookie, "GET", "/api/auth/me")).body.account.links, ["oidc"]);
  // Again: the same person, not a second one.
  const again = await oidcSignIn("jo-code");
  assert.equal((await call(again.cookie, "GET", "/api/auth/me")).body.user.id, me.user.id);
  const kim = await oidcSignIn("kim-code");
  assert.equal((await call(kim.cookie, "GET", "/api/auth/me")).body.user.role, "admin");
  assert.equal((await call(kim.cookie, "GET", "/api/users")).status, 200, "an SSO admin is an admin");
});

test("OIDC: the allowed group, a forged state, a wrong issuer or nonce are refused", async () => {
  assert.match((await oidcSignIn("out-code")).error, /Only members of brewlab-users/);
  assert.match((await oidcSignIn("jo-code", { tamper: "state" })).error, /took too long|already used/);
  assert.match((await oidcSignIn("jo-code", { tamper: "iss" })).error, /different issuer/);
  assert.match((await oidcSignIn("jo-code", { tamper: "nonce" })).error, /doesn't match/);
  assert.match((await oidcSignIn("jo-code", { tamper: "sig" })).error, /signature/, "the ID token's signature is checked");
});

test("OIDC: a flow only finishes in the browser that started it, once, in time", async () => {
  // Started in browser A, finished in browser B (e.g. a link an attacker sends): refused, no session.
  const a = await startFlow();
  const b = await startFlow();
  assert.notEqual(a.browser, b.browser);
  const cross = await finishFlow(a, "jo-code", { browser: b.browser });
  assert.match(cross.error, /another browser/);
  assert.equal(cross.cookie, null);
  assert.match((await finishFlow(a, "jo-code", { browser: a.browser })).error, /already used/, "and the flow is gone");
  assert.match((await finishFlow(b, "jo-code", { browser: "" })).error, /took too long|already used|another browser/, "no binding cookie at all");
  // Unsolicited callback: no flow with that state.
  assert.match((await finishFlow(a, "jo-code", { state: "never-started-xxxxxxxxxxxx" })).error, /took too long|already used/);
  // Replay of a finished callback.
  const ok = await startFlow();
  assert.equal((await finishFlow(ok, "jo-code")).error, null);
  assert.match((await finishFlow(ok, "jo-code")).error, /already used/);
  // Expired.
  const late = await startFlow();
  ageOidcFlows(11 * 60_000);
  assert.match((await finishFlow(late, "jo-code")).error, /took too long/);
  // Two flows at once in the same browser both finish.
  const one = await startFlow();
  const two = await startFlow({ browser: one.browser });
  assert.equal(two.browser, one.browser, "the browser keeps its binding");
  assert.equal((await finishFlow(two, "jo-code")).error, null);
  assert.equal((await finishFlow(one, "kim-code")).error, null);
  // Changing the SSO settings ends flows in progress.
  const before = await startFlow();
  const cfg = (await call(admin, "GET", "/api/auth/sso")).body.oidc;
  await call(admin, "PUT", "/api/auth/sso/oidc", { ...cfg, clientSecret: "" });
  assert.match((await finishFlow(before, "jo-code")).error, /took too long|already used/);
});

/** A browser's cookie jar: keeps Path and Max-Age, and only sends a cookie to paths under its Path. */
class Jar {
  constructor() { this.c = new Map(); }
  take(res) {
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair, ...attrs] = line.split(";").map((x) => x.trim());
      const [name, ...v] = pair.split("=");
      const path = attrs.find((a) => /^path=/i.test(a))?.slice(5) ?? "/";
      const gone = attrs.some((a) => /^max-age=0$/i.test(a));
      if (gone) this.c.delete(name); else this.c.set(name, { value: v.join("="), path });
    }
    return res;
  }
  header(url) {
    const p = new URL(url, BASE).pathname;
    return [...this.c].filter(([, c]) => p === c.path || p.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`)).map(([n, c]) => `${n}=${c.value}`).join("; ");
  }
  fetch(url, init = {}) {
    return fetch(BASE + url, { redirect: "manual", ...init, headers: { ...(init.headers ?? {}), cookie: this.header(url) } }).then((r) => this.take(r));
  }
}

test("OIDC: signing out ends the browser's sign-ins in progress (with a real cookie jar)", async () => {
  const jar = new Jar();
  const start = await jar.fetch("/api/auth/oidc/start");
  const to = new URL(start.headers.get("location"));
  assert.ok(to.href.startsWith(IDP));
  assert.equal(jar.c.get("brewlab_oidc")?.path, "/api/auth", "the binding cookie reaches /api/auth/*, including sign-out");
  assert.ok(jar.header("/api/auth/logout").includes("brewlab_oidc="), "a browser sends it to the sign-out route");
  assert.ok(!jar.header("/api/recipes").includes("brewlab_oidc="), "and not to the rest of the app");
  const binding = jar.c.get("brewlab_oidc");
  await jar.fetch("/api/auth/logout", { method: "POST", headers: { "sec-fetch-site": "same-origin" } });
  assert.equal(jar.c.has("brewlab_oidc"), false, "sign-out clears the cookie");
  // Even with the old binding cookie put back, the provider's return finds no flow: the server forgot it.
  jar.c.set("brewlab_oidc", binding);
  issued.set("jo-code", { nonce: to.searchParams.get("nonce"), challenge: to.searchParams.get("code_challenge") });
  const back = await jar.fetch(`/api/auth/oidc/callback?code=jo-code&state=${to.searchParams.get("state")}`);
  assert.match(decodeURIComponent(back.headers.get("location") ?? ""), /sso_error=.*(took too long|already used)/);
  assert.equal(jar.c.has("brewlab_session"), false, "no session");
});

test("OIDC: linking is a same-origin POST, bound to the session that asked", async () => {
  const s1 = (await call("", "POST", "/api/auth/login", { username: "alex", password: "alexpassword" })).cookie;
  const s2 = (await call("", "POST", "/api/auth/login", { username: "alex", password: "alexpassword" })).cookie;
  people["link-code"] = { sub: "uuid-link", preferred_username: "alex.l", name: "Alex L", groups: ["brewlab-users"] };
  // The old GET way can't start a link any more (a link on another site could have triggered it).
  assert.match((await startFlow({ session: s1, link: false, })).error ?? "", /^$/);
  const get = await fetch(`${BASE}/api/auth/oidc/start?link=1`, { redirect: "manual", headers: { cookie: s1 } });
  assert.match(decodeURIComponent(get.headers.get("location")), /Settings → Account/);
  assert.equal((await fetch(`${BASE}/api/auth/oidc/link`, { method: "POST", headers: { cookie: s1, "content-type": "application/json", origin: "https://evil.example" }, body: "{}" })).status, 403, "not from another site");
  assert.equal((await fetch(`${BASE}/api/auth/oidc/link`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}" })).status, 401, "needs a session");
  // Finished with another session of the same person: refused.
  const f = await startFlow({ session: s1, link: true });
  assert.match((await finishFlow(f, "link-code", { session: s2 })).error, /another sign-in/);
  // Signing out ends that session's link flow.
  const g = await startFlow({ session: s2, link: true });
  await fetch(`${BASE}/api/auth/logout`, { method: "POST", headers: { cookie: join(s2, g.browser), "sec-fetch-site": "same-origin" } });
  assert.match((await finishFlow(g, "link-code", { session: s2 })).error, /took too long|already used/);
  // The same session: linked.
  const h = await startFlow({ session: s1, link: true });
  assert.equal((await finishFlow(h, "link-code", { session: s1 })).location, "/#/more/settings/you");
  assert.equal(db.prepare("SELECT externalId FROM users WHERE id=1").get().externalId, "uuid-link");
  await call(s1, "DELETE", "/api/auth/me/link");
});

test("OIDC: a plain-http provider needs OIDC_ALLOW_HTTP, and only on the local network", async () => {
  delete process.env.OIDC_ALLOW_HTTP;
  const cfg = (await call(admin, "GET", "/api/auth/sso")).body.oidc;
  await call(admin, "PUT", "/api/auth/sso/oidc", { ...cfg, clientSecret: "" }); // forget the checked configuration
  assert.match((await startFlow()).error, /isn't https/);
  process.env.OIDC_ALLOW_HTTP = "1";
  await call(admin, "PUT", "/api/auth/sso/oidc", { ...cfg, clientSecret: "" });
  assert.equal((await startFlow()).error, null);
});

test("OIDC: ID tokens signed with the client secret (authentik without a signing key) work; a wrong secret doesn't", async () => {
  ALG = "HS256";
  const ok = await oidcSignIn("jo-code");
  assert.equal(ok.error, null, "HS256 with the client secret is accepted");
  ALG = "HS256-wrong";
  assert.match((await oidcSignIn("jo-code")).error, /signature/);
  ALG = "RS256";
});

test("OIDC: a signing key added in the provider works at once, whatever its discovery document lists", async () => {
  // authentik before a signing key: advertises HS256. Then a key is added and tokens come signed RS256.
  ADVERTISED = ["HS256"];
  ALG = "RS256";
  const cfg = (await call(admin, "GET", "/api/auth/sso")).body.oidc;
  await call(admin, "PUT", "/api/auth/sso/oidc", { ...cfg, clientSecret: "" }); // Brewlab reads the provider's document afresh
  assert.equal((await oidcSignIn("jo-code")).error, null, "RS256 accepted although only HS256 is advertised");
  ADVERTISED = ["RS256"];
  ALG = "HS256";
  assert.equal((await oidcSignIn("jo-code")).error, null, "and the other way round");
  ALG = "HS256-wrong";
  assert.match((await oidcSignIn("jo-code")).error, /signature/, "the signature still decides");
  ALG = "RS256";
  ADVERTISED = ["RS256", "HS256"];
});

/** A back-channel logout token, as the provider would send it. */
const logoutToken = (claims, { key = privateKey, hs = false } = {}) => {
  const now = Math.floor(Date.now() / 1000);
  const c = { iss: `${IDP}/application/o/brewlab/`, aud: "brewlab", iat: now, jti: crypto.randomUUID(), events: { "http://schemas.openid.net/event/backchannel-logout": {} }, ...claims };
  return hs ? signHs(c) : sign(c, key);
};
const backchannel = (token) => fetch(`${BASE}/api/auth/oidc/backchannel-logout`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ logout_token: token }) });
const sessionOk = async (cookie) => (await fetch(`${BASE}/api/recipes`, { headers: { cookie } })).status === 200;

test("OIDC sign-out: signing out of Brewlab sends you to the provider's sign-out (when on)", async () => {
  const jo = await oidcSignIn("jo-code");
  const out = await call(jo.cookie, "POST", "/api/auth/logout");
  const u = new URL(out.body.logoutUrl);
  assert.equal(`${u.origin}${u.pathname}`, `${IDP}/end-session/`);
  assert.ok(u.searchParams.get("id_token_hint"), "with the ID token as a hint");
  assert.equal(u.searchParams.get("post_logout_redirect_uri"), `${BASE}/`, "and back to Brewlab after");
  // A password session has nothing to sign out of.
  const pw = (await call("", "POST", "/api/auth/login", { username: "alex", password: "alexpassword" })).cookie;
  assert.equal((await call(pw, "POST", "/api/auth/logout")).body.logoutUrl, null);
  // Off: signing out stays in Brewlab.
  const cfg = (await call(admin, "GET", "/api/auth/sso")).body.oidc;
  assert.equal(cfg.logoutProvider, true, "on by default");
  assert.equal(cfg.logoutUri, `${BASE}/api/auth/oidc/backchannel-logout`);
  await call(admin, "PUT", "/api/auth/sso/oidc", { ...cfg, clientSecret: "", logoutProvider: false });
  const jo2 = await oidcSignIn("jo-code");
  assert.equal((await call(jo2.cookie, "POST", "/api/auth/logout")).body.logoutUrl, null);
  await call(admin, "PUT", "/api/auth/sso/oidc", { ...cfg, clientSecret: "", logoutProvider: true });
});

test("OIDC back-channel logout: the provider ends Brewlab sessions; forged, replayed or malformed tokens don't", async () => {
  const a = await oidcSignIn("jo-code");
  const b = await oidcSignIn("jo-code");
  const sidOf = (cookie) => db.prepare("SELECT sid FROM sessions WHERE tokenHash=?").get(crypto.createHash("sha256").update(cookie.split("=")[1]).digest("hex")).sid;
  const [sa, sb] = [sidOf(a.cookie), sidOf(b.cookie)];
  assert.ok(sa && sb && sa !== sb, "each sign-in keeps the provider's session id");
  // Refused, and nothing ends:
  for (const [why, t] of [
    ["another key", logoutToken({ sid: sa }, { key: forger })],
    ["no logout event", logoutToken({ sid: sa, events: {} })],
    ["a nonce", logoutToken({ sid: sa, nonce: "x" })],
    ["another audience", logoutToken({ sid: sa, aud: "someone-else" })],
    ["too old", logoutToken({ sid: sa, iat: Math.floor(Date.now() / 1000) - 3600 })],
    ["no one named", logoutToken({})],
  ]) assert.equal((await backchannel(t)).status, 400, why);
  assert.ok(await sessionOk(a.cookie) && await sessionOk(b.cookie), "both sessions still work");
  // By session id: only that session ends.
  const t1 = logoutToken({ sid: sa });
  assert.equal((await backchannel(t1)).status, 200);
  assert.equal(await sessionOk(a.cookie), false, "that session ended");
  assert.equal(await sessionOk(b.cookie), true, "the other didn't");
  assert.equal((await backchannel(t1)).status, 400, "the same token can't be used twice");
  // By subject (and signed with the client secret): all of that person's single sign-on sessions.
  assert.equal((await backchannel(logoutToken({ sub: "uuid-jo" }, { hs: true }))).status, 200);
  assert.equal(await sessionOk(b.cookie), false);
  // A password session of the admin is untouched by someone else's logout.
  const pw = (await call("", "POST", "/api/auth/login", { username: "alex", password: "alexpassword" })).cookie;
  await backchannel(logoutToken({ sub: "uuid-jo" }));
  assert.equal(await sessionOk(pw), true);
});

test("OIDC: link an existing Brewlab account; its password still works", async () => {
  // Kim's code is taken; link Alex to a new identity.
  people["alex-code"] = { sub: "uuid-alex", preferred_username: "alex.smith", name: "Alex Smith", groups: ["brewlab-users"] };
  const r = await oidcSignIn("alex-code", { cookie: admin, link: true });
  assert.equal(r.location, "/#/more/settings/you");
  const signedIn = await oidcSignIn("alex-code");
  const me = (await call(signedIn.cookie, "GET", "/api/auth/me")).body;
  assert.deepEqual([me.user.id, me.user.name, me.user.role], [1, "Alex", "admin"], "the linked account, role kept (it has a password)");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "alex", password: "alexpassword" })).status, 200);
  assert.equal((await call(admin, "DELETE", "/api/auth/me/link")).status, 200);
  const jo = await oidcSignIn("jo-code");
  assert.equal((await call(jo.cookie, "DELETE", "/api/auth/me/link")).status, 409, "no password to fall back on");
  // … until they set one (no current password needed when there isn't one).
  assert.equal((await call(jo.cookie, "PUT", "/api/auth/me", { password: "jospassword" })).status, 200);
  assert.equal((await call("", "POST", "/api/auth/login", { username: "jo", password: "jospassword" })).status, 200);
});

/* ---------- a stand-in LDAP directory ---------- */
const DIR = {
  "cn=sam,ou=users,dc=ldap,dc=goauthentik,dc=io": { password: "sams-ldap-pw", cn: "sam", uid: "opaque-directory-id", displayName: "Sam Lee", mail: "sam@example.test", entryUUID: "e-sam", memberOf: ["cn=brewlab-users,ou=groups,dc=ldap,dc=goauthentik,dc=io"] },
  "cn=lee,ou=users,dc=ldap,dc=goauthentik,dc=io": { password: "lees-ldap-pw", cn: "lee", displayName: "Lee", entryUUID: "e-lee", memberOf: ["cn=brewlab-users,ou=groups,dc=ldap,dc=goauthentik,dc=io", "cn=brewlab-admins,ou=groups,dc=ldap,dc=goauthentik,dc=io"] },
};
const filters = [];
const ldapSteps = [];
let ldapTlsFails = false;
let ldapBindFailure = null;
const ldapClients = [];
setLdapClientFactory((config, purpose) => { ldapClients.push({ config, purpose }); return ({
  async startTLS() { ldapSteps.push("tls"); if (ldapTlsFails) throw new Error("TLS failed"); },
  async bind(dn, pw) {
    ldapSteps.push("bind");
    if (dn === "cn=ldapservice,ou=users,dc=ldap,dc=goauthentik,dc=io" && pw === "svc-pw") return;
    if (ldapBindFailure) throw ldapBindFailure;
    if (DIR[dn] && DIR[dn].password === pw) return;
    throw Object.assign(new Error("Invalid credentials"), { code: 49 });
  },
  async search(base, opts) {
    filters.push(opts.filter);
    const m = /^\(cn=(.*)\)$/.exec(opts.filter);
    const hits = Object.entries(DIR).filter(([dn, e]) => dn.endsWith(base) && m && e.cn === m[1]).map(([dn, e]) => ({ dn, ...e, password: undefined }));
    return { searchEntries: hits, searchReferences: [] };
  },
  async unbind() {},
}); });

test("LDAP: sign in with the directory's password; groups decide who may and who's admin", async () => {
  resetSigninLimits();
  const r = await call(admin, "PUT", "/api/auth/sso/ldap", {
    url: "ldap://authentik-ldap:389", bindDn: "cn=ldapservice,ou=users,dc=ldap,dc=goauthentik,dc=io", bindPassword: "svc-pw",
    baseDn: "ou=users,dc=ldap,dc=goauthentik,dc=io", userFilter: "(cn={username})", adminGroup: "brewlab-admins", allowedGroup: "brewlab-users",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ldap.bindTimeoutSeconds, 120);
  assert.equal(r.body.ldap.hasBindPassword, true);
  assert.equal((await call(admin, "POST", "/api/auth/sso/ldap/test", { username: "lee" })).body.message, "Found cn=lee,ou=users,dc=ldap,dc=goauthentik,dc=io, in 2 groups (an admin).");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "wrong" })).status, 401);
  const sam = await call("", "POST", "/api/auth/login", { username: "sam", password: "sams-ldap-pw" });
  assert.equal(sam.status, 200);
  assert.deepEqual([sam.body.user.name, sam.body.user.role], ["Sam Lee", "member"]);
  assert.equal(sam.body.user.username, "sam", "authentik's opaque uid is not used as the username");
  assert.equal(ldapClients.at(-1).purpose, "user");
  assert.equal(ldapClients.at(-1).config.bindTimeoutSeconds, 120);
  assert.ok(ldapSteps.indexOf("tls") < ldapSteps.indexOf("bind"), "StartTLS precedes binds");
  const lee = await call("", "POST", "/api/auth/login", { username: "lee", password: "lees-ldap-pw" });
  assert.equal(lee.body.user.role, "admin");
  // Out of the admin group next time: a member again.
  DIR["cn=lee,ou=users,dc=ldap,dc=goauthentik,dc=io"].memberOf.pop();
  assert.equal((await call("", "POST", "/api/auth/login", { username: "lee", password: "lees-ldap-pw" })).body.user.role, "member");
  // Out of the allowed group: refused.
  DIR["cn=lee,ou=users,dc=ldap,dc=goauthentik,dc=io"].memberOf = [];
  assert.equal((await call("", "POST", "/api/auth/login", { username: "lee", password: "lees-ldap-pw" })).status, 403);
  // Brewlab's own password still wins for a Brewlab account.
  assert.equal((await call("", "POST", "/api/auth/login", { username: "alex", password: "alexpassword" })).status, 200);
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "" })).status, 401, "no anonymous binds");
});

test("LDAP MFA timeout is configurable and reported separately from wrong credentials", async () => {
  resetSigninLimits();
  const config = (await call(admin, "GET", "/api/auth/sso")).body.ldap;
  assert.equal((await call(admin, "PUT", "/api/auth/sso/ldap", { ...config, bindTimeoutSeconds: 301 })).status, 400);
  assert.equal((await call(admin, "PUT", "/api/auth/sso/ldap", { ...config, bindTimeoutSeconds: 180 })).body.ldap.bindTimeoutSeconds, 180);
  ldapBindFailure = new Error("BindRequest: Operation timed out");
  try {
    const r = await call("", "POST", "/api/auth/login", { username: "sam", password: "directory-password" });
    assert.equal(r.status, 504);
    assert.match(r.body.error, /timed out.*MFA/i);
    assert.equal(ldapClients.at(-1).config.bindTimeoutSeconds, 180);
  } finally { ldapBindFailure = null; }
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "wrong" })).status, 401);
  await call(admin, "PUT", "/api/auth/sso/ldap", { ...config, bindTimeoutSeconds: 120 });
});

test("an OIDC user's first LDAP sign-in opens the same household account", async () => {
  resetSigninLimits();
  const dn = "cn=both-person,ou=users,dc=ldap,dc=goauthentik,dc=io";
  people["both-code"] = { sub: "both-oidc", preferred_username: "both-person", name: "Both", groups: ["brewlab-users"] };
  DIR[dn] = { cn: "both-person", uid: "opaque-id", entryUUID: "both-ldap", password: "directory-password", memberOf: ["cn=brewlab-users,ou=groups,dc=ldap,dc=goauthentik,dc=io"] };
  const oidc = await oidcSignIn("both-code");
  assert.equal(oidc.error, null);
  const first = (await call(oidc.cookie, "GET", "/api/auth/me")).body.user;
  const n = (await call(admin, "GET", "/api/users")).body.length;
  const ldap = await call("", "POST", "/api/auth/login", { username: "both-person", password: "directory-password" });
  assert.equal(ldap.status, 200);
  assert.equal(ldap.body.user.id, first.id);
  assert.equal((await call(admin, "GET", "/api/users")).body.length, n);
  assert.deepEqual((await call(ldap.cookie, "GET", "/api/auth/me")).body.account.links, ["ldap", "oidc"]);
  assert.equal((await call(ldap.cookie, "PUT", "/api/auth/me", { password: "local-password" })).status, 200);
  db.prepare("INSERT INTO password_tokens (tokenHash, userId, purpose, createdAt, expiresAt) VALUES ('pending-reset', ?, 'reset', '2025-01-01', '2099-01-01')").run(first.id);
  assert.equal((await call(ldap.cookie, "PUT", "/api/auth/me/methods/local", { enabled: false })).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM password_tokens WHERE userId=? AND purpose='reset'").get(first.id).n, 0, "disabling local login invalidates pending resets");
  assert.deepEqual((await call(ldap.cookie, "GET", "/api/auth/me")).body.account.methods, { local: false, oidc: true, ldap: true });
  assert.equal((await call("", "POST", "/api/auth/login", { username: "both-person", password: "local-password" })).status, 401, "disabled local password cannot sign in");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "both-person", password: "directory-password" })).status, 200, "LDAP remains usable");
  assert.equal((await call(ldap.cookie, "PUT", "/api/auth/me/methods/oidc", { enabled: false })).status, 200);
  assert.match((await oidcSignIn("both-code")).error, /disabled/);
  assert.equal((await call(ldap.cookie, "PUT", "/api/auth/me/methods/ldap", { enabled: false })).status, 409, "cannot disable the last usable method");
  assert.equal((await call(ldap.cookie, "PUT", "/api/auth/me/methods/oidc", { enabled: true })).status, 200);
  assert.equal((await oidcSignIn("both-code")).error, null);
  assert.equal((await call(ldap.cookie, "PUT", "/api/auth/me/methods/ldap", { enabled: false })).status, 200);
  assert.equal((await call("", "POST", "/api/auth/login", { username: "both-person", password: "directory-password" })).status, 403, "disabled LDAP cannot sign in");
  assert.equal((await call(ldap.cookie, "PUT", "/api/auth/me/methods/ldap", { enabled: true })).status, 200);
  assert.equal((await call(ldap.cookie, "PUT", "/api/auth/me/methods/local", { enabled: true })).status, 200);
  assert.equal((await call("", "POST", "/api/auth/login", { username: "both-person", password: "local-password" })).status, 200);
  assert.equal((await call(admin, "PUT", "/api/auth/me/methods/local", { enabled: false })).status, 409, "the final recovery admin keeps local sign-in");
  assert.equal((await call(ldap.cookie, "DELETE", "/api/auth/me/link/oidc")).status, 200);
  assert.deepEqual((await call(ldap.cookie, "GET", "/api/auth/me")).body.account.links, ["ldap"]);
  assert.equal(db.prepare("SELECT authSource FROM users WHERE id=?").get(first.id).authSource, "ldap", "legacy link follows the remaining method");
  assert.equal((await oidcSignIn("both-code")).error, null, "OIDC can be linked again");
  assert.equal((await call(ldap.cookie, "DELETE", "/api/auth/me/link/ldap")).status, 200);
  assert.deepEqual((await call(ldap.cookie, "GET", "/api/auth/me")).body.account.links, ["oidc"]);
  assert.equal(db.prepare("SELECT authSource FROM users WHERE id=?").get(first.id).authSource, "oidc");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "both-person", password: "directory-password" })).body.user.id, first.id, "LDAP can be linked again");
  assert.equal((await call(admin, "PUT", `/api/users/${first.id}`, { ldapOnly: true })).status, 200);
  assert.equal((await call(ldap.cookie, "DELETE", "/api/auth/me/link/ldap")).status, 401, "enabling LDAP-only ends other sessions");
  assert.match((await oidcSignIn("both-code")).error, /requires LDAP/);
  const only = await call("", "POST", "/api/auth/login", { username: "both-person", password: "directory-password" });
  assert.equal(only.status, 200);
  assert.equal((await call(only.cookie, "PUT", "/api/auth/me/methods/ldap", { enabled: false })).status, 409, "LDAP required by admin cannot be disabled");
  assert.equal((await call(only.cookie, "PUT", "/api/auth/me/methods/oidc", { enabled: true })).status, 409, "LDAP-only cannot be bypassed");
  assert.equal((await call(only.cookie, "DELETE", "/api/auth/me/link/ldap")).status, 409, "required LDAP cannot be unlinked");
  assert.equal((await call(only.cookie, "DELETE", "/api/auth/me/link/oidc")).status, 200, "OIDC can be unlinked independently");
  assert.equal((await call(admin, "DELETE", `/api/users/${first.id}`)).status, 200);
  delete DIR[dn]; delete people["both-code"];
});

test("LDAP: a failed StartTLS never sends a bind password", async () => {
  ldapSteps.length = 0; ldapTlsFails = true;
  try {
    await assert.rejects(() => ldapSignIn("sam", "sams-ldap-pw"), /TLS failed/);
    assert.deepEqual(ldapSteps, ["tls"]);
  } finally { ldapTlsFails = false; }
});

test("LDAP-only requires directory authentication and keeps a local recovery admin", async () => {
  resetSigninLimits();
  const row = db.prepare("SELECT * FROM users WHERE authSource='ldap' AND externalId='e-sam'").get();
  assert.ok(row);
  assert.equal((await call(admin, "PUT", `/api/users/${row.id}`, { password: "local-secret" })).status, 200);
  const old = await call("", "POST", "/api/auth/login", { username: "sam", password: "local-secret" });
  const resetToken = "fictional-reset-token-for-testing";
  db.prepare("INSERT INTO password_tokens (tokenHash, userId, purpose, createdAt, expiresAt) VALUES (?, ?, 'reset', ?, ?)").run(crypto.createHash("sha256").update(resetToken).digest("hex"), row.id, new Date().toISOString(), new Date(Date.now() + 3600000).toISOString());
  assert.equal((await call(admin, "PUT", `/api/users/${row.id}`, { ldapOnly: true })).status, 200);
  assert.equal((await call(old.cookie, "GET", "/api/recipes")).status, 401, "other sessions are signed out");
  assert.equal((await call("", "POST", "/api/auth/reset", { token: resetToken, password: "new-password" })).status, 410, "reset cannot bypass LDAP-only");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "local-secret" })).status, 401);
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "sams-ldap-pw" })).status, 200);
  assert.equal((await call(admin, "PUT", "/api/users/1", { ldapOnly: true })).status, 409, "unlinked account cannot require LDAP");
  assert.equal((await call(admin, "PUT", `/api/users/${row.id}`, { ldapOnly: false })).status, 200);
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "local-secret" })).status, 200);
});

test("last local-password admin cannot become LDAP-only or be demoted", async () => {
  const d = db.prepare("SELECT * FROM users WHERE id=1").get();
  db.prepare("UPDATE users SET authSource='ldap', externalId='local-admin-directory' WHERE id=1").run();
  try {
    assert.equal((await call(admin, "PUT", "/api/users/1", { ldapOnly: true })).status, 409);
    assert.equal((await call(admin, "PUT", "/api/users/1", { role: "member" })).status, 409);
  } finally { db.prepare("UPDATE users SET authSource=?, externalId=? WHERE id=1").run(d.authSource, d.externalId); }
});

test("LDAP: binary GUIDs are lossless, and legacy IDs are not silently reassigned", async () => {
  const a = "cn=guid-a,ou=users,dc=ldap,dc=goauthentik,dc=io";
  const b = "cn=guid-b,ou=users,dc=ldap,dc=goauthentik,dc=io";
  DIR[a] = { password: "password-a", cn: "guid-a", objectGUID: Buffer.from([0xff]) };
  DIR[b] = { password: "password-b", cn: "guid-b", objectGUID: Buffer.from([0xfe]) };
  const one = await ldapSignIn("guid-a", "password-a");
  const two = await ldapSignIn("guid-b", "password-b");
  assert.notEqual(one.externalId, two.externalId);
  assert.equal(one.legacyExternalId, two.legacyExternalId, "the old UTF-8 conversion collided");
  const d = openDb(":memory:");
  d.prepare("INSERT INTO users (name, username, role, authSource, externalId, createdAt, updatedAt) VALUES ('Legacy', 'legacy-guid', 'member', 'ldap', ?, ?, ?)").run(one.legacyExternalId, new Date().toISOString(), new Date().toISOString());
  assert.throws(() => personFor(d, one, { adminGroup: null, allowedGroup: null }), /older binary ID/);
  assert.throws(() => personFor(d, two, { adminGroup: null, allowedGroup: null }), /older binary ID/);
  d.close(); delete DIR[a]; delete DIR[b];
});

test("LDAP: what's typed can't change the search filter", async () => {
  assert.equal(escapeFilter("*)(cn=*"), "\\2a\\29\\28cn=\\2a");
  filters.length = 0;
  assert.equal((await call("", "POST", "/api/auth/login", { username: "*", password: "anything" })).status, 401);
  assert.deepEqual(filters, ["(cn=\\2a)"]);
});

test("the online demo turns SSO settings away; members can't see them", async () => {
  const { blocked } = await import("../dist/server/demo.js");
  assert.ok(blocked("PUT", "/api/auth/sso/oidc") && blocked("GET", "/api/auth/oidc/start") && blocked("POST", "/api/auth/oidc/link"));
  const jo = (await call("", "POST", "/api/auth/login", { username: "jo", password: "jospassword" })).cookie;
  assert.equal((await call(jo, "GET", "/api/auth/sso")).status, 403);
});
