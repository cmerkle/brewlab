// Coffee filters (Gear → Filters): your own, or copies from the library (catalog/filters/). They follow the
// household's gear sharing switch.
import express, { type Response } from "express";
import { uidOf } from "./auth.js";
import { visibleRow, visibleRows } from "./sharing.js";
import { type DB, nowIso } from "./db.js";
import { FilterSchema, firstError } from "./schemas.js";
import { loadFilterCatalog, filterFromCatalog } from "./catalog.js";

const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });
const fitsOf = (v: unknown): string[] => {
  try { const x = JSON.parse(String(v ?? "[]")); return Array.isArray(x) ? x : []; } catch { return []; }
};
export const filterRow = (r: any) => ({ ...r, fits: fitsOf(r.fits) });

export function filterRouter(db: DB) {
  const r = express.Router();
  const get = (id: number | bigint) => filterRow(db.prepare("SELECT * FROM coffee_filters WHERE id=?").get(id));
  const mine = (req: express.Request) => visibleRow(db, uidOf(req), "filters", Number(req.params.id));

  /** Shapes and library filters, each size with whether you already have it. */
  r.get("/filters/catalog", (req, res) => {
    const c = loadFilterCatalog();
    const owned = new Set(visibleRows(db, uidOf(req), "filters", { where: "catalogId IS NOT NULL", cols: "catalogId, catalogSize" }).map((x: any) => `${x.catalogId} ${x.catalogSize}`));
    res.json({ shapes: c.shapes, errors: c.errors, filters: c.filters.map((f) => ({ ...f, sizes: f.sizes.map((s) => ({ ...s, owned: owned.has(`${f.id} ${s.label}`) })) })) });
  });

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
    db.prepare(`UPDATE coffee_filters SET ${Object.keys(v.row).map((k) => `${k}=@${k}`).join(", ")}, updatedAt=@t WHERE id=@id`).run({ ...v.row, t: nowIso(), id: was.id });
    res.json(get(was.id));
  });

  r.delete("/filters/:id", (req, res) => {
    const was = mine(req);
    if (!was) return bad(res, "Filter not found", 404);
    db.prepare("DELETE FROM coffee_filters WHERE id=?").run(was.id);
    res.json({ ok: true });
  });

  return r;
}
