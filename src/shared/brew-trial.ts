// A bracket is evidence from two comparable brews that differed in one measured setting.
import { dialToValue, effectiveRanges, safeRecommendedDial } from "./grind.js";
import type { Step } from "./brew.js";
import type { Advice, AdviceInput, BrewVocab } from "./suggest.js";

export interface TrialBrew {
  id: number;
  userId: number;
  brewedAt: string;
  inventoryId: number | null;
  recipeId: number | null;
  brewerId: string | null;
  brewerName: string | null;
  grinderId: string | null;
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
}

const fields = {
  grind: "grindSetting", temp: "tempC", dose: "doseG", water: "waterG",
} as const;

function samePours(a: TrialBrew, b: TrialBrew) {
  const as = a.steps ?? [], bs = b.steps ?? [];
  return as.length === bs.length && as.every((s, i) => {
    const t = bs[i];
    if (s.label !== t.label || (s.detail ?? "") !== (t.detail ?? "") || (s.atSec ?? 0) !== (t.atSec ?? 0)) return false;
    if (s.targetWaterG == null || t.targetWaterG == null) return s.targetWaterG == null && t.targetWaterG == null;
    return a.waterG > 0 && b.waterG > 0 && Math.abs(s.targetWaterG / a.waterG - t.targetWaterG / b.waterG) < 0.01;
  });
}

function sameSetup(a: TrialBrew, b: TrialBrew) {
  return a.id !== b.id && a.userId === b.userId && a.inventoryId != null && a.inventoryId === b.inventoryId
    && (a.brewedAt > b.brewedAt || (a.brewedAt === b.brewedAt && a.id > b.id))
    && a.method != null && a.method === b.method && a.recipeId === b.recipeId
    && a.brewerId === b.brewerId && a.brewerName === b.brewerName && a.grinderId === b.grinderId
    && (a.grindSecondary ?? "") === (b.grindSecondary ?? "")
    && a.waterId === b.waterId && a.waterName === b.waterName && a.brewerDrank !== false && b.brewerDrank !== false;
}

export function bracketAdvice(latest: TrialBrew, older: readonly TrialBrew[], grinder: AdviceInput["grinder"], vocab: BrewVocab): Advice | null {
  const changedTechnique = (b: TrialBrew) => b.processTags.some((tag) => vocab.process.some((word) =>
    [word.label, ...(word.aliases ?? [])].includes(tag.trim().toLowerCase()) && (word.leans?.includes("uneven") || word.tip)));
  if (changedTechnique(latest)) return null;
  for (const past of older) {
    if (!sameSetup(latest, past) || changedTechnique(past) || !samePours(latest, past)) continue;
    const changed = (Object.keys(fields) as (keyof typeof fields)[]).filter((k) => latest[fields[k]] !== past[fields[k]]);
    if (changed.length !== 1) continue;
    const kind = changed[0], field = fields[kind];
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
    const mid = (linear(from) + linear(other)) / 2;
    const to = kind === "grind" ? safeRecommendedDial(grinder!, mid) : kind === "temp"
      ? Math.min(vocab.limits.tempMaxC, Math.max(vocab.limits.tempMinC, Math.round(mid))) : Math.round(mid * 10) / 10;
    const outcomes = extraction ? "One brew was sour and the other bitter." : "One brew was weak and the other strong.";
    const name = kind === "grind" ? "grind" : kind === "temp" ? "temperature" : kind === "dose" ? "dose" : latest.method === "espresso" ? "yield" : "water";
    const diagnosis = extraction ? a < 3 ? "under" : "over" : a < 3 ? "weak" : "strong";
    const inside = to != null && (to - from) * (to - other) < 0;
    return {
      basis: "rules", diagnosis, headline: inside ? `Try a ${name} between those brews` : `No usable ${name} between those brews`,
      changes: inside ? [{ kind, from, to, grinderId: kind === "grind" ? grinder!.id : undefined,
        text: `Split the difference in ${name}`, why: `${outcomes} Only the recorded ${name} changed.` }] : [],
      note: inside ? null : outcomes,
    };
  }
  return null;
}
