// The water amounts a Fellow Aiden can be set to. Fellow doesn't publish them. In cups (its default) the dial moves in half
// cups of 150 ml; with precise units on, the single-serve basket has 150–450 ml by 10 and the batch one 500–1500 ml by 50 (read off an Aiden, 2026-12-27). So they're
// defaults a person can change (`settings.aidenWater`, Settings → Brewing → Fellow Aiden), never a limit on what's saved.
// Each basket has its own list (owner's choice 2026-12-25); no amount is on both unless a person's own lists overlap.
import { AIDEN_LIMITS, type AidenBasket } from "./aiden.js";
export interface AmountRange { from: number; to: number; step: number }
export interface AidenWater {
  /** What the Aiden's own screen is set to. */
  units: "ml" | "cups";
  /** The single-serve basket's amounts; null = the defaults below. */
  ml: AmountRange[] | null; cups: AmountRange[] | null; mlPerCup: number | null;
  /** The batch basket's. Missing (saved before each basket had its own list) = what `ml` / `cups` has above the single-serve basket. */
  mlBatch?: AmountRange[] | null; cupsBatch?: AmountRange[] | null;
}
export const BATCH_KEY = { ml: "mlBatch", cups: "cupsBatch" } as const;
export const DEFAULT_AIDEN_WATER: AidenWater = { units: "ml", ml: null, cups: null, mlPerCup: null, mlBatch: null, cupsBatch: null };
export const AIDEN_ML: Record<AidenBasket, AmountRange[]> = { ss: [{ from: 150, to: 450, step: 10 }], batch: [{ from: 500, to: 1500, step: 50 }] };
export const AIDEN_CUPS: Record<AidenBasket, AmountRange[]> = { ss: [{ from: 1, to: 3, step: 0.5 }], batch: [{ from: 3.5, to: 10, step: 0.5 }] };
export const AIDEN_ML_PER_CUP = 150;

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const expand = (list: AmountRange[]) => [...new Set(list.flatMap((r) => Array.from({ length: Math.floor((r.to - r.from) / r.step + 1e-9) + 1 }, (_, i) => round(r.from + i * r.step, 3))))].sort((a, b) => a - b);

/** The tank's MAX line (Fellow's guide): no amount above it can be brewed, whatever the list says. */
export const AIDEN_TANK_ML = 1500;
/** Ranges cut to what's up to `max`, and what's above it. */
function splitRanges(list: AmountRange[], max: number): { low: AmountRange[]; high: AmountRange[] } {
  const low: AmountRange[] = [], high: AmountRange[] = [];
  for (const r of list) {
    if (r.to <= max + 1e-9) { low.push(r); continue; }
    if (r.from > max + 1e-9) { high.push(r); continue; }
    const last = round(r.from + Math.floor((max - r.from) / r.step + 1e-9) * r.step, 3);
    low.push({ ...r, to: last });
    if (last + r.step <= r.to + 1e-9) high.push({ ...r, from: round(last + r.step, 3) });
  }
  return { low, high };
}
/** Each basket's amounts, in the Aiden's units: the person's, else the defaults. */
export function basketRanges(w: AidenWater): Record<AidenBasket, AmountRange[]> {
  const usual = w.units === "ml" ? AIDEN_ML : AIDEN_CUPS, max = AIDEN_LIMITS.singleServeMaxG / (w.units === "ml" ? 1 : w.mlPerCup ?? AIDEN_ML_PER_CUP);
  const own = splitRanges(w[w.units] ?? usual.ss, max), old = w[w.units] ? own.high : [];
  return { ss: own.low.length ? own.low : usual.ss, batch: w[BATCH_KEY[w.units]] ?? (old.length ? old : usual.batch) };
}
/** Why these settings can't be used: a basket left without a single amount it can brew (such as cups of 500 ml). */
export function aidenWaterProblem(w: AidenWater): string | null {
  const per = w.units === "ml" ? 1 : w.mlPerCup ?? AIDEN_ML_PER_CUP, by = basketRanges(w);
  for (const [k, max, name] of [["ss", AIDEN_LIMITS.singleServeMaxG, "single-serve"], ["batch", AIDEN_TANK_ML, "batch"]] as const)
    if (!expand(by[k]).some((n) => n * per <= max)) return `That leaves the ${name} basket no amount it can brew (it takes up to ${max} ml).`;
  return null;
}
/** Every amount the dial offers, for one basket or both: its water in grams (1 ml = 1 g) and what the Aiden's screen shows. */
export function aidenAmounts(w: AidenWater, basket?: AidenBasket): { g: number; label: string }[] {
  const per = w.mlPerCup ?? AIDEN_ML_PER_CUP, by = basketRanges(w);
  const of = (k: AidenBasket) => expand(by[k]).map((n) => (w.units === "ml" ? { g: n, label: `${n} ml` } : { g: round(n * per), label: `${cupsWords(n)} (${round(n * per)} ml)` }))
    .filter((a) => a.g <= (k === "ss" ? AIDEN_LIMITS.singleServeMaxG : AIDEN_TANK_ML));
  // Settings that leave a basket nothing (saved before they were checked): the defaults, so a brew always has an amount.
  const some = (k: AidenBasket) => { const list = of(k); return list.length ? list : expand(AIDEN_ML[k]).map((n) => ({ g: n, label: `${n} ml` })); };
  if (basket) return some(basket);
  return [...new Map([...some("ss"), ...some("batch")].map((a) => [a.g, a])).values()].sort((a, b) => a.g - b.g);
}
/** The basket a brew uses: the one picked, while the dial has the water for it, else the other (300 ml isn't a batch, 900 ml isn't a single). */
export function basketAt(waterG: number, pick: AidenBasket, w: AidenWater): AidenBasket {
  const g = fitAidenWater(waterG, w)?.nearest.g, other: AidenBasket = pick === "ss" ? "batch" : "ss";
  const has = (k: AidenBasket) => aidenAmounts(w, k).some((a) => a.g === g);
  return has(pick) || !has(other) ? pick : other;
}
export function cupsWords(c: number): string {
  const whole = Math.floor(c), part = ({ 0.25: "¼", 0.5: "½", 0.75: "¾" } as Record<number, string>)[round(c - whole, 3)];
  return `${part ? `${whole || ""}${part}` : c === whole ? whole : c} ${c > 1 ? "cups" : "cup"}`;
}

export interface AidenFit { exact: boolean; nearest: { g: number; label: string }; below: { g: number; label: string } | null; above: { g: number; label: string } | null }
/** How a water amount sits on the Aiden's dial: exactly on it, or between two amounts (a tie goes to the larger). */
export function fitAidenWater(waterG: number, w: AidenWater, basket?: AidenBasket): AidenFit | null {
  const all = aidenAmounts(w, basket);
  if (!all.length || !(waterG > 0)) return null;
  const on = all.find((a) => Math.abs(a.g - waterG) < 0.05);
  if (on) return { exact: true, nearest: on, below: null, above: null };
  const below = [...all].reverse().find((a) => a.g < waterG) ?? null, above = all.find((a) => a.g > waterG) ?? null;
  return { exact: false, nearest: !below || (above && above.g - waterG <= waterG - below.g) ? above! : below, below, above };
}
/** The coffee that keeps this ratio at another water amount. */
export const coffeeFor = (waterG: number, ratio: number) => round(waterG / ratio);

export const rangesText = (list: AmountRange[]) => list.map((r) => (r.from === r.to ? `${r.from}` : `${r.from}–${r.to} by ${r.step}`)).join(", ");
/** "150–450 by 10, 500–1500 by 50" → ranges, or null when it doesn't read. */
export function parseRanges(text: string): AmountRange[] | null {
  const out: AmountRange[] = [];
  for (const part of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const n = "(\\d+(?:\\.\\d+)?)", m = new RegExp(`^${n}(?:\\s*(?:-|–|to)\\s*${n}\\s*(?:by|/)\\s*${n})?$`, "i").exec(part);
    if (!m) return null;
    const r = m[2] == null ? { from: Number(m[1]), to: Number(m[1]), step: 1 } : { from: Number(m[1]), to: Number(m[2]), step: Number(m[3]) };
    if (!validRange(r)) return null;
    out.push(r);
  }
  return out.length && out.length <= 10 ? out : null;
}
export const validRange = (r: AmountRange) => r.from > 0 && r.to >= r.from && r.to <= 5000 && r.step >= 0.1 && (r.to - r.from) / r.step <= 2000;

/** For AI prompts. */
export function aidenWaterText(w: AidenWater): string {
  const by = basketRanges(w), lists = `single-serve basket ${rangesText(by.ss)}; batch basket ${rangesText(by.batch)}`;
  return w.units === "ml" ? `The Aiden can only be set to these water amounts (ml = g): ${lists}.`
    : `The Aiden is set in cups of ${w.mlPerCup ?? AIDEN_ML_PER_CUP} g of water, and only to these (cups): ${lists}.`;
}
