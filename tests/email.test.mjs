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
const { setMailTransport } = await import("../dist/server/mail.js");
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
  assert.deepEqual((await call("", "GET", `/api/auth/reset/${token}`)).body, { valid: true, purpose: "invite", name: "Sam", username: "sam" });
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
