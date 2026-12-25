// Whether a recipe is one a Fellow Aiden can brew as written, and the closest one it can. Used by the recipe editor (what
// doesn't fit, and "Make it fit"); nothing is changed until the person asks.
import { scaleSteps, type Step } from "./brew.js";
import { aidenFromRecipe, aidenSteps, basketFor, basketTemp, basketTemps, BASKET_METHOD, maxDose, recipeFromProfile, type AidenBasket, type AidenProfile, type ProfileSource } from "./aiden.js";
import { AIDEN_TANK_ML, aidenAmounts, coffeeFor, fitAidenWater, type AidenWater } from "./aidenwater.js";

export interface AidenCheck {
  basket: AidenBasket; profile: AidenProfile; problems: string[];
  /** The recipe changed as little as it takes. */
  fitted: { doseG: number; waterG: number; tempC: number; method: "pourover" | "batch"; steps: Step[] };
}

/** The largest amount on the dial whose coffee, at this ratio, the batch basket takes. */
export const largestBatch = (ratio: number, w: AidenWater, cold = false) =>
  [...aidenAmounts(w)].reverse().find((a) => { const max = maxDose(a.g, cold); return max == null || coffeeFor(a.g, ratio) <= max; }) ?? null;

/**
 * What a brew's amounts become on the Aiden's dial, and whether it can go ahead. The ratio holds, or the coffee when that's locked;
 * locked water that isn't on the dial is for the person to change (`choose`). `over`: more coffee than the basket takes.
 */
export function aidenAmountsFor(dose: number, water: number, lock: "ratio" | "dose" | "water" | null, w: AidenWater, cold = false) {
  const fit = fitAidenWater(water, w), exact = !fit || fit.exact;
  const g = fit?.nearest.g ?? water, d = exact || lock === "dose" ? dose : coffeeFor(g, water / dose);
  const max = maxDose(g, cold), over = max != null && d > max, choose = !exact && lock === "water", overTank = g > AIDEN_TANK_ML;
  return { fit, exact, g, dose: d, label: fit?.nearest.label ?? `${g} ml`, max, over, choose, overTank, blocked: over || choose || overTank };
}

/**
 * A "For next time" change of coffee or water, as one the Aiden can brew: water moves to an amount on the dial (same basket, and not
 * more than twice the move asked for), else the coffee gives the same ratio. Null when the basket can't take it.
 */
export function aidenRatioTrial(c: { kind: "dose" | "water"; to: number }, dose: number, water: number, w: AidenWater, cold = false): { kind: "dose" | "water"; to: number } | null {
  const takes = (d: number, g: number) => { const max = maxDose(g, cold); return max == null || d <= max; };
  if (c.kind === "water") {
    const by = c.to - water;
    const near = aidenAmounts(w).filter((a) => (a.g - water) * by > 0 && Math.abs(a.g - water) <= 2 * Math.abs(by) && basketFor(a.g) === basketFor(water))
      .sort((a, b) => Math.abs(a.g - c.to) - Math.abs(b.g - c.to))[0];
    if (near && takes(dose, near.g)) return { kind: "water", to: near.g };
  }
  const to = c.kind === "dose" ? c.to : coffeeFor(water, c.to / dose);
  return takes(to, water) && Math.abs(to - dose) >= 0.05 ? { kind: "dose", to } : null;
}

/** The recipe's pours are the profile's: the same count, targets and times, but for rounding. */
function samePours(r: ProfileSource, p: AidenProfile, basket: AidenBasket): boolean {
  const { bloom, pulses } = aidenSteps(r), have = bloom ? [bloom, ...pulses] : pulses, want = recipeFromProfile(p, r.doseG, basket, r.waterG).steps;
  return !!bloom === p.bloomEnabled && have.length === want.length && have.every((s, i) =>
    Math.abs(s.targetWaterG! - want[i].targetWaterG!) <= Math.max(5, r.waterG * 0.03) && (s.atSec == null || Math.abs(s.atSec - want[i].atSec!) <= 5));
}

/** `profile`: one the recipe comes with (the assistant's, a brew.link's): the recipe is fitted to it instead of the other way round. */
export function checkAiden(r: ProfileSource & { method: string }, w: AidenWater, profile: AidenProfile | null = null, fmtTemp?: (c: number) => string): AidenCheck | null {
  if (!(r.doseG > 0) || !(r.waterG > 0)) return null;
  // What to do before the first pour (rinse, preheat) is yours, not the Aiden's: kept, and nothing to say about it.
  const { cues } = aidenSteps(r), firstPour = r.steps.findIndex((s) => (s.targetWaterG ?? 0) > 0);
  const prep = cues.filter((s) => !s.atSec && r.steps.indexOf(s) < firstPour);
  const main = { ...r, steps: r.steps.filter((s) => !prep.includes(s)) };
  const own = aidenFromRecipe(main, fmtTemp);
  const p = profile ?? own.profile;
  const problems: string[] = [];
  const dial = fitAidenWater(r.waterG, w);
  if (dial && !dial.exact) problems.push(`It can't be set to ${Math.round(r.waterG * 10) / 10} g of water (nearest: ${dial.nearest.label}).`);
  let water = dial?.nearest.g ?? r.waterG;
  const max = maxDose(water);
  if (max != null && (r.doseG > max || coffeeFor(water, p.ratio) > max)) {
    problems.push(`The batch basket takes at most ${max} g of coffee; more can overflow.`);
    // Too much for this water only because the ratio is off: the water can stay.
    if (coffeeFor(water, p.ratio) > max) water = largestBatch(p.ratio, w)?.g ?? water;
  }
  if (profile) {
    if (Math.abs(r.waterG / r.doseG - p.ratio) > 0.25) problems.push(`The profile's ratio is 1:${p.ratio}, the recipe's 1:${Math.round((r.waterG / r.doseG) * 10) / 10}.`);
  } else problems.push(...own.notes);
  const basket = basketFor(water), method = BASKET_METHOD[basket];
  if ((r.method === "pourover" || r.method === "batch") && r.method !== method)
    problems.push(basket === "ss" ? "Grind category: the single-serve basket is a cone, so its grind is closest to pour-over." : "Grind category: the batch basket grinds coarser, as for a drip coffee maker.");
  const same = Math.abs(water - r.waterG) < 0.05, dose = coffeeFor(water, p.ratio);
  const doseG = same && Math.abs(r.waterG / r.doseG - p.ratio) <= (p.ratio * 0.051) / r.doseG ? r.doseG : dose;
  const show = fmtTemp ?? ((c: number) => `${c}°C`), brewsAt = basketTemp(p, basket);
  const offTemp = !!profile && r.tempC != null && !basketTemps(p, basket).some((t) => Math.abs(t - r.tempC!) <= 0.25);
  if (offTemp) problems.push(`The profile brews at ${show(brewsAt)}, the recipe says ${show(r.tempC!)}.`);
  const tempC = profile ? (offTemp ? null : r.tempC) ?? brewsAt : own.profile.bloomTemperature;
  // Steps that already run as the Aiden would are only scaled, so their own words stay.
  const scaled = scaleSteps(main.steps, r.waterG, water);
  const again = aidenFromRecipe({ ...main, doseG, waterG: water, tempC, steps: scaled });
  const differs = !!profile && !samePours({ ...main, doseG, waterG: water, steps: scaled }, p, basket);
  if (differs) problems.push("Its steps aren't the profile's bloom and pulses.");
  const steps = again.notes.length || differs ? recipeFromProfile(p, doseG, basket, water).steps : scaled;
  return { basket, profile: p, problems, fitted: { doseG, waterG: water, tempC, method, steps: [...prep, ...steps] } };
}
