// Brews saved without a connection: kept on this device, per person, and sent when the server answers again. Each has an
// operation id the server remembers (`brew_ops`), so sending one twice (a reply that got lost) never adds a second brew.
import { useSyncExternalStore } from "react";
import { api, ApiError, type Brew, type FollowUp, type Gear } from "../api";
import { fromThirds, inThirds } from "../../shared/grind";

export interface QueuedBrew {
  opId: string;
  /** What Save would have posted (with its `brewedAt`). */
  body: Record<string, any>;
  savedAt: string;
  /** Missing: kept before 0.26, when a dial in thirds was written 5.1 for 5⅓ (`readOldThirds`). */
  exactGrind?: true;
  /** Why the server wouldn't take it (a bag deleted since, say): it waits for you rather than being sent again. */
  refused?: string | null;
}
const EVENT = "brewlab:brew-queue";
const keyOf = (uid: number) => `brewlab.brewQueue.${uid}`;
const NONE: QueuedBrew[] = [];
const cache = new Map<string, { raw: string | null; list: QueuedBrew[] }>();

export function queuedBrews(uid: number): QueuedBrew[] {
  let raw: string | null = null;
  try { raw = localStorage.getItem(keyOf(uid)); } catch { return NONE; }
  const c = cache.get(keyOf(uid));
  if (c && c.raw === raw) return c.list;
  let list = NONE;
  try { const v = JSON.parse(raw ?? "[]"); if (Array.isArray(v) && v.length) list = v.filter((q) => q && typeof q.opId === "string" && q.body); } catch { /* unreadable: nothing to send */ }
  cache.set(keyOf(uid), { raw, list });
  return list;
}
/** False when the device wouldn't keep it (storage full or blocked). */
function write(uid: number, list: QueuedBrew[]): boolean {
  const raw = JSON.stringify(list);
  try {
    if (list.length) localStorage.setItem(keyOf(uid), raw); else localStorage.removeItem(keyOf(uid));
    if (list.length && localStorage.getItem(keyOf(uid)) !== raw) return false;
  } catch { return false; }
  window.dispatchEvent(new Event(EVENT));
  return true;
}
/** The brew was saved from another window; this form is still open with its own version. */
export class AlreadySaved extends Error { constructor() { super("This brew was already saved from another window. Edit it in the Brew Log to change it."); } }
/** Keep a brew to send later. The same form saved again replaces its earlier copy. */
export const queueBrew = (uid: number, opId: string, body: QueuedBrew["body"]): boolean =>
  write(uid, [...queuedBrews(uid).filter((q) => q.opId !== opId), { opId, body, savedAt: new Date().toISOString(), exactGrind: true }]);
export const discardQueued = (uid: number, opId: string) => write(uid, queuedBrews(uid).filter((q) => q.opId !== opId));
/** Try a refused brew again without the links that have gone since (its bag, water, photos or people); the names stay. */
export const repairQueued = (uid: number, opId: string) => write(uid, queuedBrews(uid).map((q) => (q.opId !== opId ? q : { ...q, refused: null, body: { ...q.body, repair: true } })));

const subscribe = (f: () => void) => {
  window.addEventListener(EVENT, f); window.addEventListener("storage", f);
  return () => { window.removeEventListener(EVENT, f); window.removeEventListener("storage", f); };
};
export const useQueuedBrews = (uid: number) => useSyncExternalStore(subscribe, () => queuedBrews(uid));

export const newOpId = (): string => {
  const b = crypto.getRandomValues(new Uint8Array(16)); // randomUUID needs HTTPS; Brewlab often runs over plain http on a home network
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};

/** The server didn't answer (no connection, a timeout, or the proxy in front of it couldn't reach it), as opposed to refusing. */
export const unreachable = (e: unknown): boolean => (e instanceof ApiError ? [502, 503, 504].includes(e.status) : e instanceof TypeError || (e as Error)?.name === "AbortError");
/** Someone else signed in on this browser since: the brew waits for its own person. */
const otherPerson = (e: unknown): boolean => e instanceof ApiError && e.body?.otherPerson === true;
/** Keep a brew that couldn't be saved now, when waiting can help. Returns what to tell the person, or null (show the error instead). */
export function keepForLater(e: unknown, uid: number, opId: string, body: QueuedBrew["body"], first = false): string | null {
  const other = otherPerson(e);
  // The same brew finished in two windows: this one was never saved, so it doesn't take the place of what the other one kept.
  const kept = first ? queuedBrews(uid).find((q) => q.opId === opId) : null;
  if (kept && JSON.stringify(kept.body) !== JSON.stringify(body)) throw new AlreadySaved();
  if (!(other || unreachable(e)) || !queueBrew(uid, opId, body)) return null;
  return other ? "Someone else is signed in here now. This brew is kept on this device and sent when you sign in again."
    : "No connection. This brew is kept on this device and sent when Brewlab answers.";
}

const TIMEOUT_MS = 20_000;
const timed = async <T>(f: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try { return await f(stop.signal); } finally { clearTimeout(t); }
};
export type SavedBrew = Brew & { followUp: FollowUp | null };
/** Save a new brew, as the person who made it. Safe to repeat with the same `opId`: edits made since an earlier try land on the brew that one made. */
export const sendBrew = (body: QueuedBrew["body"], opId: string, uid: number): Promise<SavedBrew> => timed(async (signal) => {
  const r = await api.post<SavedBrew>("/api/brews", { ...body, opId, forUser: uid }, signal);
  if (!r?.id) throw new TypeError("The reply was cut off.");
  return r;
});
/** Did a save with this id get through? Null when that can't be told: no answer, or a server too old to keep the ids. */
export const askSaved = (opId: string): Promise<{ saved: boolean } | null> =>
  timed((signal) => api.get<{ known?: boolean; saved: boolean }>(`/api/brews/ops/${encodeURIComponent(opId)}`, signal)).then((r) => (typeof r?.known === "boolean" ? r : null), () => null);

export interface Sent { sent: number; /** Refused this time: listed with the reason. */ refused: number; /** Why it stopped early, in words. */ stopped: string | null }
/** Brews kept by an older version, before they're sent. */
async function readOldThirds(uid: number) {
  if (!queuedBrews(uid).some((q) => !q.exactGrind && typeof q.body.grindSetting === "number")) return;
  const gear = await timed((s) => api.get<Gear[]>("/api/gear", s));
  write(uid, queuedBrews(uid).map((q) => (q.exactGrind ? q : { ...q, exactGrind: true, body: typeof q.body.grindSetting === "number" && inThirds(gear.find((g) => g.id === q.body.grinderId))
    ? { ...q.body, grindSetting: fromThirds(q.body.grindSetting) } : q.body })));
}
let sending = false;
const setSending = (v: boolean) => { sending = v; window.dispatchEvent(new Event(EVENT)); };
export const useSending = () => useSyncExternalStore(subscribe, () => sending);
/** Send what's waiting, oldest first; stops at the first one the server doesn't answer. Null = already at it. */
export async function sendQueued(uid: number): Promise<Sent | null> {
  if (sending) return null;
  const out: Sent = { sent: 0, refused: 0, stopped: null };
  if (!queuedBrews(uid).some((q) => !q.refused)) return out;
  setSending(true);
  try {
    // A server put back to a version from before the ids would add a brew again each time: wait until it knows them.
    try { await readOldThirds(uid); if (typeof (await timed((s) => api.get<{ known?: boolean }>(`/api/brews/ops/${queuedBrews(uid)[0].opId}`, s)))?.known !== "boolean") throw new TypeError("cut off"); }
    catch (e) {
      out.stopped = e instanceof ApiError && e.status === 404 ? "This Brewlab server is an older version. Waiting brews are sent once it's updated." : e instanceof ApiError && e.status === 401 ? "Sign in to send it." : "Brewlab still can't be reached.";
      return out;
    }
    for (const { opId } of queuedBrews(uid)) {
      const q = queuedBrews(uid).find((x) => x.opId === opId); // discarded or changed meanwhile, perhaps in another tab
      if (!q || q.refused) continue;
      try {
        await sendBrew(q.body, q.opId, uid);
        out.sent++;
        discardQueued(uid, q.opId);
      } catch (e) {
        if (e instanceof ApiError && e.status === 410) { discardQueued(uid, q.opId); continue; } // saved earlier, then deleted
        if (otherPerson(e)) { out.stopped = "Someone else is signed in here now. Your brews are sent when you sign in again."; break; }
        // 401: signed out; 429 or 5xx: the server's trouble, not the brew's. Try again later.
        if (!(e instanceof ApiError) || e.status === 401 || e.status === 429 || e.status >= 500) {
          out.stopped = !(e instanceof ApiError) || unreachable(e) ? "Brewlab still can't be reached." : e.message;
          break;
        }
        out.refused++;
        write(uid, queuedBrews(uid).map((x) => (x.opId === q.opId ? { ...x, refused: e.message } : x)));
      }
    }
  } finally { setSending(false); }
  return out;
}
