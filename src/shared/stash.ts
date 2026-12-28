// Stash sorting, search and filters (pure functions, shared so they can be unit-tested).
export { varietiesOf } from "./composition.js";
import { DEFAULT_CURRENCY, fmtMoney } from "./money.js";
import { elevationMid, inUnit } from "./elevation.js";
import { bagVarieties, blendOrSingle, elevationBandsOf, originsOf, processesOf, speciesOf, varietiesOf, type Component } from "./composition.js";
import { fold, ratingValue, type DateDef, type FacetDef } from "./filters.js";
import { decafWords, type Decaffeination } from "./decaffeination.js";
import { preGroundWords } from "./grindsize.js";

export interface SortableBag {
  id: number;
  name: string;
  roaster: string | null;
  origin: string | null;
  processMethod: string | null;
  decaffeination?: Decaffeination | null;
  preGround?: boolean;
  grindSize?: string | null;
  /** Free text (optional so older callers and tests needn't pass them). */
  variety?: string | null;
  producer?: string | null;
  elevationLow?: number | null;
  elevationHigh?: number | null;
  elevationBands?: string[];
  species?: string | null;
  components?: Component[] | null;
  roastLevel: string | null;
  notes: string | null;
  roastDate: string | null;
  purchaseDate: string | null;
  openedDate: string | null;
  finishedDate: string | null;
  /** When the bag was added to Brewlab (ISO timestamp). */
  createdAt?: string | null;
  rating: number | null;
  price: number | null;
  remainingG: number | null;
  status: string;
  tastingNotes?: string[];
  /** When the bag was last brewed (the latest `brewedAt` in the viewer's log); filled in by the Stash, not stored. */
  lastBrewed?: string | null;
}

export const BAG_SORTS = {
  status: { label: "Default (open, then unopened)", kind: "status", dir: "asc" },
  name: { label: "Name", kind: "text", dir: "asc" },
  roaster: { label: "Roaster", kind: "text", dir: "asc" },
  origin: { label: "Origin", kind: "text", dir: "asc" },
  processMethod: { label: "Process", kind: "text", dir: "asc" },
  roastDate: { label: "Roast date", kind: "date", dir: "desc" },
  purchaseDate: { label: "Purchase date", kind: "date", dir: "desc" },
  createdAt: { label: "Date added", kind: "date", dir: "desc" },
  openedDate: { label: "Opened date", kind: "date", dir: "desc" },
  finishedDate: { label: "Finished date", kind: "date", dir: "desc" },
  lastBrewed: { label: "Last brewed", kind: "date", dir: "desc" },
  rating: { label: "Rating", kind: "number", dir: "desc" },
  price: { label: "Price", kind: "number", dir: "asc" },
  // The middle of a range; a blend's own elevation spans its components (summaryOf), so its middle.
  elevation: { label: "Elevation", kind: "number", dir: "desc" },
  remainingG: { label: "Coffee left", kind: "number", dir: "desc" },
} as const;
export type BagSort = keyof typeof BAG_SORTS;
export type SortDir = "asc" | "desc";

export { fold } from "./filters.js";

const STATUS_RANK: Record<string, number> = { open: 0, unopened: 1, finished: 2 };

/**
 * Sort bags by a field in either direction. Bags missing that value always go last, whatever
 * the direction. Ties fall back to the Stash's own order (open first, most recent first).
 */
export function sortBags<T extends SortableBag>(bags: T[], by: BagSort, dir: SortDir): T[] {
  const sign = dir === "asc" ? 1 : -1;
  const recent = (b: T) => b.openedDate ?? b.purchaseDate ?? "";
  const natural = (a: T, b: T) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || recent(b).localeCompare(recent(a)) || b.id - a.id;
  const kind = BAG_SORTS[by].kind;
  return [...bags].sort((a, b) => {
    if (kind === "status") return sign * natural(a, b) || 0;
    const va = (by === "elevation" ? elevationMid(a) : (a as any)[by]) as string | number | null;
    const vb = (by === "elevation" ? elevationMid(b) : (b as any)[by]) as string | number | null;
    const ma = va == null || va === "", mb = vb == null || vb === "";
    if (ma || mb) return ma && mb ? natural(a, b) : ma ? 1 : -1;
    const c = kind === "text" ? fold(String(va)).localeCompare(fold(String(vb))) : kind === "number" ? Number(va) - Number(vb) : String(va).localeCompare(String(vb));
    return sign * c || natural(a, b);
  });
}

/**
 * Every word must match somewhere: name, roaster, origin, process, variety, producer, roast level, notes, elevation (m or ft, or its band), any date
 * (2026-11-04, "Nov 4, 2026", "november"), the rating ("4", "4★", "4 stars") or the price ("18", "$18").
 */
/** A bag's elevations as search words: each end in metres and in feet, with and without the thousands comma ("1900 1,900 6234 6,234"). */
function elevationWords(b: SortableBag): string[] {
  const ends = [b.elevationLow, b.elevationHigh, ...(b.components ?? []).flatMap((c) => [c.elevationLow, c.elevationHigh])].filter((x): x is number => x != null);
  return ends.flatMap((m) => [inUnit(m, "m"), inUnit(m, "ft")]).flatMap((n) => [String(n), n.toLocaleString("en-US")]);
}

export function bagMatches(b: SortableBag, query: string, fmtDate: (d: string) => string = (d) => d, currency = DEFAULT_CURRENCY): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const dates = [b.roastDate, b.purchaseDate, b.openedDate, b.finishedDate].filter(Boolean) as string[];
  const monthNames = dates.map((d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long" }));
  const hay = fold([
    b.name, b.roaster, b.origin, b.processMethod, decafWords(b.decaffeination), preGroundWords(b), b.variety, b.producer, b.species, b.roastLevel, b.notes, ...(b.tastingNotes ?? []),
    ...(b.components ?? []).flatMap((c) => [c.name, c.origin, c.processMethod, decafWords(c.decaffeination), c.variety, c.species, c.producer]), (b.components?.length ?? 0) >= 2 ? "blend" : "",
    ...dates, ...dates.map(fmtDate), ...monthNames,
    ...elevationWords(b), ...((b as { elevationBands?: string[] }).elevationBands ?? []),
    b.rating != null ? `${b.rating} ${b.rating}★ ${b.rating} stars` : "",
    b.price != null ? `${b.price} ${fmtMoney(b.price, currency, { whole: true })} ${fmtMoney(b.price, currency)}` : "",
  ].filter(Boolean).join(" \u0000 "));
  return words.every((w) => hay.includes(w));
}

/* ---------- roast levels and their rest / peak window (data + a setting) ---------- */

/** One roast level from catalog/coffee-vocab.json: rest = days to rest, peakEnd = last day at its best. */
export interface RoastLevelDef { id: string; label: string; aliases: string[]; rest: number; peakEnd: number; /** % of the method's grind range (negative = finer). */ grindShift?: number }
export interface RestWindow { rest: number; peakEnd: number }
export interface FrozenPeriod { from: string; to: string | null }
/** Frozen intervals are elapsed instants; roast dates denote local calendar days. */
/**
 * An instant as local wall-clock milliseconds: differences between two of these count calendar days, so a span across a
 * daylight-saving change isn't an hour long or short (otherwise day 45 read as day 46 in the last hour of the evening).
 */
export const wallMs = (ms: number) => ms - new Date(ms).getTimezoneOffset() * 60_000;

export function freshnessAge(roastDate: string | null | undefined, periods: FrozenPeriod[] = [], now = new Date()): { chronological: number | null; effective: number | null; frozenDays: number; frozen: boolean } {
  // A roast has a calendar date, not a time zone: its age is counted in local calendar days, like days open (coffee.ts).
  // (It used to be anchored to the first freeze's fixed offset, which put the two counts a day apart across a clock change.)
  // Two clocks, kept apart: the age is calendar days (wall time, so a daylight-saving change doesn't make a day 23 or 25
  // hours), and time in the freezer is how long it really was there (instants), clipped to roast → now.
  const nowMs = now.getTime(), startMs = roastDate ? new Date(`${roastDate}T00:00:00`).getTime() : NaN;
  const at = wallMs(nowMs), start = wallMs(startMs);
  let frozenMs = 0;
  for (const p of periods) {
    const a = Date.parse(p.from), b = p.to ? Date.parse(p.to) : nowMs;
    if (Number.isFinite(a) && Number.isFinite(b)) frozenMs += Math.max(0, Math.min(b, nowMs) - Math.max(a, Number.isFinite(startMs) ? startMs : a));
  }
  const chronological = Number.isFinite(start) && at >= start ? (at - start) / 86400000 : null;
  return { chronological, effective: chronological == null ? null : Math.max(0, chronological - frozenMs / 86400000), frozenDays: frozenMs / 86400000, frozen: periods.some((p) => Date.parse(p.from) <= nowMs && (!p.to || Date.parse(p.to) > nowMs)) };
}

export function validateFrozenPeriods(periods: FrozenPeriod[], roastDate?: string | null, now = Date.now()): string | null {
  let previousEnd = -Infinity;
  for (const p of periods) {
    const start = Date.parse(p.from), end = p.to ? Date.parse(p.to) : Infinity;
    if (!Number.isFinite(start) || (p.to && !Number.isFinite(end))) return "Enter valid freeze and thaw dates.";
    if (start > now || (p.to && end > now)) return "Freeze and thaw dates can't be in the future.";
    if (roastDate && p.from.slice(0, 10) < roastDate) return "A freeze date can't be before the roast date.";
    if (start < previousEnd || end <= start) return "Freeze periods must be ordered, not overlap, and thaw after freezing.";
    previousEnd = end;
  }
  return null;
}
/** Your own windows (More → Rest and peak window), by roast level id; missing ones use the data's. */
export type RestOverrides = Record<string, RestWindow>;

const squash = (s: string) => fold(s).replace(/[-_/]+/g, " ").replace(/\s+roast(ed)?$/, "").replace(/\s+/g, " ").trim();

/** The roast level a bag's text names exactly ("light-medium" → Medium-light), or null. */
export function roastLevelOf(text: string | null | undefined, levels: RoastLevelDef[]): RoastLevelDef | null {
  const t = squash(text ?? "");
  if (!t) return null;
  return levels.find((l) => squash(l.label) === t || l.aliases.some((a) => squash(a) === t)) ?? null;
}
/** Free text that isn't an exact level still gets a window: dark → Dark, light → Light, else Medium. */
export function nearestRoastLevel(text: string | null | undefined, levels: RoastLevelDef[]): RoastLevelDef | null {
  const exact = roastLevelOf(text, levels);
  if (exact) return exact;
  const t = squash(text ?? "");
  const id = /dark/.test(t) ? "dark" : /light/.test(t) ? "light" : "medium";
  return levels.find((l) => l.id === id) ?? null;
}

export function restWindowFor(text: string | null | undefined, levels: RoastLevelDef[], overrides: RestOverrides = {}): (RestWindow & { level: RoastLevelDef }) | null {
  const level = nearestRoastLevel(text, levels);
  if (!level) return null;
  const o = overrides[level.id];
  return { level, rest: o?.rest ?? level.rest, peakEnd: o?.peakEnd ?? level.peakEnd };
}

/** `text` is the full sentence; `short` is the pill (the day count is beside it on the card). */
export function freshnessNote(daysOffRoast: number | null, roastLevel: string | null | undefined, levels: RoastLevelDef[], overrides: RestOverrides = {}, bagWindow?: RestWindow | null): { text: string; short: string; tone: "info" | "ok" | "warn" } | null {
  const d = daysOffRoast;
  const w = restWindowFor(roastLevel, levels, overrides);
  if (d == null || d < 0 || !w) return null;
  const window = bagWindow ?? w;
  const which = roastLevel?.trim() ? ` for a ${w.level.label.toLowerCase()} roast` : "";
  if (d < window.rest) return { text: `Day ${d} off roast — resting; usually best from about day ${window.rest}${which}`, short: `Resting · best from day ${window.rest}`, tone: "info" };
  if (d <= window.peakEnd) return { text: `Day ${d} off roast — in its peak window${which}`, short: "Peak window", tone: "ok" };
  return { text: `Day ${d} off roast — past the usual peak window${which} (day ${window.peakEnd})`, short: `Past peak · day ${window.peakEnd}`, tone: "warn" };
}

/** Research sometimes fills a field with "Not stated on the product page", "Unknown", "N/A" …: that's no value.
 *  Returns the trimmed text, or null for those (used by Discover's pick card and Add to inventory). */
const UNSTATED = /^\s*(not\b|unknown|unspecified|n\/?a\b|none\b|—|-|\?)/i;
export function statedText(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t && !UNSTATED.test(t) ? t : null;
}


/** Split "strawberry, citrus · milk chocolate and honey" into tags. */
export function splitTags(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const t of (text ?? "").split(/,|;|·|\/|\band\b|&|\n/i)) {
    const tag = t.trim().replace(/\.$/, "").toLowerCase();
    if (tag && tag.length <= 60 && !out.includes(tag)) out.push(tag);
  }
  return out.slice(0, 40);
}

/* ------------------------------ Stash / Archive filters (on the shared facet engine) ------------------------------ */

/** Where a bag is in its roast level's rest window today: resting, peak, past — null without a roast date. */
export type RestState = "resting" | "peak" | "past";
export function restState(roastDate: string | null | undefined, roastLevel: string | null | undefined, today: string, levels: RoastLevelDef[], overrides: RestOverrides = {}, periods: FrozenPeriod[] = [], bagWindow?: RestWindow | null): RestState | null {
  const w = bagWindow ?? restWindowFor(roastLevel, levels, overrides);
  if (!roastDate || !w) return null;
  const now = new Date();
  const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const d = periods.length ? Math.floor(freshnessAge(roastDate, periods, today === localToday ? now : new Date(today + "T12:00:00")).effective ?? -1) : Math.round((Date.parse(today + "T12:00:00") - Date.parse(roastDate + "T12:00:00")) / 86_400_000);
  if (d < 0) return null;
  return d < w.rest ? "resting" : d <= w.peakEnd ? "peak" : "past";
}
export const REST_STATE_LABELS: Record<RestState, string> = { resting: "Resting", peak: "Peak window", past: "Past peak" };

/** A bag as the filters see it: `rest` is filled in by the caller (it depends on today and your settings). */
export type FilterableBag = SortableBag & { rest?: RestState | null; frozenPeriods?: FrozenPeriod[] };
const STATUS_LABELS: Record<string, string> = { open: "Open", unopened: "Unopened", finished: "Finished" };

export const BAG_FACETS: readonly FacetDef<FilterableBag>[] = [
  { id: "status", label: "Status", get: (b) => [STATUS_LABELS[b.status] ?? b.status, ...(freshnessAge(b.roastDate, b.frozenPeriods).frozen ? ["Frozen"] : [])] },
  { id: "rest", label: "Rest window", get: (b) => (b.rest ? REST_STATE_LABELS[b.rest] : null) },
  { id: "roaster", label: "Roaster", get: (b) => b.roaster },
  // A blend counts under each of its components' origins, processes, varieties and species (src/shared/composition.ts).
  { id: "origin", label: "Origin", get: (b) => originsOf(b) },
  { id: "blend", label: "Blend", get: (b) => blendOrSingle(b) },
  { id: "roastLevel", label: "Roast level", get: (b) => b.roastLevel },
  { id: "process", label: "Process", get: (b) => processesOf(b) },
  { id: "species", label: "Species", get: (b) => speciesOf(b) },
  { id: "variety", label: "Variety", get: (b) => bagVarieties(b) },
  { id: "elevation", label: "Elevation", get: (b) => elevationBandsOf(b), order: "band" },
  // Shown once there's a pre-ground bag (a filter with one value isn't).
  { id: "ground", label: "Beans or ground", get: (b) => preGroundWords(b) ?? "Whole bean" },
  { id: "notes", label: "Tasting notes", get: (b) => b.tastingNotes ?? [] },
  { id: "rating", label: "Rating", get: (b) => ratingValue(b.rating), order: "number" },
];
export const BAG_DATES: readonly DateDef<FilterableBag>[] = [
  { id: "roasted", label: "Roasted", get: (b) => b.roastDate },
  { id: "bought", label: "Bought", get: (b) => b.purchaseDate },
  { id: "opened", label: "Opened", get: (b) => b.openedDate },
  { id: "finished", label: "Finished", get: (b) => b.finishedDate },
];
