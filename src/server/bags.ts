// Bag words: roast level to the vocabulary's label, tasting notes as tags.
import type { DB } from "./db.js";
import { loadVocab } from "./catalog.js";
import { roastLevelOf, splitTags } from "../shared/stash.js";
import { readElevation, tidyElevation } from "../shared/elevation.js";
import { summaryOf, tidyComponents, type Component } from "../shared/composition.js";
import { separateDecaffeination } from "../shared/decaffeination.js";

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
export function tidyBags(db: DB): { roast: number; tags: number; elevation: number } {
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
  const updateProcessing = db.prepare("UPDATE inventory_items SET processMethod=?, decaffeination=?, components=? WHERE id=?");
  db.transaction(() => {
    for (const bag of db.prepare("SELECT id, processMethod, decaffeination, components FROM inventory_items").all() as any[]) {
      const processing = separateDecaffeination(bag.processMethod, bag.decaffeination);
      const original = parseBagComponents(bag.components);
      const hasLegacyParts = original.some((part) => separateDecaffeination(part.processMethod).decaffeination != null);
      const parts = hasLegacyParts ? tidyComponents(original) : original;
      const process = parts.length >= 2 && (hasLegacyParts || processing.processMethod !== bag.processMethod)
        ? summaryOf(parts).processMethod : processing.processMethod;
      const method = parts.length >= 2 ? bag.decaffeination : processing.decaffeination;
      if (hasLegacyParts || process !== bag.processMethod || method !== bag.decaffeination)
        updateProcessing.run(process, method, hasLegacyParts ? JSON.stringify(parts) : bag.components, bag.id);
    }
  })();
  return { roast, tags, elevation: migrateElevations(db) };
}

function parseBagComponents(value: string | null): Component[] {
  try {
    const parts = JSON.parse(value ?? "null");
    return Array.isArray(parts) ? parts.filter((part) => part && typeof part === "object" && !Array.isArray(part)) : [];
  } catch { return []; }
}

/**
 * Elevation text (from before numbers, 2026-12-16) into the metres columns, once: "1,900 m", "1800-2000 masl", "5,000 ft",
 * a bare number = metres; a blend's components the same. What can't be read is added to the bag owner's own notes
 * ("Elevation: high"), never lost; the text is then cleared, so this runs once per bag.
 */
export function migrateElevations(db: DB): number {
  // Components are looked at as JSON (however it was written, compact or pretty-printed), not as text.
  const oldParts = (c: string | null) => { try { const x = c ? JSON.parse(c) : null; return Array.isArray(x) && x.some((p) => p && typeof p === "object" && "elevation" in p); } catch { return false; } };
  const rows = (db.prepare("SELECT id, ownerId, elevation, components, notes FROM inventory_items WHERE (elevation IS NOT NULL AND TRIM(elevation) <> '') OR components IS NOT NULL").all() as any[])
    .filter((r) => r.elevation?.trim() || oldParts(r.components));
  if (!rows.length) return 0;
  const up = db.prepare("UPDATE inventory_items SET elevation=NULL, elevationLow=COALESCE(elevationLow, ?), elevationHigh=CASE WHEN elevationLow IS NULL THEN ? ELSE elevationHigh END, components=? WHERE id=?");
  // A blend's own elevation is its components' summary: worked out again once their text is numbers.
  const summary = db.prepare("UPDATE inventory_items SET elevationLow=?, elevationHigh=? WHERE id=?");
  db.transaction(() => {
    for (const r of rows) {
      const unread: string[] = [];
      let e = tidyElevation(null, null);
      if (r.elevation?.trim()) {
        const read = readElevation(r.elevation);
        e = { elevationLow: read.elevationLow, elevationHigh: read.elevationHigh };
        if (read.note) unread.push(read.note);
      }
      let comps: string | null = r.components;
      let parts: ReturnType<typeof tidyComponents> | null = null;
      try { if (r.components) { parts = tidyComponents(JSON.parse(r.components), unread); comps = JSON.stringify(parts); } } catch { /* not JSON: left as it is */ }
      up.run(e.elevationLow, e.elevationHigh, comps, r.id);
      if (parts && parts.length >= 2) { const s = summaryOf(parts); summary.run(s.elevationLow, s.elevationHigh, r.id); }
      // Notes still on the bag (an install from before each person's own notes) move to the owner next (moveBagNotes): join them.
      if (unread.length && r.notes != null) db.prepare("UPDATE inventory_items SET notes=? WHERE id=?").run([r.notes, ...unread].join("\n"), r.id);
      else if (unread.length) {
        const owner = db.prepare("SELECT 1 FROM users WHERE id=?").get(r.ownerId) ? r.ownerId : 1;
        const cur = (db.prepare("SELECT notes FROM bag_notes WHERE bagId=? AND userId=?").get(r.id, owner) as any)?.notes ?? null;
        setBagNotes(db, r.id, owner, { notes: [cur, ...unread].filter(Boolean).join("\n") });
      }
    }
  })();
  return rows.length;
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
    ON CONFLICT(bagId, userId) DO UPDATE SET rating=COALESCE(bag_notes.rating, excluded.rating),
      notes=CASE WHEN bag_notes.notes IS NULL THEN excluded.notes WHEN excluded.notes IS NULL OR instr(bag_notes.notes, excluded.notes) > 0 THEN bag_notes.notes
        ELSE bag_notes.notes || char(10) || excluded.notes END`); // both kept: the bag's own notes are never dropped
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
