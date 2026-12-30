import { useEffect, useRef } from "react";

/**
 * Dialogs that come back after a page reload. iOS Safari reloads the page when an iPhone Duo folds or unfolds; a dialog that
 * was open (with what had been typed into it) is kept in this tab's session storage while it's open and reopened by its host on
 * the same page. Closing it drops it. Session storage only: nothing leaves the device, and a new tab starts clean.
 * (A running brew and Brew setup use `brewlab.activeBrew` instead, which also survives the app being closed.)
 */
const KEY = "brewlab.reopen";
const MAX_AGE_MS = 6 * 3600 * 1000;

export type Reopen = { kind: string; id: number | null; hash: string; state: Record<string, any>; at: number };

function read(): Reopen | null {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { return null; }
}

/** The dialog of one of these kinds that was open on this page when it reloaded, if any (left in place: the dialog keeps it). */
export function reopenFor(kinds: string[]): Reopen | null {
  const r = read();
  if (!r || !kinds.includes(r.kind) || r.hash !== location.hash || Date.now() - r.at > MAX_AGE_MS) return null;
  return r;
}

/** Where a dialog used from several places is kept, and what its host needs to open it again. */
export type Keep = { kind: string; id: number | null; state?: Record<string, any> };

/** Forget any kept dialog (sign-out). */
export function clearReopen() {
  try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
}

/**
 * Keep this dialog for a reload while it's open: `kind` + `id` say what to reopen, `state` what was typed. `kind` null = don't
 * (an editor opened from the assistant keeps its edits its own way). Unmounting (closing) drops it.
 */
export function useKeepForReload(kind: string | null, id: number | null, state: Record<string, any>) {
  const json = JSON.stringify(state);
  const hash = useRef(location.hash);
  useEffect(() => {
    if (!kind) return;
    try { sessionStorage.setItem(KEY, JSON.stringify({ kind, id, hash: hash.current, state: JSON.parse(json), at: Date.now() } satisfies Reopen)); } catch { /* storage blocked */ }
  }, [kind, id, json]);
  useEffect(() => () => {
    if (!kind) return;
    const r = read();
    if (r && r.kind === kind && r.id === id) clearReopen();
  }, [kind, id]);
}
