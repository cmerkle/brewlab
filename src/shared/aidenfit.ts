// Whether a recipe is one a Fellow Aiden can brew as written, and the closest one it can. Used by the recipe editor (what
// doesn't fit, and "Make it fit"); nothing is changed until the person asks.
import { scaleSteps, type Step } from "./brew.js";
import { aidenFromRecipe, aidenSteps, basketFor, BASKET_METHOD, maxDose, recipeFromProfile, type AidenBasket, type AidenProfile, type ProfileSource } from "./aiden.js";
import { aidenAmounts, coffeeFor, fitAidenWater, type AidenWater } from "./aidenwater.js";

export interface AidenCheck {
  basket: AidenBasket; profile: AidenProfile; problems: string[];
  /** The recipe changed as little as it takes. */
  fitted: { doseG: number; waterG: number; tempC: number; method: "pourover" | "batch"; steps: Step[] };
}

/** The largest amount on the dial whose coffee, at this ratio, the batch basket takes. */
export const largestBatch = (ratio: number, w: AidenWater) =>
  [...aidenAmounts(w)].reverse().find((a) => { const max = maxDose(a.g); return max == null || coffeeFor(a.g, ratio) <= max; }) ?? null;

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
    water = largestBatch(p.ratio, w)?.g ?? water;
  }
  if (profile) {
    if (Math.abs(r.waterG / r.doseG - p.ratio) > 0.25) problems.push(`The profile's ratio is 1:${p.ratio}, the recipe's 1:${Math.round((r.waterG / r.doseG) * 10) / 10}.`);
  } else problems.push(...own.notes);
  const basket = basketFor(water), method = BASKET_METHOD[basket];
  if ((r.method === "pourover" || r.method === "batch") && r.method !== method)
    problems.push(basket === "ss" ? "Grind category: the single-serve basket is a cone, so its grind is closest to pour-over." : "Grind category: the batch basket grinds coarser, as for a drip coffee maker.");
  const same = Math.abs(water - r.waterG) < 0.05, dose = coffeeFor(water, p.ratio);
  const doseG = same && Math.abs(r.waterG / r.doseG - p.ratio) <= (p.ratio * 0.051) / r.doseG ? r.doseG : dose;
  const tempC = profile ? r.tempC ?? p.bloomTemperature : own.profile.bloomTemperature;
  // Steps that already run as the Aiden would are only scaled, so their own words stay.
  const scaled = scaleSteps(main.steps, r.waterG, water);
  const again = aidenFromRecipe({ ...main, doseG, waterG: water, tempC, steps: scaled });
  const k = basket === "ss" ? "ss" as const : "batch" as const;
  const differs = !!profile && (again.profile.bloomEnabled !== p.bloomEnabled || (p[`${k}PulsesEnabled`] ? p[`${k}PulsesNumber`] : 1) !== again.profile[`${k}PulsesNumber`]);
  if (differs) problems.push("Its steps aren't the profile's bloom and pulses.");
  const steps = again.notes.length || differs ? recipeFromProfile(p, doseG, basket, water).steps : scaled;
  return { basket, profile: p, problems, fitted: { doseG, waterG: water, tempC, method, steps: [...prep, ...steps] } };
}
