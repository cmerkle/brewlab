// Fellow's cloud service, for Aiden brew profiles. Fellow has no public API: this uses the private one its app
// uses (as documented by the community's open client), so it can change without notice. Everything here fails
// with a plain message (FellowError) and nothing else in Brewlab depends on it.
//
// Each person's Fellow email and password live in secrets.json ("fellowUsers", by user id; 0600, outside the
// database, so never in exports or backups) and are never sent back to the browser. Sign-in tokens stay in memory.
import { readSection, writeSection } from "./secrets.js";
import { cleanAidenProfile, brewLinkId, brewLinkUrl, type AidenProfile } from "../shared/aiden.js";

const BASE = (process.env.FELLOW_API_URL || "https://l8qtmnc692.execute-api.us-west-2.amazonaws.com/v1").replace(/\/$/, "");
const UA = process.env.FELLOW_USER_AGENT || "Brewlab (self-hosted coffee app)";
const TIMEOUT_MS = 15_000;

export interface FellowAccount { email: string; password: string }
export class FellowError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

export const fellowAccount = (uid: number): FellowAccount | null => readSection<Record<string, FellowAccount>>("fellowUsers")?.[String(uid)] ?? null;
export function setFellowAccount(uid: number, a: FellowAccount | null) {
  const all = { ...(readSection<Record<string, FellowAccount>>("fellowUsers") ?? {}) };
  if (a) all[String(uid)] = a;
  else delete all[String(uid)];
  writeSection("fellowUsers", Object.keys(all).length ? all : null);
  tokens.delete(uid);
}

/** Sign-in tokens by person (memory only), with the account they're for. */
const tokens = new Map<number, { email: string; token: string }>();

async function call(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<{ status: number; json: any }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { "User-Agent": UA, Accept: "application/json", ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e: any) {
    throw new FellowError(e?.name === "TimeoutError" ? "Fellow's service didn't answer in time. Try again in a moment." : "Couldn't reach Fellow's service. Check the server's internet connection.");
  }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, json };
}

async function signIn(uid: number, a: FellowAccount): Promise<string> {
  const r = await call("POST", "/auth/login", { body: { email: a.email, password: a.password } });
  if (r.status === 429) throw new FellowError("Fellow is limiting sign-ins right now. Try again in a few minutes.", 429);
  if (typeof r.json?.accessToken !== "string") {
    if (r.status >= 500) throw new FellowError("Fellow's service had a problem signing in. Try again later.");
    throw new FellowError("Fellow didn't accept that email and password.", 400);
  }
  tokens.set(uid, { email: a.email, token: r.json.accessToken });
  return r.json.accessToken;
}

/** A request as this person, signing in first if needed and once more if the token has expired. */
async function asPerson(uid: number, method: string, path: string, body?: unknown, account = fellowAccount(uid)) {
  if (!account) throw new FellowError("Connect your Fellow account first (Settings → Brewing → Fellow Aiden).", 400);
  const cached = tokens.get(uid);
  let token = cached && cached.email === account.email ? cached.token : await signIn(uid, account);
  let r = await call(method, path, { token, body });
  if (r.status === 401 || r.status === 403) {
    token = await signIn(uid, account);
    r = await call(method, path, { token, body });
  }
  return r;
}

const failed = (what: string, r: { status: number; json: any }) =>
  new FellowError(r.status === 429 ? "Fellow is limiting requests right now. Try again in a few minutes." : r.status >= 500
    ? `Fellow's service had a problem ${what}. Try again later.`
    : `Fellow refused ${what}${typeof r.json?.message === "string" ? `: ${r.json.message.slice(0, 200)}` : "."} Fellow's service may have changed.`, r.status === 429 ? 429 : 502);

export interface FellowDevice { id: string; name: string }
/** The account's Aidens. `account` lets a new email/password be tried before it's saved. */
export async function fellowDevices(uid: number, account?: FellowAccount): Promise<FellowDevice[]> {
  if (account) tokens.delete(uid);
  const r = await asPerson(uid, "GET", "/devices?dataType=real", undefined, account ?? fellowAccount(uid));
  if (r.status !== 200 || !Array.isArray(r.json)) throw failed("listing your Aidens", r);
  return r.json.filter((d: any) => d && typeof d.id === "string").map((d: any) => ({ id: d.id, name: typeof d.displayName === "string" && d.displayName.trim() ? d.displayName.trim().slice(0, 60) : "Aiden" }));
}

/**
 * Saves the profile on the person's Aiden (updating the one it was saved as before, if it's still there) and asks
 * Fellow for its brew.link. Making a link needs the profile on an Aiden: that's how Fellow shares profiles.
 */
export async function sendProfile(uid: number, profile: AidenProfile, before?: { deviceId?: string | null; deviceProfileId?: string | null }) {
  const devices = await fellowDevices(uid);
  if (!devices.length) throw new FellowError("There's no Aiden on your Fellow account yet. Set it up in Fellow's app first.", 400);
  const device = devices.find((d) => d.id === before?.deviceId) ?? devices[0];
  const body = cleanAidenProfile(profile);
  let pid: string | null = null;
  if (before?.deviceProfileId && before.deviceId === device.id) {
    const r = await asPerson(uid, "PATCH", `/devices/${encodeURIComponent(device.id)}/profiles/${encodeURIComponent(before.deviceProfileId)}`, body);
    if (r.status < 400) pid = before.deviceProfileId;
    else if (r.status !== 404) throw failed("updating the profile on your Aiden", r);
    // Deleted on the Aiden since: it's added again below.
  }
  if (!pid) {
    const r = await asPerson(uid, "POST", `/devices/${encodeURIComponent(device.id)}/profiles`, body);
    if (r.status >= 400 || typeof r.json?.id !== "string") throw failed("saving the profile on your Aiden", r);
    pid = r.json.id as string;
  }
  const s = await asPerson(uid, "POST", `/devices/${encodeURIComponent(device.id)}/profiles/${encodeURIComponent(pid)}/share`);
  // Only a brew.link address is kept (as https://brew.link/p/<id>), whatever else the service answers.
  const id = typeof s.json?.link === "string" && /^https?:\/\/(www\.)?brew\.link\//i.test(s.json.link.trim()) ? brewLinkId(s.json.link) : null;
  if (s.status >= 400 || !id) throw failed("making a brew.link", s);
  const link = brewLinkUrl(id);
  return { link, deviceId: device.id, deviceName: device.name, deviceProfileId: pid };
}

/** A shared profile (from a brew.link id), as the person if they've connected Fellow, else without signing in. */
export async function sharedProfile(uid: number, id: string): Promise<{ profile: AidenProfile; link: string }> {
  const path = `/shared/${encodeURIComponent(id)}`;
  const r = fellowAccount(uid) ? await asPerson(uid, "GET", path) : await call("GET", path);
  if (r.status === 404) throw new FellowError("Fellow doesn't know that brew.link. Check it and try again.", 404);
  if ((r.status === 401 || r.status === 403) && !fellowAccount(uid)) throw new FellowError("Fellow wants a signed-in account to read brew.links. Connect your Fellow account first (Settings → Brewing → Fellow Aiden).", 400);
  if (r.status !== 200 || !r.json || typeof r.json !== "object") throw failed("reading that brew.link", r);
  return { profile: cleanAidenProfile(r.json), link: brewLinkUrl(id) };
}
