// Bag words: roast level to the vocabulary's label, tasting notes as tags.
import type { DB } from "./db.js";
import { loadVocab } from "./catalog.js";
import { roastLevelOf, splitTags } from "../shared/stash.js";

/** "light-medium" → "Medium-light"; text that isn't a known level is kept as written. */
export function normalizeRoastLevel(text: string | null | undefined): string | null {
  const t = text?.trim();
  if (!t) return null;
  return roastLevelOf(t, loadVocab().vocab.roastLevels)?.label ?? t;
}

export const parseTags = (v: unknown): string[] => {
  try {
    const x = JSON.parse(String(v ?? "[]"));
    return Array.isArray(x) ? x.filter((t) => typeof t === "string") : [];
  } catch {
    return [];
  }
};

/** A brew's taste sliders ({ acidity: 3 }): whole numbers 1–5 only. */
export const parseSliders = (v: unknown): Record<string, number> => {
  try {
    const x = JSON.parse(String(v ?? "{}"));
    if (!x || typeof x !== "object" || Array.isArray(x)) return {};
    return Object.fromEntries(Object.entries(x).filter(([k, n]) => /^[a-z0-9-]{1,30}$/.test(k) && Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 5)) as Record<string, number>;
  } catch {
    return {};
  }
};

/** Clean, lower-case, de-duplicated tags. */
export const cleanTags = (tags: string[] | null | undefined) => [...new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 40);

/**
 * One-time tidy for bags saved before tags existed: roast levels to the vocabulary's labels, and a
 * "Tasting notes: a, b" part of the notes (added by imports and Discover) moved into tags.
 */
export function tidyBags(db: DB): { roast: number; tags: number } {
  let roast = 0, tags = 0;
  const up = db.prepare("UPDATE inventory_items SET roastLevel=?, notes=?, tastingNotes=? WHERE id=?");
  db.transaction(() => {
    for (const b of db.prepare("SELECT id, roastLevel, notes, tastingNotes FROM inventory_items").all() as any[]) {
      const rl = normalizeRoastLevel(b.roastLevel);
      let notes = b.notes as string | null;
      let t = parseTags(b.tastingNotes);
      if (!t.length && notes && /tasting notes:/i.test(notes)) {
        const parts = notes.split(" · ");
        const hit = parts.find((p) => /^\s*tasting notes:/i.test(p));
        if (hit) {
          t = splitTags(hit.replace(/^\s*tasting notes:/i, ""));
          notes = parts.filter((p) => p !== hit).join(" · ") || null;
          if (t.length) tags++;
        }
      }
      if (rl !== b.roastLevel) roast++;
      if (rl !== b.roastLevel || notes !== b.notes || JSON.stringify(t) !== JSON.stringify(parseTags(b.tastingNotes))) up.run(rl, notes, JSON.stringify(t), b.id);
    }
  })();
  return { roast, tags };
}

/**
 * Households: a bag's rating and notes are each person's own (bag_notes). Ratings and notes still
 * on the bag itself (older installs, seeds, restored exports) become those of whoever added the
 * bag — the admin for anything from before households — once, and leave the bag.
 */
export function moveBagNotes(db: DB): number {
  const rows = db.prepare("SELECT id, ownerId, rating, notes FROM inventory_items WHERE rating IS NOT NULL OR notes IS NOT NULL").all() as any[];
  if (!rows.length) return 0;
  const put = db.prepare(`INSERT INTO bag_notes (bagId, userId, rating, notes) VALUES (?, ?, ?, ?)
    ON CONFLICT(bagId, userId) DO UPDATE SET rating=COALESCE(bag_notes.rating, excluded.rating), notes=COALESCE(bag_notes.notes, excluded.notes)`);
  db.transaction(() => {
    for (const r of rows) {
      const owner = db.prepare("SELECT 1 FROM users WHERE id=?").get(r.ownerId) ? r.ownerId : 1;
      put.run(r.id, owner, r.rating, r.notes);
    }
    db.prepare("UPDATE inventory_items SET rating=NULL, notes=NULL WHERE rating IS NOT NULL OR notes IS NOT NULL").run();
  })();
  return rows.length;
}

/** One person's rating and notes on a bag. */
export function setBagNotes(db: DB, bagId: number, userId: number, v: { rating?: number | null; notes?: string | null }) {
  const cur = (db.prepare("SELECT rating, notes FROM bag_notes WHERE bagId=? AND userId=?").get(bagId, userId) as any) ?? { rating: null, notes: null };
  const rating = v.rating !== undefined ? v.rating : cur.rating;
  const notes = v.notes !== undefined ? (v.notes?.trim() ? v.notes : null) : cur.notes;
  if (rating == null && notes == null) db.prepare("DELETE FROM bag_notes WHERE bagId=? AND userId=?").run(bagId, userId);
  else db.prepare("INSERT INTO bag_notes (bagId, userId, rating, notes) VALUES (?, ?, ?, ?) ON CONFLICT(bagId, userId) DO UPDATE SET rating=excluded.rating, notes=excluded.notes")
    .run(bagId, userId, rating, notes);
}
