// Fellow Aiden brew profiles: the shape the brewer takes, its limits, and the round trip to a recipe.
// The limits are the ones Fellow's service accepts (as documented by the community's client for its
// unofficial API); the same checks run in the browser and on the server, so a profile the form lets
// you save is one the Aiden takes.
import type { Step } from "./brew.js";
import { fmtClock } from "./clock.js";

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
  /** The Aiden's name when it was saved there (shown as where the profile lives). */
  deviceName?: string | null;
  /** Saved on the Aiden, but Fellow didn't make its brew.link: sending again shares that profile, never a second one. */
  linkPending?: boolean;
  /** Fellow may have created a profile without returning its id. Check the brewer before trying another create. */
  createPending?: { deviceId: string; deviceName: string; title: string };
  /**
   * Which profile this is: made new when a profile is added (or added again after being removed), kept through edits.
   * A send stores its result only on the same one, so a send still running when the profile was removed and made
   * again can't attach the old profile's Aiden or link to the new one.
   */
  gen?: string;
  /** The recipe's own numbers when the profile was last filled from it (to notice the recipe changed since). */
  fromRecipe?: string | null;
  /** The profile changed after the link was made: Send again to update the Aiden and the link. */
  stale?: boolean;
  /**
   * The recipe's usual profile while `profile` is one changed for a single brew (another temperature, a trial's pulses): Brew
   * setup offers to put it back. Cleared when the profile is saved as the recipe's own, or the trial is kept.
   */
  oneOff?: AidenProfile | null;
  /** What the Aiden had when it and the recipe were last the same (sent, imported or updated from it): tells which side changed since. */
  onMachine?: AidenProfile | null;
  /** The profile on the Aiden this recipe was made from, and whose that was. Fellow's own are never written over (fellowsOwn). */
  source?: { deviceId: string; profileId: string; group: "yours" | "drops" | "fellow" } | null;
}

type Range = { min: number; max: number; step: number };
export const AIDEN_LIMITS = {
  titleMax: 50,
  /** Up to this much water takes the single-serve basket (Fellow's guide: 450 ml, 3 cups). */
  singleServeMaxG: 450, batchMaxDoseG: 82.5, batchMaxColdDoseG: 110,
  ratio: { min: 14, max: 20, step: 0.5 },
  bloomRatio: { min: 1, max: 3, step: 0.5 },
  bloomDuration: { min: 1, max: 120, step: 1 },
  temperature: { min: 50, max: 99, step: 0.5 },
  pulses: { min: 1, max: 10, step: 1 },
  // Fellow's help documents pulses down to 1 s apart (single-serve; batch from firmware 1.4.16).
  interval: { min: 1, max: 60, step: 1 },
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

/** Profile types Brewlab takes: 0 = a hot brew (the shape above). Others (cold brew) aren't understood, so they're refused. */
export const AIDEN_PROFILE_TYPES = [0];
const BOOL_KEYS = ["bloomEnabled", "ssPulsesEnabled", "batchPulsesEnabled"] as const;
const NUM_KEYS = ["ratio", "bloomRatio", "bloomDuration", "bloomTemperature", "ssPulsesNumber", "ssPulsesInterval", "batchPulsesNumber", "batchPulsesInterval"] as const;
const LIST_KEYS = ["ssPulseTemperatures", "batchPulseTemperatures"] as const;

/**
 * A profile from outside (a browser, a brew.link, the assistant), checked before anything is filled in or dropped:
 * every field present with its own type (no "false" read as on, no missing switch read as off, no "94" read as 94),
 * and a profile type Brewlab takes. `typeOptional`: an assistant's suggestion may leave the type out (it's a hot one).
 */
export function readAidenProfile(x: unknown, opts: { typeOptional?: boolean } = {}): { profile: AidenProfile; problem: null } | { profile: null; problem: string } {
  if (!x || typeof x !== "object" || Array.isArray(x)) return { profile: null, problem: "It wasn't a profile." };
  const o = x as Record<string, unknown>;
  const type = o.profileType === undefined && opts.typeOptional ? 0 : o.profileType;
  if (typeof type !== "number" || !AIDEN_PROFILE_TYPES.includes(type))
    return { profile: null, problem: `It's a kind of profile Brewlab can't take (type ${JSON.stringify(type ?? null)}${type === undefined ? ", not stated" : ""}; perhaps a cold brew). Only hot brew profiles are supported.` };
  if (typeof o.title !== "string") return { profile: null, problem: "Its title is missing." };
  for (const k of BOOL_KEYS) if (typeof o[k] !== "boolean") return { profile: null, problem: `${k} must be true or false.` };
  for (const k of NUM_KEYS) if (typeof o[k] !== "number" || !Number.isFinite(o[k])) return { profile: null, problem: `${k} must be a number.` };
  for (const k of LIST_KEYS) if (!Array.isArray(o[k]) || !(o[k] as unknown[]).every((t) => typeof t === "number" && Number.isFinite(t))) return { profile: null, problem: `${k} must be a list of numbers.` };
  return { profile: cleanAidenProfile(o), problem: null };
}

/** Only the profile's own fields, in Fellow's order (anything else, such as ids from a shared link, dropped). Run readAidenProfile first on anything from outside. */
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
export interface ProfileSource { name: string; doseG: number; waterG: number; tempC: number | null; steps: Step[]; /** Says which basket (basketOf). */ method?: string | null }
/** What the profile is made from: the numbers, each step's time and water, and whether it's named a bloom (that decides the bloom). */
export const recipeFingerprint = (r: ProfileSource) =>
  JSON.stringify([r.doseG, r.waterG, r.tempC, r.steps.map((s) => [s.atSec ?? null, s.targetWaterG ?? null, BLOOM.test(s.label ?? "")])]);

const BLOOM = /bloom/i;

/**
 * How a recipe's steps read to the Aiden, which only knows a bloom and evenly spaced pulses (it splits the water itself):
 * the pours are the steps whose water target goes up; everything else (a stir, a wait, a Finish cue, a prep step) is a
 * cue the Aiden doesn't do. The first pour is the bloom when it's named one, or is at most half the water, and more pours follow.
 */
export function aidenSteps(r: ProfileSource) {
  const pours: Step[] = [], cues: Step[] = [];
  let top = 0;
  for (const s of r.steps) {
    if (s.targetWaterG != null && s.targetWaterG > top) { pours.push(s); top = s.targetWaterG; }
    else cues.push(s);
  }
  const first = pours[0];
  const bloom = !!first && pours.length > 1 && (BLOOM.test(first.label ?? "") || (r.waterG > 0 && first.targetWaterG! <= r.waterG / 2)) ? first : null;
  return { bloom, pulses: bloom ? pours.slice(1) : pours, cues };
}

/**
 * A starting profile from a recipe, and what was changed or left out to make it (in words, shown before it's saved or
 * sent). Ratio = water ÷ coffee; the bloom (see aidenSteps) = its water ÷ coffee, for the time until the next pour; the
 * pulses = the pours after it, as far apart as they are on average; every temperature is the recipe's. Each value is
 * snapped onto the Aiden's steps and limits, and a value that moved is said.
 */
export function aidenFromRecipe(r: ProfileSource, fmtTemp: (c: number) => string = (c) => `${c}°C`): { profile: AidenProfile; notes: string[] } {
  const L = AIDEN_LIMITS, notes: string[] = [];
  // `slack`: what rounding to grams alone can move a value by, so 650 g / 40.6 g reads as 1:16.
  const fit = (v: number, rng: Range, say: (from: string, to: string) => string, show = (x: number) => String(Math.round(x * 10) / 10), slack = 0) => {
    const out = snap(v, rng);
    if (Math.abs(out - v) > 1e-9 + slack && show(out) !== show(v)) notes.push(say(show(v), show(out)));
    return out;
  };
  const temp = r.tempC == null ? 94 : fit(r.tempC, L.temperature, (a, b) => `Temperature ${a} → ${b} (the Aiden takes ${fmtTemp(L.temperature.min)}–${fmtTemp(L.temperature.max)} in half degrees).`, (c) => fmtTemp(Math.round(c * 10) / 10));
  if (r.tempC == null) notes.push(`The recipe has no temperature, so it's ${fmtTemp(temp)}.`);
  const { bloom, pulses, cues } = aidenSteps(r);
  const timed = (s: Step) => `${s.label?.trim() || "a step"}${s.atSec != null ? ` at ${fmtClock(s.atSec)}` : ""}`;
  if (cues.length) notes.push(`Left out (not a pour the Aiden makes): ${cues.map(timed).join(", ")}.`);
  const none = !bloom && !pulses.length;
  if (none) notes.push("The recipe has no water targets to follow, so this is a 2× bloom for 30 s and two pulses 25 s apart. Check them.");
  const bloomWater = bloom ? bloom.targetWaterG! : r.doseG * 2;
  const next = bloom ? pulses[0] : null;
  let bloomTime = 30;
  if (bloom) {
    if (bloom.atSec != null && next?.atSec != null && next.atSec > bloom.atSec) bloomTime = next.atSec - bloom.atSec;
    else notes.push("The bloom has no time to the next pour, so it's 30 s.");
  }
  const gaps = pulses.slice(1).flatMap((s, i) => {
    const before = pulses[i].atSec;
    return before != null && s.atSec != null ? [s.atSec - before] : [];
  });
  const positiveGaps = gaps.filter((g) => g > 0);
  const avg = positiveGaps.length ? positiveGaps.reduce((a, g) => a + g, 0) / positiveGaps.length : 25;
  const even = Math.round(snap(avg, L.interval));
  if (positiveGaps.length > 1 && positiveGaps.some((g) => Math.abs(g - even) >= 1)) notes.push(`The pours are ${positiveGaps.map((g) => `${Math.round(g)} s`).join(", ")} apart; the Aiden spaces pulses evenly, so they're ${even} s apart.`);
  const timedPulses = pulses.flatMap((s) => s.atSec == null ? [] : [s.atSec]);
  if (new Set(timedPulses).size < timedPulses.length) notes.push(`Some pulses start together in the recipe; the Aiden spaces them ${even} s apart.`);
  if (pulses.some((s) => s.atSec == null)) notes.push(`Some pulses have no start time; the Aiden spaces them ${even} s apart${positiveGaps.length ? " using the timed gaps between adjacent pulses" : " using the default interval"}.`);
  // The Aiden splits the water after the bloom equally, whatever the recipe pours.
  const grams = pulses.map((s, i) => s.targetWaterG! - ((i ? pulses[i - 1] : bloom)?.targetWaterG ?? 0)), each = grams.reduce((a, g) => a + g, 0) / (grams.length || 1);
  if (grams.some((g) => Math.abs(g - each) > Math.max(5, each * 0.1))) notes.push(`The pours are ${grams.map((g) => `${Math.round(g)} g`).join(", ")}; the Aiden makes its pulses equal, about ${Math.round(each)} g each.`);
  const last = (pulses.at(-1) ?? bloom)?.targetWaterG;
  if (last != null && Math.abs(last - r.waterG) > Math.max(2, r.waterG * 0.005)) notes.push(`The pours end at ${Math.round(last)} g; the Aiden pours all ${Math.round(r.waterG * 10) / 10} g.`);
  const first = bloom ?? pulses[0];
  if (first?.atSec != null && first.atSec > 0) notes.push(`The first pour is at ${fmtClock(first.atSec)}; the Aiden starts its ${bloom ? "bloom" : "first pulse"} straight away.`);
  const count = pulses.length || 2;
  const n = fit(count, L.pulses, (a, b) => `${a} pours → ${b} pulses (the Aiden does at most ${L.pulses.max}).`);
  const interval = fit(avg, L.interval, (a, b) => `Pulses ${a} s apart → ${b} s (the Aiden takes ${L.interval.min}–${L.interval.max} s).`);
  const temps = Array.from({ length: n }, () => temp);
  const ratio = r.doseG > 0 ? fit(r.waterG / r.doseG, L.ratio, (a, b) => `Ratio 1:${a} → 1:${b} (the Aiden takes 1:${L.ratio.min}–1:${L.ratio.max} in halves).`, undefined, (r.waterG / r.doseG) * 0.051 / r.doseG) : 16;
  const bloomRatio = r.doseG > 0 ? fit(bloomWater / r.doseG, L.bloomRatio, (a, b) => `Bloom water ${a}× → ${b}× the coffee (the Aiden takes ${L.bloomRatio.min}–${L.bloomRatio.max}× in halves).`, undefined, 0.5 / r.doseG + (bloomWater / r.doseG) * 0.051 / r.doseG) : 2;
  return {
    profile: {
      profileType: 0,
      title: aidenTitle(r.name),
      ratio,
      bloomEnabled: !!bloom || none,
      bloomRatio,
      bloomDuration: fit(bloomTime, L.bloomDuration, (a, b) => `Bloom ${a} s → ${b} s (the Aiden takes ${L.bloomDuration.min}–${L.bloomDuration.max} s).`),
      bloomTemperature: temp,
      ssPulsesEnabled: true, ssPulsesNumber: n, ssPulsesInterval: interval, ssPulseTemperatures: temps,
      batchPulsesEnabled: true, batchPulsesNumber: n, batchPulsesInterval: interval, batchPulseTemperatures: [...temps],
    },
    notes,
  };
}
export const profileFromRecipe = (r: ProfileSource) => aidenFromRecipe(r).profile;

/** Pulse count changed: keep the temperatures there are, and give new pulses the last one (or the bloom's). */
export function resizeTemps(temps: number[], n: number, fallback: number): number[] {
  return Array.from({ length: n }, (_, i) => temps[i] ?? temps[temps.length - 1] ?? fallback);
}

export type AidenBasket = "ss" | "batch";
export const BASKETS: Record<AidenBasket, string> = { ss: "Single-serve", batch: "Batch" };
/**
 * A basket's brew temperature when its pulses are off: the Aiden still brews at a temperature, and the profile keeps
 * it as the first pulse's (Fellow's app asks for one brew temperature with the advanced phases off).
 */
export const basketTemp = (p: AidenProfile, k: AidenBasket) => p[`${k}PulseTemperatures`][0] ?? p.bloomTemperature;

/**
 * A recipe from a profile (importing a brew.link) for one basket: coffee `doseG`, water from the ratio, a bloom step,
 * then one step per pulse of that basket sharing the rest of the water evenly (one pour when its pulses are off). The
 * Aiden does the timing; the steps are there so the recipe reads like the profile and the timer follows it.
 */
export function recipeFromProfile(p: AidenProfile, doseG = 20, basket: AidenBasket = "ss", waterG = Math.round(doseG * p.ratio)): { name: string; doseG: number; waterG: number; tempC: number; steps: Step[] } {
  const steps: Step[] = [];
  let at = 0, poured = 0;
  if (p.bloomEnabled) {
    poured = Math.round(doseG * p.bloomRatio);
    steps.push({ atSec: 0, label: `Bloom to ${poured}g`, targetWaterG: poured, detail: `${p.bloomTemperature}°C for ${p.bloomDuration}s` });
    at = p.bloomDuration;
  }
  const on = p[`${basket}PulsesEnabled`];
  const n = on ? p[`${basket}PulsesNumber`] : 1;
  const temps = p[`${basket}PulseTemperatures`];
  for (let i = 0; i < n; i++) {
    const target = i === n - 1 ? waterG : Math.round(poured + ((waterG - poured) * (i + 1)) / n);
    const t = (on ? temps[i] : undefined) ?? basketTemp(p, basket);
    steps.push({ atSec: at, label: n === 1 ? `Pour to ${target}g` : `Pulse ${i + 1} to ${target}g`, targetWaterG: target, detail: `${t}°C` });
    at += p[`${basket}PulsesInterval`];
  }
  return { name: p.title, doseG, waterG, tempC: basketTemp(p, basket), steps };
}

/** Which basket a water amount goes in: the green single-serve one up to 450 g, the blue batch one above. */
export const basketFor = (waterG: number): AidenBasket => (waterG <= AIDEN_LIMITS.singleServeMaxG ? "ss" : "batch");
/**
 * The basket a recipe or brew was made for. Its grind category says which (BASKET_METHOD); above 450 g it's always the batch one.
 * The Aiden's profile doesn't hold the basket (or the water): both are set at the machine.
 */
export const basketOf = (waterG: number, method?: string | null): AidenBasket => (method === "batch" ? "batch" : basketFor(waterG));
/** An amount either basket takes (only with your own lists: 450 ml as a batch, say). Which basket's pulses the Aiden runs there isn't known, so both get the batch's. */
export const eitherBasket = (waterG: number, basket: AidenBasket) => basket === "batch" && waterG <= AIDEN_LIMITS.singleServeMaxG;
export const bothBaskets = (p: AidenProfile, from: AidenBasket): AidenProfile => {
  const to = from === "ss" ? "batch" : "ss";
  return { ...p, [`${to}PulsesEnabled`]: p[`${from}PulsesEnabled`], [`${to}PulsesNumber`]: p[`${from}PulsesNumber`], [`${to}PulsesInterval`]: p[`${from}PulsesInterval`], [`${to}PulseTemperatures`]: [...p[`${from}PulseTemperatures`]] };
};
/** The grind category closest to a basket: Fellow's settings for the cone are its pour-over ones, well finer than for a batch. */
export const BASKET_METHOD: Record<AidenBasket, "pourover" | "batch"> = { ss: "pourover", batch: "batch" };
/** The most coffee Fellow allows in the batch basket, whatever the water (more can overflow); it states none for the single-serve one. */
export const maxDose = (basket: AidenBasket, cold = false): number | null => basket === "ss" ? null : cold ? AIDEN_LIMITS.batchMaxColdDoseG : AIDEN_LIMITS.batchMaxDoseG;

/** The temperatures a basket's brew runs at: the bloom's (when on), then each pulse's. */
export const basketTemps = (p: AidenProfile, k: AidenBasket): number[] =>
  [...(p.bloomEnabled ? [p.bloomTemperature] : []), ...(p[`${k}PulsesEnabled`] ? p[`${k}PulseTemperatures`] : [basketTemp(p, k)])];
/** The recipe's usual profile, not one it was changed to for a single brew. */
export const usualProfile = (a: Pick<RecipeAiden, "profile" | "oneOff">): AidenProfile => a.oneOff ?? a.profile;
export const sameProfile = (a: AidenProfile, b: AidenProfile) => JSON.stringify(cleanAidenProfile(a)) === JSON.stringify(cleanAidenProfile(b));
/** How many pulses a basket makes (pulses off = one pour). */
export const pulseCount = (p: AidenProfile, k: AidenBasket) => (p[`${k}PulsesEnabled`] ? p[`${k}PulsesNumber`] : 1);
/** The pulses in a brew the Aiden made, from its logged steps; null when they aren't an Aiden's (see aidenPours). */
export const pulsesLogged = (steps: readonly Step[] | null | undefined): number | null =>
  steps?.length && steps.every((s) => /^(Bloom|Pour|Pulse \d+)$/.test(s.label)) ? steps.filter((s) => s.label !== "Bloom").length || null : null;
/**
 * The program for one brew: the usual profile with this brew's ratio, temperature (the first pulse's; the rest move with it) and number
 * of pulses, when the brew asks for others. The one profile that's sent, shown at the machine and logged.
 */
export function programFor(usual: AidenProfile, basket: AidenBasket, ask: { tempC?: number | null; pulses?: number | null; ratio?: number | null }): AidenProfile {
  let p = ask.ratio != null && ask.ratio !== usual.ratio ? { ...usual, ratio: ask.ratio } : usual;
  if (ask.pulses != null && ask.pulses !== pulseCount(p, basket))
    p = { ...p, [`${basket}PulsesEnabled`]: true, [`${basket}PulsesNumber`]: ask.pulses, [`${basket}PulseTemperatures`]: resizeTemps(p[`${basket}PulseTemperatures`], ask.pulses, p.bloomTemperature) };
  return ask.tempC != null && Math.abs(basketTemp(p, basket) - ask.tempC) > 0.25 ? shiftProfileTemp(p, ask.tempC, basket) : p;
}
/** Every temperature moved so the first pulse of `basket` is at `toC` (differences between pulses kept, within the limits). */
export function shiftProfileTemp(p: AidenProfile, toC: number, basket: AidenBasket): AidenProfile {
  const by = toC - basketTemp(p, basket), move = (t: number) => snap(t + by, AIDEN_LIMITS.temperature);
  return { ...p, bloomTemperature: move(p.bloomTemperature), ssPulseTemperatures: p.ssPulseTemperatures.map(move), batchPulseTemperatures: p.batchPulseTemperatures.map(move) };
}
/**
 * What the Aiden pours when it's set to `waterG`: it knows the water and the profile's ratio, not the coffee you weighed, so
 * the bloom is a multiple of water ÷ ratio. For the brew log; the times are the profile's (drawdown isn't known).
 */
export function aidenPours(p: AidenProfile, waterG: number, basket = basketFor(waterG)): Step[] {
  const temps = basketTemps(p, basket), same = temps.every((t) => t === temps[0]);
  return recipeFromProfile(p, waterG / p.ratio, basket, waterG).steps.map((s) => ({ ...s, label: s.label.replace(/ to [\d.]+g$/, ""), detail: same ? null : s.detail }));
}
/** One basket's program in a line, e.g. "Bloom 2.5× for 0:45, then 2 pulses 0:45 apart". */
export function basketWords(p: AidenProfile, k: AidenBasket): string {
  const n = p[`${k}PulsesEnabled`] ? p[`${k}PulsesNumber`] : 1;
  const pulses = n === 1 ? "one pour" : `${n} pulses ${fmtClock(p[`${k}PulsesInterval`])} apart`;
  return p.bloomEnabled ? `Bloom ${p.bloomRatio}× the coffee for ${fmtClock(p.bloomDuration)}, then ${pulses}` : pulses.replace(/^o/, "O");
}
/** The recipe has moved on since its profile was filled from it, and filling it again would give another profile. */
export function profileBehind(r: ProfileSource, a: RecipeAiden | null | undefined): boolean {
  return !!a?.fromRecipe && a.fromRecipe !== recipeFingerprint(r) && !sameProfile({ ...profileFromRecipe(r), title: a.profile.title }, { ...usualProfile(a), title: a.profile.title });
}

/**
 * The program a recipe is on the Aiden: the one saved with it, or, for a recipe never saved for the Aiden (or whose pours changed
 * since, outside the editor), one made from its steps, with what that changed. A new temperature alone moves the saved one's.
 */
export function recipeProgram(r: ProfileSource, a: RecipeAiden | null | undefined, fmtTemp?: (c: number) => string): { profile: AidenProfile; notes: string[] } {
  if (a) {
    const usual = usualProfile(a);
    if (!profileBehind(r, a)) return { profile: usual, notes: [] };
    try {
      const [, water, tempC, steps] = JSON.parse(a.fromRecipe!) as [number, number, number | null, [number | null, number | null, boolean][]];
      const now = JSON.parse(recipeFingerprint(r))[3] as typeof steps;
      const same = now.length === steps.length && now.every(([at, g, b], i) => at === steps[i][0] && b === steps[i][2] && (g == null) === (steps[i][1] == null)
        && (g == null || Math.abs(g / r.waterG - steps[i][1]! / water) < 0.01));
      if (same) return { profile: r.tempC != null && r.tempC !== tempC ? programFor(usual, basketOf(r.waterG, r.method), { tempC: snap(r.tempC, AIDEN_LIMITS.temperature) }) : usual, notes: [] };
    } catch { /* made from the steps below */ }
  }
  return aidenFromRecipe(r, fmtTemp);
}
/** A new recipe's program: Fellow's own defaults (96 °C, a 2× bloom for 30 s, then 3 pulses 23 s apart, or one pour for a batch). */
export const AIDEN_START: AidenProfile = {
  profileType: 0, title: "", ratio: 16, bloomEnabled: true, bloomRatio: 2, bloomDuration: 30, bloomTemperature: 96,
  ssPulsesEnabled: true, ssPulsesNumber: 3, ssPulsesInterval: 23, ssPulseTemperatures: [96, 96, 96],
  batchPulsesEnabled: true, batchPulsesNumber: 1, batchPulsesInterval: 23, batchPulseTemperatures: [96],
};
/**
 * A recipe's Aiden settings without what belongs to one Aiden and Fellow account (its ids, its name, whether it was sent), for exports and
 * restores: elsewhere, or on a new install, the recipe has to be sent again. A link stays only when it gives the recipe's own settings.
 */
export function portableAiden(a: RecipeAiden): RecipeAiden {
  return { profile: usualProfile(a), link: a.stale || a.linkPending || a.oneOff ? null : a.link ?? null, fromRecipe: a.fromRecipe ?? null, ...(a.gen ? { gen: a.gen } : {}) };
}
/** The Aiden's half-step ratio nearest to one. */
export const aidenRatio = (ratio: number) => snap(ratio, AIDEN_LIMITS.ratio);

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
    p[`${k}PulsesEnabled`] ? `${label}: ${p[`${k}PulsesNumber`] === 1 ? "1 pulse" : `${p[`${k}PulsesNumber`]} pulses, ${p[`${k}PulsesInterval`]} s apart`}, ${p[`${k}PulseTemperatures`].map((t) => `${t}°C`).join(", ")}` : `${label}: pulses off, brews at ${basketTemp(p, k)}°C`;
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

/** The strongest half-step ratio the batch basket takes with this much water. */
const strongestBatch = (g: number) => Math.max(AIDEN_LIMITS.ratio.min, Math.ceil((g / AIDEN_LIMITS.batchMaxDoseG) * 2 - 1e-9) / 2);
const batchRatiosText = () => [1200, 1300, 1400, 1500].map((g) => `1:${strongestBatch(g)} or weaker at ${g} g`).join(", ");
/** How the Aiden brews, for AI prompts (Fellow's get-to-know-you guide and grind guidance). */
export const aidenBrewText = () =>
  `The Aiden has two baskets, and the recipe's grind category says which it uses: pourover for the single-serve basket (up to ${AIDEN_LIMITS.singleServeMaxG} g of water, clearly finer than a batch), ` +
  `batch for the batch basket (more water than that, coarser for the largest batches). An amount on both baskets' lists is for the single-serve one unless a batch is asked for, and then give both baskets the same pulses. The batch basket takes at most ${AIDEN_LIMITS.batchMaxDoseG} g of coffee, so the strongest ratio depends on the water: ${batchRatiosText()}. ` +
  `The ratio goes in half steps. Fellow's own defaults are 96 °C, 1:16, a 2× bloom for 30 s, then 3 pulses 23 s apart for single serve and 1 for a batch: a reference, not a rule. ` +
  `Nobody pours, stirs or swirls: write no hand technique, only a bloom step and evenly spaced pulse steps that share the rest of the water equally.`;

/**
 * A profile someone (the assistant) suggested, made into one the Aiden takes, or the first reason it can't be: only
 * Fellow's fields; the title made acceptable (from `fallbackTitle` when empty); each basket's temperature list fitted
 * to its pulse count. Values outside the limits are not moved: they are reported.
 */
export function checkAidenProfile(x: unknown, fallbackTitle: string): { profile: AidenProfile; problem: null } | { profile: null; problem: string } {
  const r = readAidenProfile(x, { typeOptional: true });
  if (r.problem != null) return r;
  const p = r.profile;
  p.title = aidenTitle(p.title.trim() || fallbackTitle);
  for (const k of ["ss", "batch"] as const) {
    const n = p[`${k}PulsesNumber`];
    // Every temperature given is checked, extras too: one out of range is refused, not trimmed away unseen.
    const bad = p[`${k}PulseTemperatures`].find((t) => typeof t !== "number" || t < AIDEN_LIMITS.temperature.min || t > AIDEN_LIMITS.temperature.max);
    if (bad !== undefined) return { profile: null, problem: `A ${BASKETS[k].toLowerCase()} pulse temperature (${bad}) is outside the Aiden's ${AIDEN_LIMITS.temperature.min}–${AIDEN_LIMITS.temperature.max}°C.` };
    if (Number.isInteger(n) && n >= AIDEN_LIMITS.pulses.min && n <= AIDEN_LIMITS.pulses.max) p[`${k}PulseTemperatures`] = resizeTemps(p[`${k}PulseTemperatures`], n, p.bloomTemperature);
  }
  const problems = aidenProblems(p);
  return problems.length ? { profile: null, problem: problems[0] } : { profile: p, problem: null };
}
