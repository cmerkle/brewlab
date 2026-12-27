// What your own brews say about coffee filters and time: how long the last pour took to run through, and which filter ran faster when
// everything else was alike. Never a maker's claim, and never two cups that differ in more than the filter.
import { filterFitsBrewer, filtersKey, filtersWords, type FilterFit, type FiltersUsed } from "./coffeefilter.js";
import { dialToValue, effectiveRanges, type GrinderLike, type Method } from "./grind.js";
import type { AdviceChange } from "./suggest.js";
import { quantile } from "./taste.js";
import { lastPourGroup, type Timeline } from "./timeline.js";

export interface TimedBrew {
  id: number; brewedAt: string; recipeId: number | null; recipeName?: string | null; inventoryId?: number | null;
  brewerId: string | null; grinderId: string | null; method?: string | null; doseG: number | null;
  grindSetting: number | null; preGround?: boolean | number | null; grindSize?: string | null; grindTimeSec?: number | null;
  filters?: FiltersUsed; totalTimeSec?: number | null; timeline?: Timeline | null; rating?: number | null;
}
type Conditions = Omit<TimedBrew, "id" | "brewedAt">;

/** Cups a side before Brew setup or For next time says anything about a filter's time, and before Insights lists it as a finding. */
export const MIN_TIMED = 3;
export const FILTER_FINDING = { cups: 5, rating: 0.5 };
/** A difference smaller than this (seconds, and % of the slower time) is "about the same". */
export const TIME_DIFF = { sec: 10, pct: 5 };
/** Cups alike: the coffee within this % of each other. */
const DOSE_PCT = 10;

export const brewSec = (b: Pick<TimedBrew, "totalTimeSec" | "timeline">): number | null => b.totalTimeSec ?? b.timeline?.finishSec ?? null;
/** "Last pour to finish": from the start of the last pour to the end, so the pour itself is in it. Only as the timer measured it, never typed in. */
export function drawdownSec(b: Pick<TimedBrew, "timeline">): number | null {
  const tl = b.timeline;
  if (!tl || tl.entered || tl.finishSec == null) return null;
  const last = lastPourGroup(tl);
  const sec = last.length ? tl.finishSec - tl.steps[last[0]].startSec : 0;
  return sec > 0 ? sec : null;
}

const near = (a: number | null | undefined, b: number | null | undefined, pct: number) => (a == null || b == null ? a == b : Math.abs(a - b) <= (Math.max(a, b) * pct) / 100 + 1e-9);
const stepOf = (g: GrinderLike | null) => { const r = g && effectiveRanges(g); return r?.notation === "thirds" ? 1 / 3 : r?.step ?? 0.01; };
/** The same recipe on the same gear, whatever the grind and filter. */
const sameGear = (a: Conditions, b: Conditions) => a.recipeId != null && a.recipeId === b.recipeId && a.brewerId === b.brewerId && a.grinderId === b.grinderId
  && (a.method ?? null) === (b.method ?? null) && Boolean(a.preGround) === Boolean(b.preGround) && (a.grindSize ?? null) === (b.grindSize ?? null);
/** Alike but for the filter: that, the grind within one step of the dial (a blade grinder: how long it ran), and about the same dose. */
export function alike(a: Conditions, b: Conditions, grinder: GrinderLike | null): boolean {
  if (!sameGear(a, b) || !near(a.doseG, b.doseG, DOSE_PCT) || !near(a.grindTimeSec, b.grindTimeSec, DOSE_PCT)) return false;
  if (a.grindSetting == null || b.grindSetting == null) return a.grindSetting == null && b.grindSetting == null;
  const v = (n: number) => (grinder ? dialToValue(grinder, n) : n);
  return Math.abs(v(a.grindSetting) - v(b.grindSetting)) <= stepOf(grinder) + 1e-6;
}

const median = (xs: number[]) => quantile(xs, 0.5)!;
export const clearlyApart = (a: number, b: number) => Math.abs(a - b) >= Math.max(TIME_DIFF.sec, (Math.max(a, b) * TIME_DIFF.pct) / 100);
/** "0:30", to the nearest 5 seconds. */
export const roundTime = (sec: number) => { const s = Math.round(Math.abs(sec) / 5) * 5; return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

export interface FilterTimes { withSec: number; withoutSec: number; n: number; than: number }
/** Your timed cups like `now` with one filter against another; null until both have `min` cups. */
export function filterTimes(brews: readonly TimedBrew[], now: Conditions, filter: FiltersUsed, than: FiltersUsed, grinder: GrinderLike | null, min = MIN_TIMED): FilterTimes | null {
  const a = filtersKey(filter), b = filtersKey(than);
  if (a == null || b == null || a === b) return null;
  const like = brews.filter((x) => brewSec(x) != null && alike(x, now, grinder));
  const secs = (key: string) => like.filter((x) => filtersKey(x.filters) === key).map((x) => brewSec(x)!);
  const mine = secs(a), other = secs(b);
  return mine.length < min || other.length < min ? null : { withSec: median(mine), withoutSec: median(other), n: mine.length, than: other.length };
}

/** Brew setup, with another filter than the recipe's: what your own brews of it did. Says it; changes nothing. */
export function filterTimeLine(brews: readonly TimedBrew[], now: Conditions, recipeFilters: FiltersUsed | undefined, grinder: GrinderLike | null): string | null {
  const t = filterTimes(brews, now, now.filters ?? null, recipeFilters ?? null, grinder);
  if (!t) return null;
  const by = t.withSec - t.withoutSec, it = now.filters?.length ? "with it" : "without a filter";
  return clearlyApart(t.withSec, t.withoutSec) ? `Your brews of this recipe finished about ${roundTime(by)} ${by < 0 ? "sooner" : "later"} ${it}.` : `Your brews of this recipe took about as long ${it}.`;
}

/** Whether a coarser grind was already tried for this coffee: an earlier cup like it was ground finer. A coffee bought ground can't be. */
function grindTried(b: TimedBrew, brews: readonly TimedBrew[], grinder: GrinderLike | null): boolean {
  if (b.preGround) return true;
  const before = brews.filter((x) => x.id !== b.id && x.brewedAt <= b.brewedAt && sameGear(x, b) && (x.inventoryId ?? null) === (b.inventoryId ?? null) && filtersKey(x.filters) === filtersKey(b.filters));
  if (b.grindTimeSec != null) return before.some((x) => x.grindTimeSec != null && x.grindTimeSec > b.grindTimeSec!);
  if (b.grindSetting == null || !grinder) return false;
  const finer = effectiveRanges(grinder)?.direction === "finer-up" ? 1 : -1, v = dialToValue(grinder, b.grindSetting);
  return before.some((x) => x.grindSetting != null && (dialToValue(grinder, x.grindSetting) - v) * finer > 1e-6);
}

/**
 * For a brew that ran slow or clogged (the caller's to say) after a coarser grind was tried: one of your filters that fits the brewer and ran
 * clearly faster in your own brews like this one. Null when nothing qualifies.
 */
export function filterTrial(b: TimedBrew, brews: readonly TimedBrew[], mine: readonly { id: number; name: string; fits: string[]; left?: number | null }[],
  brewer: { filterFits?: FilterFit[] | null } | null, grinder: GrinderLike | null): AdviceChange | null {
  const now = b.filters?.length === 1 && b.filters[0].n === 1 ? b.filters[0] : null;
  if (!now || !brewer || !grindTried(b, brews, grinder)) return null;
  let best: { t: FilterTimes; filters: FiltersUsed; name: string } | null = null;
  for (const f of mine) {
    if (f.id === now.id || (f.left != null && f.left <= 0) || filterFitsBrewer(f.fits, brewer, (b.method ?? null) as Method | null) !== true) continue;
    const filters: FiltersUsed = [{ id: f.id, name: f.name, n: 1, place: now.place }];
    const t = filterTimes(brews, b, filters, b.filters!, grinder);
    if (t && t.withSec < t.withoutSec && clearlyApart(t.withSec, t.withoutSec) && (!best || t.withSec < best.t.withSec)) best = { t, filters, name: f.name };
  }
  return best && { kind: "filter", from: null, to: null, filters: best.filters, fromFilters: b.filters, text: "Use another filter",
    why: `Your brews like this one finished about ${roundTime(best.t.withSec - best.t.withoutSec)} sooner with ${best.name} (${best.t.n} cups) than with ${now.name} (${best.t.than} cups).` };
}

/** The filter a brew used is the one a suggestion names (by id, so a rename doesn't matter; by name when it isn't one of yours any more). */
export const usedFilter = (used: FiltersUsed | undefined, asked: FiltersUsed | undefined): boolean =>
  used != null && asked != null && used.length === asked.length && used.every((f, i) => f.n === asked[i].n && (f.place ?? null) === (asked[i].place ?? null)
    && (f.id != null && asked[i].id != null ? f.id === asked[i].id : f.name === asked[i].name));

export interface FilterFinding<T> { recipe: string | null; a: string; b: string; aCups: T[]; bCups: T[]; /** b's time less a's (a ran faster). */ sec: number | null; /** b's rating less a's. */ rating: number | null }
/** Two filters compared only over matched cups (each has one of the other's that is alike, with a time for the times and a rating for the ratings), `FILTER_FINDING.cups`+ a side; the most cups first. */
export function filterFindings<T extends TimedBrew>(cups: readonly T[], gear: readonly GrinderLike[], max = 2): FilterFinding<T>[] {
  const out: FilterFinding<T>[] = [];
  const recipes = new Map<number, T[]>();
  for (const c of cups) if (c.recipeId != null && filtersKey(c.filters) != null) recipes.set(c.recipeId, [...(recipes.get(c.recipeId) ?? []), c]);
  for (const all of recipes.values()) {
    const keys = [...new Set(all.map((c) => filtersKey(c.filters)!))].sort();
    const at = (c: T) => gear.find((g) => g.id === c.grinderId) ?? null;
    keys.forEach((ka, i) => keys.slice(i + 1).forEach((kb) => {
      const as = all.filter((c) => filtersKey(c.filters) === ka), bs = all.filter((c) => filtersKey(c.filters) === kb);
      // A cup that wasn't timed (or rated) can't stand in for one that was: each comparison matches the cups that have its number.
      const matched = (num: (c: T) => number | null | undefined) => {
        const x = as.filter((c) => num(c) != null), y = bs.filter((c) => num(c) != null);
        const l = [x.filter((c) => y.some((o) => alike(c, o, at(c)))), y.filter((c) => x.some((o) => alike(c, o, at(c))))];
        return { l, ns: l.map((s) => s.map((c) => num(c)!)), enough: l.every((s) => s.length >= FILTER_FINDING.cups) };
      };
      const timed = matched(brewSec), rated = matched((c) => c.rating);
      const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
      let sec = timed.enough && clearlyApart(median(timed.ns[0]), median(timed.ns[1])) ? median(timed.ns[1]) - median(timed.ns[0]) : null;
      let rating = rated.enough && Math.abs(mean(rated.ns[1]) - mean(rated.ns[0])) >= FILTER_FINDING.rating ? mean(rated.ns[1]) - mean(rated.ns[0]) : null;
      if (sec == null && rating == null) return;
      // The cups behind what's said.
      let [a, b] = [0, 1].map((i) => [as, bs][i].filter((c) => (sec != null && timed.l[i].includes(c)) || (rating != null && rated.l[i].includes(c))));
      // The faster one is named first (without a time difference, the better rated).
      if (sec != null ? sec < 0 : rating! > 0) { [a, b] = [b, a]; sec = sec == null ? null : -sec; rating = rating == null ? null : -rating; }
      out.push({ recipe: a[0].recipeName ?? null, a: filtersWords(a[0].filters)!, b: filtersWords(b[0].filters)!, aCups: a, bCups: b, sec, rating });
    }));
  }
  return out.sort((x, y) => y.aCups.length + y.bCups.length - x.aCups.length - x.bCups.length).slice(0, max);
}

export interface FilterTimeRow<T> { key: string; label: string; cups: T[]; median: number; q1: number; q3: number }
/** Each filter's (or pair's) times: median and middle half, the quickest first. Two filters in one cup are their own row: its time says nothing about either. */
export function filterTimeRows<T extends TimedBrew>(cups: readonly T[], sec: (b: T) => number | null): FilterTimeRow<T>[] {
  const by = new Map<string, T[]>();
  for (const c of cups) { const k = filtersKey(c.filters); if (k != null && sec(c) != null) by.set(k, [...(by.get(k) ?? []), c]); }
  return [...by].map(([key, l]) => { const s = l.map((c) => sec(c)!); return { key, label: filtersWords(l[0].filters)!, cups: l, median: median(s), q1: quantile(s, 0.25)!, q3: quantile(s, 0.75)! }; })
    .sort((a, b) => a.median - b.median || a.label.localeCompare(b.label));
}
/** Round ticks around some times: 5, 10, 15, 30, 60 … second steps, four at most (their labels share a phone's width). */
export function timeTicks(lo: number, hi: number): number[] {
  const step = [5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200, 14400, 21600].find((s) => Math.ceil(hi / s) - Math.floor(lo / s) <= 3) ?? 43200;
  const from = Math.floor(lo / step), to = Math.max(from + 1, Math.ceil(hi / step));
  return Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
}
