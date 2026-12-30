import { MAX_PREP } from "../shared/puckprep.js";
import { MAX_BASKETS, tidyBaskets, type Basket } from "../shared/basket.js";
import { isBlade } from "../shared/blade.js";
// The gear & recipe library ("catalog") — data files under catalog/, not code.
//   catalog/gear/<id>.json      one entry per model (grinder / brewer / other)
//   catalog/recipes/<id>.json   recipe templates; grind is a POSITION inside the method's range,
//                               so a template renders onto any grinder that has ranges.
import { CARE_LIMITS, OWN_TASK, type CareTask } from "../shared/care.js";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { METHODS, safeRecommendedDial, rangeFor, type GrindRanges, type Method } from "../shared/grind.js";
import { evalExpr, type EstimateRules } from "../shared/estimate.js";
import { PREF_SECTIONS, PREF_LISTS, emptyPrefs, slug, type PrefSection, type Prefs } from "../shared/prefs.js";
import { AMOUNT_UNITS, VOLUME_UNITS, convertAmount, type WaterAdditive, type WaterBase, type WaterLine } from "../shared/water.js";
import { LEANS, type BrewVocab } from "../shared/suggest.js";
import { GRIND_SIZES } from "../shared/grindsize.js";
import { PROFILE_FORMATS } from "../shared/aiden.js";
import { FILTER_COLORS, FILTER_MATERIALS, MAX_FITS, type FilterFit, type FilterShape } from "../shared/coffeefilter.js";
import { COFFEEJSON_ID, CJ_ROAST_LEVELS, CJ_PROCESSES } from "../shared/coffeejson.js";

export const CATALOG_DIR = process.env.CATALOG_DIR || path.resolve("catalog");

const Range = z.object({ low: z.number(), high: z.number() }).refine((r) => r.low <= r.high, "low must be ≤ high");
const GrindRangesSchema = z.object({
  scale: z.string().optional(),
  min: z.number().nullable().optional(),
  max: z.number().nullable().optional(),
  contactDial: z.number().nullable().optional(),
  safeMin: z.number().nullable().optional(),
  safeMax: z.number().nullable().optional(),
  step: z.number().positive().nullable().optional(),
  stepless: z.boolean().optional(),
  dialDivisor: z.number().positive().nullable().optional(),
  secondaryLabel: z.string().max(100).optional(),
  adjustmentSpans: z.partialRecord(z.enum(METHODS), z.number().positive()).optional(),
  direction: z.enum(["coarser-up", "finer-up"]).optional(),
  methods: z.partialRecord(z.enum(METHODS), Range),
  notes: z.partialRecord(z.enum(METHODS), z.string()).optional(),
  /** Brew methods this grinder can't do. */
  unsupported: z.array(z.enum(METHODS)).optional(),
});

export const CATEGORIES = [
  "hand-grinder", "electric-grinder", "blade-grinder",
  "cone-dripper", "flat-bottom-dripper", "hybrid-dripper", "immersion-dripper", "aeropress", "rapid-brewer",
  "french-press", "moka-pot", "espresso-machine", "batch-brewer", "cezve", "cold-brew-maker", "siphon", "other",
] as const;

const FilterFitSchema = z.object({ fit: z.string().min(1), methods: z.array(z.enum(METHODS)).min(1).optional() });

export const CatalogGear = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  version: z.number().int().positive(),
  name: z.string().min(1),
  brand: z.string().nullable(),
  type: z.enum(["grinder", "brewer"], { message: "type must be grinder or brewer — the library has no other gear" }),
  category: z.enum(CATEGORIES),
  details: z.string().nullable().optional(),
  units: z.string().nullable().optional(),
  burrs: z.string().nullable().optional(),
  variants: z.array(z.string()).nullable().optional(),
  defaultMethod: z.enum(METHODS).nullable().optional(),
  /** A brewer that brews by itself once started (a drip machine): no pour timer. */
  automatic: z.boolean().optional(),
  /** Brewers that take brew profiles in a known format (e.g. "aiden"): the app offers to make them from recipes. */
  profiles: z.string().optional(),
  /** The coffee filter shapes a brewer takes (ids in catalog/filter-fits.json); `methods` when only for some grind categories. */
  filterFits: z.array(FilterFitSchema).max(MAX_FITS).optional(),
  /** The baskets it comes with and, as published (`basketsSource`, not installed), how much coffee each is made for. `fits`: the shapes it takes, when not all the brewer's. `mode`: how an Aiden runs it. */
  baskets: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]+$/), name: z.string().min(1).max(100), grams: z.number().positive().max(200).optional(), fits: z.array(z.string()).max(MAX_FITS).optional(), mode: z.enum(["ss", "batch"]).optional() })).min(1).max(MAX_BASKETS).optional(),
  /** What this brewer calls them, when it isn't the usual word for its method (basketNames in brew-vocab.json). */
  basketName: z.string().min(1).max(20).optional(),
  basketsSource: z.string().regex(/^https:\/\//, "basketsSource must be an https link").optional(),
  /** The same model's id in CoffeeJSON's gear registry (coffeejson.org), for opening and sharing CoffeeJSON recipes. A grinder
      only when it's the same grinder with the same dial; a brewer may be its family (the size is CoffeeJSON's variant). */
  coffeejsonId: z.string().regex(COFFEEJSON_ID, "coffeejsonId must be a lowercase registry id like hario-v60").optional(),
  grindRanges: GrindRangesSchema.optional(),
  rangeInfo: z.object({
    // Checked below (not as an enum here) so every rule runs and reports at once.
    confidence: z.string() as z.ZodType<"manufacturer" | "community">,
    source: z.string().url().nullable(),
    note: z.string().optional(),
    /** Methods whose range is extrapolated from the cited ones, not taken from the source. */
    estimated: z.array(z.enum(METHODS)).optional(),
    /** How the estimated ranges were derived (required when there are any). */
    estimateNote: z.string().optional(),
  }).optional(),
}).superRefine((g, ctx) => {
  const issue = (message: string, path: (string | number)[] = []) => ctx.addIssue({ code: "custom", message, path });
  // The library's contribution rules (CONTRIBUTING.md) — the app, `npm test`, `npm run check:catalog`
  // and the in-app "Suggest to the library" all check exactly these.
  if (g.grindRanges && (Object.keys(g.grindRanges.methods).length || g.grindRanges.unsupported?.length) && !g.rangeInfo) issue("grind ranges need a rangeInfo saying where they come from (confidence + source)", ["rangeInfo"]);
  if (g.rangeInfo && !g.grindRanges) issue("rangeInfo without grindRanges — remove it, or add the ranges", ["rangeInfo"]);
  if (g.rangeInfo && !["manufacturer", "community"].includes(g.rangeInfo.confidence))
    issue(g.rangeInfo.confidence
      ? `must be "manufacturer" or "community", not "${g.rangeInfo.confidence}" — the library only takes ranges with a cited source`
      : 'choose where the ranges come from: "manufacturer" or "community"', ["rangeInfo", "confidence"]);
  if (g.rangeInfo && !g.rangeInfo.source) issue("cite a source URL for the ranges (the manufacturer's manual/chart, or a published community chart)", ["rangeInfo", "source"]);
  if (g.rangeInfo?.source && !/^https:\/\//.test(g.rangeInfo.source)) issue("the source must be an https:// link", ["rangeInfo", "source"]);
  const est = g.rangeInfo?.estimated ?? [];
  for (const m of est) if (!g.grindRanges?.methods?.[m]) issue(`"${m}" is listed as estimated but has no range`, ["rangeInfo", "estimated"]);
  if (est.length && !g.rangeInfo?.estimateNote?.trim()) issue("say how the estimated ranges were worked out (rangeInfo.estimateNote)", ["rangeInfo", "estimateNote"]);
  if (est.length && g.grindRanges && Object.keys(g.grindRanges.methods).every((m) => est.includes(m as Method)))
    issue("at least one range must come from the cited source — estimates extrapolate from it", ["rangeInfo", "estimated"]);
  const isGrinderCat = g.category.endsWith("-grinder");
  if (g.type === "grinder" && !isGrinderCat) issue(`a grinder needs a grinder category (hand-grinder, electric-grinder or blade-grinder), not "${g.category}"`, ["category"]);
  if (g.type !== "grinder" && isGrinderCat) issue(`category "${g.category}" is for grinders, but type is "${g.type}"`, ["category"]);
  if (isBlade(g) && (g.grindRanges || g.units || g.burrs)) issue("a blade grinder has no dial or burrs: leave out units, burrs and grindRanges", ["category"]);
  if (g.type !== "grinder" && g.grindRanges) issue("only grinders have grind ranges", ["grindRanges"]);
  if (g.type !== "brewer" && g.defaultMethod) issue("defaultMethod is for brewers", ["defaultMethod"]);
  if (g.automatic !== undefined && g.type !== "brewer") issue("automatic is for brewers", ["automatic"]);
  if (g.profiles !== undefined && g.type !== "brewer") issue("profiles is for brewers", ["profiles"]);
  if (g.profiles !== undefined && !PROFILE_FORMATS[g.profiles]) issue(`profiles must be one of: ${Object.keys(PROFILE_FORMATS).join(", ")}`, ["profiles"]);
  if (g.filterFits && g.type !== "brewer") issue("filterFits is for brewers", ["filterFits"]);
  if (g.baskets && g.type !== "brewer") issue("baskets is for brewers", ["baskets"]);
  if (g.basketName && !g.baskets) issue("basketName needs baskets", ["basketName"]);
  if (g.baskets && !g.basketsSource) issue("baskets needs basketsSource: where the maker says how much each holds", ["basketsSource"]);
  if (new Set(g.baskets?.map((b) => b.id)).size !== (g.baskets?.length ?? 0) || new Set(g.baskets?.map((b) => b.name.toLowerCase())).size !== (g.baskets?.length ?? 0)) issue("two baskets have the same id or name", ["baskets"]);
  for (const b of g.baskets ?? []) for (const x of b.fits ?? []) if (!g.filterFits?.some((f) => f.fit === x)) issue(`${b.name}: "${x}" isn't one of this brewer's filterFits`, ["baskets"]);
  if (g.baskets && g.baskets.some((b) => Boolean(b.mode) !== Boolean(g.profiles))) issue("a basket's mode is for brewers with profiles, and each of theirs needs one", ["baskets"]);
  for (const x of g.filterFits ?? []) if (!filterShapes().some((s) => s.id === x.fit)) issue(`"${x.fit}" isn't a shape in catalog/filter-fits.json`, ["filterFits"]);
  if (g.type === "brewer" && !g.defaultMethod)
    issue("a brewer needs a grind category (defaultMethod): which grinder range it uses — espresso, pourover, immersion …", ["defaultMethod"]);
  const r = g.grindRanges;
  if (r) {
    if (!Object.keys(r.methods).length && !r.unsupported?.length && !r.secondaryLabel) issue("grindRanges has no methods — add at least one, or leave grindRanges out", ["grindRanges", "methods"]);
    for (const m of r.unsupported ?? []) {
      if (r.methods[m]) issue(`"${m}" is marked as one this grinder can't do, but has a range — remove one or the other`, ["grindRanges", "unsupported"]);
      if (g.rangeInfo?.estimated?.includes(m)) issue(`"${m}" is marked as one this grinder can't do, so it can't be estimated`, ["rangeInfo", "estimated"]);
    }
    if (r.min != null && r.max != null && r.min > r.max) issue("grindRanges.min is above max", ["grindRanges"]);
    if (r.safeMin != null && r.safeMax != null && r.safeMin > r.safeMax) issue("safe operating minimum is above maximum", ["grindRanges"]);
    if (r.contactDial != null && ((r.min != null && r.contactDial < r.min) || (r.max != null && r.contactDial > r.max))) issue("burr contact point is outside the dial", ["grindRanges"]);
    if (r.safeMin != null && r.max != null && r.safeMin > r.max) issue("safe operating minimum is above the physical maximum", ["grindRanges"]);
    if (r.safeMax != null && r.min != null && r.safeMax < r.min) issue("safe operating maximum is below the physical minimum", ["grindRanges"]);
    for (const [m, v] of Object.entries(r.methods)) {
      if (!v) continue;
      if (r.min != null && v.low < r.min) issue(`${m}: low ${v.low} is below the grinder's min ${r.min}`, ["grindRanges", "methods", m]);
      if (r.max != null && v.high > r.max) issue(`${m}: high ${v.high} is above the grinder's max ${r.max}`, ["grindRanges", "methods", m]);
    }
  }
});
export type CatalogGearT = z.infer<typeof CatalogGear>;

const Step = z.object({ label: z.string(), detail: z.string().nullable().optional(), targetWaterG: z.number().nullable().optional(), atSec: z.number().nullable().optional() });
export const RecipeTemplate = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  legacyId: z.number().int().optional(),
  version: z.number().int().positive(),
  name: z.string().min(1),
  /** Name used when the recipe lands on someone else's brewer (matched by category, not id). */
  genericName: z.string().optional(),
  /** Variants of one method (e.g. Show Horse on V60 02 / V60 03 / Switch): offer one per brewer. */
  family: z.string().optional(),
  credit: z.string().nullable().optional(),
  method: z.enum(METHODS),
  brewer: z.object({ ids: z.array(z.string()).default([]), categories: z.array(z.enum(CATEGORIES)).default([]) }),
  doseG: z.number().positive(),
  waterG: z.number().positive(),
  tempC: z.number().nullable(),
  grind: z.object({ position: z.number().min(-0.5).max(1.5), preferredGrinders: z.array(z.string()).default([]) }),
  steps: z.array(Step),
  notes: z.string().nullable().optional(),
  /** When the brew should finish, in seconds; only a time the recipe itself states (a stated range → its middle). */
  targetSec: z.number().int().min(1).max(36000).nullable().optional(),
});
export type RecipeTemplateT = z.infer<typeof RecipeTemplate>;

function loadDir<T>(dir: string, schema: z.ZodType<T>): { items: T[]; errors: string[] } {
  const items: T[] = [];
  const errors: string[] = [];
  if (!fs.existsSync(dir)) return { items, errors: [`missing directory ${dir}`] };
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    try {
      const r = schema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
      if (r.success) {
        if ((r.data as any).id !== f.replace(/\.json$/, "")) errors.push(`${f}: id must match the file name`);
        else items.push(r.data);
      } else errors.push(...r.error.issues.map((i) => `${f}: ${i.path.length ? i.path.join(".") + ": " : ""}${i.message}`));
    } catch (e: any) {
      errors.push(`${f}: ${e.message}`);
    }
  }
  return { items, errors };
}

let cache: { gear: CatalogGearT[]; recipes: RecipeTemplateT[]; errors: string[] } | null = null;
/* ---------- estimate rules (catalog/estimate-rules.json) ---------- */

const EstimateRuleSchema = z.object({
  needs: z.array(z.enum(METHODS)),
  low: z.string().min(1),
  high: z.string().min(1),
  note: z.string().min(1),
});
export const EstimateRulesSchema = z.object({
  about: z.string().optional(),
  version: z.number().int().positive(),
  notePrefix: z.string(),
  noteSuffix: z.string(),
  order: z.array(z.enum(METHODS)),
  rules: z.partialRecord(z.enum(METHODS), z.array(EstimateRuleSchema)),
}).superRefine((r, ctx) => {
  // Every expression must read, and only use methods the rule says it needs.
  for (const [m, alts] of Object.entries(r.rules)) {
    (alts ?? []).forEach((a, i) => {
      for (const k of ["low", "high"] as const) {
        try {
          evalExpr(a[k], (name) => {
            if (name === "min") return 0;
            const [meth, part] = name.split(".");
            if (!a.needs.includes(meth as Method)) throw new Error(`uses ${meth} but doesn't list it in needs`);
            if (!["low", "high", "mid", "span"].includes(part)) throw new Error(`unknown "${name}"`);
            return 1;
          });
        } catch (e: any) {
          ctx.addIssue({ code: "custom", message: `${m}[${i}].${k}: ${e.message}`, path: ["rules", m, i, k] });
        }
      }
      if (a.needs.includes(m as Method)) ctx.addIssue({ code: "custom", message: `${m}[${i}] can't need itself`, path: ["rules", m, i, "needs"] });
    });
  }
});

let rulesCache: { rules: EstimateRules | null; error: string | null } | null = null;
export function loadEstimateRules(dir = CATALOG_DIR, fresh = false): { rules: EstimateRules | null; error: string | null } {
  if (rulesCache && !fresh && dir === CATALOG_DIR) return rulesCache;
  let out: { rules: EstimateRules | null; error: string | null };
  try {
    const p = EstimateRulesSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, "estimate-rules.json"), "utf8")));
    out = p.success ? { rules: p.data as EstimateRules, error: null } : { rules: null, error: p.error.issues.map((i) => i.message).join("; ") };
  } catch (e: any) {
    out = { rules: null, error: e.message };
  }
  if (dir === CATALOG_DIR) rulesCache = out;
  return out;
}

export function loadCatalog(dir = CATALOG_DIR, fresh = false) {
  if (cache && !fresh && dir === CATALOG_DIR) return cache;
  const g = loadDir(path.join(dir, "gear"), CatalogGear);
  const r = loadDir(path.join(dir, "recipes"), RecipeTemplate);
  const er = loadEstimateRules(dir, fresh);
  const out = { gear: g.items, recipes: r.items, errors: [...g.errors.map((e) => `gear/${e}`), ...r.errors.map((e) => `recipes/${e}`), ...(er.error ? [`estimate-rules.json: ${er.error}`] : [])] };
  if (dir === CATALOG_DIR) cache = out;
  return out;
}
export const catalogGear = (id: string) => loadCatalog().gear.find((g) => g.id === id) ?? null;
export const catalogRecipe = (id: string) => loadCatalog().recipes.find((r) => r.id === id) ?? null;

/** Owned gear, as the renderer needs it. */
export interface OwnedGear {
  id: string;
  catalogId?: string | null;
  name: string;
  type: string;
  category?: string | null;
  profiles?: string | null;
  units?: string | null;
  grindRanges?: GrindRanges | null;
}

/** Render a template onto the user's gear → recipe values (no DB ids). With `brewerId`, onto that brewer only. */
export function renderTemplate(t: RecipeTemplateT, owned: OwnedGear[], brewerId?: string) {
  const brewers = owned.filter((g) => g.type === "brewer" && (brewerId == null || g.id === brewerId));
  // Owned copies of a library model keep its id as catalogId (a second ZP6 is "zp6-2").
  const isModel = (b: OwnedGear, id: string) => b.id === id || b.catalogId === id;
  const byId = t.brewer.ids.map((id) => brewers.find((b) => isModel(b, id))).find(Boolean) ?? null;
  const brewer = byId ?? brewers.find((b) => b.category && t.brewer.categories.includes(b.category as any)) ?? null;
  const matchedBy: "id" | "category" | null = byId ? "id" : brewer ? "category" : null;
  const grinders = owned.filter((g) => g.type === "grinder");
  const m: Method = t.method;
  const withRange = (g: OwnedGear) => Boolean(rangeFor(g, m));
  const grinder =
    t.grind.preferredGrinders.map((id) => grinders.find((g) => (g.id === id || g.catalogId === id) && withRange(g))).find(Boolean) ??
    grinders.find(withRange) ??
    grinders[0] ?? null;
  let grindSetting: number | null = null;
  const r = grinder ? rangeFor(grinder, m) : null;
  if (grinder && r && !(r.low === 0 && r.high === 0)) grindSetting = safeRecommendedDial(grinder, r.low + t.grind.position * (r.high - r.low));
  return {
    name: matchedBy === "category" && t.genericName ? t.genericName : t.name,
    matchedBy,
    brewerId: brewer?.id ?? null,
    brewerName: brewer?.name ?? null,
    method: m,
    doseG: t.doseG,
    waterG: t.waterG,
    tempC: t.tempC,
    grinderId: grinder?.id ?? null,
    grinderName: grinder?.name ?? null,
    grindSetting,
    // A blade grinder: the size this method usually takes; its time is the person's to find.
    grindSize: isBlade(grinder) ? loadBrewVocab().vocab.sizesFor?.[m]?.[0] ?? null : null,
    steps: t.steps,
    targetSec: t.targetSec ?? null,
    notes: [t.notes, t.credit && !t.notes?.includes(t.credit) ? `Method: ${t.credit}.` : null].filter(Boolean).join(" ") || null,
    compatible: Boolean(brewer),
  };
}

/* ------------------------------ "Suggest to the library" ------------------------------ */

/** The public repo contributions go to (pull requests against catalog/). */
export const LIBRARY_REPO = process.env.LIBRARY_REPO || "cmerkle/brewlab";

export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export interface GearRowForEntry {
  id: string; name: string; type: string; brand: string | null; category: string | null; details: string | null;
  units: string | null; burrs: string | null; variants: string[] | null;
  defaultMethod: string | null; grindRanges: GrindRanges | null; catalogId: string | null; automatic?: boolean | number | null; profiles?: string | null; filterFits?: FilterFit[] | null; baskets?: Basket[] | null; basketName?: string | null; coffeejsonId?: string | null;
  rangeInfo?: GearRangeInfo | null;
}

/** Where a gear item's ranges come from — stored on the item, editable (gear_items.rangeInfo). */
export interface GearRangeInfo {
  confidence?: "manufacturer" | "community" | null;
  source?: string | null;
  note?: string | null;
  estimated?: Method[];
  estimateNote?: string | null;
}

/** The library's rangeInfo as stored on an installed copy. */
export function rangeInfoFromCatalog(c: CatalogGearT): GearRangeInfo | null {
  const r = c.rangeInfo;
  if (!r || !c.grindRanges) return null;
  return { confidence: r.confidence, source: r.source ?? null, note: r.note ?? null, estimated: r.estimated ?? [], estimateNote: r.estimateNote ?? null };
}

/** Only the ones with a size: the library says how much each holds. */
const entryBaskets = (l: Basket[]) => l.map((b) => ({ id: b.id, name: b.name, ...(b.grams != null ? { grams: b.grams } : {}), ...(b.fits?.length ? { fits: b.fits } : {}), ...(b.mode ? { mode: b.mode } : {}) }));

/**
 * A ready-to-submit library entry for a gear item: a NEW entry for custom gear, or an UPDATE of
 * the library entry it came from (its saved ranges + where they come from, version bumped).
 * Validated with the same schema as the library, so what the app says is fine, CI says is fine.
 */
export function libraryEntryFor(g: GearRowForEntry, info: { confidence?: string; source?: string; note?: string; basketsSource?: string }) {
  const base = g.catalogId ? catalogGear(g.catalogId) : null;
  const ranges = g.type === "grinder" && g.grindRanges && (Object.keys(g.grindRanges.methods ?? {}).length || g.grindRanges.unsupported?.length || g.grindRanges.secondaryLabel) ? g.grindRanges : null;
  const est = (g.rangeInfo?.estimated ?? []).filter((m) => ranges?.methods?.[m]);
  const source = info.source ?? g.rangeInfo?.source ?? undefined;
  const note = info.note ?? g.rangeInfo?.note ?? undefined;
  const rangeInfo = ranges && (Object.keys(ranges.methods).length || ranges.unsupported?.length)
    ? {
        confidence: info.confidence ?? g.rangeInfo?.confidence ?? "", source: source?.trim() || null, ...(note?.trim() ? { note: note.trim() } : {}),
        ...(est.length ? { estimated: est, estimateNote: g.rangeInfo?.estimateNote ?? "" } : {}),
      }
    : undefined;
  // Baskets go along only with the maker's page that lists them: without one the rest can still be suggested.
  const basketsSource = info.basketsSource?.trim() || base?.basketsSource;
  const baskets = g.type === "brewer" && g.baskets?.length && basketsSource ? { baskets: entryBaskets(g.baskets), basketName: g.basketName ?? undefined, basketsSource } : { baskets: base?.baskets, basketName: base?.basketName, basketsSource: base?.basketsSource };
  const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length)));
  let kind: "new" | "update";
  let entry: Record<string, unknown>;
  if (base) {
    kind = "update";
    const { grindRanges: _r, rangeInfo: _i, ...rest } = base;
    entry = clean({ ...rest, version: base.version + 1, coffeejsonId: g.coffeejsonId || base.coffeejsonId, filterFits: g.filterFits ?? base.filterFits, ...baskets,
      // Your version of a grinder goes along ([] = taken out); null is a copy from before grinders had one.
      variants: g.type === "grinder" && g.variants ? g.variants : base.variants, grindRanges: ranges ?? undefined, rangeInfo });
  } else {
    kind = "new";
    const id = slugify(g.brand && !g.name.toLowerCase().startsWith(g.brand.toLowerCase()) ? `${g.brand} ${g.name}` : g.name) || "gear";
    entry = clean({
      id, version: 1, name: g.name, brand: g.brand ?? null, type: g.type, coffeejsonId: g.coffeejsonId || undefined, category: g.category ?? undefined,
      details: g.details, units: g.type === "grinder" ? g.units : undefined, burrs: g.type === "grinder" ? g.burrs : undefined,
      variants: g.variants,
      defaultMethod: g.type === "brewer" ? g.defaultMethod : undefined, automatic: (g.type === "brewer" && g.automatic) ? true : undefined, profiles: g.type === "brewer" ? g.profiles ?? undefined : undefined, filterFits: g.type === "brewer" ? g.filterFits ?? undefined : undefined, ...baskets,
      grindRanges: ranges ?? undefined, rangeInfo,
    });
    if (!("brand" in entry)) entry = { ...entry, brand: null };
    // Keep the library's key order (id, version, name, brand, …).
    entry = Object.fromEntries(["id", "version", "name", "brand", "type", "coffeejsonId", "category", "details", "units", "burrs", "variants", "defaultMethod", "automatic", "profiles", "filterFits", "baskets", "basketName", "basketsSource", "grindRanges", "rangeInfo"].filter((k) => k in entry).map((k) => [k, entry[k]]));
  }
  const id = String(entry.id);
  const issues: string[] = [];
  if (!g.category && !base) issues.push("Choose a Kind for this gear (Edit → Kind) — the library groups and matches recipes by it.");
  const parsed = CatalogGear.safeParse(entry);
  if (!parsed.success) for (const i of parsed.error.issues) issues.push(`${i.path.length ? i.path.join(".") + ": " : ""}${i.message}`);
  if (kind === "new" && catalogGear(id)) issues.push(`The library already has "${id}" (${catalogGear(id)!.name}). Add that one from the library instead, and suggest changes to it.`);
  if (kind === "update" && !ranges) issues.push("Nothing to suggest yet: an update proposes this gear's grind ranges, and it has none.");
  const json = JSON.stringify(entry, null, 2) + "\n";
  const file = `catalog/gear/${id}.json`;
  const githubUrl =
    kind === "new"
      ? `https://github.com/${LIBRARY_REPO}/new/main/catalog/gear?filename=${encodeURIComponent(id + ".json")}&value=${encodeURIComponent(json)}`
      : `https://github.com/${LIBRARY_REPO}/edit/main/${file}`;
  return { kind, id, file, json, issues: [...new Set(issues)], githubUrl, repo: LIBRARY_REPO };
}

/** Templates the user's gear can brew, rendered — one per (family, brewer): an exact model match
    beats a category match, so a single V60 gets one "Show Horse", not three. */
export function compatibleTemplates(owned: OwnedGear[], brewerId?: string) {
  const out = new Map<string, { template: RecipeTemplateT; rendered: ReturnType<typeof renderTemplate> }>();
  for (const t of loadCatalog().recipes) {
    const r = renderTemplate(t, owned, brewerId);
    if (!r.compatible) continue;
    const key = `${t.family ?? t.id}::${r.brewerId}`;
    const prev = out.get(key);
    if (!prev || (prev.rendered.matchedBy === "category" && r.matchedBy === "id")) out.set(key, { template: t, rendered: r });
  }
  // A brewer with its own profiles (an Aiden) and recipes made for it isn't offered the ones for its kind of brewer in general.
  const own = new Set([...out.values()].filter((x) => x.rendered.matchedBy === "id").map((x) => x.rendered.brewerId));
  const profiled = (id: string | null) => Boolean(owned.find((g) => g.id === id)?.profiles);
  return [...out.values()].filter((x) => x.rendered.matchedBy === "id" || !own.has(x.rendered.brewerId) || !profiled(x.rendered.brewerId));
}

/** compatibleTemplates for each brewer on its own (two V60s both get their recipes), or for one brewer. */
export function templatesByBrewer(owned: OwnedGear[], brewerId?: string) {
  const brewers = owned.filter((g) => g.type === "brewer" && (brewerId == null || g.id === brewerId));
  return brewers.flatMap((b) => compatibleTemplates(owned, b.id));
}

/** Gear row values for a library entry (installed as a user-owned, editable copy). */
export function gearFromCatalog(c: CatalogGearT) {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    brand: c.brand ?? null,
    details: c.details ?? null,
    units: c.units ?? null,
    burrs: c.burrs ?? null,
    espressoCapable: null, // retired: "can do" per method is grindRanges.unsupported
    variants: c.variants ? JSON.stringify(c.variants) : null,
    grindRanges: c.grindRanges ? JSON.stringify(c.grindRanges) : null,
    rangeInfo: rangeInfoFromCatalog(c) ? JSON.stringify(rangeInfoFromCatalog(c)) : null,
    defaultMethod: c.defaultMethod ?? null,
    automatic: c.type === "brewer" ? (c.automatic ? 1 : 0) : null,
    profiles: c.profiles ?? null,
    filterFits: c.filterFits ? JSON.stringify(c.filterFits) : null,
    baskets: c.baskets ? JSON.stringify(tidyBaskets(c.baskets)) : null, basketName: c.basketName ?? null,
    coffeejsonId: c.coffeejsonId ?? null,
    catalogId: c.id,
    catalogVersion: c.version,
    category: c.category,
  };
}

/* ---------- water (catalog/water-additives.json + catalog/water/<id>.json) ---------- */

const ppm = z.number().min(0).max(100000).nullable();
const httpsUrl = z.string().regex(/^https:\/\/\S+$/, "must be a link starting with https://");
const WaterBaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), name: z.string().min(1), gh: ppm, kh: ppm,
  note: z.string().optional(), info: z.string().optional(),
});
const AdditiveSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    kind: z.enum(["salt", "drops", "packet", "concentrate"]),
    formula: z.string().optional(),
    ref: z.object({
      amount: z.number().positive(), unit: z.enum(AMOUNT_UNITS), volume: z.number().positive(), volumeUnit: z.enum(VOLUME_UNITS),
      gh: ppm, kh: ppm, tds: z.number().min(0).nullable().optional(),
    }),
    basis: z.enum(["calculated", "published"]),
    source: httpsUrl.optional(),
    note: z.string().optional(),
  })
  .superRefine((a, ctx) => {
    // Published strengths need a cited source; calculated ones say how (molar mass) in the note.
    if (a.basis === "published" && !a.source) ctx.addIssue({ code: "custom", message: `${a.id}: a published strength needs a source link`, path: ["source"] });
    if (a.basis === "calculated" && !a.note) ctx.addIssue({ code: "custom", message: `${a.id}: say how the strength was calculated (note)`, path: ["note"] });
  });
export const WaterAdditivesSchema = z.object({
  about: z.string().optional(),
  version: z.number().int().positive(),
  bases: z.array(WaterBaseSchema),
  additives: z.array(AdditiveSchema),
});
export const WaterTemplate = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  version: z.number().int().positive(),
  name: z.string().min(1),
  credit: z.string().nullable().optional(),
  base: z.string(),
  volume: z.number().positive(),
  volumeUnit: z.enum(VOLUME_UNITS),
  additives: z.array(z.object({ additive: z.string(), amount: z.number().positive(), unit: z.enum(AMOUNT_UNITS) })).min(1),
  /** The source's own numbers (shown, and checked against what the additives add up to). */
  stated: z.object({ gh: z.number().min(0).optional(), kh: z.number().min(0).optional(), tds: z.number().min(0).optional() }).optional(),
  /** Every library water recipe cites where it comes from. */
  source: httpsUrl,
  notes: z.string().optional(),
});
export type WaterTemplateT = z.infer<typeof WaterTemplate>;

let waterCache: { bases: WaterBase[]; additives: WaterAdditive[]; recipes: WaterTemplateT[]; errors: string[] } | null = null;
export function loadWaterCatalog(dir = CATALOG_DIR, fresh = false) {
  if (waterCache && !fresh && dir === CATALOG_DIR) return waterCache;
  const errors: string[] = [];
  let bases: WaterBase[] = [];
  let additives: WaterAdditive[] = [];
  try {
    const p = WaterAdditivesSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, "water-additives.json"), "utf8")));
    if (p.success) ({ bases, additives } = p.data as { bases: WaterBase[]; additives: WaterAdditive[] });
    else errors.push(...p.error.issues.map((i) => `water-additives.json: ${i.path.join(".")}: ${i.message}`));
  } catch (e: any) {
    errors.push(`water-additives.json: ${e.message}`);
  }
  for (const [what, list] of [["base", bases], ["additive", additives]] as const) {
    const seen = new Set<string>();
    for (const x of list) {
      if (seen.has(x.id)) errors.push(`water-additives.json: two ${what}s have the id "${x.id}"`);
      seen.add(x.id);
    }
  }
  const r = loadDir(path.join(dir, "water"), WaterTemplate);
  errors.push(...r.errors.map((e) => `water/${e}`));
  const recipes: WaterTemplateT[] = [];
  for (const t of r.items) {
    const where = `water/${t.id}.json`;
    let ok = true;
    if (!bases.some((b) => b.id === t.base)) { errors.push(`${where}: base "${t.base}" isn't in water-additives.json`); ok = false; }
    for (const l of t.additives) {
      const a = additives.find((x) => x.id === l.additive);
      if (!a) { errors.push(`${where}: additive "${l.additive}" isn't in water-additives.json`); ok = false; }
      else if (convertAmount(1, l.unit, a.ref.unit) == null) { errors.push(`${where}: ${a.name} is measured in ${a.ref.unit}, not ${l.unit}`); ok = false; }
    }
    if (ok) recipes.push(t);
  }
  const out = { bases, additives, recipes, errors };
  if (dir === CATALOG_DIR) waterCache = out;
  return out;
}
export const catalogWater = (id: string) => loadWaterCatalog().recipes.find((w) => w.id === id) ?? null;

/** A library water recipe as an editable copy's fields. */
export function waterFromTemplate(t: WaterTemplateT) {
  const c = loadWaterCatalog();
  const base = c.bases.find((b) => b.id === t.base);
  return {
    name: t.name, baseId: t.base, baseName: base?.name ?? t.base, baseGh: null, baseKh: null, volume: t.volume, volumeUnit: t.volumeUnit,
    additives: t.additives.map((l) => ({ additiveId: l.additive, name: c.additives.find((a) => a.id === l.additive)?.name ?? l.additive, amount: l.amount, unit: l.unit })) as WaterLine[],
    notes: [t.notes, t.credit ? `By ${t.credit}.` : null].filter(Boolean).join(" ") || null,
    source: t.source, catalogId: t.id, catalogVersion: t.version,
  };
}

/* ---------- coffee filters (catalog/filter-fits.json + catalog/filters/<id>.json) ---------- */

const FilterShapesSchema = z.object({
  about: z.string().optional(),
  version: z.number().int().positive(),
  shapes: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]+$/), label: z.string().min(1), group: z.string().min(1) })).min(1),
});
/** One product line; each size is added on its own. Sources are the maker's own page. */
export const CatalogFilter = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  version: z.number().int().positive(),
  name: z.string().min(1),
  brand: z.string().min(1),
  material: z.enum(FILTER_MATERIALS),
  color: z.enum(FILTER_COLORS).optional(),
  details: z.string().max(500).optional(),
  sizes: z.array(z.object({
    label: z.string().min(1).max(100), fits: z.array(z.string()).length(1, "a filter has one shape; list it on every brewer that takes it"),
    /** Pack sizes sold. */
    packs: z.array(z.number().int().positive()).min(1).optional(),
    /** When this size has its own page. */
    source: httpsUrl.optional(),
  })).min(1),
  source: httpsUrl,
}).refine((f) => !f.color || f.material === "paper", { message: "only paper has a color (white or natural)", path: ["color"] });
export type CatalogFilterT = z.infer<typeof CatalogFilter>;

let shapeCache: { shapes: FilterShape[]; errors: string[] } | null = null;
function readShapes(dir: string): { shapes: FilterShape[]; errors: string[] } {
  try {
    const p = FilterShapesSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, "filter-fits.json"), "utf8")));
    if (!p.success) return { shapes: [], errors: p.error.issues.map((i) => `filter-fits.json: ${i.path.join(".")}: ${i.message}`) };
    const ids = p.data.shapes.map((s) => s.id);
    return { shapes: p.data.shapes, errors: ids.filter((x, i) => ids.indexOf(x) !== i).map((x) => `filter-fits.json: two shapes have the id "${x}"`) };
  } catch (e: any) {
    return { shapes: [], errors: [`filter-fits.json: ${e.message}`] };
  }
}
export const filterShapes = (): FilterShape[] => (shapeCache ??= readShapes(CATALOG_DIR)).shapes;

let filterCache: { shapes: FilterShape[]; filters: CatalogFilterT[]; errors: string[] } | null = null;
export function loadFilterCatalog(dir = CATALOG_DIR, fresh = false) {
  if (filterCache && !fresh && dir === CATALOG_DIR) return filterCache;
  const { shapes, errors } = readShapes(dir);
  const r = loadDir(path.join(dir, "filters"), CatalogFilter);
  const all = [...errors, ...r.errors.map((e) => `filters/${e}`)];
  for (const f of r.items) {
    const labels = f.sizes.map((s) => s.label);
    if (new Set(labels).size !== labels.length) all.push(`filters/${f.id}.json: two sizes have the same label`);
    for (const s of f.sizes) for (const x of s.fits) if (!shapes.some((y) => y.id === x)) all.push(`filters/${f.id}.json: size "${s.label}" fits "${x}", which isn't in filter-fits.json`);
  }
  const out = { shapes, filters: r.items, errors: all };
  if (dir === CATALOG_DIR) filterCache = out;
  return out;
}
/** One size of a library filter as an editable copy's row values. */
export function filterFromCatalog(f: CatalogFilterT, s: CatalogFilterT["sizes"][number]) {
  return {
    name: f.sizes.length > 1 ? `${f.name} ${s.label}` : f.name, brand: f.brand, material: f.material, color: f.color ?? null, size: s.label, fits: JSON.stringify(s.fits),
    packSize: s.packs?.length === 1 ? s.packs[0] : null, notes: f.details ?? null, source: s.source ?? f.source, catalogId: f.id, catalogSize: s.label, catalogVersion: f.version,
  };
}

/* ---------- coffee words (catalog/coffee-vocab.json): roast levels, processes, origins, notes ---------- */

const VocabSchema = z.object({
  about: z.string().optional(),
  version: z.number().int().positive(),
  roastLevels: z.array(z.object({
    id: z.string().regex(/^[a-z0-9-]+$/), label: z.string().min(1), aliases: z.array(z.string()),
    rest: z.number().int().min(0).max(365), peakEnd: z.number().int().min(1).max(730),
    /** Brew setup's roast adjustment: % of the method's grind range, negative = finer (relative, see RoastNudge). */
    grindShift: z.number().min(-50).max(50).default(0),
  }).refine((l) => l.rest < l.peakEnd, "rest must be before peakEnd")).min(1),
  /** Coffee species for bags (Arabica, Robusta …); Custom lets you type another. */
  species: z.array(z.string().min(1)).default([]),
  /** Common varieties, suggested as you type one (with the bag's own): other spellings in `aliases`, the species it belongs to. */
  varieties: z.array(z.object({ name: z.string().min(1), aliases: z.array(z.string().min(1)).default([]), species: z.string().min(1) })).default([]),
  processes: z.array(z.string().min(1)),
  origins: z.array(z.string().min(1)),
  tastingNotes: z.array(z.string().min(1)),
  /** The caffeine estimate's numbers (src/shared/caffeine.ts), with their sources. */
  caffeine: z.object({
    about: z.string().optional(),
    sources: z.array(z.string().url().startsWith("https://")).min(1),
    species: z.array(z.object({ label: z.string().min(1), words: z.array(z.string().min(1)).min(1), mgPerGram: z.number().positive().max(60), source: z.string().url().startsWith("https://").optional() })).min(1),
    /** Varieties measured apart from their species; each needs its own source. */
    varieties: z.array(z.object({ label: z.string().min(1), words: z.array(z.string().min(1)).min(1), mgPerGram: z.number().positive().max(60), source: z.string().url().startsWith("https://") })).default([]),
    unknownMgPerGram: z.number().positive().max(60),
    decafMgPerGram: z.number().min(0).max(5),
    keptWaterPerGram: z.number().min(0).max(5).optional(),
    extraction: z.object({
      other: z.number().gt(0).max(1),
      espresso: z.object({ baseRatio: z.number().positive(), base: z.number().gt(0).max(1), perRatio: z.number().min(0).max(1), min: z.number().gt(0).max(1), max: z.number().gt(0).max(1) })
        .refine((e) => e.min <= e.base && e.base <= e.max, "espresso extraction: min ≤ base ≤ max"),
    }),
  }).optional(),
  /** How these words map to CoffeeJSON's vocabularies (docs/COFFEEJSON.md). */
  coffeejson: z.object({
    about: z.string().optional(),
    roastTo: z.record(z.string(), z.enum(CJ_ROAST_LEVELS)),
    roastFrom: z.record(z.enum(CJ_ROAST_LEVELS), z.string()),
    processes: z.record(z.string(), z.array(z.enum(CJ_PROCESSES))),
    origins: z.record(z.string(), z.union([
      z.object({ blend: z.literal(true) }),
      z.object({ country: z.string().regex(/^[A-Z]{2}$/), region: z.string().min(1).optional() }),
    ])),
  }).optional(),
}).superRefine((v, ctx) => {
  const names = new Set<string>();
  v.varieties.forEach((x, i) => {
    if (!v.species.includes(x.species)) ctx.addIssue({ code: "custom", path: ["varieties", i, "species"], message: "not one of the species" });
    for (const n of [x.name, ...x.aliases]) {
      const k = n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      if (names.has(k)) ctx.addIssue({ code: "custom", path: ["varieties", i], message: `"${n}" is listed twice` });
      names.add(k);
    }
  });
  const cj = v.coffeejson;
  if (!cj) return;
  const ids = new Set(v.roastLevels.map((l) => l.id));
  for (const id of Object.keys(cj.roastTo)) if (!ids.has(id)) ctx.addIssue({ code: "custom", path: ["coffeejson", "roastTo", id], message: "not a roast level id" });
  for (const [k, id] of Object.entries(cj.roastFrom)) if (!ids.has(id)) ctx.addIssue({ code: "custom", path: ["coffeejson", "roastFrom", k], message: "not a roast level id" });
  for (const p of Object.keys(cj.processes)) if (!v.processes.includes(p)) ctx.addIssue({ code: "custom", path: ["coffeejson", "processes", p], message: "not one of the processes" });
  for (const o of Object.keys(cj.origins)) if (!v.origins.includes(o)) ctx.addIssue({ code: "custom", path: ["coffeejson", "origins", o], message: "not one of the origins" });
});
export type CoffeeVocab = z.infer<typeof VocabSchema>;

/* ---------- CoffeeJSON's gear registry (catalog/coffeejson-gear.json, CC0, from coffeejson.org; update by replacing the file) ---------- */

const CjGearSchema = z.object({
  version: z.string(),
  gear: z.array(z.object({
    id: z.string().regex(COFFEEJSON_ID), label: z.string().min(1), roles: z.array(z.string()).min(1),
    aliases: z.array(z.string()).optional(), category: z.string().optional(), brand: z.string().optional(), model: z.string().optional(),
  }).passthrough()),
}).passthrough();
export type CoffeeJsonGearEntry = z.infer<typeof CjGearSchema>["gear"][number];
let cjGearCache: { version: string; byId: Map<string, CoffeeJsonGearEntry>; alias: Map<string, string> } | null = null;
/** The registry: entries by id, and each alias's canonical id. An unreadable file means an empty registry (ids then match exactly). */
export function loadCoffeeJsonGear(dir = CATALOG_DIR) {
  if (cjGearCache && dir === CATALOG_DIR) return cjGearCache;
  let out = { version: "", byId: new Map<string, CoffeeJsonGearEntry>(), alias: new Map<string, string>() };
  try {
    const g = CjGearSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, "coffeejson-gear.json"), "utf8")));
    out = { version: g.version, byId: new Map(g.gear.map((e) => [e.id, e])), alias: new Map(g.gear.flatMap((e) => (e.aliases ?? []).map((a) => [a, e.id] as [string, string]))) };
  } catch (e: any) {
    console.warn(`[catalog] coffeejson-gear.json: ${e.message}`);
  }
  if (dir === CATALOG_DIR) cjGearCache = out;
  return out;
}
/* CoffeeJSON's runtime JSON Schema (catalog/coffeejson-schema.json, from coffeejson.org; update by replacing the file): shares are checked against it. */
let cjSchemaCache: object | null | undefined;
export function loadCoffeeJsonSchema(dir = CATALOG_DIR): object | null {
  if (cjSchemaCache !== undefined && dir === CATALOG_DIR) return cjSchemaCache;
  let out: object | null = null;
  try { out = JSON.parse(fs.readFileSync(path.join(dir, "coffeejson-schema.json"), "utf8")); }
  catch (e: any) { console.warn(`[catalog] coffeejson-schema.json: ${e.message}`); }
  if (dir === CATALOG_DIR) cjSchemaCache = out;
  return out;
}
let vocabCache: { vocab: CoffeeVocab; error: string | null } | null = null;
const EMPTY_VOCAB: CoffeeVocab = { version: 1, roastLevels: [], species: [], varieties: [], processes: [], origins: [], tastingNotes: [] };
export function loadVocab(dir = CATALOG_DIR, fresh = false): { vocab: CoffeeVocab; error: string | null } {
  if (vocabCache && !fresh && dir === CATALOG_DIR) return vocabCache;
  let out: { vocab: CoffeeVocab; error: string | null };
  try {
    const p = VocabSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, "coffee-vocab.json"), "utf8")));
    out = p.success ? { vocab: p.data, error: null } : { vocab: EMPTY_VOCAB, error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  } catch (e: any) {
    out = { vocab: EMPTY_VOCAB, error: e.message };
  }
  if (dir === CATALOG_DIR) vocabCache = out;
  return out;
}

/* ---------- brew words (catalog/brew-vocab.json): how a brew tasted / went, and the rules of thumb ---------- */

const Lean = z.enum(LEANS);
const BrewWordSchema = z.object({
  label: z.string().min(1).max(60), leans: z.array(Lean).optional(), aliases: z.array(z.string().min(1).max(60)).optional(),
  good: z.boolean().optional(), tip: z.string().min(1).max(400).optional(), fewerPours: z.boolean().optional(), tipMethods: z.array(z.enum(METHODS)).optional(),
}).refine((w) => !(w.good && w.leans?.length), "a word is either good or leans toward a problem");
const changeMethods = z.array(z.enum(METHODS)).optional();
const changePercent = z.number().min(-30).max(30).refine((x) => x !== 0, "percent can't be 0");
const LeanChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("grind"), percent: changePercent, methods: changeMethods }),
  z.object({ kind: z.literal("temp"), deltaC: z.number().min(-10).max(10).refine((x) => x !== 0, "deltaC can't be 0"), methods: changeMethods }),
  z.object({ kind: z.literal("dose"), percent: changePercent, methods: changeMethods }),
  z.object({ kind: z.literal("water"), percent: changePercent, methods: changeMethods }),
  z.object({ kind: z.literal("technique"), text: z.string().min(1).max(400), methods: changeMethods }),
]);
const BrewVocabSchema = z.object({
  about: z.string().optional(),
  version: z.number().int().positive(),
  leans: z.object(Object.fromEntries(LEANS.map((l) => [l, z.object({ label: z.string().min(1), why: z.string().min(1), changes: z.array(LeanChangeSchema).min(1) })])) as Record<(typeof LEANS)[number], z.ZodObject<any>>),
  taste: z.array(BrewWordSchema),
  process: z.array(BrewWordSchema),
  flowMethods: z.array(z.enum(METHODS)).optional(),
  limits: z.object({ tempMinC: z.number(), tempMaxC: z.number(), maxChanges: z.number().int().min(1).max(5), grindTrialMaxPct: z.object({ espresso: z.number().positive().max(100), other: z.number().positive().max(100) }).optional(), grindTrialMinPct: z.number().positive().max(100).optional(), espressoGrindFactor: z.number().positive().max(1).optional(), pairedFilterWaterPct: z.number().positive().max(30).optional() }),
  sliders: z.array(z.object({
    id: z.string().regex(/^[a-z0-9-]{1,30}$/), label: z.string().min(1).max(30), low: z.string().min(1).max(30), high: z.string().min(1).max(30),
    kind: z.enum(["dialIn", "flavour"]).optional(), middle: z.string().min(1).max(30).optional(), steps: z.array(z.string().min(1).max(30)).length(5).optional(), target: z.enum(["middle", "high"]).optional(),
    lowLeans: z.array(z.enum(LEANS)).max(3).optional(), highLeans: z.array(z.enum(LEANS)).max(3).optional(), retired: z.boolean().optional(), named: z.boolean().optional(),
  }).refine((d) => d.kind !== "dialIn" || d.target != null, "a dialIn scale needs a target")).max(10)
    .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "slider ids must be unique").default([]),
  filtersAbout: z.string().optional(),
  filterPlaceMethods: z.array(z.enum(METHODS)).optional(),
  prepAbout: z.string().optional(),
  prepMethods: z.array(z.enum(METHODS)).optional(),
  prepSteps: z.array(z.object({ label: z.string().min(1).max(60), aliases: z.array(z.string().min(1).max(60)).optional(), tools: z.array(z.string().min(1).max(60)).optional() })).max(MAX_PREP).optional(),
  basketsAbout: z.string().optional(),
  basketsSources: z.array(z.string()).optional(),
  basketWords: z.array(z.string().min(1).max(20)).min(1).max(10).optional(),
  basketNames: z.partialRecord(z.enum(METHODS), z.string().min(1).max(20)).optional(),
  basketRoomG: z.number().min(0).max(10).optional(),
  filterNoMethods: z.array(z.enum(METHODS)).optional(),
  filterBuiltInMethods: z.array(z.enum(METHODS)).optional(),
  startsAbout: z.string().optional(),
  starts: z.partialRecord(z.enum(METHODS), z.object({ doseG: z.number().positive().max(200).optional(), ratio: z.number().min(1).max(30), step: z.string().min(1).max(60) })).optional(),
  quickRatiosAbout: z.string().optional(),
  quickRatios: z.partialRecord(z.enum(METHODS), z.array(z.number().min(1).max(30)).min(1).max(6)).optional(),
  drinksAbout: z.string().optional(),
  drinkMethods: z.array(z.enum(METHODS)).optional(),
  methodDrinksAbout: z.string().optional(),
  methodDrinks: z.partialRecord(z.enum(METHODS), z.string().min(1).max(40)).optional(),
  drinks: z.array(z.object({ label: z.string().min(1).max(40), aliases: z.array(z.string().min(1).max(40)).optional(), milk: z.boolean().optional(),
    milkG: z.number().positive().max(1000).optional() }).refine((d) => d.milk || d.milkG == null, "milkG is for milk drinks")).max(40).default([]),
  milkTypes: z.array(z.object({ label: z.string().min(1).max(40), aliases: z.array(z.string().min(1).max(40)).optional() })).max(40).default([]),
  accessoriesAbout: z.string().optional(),
  accessories: z.array(z.object({ label: z.string().min(1).max(40), plural: z.string().min(1).max(40), aliases: z.array(z.string().min(1).max(40)).optional(), group: z.string().min(1).max(40).optional(),
    icon: z.enum(["kettle", "scale", "server", "storage", "pitcher", "tool"]) }).strict()).max(40).default([]),
  grindSizesAbout: z.string().optional(),
  grindSizesSources: z.array(z.url({ protocol: /^https$/ })).min(1).optional(),
  grindSizes: z.array(z.object({ id: z.enum(GRIND_SIZES), suits: z.string().min(1).max(60), looks: z.string().min(1).max(60) })).max(GRIND_SIZES.length).default([]),
  sizesFor: z.partialRecord(z.enum(METHODS), z.array(z.enum(GRIND_SIZES)).min(1).max(GRIND_SIZES.length)).default({}),
}).superRefine((v, ctx) => {
  if (v.grindSizes.length && !v.grindSizesSources) ctx.addIssue({ code: "custom", path: ["grindSizesSources"], message: "grind sizes need a source" });
  for (const k of ["taste", "process", "drinks", "milkTypes", "accessories"] as const) {
    const seen = new Set<string>();
    for (const w of v[k]) for (const n of [w.label, ...(w.aliases ?? [])].map((x) => x.toLowerCase())) {
      if (seen.has(n)) ctx.addIssue({ code: "custom", path: [k], message: `"${n}" is listed twice` });
      seen.add(n);
    }
  }
});
let brewVocabCache: { vocab: BrewVocab; error: string | null } | null = null;
const EMPTY_BREW_VOCAB = { version: 1, leans: Object.fromEntries(LEANS.map((l) => [l, { label: l, why: "", changes: [] }])), taste: [], process: [], limits: { tempMinC: 80, tempMaxC: 100, maxChanges: 1 }, sliders: [] } as unknown as BrewVocab;
export function loadBrewVocab(dir = CATALOG_DIR, fresh = false): { vocab: BrewVocab; error: string | null } {
  if (brewVocabCache && !fresh && dir === CATALOG_DIR) return brewVocabCache;
  let out: { vocab: BrewVocab; error: string | null };
  try {
    const p = BrewVocabSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, "brew-vocab.json"), "utf8")));
    out = p.success ? { vocab: p.data as unknown as BrewVocab, error: null } : { vocab: EMPTY_BREW_VOCAB, error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  } catch (e: any) {
    out = { vocab: EMPTY_BREW_VOCAB, error: e.message };
  }
  if (dir === CATALOG_DIR) brewVocabCache = out;
  return out;
}

/* ---------- gear care (catalog/gear-care.json) ---------- */

const careNumber = (l: { min: number; max: number }) => z.number().int("Use whole numbers for care intervals.").min(l.min).max(l.max).nullable();
/** A care interval, as Settings and a piece of gear store it (both null = off). */
export const CareIntervalSchema = z.object({ amount: careNumber(CARE_LIMITS.amount), days: careNumber(CARE_LIMITS.days) }).strict();
export const CareTaskId = z.string().regex(/^[a-z0-9-]{1,40}$/);
/** One piece of gear's own care: intervals by task id, and a label for the reminders the person named. */
export const GearCareOwnSchema = z.record(CareTaskId, CareIntervalSchema.extend({ label: z.string().trim().min(1).max(60).optional() }).strict())
  .refine((c) => Object.keys(c).length <= 20, "Up to 20 care reminders for one piece of gear.")
  .refine((c) => Object.entries(c).every(([id, v]) => !id.startsWith(OWN_TASK) || v.label), "Name each care reminder you add.");
const GearCareSchema = z.object({
  about: z.string().optional(),
  version: z.number().int().positive(),
  tasks: z.array(z.object({
    id: CareTaskId.refine((id) => !id.startsWith(OWN_TASK), "Ids starting with own- are for reminders people name themselves"), label: z.string().min(1).max(60), global: z.literal(true).optional(), type: z.enum(["grinder", "brewer", "other"]),
    categories: z.array(z.string().min(1).max(40)).min(1).optional(), unit: z.enum(["g", "brews"]),
    amount: careNumber(CARE_LIMITS.amount), days: careNumber(CARE_LIMITS.days),
    info: z.string().max(400).optional(), source: z.string().regex(/^https:\/\/\S+$/).optional(),
  }).strict().refine((t) => (t.unit === "g") === (t.type === "grinder"), "Grinders count grams, brewers count brews")),
}).refine((c) => c.tasks.every((t) => t.type === "other" ? t.amount == null : (t.categories ?? []).every((k) => (CATEGORIES as readonly string[]).includes(k))), "A task's categories are kinds of gear; an accessory's are its types, and it counts days only")
  .refine((c) => new Set(c.tasks.map((t) => t.id)).size === c.tasks.length, "Two care tasks have the same id");
let gearCareCache: { tasks: CareTask[]; error: string | null } | null = null;
export function loadGearCare(dir = CATALOG_DIR, fresh = false): { tasks: CareTask[]; error: string | null } {
  if (gearCareCache && !fresh && dir === CATALOG_DIR) return gearCareCache;
  let out: { tasks: CareTask[]; error: string | null };
  try {
    const p = GearCareSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, "gear-care.json"), "utf8")));
    out = p.success ? { tasks: p.data.tasks, error: null } : { tasks: [], error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  } catch (e: any) {
    out = { tasks: [], error: e.message };
  }
  if (dir === CATALOG_DIR) gearCareCache = out;
  return out;
}

/* ---------- Discover taste defaults (catalog/taste-defaults.json) ---------- */

const DefaultTag = z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(), label: z.string().min(1).max(80), words: z.array(z.string().min(1).max(60)).max(30).optional() });
const DefaultLists = z.object({ prefer: z.array(DefaultTag), avoid: z.array(DefaultTag), exclude: z.array(DefaultTag) });
const TasteDefaultsSchema = z.object({
  about: z.string().optional(),
  version: z.number().int().positive(),
  sections: z.object(Object.fromEntries(PREF_SECTIONS.map((s) => [s, DefaultLists])) as Record<PrefSection, typeof DefaultLists>),
});
let tasteDefaultsCache: { prefs: Prefs; error: string | null } | null = null;
/** The tags each section starts with, all switched off (ids from the label unless given). */
export function loadTasteDefaults(dir = CATALOG_DIR, fresh = false): { prefs: Prefs; error: string | null } {
  if (tasteDefaultsCache && !fresh && dir === CATALOG_DIR) return tasteDefaultsCache;
  let out: { prefs: Prefs; error: string | null };
  try {
    const p = TasteDefaultsSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, "taste-defaults.json"), "utf8")));
    if (!p.success) out = { prefs: emptyPrefs(), error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
    else {
      const prefs = emptyPrefs();
      const errors: string[] = [];
      for (const s of PREF_SECTIONS)
        for (const l of PREF_LISTS) {
          for (const t of p.data.sections[s][l]) {
            const id = t.id ?? slug(t.label);
            if (prefs[s][l].some((x) => x.id === id)) errors.push(`sections.${s}.${l}: two tags have the id "${id}"`);
            prefs[s][l].push({ id, label: t.label, on: false, ...(t.words ? { words: t.words } : {}) });
          }
        }
      out = { prefs, error: errors.join("; ") || null };
    }
  } catch (e: any) {
    out = { prefs: emptyPrefs(), error: e.message };
  }
  if (dir === CATALOG_DIR) tasteDefaultsCache = out;
  return out;
}
