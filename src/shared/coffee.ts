// One coffee (a bag) over its life: its age at each brew, how long it has been open, the freshness window
// stretched by your own ratings, and the events for its timeline. Pure functions (the coffee page and tests).
import { freshnessAge, wallMs, restWindowFor, type FrozenPeriod, type RestWindow, type RoastLevelDef, type RestOverrides } from "./stash.js";

/** Settings → Brewing → "Rest and peak window": the open-bag rule of thumb and learning from your ratings. */
export interface FreshnessSettings {
  /** Finish within this many days of opening (frozen time excluded); null = no open-bag rule. */
  openDays: number | null;
  /** Stretch a bag's window to include the days of its well-rated brews. */
  fromRatings: boolean;
  /** "Well rated": this many stars or more. */
  goodRating: number;
}
export const DEFAULT_FRESHNESS: FreshnessSettings = { openDays: 30, fromRatings: false, goodRating: 4 };

const DAY = 86_400_000;
const localMidnight = (d: string) => new Date(`${d}T00:00:00`).getTime();

/** Milliseconds of the frozen periods that fall between two instants (real time: how long the bag was really frozen). */
function frozenBetween(periods: FrozenPeriod[], from: number, to: number): number {
  let ms = 0;
  for (const p of periods) {
    const a = Date.parse(p.from), b = p.to ? Date.parse(p.to) : to;
    if (Number.isFinite(a) && Number.isFinite(b)) ms += Math.max(0, Math.min(b, to) - Math.max(a, from));
  }
  return ms;
}

/** Days the bag has been open at `at` (frozen time after opening excluded); null if not opened by then. */
export function openAge(openedDate: string | null | undefined, periods: FrozenPeriod[] = [], at = new Date()): number | null {
  if (!openedDate) return null;
  // Local calendar days (wallMs: a span across a daylight-saving change is a whole number of days), less the time really
  // spent frozen (instants), the same two clocks as freshnessAge.
  const startMs = localMidnight(openedDate), atMs = at.getTime();
  const start = wallMs(startMs), t = wallMs(atMs);
  if (!Number.isFinite(start) || t < start) return null;
  return Math.max(0, (t - start - frozenBetween(periods, startMs, atMs)) / DAY);
}

export interface BagLife {
  roastDate: string | null;
  openedDate: string | null;
  finishedDate?: string | null;
  frozenPeriods?: FrozenPeriod[];
}

/** The bag's ages at a moment: days off roast (frozen time excluded) and days open. */
export function agesAt(bag: BagLife, at: Date): { day: number | null; open: number | null } {
  const age = freshnessAge(bag.roastDate, bag.frozenPeriods ?? [], at);
  return { day: age.effective, open: openAge(bag.openedDate, bag.frozenPeriods ?? [], at) };
}

export interface RatedPoint { day: number; rating: number; brewId?: number }

/**
 * The window a bag's own ratings suggest: the roast level's (or the bag's own) window, widened so a brew rated
 * `goodRating` or more falls inside it. Never narrowed: a poor cup inside the window may be the recipe's fault.
 */
export function ratedWindow(base: RestWindow, points: RatedPoint[], good: number): RestWindow & { earlier: RatedPoint | null; later: RatedPoint | null } {
  const fine = points.filter((p) => p.rating >= good && p.day >= 0);
  const early = fine.reduce<RatedPoint | null>((m, p) => (p.day < base.rest && (!m || p.day < m.day) ? p : m), null);
  const late = fine.reduce<RatedPoint | null>((m, p) => (p.day > base.peakEnd && (!m || p.day > m.day) ? p : m), null);
  return { rest: early ? Math.floor(early.day) : base.rest, peakEnd: late ? Math.floor(late.day) : base.peakEnd, earlier: early, later: late };
}

/** Days left under the open-bag rule (negative = past it), or null without the rule or an opened date. */
export function openDaysLeft(openDays: number | null, open: number | null): number | null {
  return openDays == null || open == null ? null : openDays - open;
}

export type TimelineKind = "roasted" | "bought" | "added" | "opened" | "frozen" | "thawed" | "brew" | "use" | "finished";
export interface TimelineEvent { kind: TimelineKind; at: string; brewId?: number; grams?: number; rating?: number | null; label?: string }

/** Every dated thing that happened to a bag, oldest first (dates sort before same-day times). */
export function bagTimeline(
  bag: BagLife & { purchaseDate: string | null },
  brews: { id: number; brewedAt: string; rating: number | null; recipeName?: string | null }[],
  uses: { usedAt: string; grams: number }[] = [],
): TimelineEvent[] {
  const ev: TimelineEvent[] = [];
  if (bag.roastDate) ev.push({ kind: "roasted", at: bag.roastDate });
  if (bag.purchaseDate) ev.push({ kind: "bought", at: bag.purchaseDate });
  if (bag.openedDate) ev.push({ kind: "opened", at: bag.openedDate });
  for (const p of bag.frozenPeriods ?? []) {
    ev.push({ kind: "frozen", at: p.from });
    if (p.to) ev.push({ kind: "thawed", at: p.to });
  }
  for (const b of brews) ev.push({ kind: "brew", at: b.brewedAt, brewId: b.id, rating: b.rating, label: b.recipeName ?? undefined });
  for (const u of uses) ev.push({ kind: "use", at: u.usedAt, grams: u.grams });
  if (bag.finishedDate) ev.push({ kind: "finished", at: bag.finishedDate });
  // A bare date is that local day: it sorts at local midnight, before that day's brews.
  // A finished date goes at the end of its day (after that day's brews).
  const key = (e: TimelineEvent) => (e.at.length === 10 ? localMidnight(e.at) + (e.kind === "finished" ? DAY - 1 : 0) : Date.parse(e.at));
  return ev.map((e, i) => ({ e, i })).sort((a, b) => key(a.e) - key(b.e) || a.i - b.i).map((x) => x.e);
}

/** Grams a day since opening and, at that pace, the day the bag runs out (local YYYY-MM-DD), or null. */
export function pace(remainingG: number | null, usedG: number, open: number | null, now = new Date()): { perDay: number; emptyOn: string } | null {
  if (remainingG == null || remainingG <= 0 || open == null || open < 1 || usedG <= 0) return null;
  const perDay = usedG / open;
  const d = new Date(now.getTime() + (remainingG / perDay) * DAY);
  return { perDay, emptyOn: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` };
}

/**
 * The window a bag is judged by: its own (set in Edit bag) as it is; else its roast level's (with your overrides),
 * widened by its brews you rated well when `fromRatings` is on. `points` = its rated brews by day off roast.
 */
export function effectiveWindow(
  bag: BagLife & { id: number; roastLevel: string | null; restWindow?: RestWindow | null },
  brews: { inventoryId: number | null; brewedAt: string; rating: number | null; id: number }[],
  levels: RoastLevelDef[], overrides: RestOverrides, fr: FreshnessSettings,
): { rest: number; peakEnd: number; own: boolean; levelLabel: string | null; base: RestWindow | null; earlier: RatedPoint | null; later: RatedPoint | null; points: RatedPoint[] } | null {
  const points: RatedPoint[] = [];
  if (bag.roastDate)
    for (const b of brews) {
      if (b.inventoryId !== bag.id || b.rating == null) continue;
      const day = agesAt(bag, new Date(b.brewedAt)).day;
      if (day != null) points.push({ day, rating: b.rating, brewId: b.id });
    }
  const level = restWindowFor(bag.roastLevel, levels, overrides);
  if (bag.restWindow) return { ...bag.restWindow, own: true, levelLabel: level?.level.label ?? null, base: null, earlier: null, later: null, points };
  if (!level) return null;
  const base = { rest: level.rest, peakEnd: level.peakEnd };
  const w = fr.fromRatings ? ratedWindow(base, points, fr.goodRating) : { ...base, earlier: null, later: null };
  return { ...w, own: false, levelLabel: level.level.label, base, points };
}

/**
 * The coffee page's stat cards, from your brews of the bag and your Use coffee taps: grams used (brews × share + taps),
 * cups, the usual dose (median of the brews), cups left at that dose, cost per cup (price ÷ bag size × usual dose),
 * the last brew and the recipe used most. Anything without the data it needs is null.
 */
export function bagStats(
  bag: { price: number | null; amountG: number | null; remainingG: number | null; status: string },
  brews: { doseG: number; share?: number; usedShare?: number; brewedAt: string; recipeName: string | null }[],
  uses: { grams: number }[],
): { usedG: number; cups: number; usualDose: number | null; /** Coffee in one cup of yours: your share of a brew, so a pot for two isn't one cup. */ serving: number | null; cupsLeft: number | null; costPerCup: number | null; lastBrewed: string | null; usualRecipe: { name: string; n: number } | null } {
  const usedG = brews.reduce((a, b) => a + b.doseG * (b.usedShare ?? b.share ?? 1), 0) + uses.reduce((a, u) => a + u.grams, 0);
  const mid = (list: number[]) => { const x = list.filter((d) => d > 0).sort((a, b) => a - b), n = x.length; return !n ? null : n % 2 ? x[(n - 1) / 2] : (x[n / 2 - 1] + x[n / 2]) / 2; };
  const usualDose = mid(brews.map((b) => b.doseG)), serving = mid(brews.map((b) => b.doseG * (b.share ?? 1))); // none when every brew was for others: a pot isn't a cup of yours
  const cupsLeft = serving && bag.status !== "finished" && bag.remainingG != null && bag.remainingG > 0 ? Math.floor(bag.remainingG / serving) : null;
  // A price of 0 is a free bag (0 a cup), as in Insights' pricePerGram; no price (null) is unknown.
  const costPerCup = serving && bag.price != null && bag.price >= 0 && bag.amountG ? (bag.price / bag.amountG) * serving : null;
  const lastBrewed = brews.reduce<string | null>((m, b) => (!m || b.brewedAt > m ? b.brewedAt : m), null);
  const counts = new Map<string, number>();
  for (const b of brews) if (b.recipeName) counts.set(b.recipeName, (counts.get(b.recipeName) ?? 0) + 1);
  const [top, next] = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const usual = top && top[1] >= 2 && (!next || top[1] > next[1]) ? top : null;
  return { usedG, cups: brews.length, usualDose, serving, cupsLeft, costPerCup, lastBrewed, usualRecipe: usual ? { name: usual[0], n: usual[1] } : null };
}
