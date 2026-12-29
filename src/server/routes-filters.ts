// Coffee filters (Gear → Filters): your own, or copies from the library (catalog/filters/). They follow the
// household's gear sharing switch.
import express, { type Response } from "express";
import { uidOf } from "./auth.js";
import { visibleRow, visibleRows } from "./sharing.js";
import { markEdited, mayUsePhoto, photoRefused, removeUpload } from "./routes-brew.js";
import { type DB, nowIso } from "./db.js";
import { FilterSchema, FilterPackSchema, firstError, PastBrewsSchema } from "./schemas.js";
import { loadBrewVocab, loadFilterCatalog, filterFromCatalog } from "./catalog.js";
import { localDay } from "../shared/filters.js";
import { asksPlace, placeFor, colorOf, countable, readFilters, tidyFilters, type FilterPlace, type FiltersUsed } from "../shared/coffeefilter.js";

const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });
const fitsOf = (v: unknown): string[] => {
  try { const x = JSON.parse(String(v ?? "[]")); return Array.isArray(x) ? x : []; } catch { return []; }
};
/** Packs bought since the first, oldest first. */
const packsOf = (v: unknown): { date: string; price: number }[] => { try { const x = JSON.parse(String(v ?? "[]")); return Array.isArray(x) ? x : []; } catch { return []; } };
const packsJson = (l: { date: string; price: number }[]) => JSON.stringify([...l].sort((a, b) => a.date.localeCompare(b.date)));
/** How many of a filter the brews made after `since` used (everyone's: the box is shared). */
const usedSince = (db: DB, id: number, since: string) =>
  (db.prepare("SELECT COALESCE(SUM(json_extract(f.value, '$.n')), 0) n FROM brews b, json_each(b.filters) f WHERE b.filters IS NOT NULL AND b.brewedAt > ? AND json_extract(f.value, '$.id') = ?").get(since, id) as { n: number }).n;
/** `left` is worked out from the brews, never counted down, so editing or deleting a brew keeps it right; null = not counted. */
export const filterRow = (db: DB, r: any) => ({ ...r, fits: fitsOf(r.fits), packs: packsOf(r.packs), left: r.stockCount == null || !r.stockFrom || !countable(r) ? null : r.stockCount - usedSince(db, r.id, r.stockFrom) });
/** Before a person's brews go with them: what those used stays used. */
export function keepFilterUse(db: DB, uid: number) {
  for (const f of db.prepare("SELECT id, stockFrom FROM coffee_filters WHERE stockCount IS NOT NULL AND stockFrom IS NOT NULL").all() as { id: number; stockFrom: string }[])
    db.prepare(`UPDATE coffee_filters SET stockCount=stockCount-(SELECT COALESCE(SUM(json_extract(f.value, '$.n')), 0) FROM brews b, json_each(b.filters) f
      WHERE b.userId=? AND b.filters IS NOT NULL AND b.brewedAt > ? AND json_extract(f.value, '$.id') = ?) WHERE id=?`).run(uid, f.stockFrom, f.id, f.id);
}

/** A recipe's or brew's filters as saved (`kept`: what it already has, whose links stay even when the filter isn't shared with this person any more): linked ones by their name now, the rest by the name they came with; a place only where the method asks, under the coffee when it doesn't say. */
export function filterValues(db: DB, uid: number, raw: { id?: number | null; name?: string | null; n?: number; place?: FilterPlace | null }[] | null | undefined, method: string | null, kept: FiltersUsed = null): string | null {
  if (raw == null) return null;
  const vocab = loadBrewVocab().vocab;
  return JSON.stringify(tidyFilters(raw.map((f) => {
    const own = f.id != null ? visibleRow(db, uid, "filters", f.id) as { id: number; name: string } | undefined : undefined;
    const was = !own && f.id != null ? kept?.find((k) => k.id === f.id) : undefined;
    return { id: own?.id ?? was?.id ?? null, name: own?.name ?? was?.name ?? f.name ?? "", n: f.n ?? 1, place: method == null ? f.place ?? null : placeFor(method, vocab, f.place) };
  })));
}
/** Saved before a filter's place always had a value (or in an older export): under the coffee, as they were shown. */
export function placeFilters(db: DB): number {
  const vocab = loadBrewVocab().vocab;
  let n = 0;
  for (const t of ["recipes", "brews"] as const)
    for (const r of db.prepare(`SELECT id, method, filters FROM ${t} WHERE json_valid(filters) AND EXISTS (SELECT 1 FROM json_each(${t}.filters) f WHERE json_extract(f.value, '$.place') IS NULL)`).all() as { id: number; method: string | null; filters: string }[]) {
      const l = readFilters(r.filters);
      if (!l?.length || !asksPlace(r.method, vocab)) continue;
      n += db.prepare(`UPDATE ${t} SET filters=? WHERE id=?`).run(JSON.stringify(tidyFilters(l.map((f) => ({ ...f, place: placeFor(r.method, vocab, f.place) })))), r.id).changes;
    }
  return n;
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
      name: d.name, brand: d.brand?.trim() || null, material: d.material, color: colorOf(d), size: d.size?.trim() || null, fits: JSON.stringify([...new Set(d.fits)]),
      packSize: d.packSize ?? null, notes: d.notes?.trim() || null, source: d.source?.trim() || null,
    }, kept: { ...(d.photo === undefined ? {} : { photo: d.photo }), ...(d.price === undefined ? {} : { price: d.price }), ...(d.acquiredDate === undefined ? {} : { acquiredDate: d.acquiredDate || null }), ...(d.packs === undefined ? {} : { packs: packsJson(d.packs) }) } as { photo?: string | null; price?: number | null; acquiredDate?: string | null; packs?: string }, stock: !countable(d) ? { stockCount: null, stockFrom: null } : d.count === undefined ? {} : { stockCount: d.count, stockFrom: d.count == null ? null : nowIso() } };
  };
  const insert = (row: Record<string, unknown>, uid: number) => {
    const all = { catalogId: null, catalogSize: null, catalogVersion: null, ...row, ownerId: uid, createdAt: nowIso(), updatedAt: nowIso() };
    const keys = Object.keys(all);
    return get(db.prepare(`INSERT INTO coffee_filters (${keys.join(", ")}) VALUES (${keys.map((k) => `@${k}`).join(", ")})`).run(all).lastInsertRowid);
  };

  r.post("/filters", (req, res) => {
    const v = values(req.body);
    if (!v.row) return bad(res, v.error);
    if (v.kept.photo && !mayUsePhoto(db, uidOf(req), v.kept.photo)) return bad(res, photoRefused, 403);
    res.json(insert({ ...v.row, ...v.stock, ...v.kept }, uidOf(req)));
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
    if (v.kept.photo && v.kept.photo !== was.photo && !mayUsePhoto(db, uidOf(req), v.kept.photo)) return bad(res, photoRefused, 403);
    const all = { ...v.row, ...v.stock, ...v.kept };
    db.transaction(() => {
    db.prepare(`UPDATE coffee_filters SET ${Object.keys(all).map((k) => `${k}=@${k}`).join(", ")}, updatedAt=@t WHERE id=@id`).run({ ...all, t: nowIso(), id: was.id });
    if (v.row.name !== was.name) relink(db, was.id, v.row.name);
    })();
    if (was.photo && v.kept.photo !== undefined && v.kept.photo !== was.photo) removeUpload(db, was.photo);
    res.json(get(was.id));
  });

  /** Another pack: what it cost is kept with its day (Insights' spending), and a counted filter gets that many more. `left` is what the person was shown: when it moved since (a second tap, someone else's pack) nothing is added. */
  r.put("/filters/:id/stock", (req, res) => {
    const was = mine(req);
    if (!was) return bad(res, "Filter not found", 404);
    const p = FilterPackSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    const now = filterRow(db, was).left as number | null, { add, price, opId } = p.data;
    // A retry of one already added (its reply was lost) answers with the filter as it is.
    const done = opId ? db.prepare("SELECT filterId FROM pack_ops WHERE opId=?").get(opId) as { filterId: number } | undefined : undefined;
    if (done) return done.filterId === was.id ? res.json(get(was.id)) : bad(res, "That operation id was already used for another filter.", 409);
    if (add != null && now == null) return bad(res, "This filter isn't being counted.", 409);
    if (add != null && now !== p.data.left) return bad(res, `The count has changed: it's ${now} now. Check it and try again.`, 409);
    const packs = price == null ? packsOf(was.packs) : [...packsOf(was.packs), { date: p.data.date || localDay(nowIso()), price }];
    db.transaction(() => {
      if (opId) {
        db.prepare("DELETE FROM pack_ops WHERE createdAt < ?").run(new Date(Date.now() - 86_400_000).toISOString());
        db.prepare("INSERT INTO pack_ops (opId, filterId, createdAt) VALUES (?,?,?)").run(opId, was.id, nowIso());
      }
      db.prepare("UPDATE coffee_filters SET stockCount=stockCount+?, packs=?, updatedAt=? WHERE id=?").run(add ?? 0, packsJson(packs), nowIso(), was.id);
    })();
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
    const vocab = loadBrewVocab().vocab, done: number[] = [];
    const value = (method: string | null) => JSON.stringify([{ id: was.id, name: was.name, n: 1, place: placeFor(method, vocab, null) }]);
    // As it was set: an edit of the brew since writes the same thing its own way.
    const asSet = (b: { filters: string | null; method: string | null }) => { const l = readFilters(b.filters); return l?.length === 1 && l[0].id === was.id && l[0].n === 1 && l[0].place !== "top"; };
    db.transaction(() => {
      let counted = 0;
      for (const id of new Set(p.data.ids)) {
        const b = db.prepare("SELECT filters, method, brewedAt FROM brews WHERE id=? AND userId=?").get(id, uid) as { filters: string | null; method: string | null; brewedAt: string } | undefined;
        if (!b || (p.data.undo ? !asSet(b) : b.filters != null || never.includes(b.method as never))) continue;
        db.prepare("UPDATE brews SET filters=? WHERE id=?").run(p.data.undo ? null : value(b.method), id);
        markEdited(db, id);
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
    if (was.photo) removeUpload(db, was.photo);
    res.json({ ok: true });
  });

  return r;
}
