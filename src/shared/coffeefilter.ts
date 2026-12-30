// Coffee filters: papers, cloths, metal discs and puck screens. (filters.ts and brewfilter.ts are the search filters.)
// Shapes are data (catalog/filter-fits.json): a filter lists the ones it fits, a brewer the ones it takes. A mismatch is
// never an error (people fold and trim papers): it only decides what's listed first.
import { basketOn, sameBasket, withBasket, type Basket, type BasketUsed } from "./basket.js";
import type { Method } from "./grind.js";
import { inUse } from "./gear.js";

export const FILTER_MATERIALS = ["paper", "cloth", "metal", "other"] as const;
export type FilterMaterial = (typeof FILTER_MATERIALS)[number];
export const MATERIAL_LABELS: Record<FilterMaterial, string> = { paper: "Paper", cloth: "Cloth", metal: "Metal", other: "Other" };
export const FILTER_COLORS = ["white", "natural"] as const;
export type FilterColor = (typeof FILTER_COLORS)[number];
export const COLOR_LABELS: Record<FilterColor, string> = { white: "White", natural: "Natural (unbleached)" };

export interface FilterShape { id: string; label: string; group: string }
/** A shape a brewer takes; `methods` when it only does for some grind categories (the Aiden's two baskets). */
export interface FilterFit { fit: string; methods?: Method[] }
export const MAX_FITS = 12;

/** Whether a filter goes in this brewer (for one grind category, when given). Null = the brewer doesn't say what it takes. */
export function filterFitsBrewer(fits: string[], brewer: { filterFits?: FilterFit[] | null }, method?: Method | null): boolean | null {
  if (!brewer.filterFits?.length) return null;
  return brewer.filterFits.some((f) => fits.includes(f.fit) && (!method || !f.methods?.length || f.methods.includes(method)));
}
/** Your brewers a filter goes in. */
export const brewersTaking = <G extends { type: string; retiredDate?: string | null; filterFits?: FilterFit[] | null }>(fits: string[], gear: G[]) =>
  gear.filter((g) => g.type === "brewer" && inUse(g) && filterFitsBrewer(fits, g) === true);

/** White or natural says how a paper was bleached: other materials have no color. */
export const colorOf = (f: { material: FilterMaterial; color?: FilterColor | null }): FilterColor | null => (f.material === "paper" ? f.color ?? null : null);
/** "White paper", "Metal". */
export const materialWords = (f: { material: FilterMaterial; color?: FilterColor | null }) =>
  colorOf(f) ? `${f.color === "white" ? "White" : "Natural"} ${MATERIAL_LABELS[f.material].toLowerCase()}` : MATERIAL_LABELS[f.material];

/* ---------- How many are left ---------- */

export const DEFAULT_FILTER_LOW = 10;
/** Reusable ones (metal, cloth) aren't used up. */
export const countable = (f: { material: string }) => f.material !== "metal" && f.material !== "cloth";
export const isLow = (f: { left?: number | null }, low: number) => f.left != null && f.left <= low;
/** "42 left"; below zero more were logged than there were, so the count is off. */
export const leftWords = (left: number) => (left > 0 ? `${left} left` : left === 0 ? "None left" : "Count may be off");

/* ---------- What a recipe asks for and a brew used ---------- */

export const FILTER_PLACES = ["bottom", "top"] as const;
export type FilterPlace = (typeof FILTER_PLACES)[number];
/** One filter in a brew: `n` of the same, and where it sits (asked only for vocab `filterPlaceMethods`). The name stays when the filter is deleted. */
export interface UsedFilter { id: number | null; name: string; n: number; place: FilterPlace | null }
/** null = not recorded; [] = brewed without one; else the filters used. Never treat null as "none". */
export type FiltersUsed = UsedFilter[] | null;
/** How many the forms offer to add. */
export const MAX_USED = 3;
/** How many lines a brew or recipe keeps (the same paper above and below another is two lines). */
export const MAX_KEPT = 9;
export const NO_FILTER = "No filter";

const nameKey = (name: string) => name.trim().toLowerCase();
/** The words for a brew without one can't be a filter's own name: the two would be counted as one. */
export const isNoFilter = (name: string) => nameKey(name) === nameKey(NO_FILTER);
/**
 * Listed from the bottom of the brewer up: what's under the coffee, then what's on top (the filter stack; owner's choice 2026-12-27).
 * The same filter twice in a row is one line with a count (anywhere in the list where a place isn't asked): the same one of yours (by id, never by name: two can share one), or the
 * same name when neither is linked. "No filter" is an answer, not a filter's name.
 */
export function tidyFilters(list: readonly UsedFilter[]): UsedFilter[] {
  const out: UsedFilter[] = [];
  for (const f of [...list.filter((x) => x.place !== "top"), ...list.filter((x) => x.place === "top")]) {
    if (!f.name.trim() || isNoFilter(f.name)) continue;
    const id = f.id ?? null, same = (f.place ? out.slice(-1) : out).find((x) => (id != null ? x.id === id : x.id == null && nameKey(x.name) === nameKey(f.name)) && x.place === (f.place ?? null));
    if (same) same.n = Math.min(9, same.n + f.n); else out.push({ id: f.id ?? null, name: f.name.trim(), n: Math.max(1, Math.min(9, Math.round(f.n) || 1)), place: f.place ?? null });
  }
  return out.slice(0, MAX_KEPT);
}
/** The stored column (JSON text) or an already parsed list; anything else counts as not recorded. */
export function readFilters(raw: unknown): FiltersUsed {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  if (!Array.isArray(v)) return null;
  return tidyFilters(v.filter((x) => x && typeof x.name === "string").map((x) => ({
    id: Number.isInteger(x.id) ? x.id : null, name: x.name, n: Number(x.n) || 1, place: (FILTER_PLACES as readonly unknown[]).includes(x.place) ? x.place : null })));
}
/** Each filter's name once ("No filter" for a brew without one); null when not recorded. Facets and groups read this. */
export const filterNames = (raw: unknown): string[] | null => {
  const l = readFilters(raw);
  // Two whose names differ only in capitals are one group, so a brew with both counts once.
  return l && (l.length ? [...new Map(l.map((f) => [nameKey(f.name), f.name] as const).reverse()).values()].reverse() : [NO_FILTER]);
};
/** "Hario V60 02", "2 × Paper disc, Puck screen (top)" (under the coffee goes without saying), "No filter"; null when not recorded. */
export const filtersWords = (raw: unknown): string | null => {
  const l = readFilters(raw);
  return l && (l.map((f) => `${f.n > 1 ? `${f.n} × ` : ""}${f.name}${f.place === "top" ? " (top)" : ""}`).join(", ") || NO_FILTER);
};
/** Equal for the same filters in the same stack (in any order where a place isn't asked); null when not recorded. By name: a rename reaches every brew, and a deleted filter keeps its name. */
export const filtersKey = (raw: unknown): string | null => {
  const l = readFilters(raw);
  if (!l) return null;
  const keys = l.map((f) => `${nameKey(f.name)}|${f.n}|${f.place === "top" ? "top" : ""}`);
  return JSON.stringify(l.some((f) => f.place) ? keys : keys.sort());
};
/** Whether two brews used the same filters as far as both say: one that isn't recorded counts as the same, so earlier brews stay comparable. */
export const sameFilters = (a: unknown, b: unknown): boolean => {
  const x = filtersKey(a), y = filtersKey(b);
  return x == null || y == null || x === y;
};

/** The words that decide how the filter field behaves (catalog/brew-vocab.json). */
export interface FilterVocab { filterPlaceMethods?: Method[]; filterNoMethods?: Method[]; filterBuiltInMethods?: Method[] }
export const asksPlace = (method: string | null | undefined, v: FilterVocab | null | undefined) => (v?.filterPlaceMethods ?? []).includes(method as Method);
/** Where a filter sits: under the coffee unless said otherwise (owner's choice 2026-12-27); null for a method that doesn't ask. */
export const placeFor = (method: string | null | undefined, v: FilterVocab | null | undefined, place: FilterPlace | null | undefined): FilterPlace | null => (asksPlace(method, v) ? place ?? "bottom" : null);
/** hidden: brewed without one (Turkish). quiet: the brewer usually has its own filter, so the field waits behind "Add a filter". */
export function filterField(method: string | null | undefined, brewer: { filterFits?: FilterFit[] | null } | null | undefined, v: FilterVocab | null | undefined): "hidden" | "quiet" | "shown" {
  if ((v?.filterNoMethods ?? []).includes(method as Method)) return "hidden";
  return (v?.filterBuiltInMethods ?? []).includes(method as Method) && !brewer?.filterFits?.length ? "quiet" : "shown";
}

type TakesFilters = { filterFits?: FilterFit[] | null; baskets?: Basket[] | null };
/** Any of these goes in the brewer, but not in this basket (`used`; one listed without any takes none) or for this grind category: another basket's. */
export const otherBasketOnly = (l: FiltersUsed | undefined, mine: readonly { id: number; fits: string[] }[], brewer: TakesFilters | null, method: Method | null, used?: BasketUsed): boolean =>
  Boolean(brewer && (method || used) && l?.some((f) => { const own = mine.find((m) => m.id === f.id); return own && filterFitsBrewer(own.fits, brewer) === true && (basketOn(brewer.baskets, used)?.fits?.length === 0 || filterFitsBrewer(own.fits, withBasket(brewer, used)!, method) === false); }));

export interface FilterStart { filters: FiltersUsed; why: "recipe" | "last" | "only" | null }
/**
 * What Brew setup starts with: the recipe's (or the re-brewed cup's), else the last used with this brewer and grind category (one that only goes in its other basket is passed over), else the only
 * one of yours that fits. Brewed in the other basket than planned (`planMethod`), a filter that only goes in that one stays behind. A filter you no longer have (or can't see) is never filled in.
 */
export function startFilters(o: {
  plan: FiltersUsed | undefined; brews: readonly { brewerId: string | null; method?: string | null; brewedAt: string; filters?: FiltersUsed }[];
  mine: readonly { id: number; name: string; fits: string[] }[]; brewer: ({ id: string } & TakesFilters) | null; /** The basket it brews in, and the one planned. */ basket?: BasketUsed; planBasket?: BasketUsed; method: Method | null; planMethod?: Method | null; vocab: FilterVocab | null | undefined;
}): FilterStart {
  const usable = (l: FiltersUsed | undefined): l is UsedFilter[] => l != null && l.every((f) => f.id != null && o.mine.some((m) => m.id === f.id));
  const here = (l: UsedFilter[]) => tidyFilters(l.map((f) => ({ ...f, place: placeFor(o.method, o.vocab, f.place) })));
  const brewer = withBasket(o.brewer, o.basket), field = filterField(o.method, brewer, o.vocab);
  if (field === "hidden") return { filters: null, why: null };
  const moved = ((o.planMethod !== undefined && o.planMethod !== o.method) || (o.basket != null && o.planBasket != null && !sameBasket(o.basket, o.planBasket))) && otherBasketOnly(o.plan, o.mine, o.brewer, o.method, o.basket);
  if (usable(o.plan) && !moved) return { filters: here(o.plan), why: "recipe" };
  if (!o.brewer) return { filters: null, why: null };
  const last = o.brews.filter((b) => b.brewerId === o.brewer!.id && (b.method ?? null) === o.method && b.filters != null && !otherBasketOnly(b.filters, o.mine, o.brewer, o.method, o.basket))
    .reduce<{ brewedAt: string; filters?: FiltersUsed } | null>((m, b) => (!m || b.brewedAt > m.brewedAt ? b : m), null);
  if (usable(last?.filters)) return { filters: here(last!.filters!), why: "last" };
  const fit = field === "shown" && !(o.vocab?.filterBuiltInMethods ?? []).includes(o.method as Method) ? o.mine.filter((f) => filterFitsBrewer(f.fits, brewer!, o.method) === true) : [];
  return fit.length === 1 ? { filters: [{ id: fit[0].id, name: fit[0].name, n: 1, place: placeFor(o.method, o.vocab, null) }], why: "only" } : { filters: null, why: null };
}
