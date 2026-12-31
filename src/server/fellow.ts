// Fellow's cloud service, for Aiden brew profiles. Fellow has no public API: this uses the private one its app
// uses (as documented by the community's open client), so it can change without notice. Everything here fails
// with a plain message (FellowError) and nothing else in Brewlab depends on it.
//
// Each person's Fellow email and password live in secrets.json ("fellowUsers", by user id; 0600, outside the
// database, so never in exports or backups) and are never sent back to the browser. Sign-in tokens stay in memory.
import { readSection, writeSection } from "./secrets.js";
import { readMachineProfile, type MachineProfile } from "../shared/aidensync.js";
import { cleanAidenProfile, readAidenProfile, brewLinkId, brewLinkUrl, type AidenProfile } from "../shared/aiden.js";

const BASE = (process.env.FELLOW_API_URL || "https://l8qtmnc692.execute-api.us-west-2.amazonaws.com/v1").replace(/\/$/, "");
const UA = process.env.FELLOW_USER_AGENT || "Brewlab (self-hosted coffee app)";
const TIMEOUT_MS = 15_000;

export interface FellowAccount { email: string; password: string }
export class FellowError extends Error {
  /** `extra` goes to the browser with the message (e.g. the Aidens to choose from). */
  constructor(message: string, public status = 502, public extra?: Record<string, unknown>) { super(message); }
}

export const fellowAccount = (uid: number): FellowAccount | null => readSection<Record<string, FellowAccount>>("fellowUsers")?.[String(uid)] ?? null;
export function setFellowAccount(uid: number, a: FellowAccount | null) {
  const all = { ...(readSection<Record<string, FellowAccount>>("fellowUsers") ?? {}) };
  if (a) all[String(uid)] = a;
  else delete all[String(uid)];
  listed.delete(uid);
  writeSection("fellowUsers", Object.keys(all).length ? all : null);
  tokens.delete(uid);
}

/** Sign-in tokens by person (memory only), with the account they're for. */
const tokens = new Map<number, { email: string; token: string }>();

async function call(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<{ status: number; json: any }> {
  let res: Response, text: string;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { "User-Agent": UA, Accept: "application/json", ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await res.text();
  } catch (e: any) {
    throw new FellowError(e?.name === "TimeoutError" ? "Fellow's service didn't answer in time. Try again in a moment." : "Couldn't reach Fellow's service. Check the server's internet connection.");
  }
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, json };
}

async function signIn(uid: number, a: FellowAccount, cache = true): Promise<string> {
  const r = await call("POST", "/auth/login", { body: { email: a.email, password: a.password } });
  if (r.status === 429) throw new FellowError("Fellow is limiting sign-ins right now. Try again in a few minutes.", 429);
  if (typeof r.json?.accessToken !== "string") {
    if (r.status >= 500) throw new FellowError("Fellow's service had a problem signing in. Try again later.");
    throw new FellowError("Fellow didn't accept that email and password.", 400);
  }
  if (cache) tokens.set(uid, { email: a.email, token: r.json.accessToken });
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

const failed = (what: string, r: { status: number; json: any }, title = "") =>
  // Names are unique on an Aiden.
  title && r.status < 500 && /already exists/i.test(String(r.json?.message ?? "")) ? new FellowError(`There's already a “${title}” on your Aiden. Rename this recipe, or delete that one in Fellow's app, then send it again.`, 409) :
  new FellowError(r.status === 429 ? "Fellow is limiting requests right now. Try again in a few minutes." : r.status >= 500
    ? `Fellow's service had a problem ${what}. Try again later.`
    : `Fellow refused ${what}${typeof r.json?.message === "string" ? `: ${r.json.message.slice(0, 200)}` : "."} Fellow's service may have changed.`, r.status === 429 ? 429 : 502);

export interface FellowDevice { id: string; name: string }
/** The account's Aidens. `account` lets a new email/password be tried before it's saved. */
export async function fellowDevices(uid: number, account?: FellowAccount, fresh = true): Promise<FellowDevice[]> {
  const path = "/devices?dataType=real";
  // A connection attempt must not replace the saved account's token while its credentials are being checked.
  const r = account && fresh
    ? await call("GET", path, { token: await signIn(uid, account, false) })
    : await asPerson(uid, "GET", path, undefined, account ?? fellowAccount(uid));
  if (r.status !== 200 || !Array.isArray(r.json)) throw failed("listing your Aidens", r);
  return r.json.filter((d: any) => d && typeof d.id === "string").map((d: any) => ({ id: d.id, name: typeof d.displayName === "string" && d.displayName.trim() ? d.displayName.trim().slice(0, 60) : "Aiden" }));
}

/** The profiles on one of the account's Aidens: yours, Fellow's own and its Drops. */
async function profilesOn(uid: number, device: FellowDevice, account: FellowAccount): Promise<(MachineProfile & { deviceId: string; deviceName: string })[]> {
  const r = await asPerson(uid, "GET", `/devices/${encodeURIComponent(device.id)}/profiles`, undefined, account);
  if (r.status !== 200 || !Array.isArray(r.json)) throw failed("listing what's on your Aiden", r);
  return r.json.map(readMachineProfile).filter((m) => m != null).map((m) => ({ ...m, deviceId: device.id, deviceName: device.name }));
}
/** Listed a moment ago, for the check Brew setup makes on its own (memory only; dropped by a send). */
const listed = new Map<number, { email: string; at: number; all: Awaited<ReturnType<typeof profilesOn>> }>();
const LISTED_MS = 60_000;
/** What's on one Aiden right now, for the look before a send; null when that Aiden isn't on the account any more. */
export async function profilesOnDevice(uid: number, deviceId: string) {
  const account = fellowAccount(uid);
  if (!account) throw new FellowError("Connect your Fellow account first (Settings → Brewing → Fellow Aiden).", 400);
  const device = (await fellowDevices(uid, account, false)).find((d) => d.id === deviceId);
  return device ? profilesOn(uid, device, account) : null;
}
/** Take one of the person's own profiles off their Aiden. Gone already is fine. The caller has looked at it first (never Fellow's own). */
export async function removeProfile(uid: number, deviceId: string, id: string) {
  listed.delete(uid);
  const r = await asPerson(uid, "DELETE", `/devices/${encodeURIComponent(deviceId)}/profiles/${encodeURIComponent(id)}`);
  if (r.status >= 400 && r.status !== 404) throw failed("deleting it from your Aiden", r);
}
/** Everything on the person's Aidens. Only reads. `fresh`: not the list from a moment ago. */
export async function machineProfiles(uid: number, fresh = true) {
  const account = fellowAccount(uid);
  if (!account) throw new FellowError("Connect your Fellow account first (Settings → Brewing → Fellow Aiden).", 400);
  const had = listed.get(uid);
  if (!fresh && had && had.email === account.email && Date.now() - had.at < LISTED_MS) return had.all;
  const all = [];
  for (const d of await fellowDevices(uid, account, false)) all.push(...(await profilesOn(uid, d, account)));
  listed.set(uid, { email: account.email, at: Date.now(), all });
  return all;
}

/**
 * Saves the profile on the person's Aiden (updating the one it was saved as before, if it's still there) and asks
 * Fellow for its brew.link. Making a link needs the profile on an Aiden: that's how Fellow shares profiles.
 *
 * Which Aiden: the one asked for (`deviceId`), else the one it was saved on, else the only one; with several and no
 * choice it stops (409, with the Aidens to choose from) before anything is saved. `onSaved` runs as soon as the
 * profile is on the Aiden, before the link is asked for, so a link that fails is retried on that profile (a PATCH,
 * then the link again) and never adds a second one.
 */
export async function sendProfile(uid: number, profile: AidenProfile, before: { deviceId?: string | null; deviceProfileId?: string | null } | null,
  opts: {
    deviceId?: string | null;
    linkOnly?: boolean;
    onCreate?: (device: FellowDevice) => void;
    onCreateRejected?: () => void;
    onSaved?: (s: { deviceId: string; deviceName: string; deviceProfileId: string }) => void;
  } = {}) {
  // One account for the whole send, even if the person reconnects another meanwhile.
  const account = fellowAccount(uid);
  if (!account) throw new FellowError("Connect your Fellow account first (Settings → Brewing → Fellow Aiden).", 400);
  listed.delete(uid);
  const as = (method: string, path: string, body?: unknown) => asPerson(uid, method, path, body, account);
  const devices = await fellowDevices(uid, account, false);
  if (!devices.length) throw new FellowError("There's no Aiden on your Fellow account yet. Set it up in Fellow's app first.", 400);
  const asked = opts.deviceId ? devices.find((d) => d.id === opts.deviceId) : undefined;
  if (opts.deviceId && !asked) throw new FellowError("That Aiden isn't on your Fellow account any more. Choose another.", 409, { devices });
  // The only Aiden is picked by itself only on a first send: a profile whose Aiden is gone asks, even if one other is left.
  const device = asked ?? devices.find((d) => d.id === before?.deviceId) ?? (devices.length === 1 && !before?.deviceId ? devices[0] : undefined);
  if (!device) {
    throw new FellowError(before?.deviceId ? "The Aiden this profile was saved on isn't on your Fellow account any more. Choose which Aiden to send it to." : "You have more than one Aiden. Choose which one to send it to.", 409, { devices });
  }
  const body = cleanAidenProfile(profile);
  const create = async () => {
    opts.onCreate?.(device);
    const r = await as("POST", `/devices/${encodeURIComponent(device.id)}/profiles`, body);
    // An explicit client rejection means there was no write. A timeout, 5xx, or incomplete success may have saved it.
    if (r.status >= 400 && r.status < 500 && r.status !== 408) opts.onCreateRejected?.();
    if (r.status >= 400 || typeof r.json?.id !== "string" || !r.json.id) throw failed("saving the profile on your Aiden", r, body.title);
    return r.json.id as string;
  };
  let pid: string | null = null;
  // Only the link is missing (saved there, unchanged since): it's shared as it is, without writing the profile again.
  const linkOnly = !!opts.linkOnly && !!before?.deviceProfileId && before.deviceId === device.id;
  if (linkOnly) pid = before!.deviceProfileId!;
  else if (before?.deviceProfileId && before.deviceId === device.id) {
    const r = await as("PATCH", `/devices/${encodeURIComponent(device.id)}/profiles/${encodeURIComponent(before.deviceProfileId)}`, body);
    if (r.status < 400) pid = before.deviceProfileId;
    else if (r.status !== 404) throw failed("updating the profile on your Aiden", r, body.title);
    // Deleted on the Aiden since: it's added again below.
  }
  if (!pid) pid = await create();
  if (!linkOnly) opts.onSaved?.({ deviceId: device.id, deviceName: device.name, deviceProfileId: pid });
  let s = await as("POST", `/devices/${encodeURIComponent(device.id)}/profiles/${encodeURIComponent(pid)}/share`);
  if (linkOnly && s.status === 404) {
    // Deleted on the Aiden since it was saved: it's saved again, then shared.
    pid = await create();
    opts.onSaved?.({ deviceId: device.id, deviceName: device.name, deviceProfileId: pid });
    s = await as("POST", `/devices/${encodeURIComponent(device.id)}/profiles/${encodeURIComponent(pid)}/share`);
  }
  // Only a brew.link address is kept (as https://brew.link/p/<id>), whatever else the service answers.
  const id = typeof s.json?.link === "string" && /^https?:\/\/(www\.)?brew\.link\//i.test(s.json.link.trim()) ? brewLinkId(s.json.link) : null;
  if (s.status >= 400 || !id) {
    const e = failed("making a brew.link", s);
    throw new FellowError(`The profile is saved on ${device.name}, but its brew.link wasn't made: ${e.message} Sending again makes the link for that profile (it won't add a second one).`, e.status);
  }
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
  // Read strictly, before anything is filled in: an unknown profile type or a switch that isn't true/false is refused.
  const read = readAidenProfile(r.json);
  if (read.problem != null) throw new FellowError(`Brewlab can't import that profile. ${read.problem}`, 422);
  return { profile: read.profile, link: brewLinkUrl(id) };
}
