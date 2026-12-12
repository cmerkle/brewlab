// Fellow Aiden brew profiles: the shape the brewer takes, its limits, and the round trip to a recipe.
// The limits are the ones Fellow's service accepts (as documented by the community's client for its
// unofficial API); the same checks run in the browser and on the server, so a profile the form lets
// you save is one the Aiden takes.
import type { Step } from "./brew.js";

/** The gear field (`profiles`) that marks a brewer as taking these profiles; set in the gear library's data. */
export const AIDEN_PROFILES = "aiden";
/** Brew-profile formats a brewer can take (gear `profiles`), with the label shown in the gear editor. */
export const PROFILE_FORMATS: Record<string, string> = { [AIDEN_PROFILES]: "Fellow Aiden" };

export interface AidenProfile {
  profileType: number;
  title: string;
  ratio: number;
  bloomEnabled: boolean;
  bloomRatio: number;
  bloomDuration: number;
  bloomTemperature: number;
  ssPulsesEnabled: boolean;
  ssPulsesNumber: number;
  ssPulsesInterval: number;
  ssPulseTemperatures: number[];
  batchPulsesEnabled: boolean;
  batchPulsesNumber: number;
  batchPulsesInterval: number;
  batchPulseTemperatures: number[];
}

/** What a recipe keeps about its Aiden profile (recipes.aidenProfile): the settings, and once sent, the link. */
export interface RecipeAiden {
  profile: AidenProfile;
  /** The brew.link (https only), once made. */
  link?: string | null;
  /** The profile's id on the Aiden it was saved to, so a change updates it instead of adding another. */
  deviceProfileId?: string | null;
  deviceId?: string | null;
  sentAt?: string | null;
  /** The recipe's own numbers when the profile was last filled from it (to notice the recipe changed since). */
  fromRecipe?: string | null;
  /** The profile changed after the link was made: Send again to update the Aiden and the link. */
  stale?: boolean;
}

type Range = { min: number; max: number; step: number };
export const AIDEN_LIMITS = {
  titleMax: 50,
  ratio: { min: 14, max: 20, step: 0.5 },
  bloomRatio: { min: 1, max: 3, step: 0.5 },
  bloomDuration: { min: 1, max: 120, step: 1 },
  temperature: { min: 50, max: 99, step: 0.5 },
  pulses: { min: 1, max: 10, step: 1 },
  interval: { min: 5, max: 60, step: 1 },
} satisfies Record<string, Range | number>;

/** Characters Fellow accepts in a title. */
const TITLE_OK = /^[A-Za-z0-9 !@#$%&*\-+?/.,:)(]+$/;

/** A title the Aiden accepts: accents dropped, dashes made plain, anything else removed, at most 50 characters. */
export function aidenTitle(name: string): string {
  const t = name
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[‐-―−]/g, "-").replace(/[‘’]/g, "").replace(/[“”"']/g, "")
    .replace(/[^A-Za-z0-9 !@#$%&*\-+?/.,:)(]/g, " ")
    .replace(/\s+/g, " ").trim()
    .slice(0, AIDEN_LIMITS.titleMax).trim();
  return t || "Brewlab profile";
}

const snap = (v: number, r: Range) => Math.min(r.max, Math.max(r.min, Math.round(v / r.step) * r.step));
const onStep = (v: unknown, r: Range) => typeof v === "number" && Number.isFinite(v) && v >= r.min && v <= r.max && Math.abs(v / r.step - Math.round(v / r.step)) < 1e-9;

/** Problems with a profile, in words (empty = the Aiden takes it). */
export function aidenProblems(p: AidenProfile): string[] {
  const L = AIDEN_LIMITS, out: string[] = [];
  const range = (r: Range, unit = "") => `${r.min}${unit}–${r.max}${unit}${r.step !== 1 ? ` in steps of ${r.step}` : ""}`;
  if (typeof p.title !== "string" || !p.title.trim()) out.push("Give the profile a title.");
  else if (p.title.length > L.titleMax) out.push(`The title can be at most ${L.titleMax} characters.`);
  else if (!TITLE_OK.test(p.title)) out.push("The title can use letters, numbers, spaces and ! @ # $ % & * - + ? / . , : ( ) only.");
  if (!onStep(p.ratio, L.ratio)) out.push(`Ratio must be 1:${range(L.ratio)}.`);
  if (typeof p.bloomEnabled !== "boolean") out.push("Bloom must be on or off.");
  if (!onStep(p.bloomRatio, L.bloomRatio)) out.push(`Bloom water must be ${range(L.bloomRatio, "×")} the coffee.`);
  if (!onStep(p.bloomDuration, L.bloomDuration)) out.push(`Bloom time must be ${range(L.bloomDuration, " s")}.`);
  if (!onStep(p.bloomTemperature, L.temperature)) out.push(`Bloom temperature must be ${range(L.temperature, " °C")}.`);
  for (const [k, label] of [["ss", "Single-serve"], ["batch", "Batch"]] as const) {
    const n = p[`${k}PulsesNumber`], temps = p[`${k}PulseTemperatures`];
    if (typeof p[`${k}PulsesEnabled`] !== "boolean") out.push(`${label} pulses must be on or off.`);
    if (!onStep(n, L.pulses)) out.push(`${label}: ${range(L.pulses)} pulses.`);
    if (!onStep(p[`${k}PulsesInterval`], L.interval)) out.push(`${label}: pulses ${range(L.interval, " s")} apart.`);
    if (!Array.isArray(temps) || temps.length !== n) out.push(`${label}: one temperature per pulse.`);
    else if (!temps.every((t) => onStep(t, L.temperature))) out.push(`${label}: pulse temperatures must be ${range(L.temperature, " °C")}.`);
  }
  if (p.profileType !== 0) out.push("Unknown profile type.");
  return out;
}

/** Only the profile's own fields, in Fellow's order (anything else, such as ids from a shared link, dropped). */
export function cleanAidenProfile(x: any): AidenProfile {
  return {
    profileType: 0, title: String(x?.title ?? ""), ratio: Number(x?.ratio),
    bloomEnabled: Boolean(x?.bloomEnabled), bloomRatio: Number(x?.bloomRatio), bloomDuration: Number(x?.bloomDuration), bloomTemperature: Number(x?.bloomTemperature),
    ssPulsesEnabled: Boolean(x?.ssPulsesEnabled), ssPulsesNumber: Number(x?.ssPulsesNumber), ssPulsesInterval: Number(x?.ssPulsesInterval),
    ssPulseTemperatures: Array.isArray(x?.ssPulseTemperatures) ? x.ssPulseTemperatures.map(Number) : [],
    batchPulsesEnabled: Boolean(x?.batchPulsesEnabled), batchPulsesNumber: Number(x?.batchPulsesNumber), batchPulsesInterval: Number(x?.batchPulsesInterval),
    batchPulseTemperatures: Array.isArray(x?.batchPulseTemperatures) ? x.batchPulseTemperatures.map(Number) : [],
  };
}

/** The recipe numbers a profile is filled from (compared later to notice the recipe changed). */
export interface ProfileSource { name: string; doseG: number; waterG: number; tempC: number | null; steps: Step[] }
export const recipeFingerprint = (r: ProfileSource) =>
  JSON.stringify([r.doseG, r.waterG, r.tempC, r.steps.map((s) => [s.atSec ?? null, s.targetWaterG ?? null])]);

/**
 * A starting profile from a recipe. The Aiden knows a bloom and evenly spaced pulses (it splits the water
 * itself), so: ratio = water ÷ coffee; a first step whose water is under half the total (or named bloom) is the
 * bloom (its water ÷ coffee, and the time until the next step); the steps after it are the pulses, as far apart as
 * they are on average; every temperature is the recipe's. Each value is snapped onto the Aiden's steps and limits.
 */
export function profileFromRecipe(r: ProfileSource): AidenProfile {
  const L = AIDEN_LIMITS;
  const temp = snap(r.tempC ?? 94, L.temperature);
  const steps = [...r.steps].filter((s) => s.atSec != null || s.targetWaterG != null);
  const first = steps[0];
  const isBloom = !!first && (/bloom/i.test(first.label) || (first.targetWaterG != null && r.waterG > 0 && first.targetWaterG <= r.waterG / 2)) && steps.length > 1;
  const bloomWater = isBloom && first.targetWaterG != null ? first.targetWaterG : r.doseG * 2;
  const bloomTime = isBloom && first.atSec != null && steps[1].atSec != null ? steps[1].atSec - first.atSec : 30;
  const pulses = isBloom ? steps.slice(1) : steps;
  const starts = pulses.map((s) => s.atSec).filter((t): t is number => t != null);
  const gaps = starts.slice(1).map((t, i) => t - starts[i]).filter((g) => g > 0);
  const interval = gaps.length ? gaps.reduce((a, g) => a + g, 0) / gaps.length : 25;
  const n = snap(pulses.length || 2, L.pulses);
  const pulseSet = { n, interval: snap(interval, L.interval), temps: Array.from({ length: n }, () => temp) };
  return {
    profileType: 0,
    title: aidenTitle(r.name),
    ratio: snap(r.doseG > 0 ? r.waterG / r.doseG : 16, L.ratio),
    bloomEnabled: isBloom || steps.length === 0,
    bloomRatio: snap(r.doseG > 0 ? bloomWater / r.doseG : 2, L.bloomRatio),
    bloomDuration: snap(bloomTime, L.bloomDuration),
    bloomTemperature: temp,
    ssPulsesEnabled: true, ssPulsesNumber: pulseSet.n, ssPulsesInterval: pulseSet.interval, ssPulseTemperatures: pulseSet.temps,
    batchPulsesEnabled: true, batchPulsesNumber: pulseSet.n, batchPulsesInterval: pulseSet.interval, batchPulseTemperatures: [...pulseSet.temps],
  };
}

/** Pulse count changed: keep the temperatures there are, and give new pulses the last one (or the bloom's). */
export function resizeTemps(temps: number[], n: number, fallback: number): number[] {
  return Array.from({ length: n }, (_, i) => temps[i] ?? temps[temps.length - 1] ?? fallback);
}

/**
 * A recipe from a profile (importing a brew.link): coffee `doseG` (single-serve by default), water from the ratio,
 * a bloom step, then one step per single-serve pulse sharing the rest of the water evenly. The Aiden does the timing;
 * the steps are there so the recipe reads like the profile and the timer follows it.
 */
export function recipeFromProfile(p: AidenProfile, doseG = 20): { name: string; doseG: number; waterG: number; tempC: number; steps: Step[] } {
  const waterG = Math.round(doseG * p.ratio);
  const steps: Step[] = [];
  let at = 0, poured = 0;
  if (p.bloomEnabled) {
    poured = Math.round(doseG * p.bloomRatio);
    steps.push({ atSec: 0, label: `Bloom to ${poured}g`, targetWaterG: poured, detail: `${p.bloomTemperature}°C for ${p.bloomDuration}s` });
    at = p.bloomDuration;
  }
  const n = p.ssPulsesEnabled ? p.ssPulsesNumber : 1;
  for (let i = 0; i < n; i++) {
    const target = i === n - 1 ? waterG : Math.round(poured + ((waterG - poured) * (i + 1)) / n);
    const t = p.ssPulseTemperatures[i] ?? p.bloomTemperature;
    steps.push({ atSec: at, label: n === 1 ? `Pour to ${target}g` : `Pulse ${i + 1} to ${target}g`, targetWaterG: target, detail: `${t}°C` });
    at += p.ssPulsesInterval;
  }
  return { name: p.title, doseG, waterG, tempC: p.bloomEnabled ? p.bloomTemperature : p.ssPulseTemperatures[0] ?? 94, steps };
}

/** The id in a brew.link ("https://brew.link/p/ws98", or the bare id); null if it isn't one. */
export function brewLinkId(text: string): string | null {
  const s = text.trim();
  const m = /^(?:https?:\/\/(?:www\.)?brew\.link\/p\/)?([A-Za-z0-9]{2,32})\/?$/.exec(s);
  return m ? m[1] : null;
}
export const brewLinkUrl = (id: string) => `https://brew.link/p/${id}`;

/** The profile as text, for typing into Fellow's app by hand. */
export function aidenProfileText(p: AidenProfile): string {
  const set = (k: "ss" | "batch", label: string) =>
    p[`${k}PulsesEnabled`] ? `${label}: ${p[`${k}PulsesNumber`]} pulses, ${p[`${k}PulsesInterval`]} s apart, ${p[`${k}PulseTemperatures`].map((t) => `${t}°C`).join(", ")}` : `${label}: pulses off`;
  return [
    p.title, `Ratio 1:${p.ratio}`,
    p.bloomEnabled ? `Bloom: ${p.bloomRatio}× coffee, ${p.bloomDuration} s, ${p.bloomTemperature}°C` : "Bloom: off",
    set("ss", "Single-serve"), set("batch", "Batch"),
  ].join("\n");
}

/** The Aiden's limits in words, for the assistant's prompt (from AIDEN_LIMITS, so they can't drift apart). */
export function aidenLimitsText(): string {
  const L = AIDEN_LIMITS;
  const r = (x: Range, unit = "") => `${x.min}–${x.max}${unit}${x.step !== 1 ? ` in steps of ${x.step}` : ""}`;
  return `title up to ${L.titleMax} characters (letters, numbers, spaces and ! @ # $ % & * - + ? / . , : ( ) only); ratio 1:${r(L.ratio)}; ` +
    `bloomEnabled; bloomRatio ${r(L.bloomRatio, "×")} the coffee; bloomDuration ${r(L.bloomDuration, " s")}; temperatures ${r(L.temperature, " °C")}; ` +
    `for the single-serve basket (ss…) and the batch basket (batch…) separately: pulses on/off, ${r(L.pulses)} pulses, ${r(L.interval, " s")} apart, and one temperature per pulse`;
}

/**
 * A profile someone (the assistant) suggested, made into one the Aiden takes, or the first reason it can't be: only
 * Fellow's fields; the title made acceptable (from `fallbackTitle` when empty); each basket's temperature list fitted
 * to its pulse count. Values outside the limits are not moved: they are reported.
 */
export function checkAidenProfile(x: unknown, fallbackTitle: string): { profile: AidenProfile; problem: null } | { profile: null; problem: string } {
  if (!x || typeof x !== "object") return { profile: null, problem: "It wasn't a profile." };
  const p = cleanAidenProfile(x);
  p.title = aidenTitle(p.title.trim() || fallbackTitle);
  for (const k of ["ss", "batch"] as const) {
    const n = p[`${k}PulsesNumber`];
    if (Number.isInteger(n) && n >= AIDEN_LIMITS.pulses.min && n <= AIDEN_LIMITS.pulses.max) p[`${k}PulseTemperatures`] = resizeTemps(p[`${k}PulseTemperatures`], n, p.bloomTemperature);
  }
  const problems = aidenProblems(p);
  return problems.length ? { profile: null, problem: problems[0] } : { profile: p, problem: null };
}
