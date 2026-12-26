// A recipe for a Fellow Aiden is its brew profile: the same water, ratio, bloom, pulses and temperatures, all ones the Aiden has.
// `asAidenRecipe` makes a recipe from elsewhere one of those and says what changed; nothing is saved until the person does.
import { scaleSteps, type Step } from "./brew.js";
import { AIDEN_LIMITS, aidenRatio, aidenSteps, aidenTitle, basketOf, basketTemp, basketTemps, BASKET_METHOD, bothBaskets, eitherBasket, maxDose, pulsesLogged, recipeFromProfile, recipeProgram, type AidenBasket, type AidenProfile, type ProfileSource, type RecipeAiden } from "./aiden.js";
import { AIDEN_TANK_ML, basketAt, coffeeFor, fitAidenWater, type AidenWater } from "./aidenwater.js";

/**
 * What a brew's amounts become on the Aiden's dial, and whether it can go ahead. The ratio holds, or the coffee when that's locked;
 * locked water that isn't on the dial is for the person to change (`choose`). `over`: more coffee than the basket it's brewed in takes.
 */
export function aidenAmountsFor(dose: number, water: number, lock: "ratio" | "dose" | "water" | null, w: AidenWater, basket: AidenBasket, cold = false) {
  const fit = fitAidenWater(water, w), exact = !fit || fit.exact;
  const g = fit?.nearest.g ?? water, d = exact || lock === "dose" ? dose : coffeeFor(g, water / dose);
  const max = maxDose(basket, cold), over = max != null && d > max, choose = !exact && lock === "water", overTank = g > AIDEN_TANK_ML;
  return { fit, exact, g, dose: d, label: fit?.nearest.label ?? `${g} ml`, max, over, choose, overTank, blocked: over || choose || overTank };
}

/**
 * A "For next time" change of coffee or water, as one the Aiden can brew: the same water, with the coffee of another of its half-step
 * ratios (at least one step, the way that was asked). Null when it has none, or the basket can't take the coffee.
 */
export function aidenRatioTrial(c: { kind: "dose" | "water"; to: number }, dose: number, water: number, basket: AidenBasket, cold = false): { kind: "dose"; to: number } | null {
  const now = water / dose, want = c.kind === "water" ? c.to / dose : water / c.to, up = want > now;
  if (cold) { // its own Cold Brew profile has no ratio to keep to, only a limit
    const to = coffeeFor(water, want), max = maxDose(basket, true);
    return Math.abs(to - dose) < 0.05 || (max != null && to > max) ? null : { kind: "dose", to };
  }
  const [r] = aidenRatios(water, basket).filter((x) => (up ? x > now + 0.1 : x < now - 0.1)).sort((x, y) => Math.abs(x - want) - Math.abs(y - want));
  return r == null || Math.abs(want - now) < 1e-6 ? null : { kind: "dose", to: coffeeFor(water, r) };
}

/** The recipe's pours are the profile's: the same count, targets and times, but for rounding. */
function samePours(r: ProfileSource, p: AidenProfile, basket: AidenBasket): boolean {
  const { bloom, pulses } = aidenSteps(r), have = bloom ? [bloom, ...pulses] : pulses, want = recipeFromProfile(p, r.doseG, basket, r.waterG).steps;
  return !!bloom === p.bloomEnabled && have.length === want.length && have.every((s, i) =>
    Math.abs(s.targetWaterG! - want[i].targetWaterG!) <= Math.max(5, r.waterG * 0.03) && (s.atSec == null || Math.abs(s.atSec - want[i].atSec!) <= 5));
}

export interface AidenRecipe {
  doseG: number; waterG: number; tempC: number | null; method: "pourover" | "batch" | "coldbrew"; steps: Step[];
  ratio: number; basket: AidenBasket; /** Null for cold brew: that's the Aiden's own profile. */ profile: AidenProfile | null;
  /** What had to change for the Aiden, in words. */ notes: string[];
}

/**
 * The ratio the Aiden was set to for a logged brew. The coffee weighed can be another amount than it asked for, so the brew's own ratio
 * isn't proof: a bloom that is the usual ratio's (water ÷ ratio × the bloom) says it was the usual one.
 */
export function ratioRan(b: { doseG: number; waterG: number; steps: readonly Step[] | null }, usual: AidenProfile): number {
  const bloom = b.steps?.[0];
  if (usual.bloomEnabled && pulsesLogged(b.steps) != null && bloom?.label === "Bloom" && Math.abs((bloom.targetWaterG ?? 0) - (b.waterG / usual.ratio) * usual.bloomRatio) <= 1) return usual.ratio;
  return aidenRatio(b.waterG / b.doseG);
}

/** The ratios this water can be brewed at: the Aiden's half steps, without those that need more coffee than the basket takes. */
export const aidenRatios = (waterG: number, basket: AidenBasket): number[] => {
  const { min, max, step } = AIDEN_LIMITS.ratio, most = maxDose(basket), out: number[] = [];
  for (let r = min; r <= max; r += step) if (most == null || coffeeFor(waterG, r) <= most) out.push(r);
  return out;
};

/** A step the Aiden's hot program wrote (recipeFromProfile): it says nothing about a cold brew. */
const PROGRAM_STEP = /^(?:Bloom|Pour|Pulse(?: \d+)?)(?: to [\d.]+g)?$/;
/** What a recipe's steps say to do before the first pour (rinse, preheat): the person's, not the Aiden's, so they're kept. */
const prepOf = (r: ProfileSource) => {
  const first = r.steps.findIndex((s) => (s.targetWaterG ?? 0) > 0);
  return aidenSteps(r).cues.filter((s) => !s.atSec && r.steps.indexOf(s) < first);
};

/** The recipe's pours, temperature and name as its Aiden program: the two are one thing, so saving either saves both. */
export function withProgram(r: ProfileSource, p: AidenProfile, basket = basketOf(r.waterG, r.method)): { profile: AidenProfile; tempC: number; steps: Step[] } {
  const profile = { ...(eitherBasket(r.waterG, basket) ? bothBaskets(p, basket) : p), title: aidenTitle(r.name), ratio: aidenRatio(r.waterG / r.doseG) };
  return { profile, tempC: basketTemp(profile, basket), steps: [...prepOf(r), ...recipeFromProfile(profile, r.doseG, basket, r.waterG).steps] };
}

/**
 * A recipe as one the Aiden can brew: water on its dial, a ratio in its half steps, no more coffee than the basket takes (a weaker ratio rather than less water; owner's choice 2026-12-25), and its
 * bloom and pulses instead of the pours. `notes` says what that changed (none: it already was one). `a`: the program saved with it.
 */
export function asAidenRecipe(r: { name: string; doseG: number | null; waterG: number | null; tempC: number | null; steps: Step[]; method?: string | null }, a: RecipeAiden | null | undefined, w: AidenWater, fmtTemp: (c: number) => string = (c) => `${c}°C`): AidenRecipe {
  const cold = r.method === "coldbrew", notes: string[] = [], one = (n: number) => Math.round(n * 10) / 10;
  const water = r.waterG && r.waterG > 0 ? r.waterG : r.doseG ? r.doseG * 16 : 300, dose = r.doseG && r.doseG > 0 ? r.doseG : water / 16;
  const asked = water / dose, was = basketAt(water, basketOf(water, r.method), w);
  const waterG = fitAidenWater(water, w)?.nearest.g ?? water;
  if (Math.abs(waterG - water) >= 0.05) notes.push(`Water ${one(water)} g → ${waterG} g, the nearest amount on the Aiden's dial.`);
  // Rounding to grams alone moves the ratio a little: 650 g with 40.6 g is 1:16.
  let ratio = cold ? asked : aidenRatio(asked);
  const isRatio = Math.abs(ratio - asked) <= (asked * 0.051) / dose + 1e-9;
  if (!cold && !isRatio) notes.push(`Ratio 1:${one(asked)} → 1:${ratio} (the Aiden takes 1:${AIDEN_LIMITS.ratio.min}–1:${AIDEN_LIMITS.ratio.max} in halves).`);
  const basket = basketAt(waterG, was, w), max = maxDose(basket, cold), needs = coffeeFor(waterG, ratio);
  const over = max != null && needs > max;
  if (over) {
    ratio = cold ? waterG / max : aidenRatios(waterG, basket)[0] ?? AIDEN_LIMITS.ratio.max;
    notes.push(`${needs} g of coffee is more than the batch basket's ${max} g, so it's ${cold ? `${max} g` : `1:${ratio} with ${coffeeFor(waterG, ratio)} g`} and the same water.`);
  }
  const doseG = !over && Math.abs(waterG - water) < 0.05 && (cold || isRatio) ? one(dose) : coffeeFor(waterG, ratio);
  // Its own Cold Brew profile decides the temperature.
  if (cold) return { doseG, waterG, tempC: null, method: "coldbrew", steps: scaleSteps(r.steps.filter((s) => !PROGRAM_STEP.test(s.label)), water, waterG), ratio, basket, profile: null, notes };
  const method = BASKET_METHOD[basket];
  if (r.method && r.method !== method) notes.push(basket === "ss" ? "Grind category: pour-over, the closest to the single-serve basket's #2 wedge." : "Grind category: drip coffee maker, for the batch basket.");
  // Before the first pour is the person's; what's left is read as the bloom and pulses, at the water it was written for.
  const prep = prepOf({ ...r, doseG: dose, waterG: water }), main = { ...r, doseG: dose, waterG: water, steps: r.steps.filter((s) => !prep.includes(s)) };
  const own = recipeProgram(main, a, fmtTemp), p = own.profile;
  notes.push(...own.notes.filter((n) => !n.startsWith("Ratio ")));
  if (a && !own.notes.length) {
    const says = basketTemps(p, basket);
    if (r.tempC != null && !says.some((t) => Math.abs(t - r.tempC!) <= 0.25)) notes.push(`Temperature ${fmtTemp(r.tempC)} → ${fmtTemp(basketTemp(p, basket))}, as set for the Aiden.`);
    if (main.steps.length && !samePours(main, p, was)) notes.push("The steps become the bloom and pulses set for the Aiden.");
  }
  const { profile, tempC, steps } = withProgram({ ...main, doseG, waterG }, p, basket);
  return { doseG, waterG, tempC, method, steps: [...prep, ...steps], ratio: profile.ratio, basket, profile, notes };
}
