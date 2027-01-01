// "What should I brew?" (the card on the Stash): which bag to reach for, with which recipe, and when coffee is running
// low. Plain rules over your own bags, brews and recipes: no AI, nothing stored.
import type { RestState } from "./stash.js";
import type { Method } from "./grind.js";
import { sizeFits, type GrindSizeWords } from "./grindsize.js";

export interface BrewNextSettings {
  enabled: boolean;
  /** A bag is low from this many cups left (0 = only when it's empty). */
  lowCups: number;
  /** The whole stash is low from this many days at your pace (0 = never say so). */
  lowDays: number;
}
export const DEFAULT_BREW_NEXT: BrewNextSettings = { enabled: true, lowCups: 2, lowDays: 7 };

export interface NextBag {
  id: number; name: string; status: string; remainingG: number | null; roastLevel: string | null;
  /** Against its window (null = no roast date or window). */
  rest: RestState | null;
  frozen: boolean;
  /** Days until its peak ends, or until it's rested (negative = past). */
  daysToPeakEnd: number | null;
  daysToRest: number | null;
  /** Pre-ground: its size, which only suits some methods. */
  grindSize?: string | null;
}
export interface NextBrew { inventoryId: number | null; recipeId: number | null; rating: number | null; doseG: number; brewedAt: string; mine?: boolean; share?: number; usedShare?: number; }
export interface NextRecipe { id: number; name: string; method?: Method | null; doseG: number; inventoryId: number | null; mine?: boolean }

export interface BrewPick { bagId: number; recipeId: number | null; /** Why this bag, in words. */ why: string; /** Why this recipe. */ recipeWhy: string | null; cupsLeft: number | null }

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const stars = (n: number) => `${Math.round(n * 10) / 10}★`;
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** A bag's usual dose: the median of its brews, else of the person's brews, else 18 g. The Stash card's low note uses it too. */
export function usualDose(bagId: number, brews: { inventoryId: number | null; doseG: number }[]): number {
  const all = brews.filter((b) => b.doseG > 0);
  const its = all.filter((b) => b.inventoryId === bagId);
  return its.length ? median(its.map((b) => b.doseG)) : all.length ? median(all.slice(0, 20).map((b) => b.doseG)) : 18;
}

/** One cup of yours from a bag: `usualDose` by your share of each brew, so a pot for two isn't one cup. */
const serving = (bagId: number, brews: NextBrew[]) => usualDose(bagId, brews.map((b) => ({ inventoryId: b.inventoryId, doseG: b.doseG * (b.share ?? 1) })));

/** Order to reach for bags in: open ones first (they stale fastest), at their peak before past it, resting ones last. */
function rank(b: NextBag): number {
  const open = b.status === "open";
  if (b.rest === "resting") return open ? 6 : 7;
  if (open) return b.rest === "peak" ? 0 : b.rest === "past" ? 1 : 2;
  return b.rest === "peak" ? 3 : b.rest === "past" ? 4 : 5;
}

function whyBag(b: NextBag): string {
  const open = b.status === "open";
  if (b.rest === "peak") {
    const left = b.daysToPeakEnd;
    const soon = left != null && left <= 7 ? (left <= 0 ? ", which ends today" : ` for ${left} more ${left === 1 ? "day" : "days"}`) : "";
    return `${open ? "Open and in" : "Unopened, in"} its peak window${soon}`;
  }
  if (b.rest === "past") return open ? "Open and past its peak: use it up" : "Unopened and past its peak";
  if (b.rest === "resting") return b.daysToRest != null && b.daysToRest > 0 ? `Still resting: ${days(b.daysToRest)} to go` : "Still resting";
  return open ? "Already open" : "Unopened";
}

/** The recipe to use with a bag: your best with it, else the one linked to it, else your best at its roast level, else your most used. */
function pickRecipe(bag: NextBag, brews: NextBrew[], recipes: NextRecipe[], levelOf: Map<number, string | null>, sizes?: GrindSizeWords | null): { id: number; why: string } | null {
  // Only what there's enough coffee for.
  const own = new Map(recipes.filter((r) => r.mine !== false && (bag.remainingG == null || r.doseG <= bag.remainingG)).map((r) => [r.id, r]));
  const mine = brews.filter((b) => b.mine !== false && b.recipeId != null && own.has(b.recipeId));
  const best = (xs: NextBrew[], atLeast: number) => {
    const by = new Map<number, number[]>();
    for (const b of xs) if (b.rating != null) by.set(b.recipeId!, [...(by.get(b.recipeId!) ?? []), b.rating]);
    return [...by].filter(([, r]) => r.length >= atLeast).map(([id, r]) => ({ id, avg: mean(r), n: r.length }))
      .sort((a, b) => b.avg - a.avg || b.n - a.n || a.id - b.id)[0] ?? null;
  };
  const here = best(mine.filter((b) => b.inventoryId === bag.id), 1);
  if (here && here.avg >= 3) return { id: here.id, why: `${stars(here.avg)} with this coffee` };
  const linked = [...own.values()].find((r) => r.inventoryId === bag.id);
  if (linked) return { id: linked.id, why: "linked to this coffee" };
  // Beyond what you've done with it, only recipes its grind suits (when it came ground to a known size).
  for (const [id, r] of own) if (sizeFits(bag.grindSize, r.method, sizes) === false) own.delete(id);
  const suited = mine.filter((b) => own.has(b.recipeId!));
  const level = bag.roastLevel;
  const alike = level ? best(suited.filter((b) => b.inventoryId != null && b.inventoryId !== bag.id && levelOf.get(b.inventoryId) === level), 2) : null;
  if (alike && alike.avg >= 3) return { id: alike.id, why: `${stars(alike.avg)} with ${level!.toLowerCase()} roasts` };
  const uses = new Map<number, number>();
  for (const b of suited) uses.set(b.recipeId!, (uses.get(b.recipeId!) ?? 0) + 1);
  const top = [...uses].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return top ? { id: top[0], why: "the one you use most" } : null;
}

/**
 * Up to `limit` bags to brew next. `bags` = everything visible (finished ones only lend their roast level); finished,
 * frozen and empty bags aren't suggested, and a resting one only when nothing else is ready.
 */
export function brewNext(bags: NextBag[], brews: NextBrew[], recipes: NextRecipe[], limit = 3, sizes?: GrindSizeWords | null): BrewPick[] {
  const levelOf = new Map(bags.map((b) => [b.id, b.roastLevel]));
  const ready = bags.filter((b) => b.status !== "finished" && !b.frozen)
    .map((b) => ({ b, cups: b.remainingG == null ? null : Math.floor(b.remainingG / usualDose(b.id, brews)) }))
    .filter((x) => x.cups == null || x.cups > 0);
  const rested = ready.filter((x) => x.b.rest !== "resting");
  const inf = Number.POSITIVE_INFINITY;
  return (rested.length ? rested : ready)
    .sort((x, y) => rank(x.b) - rank(y.b) || (x.b.rest === "resting" ? (x.b.daysToRest ?? inf) - (y.b.daysToRest ?? inf) : 0)
      || (x.b.daysToPeakEnd ?? inf) - (y.b.daysToPeakEnd ?? inf) || (x.cups ?? inf) - (y.cups ?? inf) || x.b.name.localeCompare(y.b.name))
    .slice(0, limit)
    .map(({ b, cups }) => {
      const r = pickRecipe(b, brews, recipes, levelOf, sizes);
      return { bagId: b.id, recipeId: r?.id ?? null, why: whyBag(b), recipeWhy: r?.why ?? null, cupsLeft: b.remainingG == null ? null : Math.floor(b.remainingG / serving(b.id, brews)) };
    });
}

/**
 * The whole stash running low: grams left in bags not finished against your pace over the last four weeks. Null when it
 * isn't low, a bag's size isn't known, or there are too few brews to tell a pace.
 */
export function stashLow(bags: { status: string; remainingG: number | null }[], brews: NextBrew[], lowDays: number, now = new Date()): { grams: number; days: number } | null {
  const current = bags.filter((b) => b.status !== "finished");
  if (!lowDays || !current.length || current.some((b) => b.remainingG == null)) return null;
  const DAY = 86_400_000, t = now.getTime();
  const recent = brews.filter((b) => { const at = Date.parse(b.brewedAt); return at <= t && t - at <= 28 * DAY; });
  if (recent.length < 3) return null;
  const first = Math.min(...brews.map((b) => Date.parse(b.brewedAt)).filter(Number.isFinite));
  const span = Math.min(28, Math.max(7, (t - first) / DAY));
  const perDay = recent.reduce((a, b) => a + b.doseG * (b.usedShare ?? b.share ?? 1), 0) / span;
  if (perDay <= 0) return null;
  const grams = current.reduce((a, b) => a + Math.max(0, b.remainingG!), 0);
  const left = Math.floor(grams / perDay);
  return left <= lowDays ? { grams: Math.round(grams), days: left } : null;
}
