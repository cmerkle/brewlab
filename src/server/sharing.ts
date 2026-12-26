// What the household shares (Settings → Household → Sharing; the admin's choice). Gear, the stash
// and water each have an owner — whoever added the item; anything from before households is the
// admin's — so turning sharing off gives each person back their own, and on again merges them.
import type { DB } from "./db.js";
import { householdSettings } from "./settings.js";

export type SharedArea = "gear" | "stash" | "water" | "filters";
const TABLE: Record<SharedArea, string> = { gear: "gear_items", stash: "inventory_items", water: "water_recipes", filters: "coffee_filters" };
/** Coffee filters are gear: one switch for both. */
const switchOf = (area: SharedArea) => (area === "filters" ? "gear" : area);

export const sharingOf = (db: DB) => householdSettings(db).sharing;

/** SQL that limits a table to what this person sees: everything when shared, else their own. */
export function scope(db: DB, uid: number, area: SharedArea, alias = ""): { sql: string; args: number[] } {
  return sharingOf(db)[switchOf(area)] ? { sql: "1=1", args: [] } : { sql: `${alias}ownerId=?`, args: [uid] };
}

/** Whether this person may see (and change) one row of a shared area. */
export const sees = (db: DB, uid: number, area: SharedArea, row: { ownerId?: number } | undefined | null): boolean =>
  Boolean(row) && (sharingOf(db)[switchOf(area)] || row!.ownerId === uid);

/** One row by id, only if this person sees it. */
export function visibleRow<T = any>(db: DB, uid: number, area: SharedArea, id: unknown): T | undefined {
  const row = db.prepare(`SELECT * FROM ${TABLE[area]} WHERE id=?`).get(id) as any;
  return sees(db, uid, area, row) ? row : undefined;
}

/** Every row this person sees (optionally with an extra condition and order). */
export function visibleRows<T = any>(db: DB, uid: number, area: SharedArea, opts: { where?: string; args?: unknown[]; order?: string; cols?: string; limit?: number } = {}): T[] {
  const s = scope(db, uid, area);
  const where = [s.sql, opts.where].filter(Boolean).join(" AND ");
  const limit = opts.limit != null ? ` LIMIT ${Math.max(0, Math.floor(opts.limit))}` : "";
  return db.prepare(`SELECT ${opts.cols ?? "*"} FROM ${TABLE[area]} WHERE ${where}${opts.order ? ` ORDER BY ${opts.order}` : ""}${limit}`).all(...s.args, ...(opts.args ?? [])) as T[];
}

/**
 * Recipes one person sees: their own, plus others' when the household shares recipes (all of
 * them, or the ones their owners shared). Others' come with `owner` (their name); only the owner edits.
 */
export function recipeScope(db: DB, uid: number) {
  const mode = sharingOf(db).recipes;
  return mode === "all" ? { sql: "1=1", args: [] as number[] } : mode === "per-recipe" ? { sql: "(r.userId=? OR r.shared=1)", args: [uid] } : { sql: "r.userId=?", args: [uid] };
}
