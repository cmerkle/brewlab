// Sign-in and the household (one per install). Sign-in starts off: until the admin turns it on
// (Settings → Household), every request is user 1 — the admin — exactly like a one-person install.
// Once it's on, every API request needs a session cookie or an API token, and personal data is
// the signed-in person's. See docs/HOUSEHOLD.md.
import express, { type Request, type Response, type NextFunction } from "express";
import { routePath } from "./route-path.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type DB, nowIso, PERSONAL_TABLES, SHARED_TABLES, UPLOAD_DIR } from "./db.js";
import { setOwnKey } from "./llm.js";
import { setFellowAccount } from "./fellow.js";
import { householdSettings } from "./settings.js";
import { keepFilterUse } from "./routes-filters.js";
import { smtpOn, smtpView, saveSmtp, sendMail, appLink, isEmail, emailTemplate } from "./mail.js";
import { oidcOn, ldapOn, ssoConfig, ssoView, saveSso, oidcStart, oidcFinish, forgetOidcFlows, oidcLogoutUrl, oidcBackchannel, ldapSignIn, ldapTest, personFor, linkPerson, SsoRefused } from "./sso.js";

export const SESSION_COOKIE = "brewlab_session";
/** The household's session rules (Settings → Household → Sign-in sessions). */
const sessionRules = (db: DB) => householdSettings(db).sessions;
/** Not past its stored expiry, nor unused for longer than the household's rule. */
export const sessionLive = (db: DB, s: { lastSeenAt: string; expiresAt: string }) =>
  Date.parse(s.expiresAt) >= Date.now() && Date.now() - Date.parse(s.lastSeenAt) <= sessionRules(db).minutes * 60_000;
const TOKEN_PREFIX = "blt_";
/** How long a new API token works, in days (null = never expires; the default, like tokens before this choice). */
export const TOKEN_EXPIRY_DAYS = [30, 90, 180, 365, null] as const;
export const MIN_PASSWORD = 8;
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/i;

export interface User { id: number; name: string; username: string | null; role: "admin" | "member"; avatar: string | null }
export type Authed = Request & { user: User; via: "open" | "session" | "token"; sessionHash?: string };

/** The signed-in person (or the admin while sign-in is off). Only valid behind `authenticate`. */
export const userOf = (req: Request): User => (req as Authed).user;
export const uidOf = (req: Request): number => (req as Authed).user.id;
export const isAdmin = (req: Request) => userOf(req)?.role === "admin";

export const signinOn = (db: DB) => (db.prepare("SELECT value FROM meta WHERE key='signin'").get() as { value: string } | undefined)?.value === "1";
const setSignin = (db: DB, on: boolean) =>
  db.prepare("INSERT INTO meta (key, value) VALUES ('signin', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(on ? "1" : "0");

/* ------------------------------ passwords ------------------------------ */

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const scrypt = (pw: string, salt: Buffer, o = SCRYPT) =>
  new Promise<Buffer>((ok, fail) => crypto.scrypt(pw.normalize("NFKC"), salt, o.keylen, { N: o.N, r: o.r, p: o.p, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? fail(e) : ok(k))));

export async function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function checkPassword(pw: string, stored: string | null) {
  const parts = stored?.split("$") ?? [];
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    await hashPassword(pw); // same time either way: no telling which usernames exist
    return false;
  }
  const [, N, r, p, salt, key] = parts;
  const want = Buffer.from(key, "base64");
  const got = await scrypt(pw, Buffer.from(salt, "base64"), { N: Number(N), r: Number(r), p: Number(p), keylen: want.length });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== "string" || pw.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters for the password.`;
  if (pw.length > 200) return "That password is too long (200 characters at most).";
  return null;
}

/* ------------------------------ sessions and tokens ------------------------------ */

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

function cookieOf(req: Request, name: string) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? "");
  return m ? decodeURIComponent(m[1]) : null;
}

function deviceOf(req: Request) {
  const ua = String(req.headers["user-agent"] ?? "");
  const os = /iPhone|iPad/.test(ua) ? (/iPad/.test(ua) ? "iPad" : "iPhone") : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl\//.test(ua) ? "curl" : "";
  return [br, os].filter(Boolean).join(" on ") || "Unknown device";
}

export function startSession(db: DB, req: Request, res: Response, userId: number, sso?: { sid: string | null; idToken: string | null }) {
  const token = crypto.randomBytes(32).toString("base64url");
  const t = nowIso();
  db.prepare("INSERT INTO sessions (tokenHash, userId, device, createdAt, lastSeenAt, expiresAt, authSource, sid, idToken) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(sha256(token), userId, deviceOf(req), t, t, new Date(Date.now() + sessionRules(db).minutes * 60_000).toISOString(), sso ? "oidc" : null, sso?.sid ?? null, sso?.idToken ?? null);
  setSessionCookie(req, res, token, sessionRules(db).minutes * 60);
}

function setSessionCookie(req: Request, res: Response, value: string, maxAge: number) {
  res.append("Set-Cookie", `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.secure ? "; Secure" : ""}`);
}

const userById = (db: DB, id: number) => db.prepare("SELECT id, name, username, role, avatar FROM users WHERE id=?").get(id) as User | undefined;

/** Who's asking: an API token, else the session cookie. Null when neither is valid. */
function identify(db: DB, req: Request): { user: User; via: "session" | "token"; sessionHash?: string } | null {
  const auth = String(req.headers.authorization ?? "");
  if (auth.startsWith("Bearer ")) {
    const tok = auth.slice(7).trim();
    const row = tok.startsWith(TOKEN_PREFIX) ? (db.prepare("SELECT id, userId, lastUsedAt, expiresAt FROM api_tokens WHERE tokenHash=?").get(sha256(tok)) as any) : null;
    if (!row) return null;
    if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return null; // expired (kept in the list until deleted)
    const user = userById(db, row.userId);
    if (!user) return null;
    if (!row.lastUsedAt || Date.now() - Date.parse(row.lastUsedAt) > 3_600_000) db.prepare("UPDATE api_tokens SET lastUsedAt=? WHERE id=?").run(nowIso(), row.id);
    return { user, via: "token" };
  }
  const c = cookieOf(req, SESSION_COOKIE);
  if (!c) return null;
  const h = sha256(c);
  const s = db.prepare("SELECT userId, lastSeenAt, expiresAt FROM sessions WHERE tokenHash=?").get(h) as any;
  if (!s) return null;
  // Over: past its stored expiry, or unused for longer than the household's rule (a shorter rule
  // applies to sessions that already exist).
  const limit = sessionRules(db).minutes * 60_000;
  const idle = Date.now() - Date.parse(s.lastSeenAt);
  if (!sessionLive(db, s)) {
    db.prepare("DELETE FROM sessions WHERE tokenHash=?").run(h);
    return null;
  }
  const user = userById(db, s.userId);
  if (!user) return null;
  // Use pushes it out again: recorded often enough for the rule (every minute for short limits,
  // at most hourly for long ones).
  if (idle > Math.min(3_600_000, Math.max(60_000, limit / 15)))
    db.prepare("UPDATE sessions SET lastSeenAt=?, expiresAt=? WHERE tokenHash=?").run(nowIso(), new Date(Date.now() + limit).toISOString(), h);
  return { user, via: "session", sessionHash: h };
}

/* ------------------------------ the gate ------------------------------ */

/** Paths anyone may reach with sign-in on (the sign-in screen, the version check, health). */
const PUBLIC: [method: string, re: RegExp][] = [
  ["GET", /^\/api\/auth\/me$/],
  ["POST", /^\/api\/auth\/(login|logout)$/],
  ["GET", /^\/api\/auth\/oidc\/(start|callback)$/],
  ["POST", /^\/api\/auth\/oidc\/backchannel-logout$/],
  ["POST", /^\/api\/auth\/(forgot|reset)$/],
  ["GET", /^\/api\/auth\/reset\/[A-Za-z0-9_-]{20,100}$/],
  ["GET", /^\/api\/about$/],
  ["GET", /^\/api\/health$/],
];

/** Household-wide actions only the admin may take. */
const ADMIN_ONLY: [method: string, re: RegExp][] = [
  ["*", /^\/api\/users(\/|$)/],
  ["*", /^\/api\/auth\/sso(\/|$)/],
  ["*", /^\/api\/auth\/smtp(\/|$)/],
  ["*", /^\/api\/backups(\/|$)/],
  ["GET", /^\/api\/export$/],
  ["POST", /^\/api\/setup\/(restore|demo|restart)$/],
  // AI keys: the household's is the admin's, each person may have their own (checked in the route).
  ["POST", /^\/api\/about\/check$/],
  ["*", /^\/metrics$/],
];
const matches = (list: [string, RegExp][], method: string, p: string) => { const at = routePath(p); return list.some(([m, re]) => (m === "*" || m === method) && re.test(at)); };
export const isAdminOnly = (method: string, p: string) => matches(ADMIN_ONLY, method, p);

/**
 * Requests from another site can't act for a signed-in browser: unsafe methods with a session
 * cookie need a same-origin fetch (Sec-Fetch-Site, else an Origin matching the Host).
 */
function crossSite(req: Request) {
  const site = req.headers["sec-fetch-site"];
  if (typeof site === "string") return site !== "same-origin" && site !== "none";
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).host !== req.headers.host;
  } catch {
    return true;
  }
}

/** Puts `req.user` on every request, or answers 401/403. Mounted before every route. */
export function authenticate(db: DB) {
  return (req: Request, res: Response, next: NextFunction) => {
    const r = req as Authed;
    if (!signinOn(db)) {
      r.user = userById(db, 1)!;
      r.via = "open";
      return next();
    }
    const who = identify(db, req);
    if (who) {
      if (who.via === "session" && !["GET", "HEAD", "OPTIONS"].includes(req.method) && crossSite(req))
        return res.status(403).json({ error: "That request came from another site." });
      r.user = who.user;
      r.via = who.via;
      r.sessionHash = who.sessionHash;
      if (isAdminOnly(req.method, req.path) && who.user.role !== "admin") return res.status(403).json({ error: "Only the household's admin can do that." });
      return next();
    }
    if (matches(PUBLIC, req.method, req.path)) return next();
    // As the router matches it (any case, trailing slash): "/API/backups" must not slip past as a page.
    const at = routePath(req.path);
    if (at === "/metrics" || at === "/api" || at.startsWith("/api/") || at === "/uploads" || at.startsWith("/uploads/"))
      return res.status(401).json({ error: "Sign in to Brewlab first.", signin: true });
    next(); // the web app's pages and assets: it shows the sign-in screen
  };
}

/* ------------------------------ sign-in attempts ------------------------------ */

/** At most 10 wrong passwords per address (and per username) in 15 minutes. */
const FAILS = new Map<string, number[]>();
const PENDING_LOGINS = new Map<string, number>();
const WINDOW = 15 * 60_000;
const MAX_FAILS = 10;
const recent = (k: string) => (FAILS.get(k) ?? []).filter((t) => t > Date.now() - WINDOW);
const tooMany = (keys: string[]) => keys.some((k) => recent(k).length >= MAX_FAILS);
const fail = (keys: string[]) => {
  for (const k of keys) FAILS.set(k, [...recent(k), Date.now()]);
  if (FAILS.size > 10_000) for (const [k] of FAILS) if (!recent(k).length) FAILS.delete(k);
};
export const resetSigninLimits = () => FAILS.clear();

/* ------------------------------ users ------------------------------ */

/** What an uploaded picture really is, from its first bytes (not what the browser said). */
export function imageKind(b: Buffer): "jpg" | "png" | "webp" | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}
function removeAvatar(row: { avatar?: string | null } | undefined) {
  const a = row?.avatar;
  if (a?.startsWith("/uploads/avatars/")) fs.rmSync(path.join(UPLOAD_DIR, "avatars", path.basename(a)), { force: true });
}

const publicUser = (db: DB, u: any) => ({
  id: u.id, name: u.name, username: u.username, role: u.role, hasPassword: Boolean(u.passwordHash), ldapOnly: Boolean(u.ldapOnly), authSource: u.authSource ?? null, avatar: u.avatar ?? null,
  links: (db.prepare("SELECT source FROM user_identities WHERE userId=? ORDER BY source").all(u.id) as { source: string }[]).map((x) => x.source),
  email: u.email ?? null,
  invited: Boolean(db.prepare("SELECT 1 FROM password_tokens WHERE userId=? AND purpose='invite' AND expiresAt>?").get(u.id, nowIso())),
  createdAt: u.createdAt,
  sessions: (db.prepare("SELECT COUNT(*) n FROM sessions WHERE userId=?").get(u.id) as { n: number }).n,
  apiTokens: (db.prepare("SELECT COUNT(*) n FROM api_tokens WHERE userId=?").get(u.id) as { n: number }).n,
});

function cleanName(v: unknown) {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : null;
}

/**
 * Everything that's one person's goes with them; coffee they logged from a shared bag stays used,
 * and the gear, bags and water they added become `heir`'s (the admin removing them).
 */
export function deleteUser(db: DB, id: number, heir = 1) {
  db.transaction(() => {
    // Their brews that others drank too go to the first of those (with that person's rating and notes).
    for (const b of db.prepare("SELECT DISTINCT b.id FROM brews b JOIN brew_drinkers d ON d.brewId=b.id WHERE b.userId=?").all(id) as { id: number }[]) {
      const d = db.prepare("SELECT userId, rating, notes, tasteTags, sliders, roasterNoteScores, drankMl FROM brew_drinkers WHERE brewId=? ORDER BY rowid LIMIT 1").get(b.id) as any;
      db.prepare("UPDATE brews SET userId=?, rating=?, notes=?, tasteTags=?, sliders=?, roasterNoteScores=?, drankMl=?, brewerDrank=1 WHERE id=?").run(d.userId, d.rating, d.notes, d.tasteTags ?? "[]", d.sliders ?? "{}", d.roasterNoteScores ?? "[]", d.drankMl ?? null, b.id);
      db.prepare("DELETE FROM brew_drinkers WHERE brewId=? AND userId=?").run(b.id, d.userId);
    }
    // Brews someone made only for them: with nobody else left who drank it, it counts as its brewer's again.
    db.prepare(`UPDATE brews SET brewerDrank=1 WHERE brewerDrank=0 AND guests=0 AND id IN (SELECT brewId FROM brew_drinkers WHERE userId=?)
      AND NOT EXISTS (SELECT 1 FROM brew_drinkers o WHERE o.brewId=brews.id AND o.userId<>?)`).run(id, id);
    for (const t of SHARED_TABLES) db.prepare(`UPDATE ${t} SET ownerId=? WHERE ownerId=?`).run(heir, id);
    for (const b of db.prepare("SELECT inventoryId, SUM(doseG) g FROM brews WHERE userId=? AND inventoryId IS NOT NULL GROUP BY inventoryId").all(id) as any[])
      db.prepare("UPDATE inventory_items SET unloggedG=COALESCE(unloggedG,0)+? WHERE id=?").run(b.g ?? 0, b.inventoryId);
    keepFilterUse(db, id);
    for (const t of PERSONAL_TABLES) db.prepare(`DELETE FROM ${t} WHERE userId=?`).run(id);
    removeAvatar(db.prepare("SELECT avatar FROM users WHERE id=?").get(id) as any);
    setOwnKey(id, null); // their own AI key, if any
    setFellowAccount(id, null); // and their Fellow account
    forgetOidcFlows({ uid: id }); // and any account link they had in progress
    db.prepare("DELETE FROM users WHERE id=?").run(id); // sessions, tokens, settings, Discover status cascade
  })();
}

export function authRouter(db: DB) {
  const r = express.Router();
  const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });
  const admins = () => (db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get() as { n: number }).n;

  /** Who am I, and is sign-in on? Public: the app asks this before anything else. */
  r.get("/auth/me", (req, res) => {
    const on = signinOn(db);
    const who = on ? identify(db, req) : { user: userById(db, 1)!, via: "open" as const };
    const user = who?.user ?? null;
    const acct = user ? (db.prepare("SELECT passwordHash, authSource, email, welcomedAt, ldapOnly, localDisabled, oidcDisabled, ldapDisabled FROM users WHERE id=?").get(user.id) as any) : null;
    const links = user ? (db.prepare("SELECT source FROM user_identities WHERE userId=? ORDER BY source").all(user.id) as { source: string }[]).map((x) => x.source) : [];
    res.json({
      signin: on, user,
      household: user ? (db.prepare("SELECT id, name, avatar, role FROM users ORDER BY id").all() as { id: number; name: string; avatar: string | null; role: string }[]) : null,
      // How you sign in: a Brewlab password, and/or linked to the directory.
      account: acct ? { hasPassword: Boolean(acct.passwordHash), ldapOnly: Boolean(acct.ldapOnly), linked: acct.authSource ?? null, links, methods: { local: Boolean(acct.passwordHash && !acct.ldapOnly && !acct.localDisabled), oidc: Boolean(links.includes("oidc") && !acct.ldapOnly && !acct.oidcDisabled), ldap: Boolean(links.includes("ldap") && !acct.ldapDisabled) }, email: acct.email ?? null, welcomed: Boolean(acct.welcomedAt) } : null,
      sso: on ? { oidc: oidcOn() ? ssoConfig().oidc!.label : null, ldap: ldapOn(), email: smtpOn(), ...(oidcOn() && ssoConfig().oidc?.recoveryUrl ? { oidcRecoveryUrl: ssoConfig().oidc!.recoveryUrl } : {}), ...(ldapOn() && ssoConfig().ldap?.recoveryUrl ? { ldapRecoveryUrl: ssoConfig().ldap!.recoveryUrl } : {}) } : null,
      // The open app signs itself out after this long without use (the server enforces it too).
      idleMinutes: on ? sessionRules(db).minutes : null,
    });
  });

  r.post("/auth/login", async (req, res) => {
    if (!signinOn(db)) return bad(res, "Sign-in isn't turned on for this Brewlab.");
    const username = String(req.body?.username ?? "").trim().slice(0, 40);
    const password = String(req.body?.password ?? "");
    const keys = [`ip:${req.ip}`, `user:${username.toLowerCase()}`];
    // Count requests already verifying a password too: otherwise a parallel burst can bypass the
    // limit before any of the asynchronous scrypt or LDAP checks have returned.
    if (tooMany(keys)) return bad(res, "Too many wrong passwords. Wait 15 minutes and try again.", 429);
    if (keys.some((k) => recent(k).length + (PENDING_LOGINS.get(k) ?? 0) >= MAX_FAILS)) return bad(res, "Too many sign-in attempts are in progress. Try again shortly.", 429);
    for (const key of keys) PENDING_LOGINS.set(key, (PENDING_LOGINS.get(key) ?? 0) + 1);
    try {
      const u = db.prepare("SELECT * FROM users WHERE username=?").get(username) as any;
      // A Brewlab password first; then the directory (LDAP), when it's set up.
      let uid: number | null = u?.passwordHash && !u.ldapOnly && !u.localDisabled && (await checkPassword(password, u.passwordHash)) ? u.id : null;
      if (uid != null) { const current = db.prepare("SELECT ldapOnly, localDisabled FROM users WHERE id=?").get(uid) as { ldapOnly: number; localDisabled: number } | undefined; if (!current || current.ldapOnly || current.localDisabled) uid = null; }
      if (uid == null && (!u?.passwordHash || u.ldapOnly || u.localDisabled)) await checkPassword(password, null); // same time either way
      if (uid == null && ldapOn()) {
        try {
          const id = await ldapSignIn(username, password);
          if (id) {
            const found = personFor(db, id, ssoConfig().ldap!);
            if (!u?.ldapOnly || found === u.id) uid = found;
          }
        } catch (e: any) {
          if (e instanceof SsoRefused) { fail(keys); return bad(res, e.message, 403); }
          console.warn(`[ldap] sign-in check failed: ${e?.message ?? e}`);
          if (/timed?\s*out|timeout/i.test(String(e?.message ?? ""))) return bad(res, "The directory sign-in timed out. If you use MFA, approve the request and try again.", 504);
          return bad(res, "The directory (LDAP) can't be reached right now. Try again, or use a Brewlab password.", 502);
        }
      }
      if (uid == null) {
        fail(keys);
        return bad(res, "That username and password don't match.", 401);
      }
      startSession(db, req, res, uid);
      res.json({ user: userById(db, uid) });
    } finally {
      for (const key of keys) { const remaining = (PENDING_LOGINS.get(key) ?? 1) - 1; if (remaining > 0) PENDING_LOGINS.set(key, remaining); else PENDING_LOGINS.delete(key); }
    }
  });

  r.post("/auth/logout", async (req, res) => {
    const c = cookieOf(req, SESSION_COOKIE);
    const s = c ? (db.prepare("SELECT authSource, idToken FROM sessions WHERE tokenHash=?").get(sha256(c)) as { authSource: string | null; idToken: string | null } | undefined) : undefined;
    if (c) db.prepare("DELETE FROM sessions WHERE tokenHash=?").run(sha256(c));
    // Sign-ins and links this browser or session had in progress end here too.
    forgetOidcFlows({ browser: cookieOf(req, "brewlab_oidc"), session: c ? sha256(c) : null });
    res.append("Set-Cookie", `brewlab_oidc=; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=0${req.secure ? "; Secure" : ""}`);
    setSessionCookie(req, res, "", 0);
    // Signed in with the provider: also sign out there (the app goes to this address), if that's on.
    const logoutUrl = s?.authSource === "oidc" ? await oidcLogoutUrl(s.idToken).catch(() => null) : null;
    res.json({ ok: true, logoutUrl });
  });

  /** Turn sign-in on: the admin (user 1 while it's off) picks a username and password. */
  r.post("/auth/enable", async (req, res) => {
    if (signinOn(db)) return bad(res, "Sign-in is already on.");
    if (!isAdmin(req)) return bad(res, "Only the household's admin can do that.", 403);
    const username = String(req.body?.username ?? "").trim();
    if (!USERNAME_RE.test(username)) return bad(res, "A username is 1–40 letters, numbers, dots, dashes or underscores.");
    const pwErr = passwordProblem(req.body?.password);
    if (pwErr) return bad(res, pwErr);
    const me = uidOf(req);
    if (db.prepare("SELECT 1 FROM users WHERE username=? AND id<>?").get(username, me)) return bad(res, "Someone in the household already has that username.", 409);
    const hash = await hashPassword(req.body.password);
    // Hashing yields: another request may have enabled sign-in or claimed the username meanwhile.
    if (signinOn(db)) return bad(res, "Sign-in is already on.", 409);
    if (db.prepare("SELECT 1 FROM users WHERE username=? AND id<>?").get(username, me)) return bad(res, "Someone in the household already has that username.", 409);
    db.prepare("UPDATE users SET username=?, passwordHash=?, name=COALESCE(?, name), updatedAt=? WHERE id=?").run(username, hash, cleanName(req.body?.name), nowIso(), me);
    setSignin(db, true);
    startSession(db, req, res, me); // stay signed in on this device
    res.json({ signin: true, user: userById(db, me) });
  });

  /** Back to no sign-in — only while the admin is the only person in the household. */
  r.post("/auth/disable", async (req, res) => {
    if (!signinOn(db)) return res.json({ signin: false });
    if (!isAdmin(req)) return bad(res, "Only the household's admin can do that.", 403);
    if ((db.prepare("SELECT COUNT(*) n FROM users").get() as { n: number }).n > 1) return bad(res, "Remove the other people in the household first: without sign-in, everyone would see your data.", 409);
    const u = db.prepare("SELECT passwordHash, ldapOnly, localDisabled FROM users WHERE id=?").get(uidOf(req)) as any;
    if (u?.ldapOnly || u?.localDisabled) return bad(res, "Enable your Brewlab password before turning off sign-in.", 409);
    if (!(await checkPassword(String(req.body?.password ?? ""), u?.passwordHash ?? null))) return bad(res, "That password isn't right.", 401);
    // While password verification ran, someone may have added a person or changed this admin.
    const current = db.prepare("SELECT role, passwordHash, ldapOnly, localDisabled FROM users WHERE id=?").get(uidOf(req)) as any;
    if (!signinOn(db)) return res.json({ signin: false });
    if (!current || current.role !== "admin" || current.passwordHash !== u.passwordHash || current.ldapOnly || current.localDisabled) return bad(res, "Your account changed. Sign in again and try again.", 409);
    if ((db.prepare("SELECT COUNT(*) n FROM users").get() as { n: number }).n > 1) return bad(res, "Remove the other people in the household first: without sign-in, everyone would see your data.", 409);
    // Without sign-in every device left on the list gets push, so one that had signed out comes off it first.
    const live = new Set((db.prepare("SELECT tokenHash, lastSeenAt, expiresAt FROM sessions").all() as { tokenHash: string; lastSeenAt: string; expiresAt: string }[]).filter((s) => sessionLive(db, s)).map((s) => s.tokenHash));
    for (const d of db.prepare("SELECT id, sessionHash FROM push_devices WHERE sessionHash IS NOT NULL").all() as { id: number; sessionHash: string }[])
      if (!live.has(d.sessionHash)) db.prepare("UPDATE push_devices SET removed=1 WHERE id=?").run(d.id);
    db.prepare("DELETE FROM sessions").run();
    setSignin(db, false);
    setSessionCookie(req, res, "", 0);
    res.json({ signin: false });
  });

  /** Your own name and password. Changing the password signs out your other devices. */
  r.put("/auth/me", async (req, res) => {
    const me = uidOf(req);
    const name = req.body?.name !== undefined ? cleanName(req.body.name) : undefined;
    if (req.body?.name !== undefined && !name) return bad(res, "Enter a name.");
    if (req.body?.password !== undefined) {
      if (!signinOn(db)) return bad(res, "Turn on sign-in first.");
      const u = db.prepare("SELECT passwordHash FROM users WHERE id=?").get(me) as any;
      // Someone who signs in with SSO can add a Brewlab password without one to give.
      if (u?.passwordHash && !(await checkPassword(String(req.body?.currentPassword ?? ""), u.passwordHash))) return bad(res, "Your current password isn't right.", 401);
      const pwErr = passwordProblem(req.body.password);
      if (pwErr) return bad(res, pwErr);
      db.prepare("UPDATE users SET passwordHash=?, updatedAt=? WHERE id=?").run(await hashPassword(req.body.password), nowIso(), me);
      const c = cookieOf(req, SESSION_COOKIE);
      db.prepare("DELETE FROM sessions WHERE userId=? AND tokenHash IS NOT ?").run(me, c ? sha256(c) : null);
      // API tokens keep working unless you ask (scripts like Prometheus would stop).
      if (req.body?.revokeTokens === true) db.prepare("DELETE FROM api_tokens WHERE userId=?").run(me);
    }
    if (name) db.prepare("UPDATE users SET name=?, updatedAt=? WHERE id=?").run(name, nowIso(), me);
    if (req.body?.email !== undefined) {
      const email = req.body.email === null || req.body.email === "" ? null : String(req.body.email).trim();
      if (email && !isEmail(email)) return bad(res, "That doesn't look like an email address.");
      db.prepare("UPDATE users SET email=?, updatedAt=? WHERE id=?").run(email, nowIso(), me);
    }
    res.json({ user: userById(db, me) });
  });

  /* ---------- single sign-on ---------- */
  /**
   * OpenID Connect. Each flow is bound to the browser that starts it: a random secret in a short-lived
   * HttpOnly cookie (Path /api/auth: the OIDC routes and sign-out), checked on the way back, so a callback started
   * elsewhere can't sign this browser in. Linking is a same-origin POST, bound to the session.
   */
  const OIDC_COOKIE = "brewlab_oidc";
  const browserBinding = (req: Request, res: Response) => {
    const b = cookieOf(req, OIDC_COOKIE) ?? crypto.randomBytes(32).toString("base64url");
    // Path /api/auth: sent to the OIDC routes and to /api/auth/logout (which ends this browser's flows).
    res.append("Set-Cookie", `${OIDC_COOKIE}=${b}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=600${req.secure ? "; Secure" : ""}`);
    return b;
  };
  r.get("/auth/oidc/start", async (req, res) => {
    if (!signinOn(db) || !oidcOn()) return res.redirect(302, "/?sso_error=" + encodeURIComponent("Single sign-on isn't set up."));
    if (req.query.link) return res.redirect(302, "/?sso_error=" + encodeURIComponent("Link your account from Settings → Account."));
    try {
      res.redirect(302, await oidcStart(browserBinding(req, res), null));
    } catch (e: any) {
      res.redirect(302, "/?sso_error=" + encodeURIComponent(`Single sign-on isn't working: ${e?.message ?? e}`));
    }
  });
  /** Link the signed-in account to the directory (Settings → Account): returns where to go. */
  r.post("/auth/oidc/link", async (req, res) => {
    if (!oidcOn()) return bad(res, "Single sign-on isn't set up.");
    const who = identify(db, req);
    if (!who || who.via !== "session" || !who.sessionHash) return bad(res, "Sign in first, then link your account.", 401);
    try {
      res.json({ url: await oidcStart(browserBinding(req, res), { uid: who.user.id, session: who.sessionHash }) });
    } catch (e: any) {
      bad(res, `Single sign-on isn't working: ${e?.message ?? e}`, 502);
    }
  });
  r.get("/auth/oidc/callback", async (req, res) => {
    const back = (msg: string, hash = "") => res.redirect(302, `/?sso_error=${encodeURIComponent(msg)}${hash}`);
    if (!signinOn(db) || !oidcOn()) return back("Single sign-on isn't set up.");
    if (req.query.error) return back(`The provider said: ${String(req.query.error_description ?? req.query.error).slice(0, 200)}`);
    try {
      const who = identify(db, req);
      const current = who?.via === "session" && who.sessionHash ? { uid: who.user.id, session: who.sessionHash } : null;
      const query = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?") + 1) : "";
      const { identity, linkUid, sid, idToken } = await oidcFinish(query, cookieOf(req, OIDC_COOKIE), current);
      if (linkUid != null) {
        linkPerson(db, linkUid, identity);
        return res.redirect(302, "/#/more/settings/you");
      }
      const uid = personFor(db, identity, ssoConfig().oidc!);
      if ((db.prepare("SELECT ldapOnly FROM users WHERE id=?").get(uid) as { ldapOnly: number } | undefined)?.ldapOnly) throw new SsoRefused("This account requires LDAP sign-in. Use your directory username and password.");
      startSession(db, req, res, uid, { sid, idToken });
      res.redirect(302, "/");
    } catch (e: any) {
      if (!(e instanceof SsoRefused)) console.warn(`[oidc] sign-in failed: ${e?.message ?? e}`);
      back(e?.message ?? "Sign-in failed.");
    }
  });
  /**
   * Back-channel logout (authentik's "Logout URI"): the provider says a session ended, server to
   * server. Ends the Brewlab sessions started from it: by its session id, else all of that person's
   * single sign-on sessions.
   */
  r.post("/auth/oidc/backchannel-logout", express.urlencoded({ extended: false, limit: "20kb" }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!signinOn(db) || !oidcOn()) return res.status(400).json({ error: "invalid_request" });
    const token = typeof req.body?.logout_token === "string" ? req.body.logout_token : null;
    if (!token) return res.status(400).json({ error: "invalid_request", error_description: "logout_token is missing" });
    try {
      const { sub, sid } = await oidcBackchannel(token);
      const user = sub ? (db.prepare("SELECT userId AS id FROM user_identities WHERE source='oidc' AND externalId=?").get(sub) as { id: number } | undefined) : undefined;
      if (sid) db.prepare(`DELETE FROM sessions WHERE authSource='oidc' AND sid=?${user ? " AND userId=?" : ""}`).run(...(user ? [sid, user.id] : [sid]));
      else if (user) db.prepare("DELETE FROM sessions WHERE authSource='oidc' AND userId=?").run(user.id);
      res.status(200).end();
    } catch (e: any) {
      if (!(e instanceof SsoRefused)) console.warn(`[oidc] back-channel logout refused: ${e?.message ?? e}`);
      res.status(400).json({ error: "invalid_request", error_description: String(e?.message ?? e).slice(0, 200) });
    }
  });
  /** Unlink from the directory (only with a Brewlab password to fall back on). */
  r.put("/auth/me/methods/:source", (req, res) => {
    if (!signinOn(db)) return bad(res, "Turn on sign-in before changing authentication methods.", 409);
    const source = req.params.source;
    if (source !== "local" && source !== "oidc" && source !== "ldap") return bad(res, "Choose a sign-in method.", 404);
    if (typeof req.body?.enabled !== "boolean") return bad(res, "Choose whether this sign-in method is enabled.");
    const uid = uidOf(req);
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(uid) as any;
    if (!u) return bad(res, "Account not found.", 404);
    const links = (db.prepare("SELECT source FROM user_identities WHERE userId=?").all(uid) as { source: string }[]).map((x) => x.source);
    const enabled = req.body.enabled as boolean;
    if (enabled && (source === "local" ? !u.passwordHash : !links.includes(source))) return bad(res, source === "local" ? "Set a Brewlab password first." : "Link this sign-in method first.", 409);
    if (u.ldapOnly && ((source === "ldap" && !enabled) || (source !== "ldap" && enabled))) return bad(res, "A household admin requires LDAP sign-in for this account.", 409);
    const local = Boolean(u.passwordHash && !u.ldapOnly && (source === "local" ? enabled : !u.localDisabled));
    const oidc = Boolean(links.includes("oidc") && oidcOn() && !u.ldapOnly && (source === "oidc" ? enabled : !u.oidcDisabled));
    const ldap = Boolean(links.includes("ldap") && ldapOn() && (source === "ldap" ? enabled : !u.ldapDisabled));
    if (!local && !oidc && !ldap) return bad(res, "Keep at least one available sign-in method enabled.", 409);
    if (source === "local" && !enabled && u.role === "admin" && u.passwordHash && !u.localDisabled && !u.ldapOnly && !db.prepare("SELECT 1 FROM users WHERE role='admin' AND passwordHash IS NOT NULL AND ldapOnly=0 AND localDisabled=0 AND id<>?").get(uid)) return bad(res, "Keep at least one admin who can sign in with a Brewlab password for recovery.", 409);
    const column = source === "local" ? "localDisabled" : source === "oidc" ? "oidcDisabled" : "ldapDisabled";
    db.transaction(() => {
      db.prepare(`UPDATE users SET ${column}=?, updatedAt=? WHERE id=?`).run(enabled ? 0 : 1, nowIso(), uid);
      if (source === "local" && !enabled) db.prepare("DELETE FROM password_tokens WHERE userId=? AND purpose='reset'").run(uid);
    })();
    res.json({ ok: true });
  });
  r.delete("/auth/me/link", (req, res) => {
    const u = db.prepare("SELECT passwordHash, ldapOnly, localDisabled FROM users WHERE id=?").get(uidOf(req)) as any;
    if (u?.ldapOnly) return bad(res, "Ask a household admin to allow your Brewlab password before unlinking LDAP.", 409);
    if (!u?.passwordHash || u.localDisabled) return bad(res, "Enable a Brewlab password first, or you couldn't sign in any more.", 409);
    db.transaction(() => { db.prepare("DELETE FROM user_identities WHERE userId=?").run(uidOf(req)); db.prepare("UPDATE users SET authSource=NULL, externalId=NULL, updatedAt=? WHERE id=?").run(nowIso(), uidOf(req)); })();
    res.json({ ok: true });
  });
  /** Remove one directory identity, keeping any other sign-in method and its legacy mapping. */
  r.delete("/auth/me/link/:source", (req, res) => {
    const source = req.params.source;
    if (source !== "oidc" && source !== "ldap") return bad(res, "Choose oidc or ldap.", 404);
    const uid = uidOf(req);
    const u = db.prepare("SELECT passwordHash, ldapOnly, localDisabled, oidcDisabled, ldapDisabled FROM users WHERE id=?").get(uid) as { passwordHash: string | null; ldapOnly: number; localDisabled: number; oidcDisabled: number; ldapDisabled: number };
    const links = db.prepare("SELECT source, externalId FROM user_identities WHERE userId=? ORDER BY source").all(uid) as { source: string; externalId: string }[];
    if (!links.some((x) => x.source === source)) return bad(res, "That sign-in method isn't linked.", 404);
    if (source === "ldap" && u.ldapOnly) return bad(res, "Ask a household admin to allow your Brewlab password before unlinking LDAP.", 409);
    const remaining = links.filter((x) => x.source !== source);
    const usable = Boolean(u.passwordHash && !u.ldapOnly && !u.localDisabled) || remaining.some((x) => x.source === "ldap" ? ldapOn() && !u.ldapDisabled : x.source === "oidc" && oidcOn() && !u.ldapOnly && !u.oidcDisabled);
    if (!usable) return bad(res, "Keep an available sign-in method, or set a Brewlab password first.", 409);
    db.transaction(() => {
      db.prepare("DELETE FROM user_identities WHERE userId=? AND source=?").run(uid, source);
      const primary = remaining[0];
      db.prepare("UPDATE users SET authSource=?, externalId=?, updatedAt=? WHERE id=?").run(primary?.source ?? null, primary?.externalId ?? null, nowIso(), uid);
    })();
    res.json({ ok: true });
  });
  /** The admin's SSO settings (secrets write-only; env vars win). */
  r.get("/auth/sso", (_req, res) => res.json(ssoView()));
  r.put("/auth/sso/:kind", (req, res) => {
    const kind = req.params.kind;
    if (kind !== "oidc" && kind !== "ldap") return bad(res, "Choose oidc or ldap.", 404);
    if (!signinOn(db)) return bad(res, "Turn on sign-in first.");
    if ((kind === "oidc" && ssoConfig().oidcEnv) || (kind === "ldap" && ssoConfig().ldapEnv)) return bad(res, "This is set by environment variables on the server.", 409);
    const err = saveSso(kind, req.body ?? {});
    if (err) return bad(res, err);
    if (kind === "oidc") forgetOidcFlows(); // flows started with the old settings can't finish
    res.json(ssoView());
  });
  r.delete("/auth/sso/:kind", (req, res) => {
    const kind = req.params.kind;
    if (kind !== "oidc" && kind !== "ldap") return bad(res, "Choose oidc or ldap.", 404);
    saveSso(kind, null);
    if (kind === "oidc") forgetOidcFlows();
    res.json(ssoView());
  });
  r.post("/auth/sso/ldap/test", async (req, res) => {
    try {
      res.json({ ok: true, message: await ldapTest(typeof req.body?.username === "string" ? req.body.username.trim().slice(0, 100) : null) });
    } catch (e: any) {
      bad(res, `LDAP: ${String(e?.message ?? e).slice(0, 300)}`, 502);
    }
  });

  /** Your own short welcome is done (or skipped): it doesn't show again. */
  r.post("/auth/me/welcomed", (req, res) => {
    db.prepare("UPDATE users SET welcomedAt=COALESCE(welcomedAt, ?) WHERE id=?").run(nowIso(), uidOf(req));
    res.json({ ok: true });
  });

  /** Your profile picture: a small image the app made (JPEG, PNG or WebP, at most 1 MB). */
  r.put("/auth/me/avatar", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "1mb" }), (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) return bad(res, "Send a JPEG, PNG or WebP image (at most 1 MB).");
    const ext = imageKind(buf);
    if (!ext) return bad(res, "That isn't a JPEG, PNG or WebP image.");
    const dir = path.join(UPLOAD_DIR, "avatars");
    fs.mkdirSync(dir, { recursive: true });
    const file = `u${uidOf(req)}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
    fs.writeFileSync(path.join(dir, file), buf);
    const old = db.prepare("SELECT avatar FROM users WHERE id=?").get(uidOf(req)) as any;
    db.prepare("UPDATE users SET avatar=?, updatedAt=? WHERE id=?").run(`/uploads/avatars/${file}`, nowIso(), uidOf(req));
    removeAvatar(old);
    res.json({ user: userById(db, uidOf(req)) });
  });
  r.delete("/auth/me/avatar", (req, res) => {
    removeAvatar(db.prepare("SELECT avatar FROM users WHERE id=?").get(uidOf(req)) as any);
    db.prepare("UPDATE users SET avatar=NULL, updatedAt=? WHERE id=?").run(nowIso(), uidOf(req));
    res.json({ user: userById(db, uidOf(req)) });
  });

  /* ---------- email: reset links and invites ---------- */
  /** Email someone a one-time link: reset (1 hour) or invite (7 days). */
  const sendLink = async (userId: number, purpose: "reset" | "invite") => {
    const u = db.prepare("SELECT name, username, email FROM users WHERE id=?").get(userId) as any;
    if (!u?.email) throw new Error("They have no email address.");
    const token = crypto.randomBytes(32).toString("base64url");
    db.prepare("DELETE FROM password_tokens WHERE userId=? AND purpose=?").run(userId, purpose);
    db.prepare("INSERT INTO password_tokens (tokenHash, userId, purpose, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?)")
      .run(sha256(token), userId, purpose, nowIso(), purpose === "invite" ? days(7) : new Date(Date.now() + 3_600_000).toISOString());
    const link = appLink(`/#/reset/${token}`);
    await sendMail(u.email, emailTemplate(purpose, { name: u.name, username: u.username, link }));
  };
  /** API tokens: how many someone has, and (on a password change or reset, when asked) delete them all. */
  const apiTokenCount = (uid: number) => (db.prepare("SELECT COUNT(*) n FROM api_tokens WHERE userId=?").get(uid) as { n: number }).n;
  const revokeApiTokens = (uid: number) => db.prepare("DELETE FROM api_tokens WHERE userId=?").run(uid).changes;
  const tokenRow = (token: string) => {
    const row = db.prepare("SELECT t.*, u.name, u.username, u.ldapOnly, u.localDisabled, u.authSource, u.passwordHash FROM password_tokens t JOIN users u ON u.id=t.userId WHERE t.tokenHash=?").get(sha256(token)) as any;
    return row && !row.ldapOnly && !row.localDisabled && !(row.purpose === "reset" && !row.passwordHash) && !(row.purpose === "invite" && (row.authSource || row.passwordHash)) && Date.parse(row.expiresAt) > Date.now() ? row : null;
  };

  /** "Forgot your password?": the same answer whether or not the account exists. */
  r.post("/auth/forgot", async (req, res) => {
    if (!signinOn(db) || !smtpOn()) return bad(res, "Email isn't set up for this Brewlab. Ask your household's admin to set a new password.");
    const login = String(req.body?.login ?? "").trim().slice(0, 254);
    const keys = [`forgot-ip:${req.ip}`, `forgot:${login.toLowerCase()}`];
    if (tooMany(keys)) return bad(res, "Too many requests. Wait 15 minutes and try again.", 429);
    fail(keys); // every request counts toward the limit
    const u = login ? (db.prepare("SELECT id, email, ldapOnly, localDisabled, passwordHash FROM users WHERE username=? COLLATE NOCASE OR lower(email)=lower(?)").get(login, login) as any) : null;
    if (u?.email && !u.ldapOnly && !u.localDisabled && u.passwordHash) await sendLink(u.id, "reset").catch((e) => console.warn(`[mail] reset email failed: ${e?.message ?? e}`));
    res.json({ ok: true, message: "If that account can reset a Brewlab password by email, a link is on its way." });
  });
  r.get("/auth/reset/:token", (req, res) => {
    const row = tokenRow(req.params.token);
    res.json(row ? { valid: true, purpose: row.purpose, name: row.name, username: row.username, apiTokens: apiTokenCount(row.userId) } : { valid: false });
  });
  /** Choose a password from an emailed link: signs out everywhere else, and in here. */
  r.post("/auth/reset", async (req, res) => {
    const row = tokenRow(String(req.body?.token ?? ""));
    if (!row) return bad(res, "That link has expired or was already used. Ask for a new one.", 410);
    const pwErr = passwordProblem(req.body?.password);
    if (pwErr) return bad(res, pwErr);
    const hash = await hashPassword(req.body.password);
    // Consume this very link inside the transaction: of two requests racing with it, only the one
    // that deletes it sets the password and gets a session.
    const done = db.transaction(() => {
      const used = db.prepare("DELETE FROM password_tokens WHERE tokenHash=? AND userId=? AND expiresAt > ?").run(sha256(String(req.body.token)), row.userId, nowIso()).changes;
      const current = db.prepare("SELECT ldapOnly, localDisabled, authSource, passwordHash FROM users WHERE id=?").get(row.userId) as any;
      if (!used || current?.ldapOnly || current?.localDisabled || (row.purpose === "reset" && !current?.passwordHash) || (row.purpose === "invite" && (current?.authSource || current?.passwordHash))) return null;
      db.prepare("UPDATE users SET passwordHash=?, updatedAt=? WHERE id=?").run(hash, nowIso(), row.userId);
      db.prepare("DELETE FROM password_tokens WHERE userId=?").run(row.userId);
      db.prepare("DELETE FROM sessions WHERE userId=?").run(row.userId);
      return { tokensRevoked: req.body?.revokeTokens === true ? revokeApiTokens(row.userId) : 0 };
    })();
    if (!done) return bad(res, "That link has expired or was already used. Ask for a new one.", 410);
    startSession(db, req, res, row.userId);
    res.json({ user: userById(db, row.userId), ...done });
  });
  /** Admin: email someone an invite again, or a reset link. */
  r.post("/users/:id/email-link", async (req, res) => {
    const id = Number(req.params.id);
    const u = db.prepare("SELECT passwordHash, email, ldapOnly, localDisabled, authSource FROM users WHERE id=?").get(id) as any;
    if (!u) return bad(res, "There's no one with that id in the household.", 404);
    if (u.ldapOnly) return bad(res, "This person must sign in with LDAP; allow their Brewlab password before sending a reset link.", 409);
    if (u.localDisabled) return bad(res, "This person has disabled their Brewlab password; enable it before sending a reset link.", 409);
    if (u.authSource && !u.passwordHash) return bad(res, "This person signs in through their directory. Ask them to use its password recovery.", 409);
    if (!smtpOn()) return bad(res, "Set up email first (Settings → Household → Email).");
    if (!u.email) return bad(res, "Add their email address first.");
    try {
      await sendLink(id, u.passwordHash ? "reset" : "invite");
      res.json({ ok: true, sent: u.passwordHash ? "reset" : "invite" });
    } catch (e: any) {
      bad(res, `The email couldn't be sent: ${String(e?.message ?? e).slice(0, 200)}`, 502);
    }
  });
  /** Admin: the mail server (password write-only; SMTP_* env vars win). */
  r.get("/auth/smtp", (_req, res) => res.json(smtpView()));
  r.put("/auth/smtp", (req, res) => {
    if (smtpView().fromEnv) return bad(res, "Email is set by environment variables on the server.", 409);
    const err = saveSmtp(req.body ?? {});
    if (err) return bad(res, err);
    res.json(smtpView());
  });
  r.delete("/auth/smtp", (_req, res) => {
    if (!smtpView().fromEnv) saveSmtp(null);
    res.json(smtpView());
  });
  r.post("/auth/smtp/test", async (req, res) => {
    const to = String(req.body?.to ?? "").trim();
    if (!isEmail(to)) return bad(res, "Enter the address to send the test to.");
    try {
      await sendMail(to, emailTemplate("test"));
      res.json({ ok: true, message: `Sent to ${to}.` });
    } catch (e: any) {
      bad(res, `The mail server said: ${String(e?.message ?? e).slice(0, 300)}`, 502);
    }
  });

  /** Your signed-in devices; "Sign out" on one, or on every other one. */
  r.get("/auth/sessions", (req, res) => {
    const c = cookieOf(req, SESSION_COOKIE);
    const mine = c ? sha256(c) : null;
    res.json((db.prepare("SELECT tokenHash, device, createdAt, lastSeenAt FROM sessions WHERE userId=? ORDER BY lastSeenAt DESC").all(uidOf(req)) as any[])
      .map((s) => ({ id: s.tokenHash.slice(0, 16), device: s.device, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, current: s.tokenHash === mine })));
  });
  r.delete("/auth/sessions/:id", (req, res) => {
    const id = String(req.params.id);
    if (id === "others") {
      const c = cookieOf(req, SESSION_COOKIE);
      db.prepare("DELETE FROM sessions WHERE userId=? AND tokenHash IS NOT ?").run(uidOf(req), c ? sha256(c) : null);
    } else if (/^[0-9a-f]{16}$/.test(id)) db.prepare("DELETE FROM sessions WHERE userId=? AND substr(tokenHash,1,16)=?").run(uidOf(req), id);
    res.json({ ok: true });
  });

  /** API tokens for scripts. The token is shown once, when it's made. */
  r.get("/auth/tokens", (req, res) => {
    res.json(db.prepare("SELECT id, name, hint, createdAt, lastUsedAt, expiresAt FROM api_tokens WHERE userId=? ORDER BY id").all(uidOf(req)));
  });
  r.post("/auth/tokens", (req, res) => {
    if (!signinOn(db)) return bad(res, "Turn on sign-in first: without it, scripts don't need a token.");
    const name = cleanName(req.body?.name);
    if (!name) return bad(res, "Give the token a name (what will use it).");
    if ((db.prepare("SELECT COUNT(*) n FROM api_tokens WHERE userId=?").get(uidOf(req)) as { n: number }).n >= 20) return bad(res, "You have 20 tokens already. Delete one first.");
    const days = req.body?.expiresDays ?? null;
    if (!TOKEN_EXPIRY_DAYS.includes(days)) return bad(res, `expiresDays must be one of ${TOKEN_EXPIRY_DAYS.map((d) => d ?? "null (never)").join(", ")}`);
    const expiresAt = days == null ? null : new Date(Date.now() + days * 86_400_000).toISOString();
    const token = TOKEN_PREFIX + crypto.randomBytes(24).toString("base64url");
    const info = db.prepare("INSERT INTO api_tokens (userId, name, tokenHash, hint, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?)").run(uidOf(req), name, sha256(token), token.slice(-4), nowIso(), expiresAt);
    res.json({ id: info.lastInsertRowid, name, token, expiresAt });
  });
  r.delete("/auth/tokens/:id", (req, res) => {
    db.prepare("DELETE FROM api_tokens WHERE id=? AND userId=?").run(Number(req.params.id), uidOf(req));
    res.json({ ok: true });
  });

  /* ---------- the household (admin) ---------- */
  r.get("/users", (_req, res) => {
    res.json((db.prepare("SELECT * FROM users ORDER BY id").all() as any[]).map((u) => publicUser(db, u)));
  });
  r.post("/users", async (req, res) => {
    if (!signinOn(db)) return bad(res, "Turn on sign-in first, so everyone signs in to their own Brewlab.");
    const name = cleanName(req.body?.name);
    if (!name) return bad(res, "Enter their name.");
    const username = String(req.body?.username ?? "").trim();
    if (!USERNAME_RE.test(username)) return bad(res, "A username is 1–40 letters, numbers, dots, dashes or underscores.");
    if (db.prepare("SELECT 1 FROM users WHERE username=?").get(username)) return bad(res, "Someone in the household already has that username.", 409);
    const email = req.body?.email ? String(req.body.email).trim() : null;
    if (email && !isEmail(email)) return bad(res, "That doesn't look like an email address.");
    // Either a password you hand them, or an emailed invite to choose their own.
    const invite = req.body?.invite === true;
    if (invite && (!email || !smtpOn())) return bad(res, smtpOn() ? "Enter their email address for the invite." : "Set up email first (Settings → Household → Email).");
    const pwErr = invite ? null : passwordProblem(req.body?.password);
    if (pwErr) return bad(res, pwErr);
    const role = req.body?.role === "admin" ? "admin" : "member";
    const t = nowIso();
    const info = db.prepare("INSERT INTO users (name, username, passwordHash, role, email, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(name, username, invite ? null : await hashPassword(req.body.password), role, email, t, t);
    const id = Number(info.lastInsertRowid);
    if (invite) {
      try {
        await sendLink(id, "invite");
      } catch (e: any) {
        db.prepare("DELETE FROM users WHERE id=?").run(id);
        return bad(res, `The invite couldn't be sent, so ${name} wasn't added: ${String(e?.message ?? e).slice(0, 200)}`, 502);
      }
    }
    res.json(publicUser(db, db.prepare("SELECT * FROM users WHERE id=?").get(id)));
  });
  /** Rename, change role, or set a new password (which signs them out everywhere). */
  r.delete("/users/:id/sessions", (req, res) => {
    const id = Number(req.params.id);
    if (id === uidOf(req)) return bad(res, "Use your account settings to sign out your own devices.", 409);
    if (!db.prepare("SELECT 1 FROM users WHERE id=?").get(id)) return bad(res, "There's no one with that id in the household.", 404);
    const removed = db.prepare("DELETE FROM sessions WHERE userId=?").run(id).changes;
    res.json({ ok: true, removed });
  });
  r.put("/users/:id", async (req, res) => {
    const id = Number(req.params.id);
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(id) as any;
    if (!u) return bad(res, "There's no one with that id in the household.", 404);
    const b = req.body ?? {};
    if (b.name !== undefined && !cleanName(b.name)) return bad(res, "Enter a name.");
    if (b.email !== undefined && b.email !== null && b.email !== "" && !isEmail(String(b.email).trim())) return bad(res, "That doesn't look like an email address.");
    if (b.role !== undefined && !["admin", "member"].includes(b.role)) return bad(res, "The role is admin or member.");
    if (b.role === "member" && u.role === "admin" && admins() <= 1) return bad(res, "The household needs at least one admin.", 409);
    const localAdmins = () => (db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND passwordHash IS NOT NULL AND ldapOnly=0 AND localDisabled=0 AND id<>?").get(id) as { n: number }).n;
    if (b.ldapOnly !== undefined && typeof b.ldapOnly !== "boolean") return bad(res, "ldapOnly must be true or false.");
    if (b.ldapOnly === true && (!ldapOn() || u.ldapDisabled || !db.prepare("SELECT 1 FROM user_identities WHERE userId=? AND source='ldap'").get(id))) return bad(res, "First configure and enable LDAP and sign in with this person's directory account.", 409);
    if ((b.role === "member" || b.ldapOnly === true) && u.role === "admin" && !u.ldapOnly && !u.localDisabled && u.passwordHash && !localAdmins()) return bad(res, "Keep at least one admin who can sign in with a Brewlab password for recovery.", 409);
    if (b.username !== undefined) {
      const un = String(b.username).trim();
      if (!USERNAME_RE.test(un)) return bad(res, "A username is 1–40 letters, numbers, dots, dashes or underscores.");
      if (db.prepare("SELECT 1 FROM users WHERE username=? AND id<>?").get(un, id)) return bad(res, "Someone in the household already has that username.", 409);
    }
    let hash: string | undefined;
    if (b.password !== undefined) {
      const pwErr = passwordProblem(b.password);
      if (pwErr) return bad(res, pwErr);
      hash = await hashPassword(b.password);
    }
    // Password hashing yields to other requests; re-check the recovery admin before writing.
    const current = db.prepare("SELECT role, passwordHash, ldapOnly, localDisabled, ldapDisabled, authSource, externalId FROM users WHERE id=?").get(id) as any;
    if (!current) return bad(res, "There's no one with that id in the household.", 404);
    if (b.ldapOnly === true && (!ldapOn() || current.ldapDisabled || !db.prepare("SELECT 1 FROM user_identities WHERE userId=? AND source='ldap'").get(id))) return bad(res, "First configure and enable LDAP and sign in with this person's directory account.", 409);
    if ((b.role === "member" || b.ldapOnly === true) && current.role === "admin" && !current.ldapOnly && !current.localDisabled && current.passwordHash && !localAdmins()) return bad(res, "Keep at least one admin who can sign in with a Brewlab password for recovery.", 409);
    db.transaction(() => {
      if (b.name !== undefined) db.prepare("UPDATE users SET name=? WHERE id=?").run(cleanName(b.name), id);
      if (b.role !== undefined) db.prepare("UPDATE users SET role=? WHERE id=?").run(b.role, id);
      if (b.ldapOnly !== undefined) {
        db.prepare("UPDATE users SET ldapOnly=? WHERE id=?").run(b.ldapOnly ? 1 : 0, id);
        if (b.ldapOnly && !u.ldapOnly) {
          db.prepare("DELETE FROM password_tokens WHERE userId=?").run(id);
          const c = cookieOf(req, SESSION_COOKIE);
          db.prepare("DELETE FROM sessions WHERE userId=? AND tokenHash IS NOT ?").run(id, id === uidOf(req) && c ? sha256(c) : null);
        }
      }
      if (b.username !== undefined) db.prepare("UPDATE users SET username=? WHERE id=?").run(String(b.username).trim(), id);
      if (b.email !== undefined) db.prepare("UPDATE users SET email=? WHERE id=?").run(b.email ? String(b.email).trim() : null, id);
      if (hash) {
        db.prepare("UPDATE users SET passwordHash=? WHERE id=?").run(hash, id);
        if (id !== uidOf(req)) db.prepare("DELETE FROM sessions WHERE userId=?").run(id);
        if (b.revokeTokens === true) db.prepare("DELETE FROM api_tokens WHERE userId=?").run(id);
      }
      db.prepare("UPDATE users SET updatedAt=? WHERE id=?").run(nowIso(), id);
    })();
    res.json(publicUser(db, db.prepare("SELECT * FROM users WHERE id=?").get(id)));
  });
  r.delete("/users/:id", (req, res) => {
    const id = Number(req.params.id);
    if (id === uidOf(req)) return bad(res, "You can't remove yourself. Another admin can.", 409);
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(id) as any;
    if (!u) return bad(res, "There's no one with that id in the household.", 404);
    if (u.role === "admin" && admins() <= 1) return bad(res, "The household needs at least one admin.", 409);
    if (u.role === "admin" && u.passwordHash && !u.ldapOnly && !u.localDisabled && !(db.prepare("SELECT 1 FROM users WHERE role='admin' AND passwordHash IS NOT NULL AND ldapOnly=0 AND localDisabled=0 AND id<>?").get(id))) return bad(res, "Keep at least one admin who can sign in with a Brewlab password for recovery.", 409);
    deleteUser(db, id, uidOf(req));
    res.json({ ok: true });
  });

  return r;
}
