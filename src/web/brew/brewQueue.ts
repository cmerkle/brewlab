// Brews saved without a connection: kept on this device, per person, and sent when the server answers again. Each has an
// operation id the server remembers (`brew_ops`), so sending one twice (a reply that got lost) never adds a second brew.
import { useSyncExternalStore } from "react";
import { api, ApiError, type Brew, type FollowUp } from "../api";

export interface QueuedBrew {
  opId: string;
  /** What Save would have posted (with its `brewedAt`). */
  body: Record<string, any>;
  savedAt: string;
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
/** Keep a brew to send later. The same form saved again replaces its earlier copy. */
export const queueBrew = (uid: number, opId: string, body: QueuedBrew["body"]): boolean =>
  write(uid, [...queuedBrews(uid).filter((q) => q.opId !== opId), { opId, body, savedAt: new Date().toISOString() }]);
export const discardQueued = (uid: number, opId: string) => write(uid, queuedBrews(uid).filter((q) => q.opId !== opId));
/** Try a refused brew again without what it was linked to (a bag, water or photo that's gone); the names stay. */
export const unlinkQueued = (uid: number, opId: string) => write(uid, queuedBrews(uid).map((q) => q.opId !== opId ? q
  : { ...q, refused: null, body: { ...q.body, inventoryId: null, waterId: null, photos: [], roasterNoteScores: [], suggestionFrom: null } }));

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

const TIMEOUT_MS = 20_000;
export type SavedBrew = Brew & { followUp: FollowUp | null };
/** Save a new brew. Safe to repeat with the same `opId`; edits made since an earlier try land on the brew that one made. */
export async function sendBrew(body: QueuedBrew["body"], opId: string): Promise<SavedBrew> {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    const r = await api.post<SavedBrew & { changed?: boolean }>("/api/brews", { ...body, opId }, stop.signal);
    if (!r?.id) throw new TypeError("The reply was cut off.");
    if (!r.changed) return r;
    return { ...(await api.put<Brew>(`/api/brews/${r.id}`, body)), followUp: r.followUp };
  } finally { clearTimeout(t); }
}

let sending = false;
/** Send what's waiting, oldest first; stops at the first one the server doesn't answer. Returns how many were saved. */
export async function sendQueued(uid: number): Promise<number> {
  if (sending) return 0;
  sending = true;
  let sent = 0;
  try {
    for (const q of queuedBrews(uid)) {
      if (q.refused) continue;
      try {
        await sendBrew(q.body, q.opId);
        sent++;
        discardQueued(uid, q.opId);
      } catch (e) {
        if (e instanceof ApiError && e.status === 410) { discardQueued(uid, q.opId); continue; } // saved earlier, then deleted
        // 401: signed out; 429 or 5xx: the server's trouble, not the brew's. Try again later.
        if (!(e instanceof ApiError) || e.status === 401 || e.status === 429 || e.status >= 500) break;
        write(uid, queuedBrews(uid).map((x) => (x.opId === q.opId ? { ...x, refused: e.message } : x)));
      }
    }
  } finally { sending = false; }
  return sent;
}
