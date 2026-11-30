// Single sign-on, alongside Brewlab's own passwords: OpenID Connect (a "Sign in with …" button)
// and LDAP (the usual username and password, checked against the directory). Written for authentik
// (its OAuth2/OpenID provider and its LDAP outpost) and works with other standard ones.
//
// - The first sign-in creates the person; an admin group makes them an admin (synced each sign-in
//   for people created by SSO); an allowed group, if set, limits who may sign in.
// - A Brewlab password always works, so the admin can't be locked out by the directory.
// - Settings live in the secrets file (never in the database, exports or backups) or in env vars,
//   which win. The client secret and bind password are write-only.
import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import * as oidc from "openid-client";
import { jwtVerify, createRemoteJWKSet, decodeProtectedHeader, type JWTPayload } from "jose";
import { isPrivateAddress } from "./imports.js";
import { Client } from "ldapts";
import type { DB } from "./db.js";
import { nowIso } from "./db.js";
import { readSection, writeSection } from "./secrets.js";

/* ------------------------------ settings ------------------------------ */

export interface OidcConfig {
  enabled: boolean;
  /** The issuer URL (authentik: https://auth.example/application/o/brewlab/). */
  issuer: string;
  clientId: string;
  clientSecret: string | null;
  /** Brewlab's own address as people open it (the redirect URI is <publicUrl>/api/auth/oidc/callback). */
  publicUrl: string;
  /** The button: "Sign in with <label>". */
  label: string;
  adminGroup: string | null;
  allowedGroup: string | null;
  /** Signing out of Brewlab also signs out of the provider (when you signed in with it). Default on. */
  logoutProvider?: boolean;
  /** A first sign-in joins an existing, unlinked account with the same username or email. Default on. */
  linkExisting?: boolean;
  recoveryUrl?: string | null;
}
export interface LdapConfig {
  enabled: boolean;
  /** ldap://host:389 or ldaps://host:636 (authentik's LDAP outpost). */
  url: string;
  /** The service account that searches for people (empty: anonymous search). */
  bindDn: string | null;
  bindPassword: string | null;
  /** Where people are (authentik: ou=users,dc=ldap,dc=goauthentik,dc=io). */
  baseDn: string;
  /** {username} is replaced by what was typed (escaped). authentik: (cn={username}). */
  userFilter: string;
  adminGroup: string | null;
  allowedGroup: string | null;
  /** Accept a self-signed certificate on ldaps:// (a LAN directory). */
  tlsInsecure: boolean;
  /** Explicitly allow simple binds without TLS (unsafe; off by default). */
  allowInsecure?: boolean;
  /** A first sign-in joins an existing, unlinked account with the same username or email. Default on. */
  linkExisting?: boolean;
  recoveryUrl?: string | null;
  /** Time allowed for a user's bind, including a second-factor approval. */
  bindTimeoutSeconds?: number;
}
export const DEFAULT_LDAP_BIND_TIMEOUT_SECONDS = 120;
const ldapBindTimeout = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n >= 10 && n <= 300 ? n : DEFAULT_LDAP_BIND_TIMEOUT_SECONDS; };
export interface SsoConfig { oidc: OidcConfig | null; ldap: LdapConfig | null }

const env = (k: string) => (process.env[k]?.trim() ? process.env[k]!.trim() : null);

/** The env vars, when set, replace that half of the settings entirely. */
function fromEnv(): Partial<SsoConfig> & { oidcEnv: boolean; ldapEnv: boolean } {
  const oidcEnv = Boolean(env("OIDC_ISSUER"));
  const ldapEnv = Boolean(env("LDAP_URL"));
  return {
    oidcEnv, ldapEnv,
    oidc: oidcEnv ? {
      enabled: true, issuer: env("OIDC_ISSUER")!, clientId: env("OIDC_CLIENT_ID") ?? "", clientSecret: env("OIDC_CLIENT_SECRET"),
      publicUrl: env("OIDC_PUBLIC_URL") ?? env("PUBLIC_URL") ?? "", label: env("OIDC_LABEL") ?? "SSO",
      adminGroup: env("OIDC_ADMIN_GROUP"), allowedGroup: env("OIDC_ALLOWED_GROUP"), logoutProvider: env("OIDC_LOGOUT_PROVIDER") !== "0", linkExisting: env("OIDC_LINK_EXISTING") !== "0", recoveryUrl: env("OIDC_RECOVERY_URL"),
    } : undefined,
    ldap: ldapEnv ? {
      enabled: true, url: env("LDAP_URL")!, bindDn: env("LDAP_BIND_DN"), bindPassword: env("LDAP_BIND_PASSWORD"),
      baseDn: env("LDAP_BASE_DN") ?? "", userFilter: env("LDAP_USER_FILTER") ?? "(cn={username})",
      adminGroup: env("LDAP_ADMIN_GROUP"), allowedGroup: env("LDAP_ALLOWED_GROUP"), tlsInsecure: env("LDAP_TLS_INSECURE") === "1", allowInsecure: env("LDAP_ALLOW_INSECURE") === "1", linkExisting: env("LDAP_LINK_EXISTING") !== "0", recoveryUrl: env("LDAP_RECOVERY_URL"), bindTimeoutSeconds: ldapBindTimeout(env("LDAP_BIND_TIMEOUT_SECONDS")),
    } : undefined,
  };
}

export function ssoConfig(): SsoConfig & { oidcEnv: boolean; ldapEnv: boolean } {
  const saved = readSection<SsoConfig>("sso") ?? { oidc: null, ldap: null };
  const e = fromEnv();
  return { oidc: e.oidc ?? saved.oidc ?? null, ldap: e.ldap ?? saved.ldap ?? null, oidcEnv: e.oidcEnv, ldapEnv: e.ldapEnv };
}
export const oidcOn = () => { const c = ssoConfig().oidc; return Boolean(c?.enabled && c.issuer && c.clientId && c.publicUrl); };
export const ldapOn = () => { const c = ssoConfig().ldap; return Boolean(c?.enabled && c.url && c.baseDn); };

/** What the settings screen sees: never the client secret or bind password, only whether they're set. */
export function ssoView() {
  const c = ssoConfig();
  return {
    oidc: c.oidc ? {
      ...c.oidc, clientSecret: undefined, hasSecret: Boolean(c.oidc.clientSecret), redirectUri: redirectUri(c.oidc),
      logoutProvider: c.oidc.logoutProvider !== false, logoutUri: backchannelUri(c.oidc), postLogoutUri: postLogoutUri(c.oidc),
      linkExisting: c.oidc.linkExisting !== false,
    } : null,
    ldap: c.ldap ? { ...c.ldap, bindPassword: undefined, hasBindPassword: Boolean(c.ldap.bindPassword), linkExisting: c.ldap.linkExisting !== false, bindTimeoutSeconds: ldapBindTimeout(c.ldap.bindTimeoutSeconds) } : null,
    oidcEnv: c.oidcEnv, ldapEnv: c.ldapEnv,
  };
}

const str = (v: unknown, max = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const isUrl = (v: string | null, schemes: string[]) => {
  if (!v) return false;
  try {
    return schemes.includes(new URL(v).protocol);
  } catch {
    return false;
  }
};

/** Save the OIDC or LDAP half from the settings screen. A blank secret keeps the saved one. */
export function saveSso(kind: "oidc" | "ldap", body: any): string | null {
  const saved = readSection<SsoConfig>("sso") ?? { oidc: null, ldap: null };
  const recoveryUrl = body && body.recoveryUrl !== undefined ? str(body.recoveryUrl, 2000) : undefined;
  if (recoveryUrl && !isUrl(recoveryUrl, ["https:", "http:"])) return "Password recovery links must start with http:// or https://.";
  if (body == null) {
    saved[kind] = null;
  } else if (kind === "oidc") {
    const issuer = str(body.issuer);
    const publicUrl = str(body.publicUrl)?.replace(/\/+$/, "") ?? null;
    if (!isUrl(issuer, ["https:", "http:"])) return "Enter the issuer URL (authentik: the provider's OpenID Configuration Issuer).";
    if (!str(body.clientId)) return "Enter the client ID.";
    if (!isUrl(publicUrl, ["https:", "http:"])) return "Enter Brewlab's address as people open it, like https://brewlab.example.";
    saved.oidc = {
      enabled: body.enabled !== false, issuer: issuer!, clientId: str(body.clientId)!, publicUrl: publicUrl!,
      clientSecret: str(body.clientSecret, 4000) ?? saved.oidc?.clientSecret ?? null,
      label: str(body.label, 40) ?? "SSO", adminGroup: str(body.adminGroup, 200), allowedGroup: str(body.allowedGroup, 200),
      logoutProvider: body.logoutProvider !== false, linkExisting: body.linkExisting === undefined ? saved.oidc?.linkExisting !== false : body.linkExisting !== false, recoveryUrl: recoveryUrl === undefined ? saved.oidc?.recoveryUrl ?? null : recoveryUrl,
    };
  } else {
    const url = str(body.url);
    if (!isUrl(url, ["ldap:", "ldaps:"])) return "Enter the LDAP address, like ldap://authentik-ldap:389 or ldaps://…:636.";
    if (!str(body.baseDn)) return "Enter the base DN where people are (authentik: ou=users,dc=ldap,dc=goauthentik,dc=io).";
    const filter = str(body.userFilter) ?? "(cn={username})";
    if (!filter.includes("{username}") || !/^\(.*\)$/.test(filter)) return "The user filter needs {username} and parentheses, like (cn={username}).";
    const timeout = body.bindTimeoutSeconds === undefined ? ldapBindTimeout(saved.ldap?.bindTimeoutSeconds) : Number(body.bindTimeoutSeconds);
    if (!Number.isInteger(timeout) || timeout < 10 || timeout > 300) return "LDAP sign-in timeout must be 10 to 300 seconds.";
    saved.ldap = {
      enabled: body.enabled !== false, url: url!, baseDn: str(body.baseDn)!, userFilter: filter,
      bindDn: str(body.bindDn), bindPassword: str(body.bindPassword, 4000) ?? (str(body.bindDn) ? saved.ldap?.bindPassword ?? null : null),
      adminGroup: str(body.adminGroup, 300), allowedGroup: str(body.allowedGroup, 300), tlsInsecure: Boolean(body.tlsInsecure), allowInsecure: body.allowInsecure === undefined ? saved.ldap?.allowInsecure === true : body.allowInsecure === true, linkExisting: body.linkExisting === undefined ? saved.ldap?.linkExisting !== false : body.linkExisting !== false, recoveryUrl: recoveryUrl === undefined ? saved.ldap?.recoveryUrl ?? null : recoveryUrl, bindTimeoutSeconds: timeout,
    };
  }
  writeSection("sso", saved.oidc || saved.ldap ? saved : null);
  return null;
}

/* ------------------------------ people ------------------------------ */

export interface Identity {
  source: "oidc" | "ldap"; externalId: string; username: string; name: string; email: string | null; groups: string[];
  /** The provider vouches for the email (OIDC email_verified; a directory's own mail attribute). */
  emailVerified?: boolean;
  /** A provider-supplied username, rather than a fallback derived from another claim. */
  matchUsername?: boolean;
  legacyExternalId?: string;
}

const inGroup = (groups: string[], want: string | null) => {
  if (!want) return false;
  const w = want.toLowerCase();
  // A group's name or its full DN (LDAP memberOf: cn=brewlab-admins,ou=groups,…).
  return groups.some((g) => { const x = g.toLowerCase(); return x === w || x.startsWith(`cn=${w},`); });
};

export class SsoRefused extends Error {}

/**
 * The Brewlab person for a directory identity: the one linked to it, else a new one (when it may
 * sign in). People created by SSO follow the admin group; linked Brewlab accounts keep their role.
 */
export function personFor(db: DB, id: Identity, cfg: { adminGroup: string | null; allowedGroup: string | null; linkExisting?: boolean }): number {
  if (cfg.allowedGroup && !inGroup(id.groups, cfg.allowedGroup)) throw new SsoRefused(`Only members of ${cfg.allowedGroup} can sign in to Brewlab.`);
  const t = nowIso();
  const linked = db.prepare("SELECT u.* FROM users u WHERE (u.authSource=? AND u.externalId=?) OR EXISTS (SELECT 1 FROM user_identities i WHERE i.userId=u.id AND i.source=? AND i.externalId=?)").get(id.source, id.externalId, id.source, id.externalId) as any;
  if (linked && (id.source === "oidc" ? linked.oidcDisabled : linked.ldapDisabled)) throw new SsoRefused("This sign-in method is disabled for your Brewlab account.");
  if (linked?.ldapOnly && id.source === "oidc") throw new SsoRefused("This account requires LDAP sign-in. Use your directory username and password.");
  if (linked) {
    db.prepare("UPDATE users SET email=COALESCE(?, email), updatedAt=? WHERE id=?").run(id.email, t, linked.id);
    if (cfg.adminGroup && !linked.passwordHash) {
      const role = inGroup(id.groups, cfg.adminGroup) ? "admin" : "member";
      const admins = (db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get() as { n: number }).n;
      if (role !== linked.role && !(linked.role === "admin" && admins <= 1)) db.prepare("UPDATE users SET role=? WHERE id=?").run(role, linked.id);
    }
    return linked.id;
  }
  if (id.legacyExternalId && (db.prepare("SELECT 1 FROM user_identities WHERE source=? AND externalId=?").get(id.source, id.legacyExternalId) || db.prepare("SELECT 1 FROM users WHERE authSource=? AND externalId=?").get(id.source, id.legacyExternalId)))
    throw new SsoRefused("This directory account uses an older binary ID that can't be verified safely. Ask an admin to set a Brewlab password, then sign in and unlink the old directory account before linking it again.");
  // First sign-in: join an existing Brewlab account that isn't linked to anyone yet, with the same
  // username or (verified) email, instead of making a second account (the admin's setting, default on).
  if (cfg.linkExisting !== false) {
    const byName = id.matchUsername === false ? undefined : db.prepare("SELECT id FROM users WHERE lower(username)=lower(?)").get(id.username) as { id: number } | undefined;
    const byMail = id.email && id.emailVerified
      ? (db.prepare("SELECT id FROM users WHERE lower(email)=lower(?)").all(id.email) as { id: number }[])
      : [];
    if (byMail.length > 1) throw new SsoRefused("More than one Brewlab account has that email. Sign in with your Brewlab password and link your account in Settings → Account.");
    if (byName && byMail[0] && byName.id !== byMail[0].id)
      throw new SsoRefused("Your username and your email belong to two different Brewlab accounts. Sign in with your Brewlab password and link the right one in Settings → Account.");
    const match = byName?.id ?? byMail[0]?.id;
    if (match != null) {
      const flags = db.prepare("SELECT oidcDisabled, ldapDisabled FROM users WHERE id=?").get(match) as { oidcDisabled: number; ldapDisabled: number };
      if (id.source === "oidc" ? flags.oidcDisabled : flags.ldapDisabled) throw new SsoRefused("This sign-in method is disabled for your Brewlab account.");
      if (id.source === "oidc" && (db.prepare("SELECT ldapOnly FROM users WHERE id=?").get(match) as { ldapOnly: number }).ldapOnly) throw new SsoRefused("This account requires LDAP sign-in. Use your directory username and password.");
      linkPerson(db, match, { ...id, email: id.source === "oidc" && !id.emailVerified ? null : id.email });
      return match;
    }
  }
  let username = id.username.replace(/[^a-z0-9._-]/gi, "").slice(0, 36) || "user";
  if (!/^[a-z0-9]/i.test(username)) username = `u${username}`;
  for (let n = 2, base = username; db.prepare("SELECT 1 FROM users WHERE username=?").get(username); n++) username = `${base}-${n}`;
  const info = db.prepare("INSERT INTO users (name, username, role, authSource, externalId, email, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id.name.slice(0, 60) || username, username, inGroup(id.groups, cfg.adminGroup) ? "admin" : "member", id.source, id.externalId, id.email, t, t);
  const uid = Number(info.lastInsertRowid);
  db.prepare("INSERT INTO user_identities (userId, source, externalId) VALUES (?, ?, ?)").run(uid, id.source, id.externalId);
  return uid;
}

/** Link a signed-in Brewlab account to a directory identity (Settings → You → Link). */
export function linkPerson(db: DB, uid: number, id: Identity) {
  const other = db.prepare("SELECT userId FROM user_identities WHERE source=? AND externalId=? AND userId<>?").get(id.source, id.externalId, uid);
  if (other || db.prepare("SELECT 1 FROM users WHERE authSource=? AND externalId=? AND id<>?").get(id.source, id.externalId, uid)) throw new SsoRefused("That account is already linked to someone else in the household.");
  const sameSource = db.prepare("SELECT externalId FROM user_identities WHERE userId=? AND source=?").get(uid, id.source) as { externalId: string } | undefined;
  if (sameSource && sameSource.externalId !== id.externalId) throw new SsoRefused("This Brewlab account is already linked to a different directory identity. Sign in to the existing account and review its links.");
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO user_identities (userId, source, externalId) VALUES (?, ?, ?)").run(uid, id.source, id.externalId);
    db.prepare("UPDATE users SET authSource=COALESCE(authSource, ?), externalId=COALESCE(externalId, ?), email=COALESCE(?, email), updatedAt=? WHERE id=?").run(id.source, id.externalId, id.email, nowIso(), uid);
  })();
}

/* ------------------------------ OpenID Connect ------------------------------ */
// openid-client does the protocol: discovery (the issuer must match), PKCE, state and nonce, the
// code exchange, and the ID token's issuer, audience, authorized party, expiry, nonce and signature
// (the provider's JWKS). Providers must use https; plain http only with OIDC_ALLOW_HTTP=1 and only
// for a provider on this machine or the local network (testing a provider before it has TLS).

export const redirectUri = (c: { publicUrl: string }) => `${c.publicUrl.replace(/\/+$/, "")}/api/auth/oidc/callback`;
/** authentik's "Logout URI" (back-channel): the provider tells Brewlab a session ended. */
export const backchannelUri = (c: { publicUrl: string }) => `${c.publicUrl.replace(/\/+$/, "")}/api/auth/oidc/backchannel-logout`;
/** Where the provider sends you after signing out of it (also a redirect URI to register). */
export const postLogoutUri = (c: { publicUrl: string }) => `${c.publicUrl.replace(/\/+$/, "")}/`;

/** Plain http is only for a provider on a loopback / private address, and only when OIDC_ALLOW_HTTP=1. */
async function assertTransport(u: URL, what: string) {
  if (u.protocol === "https:") return;
  if (u.protocol !== "http:") throw new Error(`The ${what} must be an https address.`);
  if (process.env.OIDC_ALLOW_HTTP !== "1") throw new Error(`The ${what} (${u.origin}) isn't https. Use https, or set OIDC_ALLOW_HTTP=1 to test a provider on your local network.`);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [host] : host === "localhost" ? ["127.0.0.1"] : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length || !addrs.every(isPrivateAddress)) throw new Error(`The ${what} (${u.origin}) isn't https, and OIDC_ALLOW_HTTP only allows a provider on your local network.`);
}

/**
 * The provider's configuration, read again every 10 minutes (and when the settings change), so a
 * change in the provider (a new signing key, say) is picked up without restarting Brewlab.
 */
let configCache: { key: string; config: oidc.Configuration; at: number } | null = null;
const CONFIG_MS = 10 * 60_000;
async function oidcConfig(c: OidcConfig): Promise<oidc.Configuration> {
  const key = JSON.stringify([c.issuer, c.clientId, c.clientSecret]);
  if (configCache?.key === key && Date.now() - configCache.at < CONFIG_MS) return configCache.config;
  const issuer = new URL(c.issuer);
  await assertTransport(issuer, "issuer");
  const http = issuer.protocol === "http:";
  const auth = c.clientSecret ? oidc.ClientSecretPost(c.clientSecret) : oidc.None();
  const tryIssuer = (u: URL) => oidc.discovery(u, c.clientId, undefined, auth, { execute: http ? [oidc.allowInsecureRequests] : [], timeout: 10 });
  let config: oidc.Configuration;
  try {
    config = await tryIssuer(issuer);
  } catch (e: any) {
    // authentik's issuer ends in "/", others don't: people paste either, so try the other spelling once.
    const alt = new URL(issuer);
    alt.pathname = alt.pathname.endsWith("/") ? alt.pathname.replace(/\/+$/, "") : `${alt.pathname}/`;
    try { config = await tryIssuer(alt); } catch { throw new Error(`The issuer's configuration couldn't be read: ${e?.message ?? e}`); }
  }
  const m = config.serverMetadata();
  for (const [what, url] of [["authorization endpoint", m.authorization_endpoint], ["token endpoint", m.token_endpoint], ["userinfo endpoint", m.userinfo_endpoint], ["key set (jwks_uri)", m.jwks_uri], ["end-session endpoint", m.end_session_endpoint]] as const)
    if (url) await assertTransport(new URL(url), what);
  // The ID token's algorithm is judged by Brewlab's own list (verifyProviderJwt checks the signature
  // against it), not the provider's advertised list, which can lag behind a key change.
  const plain = JSON.parse(JSON.stringify(m)) as oidc.ServerMetadata; // the data only (it carries a helper method)
  const own = new oidc.Configuration({ ...plain, id_token_signing_alg_values_supported: [...ASYMMETRIC, ...SECRET_ALGS] }, c.clientId, undefined, auth);
  if (http) oidc.allowInsecureRequests(own);
  own.timeout = 10;
  configCache = { key, config: own, at: Date.now() };
  return own;
}

/**
 * Check a token the provider signed (an ID token, a back-channel logout token): its signature, issuer
 * and audience. Providers sign with a key they publish (RS/PS/ES/EdDSA, checked against `jwks_uri`)
 * or, when no signing key is set (authentik's default), with the client secret (HS256/384/512).
 * Unsigned tokens are refused.
 */
const ASYMMETRIC = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"];
const SECRET_ALGS = ["HS256", "HS384", "HS512"];
let jwksCache: { url: string; set: ReturnType<typeof createRemoteJWKSet> } | null = null;
async function verifyProviderJwt(token: string, c: OidcConfig, config: oidc.Configuration): Promise<JWTPayload> {
  const m = config.serverMetadata();
  let alg: string | undefined;
  try { alg = decodeProtectedHeader(token).alg; } catch { throw new Error("The token from the provider couldn't be read."); }
  const opts = { issuer: m.issuer, audience: c.clientId, clockTolerance: 60 };
  if (alg && /^HS(256|384|512)$/.test(alg)) {
    if (!c.clientSecret) throw new Error("The provider signs its tokens with the client secret (HS256), but no client secret is saved.");
    return (await jwtVerify(token, new TextEncoder().encode(c.clientSecret), { ...opts, algorithms: [alg] })).payload;
  }
  if (!alg || !ASYMMETRIC.includes(alg)) throw new Error(`The provider's token uses an algorithm Brewlab doesn't accept (${alg ?? "none"}).`);
  if (!m.jwks_uri) throw new Error("The issuer publishes no key set (jwks_uri), so its tokens can't be checked.");
  if (jwksCache?.url !== m.jwks_uri) jwksCache = { url: m.jwks_uri, set: createRemoteJWKSet(new URL(m.jwks_uri), { timeoutDuration: 10_000 }) };
  return (await jwtVerify(token, jwksCache.set, { ...opts, algorithms: ASYMMETRIC })).payload;
}

/**
 * Sign-ins in progress, by state, for 10 minutes: what to check on the way back. Each is bound to
 * the browser that started it (a random secret in an HttpOnly cookie; only its hash is kept) and,
 * for linking, to the session and person that asked.
 */
interface Pending { verifier: string; nonce: string; browser: string; link: { uid: number; session: string } | null; at: number }
const pending = new Map<string, Pending>();
const FLOW_MS = 600_000;
const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const sameHash = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const prune = () => { for (const [k, v] of pending) if (Date.now() - v.at > FLOW_MS) pending.delete(k); };

/** Forget flows: all (settings changed), or those of a browser / session (sign-out). */
export function forgetOidcFlows(by?: { browser?: string | null; session?: string | null; uid?: number }) {
  if (!by) { pending.clear(); configCache = null; return; }
  const b = by.browser ? hash(by.browser) : null;
  for (const [k, v] of pending)
    if ((b && v.browser === b) || (by.session && v.link?.session === by.session) || (by.uid != null && v.link?.uid === by.uid)) pending.delete(k);
}
/** Tests: make the flows in progress look `ms` older. */
export const ageOidcFlows = (ms: number) => { for (const v of pending.values()) v.at -= ms; };

/**
 * Off to the provider. `browser`: this browser's binding secret (from its cookie, or new — the
 * caller sets the cookie). `link`: link the signed-in person instead of signing in.
 */
export async function oidcStart(browser: string, link: { uid: number; session: string } | null): Promise<string> {
  const c = ssoConfig().oidc!;
  const config = await oidcConfig(c);
  prune();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const verifier = oidc.randomPKCECodeVerifier();
  pending.set(state, { verifier, nonce, browser: hash(browser), link, at: Date.now() });
  return oidc.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri(c), scope: "openid profile email", state, nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: "S256",
  }).href;
}

/** openid-client's checks in words people can act on. */
function friendly(e: any): Error {
  const m = [e?.message ?? e, e?.cause?.message].filter(Boolean).join(": ");
  const claim = /(?:JWT|ID Token) "(\w+)"/.exec(m)?.[1] ?? e?.cause?.claim;
  if (claim === "iss" || /issuer/i.test(m)) return new Error("The ID token is from a different issuer.");
  if (claim === "nonce") return new Error("The ID token doesn't match this sign-in.");
  if (claim === "aud" || claim === "azp") return new Error("The ID token is for a different client.");
  if (claim === "exp" || /expired/i.test(m)) return new Error("The ID token has expired.");
  if (/signature/i.test(m)) return new Error("The ID token's signature didn't check out.");
  if (/client secret|algorithm Brewlab|key set|couldn't be read/.test(m)) return new Error(m);
  return new Error(`The provider didn't accept the sign-in (${m.slice(0, 200)}).`);
}

/**
 * The way back from the provider. `query`: the callback's query string; `browser`: this browser's
 * binding cookie; `current`: who's signed in here now (for linking).
 */
export async function oidcFinish(query: string, browser: string | null, current: { uid: number; session: string } | null): Promise<{ identity: Identity; linkUid: number | null; sid: string | null; idToken: string | null }> {
  const c = ssoConfig().oidc!;
  const params = new URLSearchParams(query);
  const state = params.get("state") ?? "";
  const p = pending.get(state);
  pending.delete(state); // one use, whatever happens next
  if (!p || Date.now() - p.at > FLOW_MS) throw new SsoRefused("That sign-in took too long or was already used. Try again.");
  if (!browser || !sameHash(hash(browser), p.browser)) throw new SsoRefused("This sign-in was started in another browser. Start it again here.");
  if (p.link && !(current && current.uid === p.link.uid && current.session === p.link.session))
    throw new SsoRefused("Linking was started by another sign-in. Sign in again and link from Settings → Account.");
  const config = await oidcConfig(c);
  let tokens;
  try {
    // The redirect URI as registered (Brewlab's public address), with the provider's answer.
    tokens = await oidc.authorizationCodeGrant(config, new URL(`${redirectUri(c)}?${params}`), {
      pkceCodeVerifier: p.verifier, expectedState: state, expectedNonce: p.nonce, idTokenExpected: true,
    });
  } catch (e: any) {
    throw friendly(e);
  }
  const claims = tokens.claims();
  if (!claims?.sub) throw new Error("The ID token names no one (no subject).");
  // openid-client checked the claims (issuer, audience, expiry, nonce…); the signature is checked here.
  try {
    await verifyProviderJwt(tokens.id_token!, c, config);
  } catch (e: any) {
    throw friendly(e);
  }
  let info: Record<string, unknown> = {};
  if (tokens.access_token && config.serverMetadata().userinfo_endpoint)
    info = (await oidc.fetchUserInfo(config, tokens.access_token, claims.sub).catch(() => ({}))) as Record<string, unknown>; // checks sub matches
  const all: any = { ...info, ...claims };
  const groups = Array.isArray(all.groups) ? all.groups.filter((g: unknown) => typeof g === "string") : [];
  const email = typeof all.email === "string" ? all.email : null;
  const username = String(all.preferred_username ?? email?.split("@")[0] ?? all.sub);
  return {
    identity: { source: "oidc", externalId: String(all.sub), username, name: String(all.name ?? all.given_name ?? username), email, groups, emailVerified: typeof claims.email === "string" ? claims.email_verified === true : info.email_verified === true, matchUsername: typeof all.preferred_username === "string" && !!all.preferred_username.trim() },
    linkUid: p.link?.uid ?? null,
    sid: typeof claims.sid === "string" ? claims.sid : null,
    idToken: tokens.id_token ?? null,
  };
}

/**
 * Where to send the browser after signing out of Brewlab, to sign out of the provider too: its
 * end-session endpoint (when it has one and the setting is on), then back to Brewlab.
 */
export async function oidcLogoutUrl(idToken: string | null): Promise<string | null> {
  const c = ssoConfig().oidc;
  if (!c || !oidcOn() || c.logoutProvider === false) return null;
  const config = await oidcConfig(c);
  if (!config.serverMetadata().end_session_endpoint) return null;
  return oidc.buildEndSessionUrl(config, { post_logout_redirect_uri: postLogoutUri(c), ...(idToken ? { id_token_hint: idToken } : {}) }).href;
}

/**
 * A back-channel logout from the provider (OpenID Connect Back-Channel Logout 1.0): the logout
 * token's signature, issuer, audience and age, the logout event, no nonce, a subject or session id,
 * and not seen before. Returns whose session(s) to end.
 */
const seenLogoutTokens = new Map<string, number>();
export async function oidcBackchannel(logoutToken: string): Promise<{ sub: string | null; sid: string | null }> {
  const c = ssoConfig().oidc;
  if (!c || !oidcOn()) throw new SsoRefused("Single sign-on isn't set up.");
  const config = await oidcConfig(c);
  const t = await verifyProviderJwt(logoutToken, c, config);
  const events = t.events as Record<string, unknown> | undefined;
  if (!events || typeof events["http://schemas.openid.net/event/backchannel-logout"] !== "object") throw new SsoRefused("Not a logout token.");
  if ("nonce" in t) throw new SsoRefused("A logout token can't carry a nonce.");
  if (typeof t.iat !== "number" || Math.abs(Date.now() / 1000 - t.iat) > 600) throw new SsoRefused("The logout token is too old.");
  const sub = typeof t.sub === "string" ? t.sub : null;
  const sid = typeof t.sid === "string" ? t.sid : null;
  if (!sub && !sid) throw new SsoRefused("The logout token names no one.");
  const now = Date.now();
  for (const [k, until] of seenLogoutTokens) if (until < now) seenLogoutTokens.delete(k);
  const jti = typeof t.jti === "string" ? t.jti : null;
  if (!jti) throw new SsoRefused("The logout token has no id (jti).");
  if (seenLogoutTokens.has(jti)) throw new SsoRefused("That logout token was already used.");
  seenLogoutTokens.set(jti, now + 20 * 60_000);
  return { sub, sid };
}

/* ------------------------------ LDAP ------------------------------ */

/** RFC 4515: what someone types can't change the filter. */
export const escapeFilter = (s: string) => s.replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, "0")}`);

type LdapClient = Pick<Client, "bind" | "search" | "unbind" | "startTLS">;
let makeClient = (c: LdapConfig, purpose: "search" | "user"): LdapClient =>
  new Client({ url: c.url, timeout: purpose === "user" ? ldapBindTimeout(c.bindTimeoutSeconds) * 1000 : 8000, connectTimeout: 5000, tlsOptions: c.url.startsWith("ldaps:") ? { rejectUnauthorized: !c.tlsInsecure } : undefined });
/** Tests use a stand-in directory. */
export const setLdapClientFactory = (f: (c: LdapConfig, purpose: "search" | "user") => LdapClient) => { makeClient = f; };

const first = (v: unknown): string | null => (Array.isArray(v) ? (v.length ? String(v[0]) : null) : v == null ? null : Buffer.isBuffer(v) ? v.toString("utf8") : String(v));
const all = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)]);

/** Upgrade ldap:// before any bind unless the admin explicitly allows cleartext. */
async function secureLdap(client: LdapClient, c: LdapConfig) {
  const u = new URL(c.url);
  if (u.protocol === "ldap:" && !c.allowInsecure) {
    const host = u.hostname.replace(/^\[|\]$/g, "");
    await client.startTLS({ host, rejectUnauthorized: !c.tlsInsecure, ...(net.isIP(host) ? {} : { servername: host }) });
  }
}

/** Find the person (as the service account), then check their password by binding as them. */
async function ldapFind(c: LdapConfig, username: string) {
  const client = makeClient(c, "search");
  try {
    await secureLdap(client, c);
    if (c.bindDn) await client.bind(c.bindDn, c.bindPassword ?? "");
    const { searchEntries } = await client.search(c.baseDn, {
      scope: "sub", filter: c.userFilter.split("{username}").join(escapeFilter(username)), sizeLimit: 2,
      attributes: ["dn", "cn", "uid", "sAMAccountName", "name", "displayName", "mail", "memberOf", "entryUUID", "objectGUID"], explicitBufferAttributes: ["objectGUID"],
    });
    return searchEntries;
  } finally {
    await client.unbind().catch(() => {});
  }
}

/** null: no such person or wrong password (the caller counts it as a failed sign-in). */
export async function ldapSignIn(username: string, password: string): Promise<Identity | null> {
  const c = ssoConfig().ldap!;
  if (!username || !password) return null; // an empty password would be an anonymous bind
  const found = await ldapFind(c, username);
  if (found.length !== 1) return null;
  const e = found[0] as Record<string, unknown> & { dn: string };
  const client = makeClient(c, "user");
  try {
    await secureLdap(client, c);
    await client.bind(e.dn, password);
  } catch (e: any) {
    if (e?.code === 49 || e?.name === "InvalidCredentialsError") return null;
    throw e;
  } finally {
    await client.unbind().catch(() => {});
  }
  // authentik's uid is an opaque identifier while cn is the username. Prefer the directory
  // attribute that matches what the person typed before falling back to the other attributes.
  const names = [first(e.uid), first(e.sAMAccountName), first(e.cn)].filter((x): x is string => Boolean(x));
  const un = names.find((x) => x.toLowerCase() === username.toLowerCase()) ?? names[0] ?? username;
  const attr = (name: string) => e[Object.keys(e).find((key) => key.toLowerCase() === name.toLowerCase()) ?? name];
  const uuid = first(attr("entryUUID"));
  const rawGuid = attr("objectGUID");
  const guid = Array.isArray(rawGuid) ? rawGuid[0] : rawGuid;
  // Some servers change attribute-name case, bypassing ldapts' explicit-buffer match. Its UTF-8
  // strings are decoded strictly, so encoding them again recovers the original bytes.
  const binaryGuid = Buffer.isBuffer(guid) ? guid : typeof guid === "string" && guid ? Buffer.from(guid, "utf8") : null;
  return {
    source: "ldap", externalId: uuid ?? (binaryGuid ? `objectGUID:${binaryGuid.toString("hex")}` : first(guid)) ?? e.dn, username: un,
    legacyExternalId: !uuid && binaryGuid ? binaryGuid.toString("utf8") : undefined,
    name: first(e.displayName) ?? first(e.name) ?? first(e.cn) ?? un, email: first(e.mail), groups: all(e.memberOf),
  };
}

/** Settings → Test: can the service account search, and is this username there? */
export async function ldapTest(username: string | null): Promise<string> {
  const c = ssoConfig().ldap;
  if (!c) throw new Error("Save the LDAP settings first.");
  const found = await ldapFind(c, username || "brewlab-connection-test");
  if (!username) return "Connected and searched the directory.";
  if (!found.length) return `Connected, but no one matches ${c.userFilter.replace("{username}", username)} under ${c.baseDn}.`;
  if (found.length > 1) return `Connected, but ${username} matches more than one entry — make the user filter stricter.`;
  const groups = all((found[0] as any).memberOf);
  return `Found ${found[0].dn}${groups.length ? `, in ${groups.length} group${groups.length === 1 ? "" : "s"}` : ""}${c.adminGroup ? (inGroup(groups, c.adminGroup) ? " (an admin)" : " (not in the admin group)") : ""}.`;
}
