// Idempotent seed import: upsert by id. Safe to re-run.
import { AIDEN_PROFILES } from "../shared/aiden.js";
import { aidenBaskets, tidyBaskets } from "../shared/basket.js";
import { currencyCode, DEFAULT_CURRENCY } from "../shared/money.js";
import { isGrindSize } from "../shared/grindsize.js";
import { asksDrink, normalizeDrink, normalizeMilk } from "../shared/drinks.js";
import { loadBrewVocab } from "./catalog.js";
import { FilterSchema, firstError } from "./schemas.js";
import { readElevation, strictElevation, tidyElevation } from "../shared/elevation.js";
import { coffeeWithComponents, componentsProblem, tidyComponents } from "../shared/composition.js";
import { householdSettings } from "./settings.js";
import fs from "node:fs";
import path from "node:path";
import { type DB, nowIso, deriveStatus } from "./db.js";
import { AUTOMATIC_KINDS, fromThirds, toGrindNumber } from "../shared/grind.js";
import { splitTags } from "../shared/stash.js";
import { colorOf } from "../shared/coffeefilter.js";
import { CATALOG_DIR, loadCatalog, catalogGear, catalogRecipe, gearFromCatalog, renderTemplate, rangeInfoFromCatalog, catalogWater, waterFromTemplate, loadFilterCatalog, filterFromCatalog, filterShapes, type OwnedGear, type GearRangeInfo } from "./catalog.js";

/** A blade grinder's size and time on a seed recipe or brew (only when the file has them). */
function seedBlade(x: { grindSize?: unknown; grindTimeSec?: unknown }) {
  if (x.grindSize == null && x.grindTimeSec == null) return {};
  return { grindSize: isGrindSize(x.grindSize) ? x.grindSize : null, grindTimeSec: typeof x.grindTimeSec === "number" && x.grindTimeSec >= 1 && x.grindTimeSec <= 600 ? Math.round(x.grindTimeSec) : null };
}

/** A seed recipe's or brew's drink and milk (only when the file has them), like the API: the list's spelling, none for a method that isn't a drink method. */
function seedDrink(x: { drink?: unknown; milkG?: unknown; milkType?: unknown }, method: string | null) {
  if (x.drink == null && x.milkG == null && x.milkType == null) return {};
  const v = loadBrewVocab().vocab;
  if (method != null && !asksDrink(method, v)) return { drink: null, milkG: null, milkType: null };
  const milkG = typeof x.milkG === "number" && x.milkG >= 0 && x.milkG <= 2000 ? x.milkG : null;
  return { drink: normalizeDrink(typeof x.drink === "string" ? x.drink : null, v), milkG, milkType: normalizeMilk(typeof x.milkType === "string" ? x.milkType : null, v) };
}
import type { GrindRanges, Method } from "../shared/grind.js";

export const SEED_DIR = process.env.SEED_DIR || path.resolve("seed-data");

/** INSERT ... ON CONFLICT(id) DO UPDATE — never REPLACE (that would fire ON DELETE SET NULL on links). */
function upsert(db: DB, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  const sql =
    `INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map((c) => "@" + c).join(",")}) ` +
    `ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== "id").map((c) => `${c}=excluded.${c}`).join(",")}`;
  db.prepare(sql).run(row);
}

const j = (v: unknown) => (v == null ? null : JSON.stringify(v));
const b = (v: unknown) => (v == null ? null : v ? 1 : 0);

function readSeed<T>(file: string, dir = SEED_DIR): T | null {
  const p = path.join(dir, file);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as T;
}

export interface SeedReport {
  water: number;
  filters: number;
  gear: number;
  starterRecipes: number;
  recipes: number;
  brews: number;
  inventory: number;
  editions: number;
  picks: number;
  tastings: number;
  avoids: number;
}

/** Import a seed directory (default seed-data/; the demo uses demo/). Idempotent: upsert by id. */
/** A seed bag's elevation as metres: its numbers, else old text read; `note` = text to keep (unreadable, or a hedge). */
function seedElevation(i: any) {
  const e = tidyElevation(i.elevationLow, i.elevationHigh);
  if (e.elevationLow != null || !i.elevation) return { ...e, note: null };
  const r = readElevation(String(i.elevation));
  return { elevationLow: r.elevationLow, elevationHigh: r.elevationHigh, note: r.note };
}

function seedComponents(input: unknown, unread: string[] = []) {
  if (!Array.isArray(input)) return [];
  return tidyComponents(input.flatMap((part) => {
    if (!part || typeof part !== "object" || Array.isArray(part)) return [];
    const elev = strictElevation(part.elevationLow, part.elevationHigh);
    if (!elev) unread.push(`Component elevation (${part.origin || part.name || "unnamed"}): ${part.elevationLow ?? "no bottom"} to ${part.elevationHigh ?? "no top"} m.`);
    return [{ ...part, ...(elev ?? { elevationLow: null, elevationHigh: null }) }];
  }), unread);
}

export function runSeed(db: DB, dir = SEED_DIR): SeedReport {
  const t = nowIso();
  const report: SeedReport = { water: 0, filters: 0, gear: 0, starterRecipes: 0, recipes: 0, brews: 0, inventory: 0, editions: 0, picks: 0, tastings: 0, avoids: 0 };
  // This instance's starting setup (seed-data/setup.json): library gear + recipe templates.
  // This install's own values for some gear, used instead of the library's (e.g. what a spec
  // requires): grindRanges apply only when the gear is first installed (later edits are kept);
  // units always win, so a re-run of the seed never relabels the install's settings.
  const setup = readSeed<{ gear?: string[]; recipes?: string[]; grindRanges?: Record<string, unknown>; units?: Record<string, string> }>("setup.json", dir) ?? {};
  const cat = loadCatalog();
  if (cat.errors.length) throw new Error(`Gear library has errors:\n${cat.errors.join("\n")}`);

  db.transaction(() => {
    for (const id of setup.gear ?? []) {
      const c = catalogGear(id);
      if (!c) throw new Error(`setup.json lists gear "${id}", which isn't in the gear library`);
      const existing = db.prepare("SELECT createdAt, grindRanges, rangeInfo, filterFits, baskets FROM gear_items WHERE id=?").get(id) as { createdAt: string; grindRanges: string | null; rangeInfo: string | null; filterFits: string | null; baskets: string | null } | undefined;
      const row = gearFromCatalog(c);
      // Keep ranges the user has edited; otherwise take the library's. The install's own ranges
      // carry no library source.
      const own = setup.grindRanges?.[id];
      upsert(db, "gear_items", {
        ...row, units: setup.units?.[id] ?? row.units,
        grindRanges: existing?.grindRanges ?? (own ? JSON.stringify(own) : row.grindRanges),
        rangeInfo: existing ? existing.rangeInfo : own ? null : row.rangeInfo,
        filterFits: existing?.filterFits ?? row.filterFits, baskets: existing?.baskets ?? row.baskets, // [] = cleared by the person
        builtin: 0, createdAt: existing?.createdAt ?? t, updatedAt: t,
      });
      report.gear++;
    }

    const owned = ownedGear(db);
    for (const rid of setup.recipes ?? []) {
      const tpl = catalogRecipe(rid);
      if (!tpl) throw new Error(`setup.json lists recipe "${rid}", which isn't in the recipe library`);
      if (tpl.legacyId == null) continue; // seeded starters need a stable id for idempotent upserts
      const r = renderTemplate(tpl, owned);
      const existing = db.prepare("SELECT createdAt FROM recipes WHERE id=?").get(tpl.legacyId) as { createdAt: string } | undefined;
      upsert(db, "recipes", {
        id: tpl.legacyId, name: r.name, brewerId: r.brewerId, brewerName: r.brewerName, method: r.method,
        coffee: null, doseG: r.doseG, waterG: r.waterG, tempC: r.tempC, grinderId: r.grinderId,
        grinderName: r.grinderName, grindSetting: r.grindSetting, grindSize: r.grindSize, steps: JSON.stringify(r.steps),
        notes: r.notes, favorite: 0, starter: 1, inventoryId: null, targetSec: r.targetSec, createdAt: existing?.createdAt ?? t, updatedAt: t,
      });
      report.starterRecipes++;
    }
  })();

  const gearRows = db.prepare("SELECT id, name, defaultMethod FROM gear_items").all() as { id: string; name: string; defaultMethod: string | null }[];
  const gearName = new Map(gearRows.map((g) => [g.id, g.name]));
  const brewerMethod = new Map(gearRows.map((g) => [g.id, g.defaultMethod]));

  db.transaction(() => {
    // Water recipes (water.json): { water: [{ id, library: "<catalog/water id>" } | { id, name, baseId, volume, volumeUnit, additives, … }] }
    const wat = readSeed<{ water: any[] }>("water.json", dir);
    for (const w of wat?.water ?? []) {
      let v: any = w;
      if (w.library) {
        const tpl = catalogWater(w.library);
        if (!tpl) throw new Error(`water.json lists "${w.library}", which isn't in the water library`);
        v = { ...waterFromTemplate(tpl), ...(w.name ? { name: w.name } : {}) };
      }
      upsert(db, "water_recipes", {
        id: w.id, name: v.name, baseId: v.baseId ?? null, baseName: v.baseName ?? null, baseGh: v.baseGh ?? null, baseKh: v.baseKh ?? null,
        volume: v.volume, volumeUnit: v.volumeUnit, additives: JSON.stringify(v.additives ?? []), notes: v.notes ?? null, source: v.source ?? null,
        catalogId: v.catalogId ?? null, catalogVersion: v.catalogVersion ?? null, concentrate: v.concentrate ? 1 : 0,
        createdAt: w.createdAt ?? t, updatedAt: w.updatedAt ?? t,
      });
      report.water++;
    }
    // Coffee filters (filters.json): { filters: [{ id, library: "<catalog/filters id>", size } | { id, name, material, fits, … }] }
    for (const x of readSeed<{ filters: any[] }>("filters.json", dir)?.filters ?? []) {
      const line = x.library ? loadFilterCatalog().filters.find((f) => f.id === x.library) : null, size = line?.sizes.find((s) => s.label === x.size);
      if (x.library && !size) throw new Error(`filters.json lists "${x.library}" in size "${x.size ?? ""}", which isn't in the filter library`);
      const p = line ? null : FilterSchema.safeParse(x);
      if (p && !p.success) throw new Error(`filters.json: ${firstError(p.error)}`);
      const odd = p?.data?.fits.find((f) => !filterShapes().some((s) => s.id === f));
      if (odd) throw new Error(`filters.json: unknown filter shape "${odd}"`);
      const v = line && size ? { ...filterFromCatalog(line, size), ...(x.name ? { name: x.name } : {}) } : { ...p!.data!, fits: JSON.stringify(p!.data!.fits) };
      upsert(db, "coffee_filters", {
        id: x.id, name: v.name, brand: v.brand ?? null, material: v.material, color: colorOf(v), size: v.size ?? null, fits: v.fits, packSize: v.packSize ?? null,
        notes: v.notes ?? null, source: v.source ?? null, price: x.price ?? null, acquiredDate: x.acquiredDate ?? null, catalogId: line?.id ?? null, catalogSize: size?.label ?? null, catalogVersion: line?.version ?? null,
        createdAt: x.createdAt ?? t, updatedAt: x.updatedAt ?? t,
      });
      report.filters++;
    }
    const waterName = (id: unknown) => (id == null ? null : ((db.prepare("SELECT name FROM water_recipes WHERE id=?").get(id) as { name: string } | undefined)?.name ?? null));

    // Inventory first so recipe/brew links resolve.
    const inv = readSeed<{ items: any[] }>("assistant-inventory.json", dir);
    for (const i0 of inv?.items ?? []) {
      // A blend's own fields are its components' summary (src/shared/composition.ts).
      const unread: string[] = []; // elevation text that couldn't be read (or hedged): kept in the bag's notes
      const parts = seedComponents(i0.components, unread);
      const { note: elevNote, ...baseElevation } = seedElevation(i0);
      if (elevNote) unread.push(elevNote);
      const i = coffeeWithComponents({ ...i0, ...baseElevation, components: parts.length > 1 && componentsProblem(parts) ? null : parts });
      const elev = tidyElevation(i.elevationLow, i.elevationHigh);
      upsert(db, "inventory_items", {
        id: i.id, name: i.name, roaster: i.roaster ?? null, origin: i.origin ?? null, processMethod: i.processMethod ?? null, decaffeination: i.decaffeination ?? null,
        variety: i.variety ?? null, producer: i.producer ?? null, ...elev, elevation: null, species: i.species ?? null, components: j(i.components),
        roastLevel: i.roastLevel ?? null, roastDate: i.roastDate ?? null, purchaseDate: i.purchaseDate ?? null,
        openedDate: i.openedDate ?? null, finishedDate: i.finishedDate ?? null, amountG: i.amountG ?? null,
        tastingNotes: JSON.stringify(Array.isArray(i.tastingNotes) ? i.tastingNotes : splitTags(i.tastingNotes)),
        preGround: i.preGround ? 1 : 0, grindSize: i.preGround && isGrindSize(i.grindSize) ? i.grindSize : null,
        price: i.price ?? null, url: i.url ?? null, rating: i.rating ?? null, notes: [i.notes, ...unread].filter(Boolean).join("\n") || null,
        source: i.source ?? "manual", status: deriveStatus(i), createdAt: i.createdAt ?? t, updatedAt: i.updatedAt ?? t,
      });
      report.inventory++;
    }

    const rec = readSeed<{ recipes: any[] }>("assistant-recipes.json", dir);
    for (const r of rec?.recipes ?? []) {
      upsert(db, "recipes", {
        id: r.id, name: r.name, brewerId: r.brewerId ?? null, brewerName: gearName.get(r.brewerId) ?? r.brewerName ?? null,
        method: r.method ?? brewerMethod.get(r.brewerId) ?? null,
        coffee: r.coffee ?? null, doseG: r.doseG, waterG: r.waterG, tempC: r.tempC ?? null, grinderId: r.grinderId ?? null,
        grinderName: gearName.get(r.grinderId) ?? r.grinderName ?? null, grindSetting: r.grindSetting ?? null, grindSecondary: r.grindSecondary ?? null, ...seedBlade(r),
        steps: JSON.stringify(r.steps ?? []), notes: r.notes ?? null, favorite: r.favorite ? 1 : 0, starter: 0,
        inventoryId: r.inventoryId ?? null, waterId: r.waterId ?? null, waterName: waterName(r.waterId) ?? r.waterName ?? null,
        createdAt: r.createdAt ?? t, updatedAt: r.updatedAt ?? t,
        ...seedDrink(r, r.method ?? brewerMethod.get(r.brewerId) ?? null),
      });
      report.recipes++;
    }

    const br = readSeed<{ brews: any[] }>("assistant-brews.json", dir);
    for (const x of br?.brews ?? []) {
      upsert(db, "brews", {
        id: x.id, recipeId: x.recipeId ?? null, recipeName: x.recipeName ?? null, brewerId: x.brewerId ?? null,
        brewerName: gearName.get(x.brewerId) ?? x.brewerName ?? null, method: x.method ?? brewerMethod.get(x.brewerId) ?? null,
        coffee: x.coffee ?? null, doseG: x.doseG ?? null, waterG: x.waterG ?? null, tempC: x.tempC ?? null,
        grinderId: x.grinderId ?? null, grinderName: gearName.get(x.grinderId) ?? x.grinderName ?? null,
        grindSetting: x.grindSetting ?? null, grindSecondary: x.grindSecondary ?? null, ...seedBlade(x), steps: x.steps ? JSON.stringify(x.steps) : null,
        inventoryId: x.inventoryId ?? null, rating: x.rating ?? null, notes: x.notes ?? null,
        totalTimeSec: x.totalTimeSec ?? null, brewedAt: x.brewedAt ?? t,
        waterId: x.waterId ?? null, waterName: waterName(x.waterId) ?? x.waterName ?? null,
        ...seedDrink(x, x.method ?? brewerMethod.get(x.brewerId) ?? null),
      });
      report.brews++;
    }

    const board = readSeed<any>("recommendations-board.json", dir);
    if (board) {
      const editions = [board.latestEdition, ...(board.pastEditions ?? [])].filter(Boolean);
      for (const e of editions) {
        upsert(db, "board_editions", { id: e.id, weekLabel: e.weekLabel, seasonNote: e.seasonNote ?? null, createdAt: e.createdAt ?? t });
        report.editions++;
        for (const p0 of e.picks ?? []) {
          const p = coffeeWithComponents({ ...p0, components: seedComponents(p0.components) }, true);
          upsert(db, "picks", {
            id: p.id, editionId: e.id, rank: p.rank ?? null, kind: p.kind ?? "pick", name: p.name, roaster: p.roaster ?? null,
            origin: p.origin ?? null, processMethod: p.processMethod ?? null, decaffeination: p.decaffeination ?? null, tastingNotes: p.tastingNotes ?? null,
            roastLevel: p.roastLevel ?? null, species: p.species ?? null, variety: p.variety ?? null, producer: p.producer ?? null,
            ...tidyElevation(p.elevationLow, p.elevationHigh), components: j(p.components), priceAmount: p.priceAmount ?? null,
            // Seed files from before prices had a currency were in USD.
            priceCurrency: p.priceAmount == null ? null : currencyCode(p.priceCurrency) ?? DEFAULT_CURRENCY, priceText: p.priceText ?? null,
            url: p.url ?? null, whyFit: p.whyFit ?? null, brewTip: p.brewTip ?? null, funkRisk: p.funkRisk ?? null,
            status: p.status ?? "new", inventoryState: p.inventoryState ?? "not_added",
          });
          report.picks++;
        }
      }
      for (const x of board.tastings ?? []) {
        upsert(db, "tastings", {
          id: x.id, name: x.name, roaster: x.roaster ?? null, origin: x.origin ?? null, processMethod: x.processMethod ?? null,
          verdict: x.verdict, notes: x.notes ?? null, createdAt: x.createdAt ?? t,
        });
        report.tastings++;
      }
      for (const a of board.avoids ?? []) {
        upsert(db, "avoids", { id: a.id, name: a.name, roaster: a.roaster ?? null, ...(a.origin !== undefined ? { origin: a.origin } : {}), ...(a.processMethod !== undefined ? { processMethod: a.processMethod } : {}), reason: a.reason ?? null, url: a.url ?? null });
        report.avoids++;
      }
      if (board.refresh) {
        // The seed is the admin's (user 1), like every personal row it writes.
        db.prepare(`INSERT INTO discover_state (userId, lastRunAt, lastStatus, lastNote) VALUES (1, ?, ?, ?)
          ON CONFLICT(userId) DO UPDATE SET lastRunAt=excluded.lastRunAt, lastStatus=excluded.lastStatus, lastNote=excluded.lastNote`)
          .run(board.refresh.lastRunAt ?? null, board.refresh.lastStatus ?? null, board.refresh.lastNote ?? null);
      }
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('seededAt', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(t);
  })();
  normalizeGrindSettings(db);
  dropThirdsNotation(db);
  fillGearAutomatic(db);
  return report;
}

/** Gear the instance owns, in the shape the recipe renderer needs. */
/** The gear one person can brew with (all of it while gear is shared). The seed's is the admin's. */
export function ownedGear(db: DB, uid = 1): OwnedGear[] {
  const own = householdSettings(db).sharing.gear ? "" : " AND ownerId=?";
  return (db.prepare(`SELECT id, catalogId, name, type, category, units, grindRanges, profiles FROM gear_items WHERE retiredDate IS NULL${own}`).all(...(own ? [uid] : [])) as any[]).map((g) => ({
    ...g,
    grindRanges: g.grindRanges ? JSON.parse(g.grindRanges) : null,
  }));
}

/**
 * One-time link for installs created before the gear library existed: gear that was built in
 * (builtin=1) is linked to its library entry, and grinders without saved ranges get the library's
 * ranges — the same values the old hardcoded chart supplied, so conversions don't change.
 */
export function linkGearToCatalog(db: DB, dir = SEED_DIR) {
  const rows = db.prepare("SELECT id, type, units, grindRanges, catalogId FROM gear_items WHERE builtin=1").all() as { id: string; type: string; units: string | null; grindRanges: string | null; catalogId: string | null }[];
  if (!rows.length) return 0;
  // Ranges these installs used came from code that no longer exists. If the install's seed
  // setup.json says which ranges/units it uses, those win over the library's (which may differ).
  const setup = readSeed<{ grindRanges?: Record<string, unknown>; units?: Record<string, string> }>("setup.json", dir) ?? {};
  let linked = 0;
  db.transaction(() => {
    for (const r of rows) {
      const c = catalogGear(r.id);
      if (!c) continue;
      const own = setup.grindRanges?.[r.id];
      const ranges = r.grindRanges ?? (own ? JSON.stringify(own) : c.grindRanges ? JSON.stringify(c.grindRanges) : null);
      const units = setup.units?.[r.id] ?? r.units;
      db.prepare("UPDATE gear_items SET catalogId=?, catalogVersion=?, category=?, grindRanges=?, units=?, builtin=0 WHERE id=?")
        .run(c.id, c.version, c.category, ranges, units, r.id);
      if (r.type === "grinder" && !ranges) console.warn(`[catalog] ${r.id}: no grind ranges (none saved, none in setup.json, none in the library) — conversions show "no conversion data yet"`);
      else if (r.type === "grinder" && !r.grindRanges) console.log(`[catalog] ${r.id}: ranges from ${own ? "this install's setup.json" : "the gear library"}`);
      linked++;
    }
  })();
  return linked;
}

export function seedIfNeeded(db: DB) {
  const done = db.prepare("SELECT value FROM meta WHERE key='seededAt'").get();
  if (done) return null;
  return runSeed(db);
}

export function counts(db: DB) {
  const c = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    userRecipes: c("SELECT COUNT(*) n FROM recipes WHERE starter=0"),
    starterRecipes: c("SELECT COUNT(*) n FROM recipes WHERE starter=1"),
    brews: c("SELECT COUNT(*) n FROM brews"),
    inventory: c("SELECT COUNT(*) n FROM inventory_items"),
    editions: c("SELECT COUNT(*) n FROM board_editions"),
    picks: c("SELECT COUNT(*) n FROM picks"),
    tastings: c("SELECT COUNT(*) n FROM tastings"),
    avoids: c("SELECT COUNT(*) n FROM avoids"),
    gear: c("SELECT COUNT(*) n FROM gear_items"),
    water: c("SELECT COUNT(*) n FROM water_recipes"),
    filters: c("SELECT COUNT(*) n FROM coffee_filters"),
  };
}

/**
 * Grind settings are numbers. Rows written by older versions hold text such as "72 clicks
 * (dial 7.2)", "ZP6: 4.5-5" or "setting 5.1": rewrite each as the plain dial number, read with
 * its grinder (name prefix, Ode thirds). Text with no number is cleared. Idempotent.
 */
export function normalizeGrindSettings(db: DB): number {
  const grinders = new Map(
    (db.prepare("SELECT id, name, units, grindRanges, catalogId FROM gear_items").all() as any[]).map((g) => [
      g.id, { id: g.id, name: g.name, units: g.units, catalogId: g.catalogId, grindRanges: g.grindRanges ? JSON.parse(g.grindRanges) : null },
    ]),
  );
  const migrationFile = path.join(CATALOG_DIR, "grind-unit-migrations.json");
  const legacyUnits = fs.existsSync(migrationFile) ? JSON.parse(fs.readFileSync(migrationFile, "utf8")) as Record<string, { from: string }> : {};
  let changed = 0;
  db.transaction(() => {
    for (const table of ["recipes", "brews"] as const) {
      const rows = db.prepare(`SELECT id, grinderId, grindSetting FROM ${table} WHERE grindSetting IS NOT NULL`).all() as any[];
      const upd = db.prepare(`UPDATE ${table} SET grindSetting=? WHERE id=?`);
      for (const r of rows) {
        const raw = String(r.grindSetting);
        if (/^-?\d+(\.\d+)?$/.test(raw.trim())) continue;
        const grinder = grinders.get(r.grinderId);
        const migration = grinder?.catalogId ? legacyUnits[grinder.catalogId] : null;
        // Free-form text may already describe clicks or a dial value. Don't guess which.
        if (migration && (grinder?.units ?? "") === migration.from) continue;
        const n = toGrindNumber(raw, grinder ?? null);
        upd.run(n == null ? null : n, r.id);
        changed++;
      }
    }
  })();
  return changed;
}

/**
 * Until 0.26 a dial in thirds was saved "5.1" for 5⅓ and "5.2" for 5⅔ (`grindRanges.notation: "thirds"`). The notation is gone: its recipes,
 * brews, suggestions and burr contact become the numbers they meant, once, as the grinder loses the mark. Any other number stays as it is.
 * Before `syncGearWithLibrary`, which would replace the mark with the library's ranges.
 */
export function dropThirdsNotation(db: DB): string[] {
  const out: string[] = [];
  db.transaction(() => {
    for (const g of db.prepare("SELECT id, grindRanges FROM gear_items WHERE grindRanges LIKE '%\"notation\"%'").all() as { id: string; grindRanges: string }[]) {
      const { notation, ...ranges } = JSON.parse(g.grindRanges);
      if (notation === "thirds") {
        ranges.step = 1 / 3;
        if (typeof ranges.contactDial === "number") ranges.contactDial = fromThirds(ranges.contactDial);
        if (typeof ranges.scale === "string") ranges.scale = ranges.scale.replace(" (5.1 = 5⅓, 5.2 = 5⅔)", "");
        for (const table of ["recipes", "brews"] as const) {
          const upd = db.prepare(`UPDATE ${table} SET grindSetting=? WHERE id=?`);
          for (const r of db.prepare(`SELECT id, grindSetting FROM ${table} WHERE grinderId=? AND grindSetting IS NOT NULL`).all(g.id) as { id: number; grindSetting: string }[]) {
            const n = Number(r.grindSetting);
            if (Number.isFinite(n) && fromThirds(n) !== n) upd.run(fromThirds(n), r.id);
          }
        }
        // What a CoffeeJSON recipe was opened with, or its grind would look changed since.
        for (const r of db.prepare("SELECT id, coffeejson FROM recipes WHERE coffeejson IS NOT NULL AND json_valid(coffeejson)").all() as { id: number; coffeejson: string }[]) {
          const cj = JSON.parse(r.coffeejson);
          if (cj?.base?.grinder !== g.id || typeof cj.base.grindSetting !== "number") continue;
          cj.base.grindSetting = fromThirds(cj.base.grindSetting);
          db.prepare("UPDATE recipes SET coffeejson=? WHERE id=?").run(JSON.stringify(cj), r.id);
        }
        for (const r of db.prepare("SELECT brewId, userId, advice FROM brew_suggestions WHERE json_valid(advice)").all() as { brewId: number; userId: number; advice: string }[]) {
          const advice = JSON.parse(r.advice);
          let edited = false;
          for (const c of advice?.changes ?? []) if (c?.kind === "grind" && c.grinderId === g.id) for (const k of ["from", "to"]) if (typeof c[k] === "number") { c[k] = fromThirds(c[k]); edited = true; }
          if (edited) db.prepare("UPDATE brew_suggestions SET advice=? WHERE brewId=? AND userId=?").run(JSON.stringify(advice), r.brewId, r.userId);
        }
        out.push(g.id);
      }
      db.prepare("UPDATE gear_items SET grindRanges=? WHERE id=?").run(JSON.stringify(ranges), g.id);
    }
  })();
  return out;
}

/** Convert known legacy catalog units and every linked numeric setting in one transaction. */
export function migrateGrindUnits(db: DB, manual?: { id: string; from: string; factor: number }): string[] {
  const file = path.join(CATALOG_DIR, "grind-unit-migrations.json");
  if (!fs.existsSync(file)) return [];
  const migrations = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, { from: string; factor: number; defaultStepFrom?: number; defaultStepTo?: number; snapshotVersion?: number }>;
  const rows = db.prepare("SELECT id, units, grindRanges, catalogId, catalogVersion FROM gear_items WHERE type='grinder' AND catalogId IS NOT NULL").all() as any[];
  const changed: string[] = [];
  const times = nowIso();
  const scale = (n: number, f: number) => Number((n * f).toPrecision(15));
  for (const row of rows) {
    if (manual && row.id !== manual.id) continue;
    const m = manual ?? migrations[row.catalogId];
    const lib = catalogGear(row.catalogId);
    if (!m || !lib || lib.units !== "clicks" || (row.units ?? "") !== m.from || (!manual && (row.catalogVersion ?? 0) >= lib.version) || !row.grindRanges) continue;
    try { const migrated = db.transaction(() => {
      const ranges = JSON.parse(row.grindRanges) as GrindRanges;
      const defaultStep = !manual && "defaultStepFrom" in m && ranges.step === m.defaultStepFrom;
      for (const key of ["min", "max", "safeMin", "safeMax", "step", "contactDial"] as const) if (typeof ranges[key] === "number") ranges[key] = scale(ranges[key]!, m.factor);
      if (defaultStep && "defaultStepTo" in m && typeof m.defaultStepTo === "number") ranges.step = m.defaultStepTo;
      if (ranges.safeMin == null && lib.grindRanges?.safeMin != null) ranges.safeMin = lib.grindRanges.safeMin;
      if (ranges.safeMax == null && lib.grindRanges?.safeMax != null) ranges.safeMax = lib.grindRanges.safeMax;
      for (const v of Object.values(ranges.methods ?? {})) if (v) { v.low = scale(v.low, m.factor); v.high = scale(v.high, m.factor); }
      for (const k of Object.keys(ranges.adjustmentSpans ?? {}) as Method[]) {
        const n = ranges.adjustmentSpans?.[k];
        if (n != null) ranges.adjustmentSpans![k] = scale(n, m.factor);
      }
      const previousScale = ranges.scale;
      ranges.scale = [lib.grindRanges?.scale, previousScale ? `Previous scale: ${previousScale}` : null].filter(Boolean).join(". ");
      if (ranges.dialDivisor != null) ranges.dialDivisor = scale(ranges.dialDivisor, m.factor);
      else if (lib.grindRanges?.dialDivisor) ranges.dialDivisor = lib.grindRanges.dialDivisor;
      for (const table of ["recipes", "brews"] as const) {
        const settings = db.prepare(`SELECT id, grindSetting FROM ${table} WHERE grinderId=? AND grindSetting IS NOT NULL`).all(row.id) as any[];
        const update = db.prepare(`UPDATE ${table} SET grindSetting=? WHERE id=?`);
        for (const entry of settings) {
          const v = Number(entry.grindSetting);
          if (!Number.isFinite(v)) throw new Error(`Cannot safely migrate ${table} grind setting ${entry.id}`);
          update.run(scale(v, m.factor), entry.id);
        }
      }
      const suggestions = db.prepare("SELECT brewId, userId, advice FROM brew_suggestions").all() as any[];
      for (const suggestion of suggestions) {
        const advice = JSON.parse(suggestion.advice);
        let edited = false;
        for (const change of advice.changes ?? []) {
          if (change.kind !== "grind" || change.grinderId !== row.id) continue;
          for (const k of ["from", "to"]) if (typeof change[k] === "number") change[k] = scale(change[k], m.factor);
          edited = true;
        }
        if (edited) {
          advice.note = [advice.note, "Grind settings were converted to clicks. Numbers in the original written advice may use the old units."].filter(Boolean).join(" ");
          db.prepare("UPDATE brew_suggestions SET advice=? WHERE brewId=? AND userId=?").run(JSON.stringify(advice), suggestion.brewId, suggestion.userId);
        }
      }
      const snapshotVersion = manual ? 2 : ("snapshotVersion" in m ? m.snapshotVersion ?? 1 : 1);
      db.prepare("UPDATE gear_items SET units='clicks', grindRanges=?, catalogVersion=?, grindUnitMigrationFactor=?, grindUnitMigratedAt=?, grindUnitMigrationVersion=? WHERE id=?")
        .run(JSON.stringify(ranges), lib.version, m.factor, times, snapshotVersion, row.id);
      return true;
    })(); if (migrated) changed.push(row.id); } catch (error) {
      console.warn(`[grind] ${row.id}: existing settings were kept because their unit migration could not be completed safely:`, error);
    }
  }
  return changed;
}

/**
 * Keep installed library grinders up to date with the library, never overwriting the user's own
 * ranges. Runs at startup.
 *  - Library version newer than the installed copy:
 *      · every saved range still equals the library's → take the library's ranges and source
 *        (adds the methods the library gained);
 *      · the user changed something → add only the methods the grinder has neither a range nor a
 *        note for (a note means "not for this method"), keep everything else.
 *  - Same version, no source recorded yet (installs from before sources were stored) and the
 *    ranges equal the library's → record the library's source.
 */
/**
 * Library gear gets the library's CoffeeJSON id (catalog `coffeejsonId`) while it has none (NULL), so ids added to
 * the library later reach installed gear too. Clearing the field in the gear editor saves "" (none), which stays.
 * A library grinder's variants ("Gen 1") are filled the same way; cleared ones are saved as [], which stays.
 */
export function fillGearCoffeeJson(db: DB): string[] {
  const out: string[] = [];
  db.transaction(() => {
    for (const g of db.prepare("SELECT id, catalogId FROM gear_items WHERE catalogId IS NOT NULL AND coffeejsonId IS NULL").all() as { id: string; catalogId: string }[]) {
      const cj = catalogGear(g.catalogId)?.coffeejsonId;
      if (!cj) continue;
      db.prepare("UPDATE gear_items SET coffeejsonId=? WHERE id=?").run(cj, g.id);
      out.push(g.id);
    }
    for (const g of db.prepare("SELECT id, catalogId FROM gear_items WHERE type='grinder' AND catalogId IS NOT NULL AND variants IS NULL").all() as { id: string; catalogId: string }[]) {
      const v = catalogGear(g.catalogId)?.variants;
      if (!v?.length) continue;
      db.prepare("UPDATE gear_items SET variants=? WHERE id=?").run(JSON.stringify(v), g.id);
      if (!out.includes(g.id)) out.push(g.id);
    }
  })();
  return out;
}

export function syncGearWithLibrary(db: DB): { updated: string[]; merged: string[]; contact: string[] } {
  const rows = db.prepare("SELECT id, units, grindRanges, rangeInfo, catalogId, catalogVersion FROM gear_items WHERE type='grinder' AND catalogId IS NOT NULL").all() as any[];
  const out = { updated: [] as string[], merged: [] as string[], contact: [] as string[] };
  const upd = db.prepare("UPDATE gear_items SET grindRanges=?, rangeInfo=?, catalogVersion=?, updatedAt=? WHERE id=?");
  const t = nowIso();
  db.transaction(() => {
    for (const r of rows) {
      const c = catalogGear(r.catalogId);
      if (!c?.grindRanges) continue;
      // Ranges in different units cannot be merged safely. A separate unit migration must
      // convert the installed grinder and its linked records together before syncing them.
      if ((r.units ?? "") !== (c.units ?? "")) continue;
      const lib = c.grindRanges as GrindRanges;
      const mine: GrindRanges | null = r.grindRanges ? JSON.parse(r.grindRanges) : null;
      const info: GearRangeInfo | null = r.rangeInfo ? JSON.parse(r.rangeInfo) : null;
      const same = (m: string) => {
        const a = mine?.methods?.[m as Method], b = lib.methods?.[m as Method];
        return a && b && a.low === b.low && a.high === b.high;
      };
      const mineMethods = Object.keys(mine?.methods ?? {});
      const untouched = !mine || mineMethods.every(same);
      const newer = (r.catalogVersion ?? 0) < c.version;
      if (newer && untouched) {
        // Personal adjustment calibration is independent of the library's brewing ranges.
        const calibrated = { ...lib, ...(mine?.adjustmentSpans ? { adjustmentSpans: mine.adjustmentSpans } : {}), ...(mine?.direction ? { direction: mine.direction } : {}), ...(mine?.safeMin != null ? { safeMin: mine.safeMin } : {}), ...(mine?.safeMax != null ? { safeMax: mine.safeMax } : {}), ...(mine?.secondaryLabel !== undefined ? { secondaryLabel: mine.secondaryLabel } : {}), ...(mine?.contactDial !== undefined ? { contactDial: mine.contactDial } : {}), ...(mine?.stepless !== undefined ? { stepless: mine.stepless } : {}) };
        upd.run(JSON.stringify(calibrated), JSON.stringify(rangeInfoFromCatalog(c)), c.version, t, r.id);
        out.updated.push(r.id);
      } else if (newer) {
        const add = (Object.keys(lib.methods) as Method[]).filter((m) => !mine!.methods?.[m] && !mine!.notes?.[m]);
        const methods = { ...mine!.methods };
        for (const m of add) methods[m] = lib.methods[m];
        // What the library says the grinder can't do, unless you've given it a range.
        const unsupported = [...new Set([...(mine!.unsupported ?? []), ...(lib.unsupported ?? []).filter((m) => !methods[m])])];
        const libEst = c.rangeInfo?.estimated ?? [];
        const next: GearRangeInfo = { ...(info ?? {}), estimated: [...new Set([...(info?.estimated ?? []), ...add.filter((m) => libEst.includes(m))])] };
        if (add.length) next.note = [info?.note, `Added from the gear library (v${c.version}): ${add.join(", ")}.`].filter(Boolean).join(" ");
        upd.run(JSON.stringify({ ...mine, safeMin: mine!.safeMin ?? lib.safeMin, safeMax: mine!.safeMax ?? lib.safeMax, secondaryLabel: mine!.secondaryLabel ?? lib.secondaryLabel, ...(mine!.contactDial === undefined && lib.contactDial != null ? { contactDial: lib.contactDial } : {}), ...(mine!.stepless === undefined && lib.stepless ? { stepless: true } : {}), methods, ...(unsupported.length ? { unsupported } : {}) }), JSON.stringify(next), c.version, t, r.id);
        if (add.length) out.merged.push(`${r.id} (+${add.join(", ")})`);
      } else if (mine && mine.contactDial === undefined && lib.contactDial != null) {
        // The burr contact point arrived in the library after this grinder was installed. It's filled in on edited copies too:
        // it changes no range. A contact point you've cleared (null) or set yourself is never replaced.
        upd.run(JSON.stringify({ ...mine, contactDial: lib.contactDial }), r.rangeInfo, r.catalogVersion, t, r.id);
        out.contact.push(r.id);
      } else if (!info && untouched && mine) {
        const li = rangeInfoFromCatalog(c);
        if (li) li.estimated = (li.estimated ?? []).filter((m) => mine.methods?.[m]);
        upd.run(r.grindRanges, li ? JSON.stringify(li) : null, r.catalogVersion, t, r.id);
      }
    }
  })();
  return out;
}

/**
 * The retired "espresso-capable" flag becomes the per-method "can do" list: a grinder marked not
 * espresso-capable (and with no espresso range) gets espresso in grindRanges.unsupported. Runs at
 * startup after syncGearWithLibrary; clears the old column so it runs once per row.
 */
/**
 * Brewers from before gear said which brew by themselves (`automatic` NULL: an older install, export or seed): the library's value,
 * else by kind (a drip coffee maker does). Only fills NULLs, so a choice made in the gear editor stays.
 */
export function fillGearAutomatic(db: DB): string[] {
  const out: string[] = [];
  for (const g of db.prepare("SELECT id, catalogId, category FROM gear_items WHERE type='brewer' AND automatic IS NULL").all() as { id: string; catalogId: string | null; category: string | null }[]) {
    const lib = g.catalogId ? catalogGear(g.catalogId) : null;
    const on = lib ? lib.automatic === true : AUTOMATIC_KINDS.includes(g.category ?? "");
    db.prepare("UPDATE gear_items SET automatic=? WHERE id=?").run(on ? 1 : 0, g.id);
    if (on) out.push(g.id);
  }
  return out;
}

/**
 * Brewers installed from the library before it said which take brew profiles (gear.profiles) get the library's
 * value — once (meta.gearProfilesFilled), so choosing "none" in the gear editor afterwards sticks. A restore
 * (`restored`) fills only `only`: the brewers whose exported row had no `profiles` at all (an export from before
 * it); a row that says `profiles: null` is someone's "none" and stays none.
 */
export function fillGearProfiles(db: DB, restored = false, only?: Set<string>): string[] {
  if (!restored && db.prepare("SELECT 1 FROM meta WHERE key='gearProfilesFilled'").get()) return [];
  if (restored && only && !only.size) return [];
  const out: string[] = [];
  db.transaction(() => {
    for (const g of db.prepare("SELECT id, catalogId FROM gear_items WHERE type='brewer' AND catalogId IS NOT NULL AND profiles IS NULL").all() as { id: string; catalogId: string }[]) {
      if (only && !only.has(g.id)) continue;
      const p = catalogGear(g.catalogId)?.profiles;
      if (!p) continue;
      db.prepare("UPDATE gear_items SET profiles=? WHERE id=?").run(p, g.id);
      out.push(g.id);
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('gearProfilesFilled', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(nowIso());
  })();
  return out;
}

/**
 * Library brewers get the filter shapes and baskets the library says they have while they have none (NULL), so ones added to the
 * library later reach installed brewers too. Clearing them in the gear editor saves [], which stays.
 */
export function fillGearFilterFits(db: DB): string[] {
  const out: string[] = [];
  db.transaction(() => {
    for (const g of db.prepare("SELECT id, catalogId FROM gear_items WHERE type='brewer' AND catalogId IS NOT NULL AND filterFits IS NULL").all() as { id: string; catalogId: string }[]) {
      const v = catalogGear(g.catalogId)?.filterFits;
      if (!v?.length) continue;
      db.prepare("UPDATE gear_items SET filterFits=? WHERE id=?").run(JSON.stringify(v), g.id);
      out.push(g.id);
    }
    // Baskets (and caps) that were words in its sizes ("Flow control cap") become ones you can pick; sizes of your own stay. An Aiden always has two.
    for (const g of db.prepare("SELECT id, catalogId, profiles, variants, filterFits FROM gear_items WHERE type='brewer' AND baskets IS NULL AND (catalogId IS NOT NULL OR profiles=?)").all(AIDEN_PROFILES) as { id: string; catalogId: string | null; profiles: string | null; variants: string | null; filterFits: string | null }[]) {
      const v = g.profiles === AIDEN_PROFILES ? aidenBaskets(JSON.parse(g.filterFits || "[]")) : tidyBaskets((g.catalogId && catalogGear(g.catalogId)?.baskets) || []).map(({ mode: _m, ...b }) => b);
      if (!v.length) continue;
      const names = new Set(v.map((b) => b.name.toLowerCase())), sizes = (JSON.parse(g.variants || "null") as string[] | null)?.filter((x) => !(/ (basket|cap)$/i.test(x.trim()) && names.has(x.trim().toLowerCase().replace(/ (basket|cap)$/, ""))));
      db.prepare("UPDATE gear_items SET baskets=?, variants=? WHERE id=?").run(JSON.stringify(v), sizes ? JSON.stringify(sizes) : null, g.id);
    }
  })();
  return out;
}

export function migrateEspressoCapable(db: DB): string[] {
  const rows = db.prepare("SELECT id, espressoCapable, grindRanges FROM gear_items WHERE espressoCapable IS NOT NULL").all() as { id: string; espressoCapable: number; grindRanges: string | null }[];
  const changed: string[] = [];
  const upd = db.prepare("UPDATE gear_items SET grindRanges=?, espressoCapable=NULL WHERE id=?");
  db.transaction(() => {
    for (const r of rows) {
      let gr: GrindRanges | null = r.grindRanges ? JSON.parse(r.grindRanges) : null;
      if (r.espressoCapable === 0 && !gr?.methods?.espresso && !gr?.unsupported?.includes("espresso")) {
        gr = { ...(gr ?? { methods: {} }), unsupported: [...(gr?.unsupported ?? []), "espresso"] };
        changed.push(r.id);
      }
      upd.run(gr ? JSON.stringify(gr) : null, r.id);
    }
  })();
  return changed;
}
