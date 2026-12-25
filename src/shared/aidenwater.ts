// The water amounts a Fellow Aiden can be set to. Fellow doesn't publish them. In cups (its default) the dial moves in half
// cups of 150 ml; with precise units on, owners report 10 ml steps up to 450 ml, then 50 ml steps from 500 ml. So they're
// defaults a person can change (`settings.aidenWater`, Settings → Brewing → Fellow Aiden), never a limit on what's saved.
export interface AmountRange { from: number; to: number; step: number }
export interface AidenWater {
  /** What the Aiden's own screen is set to. */
  units: "ml" | "cups";
  /** null = the defaults below. */
  ml: AmountRange[] | null; cups: AmountRange[] | null; mlPerCup: number | null;
}
export const DEFAULT_AIDEN_WATER: AidenWater = { units: "ml", ml: null, cups: null, mlPerCup: null };
export const AIDEN_ML: AmountRange[] = [{ from: 150, to: 450, step: 10 }, { from: 500, to: 1500, step: 50 }];
export const AIDEN_CUPS: AmountRange[] = [{ from: 1, to: 10, step: 0.5 }];
export const AIDEN_ML_PER_CUP = 150;

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const expand = (list: AmountRange[]) => [...new Set(list.flatMap((r) => Array.from({ length: Math.floor((r.to - r.from) / r.step + 1e-9) + 1 }, (_, i) => round(r.from + i * r.step, 3))))].sort((a, b) => a - b);

/** The tank's MAX line (Fellow's guide): no amount above it can be brewed, whatever the list says. */
export const AIDEN_TANK_ML = 1500;
/** Every amount the dial offers: its water in grams (1 ml = 1 g) and what the Aiden's screen shows. */
export function aidenAmounts(w: AidenWater): { g: number; label: string }[] {
  const per = w.mlPerCup ?? AIDEN_ML_PER_CUP;
  return (w.units === "ml" ? expand(w.ml ?? AIDEN_ML).map((g) => ({ g, label: `${g} ml` }))
    : expand(w.cups ?? AIDEN_CUPS).map((c) => ({ g: round(c * per), label: `${cupsWords(c)} (${round(c * per)} ml)` }))).filter((a) => a.g <= AIDEN_TANK_ML);
}
export function cupsWords(c: number): string {
  const whole = Math.floor(c), part = ({ 0.25: "¼", 0.5: "½", 0.75: "¾" } as Record<number, string>)[round(c - whole, 3)];
  return `${part ? `${whole || ""}${part}` : c === whole ? whole : c} ${c > 1 ? "cups" : "cup"}`;
}

export interface AidenFit { exact: boolean; nearest: { g: number; label: string }; below: { g: number; label: string } | null; above: { g: number; label: string } | null }
/** How a water amount sits on the Aiden's dial: exactly on it, or between two amounts (a tie goes to the larger). */
export function fitAidenWater(waterG: number, w: AidenWater): AidenFit | null {
  const all = aidenAmounts(w);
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
export const aidenWaterText = (w: AidenWater) => w.units === "ml"
  ? `The Aiden can only be set to these water amounts (ml = g): ${rangesText(w.ml ?? AIDEN_ML)}.`
  : `The Aiden is set in cups of ${w.mlPerCup ?? AIDEN_ML_PER_CUP} g of water, and only to these: ${rangesText(w.cups ?? AIDEN_CUPS)} cups.`;
