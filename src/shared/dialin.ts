// Dialing in (the coffee page's card): the best cup and its settings, what changed from one cup to the next, and the
// cups on the compass (the dial-in scales). Pure functions over a coffee's brews; the card is src/web/brew/DialIn.tsx.

import { prepWords, samePrep, type PuckPrep } from "./puckprep.js";
import { basketNameKey, basketWords as nameOf, sameBasket, type BasketUsed } from "./basket.js";
import { filtersKey, filtersWords, sameFilters, type FiltersUsed } from "./coffeefilter.js";
import { bladeWords } from "./blade.js";
import type { Step } from "./brew.js";
import { stepParts } from "./grind.js";
import { groundWith, preGroundWords, PRE_GROUND } from "./grindsize.js";
import { basketOf, basketWords, pulseCount, pulsesLogged, type AidenProfile } from "./aiden.js";

export interface DialBrew {
  id: number;
  brewedAt: string;
  rating: number | null;
  doseG: number;
  waterG: number;
  tempC: number | null;
  grinderId: string | null;
  grinderName: string | null;
  grindSetting: number | null;
  /** Bought ground, and its size: no grinder or setting. */
  preGround?: boolean;
  grindSize?: string | null;
  /** How long a blade grinder ran (seconds). */
  grindTimeSec?: number | null;
  brewerName: string | null;
  recipeName: string | null;
  waterName?: string | null;
  /** Coffee filters (null = not recorded, which counts as the same as any). */
  filters?: FiltersUsed;
  /** The brewer's basket, the same way. */
  basket?: BasketUsed;
  /** Puck prep, the same way. */
  puckPrep?: PuckPrep;
  sliders?: Record<string, number>;
  recipeId?: number | null;
  brewerId?: string | null;
  waterId?: number | null;
  totalTimeSec?: number | null;
  steps?: readonly Step[] | null;
  method?: string | null;
  aidenProgram?: AidenProfile | null;
}

/** How an Aiden poured a cup, in words ("bloom, then 2 pulses"); null for a cup it didn't make. */
export function programWords(b: Pick<DialBrew, "steps" | "aidenProgram" | "waterG" | "method">): string | null {
  if (b.aidenProgram) return basketWords(b.aidenProgram, basketOf(b.waterG, b.method)).replace(/^./, (c) => c.toLowerCase());
  const n = pulsesLogged(b.steps);
  return n == null ? null : `${b.steps![0].label === "Bloom" ? "bloom, then " : ""}${n === 1 ? "one pour" : `${n} pulses`}`;
}
const pulsesOf = (c: DialBrew) => (c.aidenProgram ? pulseCount(c.aidenProgram, basketOf(c.waterG, c.method)) : pulsesLogged(c.steps));
/** Whether two cups were poured differently by the Aiden, as far as both say: by their programs, else their number of pulses. */
const programDiffers = (a: DialBrew, b: DialBrew) => {
  if (a.aidenProgram && b.aidenProgram) return programWords(a) !== programWords(b);
  const [x, y] = [a, b].map(pulsesOf);
  return x != null && y != null && x !== y;
};

/** The ratio as written (1:16, 1:15.5), to a tenth. */
export const ratioOf = (b: Pick<DialBrew, "doseG" | "waterG">): number | null => (b.doseG > 0 ? Math.round((b.waterG / b.doseG) * 10) / 10 : null);

/** What makes two cups "made the same way" (gear, grind, temperature, ratio, dose, recipe, water). */
export function settingsKey(b: DialBrew): string {
  return [preGroundWords(b) ?? b.grinderId ?? b.grinderName ?? "", b.grindSetting ?? bladeWords(b) ?? "", b.tempC ?? "", ratioOf(b) ?? "", b.doseG, b.recipeName ?? "", b.brewerName ?? "", b.waterName ?? "", pulsesOf(b) ?? ""].join("|");
}

/** Made the same way, as far as both say: a filter that isn't recorded doesn't set two cups apart. */
const sameWay = (a: DialBrew, b: DialBrew) => settingsKey(a) === settingsKey(b) && sameFilters(a.filters, b.filters) && sameBasket(a.basket, b.basket) && samePrep(a.puckPrep, b.puckPrep);

/**
 * The best cup so far: the highest rating (the latest of equals), with how many rated cups were made the same way and
 * their average. Null without a rated cup.
 */
export function bestCup<T extends DialBrew>(brews: T[]): { brew: T; same: number; avg: number } | null {
  const rated = brews.filter((b) => b.rating != null);
  if (!rated.length) return null;
  const brew = rated.reduce((m, b) => (b.rating! > m.rating! || (b.rating === m.rating && b.brewedAt > m.brewedAt) ? b : m));
  const twins = rated.filter((b) => sameWay(b, brew));
  return { brew, same: twins.length, avg: twins.reduce((a, b) => a + b.rating!, 0) / twins.length };
}

export interface Change { field: "grinder" | "grind" | "temp" | "ratio" | "dose" | "recipe" | "brewer" | "water" | "filter" | "basket" | "prep" | "program"; text: string }
/**
 * What changed from one cup to the next, in words ("Grind 24 → 25 clicks"). `grind` formats a setting on the cup's
 * grinder and `temp` a temperature (the person's units). A different grinder is one change (its setting isn't comparable).
 */
export function changesBetween(prev: DialBrew, cur: DialBrew, fmt: { grind: (b: DialBrew, n: number) => string; temp: (c: number) => string; /** What the brewer calls its basket. */ basket?: string }): Change[] {
  const out: Change[] = [];
  const sameGrinder = !prev.preGround && !cur.preGround && (prev.grinderId ?? prev.grinderName) === (cur.grinderId ?? cur.grinderName);
  // Pre-ground coffee, or another size of it, in place of a grinder.
  if (prev.preGround || cur.preGround) { if (preGroundWords(prev) !== preGroundWords(cur)) out.push({ field: "grinder", text: cur.preGround ? `Grind → ${preGroundWords(cur)!.toLowerCase()}` : `Grinder → ${cur.grinderName ?? "none"}${cur.grindSetting != null ? ` at ${fmt.grind(cur, cur.grindSetting)}` : ""}` }); }
  else if (!sameGrinder) out.push({ field: "grinder", text: `Grinder → ${cur.grinderName ?? "none"}${cur.grindSetting != null ? ` at ${fmt.grind(cur, cur.grindSetting)}` : bladeWords(cur) ? ` (${bladeWords(cur)!.toLowerCase()})` : ""}` });
  // A blade grinder: longer, shorter or another size.
  else if (bladeWords(prev) != null && bladeWords(cur) != null && bladeWords(prev) !== bladeWords(cur)) out.push({ field: "grind", text: `Grind ${bladeWords(prev)!.toLowerCase()} → ${bladeWords(cur)!.toLowerCase()}` });
  // Grind and temperature count as changed only when they read differently (a dial or °F can show two values alike).
  else if (cur.grindSetting != null && prev.grindSetting != null && fmt.grind(prev, prev.grindSetting) !== fmt.grind(cur, cur.grindSetting))
    out.push({ field: "grind", text: `Grind ${fmt.grind(prev, prev.grindSetting).replace(/\s+[A-Za-z][A-Za-z ]*$/, "")} → ${fmt.grind(cur, cur.grindSetting)}` });
  if (cur.tempC != null && prev.tempC != null && fmt.temp(prev.tempC) !== fmt.temp(cur.tempC)) out.push({ field: "temp", text: `Water ${fmt.temp(prev.tempC).replace(/\s*°[CF]$/, "")} → ${fmt.temp(cur.tempC)}` });
  const ra = ratioOf(prev), rb = ratioOf(cur);
  if (ra != null && rb != null && Math.abs(ra - rb) >= 0.25) out.push({ field: "ratio", text: `Ratio 1:${ra} → 1:${rb}` });
  if (Math.abs(prev.doseG - cur.doseG) >= 0.5) out.push({ field: "dose", text: `Dose ${round1(prev.doseG)} → ${round1(cur.doseG)} g` });
  if (programDiffers(prev, cur)) {
    const [a, b] = [pulsesOf(prev), pulsesOf(cur)];
    out.push({ field: "program", text: a !== b ? `Pulses ${a} → ${b}` : `Aiden pours: ${programWords(prev)} → ${programWords(cur)}` });
  }
  if ((prev.recipeName ?? "") !== (cur.recipeName ?? "")) out.push({ field: "recipe", text: `Recipe → ${cur.recipeName ?? "none"}` });
  if ((prev.brewerName ?? "") !== (cur.brewerName ?? "")) out.push({ field: "brewer", text: `Brewer → ${cur.brewerName ?? "none"}` });
  if ((prev.waterName ?? "") !== (cur.waterName ?? "")) out.push({ field: "water", text: `Water recipe → ${cur.waterName ?? "none"}` });
  if (!samePrep(prev.puckPrep, cur.puckPrep)) out.push({ field: "prep", text: `Puck prep ${prepWords(prev.puckPrep)} → ${prepWords(cur.puckPrep)}` });
  if (!sameBasket(prev.basket, cur.basket)) out.push({ field: "basket", text: `${fmt.basket ?? "Basket"} ${nameOf(prev.basket)} → ${nameOf(cur.basket)}` });
  if (!sameFilters(prev.filters, cur.filters)) out.push({ field: "filter", text: `Filter ${prev.filters!.length ? filtersWords(prev.filters) : "none"} → ${cur.filters!.length ? filtersWords(cur.filters) : "none"}` });
  return out;
}
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The rated cups in brewing order, numbered from 1, each with what changed since the cup before and how its rating
 * moved (null for the first).
 */
export function dialSteps<T extends DialBrew>(brews: T[], fmt: Parameters<typeof changesBetween>[2]): { n: number; brew: T; changes: Change[]; delta: number | null }[] {
  const rated = brews.filter((b) => b.rating != null).sort((a, b) => a.brewedAt.localeCompare(b.brewedAt));
  return rated.map((b, i) => ({ n: i + 1, brew: b, changes: i ? changesBetween(rated[i - 1], b, fmt) : [], delta: i ? b.rating! - rated[i - 1].rating! : null }));
}

/**
 * Cups on the compass: x = the extraction scale, y = the strength scale (both −2…2, 0 = on target), clarity as given
 * (1–5) when answered. Only cups with both axes; numbered in brewing order among them.
 */
export function compassPoints<T extends DialBrew>(brews: T[], ids = { x: "extraction", y: "strength", ring: "clarity" }): { n: number; brew: T; x: number; y: number; ring: number | null }[] {
  // Rated cups only, numbered like dialSteps (the nth rated cup is n on the compass and in Progress).
  return brews.filter((b) => b.rating != null).sort((a, b) => a.brewedAt.localeCompare(b.brewedAt))
    .map((b, i) => ({ n: i + 1, brew: b }))
    .filter(({ brew: b }) => b.sliders?.[ids.x] != null && b.sliders?.[ids.y] != null)
    .map(({ n, brew: b }) => ({ n, brew: b, x: b.sliders![ids.x] - 3, y: b.sliders![ids.y] - 3, ring: b.sliders![ids.ring] ?? null }));
}

/**
 * One number setting across the rated cups (grind on one grinder, temperature, ratio, dose, days off roast): each cup's
 * value and rating, and the best value (highest average rating; with two or more cups there when any value has them).
 */
export function settingStrip<T extends DialBrew>(brews: T[], value: (b: T) => number | null | undefined): { points: { v: number; rating: number; brew: T }[]; best: number | null } {
  const points = brews.flatMap((b) => { const v = value(b); return b.rating != null && v != null && Number.isFinite(v) ? [{ v, rating: b.rating, brew: b }] : []; });
  const by = new Map<number, number[]>();
  for (const p of points) by.set(p.v, [...(by.get(p.v) ?? []), p.rating]);
  const groups = [...by].map(([v, r]) => ({ v, n: r.length, avg: r.reduce((a, c) => a + c, 0) / r.length }));
  // Only values with 2+ cups can be "best": one cup at a value says too little.
  const pool = groups.filter((g) => g.n >= 2);
  const best = pool.length && groups.length >= 2 ? pool.reduce((m, g) => (g.avg > m.avg || (g.avg === m.avg && g.n > m.n) ? g : m)).v : null;
  return { points, best };
}

/* ---------- The Settings tab: each setting against an outcome, over comparable cups ---------- */

/** What a grinder's dial allows: min/max and, on a dial in fractions (the Ode's thirds), its steps. */
export interface DialLimits { grindRanges?: { min?: number | null; max?: number | null; step?: number | null; stepless?: boolean } | null }
/**
 * Whether a setting can exist on its grinder: within the dial's min/max and, on a dial in fractions, on one of them.
 * A setting that can't (an Ode at 100) is left out of analysis and counted, never rewritten. Unknown grinder: true.
 */
export function onDial(setting: number, g: DialLimits | null | undefined): boolean {
  const r = g?.grindRanges;
  if (!r) return true;
  if (r.min != null && setting < r.min - 1e-9) return false;
  if (r.max != null && setting > r.max + 1e-9) return false;
  const n = r.stepless ? null : stepParts(r.step);
  if (n && Math.abs(Math.round(setting * n) / n - setting) >= 0.005) return false;
  return true;
}

/** An outcome a chart can show on its vertical axis: the overall rating or one scale (1–5 between two words). */
export interface Outcome { id: string; label: string; low: string; high: string; scale: boolean; middle?: string }
/** Overall rating, then the scales Brewlab still asks about, in the vocab's order ("Sour / Bitter", …). */
export function outcomesOf(scales: { id: string; label?: string; low: string; high: string; middle?: string; retired?: boolean; named?: boolean }[]): Outcome[] {
  return [{ id: "rating", label: "Overall rating", low: "1★", high: "5★", scale: false },
    ...scales.filter((s) => !s.retired).map((s) => ({ id: s.id, label: s.named && s.label ? s.label : `${s.low} / ${s.high}`, low: s.low, high: s.high, scale: true, ...(s.middle ? { middle: s.middle } : {}) }))];
}
/** A cup's value for an outcome: its rating, or its answer on that scale; null when not given (never a neutral 3). */
export const outcomeOf = (b: Pick<DialBrew, "rating" | "sliders">, id: string): number | null =>
  id === "rating" ? b.rating : b.sliders?.[id] ?? null;

/**
 * One setting against one outcome: a point per cup with both, the average at each value two or more cups share, and how
 * many cups were left out for lacking the outcome or the setting.
 */
export function scatterOf<T extends DialBrew>(brews: T[], x: (b: T) => number | null | undefined, outcome: string): {
  points: { x: number; y: number; brew: T }[]; groups: { x: number; n: number; avg: number }[]; noOutcome: number; noSetting: number;
} {
  let noOutcome = 0, noSetting = 0;
  const points: { x: number; y: number; brew: T }[] = [];
  for (const b of brews) {
    const y = outcomeOf(b, outcome), v = x(b);
    if (y == null) { noOutcome++; continue; }
    if (v == null || !Number.isFinite(v)) { noSetting++; continue; }
    points.push({ x: v, y, brew: b });
  }
  const by = new Map<number, number[]>();
  for (const p of points) by.set(p.x, [...(by.get(p.x) ?? []), p.y]);
  const groups = [...by].filter(([, ys]) => ys.length >= 2).map(([v, ys]) => ({ x: v, n: ys.length, avg: ys.reduce((a, c) => a + c, 0) / ys.length })).sort((a, b) => a.x - b.x);
  return { points, groups, noOutcome, noSetting };
}
/**
 * The scatter's trend line (owner's choice 2026-12-15, replacing a mark per shared value): the average outcome along the setting. A
 * setting with at most `TREND_BINS` values gets a point per value; more get up to that many groups of about equal size (≥ 5 cups each),
 * each at its cups' average setting. Fewer than two points = no line.
 */
export const TREND_BINS = 6;
export function trendOf(points: { x: number; y: number }[]): { x: number; avg: number; n: number; lo: number; hi: number }[] {
  const ps = [...points].sort((a, b) => a.x - b.x);
  const mean = (v: number[]) => v.reduce((a, c) => a + c, 0) / v.length;
  const distinct = [...new Set(ps.map((p) => p.x))];
  let bins: { x: number; y: number }[][];
  if (distinct.length <= TREND_BINS) bins = distinct.map((v) => ps.filter((p) => p.x === v));
  else {
    const k = Math.min(TREND_BINS, Math.floor(ps.length / 5));
    if (k < 2) return [];
    bins = [];
    let start = 0;
    for (let i = 1; i <= k; i++) {
      let end = Math.round((i * ps.length) / k);
      while (end < ps.length && end > 0 && ps[end].x === ps[end - 1].x) end++; // one value never splits across two groups
      if (end > start) bins.push(ps.slice(start, end));
      start = end;
    }
  }
  const out = bins.filter((b) => b.length).map((b) => ({ x: mean(b.map((p) => p.x)), avg: mean(b.map((p) => p.y)), n: b.length, lo: b[0].x, hi: b[b.length - 1].x }));
  return out.length >= 2 ? out : [];
}

/** The value whose cups rated best on average, among values with two or more cups; null when none has two. */
export function bestGroup(groups: { x: number; n: number; avg: number }[]): { x: number; n: number; avg: number } | null {
  return groups.length ? groups.reduce((m, g) => (g.avg > m.avg + 1e-9 || (Math.abs(g.avg - m.avg) < 1e-9 && g.n > m.n) ? g : m)) : null;
}

/** Which cups count: each field is a value to match, or null for any. */
export interface DialFilter { brewer: string | null; grinder: string | null; recipe: string | null; water: string | null; /** `~key`: that filter or one not recorded (Same setup); `key`: exactly it. */ filter: string | null; /** …and the same for the basket. */ basket: string | null }
export const ANY: DialFilter = { brewer: null, grinder: null, recipe: null, water: null, filter: null, basket: null };
/** A cup's value for each filter (ids when linked, else the name it was logged with; "" = none). */
export const FILTER_KEYS: Record<keyof DialFilter, (b: DialBrew) => string> = {
  brewer: (b) => b.brewerId ?? b.brewerName ?? "",
  grinder: (b) => (b.preGround ? PRE_GROUND : b.grinderId ?? b.grinderName ?? ""),
  recipe: (b) => (b.recipeId != null ? `r${b.recipeId}` : b.recipeName ?? ""),
  water: (b) => (b.waterId != null ? `w${b.waterId}` : b.waterName ?? ""),
  filter: (b) => filtersKey(b.filters) ?? "",
  basket: (b) => (basketNameKey(b.basket) ? `${b.brewerId ?? b.brewerName ?? ""}|${basketNameKey(b.basket)}` : ""),
};
/** Cups like this one: the same gear (brewer, grinder, basket and filter, an unrecorded basket or filter counting as the same); recipe and water are left open, so they can be compared (owner's choice). */
export const comparableTo = (b: DialBrew): DialFilter => ({ brewer: FILTER_KEYS.brewer(b), grinder: FILTER_KEYS.grinder(b), recipe: null, water: null, filter: filtersKey(b.filters) && `~${filtersKey(b.filters)}`, basket: FILTER_KEYS.basket(b) ? `~${FILTER_KEYS.basket(b)}` : null });
export function applyFilter<T extends DialBrew>(brews: T[], f: DialFilter): T[] {
  return brews.filter((b) => (Object.keys(f) as (keyof DialFilter)[]).every((k) => f[k] == null || FILTER_KEYS[k](b) === f[k] || ((k === "filter" || k === "basket") && f[k]!.startsWith("~") && ["", f[k]!.slice(1)].includes(FILTER_KEYS[k](b)))));
}
/** The choices for one filter among these cups: value, label, how many cups. */
export function filterOptions(brews: DialBrew[], k: keyof DialFilter): { value: string; label: string; n: number }[] {
  const label: Record<keyof DialFilter, (b: DialBrew) => string | null | undefined> = { brewer: (b) => b.brewerName, grinder: groundWith, recipe: (b) => b.recipeName, water: (b) => b.waterName, filter: (b) => filtersWords(b.filters), basket: (b) => nameOf(b.basket) };
  const m = new Map<string, { value: string; label: string; n: number }>();
  for (const b of brews) { const v = FILTER_KEYS[k](b); const o = m.get(v) ?? { value: v, label: label[k](b) || (k === "water" ? "No water recipe" : k === "filter" ? "Filter not recorded" : k === "basket" ? "Basket not recorded" : `No ${k}`), n: 0 }; o.n++; m.set(v, o); }
  return [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

/* ---------- Next cup: repeat the best known cup, or keep dialing in ---------- */

export interface NextCup<T extends DialBrew> {
  /**
   * repeat: the latest cup is as good as it gets so far; back: an earlier cup like it was better; same: a better cup had
   * exactly the latest's settings (the settings weren't the difference: brew it again); adjust: change one thing.
   */
  kind: "repeat" | "back" | "same" | "adjust";
  latest: T;
  /** The cup to brew again (repeat/back) and how many rated cups were made exactly that way, with their average. */
  target: T | null; support: number; avg: number | null;
  /** What to change from the latest cup to get back to the target (back). */
  back: Change[];
  /** What the latest cup changed from the one before it, when that was two or more things at once. */
  multi: Change[];
  /** The cups weighed: made like the latest (same brewer, grinder and filter), or all when fewer than 2 of those. */
  pool: number; comparable: boolean;
}
/**
 * What to do with the next cup. Over the cups made like the latest one: when the latest rated at least `good` and as
 * high as any, repeat it; when an earlier one rated higher (and at least `good`), go back to it (listing the
 * differences) — or, when that cup had exactly the latest's settings, say so ("same": brew it again before changing
 * anything); else keep dialing in (the card adds one rule-of-thumb change, everything else kept). Null without a
 * rated cup.
 */
export function nextCup<T extends DialBrew>(brews: T[], fmt: Parameters<typeof changesBetween>[2], good: number): NextCup<T> | null {
  const rated = brews.filter((b) => b.rating != null).sort((a, b) => a.brewedAt.localeCompare(b.brewedAt));
  const latest = rated[rated.length - 1];
  if (!latest) return null;
  const like = applyFilter(rated, comparableTo(latest));
  const comparable = like.length >= 2;
  const pool = comparable ? like : rated;
  const prev = pool[pool.length - 2];
  const multi = prev ? changesBetween(prev, latest, fmt) : [];
  const twins = (b: T) => pool.filter((x) => sameWay(x, b));
  const avgOf = (xs: T[]) => xs.reduce((a, x) => a + x.rating!, 0) / xs.length;
  const best = bestCup(pool)!;
  const base = { latest, multi: multi.length >= 2 ? multi : [], pool: pool.length, comparable };
  if (latest.rating! >= good && latest.rating! >= best.brew.rating!) {
    const t = twins(latest);
    return { ...base, kind: "repeat", target: latest, support: t.length, avg: avgOf(t), back: [] };
  }
  if (best.brew.rating! > latest.rating! && best.brew.rating! >= good && sameWay(best.brew, latest)) {
    return { ...base, kind: "same", target: best.brew, support: best.same, avg: best.avg, back: [] };
  }
  if (best.brew.rating! > latest.rating! && best.brew.rating! >= good) {
    return { ...base, kind: "back", target: best.brew, support: best.same, avg: best.avg, back: changesBetween(latest, best.brew, fmt) };
  }
  return { ...base, kind: "adjust", target: null, support: 0, avg: null, back: [] };
}

/* ---------- Compare: the latest cup against the previous one or the best ---------- */

/**
 * The latest rated cup and the one to compare it with. "previous": the latest earlier cup made like it (same brewer
 * and grinder), else the one just before; "best": the best earlier cup like it (bestCup), else the best earlier
 * cup. `comparable` says whether the other cup shares brewer and grinder. Null with fewer than two rated cups.
 */
export function comparePair<T extends DialBrew>(brews: T[], mode: "previous" | "best"): { latest: T; other: T; comparable: boolean } | null {
  const rated = brews.filter((b) => b.rating != null).sort((a, b) => a.brewedAt.localeCompare(b.brewedAt));
  const latest = rated.pop();
  if (!latest || !rated.length) return null;
  const like = applyFilter(rated, comparableTo(latest));
  const pool = like.length ? like : rated;
  const other = mode === "previous" ? pool[pool.length - 1] : bestCup(pool)!.brew;
  return { latest, other, comparable: like.length > 0 };
}
