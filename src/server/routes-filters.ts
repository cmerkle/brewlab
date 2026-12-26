// Coffee filters (Gear → Filters): your own, or copies from the library (catalog/filters/). They follow the
// household's gear sharing switch.
import express, { type Response } from "express";
import { uidOf } from "./auth.js";
import { visibleRow, visibleRows } from "./sharing.js";
import { type DB, nowIso } from "./db.js";
import { FilterSchema, firstError } from "./schemas.js";
import { loadBrewVocab, loadFilterCatalog, filterFromCatalog } from "./catalog.js";
import { asksPlace, readFilters, tidyFilters, type FilterPlace } from "../shared/coffeefilter.js";

const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });
const fitsOf = (v: unknown): string[] => {
  try { const x = JSON.parse(String(v ?? "[]")); return Array.isArray(x) ? x : []; } catch { return []; }
};
export const filterRow = (r: any) => ({ ...r, fits: fitsOf(r.fits) });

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
  const get = (id: number | bigint) => filterRow(db.prepare("SELECT * FROM coffee_filters WHERE id=?").get(id));
  const mine = (req: express.Request) => visibleRow(db, uidOf(req), "filters", Number(req.params.id));

  /** Shapes and library filters. */
  r.get("/filters/catalog", (_req, res) => res.json(loadFilterCatalog()));

  r.get("/filters", (req, res) => {
    res.json(visibleRows(db, uidOf(req), "filters", { order: "name COLLATE NOCASE, id" }).map(filterRow));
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
    })();
    res.json(get(was.id));
  });

  r.delete("/filters/:id", (req, res) => {
    const was = mine(req);
    if (!was) return bad(res, "Filter not found", 404);
    db.transaction(() => { relink(db, was.id); db.prepare("DELETE FROM coffee_filters WHERE id=?").run(was.id); })();
    res.json({ ok: true });
  });

  return r;
}
