// A brew's step record ("timeline"): when each step started and how much was poured, against the plan. The timer writes it (Next
// step now / Wait move start times, − / + record grams); Save to Brew Log and Edit brew can correct it, and a brew logged without the
// timer can enter one from its recipe's steps. `brews.timeline` JSON; steps line up with `brews.steps` by index.
import type { Step } from "./brew.js";

export interface TimelineStep { plannedSec: number; startSec: number; plannedG?: number | null; pouredG?: number | null }
/** `entered`: typed in by hand (a brew logged without the timer), not measured by the timer. */
export interface Timeline { steps: TimelineStep[]; finishSec: number | null; entered?: boolean }

/** A step's start counts as late or early from this many seconds off the plan (Brew Log line, prompts). */
export const STEP_LATE_SEC = 5;

const r1 = (n: number) => Math.round(n * 10) / 10;
/** What was poured by the end of the step: the record, else the plan. */
export const actualG = (s: TimelineStep): number | null => s.pouredG ?? s.plannedG ?? null;

/** Replay the recorded starts and pours, falling back to the recipe where there is no record. */
export function brewedSteps(steps: readonly Step[], timeline: Timeline | null | undefined): Step[] {
  return steps.map((step, i) => {
    const actual = timeline?.steps[i];
    return actual ? { ...step, atSec: actual.startSec, targetWaterG: step.targetWaterG == null ? null : actualG(actual) ?? step.targetWaterG } : step;
  });
}

/** The plan as a record (nothing measured): for a brew logged without the timer. */
export function plannedTimeline(steps: Step[], finishSec: number | null = null): Timeline | null {
  if (!steps.length) return null;
  let at = 0;
  return {
    steps: steps.map((s) => { at = s.atSec ?? at; return { plannedSec: at, startSec: at, ...(s.targetWaterG != null ? { plannedG: s.targetWaterG, pouredG: null } : {}) }; }),
    finishSec,
    entered: true,
  };
}

/** The steps at the end sharing the last planned target: the brew's water (a drawdown repeats the last pour's target). */
export function lastPourGroup(tl: Timeline): number[] {
  const steps = tl.steps;
  let last = -1;
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i].plannedG != null) { last = i; break; }
  if (last < 0) return [];
  const target = steps[last].plannedG;
  let first = last;
  while (first > 0 && (steps[first - 1].plannedG === target || steps[first - 1].plannedG == null)) first--;
  while (steps[first].plannedG == null) first++;
  return steps.map((_, i) => i).filter((i) => i >= first && i <= last && steps[i].plannedG === target);
}

/** The water the steps were set up for: the logged water less what the last pour moved it by. */
export function baseWater(tl: Timeline | null, water: number | null): number | null {
  if (water == null) return null;
  const g = tl ? lastPourGroup(tl) : [];
  if (!tl || !g.length) return water;
  const s = tl.steps[g[g.length - 1]];
  return r1(water - ((actualG(s) ?? 0) - (s.plannedG ?? 0)));
}

/** The record with the last pour following the water: what the last pour moved the water by is what it moved the last step by. */
export function withWater(tl: Timeline, water: number | null, base: number | null): Timeline {
  const g = lastPourGroup(tl);
  if (!g.length || water == null || base == null) return tl;
  return { ...tl, steps: tl.steps.map((s, i) => {
    if (!g.includes(i)) return s;
    const v = r1((s.plannedG ?? 0) + water - base);
    return { ...s, pouredG: Math.abs(v - (s.plannedG ?? 0)) < 0.05 ? null : Math.max(0, v) };
  }) };
}

/**
 * Set what a step poured to. In the last pour (`lastPourGroup`) it moves the water instead (the caller's water field, which the
 * record follows through `withWater`): returns the new water. Elsewhere later steps that were following this one (the same planned
 * target and the same grams) move with it, like a drawdown on the timer.
 */
export function setStepGrams(tl: Timeline, i: number, grams: number | null, water: number | null): { timeline: Timeline; water: number | null } {
  const s = tl.steps[i];
  if (!s || s.plannedG == null) return { timeline: tl, water };
  const g = lastPourGroup(tl);
  const v = grams == null ? s.plannedG : Math.max(0, r1(grams));
  if (g.includes(i)) return { timeline: tl, water: water == null ? null : r1(water + v - (actualG(s) ?? 0)) };
  const old = actualG(s);
  const steps = tl.steps.slice();
  const put = (j: number) => { steps[j] = { ...steps[j], pouredG: Math.abs(v - (steps[j].plannedG ?? 0)) < 0.05 ? null : v }; };
  put(i);
  for (let j = i + 1; j < steps.length && !g.includes(j); j++) {
    if (steps[j].plannedG == null) continue;
    if (steps[j].plannedG !== s.plannedG || actualG(steps[j]) !== old) break;
    put(j);
  }
  return { timeline: { ...tl, steps }, water };
}

/** Set when a step started (seconds from the start). */
export function setStepStart(tl: Timeline, i: number, sec: number | null): Timeline {
  if (!tl.steps[i]) return tl;
  const steps = tl.steps.slice();
  steps[i] = { ...steps[i], startSec: sec == null ? steps[i].plannedSec : Math.max(0, Math.round(sec)) };
  return { ...tl, steps };
}

/** Anything differs from the plan (an entered record that matches the plan isn't worth saving). */
export const differsFromPlan = (tl: Timeline | null) =>
  !!tl && tl.steps.some((s) => s.pouredG != null || Math.abs(s.startSec - s.plannedSec) >= 1);

const fmtG = (n: number) => String(r1(n));
const sgn = (n: number) => (n > 0 ? "+" : "−");
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
const labelOf = (steps: Step[] | null | undefined, i: number) => steps?.[i]?.label?.trim() || `Step ${i + 1}`;

/** Flag timing only where the gap changes, so one late step doesn't count every step after it. */
function stepChanges(tl: Timeline | null | undefined) {
  let prevOff = 0;
  return (tl?.steps ?? []).map((s) => {
    const grams = s.pouredG != null && s.plannedG != null ? s.pouredG - s.plannedG : 0;
    const off = Math.round(s.startSec - s.plannedSec);
    const timing = Math.abs(off - prevOff) >= STEP_LATE_SEC ? off : null;
    prevOff = off;
    return { grams: Math.abs(grams) >= 0.05 ? grams : 0, timing, target: s.plannedG };
  });
}

const gramDifference = (grams: number) => `${sgn(grams)}${fmtG(Math.abs(grams))} g`;

/** Named step differences for Compare and brew context. */
export function timelineDiffs(tl: Timeline | null | undefined, steps: Step[] | null | undefined): string[] {
  return stepChanges(tl).flatMap(({ grams, timing }, i) => {
    const bits = [];
    if (grams) bits.push(gramDifference(grams));
    if (timing != null) bits.push(timing === 0 ? "back on time" : `${Math.abs(timing)} s ${timing > 0 ? "late" : "early"}`);
    return bits.length ? [`${labelOf(steps, i)} ${bits.join(", ")}`] : [];
  });
}

/** Counts for the Brew Log. A repeated cumulative target, such as drawdown, counts as one pour. */
export function timelineSummary(tl: Timeline | null | undefined): string[] {
  const changes = stepChanges(tl);
  let lastPour: (typeof changes)[number] | undefined;
  const pours = changes.filter((step) => {
    if (step.target == null) return false;
    const repeated = lastPour?.target === step.target && lastPour.grams === step.grams;
    lastPour = step;
    return step.grams && !repeated;
  });
  const count = (n: number, suffix: string) => n ? `${n} step${n === 1 ? "" : "s"} ${suffix}` : null;
  return [
    count(changes.filter((s) => s.timing != null && s.timing < 0).length, "early"),
    count(changes.filter((s) => s.timing != null && s.timing > 0).length, "late"),
    count(changes.filter((s) => s.timing === 0).length, "back on time"),
    pours.length === 1 ? `1 pour ${gramDifference(pours[0].grams)}` : pours.length ? `${pours.length} pours off plan` : null,
  ].filter((part) => part != null);
}

/** Each step in words (prompts and the assistant): planned and actual start and grams. */
export function timelineLines(tl: Timeline | null | undefined, steps: Step[] | null | undefined): string[] {
  if (!tl) return [];
  const lines = tl.steps.map((t, i) => {
    // Records from before − / + have no planned grams: the step's own target.
    const s = { ...t, plannedG: t.plannedG ?? steps?.[i]?.targetWaterG ?? null };
    const off = Math.round(s.startSec - s.plannedSec);
    const start = `started ${mmss(s.startSec)}${Math.abs(off) >= 1 ? ` (planned ${mmss(s.plannedSec)}, ${Math.abs(off)} s ${off > 0 ? "late" : "early"})` : " as planned"}`;
    const g = s.plannedG == null ? "" : s.pouredG != null && Math.abs(s.pouredG - s.plannedG) >= 0.05
      ? `; poured to ${fmtG(s.pouredG)} g (planned ${fmtG(s.plannedG)} g, ${sgn(s.pouredG - s.plannedG)}${fmtG(Math.abs(s.pouredG - s.plannedG))} g)`
      : `; poured to ${fmtG(s.plannedG)} g as planned`;
    return `${labelOf(steps, i)}: ${start}${g}`;
  });
  if (tl.finishSec != null) lines.push(`Finished at ${mmss(tl.finishSec)}`);
  if (tl.entered) lines.push("(entered by hand after brewing, not measured by the timer)");
  return lines;
}
