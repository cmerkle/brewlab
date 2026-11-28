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

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { setLdapClientFactory, escapeFilter } = await import("../dist/server/sso.js");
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
const idp = http.createServer(async (req, res) => {
  const u = new URL(req.url, IDP);
  const json = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (u.pathname === "/application/o/brewlab/.well-known/openid-configuration")
    return json({ issuer: `${IDP}/application/o/brewlab/`, authorization_endpoint: `${IDP}/authorize`, token_endpoint: `${IDP}/token`, userinfo_endpoint: `${IDP}/userinfo` });
  if (u.pathname === "/token") {
    let body = "";
    for await (const c of req) body += c;
    const f = new URLSearchParams(body);
    const g = issued.get(f.get("code"));
    const verifierOk = g && crypto.createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") === g.challenge;
    if (!g || !verifierOk || f.get("client_secret") !== "s3cret" || f.get("client_id") !== "brewlab") return json({ error: "invalid_grant" }, 400);
    const claims = { iss: g.iss ?? `${IDP}/application/o/brewlab/`, aud: "brewlab", exp: Math.floor(Date.now() / 1000) + 300, nonce: g.nonce, ...people[f.get("code")] };
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    return json({ access_token: "at", id_token: `${enc({ alg: "RS256" })}.${enc(claims)}.sig` });
  }
  if (u.pathname === "/userinfo") return json({});
  res.writeHead(404); res.end();
});
await new Promise((r) => idp.listen(0, "127.0.0.1", r));
const IDP = `http://127.0.0.1:${idp.address().port}`;
after(() => { server.close(); idp.close(); fs.rmSync(SECRETS_FILE, { force: true }); });

/** The browser's round trip: Brewlab → provider (we play the provider's login) → Brewlab. */
async function oidcSignIn(code, { cookie = "", link = false, tamper } = {}) {
  const start = await fetch(`${BASE}/api/auth/oidc/start${link ? "?link=1" : ""}`, { redirect: "manual", headers: { cookie } });
  const to = new URL(start.headers.get("location"));
  if (!to.href.startsWith(IDP)) return { error: decodeURIComponent(to.searchParams.get("sso_error") ?? "") };
  lastAuthorize = to;
  const q = to.searchParams;
  issued.set(code, { nonce: tamper === "nonce" ? "other" : q.get("nonce"), challenge: q.get("code_challenge"), iss: tamper === "iss" ? "https://evil.example/" : undefined });
  const back = await fetch(`${BASE}/api/auth/oidc/callback?code=${code}&state=${tamper === "state" ? "forged" : q.get("state")}`, { redirect: "manual", headers: { cookie } });
  const loc = back.headers.get("location");
  const set = back.headers.get("set-cookie");
  return { location: loc, cookie: set ? set.split(";")[0] : null, error: loc?.includes("sso_error") ? decodeURIComponent(new URL(loc, BASE).searchParams.get("sso_error")) : null };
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

test("OIDC: the first sign-in creates the person; the admin group makes an admin", async () => {
  const jo = await oidcSignIn("jo-code");
  assert.equal(jo.error, null);
  assert.equal(jo.location, "/");
  assert.match(lastAuthorize.search, /code_challenge_method=S256/);
  assert.equal(lastAuthorize.searchParams.get("redirect_uri"), `${BASE}/api/auth/oidc/callback`);
  const me = (await call(jo.cookie, "GET", "/api/auth/me")).body;
  assert.deepEqual([me.user.name, me.user.username, me.user.role, me.account.linked], ["Jo", "jo", "member", "oidc"]);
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
  "cn=sam,ou=users,dc=ldap,dc=goauthentik,dc=io": { password: "sams-ldap-pw", cn: "sam", displayName: "Sam Lee", mail: "sam@example.test", entryUUID: "e-sam", memberOf: ["cn=brewlab-users,ou=groups,dc=ldap,dc=goauthentik,dc=io"] },
  "cn=lee,ou=users,dc=ldap,dc=goauthentik,dc=io": { password: "lees-ldap-pw", cn: "lee", displayName: "Lee", entryUUID: "e-lee", memberOf: ["cn=brewlab-users,ou=groups,dc=ldap,dc=goauthentik,dc=io", "cn=brewlab-admins,ou=groups,dc=ldap,dc=goauthentik,dc=io"] },
};
const filters = [];
setLdapClientFactory(() => ({
  async bind(dn, pw) {
    if (dn === "cn=ldapservice,ou=users,dc=ldap,dc=goauthentik,dc=io" && pw === "svc-pw") return;
    if (DIR[dn] && DIR[dn].password === pw) return;
    throw new Error("Invalid credentials");
  },
  async search(base, opts) {
    filters.push(opts.filter);
    const m = /^\(cn=(.*)\)$/.exec(opts.filter);
    const hits = Object.entries(DIR).filter(([dn, e]) => dn.endsWith(base) && m && e.cn === m[1]).map(([dn, e]) => ({ dn, ...e, password: undefined }));
    return { searchEntries: hits, searchReferences: [] };
  },
  async unbind() {},
}));

test("LDAP: sign in with the directory's password; groups decide who may and who's admin", async () => {
  resetSigninLimits();
  const r = await call(admin, "PUT", "/api/auth/sso/ldap", {
    url: "ldap://authentik-ldap:389", bindDn: "cn=ldapservice,ou=users,dc=ldap,dc=goauthentik,dc=io", bindPassword: "svc-pw",
    baseDn: "ou=users,dc=ldap,dc=goauthentik,dc=io", userFilter: "(cn={username})", adminGroup: "brewlab-admins", allowedGroup: "brewlab-users",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ldap.hasBindPassword, true);
  assert.equal((await call(admin, "POST", "/api/auth/sso/ldap/test", { username: "lee" })).body.message, "Found cn=lee,ou=users,dc=ldap,dc=goauthentik,dc=io, in 2 groups (an admin).");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "wrong" })).status, 401);
  const sam = await call("", "POST", "/api/auth/login", { username: "sam", password: "sams-ldap-pw" });
  assert.equal(sam.status, 200);
  assert.deepEqual([sam.body.user.name, sam.body.user.role], ["Sam Lee", "member"]);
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

test("LDAP: what's typed can't change the search filter", async () => {
  assert.equal(escapeFilter("*)(cn=*"), "\\2a\\29\\28cn=\\2a");
  filters.length = 0;
  assert.equal((await call("", "POST", "/api/auth/login", { username: "*", password: "anything" })).status, 401);
  assert.deepEqual(filters, ["(cn=\\2a)"]);
});

test("the online demo turns SSO settings away; members can't see them", async () => {
  const { blocked } = await import("../dist/server/demo.js");
  assert.ok(blocked("PUT", "/api/auth/sso/oidc") && blocked("GET", "/api/auth/oidc/start"));
  const jo = (await call("", "POST", "/api/auth/login", { username: "jo", password: "jospassword" })).cookie;
  assert.equal((await call(jo, "GET", "/api/auth/sso")).status, 403);
});
