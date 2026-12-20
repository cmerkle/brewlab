// A bracket is evidence from two comparable brews that differed in one measured setting.
import { dialToValue, effectiveRanges, safeRecommendedDial } from "./grind.js";
import { stepLabelWithoutTarget, type Step } from "./brew.js";
import { brewedSteps, STEP_LATE_SEC, type Timeline } from "./timeline.js";
import type { Advice, AdviceInput, BrewVocab } from "./suggest.js";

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

export function sameTrialPours(a: TrialBrew, b: TrialBrew, scaleWater: boolean) {
  const planA = a.steps ?? [], planB = b.steps ?? [];
  const as = brewedSteps(planA, a.timeline), bs = brewedSteps(planB, b.timeline);
  if (as.length !== bs.length) return false;
  let lastA = 0, lastB = 0;
  return as.every((s, i) => {
    const t = bs[i];
    const sameLabel = s.label === t.label || (scaleWater &&
      stepLabelWithoutTarget(planA[i]) === stepLabelWithoutTarget(planB[i]));
    if (!sameLabel || (s.detail ?? "") !== (t.detail ?? "")) return false;
    if (s.targetWaterG == null || t.targetWaterG == null) {
      return s.targetWaterG == null && t.targetWaterG == null && Math.abs((s.atSec ?? 0) - (t.atSec ?? 0)) <= STEP_LATE_SEC;
    }
    const pourA = s.targetWaterG > lastA, pourB = t.targetWaterG > lastB;
    lastA = s.targetWaterG;
    lastB = t.targetWaterG;
    // A drawdown step repeating the last target can move as a consequence of the grind.
    if (pourA !== pourB || (pourA && Math.abs((s.atSec ?? 0) - (t.atSec ?? 0)) > STEP_LATE_SEC)) return false;
    return scaleWater ? a.waterG > 0 && b.waterG > 0 && Math.abs(lastA / a.waterG - lastB / b.waterG) < 0.01
      : Math.abs(lastA - lastB) <= 1;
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
    if (!sameTrialPours(latest, past, kind === "water")) continue;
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
