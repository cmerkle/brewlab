// Brew improvement suggestions: what to change next time, from how a brew tasted and went.
// The words and the rules of thumb are data (catalog/brew-vocab.json); this turns a brew's tags and
// ratings into at most a couple of concrete changes. The AI path (server, llm.ts) returns the same
// `Advice` shape, so the app shows and applies both the same way.
import type { PrepStepDef } from "./puckprep.js";
import { isBlade } from "./blade.js";
import type { Step } from "./brew.js";
import { aidenRatioTrial } from "./aidenfit.js";
import { basketOf, pulsesLogged } from "./aiden.js";
import type { AidenWater } from "./aidenwater.js";
import type { FiltersUsed } from "./coffeefilter.js";
import type { AccessoryKind } from "./gear.js";
import type { DrinkWord, MilkWord } from "./drinks.js";
import { againstTarget, targetWords } from "./target.js";
import { dialToValue, moveGrind, trialGrindMove, type GrinderLike, type Method } from "./grind.js";
import type { GrindSizeWords } from "./grindsize.js";

export const LEANS = ["under", "over", "slow", "fast", "uneven", "weak", "strong"] as const;
export type Lean = (typeof LEANS)[number];

export type LeanChange = (
  | { kind: "grind"; percent: number }
  | { kind: "temp"; deltaC: number }
  | { kind: "dose"; percent: number }
  | { kind: "water"; percent: number }
  | { kind: "technique"; text: string }
) & { methods?: Method[] };

export interface BrewWord { label: string; leans?: Lean[]; aliases?: string[]; good?: boolean; tip?: string; fewerPours?: boolean; tipMethods?: Method[] }
export interface BrewVocab {
  version: number;
  leans: Record<Lean, { label: string; why: string; changes: LeanChange[] }>;
  taste: BrewWord[];
  process: BrewWord[];
  flowMethods?: Method[];
  limits: { tempMinC: number; tempMaxC: number; maxChanges: number; grindTrialMaxPct?: { espresso: number; other: number }; grindTrialMinPct?: number; espressoGrindFactor?: number; pairedFilterWaterPct?: number };
  /** Scales a cup is placed on, between two words (stored 1–5, 3 = the middle): sour ↔ bitter, weak ↔ strong … */
  sliders: SliderDef[];
  /** The ratio card's buttons for methods with their own; the rest use FILTER_RATIOS (brew.ts). */
  /** What a new recipe and Log a brew start with, per method. */
  starts?: Partial<Record<Method, { doseG?: number; ratio: number; step: string }>>;
  quickRatios?: Partial<Record<Method, number[]>>;
  /** Milk drinks (src/shared/drinks.ts). */
  drinkMethods?: Method[];
  /** Types of accessory in Gear. */
  accessories?: AccessoryKind[];
  methodDrinks?: Partial<Record<Method, string>>;
  /** Where the coffee filter field asks for a place, isn't shown, or waits behind a button (src/shared/coffeefilter.ts). */
  filterPlaceMethods?: Method[];
  /** Puck prep (puckprep.ts): the steps, and the methods that ask about it. */
  prepSteps?: PrepStepDef[];
  prepMethods?: Method[];
  /** What baskets can be called, the word a method's brewers start with, and how far over a basket's size a dose may go before it's called too big. */
  basketWords?: string[];
  basketNames?: Partial<Record<Method, string>>;
  basketRoomG?: number;
  filterNoMethods?: Method[];
  filterBuiltInMethods?: Method[];
  drinks?: DrinkWord[];
  milkTypes?: MilkWord[];
  /** Grind sizes in words and the ones each method takes (src/shared/grindsize.ts). */
  grindSizes?: GrindSizeWords["grindSizes"];
  sizesFor?: GrindSizeWords["sizesFor"];
}
/**
 * A scale between two words. `dialIn` scales have a target (the `middle`, or the `high` end) and say what being off it
 * points to (`lowLeans` / `highLeans`, the rules' causes); `flavour` scales describe the coffee and change nothing.
 * `retired` scales aren't asked any more but still show on the brews that have them.
 */
export interface SliderDef {
  id: string; label: string; low: string; high: string;
  kind?: "dialIn" | "flavour"; middle?: string; target?: "middle" | "high"; lowLeans?: Lean[]; highLeans?: Lean[]; retired?: boolean;
  /** The five stops in words, where "leaning <word>" wouldn't make sense (a scale from "None"). */
  steps?: string[];
  /** Its end words don't say what it measures ("faint" … "pronounced"): lists and pickers show the label with them. */
  named?: boolean;
}
/** The words for a stop on a scale (1–5): "very sour", "a bit sour", "balanced", …; a flavour scale: "light", "leaning light", … */
export function stepWord(d: SliderDef, n: number): string {
  if (d.steps) return d.steps[n - 1];
  const low = d.low.toLowerCase(), high = d.high.toLowerCase();
  if (n === 3) return (d.middle ?? `between ${d.low} and ${d.high}`).toLowerCase();
  if (d.kind !== "dialIn") return n === 1 ? low : n === 5 ? high : `leaning ${n === 2 ? low : high}`;
  if (d.target === "high") return n === 5 ? high : n === 4 ? `fairly ${high}` : n === 2 ? `a bit ${low}` : low;
  return n === 1 ? `very ${low}` : n === 2 ? `a bit ${low}` : n === 4 ? `a bit ${high}` : `very ${high}`;
}
/** How far a dial-in answer is from its scale's target (0 = on it), and which way it leans. */
export function offTarget(d: SliderDef, n: number): { by: number; leans: Lean[] } {
  if (d.kind !== "dialIn") return { by: 0, leans: [] };
  const t = d.target === "high" ? 5 : 3, by = Math.abs(n - t);
  return { by, leans: by === 0 ? [] : n < t ? d.lowLeans ?? [] : d.highLeans ?? [] };
}
/** A brew's slider scores by slider id, 1–5 (whole numbers). */
export type SliderScores = Record<string, number>;

/** One change to make next time. Numbers are the brew's own units: grind dial, °C, grams. */
export interface AdviceChange {
  kind: "grind" | "temp" | "dose" | "water" | "technique" | "filter";
  from: number | null;
  to: number | null;
  /** `filter`: the coffee filter to use, and what the brew used. */
  filters?: FiltersUsed;
  fromFilters?: FiltersUsed;
  /** A technique for a brewer that pours by itself: the number of pulses to set in its program. */
  pulses?: number | null;
  /** The grinder a grind change is for (its dial). */
  grinderId?: string | null;
  /** What to do, in words (always set; the app shows numbers itself when there are some). */
  text: string;
  why: string;
}
export interface Advice {
  basis: "rules" | "ai";
  /** A lean id, "good" (nothing to change) or "unclear" (nothing points one way). */
  diagnosis: string;
  headline: string;
  changes: AdviceChange[];
  note?: string | null;
}

/** Brew improvement suggestions (per person; Settings → Brewing → Brew suggestions). */
export interface BrewAdviceSettings {
  enabled: boolean;
  /** "off": only when the brew was rated below `belowRating` or a tag points to a problem. */
  when: "off" | "always";
  belowRating: number;
  /** Use the AI provider when there is one (else the rules of thumb). */
  useAi: boolean;
}
export const DEFAULT_BREW_ADVICE: BrewAdviceSettings = { enabled: false, when: "off", belowRating: 4, useAi: true };

/** What a suggestion is made from. Tags come from everyone who drank it (taste) and the brewer (process). */
export interface AdviceInput {
  ratings: number[];
  tasteTags: string[];
  processTags: string[];
  steps?: readonly Step[] | null;
  /** Each drinker's scale answers (`sliders`); the dial-in ones point to causes like tags do. */
  sliders?: SliderScores[];
  doseG: number | null;
  waterG: number | null;
  tempC: number | null;
  grindSetting: number | null;
  method: Method | null;
  grinder: GrinderLike | null;
  /** The coffee was bought ground: its grind can't be changed. */
  ground?: boolean;
  /** The brewer pours by itself from a program (a Fellow Aiden): nothing to do by hand, temperatures in half degrees. */
  programmed?: boolean;
  /** The brewer brews by itself once started (a drip machine): nothing to pour, bloom or swirl. */
  automatic?: boolean;
  /** The water amounts that brewer can be set to: a change of coffee or water is made one it can brew. */
  aidenWater?: AidenWater;
  /** The brew's total time and the target it was brewed to (seconds): outside the target points to fast or slow flow. */
  totalTimeSec?: number | null;
  targetSec?: number | null;
  /** % of the target, either side, that still counts as on target (`settings.targetMarginPct`). */
  targetMarginPct?: number;
  /** One of the person's filters that ran faster in their own brews like this one (`filterTrial`), for a brew that ran slow. */
  filterTrial?: AdviceChange | null;
  /** The most coffee its basket takes, when it says: never advise more. */
  maxDoseG?: number | null;
}

const norm = (s: string) => s.trim().toLowerCase();
/** The vocab word a tag is (by label or alias), if any. */
export function findWord(words: BrewWord[], tag: string): BrewWord | null {
  const t = norm(tag);
  return words.find((w) => norm(w.label) === t || (w.aliases ?? []).some((a) => norm(a) === t)) ?? null;
}

/** Which causes the tags point to, with the words behind each (most mentioned first). */
export function leansOf(input: Pick<AdviceInput, "tasteTags" | "processTags" | "sliders" | "totalTimeSec" | "targetSec" | "targetMarginPct"> & Partial<Pick<AdviceInput, "method" | "ratings">>, vocab: BrewVocab,
  belowRating = DEFAULT_BREW_ADVICE.belowRating): { lean: Lean; words: string[] }[] {
  const m = new Map<Lean, string[]>();
  const add = (tags: string[], words: BrewWord[]) => {
    for (const tag of tags) {
      const w = findWord(words, tag);
      for (const l of w?.leans ?? []) m.set(l, [...(m.get(l) ?? []), w!.label]);
    }
  };
  add(input.tasteTags, vocab.taste);
  add(input.processTags, vocab.process);
  for (const sc of input.sliders ?? []) for (const d of vocab.sliders) {
    const n = sc?.[d.id];
    if (n == null || d.retired) continue;
    for (const l of offTarget(d, n).leans) {
      // Slight muddiness alone does not diagnose uneven flow over more specific feedback.
      if (d.id === "clarity" && n > 1 && ((sc.extraction != null && sc.extraction !== 3) || (sc.strength != null && sc.strength !== 3))) continue;
      m.set(l, [...(m.get(l) ?? []), stepWord(d, n)]);
    }
  }
  // Timing can support other evidence or guide a poorly rated brew with no tasting notes.
  const ratings = input.ratings ?? [];
  const tastedWell = (input.sliders ?? []).some((scores) => scores.extraction === 3 && (scores.strength == null || scores.strength === 3))
    || ratings.some((rating) => rating >= belowRating)
    || input.tasteTags.some((tag) => findWord(vocab.taste, tag)?.good);
  if (!tastedWell && input.method && vocab.flowMethods?.includes(input.method) && input.targetSec != null && input.totalTimeSec != null) {
    const at = againstTarget(input.totalTimeSec, input.targetSec, input.targetMarginPct);
    if (at.state !== "in") {
      const lean: Lean = at.state === "short" ? "fast" : "slow";
      // Time by itself is weaker evidence than observed taste or flow.
      const supportsTaste = m.has(lean === "fast" ? "under" : "over");
      const contradictsTasteOrFlow = m.has(lean === "fast" ? "over" : "under") || m.has(lean === "fast" ? "slow" : "fast");
      if (!contradictsTasteOrFlow && (!m.size || m.has(lean) || supportsTaste)) {
        m.set(lean, [...(m.get(lean) ?? []), targetWords(input.totalTimeSec, input.targetSec, input.targetMarginPct)]);
      }
    }
  }
  // Sour and bitter together is the classic sign of uneven extraction (channeling): some of the
  // coffee over-, some under-extracted. Fix the evenness before moving the grind either way.
  if ((m.has("under") && m.has("over")) || (m.has("slow") && (m.has("fast") || m.has("under"))) || (m.has("fast") && m.has("over"))) {
    const conflicting = ["under", "over", "slow", "fast"] as const;
    m.set("uneven", [...(m.get("uneven") ?? []), ...conflicting.flatMap((lean) => m.get(lean) ?? [])]);
    for (const lean of conflicting) m.delete(lean);
  }
  if (m.has("weak") && m.has("strong")) { m.delete("weak"); m.delete("strong"); }
  // Flow first (it explains the taste), then evenness, then extraction, then strength.
  const order: Lean[] = ["slow", "fast", "uneven", "over", "under", "weak", "strong"];
  return [...m.entries()]
    .map(([lean, words]) => ({ lean, words: [...new Set(words)] }))
    .sort((a, b) => Number(b.lean === "uneven") - Number(a.lean === "uneven") || b.words.length - a.words.length || order.indexOf(a.lean) - order.indexOf(b.lean));
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Whether a brew needs a suggestion under "only when something's off". */
export function somethingOff(input: AdviceInput, vocab: BrewVocab, s: Pick<BrewAdviceSettings, "belowRating">): boolean {
  const r = avg(input.ratings);
  return (r != null && r < s.belowRating) || leansOf(input, vocab, s.belowRating).length > 0;
}

const list = (ws: string[]) => (ws.length <= 1 ? ws.join("") : `${ws.slice(0, -1).join(", ")} and ${ws.at(-1)}`);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Start with a clear move on a poor brew and use smaller trials when tuning a good cup. */
export function adviceTrialScale(input: AdviceInput, belowRating = DEFAULT_BREW_ADVICE.belowRating): number {
  const rating = avg(input.ratings);
  const axes = (input.sliders ?? []).flatMap((scores) => [scores.extraction, scores.strength]).filter((value) => value != null);
  if ((rating != null && rating < belowRating) || axes.some((value) => value === 1 || value === 5)) return 2;
  return rating != null || axes.length ? 1 : 2;
}

/** Seen to run slow (a "slow drawdown" or "clogged filter" note), with nothing else pointing the other way. */
const ranSlow = (input: AdviceInput, leans: { lean: Lean }[], vocab: BrewVocab) =>
  leans.some(({ lean }) => lean === "slow") && input.processTags.some((tag) => findWord(vocab.process, tag)?.leans?.includes("slow"));

/** The rules-of-thumb suggestion (no AI). */
export function adviseFromRules(input: AdviceInput, vocab: BrewVocab, belowRating = DEFAULT_BREW_ADVICE.belowRating,
  scale = adviceTrialScale(input, belowRating)): Advice {
  const leans = leansOf(input, vocab, belowRating);
  const r = avg(input.ratings);
  if (!leans.length) {
    const good = [...input.tasteTags.map((t) => findWord(vocab.taste, t)), ...input.processTags.map((t) => findWord(vocab.process, t))].some((w) => w?.good);
    if (r != null ? r >= belowRating : good)
      return { basis: "rules", diagnosis: "good", headline: "Nothing to change", changes: [], note: "Nothing in this brew points to a problem: brew it the same way next time." };
    return {
      basis: "rules", diagnosis: "unclear", headline: "Not sure what to change", changes: [],
      note: "Nothing in the tags points one way. Add how it tasted and how it went (sour, bitter, fast drawdown…) and the suggestion can say what to change.",
    };
  }
  if (input.filterTrial && ranSlow(input, leans, vocab))
    return { basis: "rules", diagnosis: "slow", headline: vocab.leans.slow.label, changes: [input.filterTrial], note: null };
  for (const tag of input.processTags) {
    const word = findWord(vocab.process, tag);
    if (!word?.tip || input.automatic || (input.programmed && !word.fewerPours) || (word.tipMethods && !input.programmed && (!input.method || !word.tipMethods.includes(input.method)))) continue;
    const text = techniqueTrial(input, word);
    const lean = word.leans?.[0];
    if (text && lean) return { basis: "rules", diagnosis: lean, headline: vocab.leans[lean].label,
      changes: [{ kind: "technique", from: null, to: null, text: text.text, ...(text.pulses ? { pulses: text.pulses } : {}), why: `You noted ${word.label}.` }], note: null };
  }
  const percolation = input.method === "pourover" || input.method === "batch" || input.method === "rapid";
  const espresso = input.method === "espresso";
  const observedFlow = input.processTags.some((tag) => findWord(vocab.process, tag)?.leans?.some((lean) =>
    lean === "uneven" || lean === "fast" || lean === "slow"));
  if ((espresso || percolation) && !observedFlow && !leans.some(({ lean }) => lean === "uneven")) {
    const sour = leans.some(({ lean }) => lean === "under");
    const bitter = leans.some(({ lean }) => lean === "over");
    const strength = leans.find(({ lean }) => (sour && lean === "strong") || (bitter && lean === "weak"));
    if (strength) {
      const change = espresso ? vocab.leans[strength.lean].changes.find((c) => c.kind === "water")
        : { kind: "water" as const, percent: (sour ? 1 : -1) * (vocab.limits.pairedFilterWaterPct ?? 3) };
      const amount = espresso ? "yield" : "brew water";
      const why = sour ? `More ${amount} at the same dose can extract more while making the cup less concentrated.`
        : `Less ${amount} at the same dose can limit extraction while making the cup more concentrated.`;
      const trial = change && make(change, input, vocab, why, scale);
      if (trial) return { basis: "rules", diagnosis: strength.lean, headline: sour ? "Sour and strong" : "Bitter and weak", changes: [trial], note: null };
    }
  }
  const max = vocab.limits.maxChanges;
  const changes: AdviceChange[] = [];
  const taken = new Set<string>();
  for (const { lean, words } of leans) {
    const def = vocab.leans[lean];
    const why = `${list(words).replace(/^./, (c) => c.toUpperCase())} ${def.why}.`;
    for (const c of def.changes) {
      if (changes.length >= max || taken.has(c.kind)) continue;
      if ((input.programmed || input.automatic) && c.kind === "technique" && c.methods) continue; // advice about pouring or stirring by hand
      if (c.methods && (!input.method || !c.methods.includes(input.method))) continue;
      const made = make(c, input, vocab, why, scale);
      if (made) { changes.push(made); taken.add(c.kind); }
    }
    if (changes.length >= max) break;
  }
  const top = vocab.leans[leans[0].lean];
  // Pre-ground coffee where only the grind would help: say so rather than nothing.
  const grind = input.ground && !changes.length ? top.changes.find((c) => c.kind === "grind") : null;
  return { basis: "rules", diagnosis: leans[0].lean, headline: top.label, changes,
    note: grind ? `This coffee was bought ground, so its grind can't change. A ${grind.percent < 0 ? "finer" : "coarser"} grind would suit this brew better the next time you buy it.` : null };
}

/** A change between two brews (`bracketAdvice`), made one the Aiden can brew; other brewers' pass through. */
export function fitBracketToAiden(advice: Advice | null, input: AdviceInput): Advice | null {
  const c = advice?.changes[0];
  if (!c || (c.kind !== "water" && c.kind !== "dose") || c.to == null || !input.aidenWater || !input.doseG || !input.waterG) return advice;
  // Only a half-step ratio between the two brews: without one there is nothing to split.
  const fits = aidenRatioTrial({ kind: c.kind, to: c.to }, input.doseG, input.waterG, basketOf(input.waterG, input.method), input.method === "coldbrew"), ratio = fits && input.waterG / fits.to;
  const now = input.waterG / input.doseG, half = Math.abs((c.kind === "water" ? c.to / input.doseG : input.waterG / c.to) - now);
  return fits && Math.abs(ratio! - now) < 2 * half - 0.05 ? { ...advice!, changes: [doseChange(input, fits.to, c.why)] } : null;
}

function techniqueTrial(input: AdviceInput, word: BrewWord): { text: string; pulses?: number } | null {
  if (!word.fewerPours) return word.tip ? { text: word.tip } : null;
  if (input.programmed) {
    const now = pulsesLogged(input.steps);
    return now != null && now > 1 ? { text: pulsesText(now, now - 1), pulses: now - 1 } : null;
  }
  let cumulative = 0, pours = 0;
  for (const step of input.steps ?? []) {
    if (step.targetWaterG != null && step.targetWaterG > cumulative) {
      cumulative = step.targetWaterG;
      pours++;
    }
  }
  // Leave the first pour (usually the bloom) alone. Combine the last two pours only if both exist.
  return pours >= 3
    ? { text: `Keep the first pour. Combine the last two pours into one to make ${pours - 1} pours total, keeping the total water, dose, grind and temperature the same.` }
    : null;
}

export const pulsesText = (from: number, to: number) =>
  `Set the Aiden to ${to === 1 ? "one pulse" : `${to} pulses`} instead of ${from}, keeping the water, coffee, grind and temperature the same.`;

/** More coffee than the brew's basket takes. */
export const overBasket = (b: Pick<AdviceInput, "doseG" | "maxDoseG">, to: number) => b.maxDoseG != null && to > b.maxDoseG && to > (b.doseG ?? 0);
export const doseChange = (b: AdviceInput, to: number, why: string): AdviceChange => ({ kind: "dose", from: b.doseG, to,
  text: `Use ${to > b.doseG! ? "more" : "less"} coffee${b.waterG ? ` for 1:${round1(b.waterG / to)}` : ""} (same water)`, why });

function make(c: LeanChange, b: AdviceInput, vocab: BrewVocab, why: string, scale: number): AdviceChange | null {
  switch (c.kind) {
    case "grind": {
      if (b.ground) return null;
      const word = c.percent < 0 ? "finer" : "coarser";
      if (b.grinder && !isBlade(b.grinder) && b.method && b.grindSetting != null) {
        const factor = b.method === "espresso" ? vocab.limits.espressoGrindFactor ?? 0.25 : 1;
        const amount = trialGrindMove(b.grinder, b.method, b.grindSetting, c.percent * scale * factor);
        const s = amount == null ? null : moveGrind(b.grinder, b.grindSetting, Math.sign(c.percent) * amount);
        if (s && amount != null && Math.abs(dialToValue(b.grinder, s.dial) - dialToValue(b.grinder, b.grindSetting)) + 1e-9 >= amount)
          return { kind: "grind", from: b.grindSetting, to: s.dial, grinderId: b.grinder.id, text: `Grind ${word}`, why };
        return null; // no usable move on this grinder
      }
      // A blade grinder: the time is the only thing to change, and by how much is judged by eye.
      if (isBlade(b.grinder)) return { kind: "grind", from: null, to: null, grinderId: b.grinder!.id, text: `Grind a little ${c.percent < 0 ? "longer" : "shorter"} (${word})`, why };
      return { kind: "grind", from: null, to: null, grinderId: b.grinder?.id ?? null, text: `Grind a little ${word}`, why };
    }
    case "temp": {
      const word = c.deltaC > 0 ? "hotter" : "cooler";
      if (b.tempC == null) return { kind: "temp", from: null, to: null, text: `Use slightly ${word} water`, why };
      const aim = Math.min(b.programmed ? 99 : vocab.limits.tempMaxC, Math.max(vocab.limits.tempMinC, b.tempC + c.deltaC * scale));
      const to = b.programmed ? Math.round(aim * 2) / 2 : aim;
      return (to - b.tempC) * c.deltaC <= 0 ? null : { kind: "temp", from: b.tempC, to, text: `Use ${word} water`, why };
    }
    case "dose": {
      const word = c.percent > 0 ? "more" : "less";
      if (b.doseG == null) return { kind: "dose", from: null, to: null, text: `Use a little ${word} coffee`, why };
      const to = round1(b.doseG * (1 + c.percent * scale / 100));
      if (overBasket(b, to)) return null;
      if (b.aidenWater && b.waterG) {
        const fits = aidenRatioTrial({ kind: "dose", to }, b.doseG, b.waterG, basketOf(b.waterG, b.method), b.method === "coldbrew"); // one of the Aiden's half-step ratios
        return fits && doseChange(b, fits.to, why);
      }
      return to === b.doseG ? null : doseChange(b, to, why);
    }
    case "water": {
      const word = c.percent > 0 ? "more" : "less";
      const amount = b.method === "espresso" ? "yield" : "water";
      if (b.waterG == null) return { kind: "water", from: null, to: null, text: `Use ${word} ${amount} at the same dose`, why };
      const to = round1(b.waterG * (1 + c.percent * scale / 100));
      if (b.aidenWater && b.doseG) {
        const fits = aidenRatioTrial({ kind: "water", to }, b.doseG, b.waterG, basketOf(b.waterG, b.method), b.method === "coldbrew");
        return fits && doseChange(b, fits.to, `${why} The Aiden has set water amounts, so the coffee changes.`);
      }
      const ratio = b.doseG ? ` for 1:${round1(to / b.doseG)}` : "";
      return to === b.waterG ? null : { kind: "water", from: b.waterG, to, text: `Use ${word} ${amount}${ratio} (same dose)`, why };
    }
    case "technique":
      return { kind: "technique", from: null, to: null, text: c.text, why };
  }
}
