// Reminders by push and email (Settings → Notifications): once per person, task and channel each time something comes due.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-notify-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { setMailTransport } = await import("../dist/server/mail.js");
const { notifyAfterBrew, notifyDue, pushEndpoint, pushKeys, setPushSender, webPush } = await import("../dist/server/notify.js");
const { SECRETS_FILE } = await import("../dist/server/secrets.js");
const { blocked } = await import("../dist/server/demo.js");

const mails = [], pushes = [];
let mailFails = false, pushAnswer = null;
setMailTransport(() => ({ async sendMail(m) { if (mailFails) throw new Error("down"); mails.push(m); } }));
setPushSender(async (sub, payload) => { if (pushAnswer) throw Object.assign(new Error("push"), { statusCode: pushAnswer }); pushes.push({ to: sub.endpoint, ...JSON.parse(payload) }); });

const { app, db } = createApp(openDb(path.join(tmp, "n.db")));
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
let cookie = "";
const call = async (method, url, body, as = cookie) => {
  const r = await fetch(BASE + url, { method, headers: { "content-type": "application/json", cookie: as, "sec-fetch-site": "same-origin" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0] };
};
/** A browser's registration: its own key pair, as PushSubscription.toJSON() gives it. */
const browser = (name) => {
  const ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, sub: { endpoint: `https://push.example.com/${name}`, keys: { p256dh: ecdh.getPublicKey("base64url"), auth: auth.toString("base64url") }, serverKey: pushKeys().publicKey, label: name } };
};
const add = (b, extra = {}, as) => call("POST", "/api/notifications/devices", { ...b.sub, ...extra }, as);
const at = (day, hour) => new Date(2027, 0, day, hour, 0, 0);
const settings = (patch, as) => call("PUT", "/api/settings", patch, as);
const phone = browser("phone");

test("signing keys are made once, kept outside the database, and only the public one is shown", async () => {
  const v = (await call("GET", "/api/notifications")).body;
  const saved = JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")).vapid;
  assert.equal(v.publicKey, saved.publicKey);
  assert.ok(!JSON.stringify(v).includes(saved.privateKey));
  assert.deepEqual([v.devices, v.emailReady], [[], false]);
  assert.equal(pushKeys().privateKey, saved.privateKey);
});

test("only a public https push address is taken", async () => {
  for (const bad of ["http://push.example.com/x", "https://127.0.0.1/x", "https://192.168.1.4/x", "https://[::1]/x", "https://localhost/x", "https://nas.local/x", "https://nas/x", "https://push.example.com:8443/x", "https://a:b@push.example.com/x", "https://0x7f.1/x", "nonsense", null, 5])
    assert.equal(pushEndpoint(bad), null, String(bad));
  assert.equal(pushEndpoint("https://push.example.com/abc"), "https://push.example.com/abc");
  assert.equal((await add(phone, { endpoint: "https://10.0.0.5/x" })).status, 400);
  assert.equal((await add(phone, { keys: { p256dh: "AAAA", auth: "AAAA" } })).status, 400);
  assert.equal((await add(phone, { serverKey: "other" })).status, 409);
});

test("push: at your hour, once each time a task comes due, again after it's done", async () => {
  const g = (await call("POST", "/api/gear", { name: "Test Machine", type: "brewer", category: "espresso-machine", defaultMethod: "espresso", care: { machine: { amount: null, days: null }, backflush: { amount: null, days: 14 } } })).body;
  await settings({ gearCare: { enabled: true, since: null, intervals: {} } });
  await call("POST", `/api/gear/${g.id}/care`, { task: "backflush", doneAt: new Date(2026, 10, 20).toISOString() });
  assert.equal((await add(phone)).body.devices.length, 1);
  await notifyDue(db, at(1, 8));
  assert.equal(pushes.length, 0, "before the hour");
  pushAnswer = 500;
  await notifyDue(db, at(1, 9));
  pushAnswer = null;
  await notifyDue(db, at(1, 10));
  assert.deepEqual(pushes, [{ to: phone.sub.endpoint, title: "Gear care is due", body: "Test Machine: Backflush with detergent", hash: "#/brew/gear", tag: "gear-care" }], "tried again an hour later");
  await notifyDue(db, at(1, 11));
  await notifyDue(db, at(2, 9));
  assert.equal(pushes.length, 1, "told once");
  // Done on Dec 5 and Undo go through the same counts: a new count is a new reminder, the old one isn't sent again.
  await call("POST", `/api/gear/${g.id}/care`, { task: "backflush", doneAt: new Date(2026, 11, 5).toISOString() });
  await notifyDue(db, at(3, 9));
  assert.equal(pushes.length, 2);
  const hist = (await call("GET", "/api/care")).body.items.find((i) => i.gearId === g.id).history;
  await call("DELETE", `/api/care/${hist[0].id}`);
  await notifyDue(db, at(4, 9));
  assert.equal(pushes.length, 2);
  await settings({ notifications: { email: false, hour: 24 } }).then((r) => assert.equal(r.status, 400));
});

test("a device the push service gave up on is dropped; one taken off the list stays off until turned on there", async () => {
  const laptop = browser("laptop");
  assert.equal((await add(laptop)).body.devices.length, 2);
  const id = (await call("GET", "/api/notifications")).body.devices.find((d) => d.label === "laptop").id;
  assert.equal((await call("DELETE", `/api/notifications/devices/${id}`)).body.devices.length, 1);
  assert.equal((await add(laptop, { refresh: true })).body.off, true);
  assert.equal((await add(laptop)).body.devices.length, 2);
  pushAnswer = 410;
  assert.equal((await call("POST", "/api/notifications/test", { channel: "push" })).status, 502);
  pushAnswer = null;
  assert.equal((await call("GET", "/api/notifications")).body.devices.length, 0);
  assert.equal((await add(phone, { refresh: true })).body.devices.length, 1, "a refresh registers it anew");
  const sent = (await call("POST", "/api/notifications/test", { channel: "push" })).body;
  assert.equal(sent.message, "Sent to your device.");
});

test("email: needs the mail server, an address and the switch; its own reminder, and a failure is tried again", async () => {
  assert.equal((await call("POST", "/api/notifications/test", { channel: "email" })).status, 400);
  await call("PUT", "/api/auth/smtp", { host: "smtp.example.test", port: 587, security: "starttls", from: "Brewlab <brewlab@example.test>", publicUrl: "https://brewlab.example.test" });
  await settings({ notifications: { email: true, hour: 7 } });
  await notifyDue(db, at(5, 7));
  assert.equal(mails.length, 0, "no address yet");
  await call("PUT", "/api/auth/me", { email: "alex@example.test" });
  db.prepare("DELETE FROM meta WHERE key LIKE 'notified:%'").run();
  mailFails = true;
  await notifyDue(db, at(5, 8));
  mailFails = false;
  await notifyDue(db, at(5, 9));
  await notifyDue(db, at(5, 10));
  assert.equal(mails.length, 1);
  assert.deepEqual([mails[0].to, mails[0].subject], ["alex@example.test", "Gear care is due"]);
  assert.match(mails[0].text, /- Test Machine: Backflush with detergent/);
  assert.match(mails[0].text, /https:\/\/brewlab\.example\.test\/#\/brew\/gear/);
  assert.equal((await call("POST", "/api/notifications/test", { channel: "email" })).body.message, "Sent to alex@example.test.");
});

test("a brew that gets a task to its brews or grams sends it right away, once; days and 'daily' wait", async () => {
  await settings({ notifications: { email: false, hour: 9 } }); // an older app: no `when`
  assert.equal((await call("GET", "/api/setup")).body.settings.notifications.when, "due");
  const mk = async (name, care) => (await call("POST", "/api/gear", { name, type: "brewer", category: "espresso-machine", defaultMethod: "espresso", care: { machine: { amount: null, days: null }, ...care } })).body;
  const settled = () => notifyAfterBrew(db, ["nothing"]); // waits for its turn after the sends before it
  const brew = async (id, o = {}) => { const r = await call("POST", "/api/brews", { doseG: 18, waterG: 36, brewerId: id, ...o }); assert.equal(r.status, 200); await settled(); return r.body; };
  const since = (n) => pushes.slice(n).map((p) => p.body);
  const a = await mk("Counted Machine", { backflush: { amount: 2, days: null }, descale: { amount: 100, days: 1 } });
  let n = pushes.length;
  await brew(a.id);
  assert.deepEqual(since(n), [], "one of two");
  pushAnswer = 500;
  await brew(a.id);
  pushAnswer = null;
  assert.deepEqual(since(n), []);
  await brew(a.id);
  assert.deepEqual(since(n), ["Counted Machine: Backflush with detergent"], "sent with the next brew after a failure");
  await Promise.all([brew(a.id), brew(a.id)]);
  assert.equal(pushes.length, n + 1, "told once");
  // Overdue by days only: not this brew's doing.
  const b = await mk("Days Machine", { descale: { amount: 100, days: 1 } });
  await call("POST", `/api/gear/${b.id}/care`, { task: "descale", doneAt: new Date(Date.now() - 5 * 86_400_000).toISOString() });
  n = pushes.length;
  await brew(b.id);
  assert.deepEqual(since(n), []);
  // Moving a brew to the machine by editing it counts too.
  const c = await mk("Edited Machine", { backflush: { amount: 1, days: null } });
  const moved = await brew(b.id);
  await call("PUT", `/api/brews/${moved.id}`, { brewerId: c.id });
  await settled();
  assert.deepEqual(since(n), ["Edited Machine: Backflush with detergent"]);
  await settings({ notifications: { email: false, hour: 0, when: "daily" } });
  const d = await mk("Patient Machine", { backflush: { amount: 1, days: null } });
  n = pushes.length;
  await brew(d.id);
  assert.deepEqual(since(n), []);
  db.prepare("DELETE FROM meta WHERE key LIKE 'notified:%'").run();
  await notifyDue(db);
  assert.match(since(n).join(), /Patient Machine: Backflush/);
  process.env.DEMO = "1";
  await settings({ notifications: { email: false, hour: 0, when: "due" } });
  const e = await mk("Demo Machine", { backflush: { amount: 1, days: null } });
  n = pushes.length;
  await brew(e.id);
  delete process.env.DEMO;
  assert.equal(pushes.length, n, "never from the demo");
});

test("with sign-in on, a device belongs to its session and its person", async () => {
  cookie = (await call("POST", "/api/auth/enable", { name: "Alex", username: "alex", password: "alexpassword" })).cookie;
  assert.equal((await call("GET", "/api/notifications", undefined, "")).status, 401);
  assert.equal((await call("GET", "/api/notifications")).body.devices.length, 0, "registered before sign-in: waits for the app to open again");
  assert.equal((await add(phone, { refresh: true })).body.devices.length, 1);
  await call("POST", "/api/users", { name: "Sam", username: "sam", password: "sampassword", role: "member" });
  const sam = (await call("POST", "/api/auth/login", { username: "sam", password: "sampassword" }, "")).cookie;
  assert.equal((await call("GET", "/api/notifications", undefined, sam)).body.devices.length, 0);
  const id = (await call("GET", "/api/notifications")).body.devices[0].id;
  assert.equal((await call("DELETE", `/api/notifications/devices/${id}`, undefined, sam)).status, 404);
  // The same browser, now Sam's: it leaves Alex's list.
  await add(phone, {}, sam);
  assert.equal((await call("GET", "/api/notifications")).body.devices.length, 0);
  await call("POST", "/api/auth/logout", {}, sam);
  const before = pushes.length;
  await settings({ gearCare: { enabled: true, since: null, intervals: {} } });
  db.prepare("DELETE FROM meta WHERE key LIKE 'notified:%'").run();
  db.prepare("DELETE FROM care_notices").run();
  await notifyDue(db, at(6, 12));
  assert.equal(pushes.length, before, "signed out: nothing");
  assert.ok(!JSON.stringify((await call("GET", "/api/export")).body).includes("push.example.com"), "not in the export");
});

test("the demo has none of it", () => {
  for (const [m, p] of [["GET", "/api/notifications"], ["POST", "/api/notifications/devices"], ["POST", "/API/Notifications/test/"]]) assert.ok(blocked(m, p), p);
});

test("a real push: signed for the project, encrypted for the device, refused for a private address", async (t) => {
  const b = browser("real");
  await assert.rejects(webPush({ endpoint: "https://127.0.0.1/x", keys: b.sub.keys }, "{}", pushKeys()));
  try { execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${tmp}/k.pem`, "-out", `${tmp}/c.pem`, "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" }); }
  catch { return t.skip("no openssl here"); }
  let got;
  const service = https.createServer({ key: fs.readFileSync(`${tmp}/k.pem`), cert: fs.readFileSync(`${tmp}/c.pem`) }, (req, res) => {
    const parts = []; req.on("data", (c) => parts.push(c)).on("end", () => { got = { headers: req.headers, body: Buffer.concat(parts) }; res.writeHead(201).end(); });
  });
  await new Promise((r) => service.listen(0, "127.0.0.1", r));
  process.env.IMPORT_ALLOW_HOSTS = "127.0.0.1"; // this stand-in only
  const ca = https.globalAgent.options.ca;
  https.globalAgent.options.ca = fs.readFileSync(`${tmp}/c.pem`);
  try { await webPush({ endpoint: `https://127.0.0.1:${service.address().port}/x`, keys: b.sub.keys }, JSON.stringify({ title: "Hello" }), pushKeys()); }
  finally { delete process.env.IMPORT_ALLOW_HOSTS; https.globalAgent.options.ca = ca; service.close(); }
  assert.ok(!got.body.includes("Hello"));
  const ece = createRequire(import.meta.url)("http_ece");
  assert.equal(ece.decrypt(got.body, { version: "aes128gcm", privateKey: b.ecdh, authSecret: b.auth }).toString(), '{"title":"Hello"}');
  const jwt = JSON.parse(Buffer.from(/t=[^.]+\.([^.]+)/.exec(got.headers.authorization)[1], "base64url").toString());
  assert.match(jwt.sub, /^https:\/\/github\.com\//, "nothing about the household");
});
