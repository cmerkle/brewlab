// Insights: the numbers behind the dashboard (More → Insights). Pure functions over the brews and
// bags the app already has, so they're easy to test and the page needs no extra API.
// Days are local calendar days (the device's time zone).
import { bagVarieties, blendOrSingle, elevationBandsOf, originsOf, processesOf, speciesOf, type Component } from "./composition.js";
import { coffeesIn } from "./taste.js";

/** The coffee a brew counts for: its dose, or your share of it when it was for several people. */
export const gramsOf = (b: { doseG: number | null; share?: number }) => (b.doseG ?? 0) * (b.share ?? 1);

export interface InsightBrew {
  brewedAt: string;
  doseG: number | null;
  /** Households: your share of a brew made for several people (1 ÷ drinkers); missing = all of it. */
  share?: number;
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

/** `rated` / `ratingSum`: the bucket's rated brews (for its average rating). */
export interface Bucket { key: string; start: Date; label: string; brews: number; grams: number; rated: number; ratingSum: number }
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const bucketStart = (d: Date, u: Unit) => (u === "day" ? startOfDay(d) : u === "week" ? startOfWeek(d) : startOfMonth(d));
const nextBucket = (d: Date, u: Unit) => (u === "day" ? addDays(d, 1) : u === "week" ? addDays(d, 7) : new Date(d.getFullYear(), d.getMonth() + 1, 1));
const bucketLabel = (d: Date, u: Unit) => (u === "month" ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}` : `${MONTHS[d.getMonth()]} ${d.getDate()}`);

/** Brews and grams per day / week / month across the range, empty buckets included. */
export function timeline(brews: InsightBrew[], r: { from: Date; to: Date }, unit: Unit): Bucket[] {
  const out: Bucket[] = [];
  const index = new Map<string, Bucket>();
  for (let d = bucketStart(r.from, unit); d < r.to; d = nextBucket(d, unit)) {
    const b = { key: dayKey(d), start: d, label: bucketLabel(d, unit), brews: 0, grams: 0, rated: 0, ratingSum: 0 };
    out.push(b);
    index.set(b.key, b);
  }
  for (const br of inRange(brews, r)) {
    const b = index.get(dayKey(bucketStart(brewDate(br.brewedAt), unit)));
    if (!b) continue;
    b.brews++;
    b.grams += gramsOf(br);
    if (br.rating != null) { b.rated++; b.ratingSum += br.rating; }
  }
  return out;
}

export interface Ranked {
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
 */
export function rankBy<T>(items: T[], key: (x: T) => string | null | undefined, rating: (x: T) => number | null = () => null, limit = 8, weight?: (x: T) => number, counts: (x: T) => number = () => 1, unique?: (x: T) => unknown): { rows: Ranked[]; missing: number; total: number } {
  type Acc = { label: string; count: number; value: number; sum: number; rated: number; items: T[] };
  const m = new Map<string, Acc>();
  let missing = 0;
  for (const x of items) {
    const raw = key(x)?.trim();
    if (!raw) { missing++; continue; }
    const k = raw.toLowerCase();
    const e = m.get(k) ?? { label: raw, count: 0, value: 0, sum: 0, rated: 0, items: [] };
    if (unique) e.items.push(x);
    e.count += counts(x); // a Use coffee tap adds grams (weight) but isn't a brew
    e.value += weight ? weight(x) || 0 : 1;
    const rt = rating(x);
    if (rt != null) { e.sum += rt; e.rated++; }
    m.set(k, e);
  }
  const all = [...m.values()].sort((a, b) => b.value - a.value || b.count - a.count || a.label.localeCompare(b.label));
  const total = all.reduce((a, e) => a + e.value, 0);
  const toRow = (e: Acc): Ranked => ({
    label: e.label, count: e.count, value: Math.round(e.value * 10) / 10, share: total ? e.value / total : 0,
    avgRating: e.rated ? Math.round((e.sum / e.rated) * 10) / 10 : null, rated: e.rated,
  });
  if (all.length <= limit) return { rows: all.map(toRow), missing, total };
  const head = all.slice(0, limit - 1).map(toRow);
  const tail = all.slice(limit - 1);
  let t: Acc = tail.reduce((a, e) => ({ label: "Other", count: a.count + e.count, value: a.value + e.value, sum: a.sum + e.sum, rated: a.rated + e.rated, items: [] }), { label: "Other", count: 0, value: 0, sum: 0, rated: 0, items: [] } as Acc);
  const foldedValue = t.value;
  if (unique) {
    // Each thing once, however many of the folded groups it was in.
    const seen = new Set<unknown>();
    t = { label: "Other", count: 0, value: 0, sum: 0, rated: 0, items: [] };
    for (const x of tail.flatMap((e) => e.items)) {
      const id = unique(x);
      if (seen.has(id)) continue;
      seen.add(id);
      t.count += counts(x); t.value += weight ? weight(x) || 0 : 1;
      const rt = rating(x);
      if (rt != null) { t.sum += rt; t.rated++; }
    }
  }
  return { rows: [...head, { ...toRow(t), other: tail.length, ...(foldedValue !== t.value ? { foldedValue } : {}) }], missing, total };
}

/** Average rating per group, best first — only groups with at least `minRated` rated items. */
export function bestRated<T>(items: T[], key: (x: T) => string | null | undefined, rating: (x: T) => number | null, minRated = 2, limit = 8): Ranked[] {
  return rankBy(items, key, rating, 1000).rows
    .filter((r) => r.rated >= minRated && r.avgRating != null)
    .sort((a, b) => b.avgRating! - a.avgRating! || b.rated - a.rated)
    .slice(0, limit);
}

/** When you brew: 7 weekdays (Mon first) × 24 hours. */
export const HOURS = Array.from({ length: 24 }, (_, h) => `${h}–${h + 1}`);
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export function weekHours(brews: InsightBrew[]): number[][] {
  const grid = WEEKDAYS.map(() => HOURS.map(() => 0));
  for (const b of brews) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(b.brewedAt)) continue; // a date without a time can't be placed
    const d = new Date(b.brewedAt);
    grid[(d.getDay() + 6) % 7][d.getHours()]++;
  }
  return grid;
}

/** Counts of 1–5★ brews. */
/**
 * Brews per rating: whole stars 1★–5★, or every half star (½★ … 5★) once any rating uses a half,
 * so a log without halves doesn't show five empty columns.
 */
export function ratingCounts(brews: InsightBrew[]): { label: string; stars: number; count: number }[] {
  const halves = brews.some((b) => b.rating != null && !Number.isInteger(b.rating));
  const steps = halves ? [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5] : [1, 2, 3, 4, 5];
  const label = (s: number) => (s === 0.5 ? "½★" : `${Number.isInteger(s) ? s : s.toFixed(1)}★`);
  return steps.map((s) => ({ label: label(s), stars: s, count: brews.filter((b) => b.rating === s).length }));
}

/** Brew ratio (water ÷ coffee) in bins: <1:13, 1:13 … 1:18, ≥1:19, plus espresso-like (< 1:4). */
export const RATIO_BINS = ["< 1:4", "1:4–12", "1:13", "1:14", "1:15", "1:16", "1:17", "1:18", "≥ 1:19"];
export function ratioCounts(brews: InsightBrew[]): number[] {
  const out = RATIO_BINS.map(() => 0);
  for (const b of brews) {
    if (!b.doseG || !b.waterG) continue;
    const r = b.waterG / b.doseG;
    const i = r < 4 ? 0 : r < 12.5 ? 1 : r >= 18.5 ? 8 : Math.round(r) - 11;
    out[Math.min(8, Math.max(0, i))]++;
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
export function kpis(brews: InsightBrew[], bags: InsightBag[], r: { from: Date; to: Date }, uses: InsightUse[] = []): Kpis {
  const bs = inRange(brews, r);
  const brewGrams = bs.reduce((a, b) => a + gramsOf(b), 0);
  const rated = bs.filter((b) => b.rating != null);
  const ratios = bs.filter((b) => b.doseG && b.waterG && b.waterG / b.doseG >= 4); // filter-style ratios only
  const bought = bags.filter((b) => b.price != null && inDay(b.purchaseDate, r));
  return {
    brews: bs.length,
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

export interface CumPoint { key: string; date: Date; label: string; day: number; total: number }
/**
 * A running total per day across the range: `events` add their value on their day (events outside
 * the range are ignored). The last point is the period's total.
 */
export function cumulative(events: { date: Date; value: number }[], r: { from: Date; to: Date }): CumPoint[] {
  const perDay = new Map<string, number>();
  for (const e of events) if (e.date >= r.from && e.date < r.to) perDay.set(dayKey(e.date), (perDay.get(dayKey(e.date)) ?? 0) + e.value);
  const out: CumPoint[] = [];
  let total = 0;
  for (let d = startOfDay(r.from); d < r.to; d = addDays(d, 1)) {
    const day = perDay.get(dayKey(d)) ?? 0;
    total = Math.round((total + day) * 100) / 100;
    out.push({ key: dayKey(d), date: d, label: `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() !== new Date().getFullYear() ? `, ${d.getFullYear()}` : ""}`, day: Math.round(day * 100) / 100, total });
  }
  return out;
}
/** Grams of coffee per brew on the brew's day, and per Use coffee tap on its day. */
export const gramsEvents = (brews: InsightBrew[], uses: InsightUse[] = []) => [
  ...brews.filter((b) => b.doseG).map((b) => ({ date: brewDate(b.brewedAt), value: gramsOf(b) })),
  ...uses.filter((u) => u.grams > 0).map((u) => ({ date: new Date(u.usedAt), value: u.grams })),
];
/** What a gram of a bag's coffee cost (price ÷ size), or null without both. */
export const pricePerGram = (bag: { price: number | null; amountG: number | null } | null | undefined): number | null =>
  bag && bag.price != null && bag.price >= 0 && bag.amountG != null && bag.amountG > 0 ? bag.price / bag.amountG : null;

/**
 * Cost per cup over the period's brews: your share of each brew's coffee priced by its bag (a brew you made for someone
 * else costs you nothing and isn't your cup). `avg` = total ÷ priced cups; cups without a bag, price or size are
 * `unpriced` (left out and counted, never guessed). Use coffee taps aren't cups and don't count here.
 */
export function costPerCup(brews: InsightBrew[], bags: Map<number, InsightBag>): { avg: number | null; total: number; priced: number; unpriced: number } {
  let total = 0, priced = 0, unpriced = 0;
  for (const b of brews) {
    if ((b.share ?? 1) <= 0 || !b.doseG) continue;
    const ppg = pricePerGram(brewBag(b, bags));
    if (ppg == null) { unpriced++; continue; }
    total += gramsOf(b) * ppg;
    priced++;
  }
  return { avg: priced ? total / priced : null, total, priced, unpriced };
}

/**
 * What the coffee you used cost, per day / week / month: your share of each brew's coffee and every Use coffee tap,
 * priced by its bag. Coffee without a price is left out and counted in `unpriced` (grams) per bucket and overall.
 */
export function costTimeline(brews: InsightBrew[], uses: InsightUse[], bags: Map<number, InsightBag>, r: { from: Date; to: Date }, unit: Unit):
  { buckets: { key: string; label: string; cost: number; grams: number; unpricedG: number }[]; total: number; unpricedG: number } {
  const buckets: { key: string; label: string; cost: number; grams: number; unpricedG: number }[] = [];
  const index = new Map<string, (typeof buckets)[number]>();
  for (let d = bucketStart(r.from, unit); d < r.to; d = nextBucket(d, unit)) {
    const b = { key: dayKey(d), label: bucketLabel(d, unit), cost: 0, grams: 0, unpricedG: 0 };
    buckets.push(b);
    index.set(b.key, b);
  }
  const add = (date: Date, grams: number, bag: InsightBag | null) => {
    const b = index.get(dayKey(bucketStart(date, unit)));
    if (!b || grams <= 0) return;
    const ppg = pricePerGram(bag);
    if (ppg == null) b.unpricedG += grams;
    else { b.cost += grams * ppg; b.grams += grams; }
  };
  for (const br of inRange(brews, r)) add(brewDate(br.brewedAt), gramsOf(br), brewBag(br, bags));
  for (const u of usesInRange(uses, r)) add(new Date(u.usedAt), u.grams, u.inventoryId != null ? bags.get(u.inventoryId) ?? null : null);
  // The totals come from the unrounded buckets, so Day / Week / Month always give the same total.
  const total = Math.round(buckets.reduce((a, b) => a + b.cost, 0) * 100) / 100, unpricedG = Math.round(buckets.reduce((a, b) => a + b.unpricedG, 0));
  for (const b of buckets) { b.cost = Math.round(b.cost * 100) / 100; b.grams = Math.round(b.grams * 10) / 10; b.unpricedG = Math.round(b.unpricedG * 10) / 10; }
  return { buckets, total, unpricedG };
}

/** Bag prices on their purchase day (bags without both are left out, and counted). */
export function spendEvents(bags: InsightBag[]): { events: { date: Date; value: number }[]; skipped: number } {
  const ok = bags.filter((b) => b.price != null && b.purchaseDate);
  return { events: ok.map((b) => ({ date: brewDate(b.purchaseDate!), value: b.price! })), skipped: bags.length - ok.length };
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
    const g = new Map<string, number[]>();
    const keys = new Map<string, (string | number)[]>();
    for (const x of rated) {
      const got = d.get(x);
      if (d.order && typeof got === "string" && got.trim() && !keys.has(got.trim())) keys.set(got.trim(), d.order(x));
      for (const v of new Set((Array.isArray(got) ? got : [got]).map((s) => s?.trim()).filter(Boolean) as string[])) g.set(v, [...(g.get(v) ?? []), rating(x)!]);
    }
    const rows = [...g].map(([label, r]) => { const avg = r.reduce((a, c) => a + c, 0) / r.length; return { label, avg, diff: avg - overall, n: r.length }; })
      .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).slice(0, limit)
      .sort(d.order ? (a, b) => cmpKeys(keys.get(a.label) ?? [], keys.get(b.label) ?? []) : (a, b) => b.avg - a.avg || b.n - a.n);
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
