// Insights → What affects your cups: the arithmetic behind the taste charts, kept pure so every rule can be tested.
//
// Rules (shared by every chart):
// - An unanswered scale is left out of that scale only, and counted — never read as the middle or as zero.
// - Each summary says how many cups it rests on and how many coffees they came from.
// - Weighting: "brew" = every cup counts once; "coffee" = each coffee's cups are averaged first, then coffees count
//   equally (20 cups at 5★ and two coffees with 2 cups at 3★ → 4.67 by brew, 3.67 by coffee). Counts always describe the
//   cups underneath. Scatters, distributions, compass counts and correlations stay per cup.
// - A coffee is its Stash bag, else its name. A cup with neither has no coffee recorded: it's never counted as a coffee
//   (`coffeesIn`, `Summary.coffees`), but by coffee it still counts once on its own (`Summary.units`), so cups from
//   different unrecorded coffees are never averaged together (owner's choice, 2026-12-15).
import { bandOrder } from "./elevation.js";
import { fold, groupText } from "./filters.js";
import { ROASTER_NOTE_INTENSITY, ROASTER_NOTE_SCALE } from "./roaster-notes.js";
import { stepWord, type SliderDef } from "./suggest.js";

export type Weighting = "brew" | "coffee";
/** What a taste chart reads from a brew. `sliders` are the viewer's own answers (the brew log already swaps in a drinker's). */
export interface TasteBrew {
  id: number;
  brewedAt: string;
  rating: number | null;
  sliders?: Record<string, number> | null;
  roasterNoteScore?: number | null;
  inventoryId?: number | null;
  coffee?: string | null;
}

/** The cup's coffee (bag, else folded name), or null when none was recorded. */
export const knownCoffee = (b: Pick<TasteBrew, "inventoryId" | "coffee">): string | null =>
  b.inventoryId != null ? `bag:${b.inventoryId}` : b.coffee?.trim() ? `name:${fold(b.coffee.trim())}` : null;
/** The unit a cup is averaged in by coffee: its coffee, or the cup itself when no coffee was recorded. */
export const coffeeKey = (b: TasteBrew): string => knownCoffee(b) ?? `cup:${b.id}`;

/** The rating or scale value; the combined roaster-note score can lie between stops. */
export function answerOf(b: TasteBrew, id: string): number | null {
  if (id === "rating") return b.rating ?? null;
  const v = id === ROASTER_NOTE_SCALE.id ? b.roasterNoteScore : b.sliders?.[id];
  return typeof v === "number" && v >= 1 && v <= 5 ? v : null;
}

/** Stop-based charts share the same buckets and use the same buckets for drill-downs. */
export function answerStop(b: TasteBrew, id: string): number | null {
  const value = answerOf(b, id);
  return value == null ? null : Math.round(value);
}

export function scaleWord(def: SliderDef, stop: number): string {
  return def.id === ROASTER_NOTE_SCALE.id ? ROASTER_NOTE_INTENSITY[stop - 1].toLowerCase() : stepWord(def, stop);
}

/** How many coffees the cups came from (cups without a recorded coffee aren't counted: see `noCoffee`). */
export const coffeesIn = (cups: Pick<TasteBrew, "inventoryId" | "coffee">[]) => new Set(cups.map(knownCoffee).filter((k) => k != null)).size;
/** Cups with no coffee recorded. */
export const noCoffee = (cups: TasteBrew[]) => cups.filter((b) => knownCoffee(b) == null).length;

const avg = (v: number[]) => (v.length ? v.reduce((a, c) => a + c, 0) / v.length : null);

/** Interpolated quantile (p in 0–1) of a list; null when empty. */
export function quantile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/** `n` cups with a value, from `coffees` recorded coffees; `units` = what the by-coffee mean averages over (coffees + cups without one). */
export interface Summary { mean: number | null; n: number; coffees: number; units: number; q1: number | null; q3: number | null }
/**
 * One value's summary over some cups: mean and interquartile range in the chosen weighting (by coffee: over each
 * coffee's own mean, so the range and the mean are in the same unit), with the cups and coffees it rests on.
 */
export function summarize<T extends TasteBrew>(cups: T[], value: (b: T) => number | null, weighting: Weighting): Summary {
  const got = cups.map((b) => ({ b, v: value(b) })).filter((x): x is { b: T; v: number } => x.v != null);
  const coffees = coffeesIn(got.map((x) => x.b)), units = new Set(got.map((x) => coffeeKey(x.b))).size;
  let values: number[];
  if (weighting === "coffee") {
    const by = new Map<string, number[]>();
    for (const x of got) by.set(coffeeKey(x.b), [...(by.get(coffeeKey(x.b)) ?? []), x.v]);
    values = [...by.values()].map((v) => avg(v)!);
  } else values = got.map((x) => x.v);
  return { mean: avg(values), n: got.length, coffees, units, q1: quantile(values, 0.25), q3: quantile(values, 0.75) };
}

/* ---------------- 1 · taste profile: two groups by rating ---------------- */

/** High-rated, for the taste profile's default comparison and the compass's "share" mode. */
export const HIGH_RATED = 4.5;
/** A taste-profile comparison needs at least this many rated cups, and at least MIN_GROUP cups on each side. */
export const MIN_RATED = 8;
export const MIN_GROUP = 3;
export type Comparison = "high-rest" | "quarters" | "high-all";
export const COMPARISONS: { id: Comparison; label: string }[] = [
  { id: "high-rest", label: `${HIGH_RATED}★ and up vs the rest` }, { id: "quarters", label: "Top quarter vs bottom quarter" }, { id: "high-all", label: `${HIGH_RATED}★ and up vs all cups` },
];
const stars = (v: number) => `${Math.round(v * 2) / 2}★`;
export interface Groups<T> { a: T[]; b: T[]; aLabel: string; bLabel: string; ok: boolean; why?: string }
/**
 * The two groups a taste-profile comparison sets side by side: `a` the better-rated, `b` what it's compared with. The
 * quarters are the rated cups' 75th / 25th percentile ratings. `ok` is false (with `why`) when there are too few rated
 * cups, a side has fewer than MIN_GROUP cups, or the ratings don't split (every cup rated alike).
 */
export function comparisonOf<T extends TasteBrew>(cups: T[], c: Comparison): Groups<T> {
  const rated = cups.filter((b) => b.rating != null);
  const none = (aLabel: string, bLabel: string, why: string): Groups<T> => ({ a: [], b: [], aLabel, bLabel, ok: false, why });
  if (c === "quarters") {
    const hi = quantile(rated.map((b) => b.rating!), 0.75), lo = quantile(rated.map((b) => b.rating!), 0.25);
    const aLabel = hi != null ? `Top quarter (${stars(hi)}+)` : "Top quarter", bLabel = lo != null ? `Bottom quarter (≤ ${stars(lo)})` : "Bottom quarter";
    if (rated.length < MIN_RATED) return none(aLabel, bLabel, `Needs ${MIN_RATED} rated cups; these have ${rated.length}.`);
    if (hi! <= lo!) return none(aLabel, bLabel, "Your ratings here are too alike to split into a top and a bottom quarter.");
    const g = { a: rated.filter((b) => b.rating! >= hi!), b: rated.filter((b) => b.rating! <= lo!), aLabel, bLabel };
    return g.a.length < MIN_GROUP || g.b.length < MIN_GROUP ? { ...g, ok: false, why: `Each side needs ${MIN_GROUP} cups.` } : { ...g, ok: true };
  }
  const aLabel = `Rated ${HIGH_RATED}★+`, bLabel = c === "high-rest" ? `Rated below ${HIGH_RATED}★` : "All cups";
  if (rated.length < MIN_RATED) return none(aLabel, bLabel, `Needs ${MIN_RATED} rated cups; these have ${rated.length}.`);
  const a = rated.filter((b) => b.rating! >= HIGH_RATED), b = c === "high-rest" ? rated.filter((x) => x.rating! < HIGH_RATED) : cups;
  if (a.length < MIN_GROUP) return { a, b, aLabel, bLabel, ok: false, why: `Fewer than ${MIN_GROUP} cups are rated ${HIGH_RATED}★ or more.` };
  if (c === "high-rest" ? b.length < MIN_GROUP : a.length === rated.length) return { a, b, aLabel, bLabel, ok: false, why: `Nearly every rated cup here is ${HIGH_RATED}★ or more, so there's little to compare with: try the quarters.` };
  return { a, b, aLabel, bLabel, ok: true };
}

/* ---------------- findings (plain sentences, no AI) ---------------- */

/** A scale difference is reported only from this big (in stops), with these many answers and coffees on each side, and in the same direction by cup and by coffee. */
export const FINDING = { diff: 0.5, cups: 10, coffees: 3, rho: 0.3, pairs: 40 };
export interface ScaleFinding { kind: "scale"; scale: string; diff: number; a: Summary; b: Summary }
export interface PairFinding { kind: "pair"; x: string; y: string; r: number; n: number }
export interface SettingFinding { kind: "setting"; setting: string; r: number; n: number; within: number | null }
export type Finding = ScaleFinding | PairFinding | SettingFinding;
/**
 * Where the better-rated group sits apart from the other on a scale. Conservative: |difference| ≥ FINDING.diff in the
 * chosen weighting, FINDING.cups answers and FINDING.coffees recorded coffees on each side, and the same sign in the
 * other weighting. Largest first, at most `max`.
 */
export function scaleFindings(g: Groups<TasteBrew>, scales: string[], weighting: Weighting, max = 3): ScaleFinding[] {
  if (!g.ok) return [];
  const other: Weighting = weighting === "coffee" ? "brew" : "coffee";
  const out: ScaleFinding[] = [];
  for (const id of scales) {
    const v = (b: TasteBrew) => answerOf(b, id);
    const a = summarize(g.a, v, weighting), b = summarize(g.b, v, weighting);
    if (a.mean == null || b.mean == null || a.n < FINDING.cups || b.n < FINDING.cups || a.coffees < FINDING.coffees || b.coffees < FINDING.coffees) continue;
    const diff = a.mean - b.mean, d2 = summarize(g.a, v, other).mean! - summarize(g.b, v, other).mean!;
    if (Math.abs(diff) >= FINDING.diff && Math.sign(diff) === Math.sign(d2)) out.push({ kind: "scale", scale: id, diff: Math.round(diff * 100) / 100, a, b });
  }
  return out.sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff)).slice(0, max);
}
/** Scale pairs that clearly go together: |ρ| ≥ FINDING.rho over FINDING.pairs+ cups. Strongest first. */
export function pairFindings(cups: TasteBrew[], scales: string[], max = 2): PairFinding[] {
  const out: PairFinding[] = [];
  for (let i = 0; i < scales.length; i++) for (let j = i + 1; j < scales.length; j++) {
    const k = spearman(cups, (b) => answerOf(b, scales[i]), (b) => answerOf(b, scales[j]));
    if (k.r != null && k.n >= FINDING.pairs && Math.abs(k.r) >= FINDING.rho) out.push({ kind: "pair", x: scales[i], y: scales[j], r: k.r, n: k.n });
  }
  return out.sort((a, b) => Math.abs(b.r) - Math.abs(a.r)).slice(0, max);
}
/**
 * Settings that go with the rating: |ρ| ≥ FINDING.rho over FINDING.pairs+ cups, and — where enough cups share a coffee to
 * tell — the same direction within coffees (against each coffee's average), so a link that is only "which coffee it
 * was" isn't reported. `within` = that within-coffee ρ (null when there weren't enough cups to tell).
 */
export function settingFindings<T extends TasteBrew>(cups: T[], settings: { id: string; cups: T[]; x: (b: T) => number | null }[], max = 3): SettingFinding[] {
  const dev = centredBy(cups, "rating");
  const out: SettingFinding[] = [];
  for (const s of settings) {
    const k = spearman(s.cups, s.x, (b) => b.rating ?? null);
    if (k.r == null || k.n < FINDING.pairs || Math.abs(k.r) < FINDING.rho) continue;
    const w = spearman(s.cups, s.x, (b) => dev.get(b.id) ?? null);
    if (w.r != null && Math.sign(w.r) !== Math.sign(k.r)) continue;
    out.push({ kind: "setting", setting: s.id, r: k.r, n: k.n, within: w.r });
  }
  return out.sort((a, b) => Math.abs(b.r) - Math.abs(a.r)).slice(0, max);
}

/** A rating axis's floor: 1★, or ½★ when a value would fall below 1 (half-star ratings go down to 0.5). */
export const ratingFloor = (values: (number | null)[]) => (values.some((v) => v != null && v < 1) ? 0.5 : 1);

/* ---------------- 2 / 3 · per stop ---------------- */

export interface Stop { stop: number; cups: TasteBrew[]; rating: Summary }
/** For one scale: the cups at each stop, and their rating summary (empty stops stay empty: mean null). */
export function stopsOf<T extends TasteBrew>(cups: T[], scale: string, weighting: Weighting): (Stop & { cups: T[] })[] {
  return [1, 2, 3, 4, 5].map((stop) => {
    const at = cups.filter((b) => answerStop(b, scale) === stop);
    return { stop, cups: at, rating: summarize(at, (b) => b.rating, weighting) };
  });
}
/** How a scale's answers spread over its five stops (per cup): counts and shares of the cups that answered it. */
export function distributionOf(cups: TasteBrew[], scale: string): { counts: number[]; n: number; unanswered: number } {
  const counts = [0, 0, 0, 0, 0];
  let n = 0;
  for (const b of cups) { const stop = answerStop(b, scale); if (stop != null) { counts[stop - 1]++; n++; } }
  return { counts, n, unanswered: cups.length - n };
}

/* ---------------- 4 / 5 / 10 · groups ---------------- */

/** Cups grouped by a value; a list value (varieties) puts the cup in each of its groups. Groups sorted by cups, most first (`band`: elevation bands low to high). */
export function groupsOf<T extends TasteBrew>(cups: T[], key: (b: T) => string | string[] | null | undefined, order?: string): { label: string; cups: T[] }[] {
  const groups = groupText(cups, key, fold).map(({ label, items }) => ({ label, cups: items }));
  if (order === "band") return groups.sort((a, b) => bandOrder(a.label) - bandOrder(b.label));
  return groups.sort((a, b) => b.cups.length - a.cups.length || a.label.localeCompare(b.label));
}

/* ---------------- 6 · settings against each coffee's average ---------------- */

/**
 * Each cup's answer minus its coffee's average answer (over the cups given), so a chart across coffees shows what moved
 * a cup within its own coffee. The baseline is the coffee's cups among those given (so it follows the filters and the
 * period). Coffees with a single answer there, and cups with no coffee recorded, are left out (they'd always read 0).
 */
export function centredBy<T extends TasteBrew>(cups: T[], id: string): Map<number, number> {
  const by = new Map<string, number[]>();
  for (const b of cups) { const k = knownCoffee(b), v = answerOf(b, id); if (k && v != null) by.set(k, [...(by.get(k) ?? []), v]); }
  const out = new Map<number, number>();
  for (const b of cups) {
    const k = knownCoffee(b), v = answerOf(b, id), all = k ? by.get(k) : undefined;
    if (v != null && all && all.length >= 2) out.set(b.id, Math.round((v - avg(all)!) * 100) / 100);
  }
  return out;
}

/* ---------------- 7 / 8 · rank correlations ---------------- */

/** Average ranks (ties share the mean of their positions), 1-based. */
export function ranks(values: number[]): number[] {
  const s = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v), r: number[] = new Array(values.length);
  for (let i = 0; i < s.length;) {
    let j = i + 1;
    while (j < s.length && s[j].v === s[i].v) j++;
    for (let k = i; k < j; k++) r[s[k].i] = (i + j + 1) / 2;
    i = j;
  }
  return r;
}
/** Below this many paired cups a correlation isn't shown: a guard against reading noise, not a significance test. */
export const MIN_PAIRS = 25;
/**
 * Spearman's rank correlation over the cups with both values (pairwise complete). null when fewer than MIN_PAIRS pairs or
 * when either side never varies.
 */
export function spearman<T>(items: T[], x: (t: T) => number | null, y: (t: T) => number | null): { r: number | null; n: number; pairs: T[] } {
  const pairs = items.filter((t) => x(t) != null && y(t) != null);
  if (pairs.length < MIN_PAIRS) return { r: null, n: pairs.length, pairs };
  const u = ranks(pairs.map((t) => x(t)!)), v = ranks(pairs.map((t) => y(t)!)), mu = avg(u)!, mv = avg(v)!;
  const su = u.reduce((a, t) => a + (t - mu) ** 2, 0), sv = v.reduce((a, t) => a + (t - mv) ** 2, 0);
  if (!su || !sv) return { r: null, n: pairs.length, pairs };
  return { r: Math.round((u.reduce((a, t, i) => a + (t - mu) * (v[i] - mv), 0) / Math.sqrt(su * sv)) * 100) / 100, n: pairs.length, pairs };
}

/* ---------------- 9 · compass grid ---------------- */

/** Rating summaries in a compass cell need at least this many cups. */
export const MIN_CELL = 5;
export interface Cell<T> { x: number; y: number; cups: T[]; rated: number; meanRating: number | null; highShare: number | null }
/** Two scales as a 5 × 5 grid of cups (per cup); rating summaries only where MIN_CELL+ cups were rated. */
export function compassGrid<T extends TasteBrew>(cups: T[], xId: string, yId: string): Cell<T>[] {
  const out: Cell<T>[] = [];
  for (let y = 5; y >= 1; y--) for (let x = 1; x <= 5; x++) {
    const at = cups.filter((b) => answerStop(b, xId) === x && answerStop(b, yId) === y), rated = at.filter((b) => b.rating != null);
    const enough = rated.length >= MIN_CELL;
    out.push({ x, y, cups: at, rated: rated.length, meanRating: enough ? avg(rated.map((b) => b.rating!)) : null,
      highShare: enough ? rated.filter((b) => b.rating! >= HIGH_RATED).length / rated.length : null });
  }
  return out;
}

/* ---------------- 11 · over time ---------------- */

export type Period = "week" | "month" | "quarter";
const pad = (n: number) => String(n).padStart(2, "0");
/** The local period a date falls in: a sortable key and a short label. Weeks start on Monday. */
export function periodOf(iso: string, p: Period): { key: string; label: string } {
  const d = new Date(iso);
  if (p === "quarter") { const q = Math.floor(d.getMonth() / 3) + 1; return { key: `${d.getFullYear()}-Q${q}`, label: `Q${q} ${d.getFullYear()}` }; }
  if (p === "month") return { key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: d.toLocaleDateString(undefined, { month: "short", year: "2-digit" }) };
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return { key: `${m.getFullYear()}-${pad(m.getMonth() + 1)}-${pad(m.getDate())}`, label: m.toLocaleDateString(undefined, { month: "short", day: "numeric" }) };
}
/** One value per period over every period from the first cup to the last (a period with no answers has mean null, never 0). */
export function overTime<T extends TasteBrew>(cups: T[], id: string, p: Period, weighting: Weighting): { key: string; label: string; cups: T[]; s: Summary }[] {
  if (!cups.length) return [];
  const sorted = [...cups].sort((a, b) => a.brewedAt.localeCompare(b.brewedAt));
  const by = new Map<string, T[]>();
  for (const b of sorted) { const k = periodOf(b.brewedAt, p).key; by.set(k, [...(by.get(k) ?? []), b]); }
  // Every period between the first and the last, so gaps show as gaps.
  const keys: { key: string; label: string }[] = [];
  const first = new Date(sorted[0].brewedAt), last = periodOf(sorted.at(-1)!.brewedAt, p).key;
  for (let d = first, guard = 0; guard < 600; guard++) {
    const k = periodOf(d.toISOString(), p);
    if (!keys.length || keys.at(-1)!.key !== k.key) keys.push(k);
    if (k.key === last) break;
    d = new Date(d.getFullYear(), d.getMonth() + (p === "week" ? 0 : p === "month" ? 1 : 3), p === "week" ? d.getDate() + 7 : 1, 12);
  }
  return keys.map((k) => { const at = by.get(k.key) ?? []; return { ...k, cups: at, s: summarize(at, (b) => answerOf(b, id), weighting) }; });
}
