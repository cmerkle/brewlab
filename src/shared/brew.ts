// Ratio / scaling maths. Pour steps scale off WATER, never off dose.

export interface Step {
  /** Index in a carried CoffeeJSON recipe, when this step came from one. */
  coffeejsonIndex?: number;
  label: string;
  detail?: string | null;
  targetWaterG?: number | null;
  atSec?: number | null;
}

/** Flag incomplete numeric targets without forbidding recipes that use non-pour steps. */
export function incompleteWaterTarget(steps: Step[], water: number | null): boolean {
  const targets = steps.flatMap((s) => s.targetWaterG != null ? [s.targetWaterG] : []);
  return water != null && targets.length > 0 && targets[targets.length - 1] < water - 0.05;
}

/** No step carries a water target: the timer can't show pours and scaling has nothing to move (flagged on AI recommendations). */
export function noWaterTargets(steps: Step[]): boolean {
  return steps.length > 0 && steps.every((s) => s.targetWaterG == null);
}

/** Validate an editable recommendation before it is saved or sent to the timer. */
export function validateBrewPlan(name: string, dose: number | null, water: number | null, steps: Step[]): string | null {
  if (!name.trim()) return "Enter a recipe name.";
  if (dose == null || !Number.isFinite(dose) || dose < 0.1 || dose > 500) return "Coffee must be between 0.1 and 500 g.";
  if (water == null || !Number.isFinite(water) || water < 1 || water > 5000) return "Water must be between 1 and 5000 g.";
  if (!steps.length) return "Add at least one step.";
  let previousTime = -1, previousWater = 0;
  for (const [i, step] of steps.entries()) {
    if (!step.label.trim()) return `Enter a label for step ${i + 1}.`;
    if (step.atSec == null) return `Step ${i + 1}: enter a start time in seconds. Use 0 for the start of the timer.`;
    if (!Number.isFinite(step.atSec) || step.atSec < 0 || step.atSec > 36000) return `Step ${i + 1}: enter a time between 0 and 36000 seconds.`;
    if (step.atSec < previousTime) return `Step ${i + 1}: the start time must be no earlier than the previous step.`;
    if (step.targetWaterG != null && (!Number.isFinite(step.targetWaterG) || step.targetWaterG < previousWater || step.targetWaterG > water)) return `Step ${i + 1}: cumulative water must not decrease or exceed total water.`;
    previousTime = step.atSec;
    if (step.targetWaterG != null) previousWater = step.targetWaterG;
  }
  return null;
}

/** Text quantities may not track the numeric targets when a recipe is scaled. */
export function hasUnscaledQuantities(steps: Step[]): boolean {
  // A label's own target ("Pour to 320g") is rewritten by scaleSteps (relabel), so it doesn't count.
  return steps.some((s) => {
    const label = stepLabelWithoutTarget(s);
    return /\b\d+(?:[.,]\d+)?\s*(?:g(?:rams?)?|ml|oz|ounces?)\b/i.test(`${label} ${s.detail ?? ""}`);
  });
}

/** Step text that names a time ("by 2:30", "for 30 seconds", "2 min"): it doesn't change when the step times are scaled. */
export function hasTimeText(steps: Step[]): boolean {
  // A ratio written as one ("ratio 1:16", "1:16 ratio") isn't a time.
  const ratio = /\bratio\s*(?:of\s*)?1:\d+(?:\.\d+)?\b|\b1:\d+(?:\.\d+)?\s*ratio\b/gi;
  return steps.some((s) => /\b\d{1,2}:\d{2}\b|\b\d+(?:[.,]\d+)?\s*(?:s|secs?|seconds?|m|mins?|minutes?)\b/i.test(`${s.label} ${s.detail ?? ""}`.replace(ratio, "")));
}

export const G_PER_OZ = 28.349523125;
/** The ratio card's buttons for filter coffee; where the method isn't known (the calculator) there's also an espresso's 1:2. */
export const FILTER_RATIOS = [13, 14, 15, 16, 16.7, 17] as const;
export const CALCULATOR_RATIOS = [...FILTER_RATIOS, 2] as const;

export const gToOz = (g: number) => g / G_PER_OZ;
export const ozToG = (oz: number) => oz * G_PER_OZ;

export function round1(n: number) {
  return Math.round(n * 10) / 10;
}

/**
 * Brew timer: grams actually poured for a step (by step index) when it differed from its target, set with the timer's
 * − / + buttons (`settings.pourStepG` grams a tap, default 1). Later steps keep their own targets (owner's choice 2026-12-15).
 */
export type Pours = Record<number, number>;
export const DEFAULT_POUR_STEP_G = 1;
/**
 * Each step's weight on the scale after any − / + (null = no target). A step with the same target as the step before it (a drawdown or
 * swirl after the last pour: no new water) follows that step's adjusted weight unless it was adjusted itself (owner's choice 2026-12-15).
 */
export function pourWeights(steps: Step[], pours: Pours): (number | null)[] {
  let prevTarget: number | null = null, prevWeight: number | null = null;
  return steps.map((s, i) => {
    const t = s.targetWaterG;
    if (t == null) return null;
    const w = pours[i] ?? (t === prevTarget && prevWeight != null ? prevWeight : t);
    prevTarget = t; prevWeight = w;
    return w;
  });
}
/** Step `i`'s weight moved by `delta` (0 to `max`, 0.1 g); back to what it would be anyway = no entry. Steps without a target are left alone. */
export function adjustPour(steps: Step[], pours: Pours, i: number, delta: number, max = 5000): Pours {
  if (steps[i]?.targetWaterG == null) return pours;
  const now = pourWeights(steps, pours)[i]!;
  const v = Math.min(max, Math.max(0, round1(now + delta)));
  const next = { ...pours };
  delete next[i];
  if (v !== pourWeights(steps, next)[i]) next[i] = v;
  return next;
}
/** The water actually poured: the brew's water plus however far the last step with a target ended from its target. */
export function pouredWater(steps: Step[], pours: Pours, water: number | null): number | null {
  let last = -1;
  steps.forEach((s, i) => { if (s.targetWaterG != null) last = i; });
  if (water == null || last < 0) return water;
  return round1(water + pourWeights(steps, pours)[last]! - steps[last].targetWaterG!);
}

/** Brew setup's "Timing for a different dose" (a setting; off by default): step times grow by `percent` per doubling of the dose. */
export interface TimeNudge { enabled: boolean; percent: number }
export const DEFAULT_TIME_NUDGE: TimeNudge = { enabled: false, percent: 20 };

/** How much longer (>1) or shorter (<1) the steps run for this dose: (1 + percent/100) ^ log2(dose / recipe dose). */
export function timeFactor(recipeDoseG: number, doseG: number | null, percent: number | null): number {
  if (!percent || !(percent > 0) || doseG == null || !Number.isFinite(doseG) || !(recipeDoseG > 0) || !(doseG > 0) || doseG === recipeDoseG) return 1;
  return Math.pow(1 + percent / 100, Math.log2(doseG / recipeDoseG));
}

/** Step start times multiplied by `factor` (whole seconds); a factor of 1 leaves them alone. */
export function scaleStepTimes(steps: Step[], factor: number): Step[] {
  if (factor === 1 || !Number.isFinite(factor) || factor <= 0) return steps;
  return steps.map((s) => (s.atSec == null ? s : { ...s, atSec: Math.round(s.atSec * factor) }));
}

/**
 * Rescale every pour target from the recipe's base water to the entered water.
 * Any step that sat on the base total lands exactly on the new total; other
 * targets are proportional and rounded to whole grams.
 */
export function scaleSteps(steps: Step[], baseWaterG: number, newWaterG: number): Step[] {
  if (!baseWaterG || baseWaterG <= 0) return steps.map((s) => ({ ...s }));
  const k = newWaterG / baseWaterG;
  return steps.map((s) => {
    if (s.targetWaterG == null) return { ...s };
    const t = s.targetWaterG >= baseWaterG - 1e-9 ? newWaterG : Math.round(s.targetWaterG * k);
    return { ...s, targetWaterG: Math.min(t, Math.round(newWaterG * 10) / 10), label: relabel(s.label, s.targetWaterG, t) };
  });
}

/** "<target> g" inside a step label, as scaleSteps rewrites it. */
function targetRe(t: number): RegExp {
  return new RegExp(`\\b${String(t).replace(".", "\\.")}\\s?g\\b`);
}

export function stepLabelWithoutTarget(step: Step): string {
  return step.targetWaterG != null ? step.label.replace(targetRe(step.targetWaterG), "") : step.label;
}

/** "Pour to 160g" → "Pour to 230g" when the target changes. */
function relabel(label: string, oldT: number, newT: number): string {
  if (!label) return label;
  const re = targetRe(oldT);
  return re.test(label) ? label.replace(re, `${fmtG(newT)}g`) : label;
}

export function fmtG(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function ratioOf(doseG: number, waterG: number): number | null {
  if (!doseG || doseG <= 0 || !waterG) return null;
  return waterG / doseG;
}

export function fmtRatio(r: number | null): string {
  if (r == null || !Number.isFinite(r)) return "—";
  return `1:${round1(r)}`;
}

export type LastEdited = "dose" | "water" | null;

/**
 * Brew setup's coffee and water for a recipe at another dose or water, ratio held: a new dose moves the
 * water, a new water moves the coffee (both given: as given). One rule for Brew setup and the assistant.
 */
export function heldAmounts(recipeDoseG: number, recipeWaterG: number, doseG?: number | null, waterG?: number | null): { doseG: number; waterG: number } {
  const ratio = ratioOf(recipeDoseG, recipeWaterG);
  if (doseG != null && waterG != null) return { doseG, waterG };
  if (doseG != null) return { doseG, waterG: ratio ? round1(doseG * ratio) : recipeWaterG };
  if (waterG != null) return { doseG: ratio ? round1(waterG / ratio) : recipeDoseG, waterG };
  return { doseG: recipeDoseG, waterG: recipeWaterG };
}

/**
 * Apply a ratio (quick-toggle or typed). Holds whichever of coffee / water the
 * user edited last; if neither has been edited, holds the coffee dose.
 */
/**
 * Which of coffee, water and ratio the ratio card keeps fixed (its lock buttons; owner's choices 2026-12-15): always one, the ratio
 * by default (not remembered). The locked field can't be typed in, and editing one of the other two moves the third. With the
 * ratio locked the quick ratios still change it, moving whichever amount wasn't edited last (coffee if neither).
 */
export type RatioLock = "dose" | "water" | "ratio";
export interface RatioState { dose: number | null; water: number | null; ratio: number | null }
/** One edit on the ratio card under `lock`: the new coffee, water and ratio. */
export function ratioEdit(s: RatioState, field: "dose" | "water" | "ratio", n: number | null, lock: RatioLock, last: LastEdited): RatioState {
  if (field === lock && field !== "ratio") return s;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  if (field === "dose") {
    if (lock === "water") return { ...s, dose: n, ratio: n && s.water ? ratioOf(n, s.water) : s.ratio };
    if (n && s.ratio) return { ...s, dose: n, water: r1(n * s.ratio) };
    return { ...s, dose: n, ratio: n && s.water ? ratioOf(n, s.water) : s.ratio };
  }
  if (field === "water") {
    if (lock === "dose") return { ...s, water: n, ratio: n && s.dose ? ratioOf(s.dose, n) : s.ratio };
    if (n && s.ratio) return { ...s, water: n, dose: r1(n / s.ratio) };
    return { ...s, water: n, ratio: n && s.dose ? ratioOf(s.dose, n) : s.ratio };
  }
  if (!n || !s.dose || !s.water) return { ...s, ratio: n };
  if (lock === "dose") return { dose: s.dose, water: r1(s.dose * n), ratio: n };
  if (lock === "water") return { dose: r1(s.water / n), water: s.water, ratio: n };
  const o = applyRatio(s.dose, s.water, n, last);
  return { dose: o.doseG, water: o.waterG, ratio: n };
}

export function applyRatio(doseG: number, waterG: number, ratio: number, lastEdited: LastEdited) {
  if (lastEdited === "water") {
    return { doseG: round1(waterG / ratio), waterG };
  }
  return { doseG, waterG: Math.round(doseG * ratio * 10) / 10 };
}

/* ------------------------------ brew timer: skipping ahead and waiting ------------------------------ */

/**
 * A change to the schedule made mid-brew: every step from `from` on starts `sec` seconds later
 * (negative = earlier). Each step keeps its duration; the steps before `from` are left alone.
 */
export interface StepShift { from: number; sec: number }

/** When each step starts once the shifts are applied (seconds from Start). */
export function stepTimes(steps: Step[], shifts: StepShift[] = []): number[] {
  return steps.map((s, i) => (s.atSec ?? 0) + shifts.reduce((n, sh) => n + (sh.from <= i ? sh.sec : 0), 0));
}

/**
 * The step on screen at `elapsed`. `waitFor` = the step being held: it doesn't begin on its own
 * (`holding` once its time has come), only through `nextStepNow`.
 */
export function timerState(times: number[], elapsed: number, waitFor: number | null = null): { idx: number; holding: boolean } {
  let idx = times.reduce((acc, t, i) => (t <= elapsed ? i : acc), 0);
  const holding = waitFor != null && waitFor < times.length && times[waitFor] <= elapsed;
  if (waitFor != null && idx >= waitFor) idx = Math.max(0, waitFor - 1);
  return { idx, holding };
}

/** Start the step after `idx` now: it and every step after it move by the same amount (earlier when the bed drained fast, later after a wait). */
export function nextStepNow(steps: Step[], shifts: StepShift[], idx: number, elapsed: number): StepShift[] {
  const k = idx + 1;
  if (k >= steps.length) return shifts;
  const sec = elapsed - stepTimes(steps, shifts)[k];
  return sec ? [...shifts, { from: k, sec }] : shifts;
}

/** The words of a plain "fill it and start" cue; with any other word in it, a step says something more. */
const FILL_WORDS = /^(?:fill|add|pour|put|start|brew|brewing|turn|switch|press|on|in|into|to|with|and|then|all|of|it|the|a|water|cold|fresh|tank|reservoir|brewer|machine|coffee|maker|button|[\d.,]+(?:g|ml|l)?|g|ml|l|grams?)$/i;
/**
 * On a brewer that brews by itself (gear `automatic`), a recipe's steps are notes for the person at the machine. The step that puts in
 * all the water is "fill it and start", which the screen says itself (`fill`: anything more it says); what comes before the brew starts
 * goes `before`, and the rest are listed `after`.
 */
export function machineSteps(all: readonly Step[], water: number | null): { before: Step[]; fill: string | null; after: Step[]; /** Pours written for doing it by hand (2+ rising amounts): left out, the brewer pours. */ pours: number } {
  const amounts = all.flatMap((s) => (s.targetWaterG != null ? [s.targetWaterG] : [])), pours = new Set(amounts).size > 1 ? amounts.length : 0;
  const steps = pours ? all.filter((s) => s.targetWaterG == null) : all;
  const at = steps.findIndex((s) => s.targetWaterG != null);
  const fills = at >= 0 && (water == null || steps[at].targetWaterG! >= water - 0.5);
  const prep = (s: Step) => s.targetWaterG == null && !s.atSec;
  // Without a fill step, prep is what's listed first with no time of its own.
  const end = fills ? at : steps.findIndex((s) => !prep(s));
  const lead = steps.slice(0, end < 0 ? steps.length : end), before = lead.filter(prep);
  const step = fills ? steps[at] : null;
  const words = step ? step.label.split(/[^\p{L}\p{N}.,]+/u).map((x) => x.replace(/[.,]+$/, "")).filter(Boolean) : [];
  const says = step && !words.every((x) => FILL_WORDS.test(x)) ? step.label.replace(/[.\s]*$/, "") : null;
  const fill = step ? [says, step.detail].filter(Boolean).join(". ") || null : null;
  return { before, fill, pours, after: [...lead.filter((s) => !prep(s)), ...steps.slice(fills ? at + 1 : lead.length)] };
}
