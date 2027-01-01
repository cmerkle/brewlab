// Insights: the numbers behind the dashboard (More → Insights). Pure functions over the brews and
// bags the app already has, so they're easy to test and the page needs no extra API.
// Days are local calendar days (the device's time zone).
import { bagVarieties, blendOrSingle, elevationBandsOf, originsOf, processesOf, speciesOf, type Component } from "./composition.js";
import { groupText } from "./filters.js";
import { coffeesIn } from "./taste.js";
import { caffeineShareMg } from "./caffeine.js";

/** The coffee a brew counts for: its dose, or your share of it when it was for several people, with what your guests had. */
export const gramsOf = (b: { doseG: number | null; share?: number; usedShare?: number }) => (b.doseG ?? 0) * (b.usedShare ?? b.share ?? 1);

/** The input is a person's decorated log, or the household log (which already has one row per brew). */
type BrewParticipation = { userId: number; brewerDrank?: boolean | number; share?: number; usedShare?: number };
export const brewsMade = <T extends BrewParticipation>(log: T[], who: number | "household"): T[] =>
  who === "household" ? log : log.filter((b) => b.userId === who);
export const cupsDrank = <T extends BrewParticipation>(log: T[], who: number | "household"): T[] =>
  who === "household" ? log : log.filter((b) => b.userId !== who || (b.brewerDrank !== false && b.brewerDrank !== 0 && b.share !== 0));
/** The brews whose coffee counts as someone's: the cups they drank, and what they made only for guests. */
export const coffeeBrews = <T extends BrewParticipation>(log: T[], who: number | "household"): T[] => {
  const cups = new Set(cupsDrank(log, who));
  return log.filter((b) => cups.has(b) || (b.usedShare ?? 0) > 0);
};

export interface InsightBrew {
  brewedAt: string;
  doseG: number | null;
  /** Your share of a brew made for several people (1 ÷ drinkers, guests too); missing = all of it. */
  share?: number;
  /** …and the part of its coffee that counts as yours: with your guests' (missing = `share`). */
  usedShare?: number;
  waterG: number | null;
  rating: number | null;
  totalTimeSec?: number | null;
  brewerName: string | null;
  grinderName: string | null;
  recipeName: string | null;
  method: string | null;
  coffee: string | null;
  inventoryId: number | null;
  waterName?: string | null;
}
export interface InsightBag {
  id: number;
  name: string;
  roaster: string | null;
  origin: string | null;
  variety?: string | null;
  processMethod: string | null;
  species?: string | null;
  elevationLow?: number | null;
  elevationHigh?: number | null;
  elevationBands?: string[];
  components?: Component[] | null;
  roastLevel: string | null;
  purchaseDate: string | null;
  openedDate: string | null;
  finishedDate: string | null;
  price: number | null;
  amountG: number | null;
  status: string;
  createdAt?: string;
}

export const PERIODS = {
  "7d": { label: "7 days", short: "7d", days: 7 }, "30d": { label: "30 days", short: "30d", days: 30 }, "90d": { label: "90 days", short: "90d", days: 90 },
  "12m": { label: "12 months", short: "1y", days: 365 }, all: { label: "All time", short: "All", days: null },
} as const;
export type Period = keyof typeof PERIODS;
export type Unit = "day" | "week" | "month";

const DAY = 86400000;
const pad = (n: number) => String(n).padStart(2, "0");
/** Local calendar day "YYYY-MM-DD". */
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Monday of the week that holds d. */
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
/** A brew's date (a plain "YYYY-MM-DD" is that local day; a timestamp is local time). */
export const brewDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : new Date(iso));

/** Represent the calendar day in another zone as a local date for the chart's day/week/month buckets. */
export function calendarDateForZone(timeZone?: string): (iso: string) => Date {
  if (!timeZone) return brewDate;
  const formatter = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (iso) => {
    const date = brewDate(iso);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(+date)) return date;
    const { year, month, day } = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
    return brewDate(`${year.padStart(4, "0")}-${month}-${day}`);
  };
}

/** [from, to) for a period ending today; "all" starts at the first brew (or today). */
export function periodRange(period: Period, now: Date, firstBrew?: Date | null): { from: Date; to: Date } {
  const to = addDays(startOfDay(now), 1);
  const days = PERIODS[period].days;
  if (days) return { from: addDays(to, -days), to };
  return { from: startOfDay(firstBrew && firstBrew < now ? firstBrew : now), to };
}
/** The same length just before (for "vs previous period"); none for all time. */
export function previousRange(period: Period, r: { from: Date; to: Date }): { from: Date; to: Date } | null {
  const days = PERIODS[period].days;
  return days ? { from: addDays(r.from, -days), to: r.from } : null;
}
export const inRange = <T extends { brewedAt: string }>(brews: T[], r: { from: Date; to: Date }) =>
  brews.filter((b) => { const d = brewDate(b.brewedAt); return d >= r.from && d < r.to; });

/** A "Use coffee" tap: grams taken from a bag without a brew. Counts as coffee used (grams), never as a brew. */
export interface InsightUse { usedAt: string; grams: number; inventoryId: number | null; coffee?: string | null }
export const usesInRange = <T extends InsightUse>(uses: T[], r: { from: Date; to: Date }) =>
  uses.filter((u) => { const d = new Date(u.usedAt); return d >= r.from && d < r.to; });

/** Day for up to a month, week up to ~4 months, else month. */
export function autoUnit(r: { from: Date; to: Date }): Unit {
  const days = Math.round((r.to.getTime() - r.from.getTime()) / DAY);
  return days <= 31 ? "day" : days <= 120 ? "week" : "month";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const bucketStart = (d: Date, u: Unit) => (u === "day" ? startOfDay(d) : u === "week" ? startOfWeek(d) : startOfMonth(d));
const nextBucket = (d: Date, u: Unit) => (u === "day" ? addDays(d, 1) : u === "week" ? addDays(d, 7) : new Date(d.getFullYear(), d.getMonth() + 1, 1));
const bucketLabel = (d: Date, u: Unit) => (u === "month" ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}` : `${MONTHS[d.getMonth()]} ${d.getDate()}`);

export function periodBuckets<T>(items: T[], dateOf: (item: T) => Date, r: { from: Date; to: Date }, unit: Unit) {
  const index = new Map<string, { key: string; start: Date; label: string; items: T[] }>();
  for (let start = bucketStart(r.from, unit); start < r.to; start = nextBucket(start, unit)) {
    const key = dayKey(start);
    index.set(key, { key, start, label: bucketLabel(start, unit), items: [] });
  }
  for (const item of items) {
    const date = dateOf(item);
    if (date >= r.from && date < r.to) index.get(dayKey(bucketStart(date, unit)))?.items.push(item);
  }
  return [...index.values()];
}

/** Brews and grams per day / week / month across the range, empty buckets included. */
export function timeline<T extends InsightBrew>(brews: T[], r: { from: Date; to: Date }, unit: Unit, weight: (b: T) => number = gramsOf) {
  return periodBuckets(brews, (b) => brewDate(b.brewedAt), r, unit).map((bucket) => {
    const ratedItems = bucket.items.filter((b) => b.rating != null);
    return { ...bucket, brews: bucket.items.length, grams: bucket.items.reduce((sum, b) => sum + weight(b), 0),
      ratedItems, rated: ratedItems.length, ratingSum: ratedItems.reduce((sum, b) => sum + b.rating!, 0) };
  });
}

export interface Ranked<T = unknown> {
  items: T[];
  label: string;
  /** Items in the group. */
  count: number;
  /** What the group is ranked by: its count, or the sum of `weight` (e.g. grams of coffee). */
  value: number;
  /** Share of the total value. */
  share: number;
  avgRating: number | null;
  rated: number;
  other?: number;
  /** The folded groups' combined value before counting each underlying item once. */
  foldedValue?: number;
}
/**
 * Group by a key, largest first — by count, or by the sum of `weight` when given (grams per grinder).
 * Missing keys are left out (and counted in `missing`). Past `limit` rows the tail folds into one
 * "Other" row (with how many groups it holds). `unique` names what an item stands for when one thing is in several groups
 * (a blend's brew under each origin): Other then counts each of those once, so it never holds "3 brews" of one brew.
 * `all` is every group, nothing folded. Values are exact: round them where they're shown.
 */
export function rankBy<T>(items: T[], key: (x: T) => string | null | undefined, rating: (x: T) => number | null = () => null, limit = 8, weight?: (x: T) => number, counts: (x: T) => number = () => 1, unique?: (x: T) => unknown): { rows: Ranked<T>[]; all: Ranked<T>[]; missing: number; total: number } {
  const measure = (label: string, items: T[]) => {
    const rated = items.map(rating).filter((r): r is number => r != null);
    return {
      label, items, count: items.reduce((sum, x) => sum + counts(x), 0),
      value: weight ? items.reduce((sum, x) => sum + (weight(x) || 0), 0) : items.length,
      avgRating: rated.length ? Math.round(rated.reduce((sum, r) => sum + r, 0) / rated.length * 10) / 10 : null,
      rated: rated.length,
    };
  };
  const all = groupText(items, key).map((g) => measure(g.label, g.items))
    .sort((a, b) => b.value - a.value || b.count - a.count || a.label.localeCompare(b.label));
  const total = all.reduce((sum, e) => sum + e.value, 0);
  const missing = items.length - all.reduce((sum, e) => sum + e.items.length, 0);
  const toRow = (e: (typeof all)[number]): Ranked<T> => ({ ...e, share: total ? e.value / total : 0 });
  const every = all.map(toRow);
  if (all.length <= limit) return { rows: every, all: every, missing, total };
  const head = every.slice(0, limit - 1);
  const tail = all.slice(limit - 1);
  const foldedValue = tail.reduce((sum, e) => sum + e.value, 0);
  let folded = tail.flatMap((e) => e.items);
  if (unique) {
    const seen = new Set<unknown>();
    folded = folded.filter((item) => {
      const id = unique(item);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  const other = measure("Other", folded);
  return { rows: [...head, { ...toRow(other), other: tail.length, ...(Math.abs(foldedValue - other.value) > 1e-6 ? { foldedValue } : {}) }], all: every, missing, total };
}

/** A share as a whole percent; one too small to round to 1% is "<1%", never 0%. Float dust (0.2 + 0.7 vs 0.9) can't tip it. */
export function pct(share: number): string {
  const p = Math.round(share * 1e8) / 1e6;
  return share > 0 && p < 0.5 ? "<1%" : `${Math.round(p)}%`;
}

/**
 * Shares of a ring as drawn (they add up to 1): slivers widen toward `least` so they can be seen, but all of them together
 * take at most `most` of the ring from the others, so a long tail of tiny groups doesn't misstate a big one.
 */
export function ringShares(weights: number[], least: number, most = 0.04): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const own = weights.map((w) => w / sum);
  const extra = own.map((x) => (x > 0 ? Math.max(0, least - x) : 0)), wanted = extra.reduce((a, b) => a + b, 0);
  const k = wanted > most ? most / wanted : 1;
  return own.map((x, i) => (x + extra[i] * k) / (1 + wanted * k));
}

/** Average rating per group, best first — only groups with at least `minRated` rated items. */
export function bestRated<T>(items: T[], key: (x: T) => string | null | undefined, rating: (x: T) => number | null, minRated = 2, limit = 8): Ranked<T>[] {
  return rankBy(items, key, rating, Infinity).rows
    .filter((r) => r.rated >= minRated && r.avgRating != null)
    .sort((a, b) => b.avgRating! - a.avgRating! || b.rated - a.rated)
    .slice(0, limit);
}

/** When you brew: 7 weekdays (Mon first) × 24 hours. */
export const HOURS = Array.from({ length: 24 }, (_, h) => `${h}–${h + 1}`);
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export function weekHours<T extends InsightBrew>(brews: T[]): T[][][] {
  const grid = WEEKDAYS.map(() => HOURS.map((): T[] => []));
  for (const b of brews) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(b.brewedAt)) continue; // a date without a time can't be placed
    const d = new Date(b.brewedAt);
    grid[(d.getDay() + 6) % 7]?.[d.getHours()].push(b);
  }
  return grid;
}

/** Counts of 1–5★ brews. */
/**
 * Brews per rating: whole stars 1★–5★, or every half star (½★ … 5★) once any rating uses a half,
 * so a log without halves doesn't show five empty columns.
 */
export function ratingCounts<T extends InsightBrew>(brews: T[]) {
  const halves = brews.some((b) => b.rating != null && !Number.isInteger(b.rating));
  const steps = halves ? [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5] : [1, 2, 3, 4, 5];
  const label = (s: number) => (s === 0.5 ? "½★" : `${Number.isInteger(s) ? s : s.toFixed(1)}★`);
  return steps.map((s) => {
    const items = brews.filter((b) => b.rating === s);
    return { label: label(s), stars: s, count: items.length, items };
  });
}

/** Brew ratio (water ÷ coffee) in bins: <1:13, 1:13 … 1:18, ≥1:19, plus espresso-like (< 1:4). */
export const RATIO_BINS = ["< 1:4", "1:4–12", "1:13", "1:14", "1:15", "1:16", "1:17", "1:18", "≥ 1:19"];
export function ratioCounts<T extends InsightBrew>(brews: T[]): T[][] {
  const out = RATIO_BINS.map((): T[] => []);
  for (const b of brews) {
    if (!b.doseG || !b.waterG) continue;
    const r = b.waterG / b.doseG;
    const i = r < 4 ? 0 : r < 12.5 ? 1 : r >= 18.5 ? 8 : Math.round(r) - 11;
    out[Math.min(8, Math.max(0, i))].push(b);
  }
  return out;
}

/** Days in a row with at least one brew, ending today (or yesterday, if nothing yet today). */
export function streak(brews: InsightBrew[], now: Date): number {
  const days = new Set(brews.map((b) => dayKey(brewDate(b.brewedAt))));
  let d = startOfDay(now);
  if (!days.has(dayKey(d))) d = addDays(d, -1);
  let n = 0;
  while (days.has(dayKey(d))) { n++; d = addDays(d, -1); }
  return n;
}

/** `grams` = coffee used: brews plus Use coffee taps; `brewGrams` = brews only. */
export interface Kpis { brews: number; grams: number; brewGrams: number; avgRating: number | null; avgRatio: number | null; bagsFinished: number; spent: number | null; coffees: number }
const inDay = (iso: string | null, r: { from: Date; to: Date }) => { if (!iso) return false; const d = brewDate(iso); return d >= r.from && d < r.to; };
export function kpis(brews: InsightBrew[], bags: InsightBag[], r: { from: Date; to: Date }, uses: InsightUse[] = [], drank = brews, used = drank): Kpis {
  const made = inRange(brews, r);
  const bs = inRange(drank, r);
  const brewGrams = inRange(used, r).reduce((a, b) => a + gramsOf(b), 0);
  const rated = bs.filter((b) => b.rating != null);
  const ratios = made.filter((b) => b.doseG && b.waterG && b.waterG / b.doseG >= 4); // filter-style ratios only
  const bought = bags.filter((b) => b.price != null && inDay(b.purchaseDate, r));
  return {
    brews: made.length,
    grams: Math.round(brewGrams + usesInRange(uses, r).reduce((a, u) => a + u.grams, 0)),
    brewGrams: Math.round(brewGrams),
    avgRating: rated.length ? Math.round((rated.reduce((a, b) => a + b.rating!, 0) / rated.length) * 10) / 10 : null,
    avgRatio: ratios.length ? Math.round((ratios.reduce((a, b) => a + b.waterG! / b.doseG!, 0) / ratios.length) * 10) / 10 : null,
    bagsFinished: bags.filter((b) => inDay(b.finishedDate, r)).length,
    spent: bought.length ? Math.round(bought.reduce((a, b) => a + b.price!, 0) * 100) / 100 : null,
    // The same rule as the taste section (taste.ts): a bag, else the coffee's name; a brew with neither isn't a coffee.
    coffees: coffeesIn(bs),
  };
}

/** Coffee attributes of a brew, from its Stash bag (brews without a bag have none). */
export type CoffeeField = "roaster" | "origin" | "roastLevel" | "processMethod" | "species" | "variety" | "elevation" | "blend";
export const COFFEE_FIELDS: { field: CoffeeField; label: string }[] = [
  { field: "roaster", label: "Roasters" }, { field: "origin", label: "Origins" }, { field: "roastLevel", label: "Roast levels" }, { field: "processMethod", label: "Processes" },
  { field: "species", label: "Species" }, { field: "variety", label: "Varieties" }, { field: "elevation", label: "Elevations" }, { field: "blend", label: "Blends and single origins" },
];
/** A bag's values for a field: a blend counts under each component's origin, process, species, variety and elevation band (each once). */
export function coffeeValues(bag: InsightBag | null | undefined, field: CoffeeField): string[] {
  if (!bag) return [];
  if (field === "origin") return originsOf(bag);
  if (field === "processMethod") return processesOf(bag);
  if (field === "species") return speciesOf(bag);
  if (field === "variety") return bagVarieties(bag); // "Bourbon, Typica" counts under each; a blend under each component's
  if (field === "elevation") return elevationBandsOf(bag); // bands in the viewer's unit (withElevationBands)
  if (field === "blend") { const v = blendOrSingle(bag); return v ? [v] : []; }
  const v = bag[field]?.trim();
  return v ? [v] : [];
}
/** Items once per value of `field` (`value` set; an item without one is kept once with null, so it's counted as missing). */
export function byValue<T extends { bag?: InsightBag | null }>(items: T[], field: CoffeeField): (T & { value: string | null; src: T })[] {
  // `src` is the item itself, so a chart can count a blend's brew once where groups fold together (rankBy's `unique`).
  return items.flatMap((x): (T & { value: string | null; src: T })[] => { const vs = coffeeValues(x.bag, field); return vs.length ? vs.map((value) => ({ ...x, value, src: x })) : [{ ...x, value: null, src: x }]; });
}
export const brewBag = (b: InsightBrew, bags: Map<number, InsightBag>) => (b.inventoryId != null ? bags.get(b.inventoryId) ?? null : null);

/** Round axis ticks: 0 … a clean max (1, 2, 5 × 10ⁿ steps), about `n` of them. */
export function niceTicks(max: number, n = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** Dated contributions to coffee used, spending or cost, with the source item for drill-downs. */
export interface InsightEvent<T> { date: Date; value: number; item: T }
export type CoffeeUse<T> = { brew: T; use?: never } | { use: InsightUse; brew?: never };

export function eventTimeline<T>(events: InsightEvent<T>[], r: { from: Date; to: Date }, unit: Unit) {
  return periodBuckets(events, (e) => e.date, r, unit).map(({ items, ...bucket }) => ({
    ...bucket, value: items.reduce((sum, e) => sum + e.value, 0), items: items.map((e) => e.item),
  }));
}

/** A drinker's estimated caffeine on each day of the selected interval, including days with no cups. */
export function dailyCaffeine<T extends { brewedAt: string; caffeineMg?: number | null; share?: number }>(
  cups: T[], range: { from: Date; to: Date }, unit: Unit = "day", dateOf = brewDate,
) {
  const events = cups.flatMap((item) => {
    const value = caffeineShareMg(item);
    return value > 0 ? [{ date: dateOf(item.brewedAt), value, item }] : [];
  });
  const days = eventTimeline(events, range, "day");
  const total = days.reduce((sum, day) => sum + day.value, 0);
  // Average within each bucket (including partial weeks/months) to compare to a daily limit.
  const buckets = unit === "day" ? days : periodBuckets(days, (day) => day.start, range, unit).map(({ items, ...bucket }) => ({
    ...bucket, value: items.length ? items.reduce((sum, day) => sum + day.value, 0) / items.length : 0,
    items: items.flatMap((day) => day.items),
  }));
  // The average starts at the first cup ever logged: days before you used Brewlab aren't days without caffeine.
  const first = events.length ? Math.min(...events.map((e) => +e.date)) : null;
  const counted = first == null ? days.length : days.filter((_, i) => i === days.length - 1 || +days[i + 1].start > first).length;
  return { buckets, average: counted ? total / counted : 0, today: days.at(-1)?.value ?? 0 };
}

/** The household's caffeine as an average person's: each person who had any in the period on their own, then the mean of them. */
export function householdCaffeine<T extends { brewedAt: string; userId?: number; caffeineMg?: number | null; drinkers?: { id: number; drank?: boolean; drankShare?: number }[] }>(
  cups: T[], range: { from: Date; to: Date }, unit: Unit = "day", dateOf = brewDate,
) {
  const by = new Map<number, (T & { drankShare?: number })[]>();
  for (const cup of cups) for (const p of cup.drinkers?.length ? cup.drinkers.filter((x) => x.drank !== false) : [{ id: cup.userId ?? 1, drankShare: 1 }])
    by.set(p.id, [...(by.get(p.id) ?? []), { ...cup, drankShare: p.drankShare }]);
  const each = [...by.values()].map((c) => dailyCaffeine(c, range, unit, dateOf)).filter((x) => x.buckets.some((b) => b.value > 0));
  const mean = (get: (x: (typeof each)[number]) => number) => each.reduce((a, x) => a + get(x), 0) / each.length;
  return each.length ? { people: each.length, average: mean((x) => x.average), spark: each[0].buckets.map((_, i) => mean((x) => x.buckets[i]?.value ?? 0)) } : null;
}

/** Running total per day across the range, with the events that contributed that day. */
export function cumulative<T>(events: InsightEvent<T>[], r: { from: Date; to: Date }) {
  let total = 0;
  return eventTimeline(events, r, "day").map(({ start, value, ...day }) => {
    total += value;
    return { ...day, date: start, label: `${day.label}${start.getFullYear() !== new Date().getFullYear() ? `, ${start.getFullYear()}` : ""}`,
      day: Math.round(value * 100) / 100, total: Math.round(total * 100) / 100 };
  });
}

/** Grams of coffee per brew and per Use coffee tap, on their local days. */
export const gramsEvents = <T extends InsightBrew>(brews: T[], uses: InsightUse[] = []): InsightEvent<CoffeeUse<T>>[] => [
  ...brews.filter((b) => gramsOf(b) > 0).map((b) => ({ date: brewDate(b.brewedAt), value: gramsOf(b), item: { brew: b } })),
  ...uses.filter((u) => u.grams > 0).map((u) => ({ date: new Date(u.usedAt), value: u.grams, item: { use: u } })),
];
/** What a gram of a bag's coffee cost (price ÷ size), or null without both. */
export const pricePerGram = (bag: { price: number | null; amountG: number | null } | null | undefined): number | null =>
  bag && bag.price != null && bag.price >= 0 && bag.amountG != null && bag.amountG > 0 ? bag.price / bag.amountG : null;

/**
 * Cost per cup over the period's brews: your share of each brew's coffee priced by its bag (a brew you made for someone
 * else costs you nothing and isn't your cup). `avg` = total ÷ priced cups; cups without a bag, price or size are
 * `unpriced` (left out and counted, never guessed). Use coffee taps aren't cups and don't count here. `whole`: the
 * household's cost per brew, each at its full dose, with what guests had.
 */
export function costPerCup(brews: InsightBrew[], bags: Map<number, InsightBag>, whole = false): { avg: number | null; total: number; priced: number; unpriced: number } {
  let total = 0, priced = 0, unpriced = 0;
  for (const b of brews) {
    const share = whole ? 1 : b.share ?? 1;
    if (share <= 0 || !b.doseG) continue;
    const ppg = pricePerGram(brewBag(b, bags));
    if (ppg == null) { unpriced++; continue; }
    total += b.doseG * share * ppg;
    priced++;
  }
  return { avg: priced ? total / priced : null, total, priced, unpriced };
}

/**
 * What the coffee you used cost, per day / week / month: your share of each brew's coffee and every Use coffee tap,
 * priced by its bag. Coffee without a price is left out and counted in `unpriced` (grams) per bucket and overall.
 */
export function costTimeline<T extends InsightBrew>(brews: T[], uses: InsightUse[], bags: Map<number, InsightBag>, r: { from: Date; to: Date }, unit: Unit) {
  const buckets = periodBuckets(gramsEvents(brews, uses), (e) => e.date, r, unit).map(({ items, ...bucket }) => {
    const priced: CoffeeUse<T>[] = [];
    let cost = 0, grams = 0, unpricedG = 0;
    for (const { item, value } of items) {
      const id = item.brew?.inventoryId ?? item.use?.inventoryId;
      const ppg = pricePerGram(id == null ? null : bags.get(id));
      if (ppg == null) unpricedG += value;
      else { cost += value * ppg; grams += value; priced.push(item); }
    }
    return { ...bucket, cost, grams, unpricedG, items: priced };
  });
  // Sum before rounding so the total stays the same at every grouping.
  const total = Math.round(buckets.reduce((a, b) => a + b.cost, 0) * 100) / 100;
  const unpricedG = Math.round(buckets.reduce((a, b) => a + b.unpricedG, 0));
  return { buckets: buckets.map((b) => ({ ...b, cost: Math.round(b.cost * 100) / 100, grams: Math.round(b.grams * 10) / 10,
    unpricedG: Math.round(b.unpricedG * 10) / 10 })), total, unpricedG };
}

/** Bag prices on their purchase day (bags without both are left out, and counted). */
export function spendEvents<T extends InsightBag>(bags: T[]) {
  const ok = bags.filter((b) => b.price != null && b.purchaseDate);
  return { events: ok.map((b) => ({ date: brewDate(b.purchaseDate!), value: b.price!, item: b })), skipped: bags.length - ok.length };
}

type OwnedGear = { price?: number | null; acquiredDate?: string | null; retiredDate?: string | null };
/** Gear prices on the day it was acquired, also what's no longer used: the money was spent (without both: left out, and counted). */
export function gearSpendEvents<T extends OwnedGear>(gear: T[]) {
  const ok = gear.filter((g) => g.price != null && g.acquiredDate);
  return { events: ok.map((g) => ({ date: brewDate(g.acquiredDate!), value: g.price!, item: g })), skipped: gear.length - ok.length };
}
type BoughtFilter = { price?: number | null; acquiredDate?: string | null; packs?: { date: string; price: number }[] | null };
/** Filters are used up, so they're spending over time (every pack on its day), never part of what the gear cost. */
export function filterSpendEvents<T extends BoughtFilter>(filters: T[]) {
  const events = filters.flatMap((f) => [...(f.price != null && f.acquiredDate ? [{ date: f.acquiredDate, price: f.price }] : []), ...(f.packs ?? [])].map((p) => ({ date: brewDate(p.date), value: p.price, item: f })));
  return { events, skipped: filters.filter((f) => !(f.price != null && f.acquiredDate) && !f.packs?.length).length };
}
export const spentIn = (events: InsightEvent<unknown>[], r: { from: Date; to: Date }) =>
  Math.round(events.filter((e) => e.date >= r.from && e.date < r.to).reduce((a, e) => a + e.value, 0) * 100) / 100;
/** What the gear still in use cost, by group, dearest first; gear without a price is left out, and counted. */
export function gearCost<T extends OwnedGear>(gear: T[], group: (g: T) => string) {
  const used = gear.filter((g) => !g.retiredDate), priced = used.filter((g) => g.price != null);
  return { ...rankBy(priced, group, () => null, Infinity, (g) => g.price!), unpriced: used.length - priced.length, retired: gear.length - used.length };
}

/** One group in "What moves your ratings": its average, how far that is from yours, and how many rated cups. */
export interface Driver { label: string; avg: number; diff: number; n: number }

/**
 * What moves your ratings: for each dimension (process, origin, roaster …), the values you've brewed most, each with
 * its average rating against your overall average. A brew with several values (varieties) counts for each.
 * `limit` values per dimension (most-rated first), then best first, or, for a dimension with `order` (a number such as
 * the grind or temperature), in that order so a trend shows. Unrated brews are left out.
 */
export function ratingDrivers<T>(items: T[], rating: (x: T) => number | null, dims: { id: string; label: string; get: (x: T) => string | string[] | null | undefined; order?: (x: T) => (string | number)[] }[], limit = 8): { overall: number | null; rated: number; dims: { id: string; label: string; rows: Driver[] }[] } {
  const rated = items.filter((x) => rating(x) != null);
  if (!rated.length) return { overall: null, rated: 0, dims: [] };
  const overall = rated.reduce((a, x) => a + rating(x)!, 0) / rated.length;
  const out = dims.map((d) => {
    const rows = groupText(rated, d.get).map(({ label, items }) => {
      const avg = items.reduce((sum, x) => sum + rating(x)!, 0) / items.length;
      return { label, avg, diff: avg - overall, n: items.length, order: d.order?.(items[0]) };
    }).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).slice(0, limit)
      .sort(d.order ? (a, b) => cmpKeys(a.order ?? [], b.order ?? []) : (a, b) => b.avg - a.avg || b.n - a.n)
      .map(({ order, ...row }) => row);
    return { id: d.id, label: d.label, rows };
  }).filter((d) => d.rows.length >= 2);
  return { overall, rated: rated.length, dims: out };
}

function cmpKeys(a: (string | number)[], b: (string | number)[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (x === y) continue;
    if (x == null) return -1;
    if (y == null) return 1;
    return typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
  }
  return 0;
}
