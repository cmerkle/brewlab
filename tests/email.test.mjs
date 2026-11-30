// Email: password-reset links and invites through the household's SMTP server (a stand-in here,
// capturing what would be sent).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-email-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { setMailTransport, emailTemplate } = await import("../dist/server/mail.js");
const { resetSigninLimits } = await import("../dist/server/auth.js");
const { SECRETS_FILE } = await import("../dist/server/secrets.js");

const sent = [];
let failNext = false;
setMailTransport((c) => ({ async sendMail(m) { if (failNext) { failNext = false; throw new Error("550 mailbox unavailable"); } sent.push({ ...m, via: c.host }); } }));

const { app, db } = createApp(openDb(path.join(tmp, "email.db")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const call = async (cookie, method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json", cookie, "sec-fetch-site": "same-origin" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0] };
};
const linkIn = (m) => /\/#\/reset\/([A-Za-z0-9_-]+)/.exec(m.text)?.[1];

test("email templates include accessible inline branding and escape user content", () => {
  for (const kind of ["invite", "reset", "test"]) {
    const m = emailTemplate(kind, { name: "<Alex & Sam>", username: "alex<test>", link: "https://brewlab.example.test/#/reset/example" });
    assert.match(m.html, /cid:brewlab-wordmark/);
    assert.match(m.html, /cid:brewlab-wordmark-dark/);
    assert.match(m.html, /prefers-color-scheme:dark/);
    assert.match(m.html, /alt="Brewlab"/);
    assert.doesNotMatch(m.html, /<Alex/);
    assert.ok(m.text.length > 0);
    if (kind !== "test") assert.match(m.html, /&lt;Alex &amp; Sam&gt;/);
  }
});

let admin = "";
test("the admin sets up email; the password is write-only", async () => {
  admin = (await call("", "POST", "/api/auth/enable", { name: "Alex", username: "alex", password: "alexpassword" })).cookie;
  assert.equal((await call("", "POST", "/api/auth/forgot", { login: "alex" })).status, 400, "no email set up yet");
  assert.equal((await call(admin, "PUT", "/api/auth/smtp", { host: "smtp.example.test", from: "nobody" })).status, 400);
  const r = await call(admin, "PUT", "/api/auth/smtp", {
    host: "smtp.example.test", port: 587, security: "starttls", user: "brewlab", pass: "mail-secret", from: "Brewlab <brewlab@example.test>", publicUrl: "https://brewlab.example.test/",
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.smtp.hasPassword, true);
  assert.ok(!JSON.stringify(r.body).includes("mail-secret"));
  assert.equal(JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")).smtp.pass, "mail-secret");
  assert.equal((await (await fetch(`${BASE}/api/auth/me`)).json()).sso.email, true, "the sign-in screen offers Forgot password");
  const t = await call(admin, "POST", "/api/auth/smtp/test", { to: "alex@example.test" });
  assert.equal(t.status, 200);
  assert.deepEqual([sent.at(-1).to, sent.at(-1).via, sent.at(-1).from], ["alex@example.test", "smtp.example.test", "Brewlab <brewlab@example.test>"]);
  assert.equal(sent.at(-1).attachments[0].cid, "brewlab-wordmark");
  assert.ok(sent.at(-1).attachments[0].content.length > 0);
  assert.equal(sent.at(-1).attachments[1].cid, "brewlab-wordmark-dark");
  assert.ok(sent.at(-1).attachments[1].content.length > 0);
});

test("directory-only accounts cannot obtain a Brewlab reset link", async () => {
  resetSigninLimits();
  const now = new Date().toISOString();
  const uid = Number(db.prepare("INSERT INTO users (name, username, email, role, authSource, externalId, createdAt, updatedAt) VALUES ('Directory', 'directory', 'directory@example.test', 'member', 'oidc', 'directory-sub', ?, ?)").run(now, now).lastInsertRowid);
  const before = sent.length;
  const response = await call("", "POST", "/api/auth/forgot", { login: "directory" });
  const unknown = await call("", "POST", "/api/auth/forgot", { login: "nobody" });
  assert.deepEqual(response.body, unknown.body);
  assert.equal(sent.length, before);
  assert.equal((await call(admin, "POST", `/api/users/${uid}/email-link`)).status, 409);
  const token = "fictional-old-reset-token-for-tests";
  const { createHash } = await import("node:crypto");
  db.prepare("INSERT INTO password_tokens (tokenHash, userId, purpose, createdAt, expiresAt) VALUES (?, ?, 'reset', ?, ?)").run(createHash("sha256").update(token).digest("hex"), uid, now, new Date(Date.now() + 3600000).toISOString());
  assert.equal((await call("", "POST", "/api/auth/reset", { token, password: "test-password" })).status, 410);
  db.prepare("UPDATE users SET passwordHash='local-hash' WHERE id=?").run(uid);
  await call("", "POST", "/api/auth/forgot", { login: "directory" });
  assert.equal(sent.length, before + 1, "a linked account with a Brewlab password can reset it");
  db.prepare("UPDATE users SET authSource='ldap', ldapOnly=1 WHERE id=?").run(uid);
  await call("", "POST", "/api/auth/forgot", { login: "directory" });
  assert.equal(sent.length, before + 1, "LDAP-only cannot obtain a reset");
  db.prepare("DELETE FROM users WHERE id=?").run(uid);
});

test("an invite: they choose their own password from the emailed link", async () => {
  assert.equal((await call(admin, "POST", "/api/users", { name: "Sam", username: "sam", invite: true })).status, 400, "an invite needs an email");
  const add = await call(admin, "POST", "/api/users", { name: "Sam", username: "sam", email: "sam@example.test", invite: true });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.deepEqual([add.body.hasPassword, add.body.invited], [false, true]);
  const mail = sent.at(-1);
  assert.equal(mail.to, "sam@example.test");
  assert.match(mail.subject, /invited/);
  assert.match(mail.text, /https:\/\/brewlab\.example\.test\/#\/reset\//);
  const token = linkIn(mail);
  assert.deepEqual((await call("", "GET", `/api/auth/reset/${token}`)).body, { valid: true, purpose: "invite", name: "Sam", username: "sam", apiTokens: 0 });
  assert.ok(!db.prepare("SELECT 1 FROM password_tokens WHERE tokenHash=?").get(token), "only the hash is stored");
  const done = await call("", "POST", "/api/auth/reset", { token, password: "samschoice1" });
  assert.equal(done.status, 200);
  assert.equal((await call(done.cookie, "GET", "/api/auth/me")).body.user.name, "Sam", "signed in straight away");
  assert.equal((await call("", "POST", "/api/auth/reset", { token, password: "again12345" })).status, 410, "a link works once");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "samschoice1" })).status, 200);
});

test("a failed invite doesn't leave a half-added person", async () => {
  failNext = true;
  const r = await call(admin, "POST", "/api/users", { name: "Kim", username: "kim", email: "kim@example.test", invite: true });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /550 mailbox unavailable/);
  assert.ok(!db.prepare("SELECT 1 FROM users WHERE username='kim'").get());
});

test("forgot password: same answer either way, a one-hour link, everyone else signed out", async () => {
  resetSigninLimits();
  const other = (await call("", "POST", "/api/auth/login", { username: "sam", password: "samschoice1" })).cookie;
  const before = sent.length;
  const nobody = await call("", "POST", "/api/auth/forgot", { login: "nobody-here" });
  const real = await call("", "POST", "/api/auth/forgot", { login: "SAM@example.test" });
  assert.deepEqual(nobody.body, real.body, "no telling which accounts exist");
  assert.equal(sent.length, before + 1, "only the real one gets an email");
  const token = linkIn(sent.at(-1));
  const row = db.prepare("SELECT expiresAt FROM password_tokens WHERE purpose='reset'").get();
  assert.ok(Math.abs(Date.parse(row.expiresAt) - Date.now() - 3_600_000) < 60_000, "an hour");
  assert.equal((await call("", "POST", "/api/auth/reset", { token, password: "short" })).status, 400);
  assert.equal((await call("", "POST", "/api/auth/reset", { token, password: "samsnewpass" })).status, 200);
  assert.equal((await call(other, "GET", "/api/recipes")).status, 401, "other devices are signed out");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "samschoice1" })).status, 401);
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: "samsnewpass" })).status, 200);
  assert.equal((await call("", "GET", "/api/auth/reset/not-a-real-token-at-all-000")).body.valid, false);
});

test("an expired reset link: checked as expired, refused, and no session", async () => {
  resetSigninLimits();
  await call("", "POST", "/api/auth/forgot", { login: "sam" });
  const token = linkIn(sent.at(-1));
  db.prepare("UPDATE password_tokens SET expiresAt=? WHERE purpose='reset'").run(new Date(Date.now() - 1000).toISOString());
  assert.deepEqual((await call("", "GET", `/api/auth/reset/${token}`)).body, { valid: false });
  const r = await call("", "POST", "/api/auth/reset", { token, password: "too-late-123" });
  assert.equal(r.status, 410);
  assert.equal(r.cookie, "", "no session");
});

test("a reset link works for exactly one request, even two at once", async () => {
  resetSigninLimits();
  await call("", "POST", "/api/auth/forgot", { login: "sam" });
  const token = linkIn(sent.at(-1));
  const [a, b] = await Promise.all([
    call("", "POST", "/api/auth/reset", { token, password: "racer-one-1" }),
    call("", "POST", "/api/auth/reset", { token, password: "racer-two-2" }),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 410], "one wins, the other is told the link is used");
  const winner = a.status === 200 ? "racer-one-1" : "racer-two-2";
  const loser = a.status === 200 ? b : a;
  assert.equal(loser.cookie, "", "no session for the loser");
  assert.equal((await call("", "POST", "/api/auth/login", { username: "sam", password: winner })).status, 200, "the winner's password is the one set");
});

test("API tokens on a password reset or change: kept unless asked, deleted when asked", async () => {
  resetSigninLimits();
  const sam = (await call("", "POST", "/api/auth/login", { username: "sam", password: (await (async () => { for (const p of ["racer-one-1", "racer-two-2"]) { const r = await call("", "POST", "/api/auth/login", { username: "sam", password: p }); if (r.status === 200) return p; } })()) })).cookie;
  const mk = async (c) => (await call(c, "POST", "/api/auth/tokens", { name: "script" })).body.token;
  const works = async (t) => (await fetch(`${BASE}/api/recipes`, { headers: { authorization: `Bearer ${t}` } })).status === 200;
  // Reset from an emailed link: the page says how many; kept when not asked.
  const t1 = await mk(sam);
  await call("", "POST", "/api/auth/forgot", { login: "sam" });
  let token = linkIn(sent.at(-1));
  assert.equal((await call("", "GET", `/api/auth/reset/${token}`)).body.apiTokens, 1);
  let r = await call("", "POST", "/api/auth/reset", { token, password: "keep-tokens-1" });
  assert.deepEqual([r.status, r.body.tokensRevoked], [200, 0]);
  assert.ok(await works(t1), "kept");
  // … deleted when asked.
  await call("", "POST", "/api/auth/forgot", { login: "sam" });
  token = linkIn(sent.at(-1));
  r = await call("", "POST", "/api/auth/reset", { token, password: "drop-tokens-1", revokeTokens: true });
  assert.deepEqual([r.status, r.body.tokensRevoked], [200, 1]);
  assert.ok(!(await works(t1)), "deleted");
  // Changing your own password: the same choice.
  const s2 = r.cookie;
  const t2 = await mk(s2);
  await call(s2, "PUT", "/api/auth/me", { currentPassword: "drop-tokens-1", password: "change-keep-1" });
  assert.ok(await works(t2));
  await call(s2, "PUT", "/api/auth/me", { currentPassword: "change-keep-1", password: "change-drop-1", revokeTokens: true });
  assert.ok(!(await works(t2)));
  // The admin setting someone's password: the same choice; the people list says how many tokens.
  const t3 = await mk(s2);
  const samId = (await call(s2, "GET", "/api/auth/me")).body.user.id;
  assert.equal((await call(admin, "GET", "/api/users")).body.find((u) => u.id === samId).apiTokens, 1);
  await call(admin, "PUT", `/api/users/${samId}`, { password: "admin-set-11" });
  assert.ok(await works(t3), "kept unless asked");
  await call(admin, "PUT", `/api/users/${samId}`, { password: "admin-set-22", revokeTokens: true });
  assert.ok(!(await works(t3)));
  await call(admin, "PUT", `/api/users/${samId}`, { password: "samsnewpass" }); // as the next test expects
});

test("forgot password is rate-limited; members can't touch email settings", async () => {
  resetSigninLimits();
  let last;
  for (let i = 0; i < 11; i++) last = await call("", "POST", "/api/auth/forgot", { login: `x${i}` });
  assert.equal(last.status, 429);
  resetSigninLimits();
  const sam = (await call("", "POST", "/api/auth/login", { username: "sam", password: "samsnewpass" })).cookie;
  assert.equal((await call(sam, "GET", "/api/auth/smtp")).status, 403);
  assert.equal((await call(sam, "PUT", "/api/auth/me", { email: "not an email" })).status, 400);
  assert.equal((await call(sam, "PUT", "/api/auth/me", { email: "sam2@example.test" })).status, 200);
  assert.equal((await call(sam, "GET", "/api/auth/me")).body.account.email, "sam2@example.test");
  const { blocked } = await import("../dist/server/demo.js");
  assert.ok(blocked("PUT", "/api/auth/smtp") && blocked("POST", "/api/auth/forgot"));
});
