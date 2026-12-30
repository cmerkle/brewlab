// The assistant's last conversation, kept on this device for the person signed in (never sent to the server), so
// opening the assistant continues it. Kept for `settings.assistantKeepDays` after the last change (0 = not kept);
// cleared by New conversation and on sign-out (`clearAssistantConversations`).

const PREFIX = "brewlab.assistant.";
/** The most recent messages kept: older ones aren't sent to the model anyway (it gets the last 20). */
export const KEEP_MESSAGES = 40;
/** Action buttons (Use coffee, Mark finished) stay this long: Use coffee's operation id is remembered for a day, so a
 * tap can't take the grams twice. Older ones are removed; ask again. */
export const ACTION_TTL_MS = 24 * 3600_000;

export interface StoredConversation<M, F> {
  v: 1;
  savedAt: number;
  messages: M[];
  /** What was typed into each draft's editor. */
  edits: Record<string, Record<string, any>>;
  focus: F | null;
  /** A message typed but not sent. */
  text: string;
  /** Photos added to it. */
  attached?: ChatPhoto[];
}

const keyFor = (uid: number) => `${PREFIX}${uid}`;

export function loadConversation<M, F>(uid: number, keepDays: number): StoredConversation<M, F> | null {
  try {
    const raw = localStorage.getItem(keyFor(uid));
    if (!raw) return null;
    const c = JSON.parse(raw) as StoredConversation<M, F>;
    if (c?.v !== 1 || !Array.isArray(c.messages) || keepDays <= 0 || Date.now() - c.savedAt > keepDays * 86400_000) {
      localStorage.removeItem(keyFor(uid));
      return null;
    }
    return c;
  } catch { return null; }
}

export function saveConversation<M, F>(uid: number, c: Omit<StoredConversation<M, F>, "v" | "savedAt">) {
  try {
    if (!c.messages.length && !c.text.trim() && !c.attached?.length) { localStorage.removeItem(keyFor(uid)); return; }
    localStorage.setItem(keyFor(uid), JSON.stringify({ v: 1, savedAt: Date.now(), ...c, messages: c.messages.slice(-KEEP_MESSAGES) }));
  } catch { /* private mode or full: the conversation just isn't kept */ }
}

/* The photos themselves, for this visit only (the kept conversation has just small previews): session storage, so they survive the page
   reload iOS does when a foldable folds, and are gone once the app is closed. */
export type ChatPhoto = { id: string; /** Small preview, a data: address. */ thumb: string; /** The picture, base64 JPEG. */ data?: string };
const photosKey = (uid: number) => `${PREFIX}photos.${uid}`;
export function loadPhotos(uid: number): Record<string, string> {
  try { return JSON.parse(sessionStorage.getItem(photosKey(uid)) ?? "{}"); } catch { return {}; }
}
/** The newest that fit are kept. */
export function savePhotos(uid: number, photos: Record<string, string>) {
  let list = Object.entries(photos);
  for (; list.length; list = list.slice(1)) try { sessionStorage.setItem(photosKey(uid), JSON.stringify(Object.fromEntries(list))); return; } catch { /* full: without the oldest */ }
  try { sessionStorage.removeItem(photosKey(uid)); } catch { /* private mode */ }
}

export function forgetConversation(uid: number) {
  savePhotos(uid, {});
  try { localStorage.removeItem(keyFor(uid)); } catch { /* private mode */ }
}

/** On sign-out (and at the sign-in screen): nobody's conversation stays on a shared device. */
export function clearAssistantConversations() {
  try {
    for (const store of [localStorage, sessionStorage]) for (let i = store.length - 1; i >= 0; i--) { const k = store.key(i); if (k?.startsWith(PREFIX)) store.removeItem(k); }
  } catch { /* private mode */ }
}
