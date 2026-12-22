// Reminders sent to you (Settings → Notifications): push to the devices that turned it on, and email when the household has a
// mail server. Today that's gear care. Each person is checked once a day from their hour (server time), and after a brew that gets a
// task to its brews or grams (unless they chose to wait for the daily check). They hear about a task once per channel each time it
// comes due; what couldn't be sent is tried again by the hourly check.
//
// Push goes through the browser maker's service (Apple, Google, Mozilla, Microsoft). The message is encrypted for the device, so
// that service sees only that this server sent something. The signing keys are made on first use and kept in secrets.json.
import express from "express";
import https from "node:https";
import net from "node:net";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { nowIso, type DB } from "./db.js";
import { signinOn, uidOf, type Authed } from "./auth.js";
import { getSettings } from "./settings.js";
import { careItems } from "./routes-care.js";
import type { CareItem } from "../shared/care.js";
import { appLink, emailTemplate, sendMail, smtpOn } from "./mail.js";
import { readSection, writeSection } from "./secrets.js";
import { LIBRARY_REPO } from "./catalog.js";
import { guardedLookup, isPrivateAddress } from "./imports.js";

export interface PushMessage { title: string; body: string; hash: string; tag: string }
interface Device { id: number; userId: number; endpoint: string; p256dh: string; auth: string; serverKey: string; sessionHash: string | null; label: string; createdAt: string }
interface Keys { publicKey: string; privateKey: string }

const MAX_DEVICES = 20;
const GEAR = "#/brew/gear";

export function pushKeys(): Keys {
  const have = readSection<Keys>("vapid");
  if (have?.publicKey && have.privateKey) return have;
  const made = generateVAPIDKeys();
  writeSection("vapid", made);
  return made;
}

const allowed = (host: string) => (process.env.IMPORT_ALLOW_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).includes(host);
/** A push service's address, which a browser hands over and this server then calls: https on a public address only. */
export function pushEndpoint(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 1000) return null;
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password) return null;
  if (allowed(host)) return u.href; // test fixtures only
  if (u.port || !host.includes(".") || (net.isIP(host) && isPrivateAddress(host)) || /\.(local|localhost|internal)$/.test(host)) return null;
  return u.href;
}

// The address checked is the one connected to: the lookup of the connection itself refuses private answers.
const guarded = new https.Agent({ lookup: guardedLookup as any });
type Sender = (d: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string, keys: Keys) => Promise<unknown>;
export const webPush: Sender = (sub, payload, keys) =>
  sendNotification(sub, payload, {
    // Push services want a contact for the sender: the project's page, never anything about this household.
    vapidDetails: { subject: `https://github.com/${LIBRARY_REPO}`, ...keys },
    TTL: 86_400, timeout: 15_000, ...(allowed(new URL(sub.endpoint).hostname) ? {} : { agent: guarded }),
  });
let send: Sender = webPush;
/** Tests use a stand-in push service. */
export const setPushSender = (f: Sender) => { send = f; };

/** The devices that get this person's push: not taken off the list, and still signed in while sign-in is on. */
export function pushDevices(db: DB, uid: number): Device[] {
  const rows = db.prepare("SELECT * FROM push_devices WHERE userId=? AND removed=0 ORDER BY id").all(uid) as Device[];
  if (!signinOn(db)) return rows;
  const live = db.prepare("SELECT 1 FROM sessions WHERE tokenHash=? AND userId=? AND expiresAt>?");
  return rows.filter((d) => d.sessionHash && live.get(d.sessionHash, uid, nowIso()));
}

/** Sends to every device of this person; `sent` counts those that took it. A device its push service no longer knows is dropped. */
async function pushTo(db: DB, uid: number, m: PushMessage): Promise<{ sent: number; error: string | null }> {
  const keys = pushKeys();
  let error: string | null = null;
  const took = await Promise.all(pushDevices(db, uid).map(async (d) => {
    const drop = () => { db.prepare("DELETE FROM push_devices WHERE id=?").run(d.id); error ??= "This device's push registration ended. Turn push off and on again."; return 0; };
    if (d.serverKey !== keys.publicKey) return drop(); // made for keys this server no longer has
    try {
      await send({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(m), keys);
      return 1;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) return drop();
      error = `The push service ${e?.statusCode ? `answered ${e.statusCode}` : `couldn't be reached (${e?.code ?? "no answer"})`}.`;
      console.warn(`[notify] push failed: ${e?.statusCode ?? e?.code ?? e?.message ?? e}`); // never the endpoint: it's a secret of that device
      return 0;
    }
  }));
  return { sent: took.reduce<number>((a, b) => a + b, 0), error };
}

const emailOf = (db: DB, uid: number) => db.prepare("SELECT name, email FROM users WHERE id=?").get(uid) as { name: string; email: string | null } | undefined;

/** What's due (`only` some of it) and not yet told, per channel. Returns false when something couldn't be sent. */
async function notifyPerson(db: DB, uid: number, now: Date, only: (i: CareItem) => boolean = () => true): Promise<boolean> {
  const channels: ("push" | "email")[] = [];
  if (pushDevices(db, uid).length) channels.push("push");
  const who = emailOf(db, uid);
  if (getSettings(db, uid).notifications.email && smtpOn() && who?.email) channels.push("email");
  if (!channels.length) return false; // nowhere to send yet: look again next hour
  const due = careItems(db, uid, now).filter((i) => i.due && only(i));
  const told = db.prepare("SELECT 1 FROM care_notices WHERE userId=? AND gearId=? AND task=? AND since=? AND channel=?");
  const name = db.prepare("SELECT name FROM gear_items WHERE id=?");
  let ok = true;
  for (const channel of channels) {
    const fresh = due.filter((i) => !told.get(uid, i.gearId, i.task, i.since, channel));
    if (!fresh.length) continue;
    const items = fresh.map((i) => `${(name.get(i.gearId) as { name: string }).name}: ${i.label}`);
    let sent = false;
    if (channel === "push") sent = (await pushTo(db, uid, { title: "Gear care is due", body: items.join("\n"), hash: GEAR, tag: "gear-care" })).sent > 0;
    else {
      try { await sendMail(who!.email!, emailTemplate("care", { name: who!.name, link: appLink(`/${GEAR}`), items })); sent = true; }
      catch (e: any) { console.warn(`[notify] email failed: ${e?.message ?? e}`); }
    }
    if (!sent) { ok = false; continue; }
    const mark = db.prepare("INSERT OR IGNORE INTO care_notices (userId, gearId, task, since, channel, sentAt) VALUES (?,?,?,?,?,?)");
    // Gear removed while the message was going out takes its notices along.
    for (const i of fresh) if (name.get(i.gearId)) mark.run(uid, i.gearId, i.task, i.since, channel, nowIso());
  }
  return ok;
}

/** One check at a time, so two brews saved together can't both send the same reminder. */
let last: Promise<unknown> = Promise.resolve();
const inTurn = (f: () => Promise<void>): Promise<void> => {
  const run = last.then(f);
  last = run.catch(() => {});
  return run;
};
const everyone = (db: DB) => (signinOn(db) ? (db.prepare("SELECT id FROM users ORDER BY id").all() as { id: number }[]) : [{ id: 1 }]).map((u) => u.id);

/** After a brew was saved: what its brewer or grinder is now due for by brews or grams. The person who hears isn't always the one who brewed. */
export function notifyAfterBrew(db: DB, gearIds: (string | null | undefined)[]) {
  const on = new Set(gearIds.filter(Boolean));
  if (!on.size || process.env.DEMO === "1") return Promise.resolve(); // the online demo never sends
  return inTurn(async () => {
    for (const id of everyone(db)) {
      if (getSettings(db, id).notifications.when !== "due") continue;
      try {
        // Days alone wait for the daily check: a brew has nothing to do with them.
        const ok = await notifyPerson(db, id, new Date(), (i) => on.has(i.gearId) && i.interval.amount != null && i.used >= i.interval.amount);
        if (!ok) db.prepare("DELETE FROM meta WHERE key=?").run(`notified:${id}`); // not sent: the hourly check looks again today
      } catch (e: any) { console.warn(`[notify] ${e?.message ?? e}`); }
    }
  });
}

/** The hourly check: everyone whose hour has come and who wasn't checked today. */
export function notifyDue(db: DB, now = new Date()) {
  return inTurn(async () => {
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    for (const id of everyone(db)) {
      const key = `notified:${id}`;
      if (now.getHours() < getSettings(db, id).notifications.hour) continue;
      if ((db.prepare("SELECT value FROM meta WHERE key=?").get(key) as { value: string } | undefined)?.value === today) continue;
      try {
        if (await notifyPerson(db, id, now)) db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, today);
      } catch (e: any) { console.warn(`[notify] ${e?.message ?? e}`); } // one person's trouble doesn't keep the others waiting
    }
  });
}

const tests = new Map<number, number[]>();
const tooMany = (uid: number) => {
  const recent = (tests.get(uid) ?? []).filter((t) => t > Date.now() - 60_000);
  tests.set(uid, [...recent, Date.now()]);
  return recent.length >= 5;
};

export function notifyRouter(db: DB) {
  const r = express.Router();
  const bad = (res: express.Response, error: string, status = 400) => res.status(status).json({ error });
  const view = (uid: number) => ({
    publicKey: pushKeys().publicKey,
    devices: pushDevices(db, uid).map((d) => ({ id: d.id, label: d.label, createdAt: d.createdAt, endpoint: d.endpoint })),
    emailReady: smtpOn(), email: emailOf(db, uid)?.email ?? null, tz: process.env.TZ ?? null,
  });
  r.get("/notifications", (req, res) => res.json(view(uidOf(req))));
  /** Turn push on for the device asking. `refresh` (each time the app opens) keeps a known one current, but doesn't bring back one taken off the list. */
  r.post("/notifications/devices", (req, res) => {
    const uid = uidOf(req), b = req.body ?? {};
    const endpoint = pushEndpoint(b.endpoint), { p256dh, auth } = b.keys ?? {};
    const key = (v: unknown, bytes: number) => typeof v === "string" && /^[\w-]+=*$/.test(v) && Buffer.from(v, "base64url").length === bytes;
    if (!endpoint || !key(p256dh, 65) || !key(auth, 16)) return bad(res, "This browser's push registration can't be used.");
    if (b.serverKey !== pushKeys().publicKey) return bad(res, "This browser's push registration is for another server. Reload and try again.", 409);
    const have = db.prepare("SELECT userId, removed FROM push_devices WHERE endpoint=?").get(endpoint) as { userId: number; removed: number } | undefined;
    if (b.refresh === true && have?.userId === uid && have.removed) return res.json({ ...view(uid), off: true });
    if (!have && pushDevices(db, uid).length >= MAX_DEVICES) return bad(res, `Push is on for ${MAX_DEVICES} devices already. Remove one first.`);
    const label = typeof b.label === "string" && b.label.trim() ? b.label.trim().slice(0, 60) : "Device";
    db.prepare(`INSERT INTO push_devices (userId, endpoint, p256dh, auth, serverKey, sessionHash, label, removed, createdAt) VALUES (?,?,?,?,?,?,?,0,?)
      ON CONFLICT(endpoint) DO UPDATE SET userId=excluded.userId, p256dh=excluded.p256dh, auth=excluded.auth, serverKey=excluded.serverKey,
        sessionHash=excluded.sessionHash, label=excluded.label, removed=0`)
      .run(uid, endpoint, p256dh, auth, b.serverKey, (req as Authed).sessionHash ?? null, label, nowIso());
    res.json(view(uid));
  });
  r.delete("/notifications/devices/:id", (req, res) => {
    const uid = uidOf(req);
    if (!db.prepare("UPDATE push_devices SET removed=1 WHERE id=? AND userId=?").run(Number(req.params.id), uid).changes) return bad(res, "Not found", 404);
    res.json(view(uid));
  });
  r.post("/notifications/test", async (req, res) => {
    const uid = uidOf(req);
    if (tooMany(uid)) return bad(res, "That's a lot of tests. Wait a minute.", 429);
    if (req.body?.channel === "push") {
      if (!pushDevices(db, uid).length) return bad(res, "Turn on push on a device first.");
      const { sent, error } = await pushTo(db, uid, { title: "Brewlab", body: "Push notifications are working.", hash: "#/more/settings/notifications", tag: "test" });
      return sent ? res.json({ message: sent === 1 ? "Sent to your device." : `Sent to ${sent} devices.` }) : bad(res, error ?? "Nothing was sent.", 502);
    }
    if (req.body?.channel !== "email") return bad(res, "Choose push or email.");
    const to = emailOf(db, uid)?.email;
    if (!smtpOn()) return bad(res, "Email isn't set up.");
    if (!to) return bad(res, "Add your email address first.");
    try { await sendMail(to, emailTemplate("test")); res.json({ message: `Sent to ${to}.` }); }
    catch (e: any) { bad(res, `The mail server said: ${String(e?.message ?? e).slice(0, 300)}`, 502); }
  });
  return r;
}
