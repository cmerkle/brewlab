// Coffee filters (Gear → Filters): your own, or copies from the library (catalog/filters/). They follow the
// household's gear sharing switch.
import express, { type Response } from "express";
import { uidOf } from "./auth.js";
import { visibleRow, visibleRows } from "./sharing.js";
import { type DB, nowIso } from "./db.js";
import { FilterSchema, FilterCountSchema, FilterPackSchema, firstError, PastBrewsSchema } from "./schemas.js";
import { loadBrewVocab, loadFilterCatalog, filterFromCatalog } from "./catalog.js";
import { asksPlace, countable, readFilters, tidyFilters, type FilterPlace } from "../shared/coffeefilter.js";

const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });
const fitsOf = (v: unknown): string[] => {
  try { const x = JSON.parse(String(v ?? "[]")); return Array.isArray(x) ? x : []; } catch { return []; }
};
/** How many of a filter the brews made after `since` used (everyone's: the box is shared). */
const usedSince = (db: DB, id: number, since: string) =>
  (db.prepare("SELECT COALESCE(SUM(json_extract(f.value, '$.n')), 0) n FROM brews b, json_each(b.filters) f WHERE b.filters IS NOT NULL AND b.brewedAt > ? AND json_extract(f.value, '$.id') = ?").get(since, id) as { n: number }).n;
/** `left` is worked out from the brews, never counted down, so editing or deleting a brew keeps it right; null = not counted. */
export const filterRow = (db: DB, r: any) => ({ ...r, fits: fitsOf(r.fits), left: r.stockCount == null || !r.stockFrom || !countable(r) ? null : r.stockCount - usedSince(db, r.id, r.stockFrom) });
/** Before a person's brews go with them: what those used stays used. */
export function keepFilterUse(db: DB, uid: number) {
  for (const f of db.prepare("SELECT id, stockFrom FROM coffee_filters WHERE stockCount IS NOT NULL AND stockFrom IS NOT NULL").all() as { id: number; stockFrom: string }[])
    db.prepare(`UPDATE coffee_filters SET stockCount=stockCount-(SELECT COALESCE(SUM(json_extract(f.value, '$.n')), 0) FROM brews b, json_each(b.filters) f
      WHERE b.userId=? AND b.filters IS NOT NULL AND b.brewedAt > ? AND json_extract(f.value, '$.id') = ?) WHERE id=?`).run(uid, f.stockFrom, f.id, f.id);
}

/** A recipe's or brew's filters as saved: linked ones by their name now, the rest by the name they came with; a place only where the method asks. */
export function filterValues(db: DB, uid: number, raw: { id?: number | null; name?: string | null; n?: number; place?: FilterPlace | null }[] | null | undefined, method: string | null): string | null {
  if (raw == null) return null;
  const vocab = loadBrewVocab().vocab;
  return JSON.stringify(tidyFilters(raw.map((f) => {
    const own = f.id != null ? visibleRow(db, uid, "filters", f.id) as { id: number; name: string } | undefined : undefined;
    return { id: own?.id ?? null, name: own?.name ?? f.name ?? "", n: f.n ?? 1, place: method == null || asksPlace(method, vocab) ? f.place ?? null : null };
  })));
}
/** Renamed (or, without `name`, deleted) filter `id`: every recipe and brew that used it follows; a deleted one leaves its name. */
function relink(db: DB, id: number, name?: string) {
  for (const t of ["recipes", "brews"] as const) {
    const rows = db.prepare(`SELECT id, filters FROM ${t} WHERE filters IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(${t}.filters) f WHERE json_extract(f.value, '$.id')=?)`).all(id) as { id: number; filters: string }[];
    for (const r of rows) db.prepare(`UPDATE ${t} SET filters=? WHERE id=?`).run(JSON.stringify(readFilters(r.filters)!.map((f) => (f.id !== id ? f : name == null ? { ...f, id: null } : { ...f, name }))), r.id);
  }
}

export function filterRouter(db: DB) {
  const r = express.Router();
  const get = (id: number | bigint) => filterRow(db, db.prepare("SELECT * FROM coffee_filters WHERE id=?").get(id));
  const mine = (req: express.Request) => visibleRow(db, uidOf(req), "filters", Number(req.params.id));

  /** Shapes and library filters. */
  r.get("/filters/catalog", (_req, res) => res.json(loadFilterCatalog()));

  r.get("/filters", (req, res) => {
    res.json(visibleRows(db, uidOf(req), "filters", { order: "name COLLATE NOCASE, id" }).map((x) => filterRow(db, x)));
  });

  const values = (body: unknown) => {
    const p = FilterSchema.safeParse(body);
    if (!p.success) return { error: firstError(p.error) };
    const d = p.data;
    const known = new Set(loadFilterCatalog().shapes.map((s) => s.id));
    const odd = d.fits.find((f) => !known.has(f));
    if (odd) return { error: `Unknown filter shape "${odd}"` };
    return { row: {
      name: d.name, brand: d.brand?.trim() || null, material: d.material, color: d.color ?? null, size: d.size?.trim() || null, fits: JSON.stringify([...new Set(d.fits)]),
      packSize: d.packSize ?? null, notes: d.notes?.trim() || null, source: d.source?.trim() || null,
    } };
  };
  const insert = (row: Record<string, unknown>, uid: number) => {
    const all = { catalogId: null, catalogSize: null, catalogVersion: null, ...row, ownerId: uid, createdAt: nowIso(), updatedAt: nowIso() };
    const keys = Object.keys(all);
    return get(db.prepare(`INSERT INTO coffee_filters (${keys.join(", ")}) VALUES (${keys.map((k) => `@${k}`).join(", ")})`).run(all).lastInsertRowid);
  };

  r.post("/filters", (req, res) => {
    const v = values(req.body);
    if (!v.row) return bad(res, v.error);
    res.json(insert(v.row, uidOf(req)));
  });

  /** Add one size of a library filter as your own editable copy. */
  r.post("/filters/from-catalog", (req, res) => {
    const f = loadFilterCatalog().filters.find((x) => x.id === req.body?.catalogId);
    const size = f?.sizes.find((s) => s.label === req.body?.size) ?? (f?.sizes.length === 1 && req.body?.size == null ? f.sizes[0] : undefined);
    if (!f) return bad(res, "That filter isn't in the library.", 404);
    if (!size) return bad(res, "Choose one of its sizes.");
    const row = filterFromCatalog(f, size);
    let name = row.name;
    for (let n = 2; visibleRows(db, uidOf(req), "filters", { where: "lower(name)=lower(?)", args: [name], cols: "id" }).length; n++) name = `${row.name} (${n})`;
    res.json(insert({ ...row, name }, uidOf(req)));
  });

  r.put("/filters/:id", (req, res) => {
    const was = mine(req);
    if (!was) return bad(res, "Filter not found", 404);
    const v = values(req.body);
    if (!v.row) return bad(res, v.error);
    db.transaction(() => {
    db.prepare(`UPDATE coffee_filters SET ${Object.keys(v.row).map((k) => `${k}=@${k}`).join(", ")}, updatedAt=@t WHERE id=@id`).run({ ...v.row, t: nowIso(), id: was.id });
    if (v.row.name !== was.name) relink(db, was.id, v.row.name);
    // Now a reusable one: nothing to count.
    if (!countable(v.row)) db.prepare("UPDATE coffee_filters SET stockCount=NULL, stockFrom=NULL WHERE id=?").run(was.id);
    })();
    res.json(get(was.id));
  });

  /**
   * What's left: `{ count }` starts (or corrects) the count from now, null stops it; `{ add, left }` adds a pack. `left` is what the person
   * was shown: when it moved since (a second tap, someone else's pack) nothing is added.
   */
  r.put("/filters/:id/stock", (req, res) => {
    const was = mine(req);
    if (!was) return bad(res, "Filter not found", 404);
    if (req.body?.add != null) {
      const p = FilterPackSchema.safeParse(req.body);
      if (!p.success) return bad(res, firstError(p.error));
      const now = filterRow(db, was).left as number | null;
      if (now == null) return bad(res, "This filter isn't being counted.", 409);
      if (now !== p.data.left) return bad(res, `The count has changed: it's ${now} now. Check it and try again.`, 409);
      db.prepare("UPDATE coffee_filters SET stockCount=stockCount+?, updatedAt=? WHERE id=?").run(p.data.add, nowIso(), was.id);
    } else {
      const p = FilterCountSchema.safeParse(req.body);
      if (!p.success) return bad(res, firstError(p.error));
      const { count } = p.data;
      if (count != null && !countable(was)) return bad(res, "This filter is reusable, so there's nothing to count.");
      db.prepare("UPDATE coffee_filters SET stockCount=?, stockFrom=?, updatedAt=? WHERE id=?").run(count, count == null ? null : nowIso(), nowIso(), was.id);
    }
    res.json(get(was.id));
  });

  /**
   * Set this filter on past brews: only your own, only where nothing is recorded; `undo` clears exactly what was set. What's left doesn't
   * move: those papers were gone when the box was counted, or are made up for here.
   */
  r.post("/filters/:id/past-brews", (req, res) => {
    const was = mine(req), uid = uidOf(req);
    if (!was) return bad(res, "Filter not found", 404);
    const p = PastBrewsSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    const never = loadBrewVocab().vocab.filterNoMethods ?? [];
    const value = JSON.stringify([{ id: was.id, name: was.name, n: 1, place: null }]), done: number[] = [];
    db.transaction(() => {
      let counted = 0;
      for (const id of new Set(p.data.ids)) {
        const b = db.prepare("SELECT filters, method, brewedAt FROM brews WHERE id=? AND userId=?").get(id, uid) as { filters: string | null; method: string | null; brewedAt: string } | undefined;
        if (!b || (p.data.undo ? b.filters !== value : b.filters != null || never.includes(b.method as never))) continue;
        db.prepare("UPDATE brews SET filters=? WHERE id=?").run(p.data.undo ? null : value, id);
        done.push(id);
        if (was.stockFrom && b.brewedAt > was.stockFrom) counted++;
      }
      if (counted && was.stockCount != null) db.prepare("UPDATE coffee_filters SET stockCount=stockCount+? WHERE id=?").run(p.data.undo ? -counted : counted, was.id);
    })();
    res.json({ ids: done, filter: get(was.id) });
  });

  r.delete("/filters/:id", (req, res) => {
    const was = mine(req);
    if (!was) return bad(res, "Filter not found", 404);
    db.transaction(() => { relink(db, was.id); db.prepare("DELETE FROM coffee_filters WHERE id=?").run(was.id); })();
    res.json({ ok: true });
  });

  return r;
}
