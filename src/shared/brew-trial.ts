// A bracket is evidence from two comparable brews that differed in one measured setting.
import { dialToValue, effectiveRanges, safeRecommendedDial, type GrinderLike } from "./grind.js";
import { stepLabelWithoutTarget, type Step } from "./brew.js";
import { brewedSteps, STEP_LATE_SEC, type Timeline } from "./timeline.js";
import { pulsesLogged } from "./aiden.js";
import type { Advice, AdviceChange, AdviceInput, BrewVocab } from "./suggest.js";

export interface TrialBrew {
  id: number;
  userId: number;
  brewedAt: string;
  inventoryId: number | null;
  recipeId: number | null;
  brewerId: string | null;
  brewerName: string | null;
  coffee?: string | null;
  grinderId: string | null;
  grinderName?: string | null;
  grindSecondary?: string | null;
  method: string | null;
  waterId?: number | null;
  waterName?: string | null;
  brewerDrank?: boolean;
  doseG: number;
  waterG: number;
  tempC: number | null;
  grindSetting: number | null;
  sliders?: Record<string, number>;
  processTags: string[];
  steps: Step[] | null;
  timeline?: Timeline | null;
}

export const trialFields = {
  grind: "grindSetting", temp: "tempC", dose: "doseG", water: "waterG",
} as const;

export function changedTrialFields(a: TrialBrew, b: TrialBrew) {
  return (Object.keys(trialFields) as (keyof typeof trialFields)[]).filter((kind) => a[trialFields[kind]] !== b[trialFields[kind]]);
}

const TEMP = /(\d+(?:\.\d+)?)\s*°C/g;
/** The same words, or only their temperatures moved, by as much as the brews' own did (a program's phases move together). */
function sameDetail(a: string, b: string, movedBy: number | null) {
  if (a === b) return true;
  if (movedBy == null || a.replace(TEMP, "") !== b.replace(TEMP, "")) return false;
  const temps = (s: string) => [...s.matchAll(TEMP)].map((m) => Number(m[1])), tb = temps(b);
  // A phase stopped by the brewer's limits (50–99 °C) moves less.
  return temps(a).every((t, i) => Math.abs(t - tb[i] - movedBy) <= 0.5 || (movedBy > 0 ? t >= 99 || tb[i] <= 50 : t <= 50 || tb[i] >= 99));
}

/**
 * How far apart a programmed brewer's pours may be in a trial of the coffee: its bloom is a multiple of the coffee, and the pulses share
 * what's left. 0 when the bloom changed by more than that.
 */
function bloomMove(a: TrialBrew, b: TrialBrew): number {
  if (pulsesLogged(a.steps) == null || pulsesLogged(b.steps) == null) return 0;
  const [x, y] = [a, b].map((t) => (t.steps![0].label === "Bloom" ? t.steps![0].targetWaterG ?? 0 : 0));
  return x && y && Math.abs(x / a.doseG - y / b.doseG) <= 0.1 ? Math.abs(x - y) : 0;
}

/** `movesTemp`: the trial is of the temperature, so step temperatures may differ by the same amount. `movesDose`: of the coffee (bloomMove). */
export function sameTrialPours(a: TrialBrew, b: TrialBrew, scaleWater: boolean, movesTemp = false, movesDose = false) {
  const slack = 1 + (movesDose ? bloomMove(a, b) : 0);
  const movedBy = movesTemp && a.tempC != null && b.tempC != null ? a.tempC - b.tempC : null;
  const planA = a.steps ?? [], planB = b.steps ?? [];
  const as = brewedSteps(planA, a.timeline), bs = brewedSteps(planB, b.timeline);
  if (as.length !== bs.length) return false;
  let lastA = 0, lastB = 0;
  return as.every((s, i) => {
    const t = bs[i];
    const sameLabel = s.label === t.label || (scaleWater &&
      stepLabelWithoutTarget(planA[i]) === stepLabelWithoutTarget(planB[i]));
    if (!sameLabel || !sameDetail(s.detail ?? "", t.detail ?? "", movedBy)) return false;
    if (s.targetWaterG == null || t.targetWaterG == null) {
      return s.targetWaterG == null && t.targetWaterG == null && Math.abs((s.atSec ?? 0) - (t.atSec ?? 0)) <= STEP_LATE_SEC;
    }
    const pourA = s.targetWaterG > lastA, pourB = t.targetWaterG > lastB;
    lastA = s.targetWaterG;
    lastB = t.targetWaterG;
    // A drawdown step repeating the last target can move as a consequence of the grind.
    if (pourA !== pourB || (pourA && Math.abs((s.atSec ?? 0) - (t.atSec ?? 0)) > STEP_LATE_SEC)) return false;
    return scaleWater ? a.waterG > 0 && b.waterG > 0 && Math.abs(lastA / a.waterG - lastB / b.waterG) < 0.01
      : Math.abs(lastA - lastB) <= slack;
  });
}

export function sameTrialSetup(a: TrialBrew, b: TrialBrew) {
  return a.id !== b.id && a.userId === b.userId && a.inventoryId === b.inventoryId
    && (a.inventoryId != null || (a.coffee ?? null) === (b.coffee ?? null))
    && (a.brewedAt > b.brewedAt || (a.brewedAt === b.brewedAt && a.id > b.id))
    && a.method === b.method && a.recipeId === b.recipeId
    && a.brewerId === b.brewerId && (a.brewerId != null || a.brewerName === b.brewerName)
    && a.grinderId === b.grinderId && (a.grinderId != null || a.grinderName === b.grinderName)
    && (a.grindSecondary ?? "") === (b.grindSecondary ?? "")
    && a.waterId === b.waterId && (a.waterId != null || a.waterName === b.waterName);
}

export const trialTechniqueChanged = (b: TrialBrew, vocab: BrewVocab) => b.processTags.some((tag) => vocab.process.some((word) =>
  [word.label, ...(word.aliases ?? [])].includes(tag.trim().toLowerCase()) && (word.leans?.includes("uneven") || word.tip)));

export function bracketAdvice(latest: TrialBrew, older: readonly TrialBrew[], grinder: AdviceInput["grinder"], vocab: BrewVocab): Advice | null {
  if (latest.inventoryId == null || latest.method == null || latest.brewerDrank === false || trialTechniqueChanged(latest, vocab)) return null;
  let closest: { kind: keyof typeof trialFields; width: number; advice: Advice } | null = null;
  for (const past of older) {
    if (!sameTrialSetup(latest, past) || past.brewerDrank === false || trialTechniqueChanged(past, vocab)) continue;
    const changed = changedTrialFields(latest, past);
    if (changed.length !== 1) continue;
    const kind = changed[0], field = trialFields[kind];
    if (!sameTrialPours(latest, past, kind === "water", kind === "temp", kind === "dose")) continue;
    const from = latest[field], other = past[field];
    if (from == null || other == null || (kind === "grind" && (!grinder || grinder.id !== latest.grinderId))) continue;
    const extraction = kind === "temp" || kind === "grind";
    const axis = extraction ? "extraction" : "strength";
    const a = latest.sliders?.[axis], b = past.sliders?.[axis];
    if (a == null || b == null || (a - 3) * (b - 3) >= 0) continue;
    const expected = kind === "water" || (kind === "grind" && effectiveRanges(grinder!)?.direction !== "finer-up") ? -1 : 1;
    // Opposite tastes only locate a useful interval if they changed in the expected direction.
    if ((a - b) * (from - other) * expected <= 0) continue;
    const linear = (value: number) => kind === "grind" ? dialToValue(grinder!, value) : value;
    const here = linear(from), there = linear(other);
    const width = Math.abs(here - there);
    if (closest && (kind !== closest.kind || width >= closest.width)) continue;
    const mid = (here + there) / 2;
    const to: number | null = kind === "grind" ? safeRecommendedDial(grinder!, mid) : kind === "temp"
      ? Math.min(vocab.limits.tempMaxC, Math.max(vocab.limits.tempMinC, Math.round(mid))) : Math.round(mid * 10) / 10;
    const outcomes = extraction ? "One brew was sour and the other bitter." : "One brew was weak and the other strong.";
    const name: string = kind === "grind" ? "grind" : kind === "temp" ? "temperature" : kind === "dose" ? "dose" : latest.method === "espresso" ? "yield" : "water";
    const diagnosis = extraction ? a < 3 ? "under" : "over" : a < 3 ? "weak" : "strong";
    const inside: boolean = to != null && (to - from) * (to - other) < 0;
    closest = { kind, width, advice: {
      basis: "rules", diagnosis, headline: inside ? `Try a ${name} between those brews` : `No usable ${name} between those brews`,
      changes: inside ? [{ kind, from, to, grinderId: kind === "grind" ? grinder!.id : undefined,
        text: `Split the difference in ${name}`, why: `${outcomes} Only the recorded ${name} changed.` }] : [],
      note: inside ? null : outcomes,
    } };
  }
  return closest?.advice ?? null;
}

/** The recipe fields "Save to recipe" may change. */
export interface TrialRecipe {
  grinderId: string | null; grindSetting: number | null; tempC: number | null; doseG: number; waterG: number; steps: Step[]; notes?: string | null;
}
export type TrialRecipeEdit =
  | { field: "grindSetting" | "tempC" | "doseG" | "waterG"; from: number | null; to: number }
  | { field: "notes"; from: string | null; to: string };

/**
 * What "Save to recipe" writes: the tested change applied to the recipe as it is, never the brew's whole setup.
 * - Grind moves by the trial's step (the brew's setting included the dose and roast adjustments, which the recipe must not keep),
 *   only when the recipe uses that grinder and has a setting.
 * - Temperature takes the tested value.
 * - Dose or water keeps the recipe's other amount and takes the tested ratio, so a brew at another dose doesn't rescale the recipe.
 * - A technique trial is added to the recipe's notes.
 * `skipped` names tested changes that couldn't be carried over.
 */
export function recipeEditsFromTrial(recipe: TrialRecipe, brew: { doseG: number; waterG: number }, changes: readonly AdviceChange[],
  grinder: GrinderLike | null): { edits: TrialRecipeEdit[]; skipped: AdviceChange["kind"][] } {
  const edits: TrialRecipeEdit[] = [], skipped: AdviceChange["kind"][] = [];
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const ratio = brew.doseG > 0 ? brew.waterG / brew.doseG : null;
  for (const c of changes) {
    if (c.kind === "technique") {
      const notes = recipe.notes?.trim() ?? "";
      if (!notes.includes(c.text)) edits.push({ field: "notes", from: recipe.notes ?? null, to: notes ? `${notes}\n${c.text}` : c.text });
      continue;
    }
    if (c.to == null) continue;
    if (c.kind === "grind") {
      if (c.from == null || !grinder || recipe.grinderId !== c.grinderId || grinder.id !== c.grinderId || recipe.grindSetting == null) { skipped.push("grind"); continue; }
      const to = safeRecommendedDial(grinder, dialToValue(grinder, recipe.grindSetting) + dialToValue(grinder, c.to) - dialToValue(grinder, c.from));
      if (to == null) { skipped.push("grind"); continue; }
      if (Math.abs(to - recipe.grindSetting) > 1e-9) edits.push({ field: "grindSetting", from: recipe.grindSetting, to });
    } else if (c.kind === "temp") {
      if (recipe.tempC == null || Math.abs(recipe.tempC - c.to) > 1e-9) edits.push({ field: "tempC", from: recipe.tempC, to: c.to });
    } else if (ratio == null) {
      skipped.push(c.kind);
    } else if (c.kind === "dose") {
      const to = round1(recipe.waterG / ratio);
      if (to > 0 && Math.abs(to - recipe.doseG) >= 0.05) edits.push({ field: "doseG", from: recipe.doseG, to });
    } else {
      const to = round1(recipe.doseG * ratio);
      if (to > 0 && Math.abs(to - recipe.waterG) >= 0.05) edits.push({ field: "waterG", from: recipe.waterG, to });
    }
  }
  return { edits, skipped };
}
