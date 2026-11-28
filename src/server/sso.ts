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
}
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
      adminGroup: env("OIDC_ADMIN_GROUP"), allowedGroup: env("OIDC_ALLOWED_GROUP"),
    } : undefined,
    ldap: ldapEnv ? {
      enabled: true, url: env("LDAP_URL")!, bindDn: env("LDAP_BIND_DN"), bindPassword: env("LDAP_BIND_PASSWORD"),
      baseDn: env("LDAP_BASE_DN") ?? "", userFilter: env("LDAP_USER_FILTER") ?? "(cn={username})",
      adminGroup: env("LDAP_ADMIN_GROUP"), allowedGroup: env("LDAP_ALLOWED_GROUP"), tlsInsecure: env("LDAP_TLS_INSECURE") === "1",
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
    oidc: c.oidc ? { ...c.oidc, clientSecret: undefined, hasSecret: Boolean(c.oidc.clientSecret), redirectUri: redirectUri(c.oidc) } : null,
    ldap: c.ldap ? { ...c.ldap, bindPassword: undefined, hasBindPassword: Boolean(c.ldap.bindPassword) } : null,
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
    };
  } else {
    const url = str(body.url);
    if (!isUrl(url, ["ldap:", "ldaps:"])) return "Enter the LDAP address, like ldap://authentik-ldap:389 or ldaps://…:636.";
    if (!str(body.baseDn)) return "Enter the base DN where people are (authentik: ou=users,dc=ldap,dc=goauthentik,dc=io).";
    const filter = str(body.userFilter) ?? "(cn={username})";
    if (!filter.includes("{username}") || !/^\(.*\)$/.test(filter)) return "The user filter needs {username} and parentheses, like (cn={username}).";
    saved.ldap = {
      enabled: body.enabled !== false, url: url!, baseDn: str(body.baseDn)!, userFilter: filter,
      bindDn: str(body.bindDn), bindPassword: str(body.bindPassword, 4000) ?? (str(body.bindDn) ? saved.ldap?.bindPassword ?? null : null),
      adminGroup: str(body.adminGroup, 300), allowedGroup: str(body.allowedGroup, 300), tlsInsecure: Boolean(body.tlsInsecure),
    };
  }
  writeSection("sso", saved.oidc || saved.ldap ? saved : null);
  return null;
}

/* ------------------------------ people ------------------------------ */

export interface Identity { source: "oidc" | "ldap"; externalId: string; username: string; name: string; email: string | null; groups: string[] }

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
export function personFor(db: DB, id: Identity, cfg: { adminGroup: string | null; allowedGroup: string | null }): number {
  if (cfg.allowedGroup && !inGroup(id.groups, cfg.allowedGroup)) throw new SsoRefused(`Only members of ${cfg.allowedGroup} can sign in to Brewlab.`);
  const t = nowIso();
  const linked = db.prepare("SELECT * FROM users WHERE authSource=? AND externalId=?").get(id.source, id.externalId) as any;
  if (linked) {
    db.prepare("UPDATE users SET email=COALESCE(?, email), updatedAt=? WHERE id=?").run(id.email, t, linked.id);
    if (cfg.adminGroup && !linked.passwordHash) {
      const role = inGroup(id.groups, cfg.adminGroup) ? "admin" : "member";
      const admins = (db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get() as { n: number }).n;
      if (role !== linked.role && !(linked.role === "admin" && admins <= 1)) db.prepare("UPDATE users SET role=? WHERE id=?").run(role, linked.id);
    }
    return linked.id;
  }
  let username = id.username.replace(/[^a-z0-9._-]/gi, "").slice(0, 36) || "user";
  if (!/^[a-z0-9]/i.test(username)) username = `u${username}`;
  for (let n = 2, base = username; db.prepare("SELECT 1 FROM users WHERE username=?").get(username); n++) username = `${base}-${n}`;
  const info = db.prepare("INSERT INTO users (name, username, role, authSource, externalId, email, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id.name.slice(0, 60) || username, username, inGroup(id.groups, cfg.adminGroup) ? "admin" : "member", id.source, id.externalId, id.email, t, t);
  return Number(info.lastInsertRowid);
}

/** Link a signed-in Brewlab account to a directory identity (Settings → You → Link). */
export function linkPerson(db: DB, uid: number, id: Identity) {
  const other = db.prepare("SELECT id FROM users WHERE authSource=? AND externalId=? AND id<>?").get(id.source, id.externalId, uid);
  if (other) throw new SsoRefused("That account is already linked to someone else in the household.");
  db.prepare("UPDATE users SET authSource=?, externalId=?, email=COALESCE(?, email), updatedAt=? WHERE id=?").run(id.source, id.externalId, id.email, nowIso(), uid);
}

/* ------------------------------ OpenID Connect ------------------------------ */

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; userinfo_endpoint?: string; end_session_endpoint?: string }
let discovered: { issuer: string; at: number; doc: Discovery } | null = null;

export const redirectUri = (c: { publicUrl: string }) => `${c.publicUrl.replace(/\/+$/, "")}/api/auth/oidc/callback`;

async function discover(c: OidcConfig): Promise<Discovery> {
  if (discovered && discovered.issuer === c.issuer && Date.now() - discovered.at < 3_600_000) return discovered.doc;
  const url = `${c.issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`The issuer's configuration (${url}) answered ${r.status}.`);
  const doc = (await r.json()) as Discovery;
  if (!doc.authorization_endpoint || !doc.token_endpoint) throw new Error("The issuer's configuration has no authorization or token endpoint.");
  discovered = { issuer: c.issuer, at: Date.now(), doc };
  return doc;
}

/** Sign-ins in progress (state → what to check on the way back), for 10 minutes. */
const pending = new Map<string, { verifier: string; nonce: string; linkUid: number | null; at: number }>();
const b64url = (b: Buffer) => b.toString("base64url");

export async function oidcStart(linkUid: number | null): Promise<string> {
  const c = ssoConfig().oidc!;
  const d = await discover(c);
  for (const [k, v] of pending) if (Date.now() - v.at > 600_000) pending.delete(k);
  const state = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  const nonce = b64url(crypto.randomBytes(16));
  pending.set(state, { verifier, nonce, linkUid, at: Date.now() });
  const u = new URL(d.authorization_endpoint);
  u.search = new URLSearchParams({
    response_type: "code", client_id: c.clientId, redirect_uri: redirectUri(c), scope: "openid profile email",
    state, nonce, code_challenge: b64url(crypto.createHash("sha256").update(verifier).digest()), code_challenge_method: "S256",
  }).toString();
  return u.toString();
}

function claimsOf(idToken: string): any {
  const part = idToken.split(".")[1];
  if (!part) throw new Error("The sign-in answer had no ID token.");
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

/**
 * The way back from the provider: swap the code for tokens (server to server, over the issuer's
 * own connection — so, as OpenID Connect allows, the ID token's issuer, audience, expiry and
 * nonce are checked rather than its signature), then the person it names.
 */
export async function oidcFinish(state: string, code: string): Promise<{ identity: Identity; linkUid: number | null }> {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || Date.now() - p.at > 600_000) throw new SsoRefused("That sign-in took too long or was already used. Try again.");
  const c = ssoConfig().oidc!;
  const d = await discover(c);
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(c), code_verifier: p.verifier, client_id: c.clientId });
  if (c.clientSecret) body.set("client_secret", c.clientSecret);
  const r = await fetch(d.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body, signal: AbortSignal.timeout(10_000) });
  const tok = (await r.json().catch(() => ({}))) as any;
  if (!r.ok || !tok.id_token) throw new Error(`The provider didn't accept the sign-in (${tok.error_description ?? tok.error ?? r.status}).`);
  const claims = claimsOf(tok.id_token);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== d.issuer) throw new Error("The ID token is from a different issuer.");
  if (!aud.includes(c.clientId)) throw new Error("The ID token is for a different client.");
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now() - 60_000) throw new Error("The ID token has expired.");
  if (claims.nonce !== p.nonce) throw new Error("The ID token doesn't match this sign-in.");
  let info: any = {};
  if (d.userinfo_endpoint && tok.access_token) {
    const u = await fetch(d.userinfo_endpoint, { headers: { authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (u?.ok) info = await u.json().catch(() => ({}));
    if (info.sub && info.sub !== claims.sub) info = {};
  }
  const all = { ...info, ...claims };
  const groups = Array.isArray(all.groups) ? all.groups.filter((g: unknown) => typeof g === "string") : [];
  const email = typeof all.email === "string" ? all.email : null;
  const username = String(all.preferred_username ?? email?.split("@")[0] ?? all.sub);
  return {
    identity: { source: "oidc", externalId: String(all.sub), username, name: String(all.name ?? all.given_name ?? username), email, groups },
    linkUid: p.linkUid,
  };
}

/* ------------------------------ LDAP ------------------------------ */

/** RFC 4515: what someone types can't change the filter. */
export const escapeFilter = (s: string) => s.replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, "0")}`);

type LdapClient = Pick<Client, "bind" | "search" | "unbind">;
let makeClient = (c: LdapConfig): LdapClient =>
  new Client({ url: c.url, timeout: 8000, connectTimeout: 5000, tlsOptions: c.url.startsWith("ldaps:") ? { rejectUnauthorized: !c.tlsInsecure } : undefined });
/** Tests use a stand-in directory. */
export const setLdapClientFactory = (f: (c: LdapConfig) => LdapClient) => { makeClient = f; };

const first = (v: unknown): string | null => (Array.isArray(v) ? (v.length ? String(v[0]) : null) : v == null ? null : Buffer.isBuffer(v) ? v.toString("utf8") : String(v));
const all = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)]);

/** Find the person (as the service account), then check their password by binding as them. */
async function ldapFind(c: LdapConfig, username: string) {
  const client = makeClient(c);
  try {
    if (c.bindDn) await client.bind(c.bindDn, c.bindPassword ?? "");
    const { searchEntries } = await client.search(c.baseDn, {
      scope: "sub", filter: c.userFilter.split("{username}").join(escapeFilter(username)), sizeLimit: 2,
      attributes: ["dn", "cn", "uid", "sAMAccountName", "name", "displayName", "mail", "memberOf", "entryUUID", "objectGUID"],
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
  const client = makeClient(c);
  try {
    await client.bind(e.dn, password);
  } catch {
    return null;
  } finally {
    await client.unbind().catch(() => {});
  }
  const un = first(e.uid) ?? first(e.sAMAccountName) ?? first(e.cn) ?? username;
  return {
    source: "ldap", externalId: first(e.entryUUID) ?? first(e.objectGUID) ?? e.dn, username: un,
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
