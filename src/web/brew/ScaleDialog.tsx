import { WhoDrank } from "../Auth";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Brew, type Recipe } from "../api";
import { FullScreen, Glyph, NumInput, AutoTextarea, WaterInput, TempInput, useData, Field, Info, Stars, fmtRating, ErrorBox, fmtTime, fmtDate, getPref, setPref, usePref, useTemp, useVocab, TimeInput } from "../ui";
import { againstTarget, fmtTarget, scaleTarget, targetWords } from "../../shared/target";
import { scaleSteps, scaleStepTimes, timeFactor, ratioOf, fmtRatio, RATIO_TOGGLES, fmtG, stepTimes, timerState, nextStepNow, adjustPour, pouredWater, pourWeights, type Pours, type Step, type StepShift, hasUnscaledQuantities, hasTimeText, incompleteWaterTarget } from "../../shared/brew";
import { GrinderSwitcher, grindFor, grindLabel, useGrinders, methodOf } from "../grindui";
import { dosePercent, roastPercent, shiftGrind, fmtGrind, toGrindNumber, adjustmentSpan, rangeFor, dialToValue, activeGrindInCurrentUnits } from "../../shared/grind";
import { roastLevelOf } from "../../shared/stash";
import { RatioCalculator, RatioFields, useHeldRatio } from "./RatioCalculator";
import { WaterSelect } from "./Water";
import { AdviceCard, BrewTagFields, SliderFields, FollowUpCard, NextTimeBanner } from "./Advice";
import type { FollowUp, Suggestion } from "../api";
import { differsFromPlan, lastPourGroup, plannedTimeline, setStepGrams, setStepStart, withWater, type Timeline } from "../../shared/timeline";
import { StepRecordFields } from "./StepRecord";
import type { AdviceChange } from "../../shared/suggest";

export interface BrewPlan {
  recipeId: number | null;
  notes?: string | null;
  name: string;
  brewerId: string | null;
  brewerName: string | null;
  method: Recipe["method"];
  coffee: string | null;
  doseG: number;
  waterG: number;
  tempC: number | null;
  grinderId: string | null;
  grinderName: string | null;
  grindSetting: number | null;
  grindSecondary?: string | null;
  steps: Step[];
  inventoryId: number | null;
  /** The recipe's default water recipe. */
  waterId?: number | null;
  waterName?: string | null;
  /** Grinder picked on the recipe card's switcher (converted from the original). */
  selectedGrinderId?: string | null;
  /** The roast the recipe was written for (null = the roast nudge's baseline). */
  roastLevel?: string | null;
  /** When the brew should finish, in seconds (the recipe's, or a re-brewed brew's). */
  targetSec?: number | null;
}

export const planFromRecipe = (r: Recipe): BrewPlan => ({ ...r, recipeId: r.id });
export const planFromBrew = (b: Brew): BrewPlan => ({
  recipeId: b.recipeId, name: b.recipeName || "Re-brew", brewerId: b.brewerId, brewerName: b.brewerName, method: b.method,
  coffee: b.coffee, doseG: b.doseG, waterG: b.waterG, tempC: b.tempC, grinderId: b.grinderId, grinderName: b.grinderName,
  grindSetting: b.grindSetting, grindSecondary: b.grindSecondary, steps: b.steps ?? [], inventoryId: b.inventoryId, waterId: b.waterId, waterName: b.waterName,
  targetSec: b.targetSec ?? null,
});

/* ------------------------------ active brew (survives the PWA being closed) ------------------------------ */

export interface ActiveBrew {
  plan: BrewPlan;
  dose: number | null;
  water: number | null;
  grinderId: string | null;
  grind: number | null;
  grindSecondary?: string | null;
  tempC?: number | null;
  inventoryId: number | null;
  waterId?: number | null;
  /** The screen it was on. Brew setup, the timer before Start and a log without the timer are kept too (`notStarted`), so a
   *  reload (iOS Safari moving between a foldable's screens) brings them back; `startAt` is then when it was saved. */
  phase: "setup" | "timer" | "log";
  startAt: number;
  notStarted?: boolean;
  /** Brew setup's own steps (edited for this brew) and the water they were made at. */
  own?: { steps: Step[]; water: number } | null;
  /** Save to Brew Log as filled in so far. */
  log?: { rating: number | null; notes: string; drinkers: number[]; brewerDrank?: boolean; tasteTags: string[]; processTags: string[]; sliders: Record<string, number>;
    dose: number | null; water: number | null; time: number | null; tempC: number | null; timeline?: Timeline | null };
  endAt: number | null;
  /** "Next step now" moves (older versions: none). */
  shifts?: StepShift[];
  /** "Wait": the step held until you tap Next step now. */
  waitFor?: number | null;
  /** − / +: grams actually poured, by step index, where it differed from the target. */
  pours?: Pours;
  /** The earlier brew whose "For next time" suggestion this brew applied. */
  suggestionFrom?: number | null;
  /** Unit-aware snapshots do not need legacy grind conversion when resumed. */
  grindUnitVersion?: number;
  grindMigrationMarker?: string | null;
  planGrindMigrationMarker?: string | null;
  /** Brew setup's "Timing per 2× dose" (% per doubling; null = off). */
  timePct?: number | null;
}
const ACTIVE_KEY = "activeBrew";
const STALE_MS = 3 * 3600 * 1000;
export function getActiveBrew(): ActiveBrew | null {
  const a = getPref<ActiveBrew | null>(ACTIVE_KEY, null);
  if (!a || !a.startAt || Date.now() - a.startAt > STALE_MS) return null;
  // Saved by an older version: grind was free text.
  if (a.grind === undefined) a.grind = toGrindNumber((a as any).grindText);
  return a;
}
export const clearActiveBrew = () => setPref(ACTIVE_KEY, null);
/** Saved before the timer started (Brew setup, the timer at 0:00, a log without the timer): not a brew in progress. */
export const notStarted = (a: Pick<ActiveBrew, "phase" | "notStarted">) => a.phase === "setup" || a.notStarted === true;

/** Wait for the gear data before adapting an active brew saved before the unit migration. */
export function ResumeScaleDialog({ resume, onClose }: { resume: ActiveBrew; onClose: () => void }) {
  const { loaded, gear, reload, act } = useData();
  const [acceptedUnknownUnits, setAcceptedUnknownUnits] = useState(false);
  if (!loaded) return null;
  const missing = (resume.grindUnitVersion ?? 0) < 2 && [resume.grinderId, resume.plan.grindSetting != null ? resume.plan.grinderId : null]
    .some((id) => id && !gear.some((item) => item.id === id));
  if (missing && !acceptedUnknownUnits) return <FullScreen title="Resume brew" onClose={onClose}>
    <div className="stack">
      <p>The grinder for this saved brew isn't available, so Brewlab can't verify the units of its saved grind setting. The timer continues to run.</p>
      <button type="button" onClick={() => act(() => reload(["gear"]))}>Try loading gear again</button>
      <button type="button" onClick={() => setAcceptedUnknownUnits(true)}>Continue with the saved setting</button>
    </div>
  </FullScreen>;
  const adapt = (value: number | null, id: string | null, marker?: string | null) => activeGrindInCurrentUnits(value, gear.find((item) => item.id === id), resume.grindUnitVersion, marker);
  const adjusted: ActiveBrew = {
    ...resume,
    grindUnitVersion: 2,
    grindMigrationMarker: gear.find((g) => g.id === resume.grinderId)?.grindUnitMigratedAt ?? null,
    planGrindMigrationMarker: gear.find((g) => g.id === resume.plan.grinderId)?.grindUnitMigratedAt ?? null,
    grind: adapt(resume.grind, resume.grinderId, resume.grindMigrationMarker),
    plan: { ...resume.plan, grindSetting: adapt(resume.plan.grindSetting, resume.plan.grinderId, resume.planGrindMigrationMarker) },
  };
  return <ScaleDialog plan={adjusted.plan} resume={adjusted} onClose={onClose} />;
}

/* ------------------------------ step chime ------------------------------ */

function useChime() {
  const ctx = useRef<AudioContext | null>(null);
  return {
    /** Must be called from a tap (iOS only allows audio after a user gesture). */
    unlock() {
      try {
        // iOS (Safari 16.4+): "playback" lets the chime sound with the ring/silent switch on silent.
        // Ignored where the Audio Session API doesn't exist. Set back to "auto" by release().
        const session = (navigator as any).audioSession;
        if (session && session.type !== "playback") session.type = "playback";
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        if (!ctx.current && AC) ctx.current = new AC();
        void ctx.current?.resume();
      } catch {
        /* no audio */
      }
    },
    /** The brew screen is closing: give the audio session back to the system default. */
    release() {
      try {
        const session = (navigator as any).audioSession;
        if (session && session.type === "playback") session.type = "auto";
      } catch {
        /* ignore */
      }
    },
    play() {
      const c = ctx.current;
      if (!c) return;
      try {
        [0, 0.18].forEach((delay, i) => {
          const o = c.createOscillator();
          const g = c.createGain();
          o.frequency.value = i ? 1175 : 880;
          o.connect(g);
          g.connect(c.destination);
          const t = c.currentTime + delay;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
          o.start(t);
          o.stop(t + 0.3);
        });
      } catch {
        /* ignore */
      }
    },
  };
}

/** Keep the screen on while a brew is running (Screen Wake Lock API, where supported). */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: any = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        lock = await (navigator as any).wakeLock.request("screen");
      } catch {
        /* denied (e.g. low battery) — the wall-clock timer still works */
      }
    };
    const onVis = () => {
      if (document.visibilityState === "visible" && !cancelled) acquire();
    };
    acquire();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      lock?.release?.().catch(() => {});
    };
  }, [active]);
}

export function ScaleDialog({ plan, onClose, onEditGrinder, resume, startAtTimer = false, startAtLog = false }: {
  plan: BrewPlan;
  startAtTimer?: boolean;
  /** Straight to Save to Brew Log with the plan's numbers, no timer (a recipe's "Log brew"). Back still reaches setup. */
  startAtLog?: boolean;
  onClose: () => void;
  onEditGrinder?: (id: string) => void;
  resume?: ActiveBrew;
}) {
  const { limits, gear, bags, brews, recipes, water: waters, reload, toast, settings } = useData();
  const vocab = useVocab();
  const temp = useTemp();
  const grinders = useGrinders();
  const canAsk = useAssistantAvailable();
  const method = methodOf(plan, gear);
  const espresso = method === "espresso";
  const waterLabel = espresso ? "Yield" : "Water";

  const held = useHeldRatio(resume?.dose ?? plan.doseG, resume?.water ?? plan.waterG);
  const { dose, water, setDoseTyped, setBoth } = held;
  const [grinderId, setGrinderIdRaw] = useState<string | null>(resume?.grinderId ?? plan.selectedGrinderId ?? plan.grinderId);
  const [grindMigrationMarker, setGrindMigrationMarker] = useState(() => resume?.grindMigrationMarker ?? gear.find((g) => g.id === (resume?.grinderId ?? plan.selectedGrinderId ?? plan.grinderId))?.grindUnitMigratedAt ?? null);
  const [planGrindMigrationMarker] = useState(() => resume?.planGrindMigrationMarker ?? gear.find((g) => g.id === plan.grinderId)?.grindUnitMigratedAt ?? null);
  const [grindSecondary, setGrindSecondary] = useState(() => resume?.grindSecondary ?? ((resume?.grinderId ?? plan.selectedGrinderId ?? plan.grinderId) === plan.grinderId ? plan.grindSecondary ?? "" : ""));
  const setGrinderId = (id: string) => {
    setGrinderIdRaw(id);
    setGrindMigrationMarker(gear.find((g) => g.id === id)?.grindUnitMigratedAt ?? null);
    setGrindSecondary(id === plan.grinderId ? plan.grindSecondary ?? "" : "");
    if (plan.recipeId != null) setPref(`grinder.recipe.${plan.recipeId}`, id);
  };
  const choice = grindFor(plan, grinderId, grinders, gear);
  const grinder = grinders.find((g) => g.id === choice.grinderId) ?? null;
  const [tempC, setTempC] = useState<number | null>(resume?.tempC !== undefined ? resume.tempC : plan.tempC);
  // A re-brew of someone else's brew may name a bag or water you don't see (not shared): start
  // without it (its name stays on the brew), so saving doesn't fail.
  const seen = <T,>(id: T | null | undefined, list: { id: T }[]) => (id != null && list.some((x) => x.id === id) ? id : null);
  const [inventoryId, setInventoryId] = useState<number | null>(resume?.inventoryId ?? seen(plan.inventoryId, bags));
  const [waterId, setWaterId] = useState<number | null>(resume?.waterId !== undefined ? resume.waterId : seen(plan.waterId, waters));
  const keptWater = waterId == null && seen(plan.waterId, waters) == null ? plan.waterName ?? null : null;
  const waterRec = waters.find((w) => w.id === waterId) ?? null;
  const [phase, setPhase] = useState<"setup" | "timer" | "log" | "done">(resume?.phase ?? (startAtLog ? "log" : startAtTimer ? "timer" : "setup"));
  // The earlier brew whose "For next time" suggestion this brew applied (Brew setup's Apply).
  const [suggestionFrom, setSuggestionFrom] = useState<number | null>(resume?.suggestionFrom ?? null);
  // A saved Brew setup (phase "setup") has no timer yet: its startAt is only when it was saved.
  const [startAt, setStartAt] = useState<number | null>(resume && notStarted(resume) ? null : resume?.startAt ?? null);
  const [endAt, setEndAt] = useState<number | null>(resume && notStarted(resume) ? null : resume?.endAt ?? null);
  const [shifts, setShifts] = useState<StepShift[]>(resume?.shifts ?? []);
  const [waitFor, setWaitFor] = useState<number | null>(resume?.waitFor ?? null);
  const [pours, setPours] = useState<Pours>(resume?.pours ?? {});
  const [now, setNow] = useState(Date.now());
  const [calc, setCalc] = useState(false);
  const [sound, setSound] = usePref<boolean>("sound", true);
  const chime = useChime();
  useEffect(() => () => chime.release(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Grind: the recipe's (converted to the chosen grinder), moved for the bag's roast and the dose
  // (both settings) — until you type your own number.
  const bag = bags.find((b) => b.id === inventoryId) ?? null;
  const bagRoast = roastLevelOf(bag?.roastLevel, vocab.roastLevels);
  const recipeRoast = roastLevelOf(plan.roastLevel ?? recipes.find((r) => r.id === plan.recipeId)?.roastLevel, vocab.roastLevels);
  const roastAdj = roastPercent(method, bagRoast, recipeRoast, vocab.roastLevels, settings.roastNudge);
  const dosePct = dose ? dosePercent(method, plan.doseG, dose, settings.doseNudge) : 0;
  const nudge = grinder && choice.setting != null ? shiftGrind(grinder, method, choice.setting, dosePct + (roastAdj?.percent ?? 0)) : null;
  const suggested = nudge?.dial ?? choice.setting;
  const [typedGrind, setTypedGrind] = useState<{ value: number | null } | null>(resume ? { value: resume.grind } : null);
  const grind = typedGrind ? typedGrind.value : suggested;

  // Timing for a different dose (setting; Brew setup's field can change it for this brew): step times × timeScale.
  const [timePct, setTimePct] = useState<number | null>(resume ? resume.timePct ?? null : settings.timeNudge.enabled ? settings.timeNudge.percent : null);
  const timeScale = timeFactor(plan.doseG, dose, timePct);
  // The target time moves with the step times when the dose timing is on.
  const target = scaleTarget(plan.targetSec, timeScale), margin = settings.targetMarginPct;
  // Only a recipe with timed steps (a step after 0:00) has anything to stretch.
  const timedSteps = plan.steps.some((s) => (s.atSec ?? 0) > 0);
  // The pours for this brew: the recipe's, or Brew setup's own copy once one was edited, added or removed (the recipe never changes;
  // owner's choices 2026-12-15). Either scales with the water from the water it was made at, then the timing for the dose.
  const [own, setOwn] = useState<{ steps: Step[]; water: number } | null>(resume?.own ?? null);
  const baseSteps = own?.steps ?? plan.steps;
  const baseW = own ? own.water : plan.waterG;
  const waterSteps = useMemo(() => (water && water !== baseW ? scaleSteps(baseSteps, baseW, water) : baseSteps), [baseSteps, baseW, water]);
  const steps = useMemo(() => scaleStepTimes(waterSteps, timeScale), [waterSteps, timeScale]);
  const [stepEdit, setStepEdit] = useState<{ index: number | null; step: Step } | null>(null);
  const lastTarget = (list: Step[]) => [...list].reverse().find((s) => s.targetWaterG != null)?.targetWaterG ?? null;
  const lastPourIdx = useMemo(() => { const tl = plannedTimeline(waterSteps); return tl ? lastPourGroup(tl) : []; }, [waterSteps]);
  /**
   * Put the edited list in place (at this water, start times back off the dose timing). The last pour is the brew's water: when its
   * grams move, the water moves the same amount (through the ratio card, so a locked ratio moves the coffee too).
   */
  const commitSteps = (list: Step[]): string | null => {
    const sorted = list.map((s, i) => ({ s, i })).sort((a, b) => (a.s.atSec ?? 0) - (b.s.atSec ?? 0) || a.i - b.i).map(({ s }) => s);
    const before = lastTarget(waterSteps), after = lastTarget(sorted);
    const moved = before != null && after != null && water != null && Math.abs(after - before) >= 0.05;
    if (moved && held.lock === "water") return "That changes the last pour, which is the brew's water, and the water is locked. Unlock it first.";
    const newWater = moved ? Math.round((water! + after! - before!) * 10) / 10 : water;
    setOwn({ steps: sorted.map((s) => ({ ...s, atSec: s.atSec == null ? s.atSec : Math.round(s.atSec / timeScale) })), water: newWater ?? baseW });
    if (moved) held.setWaterTyped(newWater);
    return null;
  };
  /** Removing this step would move the last pour (so the water) while the water is locked. */
  const removable = (i: number) => steps.length > 1 && !(held.lock === "water" && lastTarget(waterSteps) !== lastTarget(waterSteps.filter((_, j) => j !== i)));
  const timingTooLong = steps.some((s) => s.atSec != null && s.atSec > (limits?.atSec.max ?? 36000));
  const previousWater = useRef(water);
  const [scaledTextWarning, setScaledTextWarning] = useState(false);
  useEffect(() => {
    if (water != null && previousWater.current != null && water !== previousWater.current && hasUnscaledQuantities(plan.steps)) setScaledTextWarning(true);
    previousWater.current = water;
  }, [water, plan.steps]);
  const ratio = dose && water ? ratioOf(dose, water) : null;
  const lowCoffee = bag && bag.remainingG != null && dose != null && dose > bag.remainingG;

  // Dial-in history: recent brews of this bag (or, without a bag, of this recipe).
  const history = useMemo(() => {
    const rel = brews.filter((b) => (inventoryId != null ? b.inventoryId === inventoryId : plan.recipeId != null && b.recipeId === plan.recipeId));
    return rel.slice(0, 3);
  }, [brews, inventoryId, plan.recipeId]);

  // Wall-clock timer: elapsed is always Date.now() - startAt, so a locked screen can't drift it.
  useEffect(() => {
    if (phase !== "timer" || !startAt || endAt) return;
    const t = setInterval(() => setNow(Date.now()), 200);
    const vis = () => setNow(Date.now());
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [phase, startAt, endAt]);
  useWakeLock(phase === "timer");
  // Leaving without the timer running (Edit grinder, a page change) drops the saved setup; a running brew stays to be resumed.
  const runningRef = useRef(false);
  runningRef.current = !!startAt;
  useEffect(() => () => { if (!runningRef.current && persisted.current) clearActiveBrew(); }, []);


  const elapsed = startAt ? ((endAt ?? now) - startAt) / 1000 : 0;
  // Step times after any "Next step now" / "Wait" (each step keeps its duration; the clock stays real time).
  const times = useMemo(() => stepTimes(steps, shifts), [steps, shifts]);
  const { idx: currentIdx, holding } = timerState(times, elapsed, waitFor);
  const cur = steps[currentIdx];
  const concurrent = steps.map((step, i) => ({ step, i, time: times[i] })).filter((item, i) => i <= currentIdx && item.time === times[currentIdx]);
  const next = steps[currentIdx + 1];
  const stepStart = times[currentIdx] ?? 0;
  const nextAt = times[currentIdx + 1] ?? 0;
  const stepProgress = next ? Math.min(1, Math.max(0, (elapsed - stepStart) / Math.max(1, nextAt - stepStart))) : 1;
  const running = phase === "timer" && !!startAt && !endAt;
  const goNext = () => {
    const t = Date.now();
    setNow(t);
    setShifts(nextStepNow(steps, shifts, currentIdx, startAt ? (t - startAt) / 1000 : 0));
    setWaitFor(null);
  };

  // Chime when a new step begins.
  const lastIdx = useRef<number | null>(null);
  useEffect(() => {
    if (phase !== "timer") return;
    if (lastIdx.current !== null && currentIdx !== lastIdx.current && sound) chime.play();
    lastIdx.current = currentIdx;
  }, [currentIdx, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // The ratio holds (useHeldRatio): typing coffee moves the water and typing water moves the coffee.

  const valid = dose != null && water != null && dose >= (limits?.doseG.min ?? 0) && water >= (limits?.waterG.min ?? 0) && !timingTooLong;

  // Log form state
  const kept = resume?.log;
  const [rating, setRating] = useState<number | null>(kept?.rating ?? null);
  const [notes, setNotes] = useState(kept?.notes ?? "");
  const [drinkers, setDrinkers] = useState<number[]>(kept?.drinkers ?? []);
  const [brewerDrank, setBrewerDrank] = useState(kept?.brewerDrank !== false);
  const [tasteTags, setTasteTags] = useState<string[]>(kept?.tasteTags ?? []);
  const [processTags, setProcessTags] = useState<string[]>(kept?.processTags ?? []);
  const [sliders, setSliders] = useState<Record<string, number>>(kept?.sliders ?? {});
  // "For next time": after saving, the new suggestion (and a follow-up on the one this brew applied).
  const [saved, setSaved] = useState<{ brew: Brew; advice: Suggestion | null; thinking: boolean; followUp: FollowUp | null } | null>(null);
  const [logDose, setLogDose] = useState<number | null>(kept ? kept.dose : resume ? resume.dose : startAtLog ? plan.doseG : null);
  const [logWater, setLogWater] = useState<number | null>(kept ? kept.water : resume ? (resume.water != null ? pouredWater(scaleSteps(resume.own?.steps ?? plan.steps, resume.own?.water ?? plan.waterG, resume.water), resume.pours ?? {}, resume.water) : resume.water) : startAtLog ? plan.waterG : null);
  const [logTime, setLogTime] = useState<number | null>(kept ? kept.time : resume?.endAt ? Math.round((resume.endAt - resume.startAt) / 1000) : null);
  const [logTemp, setLogTemp] = useState<number | null>(kept ? kept.tempC : resume?.tempC !== undefined ? resume.tempC : plan.tempC);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // "Steps as brewed": the timer's record (or, logged without the timer, the recipe's steps to correct), editable on the log. The
  // last pour follows the log's water (`withWater`, from the setup water).
  const [logTl, setLogTl] = useState<Timeline | null>(kept?.timeline ?? null);
  const shownTl = logTl ? withWater(logTl, logWater, water) : null;

  // Persist the brew so it can be resumed if iOS closes or reloads the app: the running timer and its log, and the screens before
  // Start too (setup, the timer at 0:00, a log without the timer; iOS Safari reloads the page when an iPhone Duo folds or unfolds;
  // owner's choice 2026-12-15), with the log form as filled in so far. Closing clears it.
  const setupSavedAt = useRef(Date.now());
  const persisted = useRef(false);
  useEffect(() => {
    const log = phase === "log" ? { rating, notes, drinkers, brewerDrank, tasteTags, processTags, sliders, dose: logDose, water: logWater, time: logTime, tempC: logTemp, timeline: logTl } : undefined;
    const snap = { plan, dose, water, grinderId, grind, grindSecondary, tempC, inventoryId, waterId, suggestionFrom, grindUnitVersion: 2, grindMigrationMarker, planGrindMigrationMarker, timePct, log, own };
    if (phase === "done") { persisted.current = false; return; }
    if (startAt) setPref(ACTIVE_KEY, { ...snap, phase, startAt, endAt, shifts, waitFor, pours } satisfies ActiveBrew);
    else setPref(ACTIVE_KEY, { ...snap, phase, notStarted: true, startAt: setupSavedAt.current, endAt: null, shifts: [], waitFor: null, pours: {} } satisfies ActiveBrew);
    persisted.current = true;
  }, [phase, startAt, endAt, shifts, waitFor, pours, plan, dose, water, grinderId, grind, grindSecondary, tempC, inventoryId, waterId, suggestionFrom, grindMigrationMarker, planGrindMigrationMarker, timePct,
    rating, notes, drinkers, brewerDrank, tasteTags, processTags, sliders, logDose, logWater, logTime, logTemp, logTl, own]);

  /** Setup done: show the timer, not running yet — Start begins it when you pour. */
  const ready = () => {
    lastIdx.current = null;
    setStartAt(null);
    setEndAt(null);
    setPhase("timer");
  };
  const start = () => {
    chime.unlock();
    lastIdx.current = 0; // the first step is on screen; the next change chimes
    setStartAt(Date.now());
    setNow(Date.now());
    setEndAt(null);
    setShifts([]);
    setWaitFor(null);
    setPours({});
    setPhase("timer");
  };
  /** The water the timer ends with: the brew's water, moved by any − / + on the last pour. */
  const timerWater = pouredWater(steps, pours, water);
  /** Each step's weight after − / + (a step repeating the previous target follows it). */
  const weights = useMemo(() => pourWeights(steps, pours), [steps, pours]);
  /** The timer's record: when each step started (after any Next step now / Wait) and what − / + changed the grams to. */
  const timerTimeline = (end: number | null): Timeline | null => {
    const finishSec = startAt && end ? Math.round((end - startAt) / 1000) : null;
    return startAt && steps.length
      ? { steps: steps.map((s, i) => ({ plannedSec: s.atSec ?? 0, startSec: Math.round(times[i] ?? 0), ...(s.targetWaterG != null ? { plannedG: s.targetWaterG, pouredG: weights[i] !== s.targetWaterG ? weights[i] : null } : {}) })).filter((_, i) => finishSec == null || (times[i] ?? 0) <= finishSec), finishSec }
      : null;
  };
  const finish = () => {
    const end = Date.now();
    setLogTl(timerTimeline(end));
    setEndAt(end);
    setLogDose(dose);
    setLogWater(timerWater);
    setLogTemp(tempC);
    setLogTime(startAt ? Math.round((end - startAt) / 1000) : null);
    setPhase("log");
  };
  /** Log a brew without the timer (a batch brewer, a brew made elsewhere): setup's numbers go straight to the log. */
  const logOnly = () => {
    setStartAt(null);
    setEndAt(null);
    setLogDose(dose);
    setLogWater(water);
    setLogTemp(tempC);
    setLogTime(null);
    setLogTl(plannedTimeline(steps));
    setPhase("log");
  };
  const close = () => {
    // A brew logged without the timer goes back to setup (nothing is lost but the log form).
    if (phase === "log" && !startAt && (!resume || notStarted(resume))) { setPhase("setup"); return; }
    if (phase === "timer" && startAt && !confirm("Stop this brew? The timer will be discarded.")) return;
    clearActiveBrew();
    onClose();
  };

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      // The record as edited on this screen; an older saved brew (no record kept) takes the timer's. A record typed in by hand is
      // only kept when it differs from the plan.
      const rec = shownTl ? { ...shownTl, finishSec: shownTl.entered ? logTime : shownTl.finishSec } : startAt ? timerTimeline(endAt) : null;
      const timeline = rec && (!rec.entered || differsFromPlan(rec)) ? rec : null;
      const b = await api.post<Brew & { followUp: FollowUp | null }>("/api/brews", {
        recipeId: plan.recipeId, recipeName: plan.name, brewerId: plan.brewerId, brewerName: plan.brewerName,
        method, coffee: bag?.name ?? plan.coffee, doseG: logDose, waterG: logWater, tempC: logTemp,
        grinderId: choice.grinderId, grinderName: choice.grinderName, grindSetting: grind, grindSecondary: grindSecondary.trim() || null,
        // The steps as brewed; rescaled only when the log's water was changed from what the timer ended with.
        // The steps as planned when there's a record (the water's difference is the last pour's); else rescaled to a changed water.
        steps: timeline || !logWater || (startAt && logWater === timerWater) ? steps : scaleStepTimes(scaleSteps(baseSteps, baseW, logWater), timeScale), inventoryId, rating, notes: notes || null,
        totalTimeSec: logTime, targetSec: target, waterId, waterName: waterId == null ? keptWater : undefined, drinkers, brewerDrank,
        tasteTags, processTags, sliders, timeline, suggestionFrom,
      });
      clearActiveBrew();
      await reload(["brews", "bags", "water"]);
      const follow = b.followUp?.better && b.followUp.changes.length ? b.followUp : null;
      const done = () => { toast("Brew saved to the log"); onClose(); };
      if (!settings.brewAdvice.enabled && !follow) return done();
      // "For next time": ask (the server decides whether something's off), then show it here.
      setSaved({ brew: b, advice: null, thinking: settings.brewAdvice.enabled, followUp: follow });
      setPhase("done");
      if (settings.brewAdvice.enabled) {
        const s = await api.post<Suggestion | null>(`/api/brews/${b.id}/suggestion`, { auto: true }).catch(() => null);
        if (!s && !follow) return done();
        setSaved({ brew: b, advice: s, thinking: false, followUp: follow });
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };


  /** Brew setup's "Last time's suggestion" → Apply: the numbers go into the fields (the recipe stays as it is). */
  const applySuggestion = (sg: Suggestion, changes: AdviceChange[]) => {
    // A new dose keeps the water (and the other way round); the ratio follows.
    let d = dose, w = water;
    for (const c of changes) {
      if (c.to == null) continue;
      if (c.kind === "temp") setTempC(c.to);
      if (c.kind === "grind") setTypedGrind({ value: c.to });
      if (c.kind === "dose") d = c.to;
      if (c.kind === "water") w = c.to;
    }
    if (d !== dose || w !== water) setBoth(d, w);
    setSuggestionFrom(sg.brewId);
  };
  const waterPicker = (id: string) => (
    <WaterSelect id={id} value={waterId} onChange={setWaterId} keptName={keptWater} />
  );
  const bagPicker = (id: string) => (
    <Field label="Coffee from your Stash" htmlFor={id}>
      <select id={id} value={inventoryId ?? ""} onChange={(e) => setInventoryId(e.target.value ? Number(e.target.value) : null)}>
        <option value="">— none{plan.coffee ? ` (${plan.coffee})` : ""} —</option>
        {bags.filter((b) => b.status !== "finished" || b.id === inventoryId).map((b) => (
          <option key={b.id} value={b.id}>{b.name}{b.roaster ? ` — ${b.roaster}` : ""}{b.remainingG != null ? ` · ${Math.max(0, b.remainingG)} g left` : ""}</option>
        ))}
      </select>
    </Field>
  );

  const grindField = (id: string, hint?: string) => (
    <Field label={`Grind setting${grinder?.units ? ` (${grinder.units})` : ""}`} htmlFor={id} hint={hint}>
      <NumInput id={id} value={grind} onChange={(n) => setTypedGrind({ value: n })} min={0} max={10000} decimals={2} />
    </Field>
  );

  const title = phase === "setup" ? "Brew setup" : phase === "timer" ? plan.name : phase === "done" ? "For next time" : "Save to Brew Log";
  return (
    <>
    <FullScreen
      title={title}
      onClose={close}
      bodyClassName={phase === "timer" ? "pinned" : undefined}
      footer={
        phase === "setup" ? (
          <div className="row">
            <button disabled={!valid} onClick={logOnly} data-testid="log-without-timer">Log brew</button>
            <button className="primary grow" disabled={!valid} onClick={ready}>Ready to brew</button>
          </div>
        ) : phase === "timer" ? (
          <div className="row">
            <button onClick={() => { setPhase("setup"); setStartAt(null); clearActiveBrew(); }}>Back</button>
            <button className="icon-btn" aria-pressed={sound} aria-label={sound ? "Mute step chime" : "Unmute step chime"} onClick={() => { chime.unlock(); if (!sound) chime.play(); setSound(!sound); }}><BellIcon off={!sound} /></button>
            {startAt ? (
              <button className="primary grow" onClick={finish}>Finish</button>
            ) : (
              <button className="primary grow" disabled={timingTooLong} onClick={start}>Start timer</button>
            )}
          </div>
        ) : phase === "done" ? (
          <button className="primary block" onClick={onClose} data-testid="advice-done">Done</button>
        ) : (
          <div className="row">
            <button onClick={() => { clearActiveBrew(); onClose(); }}>Discard</button>
            <button className="primary grow" disabled={saving || (!brewerDrank && !drinkers.length)} onClick={save}>{saving ? "Saving…" : "Save brew"}</button>
          </div>
        )
      }
    >
      {phase === "setup" && (
        <div className="stack grouped">
          <div className="muted">{plan.name}{plan.brewerName ? ` · ${plan.brewerName}` : ""}</div>
          {(!resume || notStarted(resume)) && <NextTimeBanner recipeId={plan.recipeId} inventoryId={inventoryId} grinderId={choice.grinderId} onApply={applySuggestion} />}
          <div className="group">
            <RatioFields held={held} idPrefix="sd" waterLabel={waterLabel}>
              <button type="button" className="link" onClick={() => setCalc(true)}>Ratio calculator</button>
            </RatioFields>
          </div>
          {timingTooLong && <div className="note" role="alert">Adjusted step times exceed the supported limit. Reduce the timing percentage before starting.</div>}
          {target != null && <p className="hint" data-testid="sd-target">Target time {fmtTarget(target)}{timeScale !== 1 ? ", adjusted for the dose" : ""}.</p>}
          {timedSteps && dose !== plan.doseG && (
            <div className="group">
              <Field label="Timing per 2× dose (%)" htmlFor="sd-timing" info="Step times grow by this much for each doubling of the recipe's dose and shrink the same way for each halving. Empty or 0 = recipe times. The default is in Settings → Brewing → Timing for a different dose.">
                <NumInput id="sd-timing" className="short" value={timePct} onChange={setTimePct} min={0} max={100} decimals={1} />
              </Field>
              {timeScale !== 1 && (
                <div className="hint" role="status" data-testid="time-nudge">
                  {fmtG(dose!)} g instead of the recipe's {fmtG(plan.doseG)} g: steps run {Math.round(Math.abs(timeScale - 1) * 100)}% {timeScale > 1 ? "longer" : "shorter"} (last step at {fmtTime(steps.at(-1)?.atSec ?? 0)} instead of {fmtTime(plan.steps.at(-1)?.atSec ?? 0)}).{" "}
                  <button type="button" className="link" onClick={() => setTimePct(null)}>Use recipe timing</button>
                  {hasTimeText(plan.steps) && <p data-testid="time-nudge-text">Times written in the step instructions (like "by 2:30" or "30 seconds") aren't changed; go by the timer.</p>}
                </div>
              )}
            </div>
          )}
          <div className="group">
          <Field label={`Water temperature (${temp.label})`} htmlFor="sd-temp"><TempInput id="sd-temp" value={tempC} onChange={setTempC} /></Field>
          {bagPicker("sd-bag")}
          {(waters.length > 0 || plan.waterName) && waterPicker("sd-waterrec")}
          </div>
          {lowCoffee && <div className="note" role="status">Only {Math.max(0, bag!.remainingG!)} g left in this bag — less than the {dose} g dose.</div>}

          <div className="group">
          <GrinderSwitcher recipe={plan} value={grinderId} onChange={setGrinderId} idPrefix="sd" onEditGrinder={onEditGrinder} />
          {grindField("sd-grind")}
          {(grinder?.grindRanges?.secondaryLabel || grindSecondary) && <Field label={`${grinder?.grindRanges?.secondaryLabel || "Secondary grind setting"} (optional)`} htmlFor="sd-grind-secondary" info="This separate adjustment is recorded but not included in conversions."><input id="sd-grind-secondary" maxLength={100} value={grindSecondary} onChange={(e) => setGrindSecondary(e.target.value)} /></Field>}
          {nudge && !typedGrind && choice.setting != null && (
            <div className="hint" role="status" data-testid="grind-nudge">
              {[
                roastAdj && bagRoast && `${bagRoast.label} roast ${roastAdj.assumed ? `(recipes count as ${roastAdj.from.label.toLowerCase()} unless set)` : `for a ${roastAdj.from.label.toLowerCase()} recipe`}, so ${roastAdj.percent > 0 ? "coarser" : "finer"}`,
                dosePct && `${dose! > plan.doseG ? "bigger" : "smaller"} dose than the recipe's ${fmtG(plan.doseG)} g, so ${dosePct > 0 ? "coarser" : "finer"}`,
              ].filter(Boolean).join("; ").replace(/^./, (c) => c.toUpperCase())}
              : {fmtGrind(nudge.dial, grinder)} instead of {fmtGrind(choice.setting, grinder)}.{" "}
              <button type="button" className="link" onClick={() => setTypedGrind({ value: choice.setting })}>Use {fmtGrind(choice.setting, grinder)}</button><Info about="the suggested grind"><p>Recipe baseline: {fmtGrind(choice.setting, grinder)}
                {dosePct !== 0 && grinder && ` · Dose (${plan.doseG} g → ${dose} g): ${dosePct > 0 ? "+" : ""}${Math.round(dosePct * (adjustmentSpan(grinder, method) ?? 0) / 100 * 100) / 100} ${grinder.units ?? "units"} ${dosePct > 0 ? "coarser" : "finer"}`}
                {roastAdj && grinder && ` · Roast (${roastAdj.from.label} → ${bagRoast?.label}): ${roastAdj.percent > 0 ? "+" : ""}${Math.round(roastAdj.percent * (adjustmentSpan(grinder, method) ?? 0) / 100 * 100) / 100} ${grinder.units ?? "units"} ${roastAdj.percent > 0 ? "coarser" : "finer"}`}
                {` · Net: ${nudge.delta > 0 ? "+" : ""}${nudge.delta}`}</p><p>Estimated starting point; refine it for taste, extraction and drawdown.</p></Info>
              {grinder && rangeFor(grinder, method) && (dialToValue(grinder, nudge.dial) < rangeFor(grinder, method)!.low || dialToValue(grinder, nudge.dial) > rangeFor(grinder, method)!.high) && <p>Outside the suggested brewing range; adjust to taste.</p>}
            </div>
          )}
          {typedGrind && suggested != null && <div className="hint">{suggested != null && <button type="button" className="link" onClick={() => setTypedGrind(null)}>Restore automatic recommendation ({fmtGrind(suggested, grinder)})</button>}</div>}
          </div>

          {history.length > 0 && (
            <section className="dialin" aria-label="Dial-in history" data-testid="dialin">
              <h3>Last time{bag ? ` with ${bag.name}` : ""}</h3>
              <ul className="plain small">
                {history.map((b) => (
                  <li key={b.id}>
                    <strong>{fmtDate(b.brewedAt)}</strong>{inventoryId != null && b.recipeName ? ` · ${b.recipeName}` : ""} · {b.doseG} g / {b.waterG} g
                    {b.grindSetting != null ? ` · ${grindLabel(b, gear)}` : ""}
                    {b.tempC != null ? ` · ${temp.fmt(b.tempC)}` : ""}
                    {b.totalTimeSec != null ? ` · ${fmtTime(b.totalTimeSec)}` : ""}{b.rating ? ` · ${fmtRating(b.rating)}★` : ""}
                    {b.notes && <div className="muted">“{b.notes}”</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {scaledTextWarning && <div className="note" role="status">Pour targets were scaled. Review quantities in the written step instructions; their text does not change automatically. <button type="button" className="link" onClick={() => setScaledTextWarning(false)}>Dismiss</button></div>}
          {incompleteWaterTarget(steps, water) && <div className="note" role="status">The last water target is below the total water. Check whether the remaining water is described in the instructions.</div>}
          <h3>Pours</h3>
          <StepList steps={steps}
            onEdit={(i) => setStepEdit({ index: i, step: steps[i] })}
            onRemove={(i) => commitSteps(steps.filter((_, j) => j !== i))}
            removable={removable}
            onAdd={() => setStepEdit({ index: null, step: { label: "", detail: null, targetWaterG: water, atSec: (steps.at(-1)?.atSec ?? 0) + 30 } })} />
          {own && <button type="button" className="link small" data-testid="steps-reset" onClick={() => setOwn(null)}>Use the recipe's steps</button>}
          <div className="muted">Final pour lands on {water != null ? `${fmtG(water)}g` : "—"} · {fmtRatio(ratio)}</div>
          {canAsk && <button type="button" className="link small" data-testid="ask-setup" onClick={() => askAssistant({ kind: "setup", label: `Brew setup: ${plan.name}`, setup: { recipeId: plan.recipeId ?? null, bagId: inventoryId, grinderId: choice.grinderId ?? null, doseG: dose, waterG: water, tempC, grindSetting: grind } })}>Ask the assistant about this brew</button>}
        </div>
      )}

      {phase === "timer" && (
        <div className="timer">
          {timingTooLong && <div className="note" role="alert">Step times exceed the supported limit. Go back and reduce the timing adjustment before starting.</div>}
          {resume && startAt && <div className="hint">Resumed — the timer kept running while the app was closed.</div>}
          {!startAt && <div className="hint" data-testid="timer-ready">Set up and ready — tap <strong>Start timer</strong> when you start pouring.</div>}
          <div className="clock" data-testid="clock">{fmtTime(elapsed)}</div>
          {target != null && (() => {
            const at = againstTarget(elapsed, target, margin), t = fmtTarget(target);
            const state = !startAt || at.state === "short" ? "before" : at.state === "in" ? "in" : "past";
            return <div className={`timer-target ${state}`} data-testid="timer-target" aria-live="polite">
              {state === "in" ? `On target (${t})` : state === "past" ? `Past the target (${t}) by ${at.diff} s` : `Target ${t}`}
            </div>;
          })()}
          <div className="now-step">
            {!startAt && concurrent.length > 1 && <div className="hint">Review these steps before starting the timer.</div>}
            {concurrent.map(({ step, i: si }, i) => <div key={i}>
              {step.targetWaterG != null && running ? (
                <PourAdjust target={step.targetWaterG} poured={weights[si] !== step.targetWaterG ? weights[si] ?? undefined : undefined} stepG={settings.pourStepG} label={step.label} testId={i === concurrent.length - 1 ? "timer-target" : undefined}
                  onStep={(d) => setPours((p) => adjustPour(steps, p, si, d, limits?.waterG.max))} />
              ) : (
                <div className="target" data-testid={i === concurrent.length - 1 ? "timer-target" : undefined}>{step.targetWaterG != null ? `${fmtG(weights[si] ?? step.targetWaterG)} g` : "—"}</div>
              )}
              <div className="step-label">{step.label}</div>{step.detail && <div className="muted">{step.detail}</div>}
            </div>)}
          </div>
          {next ? (
            <div className={`next-step${holding ? " holding" : ""}`} data-testid="next-step">
              {holding ? (
                <>
                  <div className="next-count" data-testid="wait-count">+{fmtTime(elapsed - nextAt)}</div>
                  <div>Waiting — tap <strong>Next step now</strong> for <strong>{next.label}</strong>{next.targetWaterG != null ? ` → ${fmtG(next.targetWaterG)} g` : ""}</div>
                </>
              ) : (
                <>
                  <div className="next-count">{fmtTime(nextAt - elapsed)}</div>
                  <div>{waitFor != null ? "then wait for " : "until "}<strong>{next.label}</strong>{next.targetWaterG != null ? ` → ${fmtG(next.targetWaterG)} g` : ""}</div>
                  <div className="progress" role="progressbar" aria-label="This step" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(stepProgress * 100)}>
                    <span style={{ width: `${stepProgress * 100}%` }} />
                  </div>
                </>
              )}
              {running && (
                <div className="step-ctl">
                  {!holding && (
                    <button type="button" aria-pressed={waitFor != null} className={waitFor != null ? "on" : ""} onClick={() => setWaitFor(waitFor != null ? null : currentIdx + 1)}>
                      Wait
                    </button>
                  )}
                  <button type="button" className={holding ? "primary" : ""} onClick={goNext}>Next step now</button>
                </div>
              )}
            </div>
          ) : (
            <div className="next-step done"><div>Last step — tap <strong>Finish</strong> when it's drained.</div></div>
          )}
          <div className="muted small">Grind: {fmtGrind(grind, grinder) || "—"}{grindSecondary ? ` · secondary: ${grindSecondary}` : ""} on {choice.grinderName ?? "—"}{tempC != null ? ` · ${temp.fmt(tempC)}` : ""} · {dose}g coffee / {water != null ? fmtG(water) : "—"}g {waterLabel.toLowerCase()}{bag ? ` · ${bag.name}` : ""}{waterRec ? ` · ${waterRec.name}` : ""}</div>
          <StepList steps={steps} active={currentIdx} times={times} poured={pours} follow />
        </div>
      )}

      {phase === "done" && saved && (
        <div className="stack" data-testid="after-brew">
          <p className="ok-note small" role="status">Saved to your Brew Log.</p>
          {saved.followUp && <FollowUpCard f={saved.followUp} onDone={() => setSaved({ ...saved, followUp: null })} />}
          {saved.thinking && <p className="muted" role="status" data-testid="advice-thinking">Thinking about what to change next time…</p>}
          {!saved.thinking && saved.advice && <AdviceCard brew={saved.brew} initial={saved.advice} auto />}
        </div>
      )}
      {phase === "log" && (
        <div className="stack grouped">
          {resume && !notStarted(resume) && (
            <div className="ok-note small" role="status" data-testid="unsaved-brew">
              You didn't save this brew from {new Date(resume.endAt ?? resume.startAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}{new Date(resume.endAt ?? resume.startAt).toDateString() !== new Date().toDateString() ? `, ${fmtDate(new Date(resume.endAt ?? resume.startAt).toISOString())}` : ""}. Save it to your log, or Discard.
            </div>
          )}
          <div className="muted">{plan.name}{logTime != null ? ` · ${fmtTime(logTime)}` : ""} · grind {fmtGrind(grind, grinder) || "—"} on {choice.grinderName ?? "—"}</div>
          <div className="group">
            <div className="cols cols-3">
            <Field label="Coffee (g)" htmlFor="lg-dose">
              <NumInput id="lg-dose" value={logDose} onChange={setLogDose} min={limits?.doseG.min} max={limits?.doseG.max} decimals={1} />
            </Field>
            <WaterInput id="lg-water" label={waterLabel} grams={logWater} onChange={setLogWater} />
            <Field label="Total time" htmlFor="lg-time">
              <TimeInput id="lg-time" value={logTime} onChange={setLogTime} min={0} max={limits?.totalTimeSec.max} />
            </Field>
            </div>
            {target != null && logTime != null && <p className="muted small hint" data-testid="lg-target">{fmtTime(logTime)}: {targetWords(logTime, target, margin)}</p>}
          </div>
          <div className="group">
            <div className="cols cols-2">
            {grindField("lg-grind")}
            {(grinder?.grindRanges?.secondaryLabel || grindSecondary) && <Field label={`${grinder?.grindRanges?.secondaryLabel || "Secondary grind setting"} (optional)`} htmlFor="lg-grind-secondary"><input id="lg-grind-secondary" maxLength={100} value={grindSecondary} onChange={(e) => setGrindSecondary(e.target.value)} /></Field>}
            <Field label={`Water temperature (${temp.label})`} htmlFor="lg-temp">
              <TempInput id="lg-temp" value={logTemp} onChange={setLogTemp} />
            </Field>
            </div>
          {bagPicker("lg-bag")}
          {(waters.length > 0 || plan.waterName) && waterPicker("lg-waterrec")}
          </div>
          {shownTl && logTl && (
            <StepRecordFields idPrefix="lg" steps={steps} timeline={shownTl} entered={!!logTl.entered}
              onStart={(i, sec) => setLogTl(setStepStart(logTl, i, sec))}
              onGrams={(i, g) => { const r = setStepGrams(shownTl, i, g, logWater); setLogTl(r.timeline); if (r.water !== logWater) setLogWater(r.water); }} />
          )}
          <WhoDrank value={drinkers} onChange={setDrinkers} self={brewerDrank} onSelf={setBrewerDrank} />
          <div className="group">
          {brewerDrank && <Field label={drinkers.length ? "Your rating" : "Rating"}><Stars value={rating} onChange={setRating} /></Field>}
          {brewerDrank && <SliderFields idPrefix="lg" value={sliders} onChange={setSliders} />}
          <BrewTagFields idPrefix="lg" taste={tasteTags} onTaste={setTasteTags} process={processTags} onProcess={setProcessTags} bagNotes={bag?.tastingNotes ?? []} showTaste={brewerDrank} />
          <Field label="Notes" htmlFor="lg-notes"><textarea id="lg-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
          <ErrorBox error={error} />
        </div>
      )}
    </FullScreen>
    {/* Layered on top (not a replacement), so Back returns to the brew. */}
    {stepEdit && <StepDialog step={stepEdit.step} index={stepEdit.index} waterLocked={held.lock === "water"} lastPour={stepEdit.index != null && lastPourIdx.includes(stepEdit.index)}
      onClose={() => setStepEdit(null)}
      onSave={(st) => {
        const i = stepEdit.index;
        // Editing the last pour sets every step of it (a drawdown repeats the last target).
        const list = i == null ? [...steps, st] : steps.map((x, j) => j === i ? st : lastPourIdx.includes(i) && lastPourIdx.includes(j) ? { ...x, targetWaterG: st.targetWaterG } : x);
        const problem = commitSteps(list);
        if (!problem) setStepEdit(null);
        return problem;
      }} />}
    {calc && <RatioCalculator onClose={() => setCalc(false)} initial={{ doseG: dose, waterG: water }} />}
    </>
  );
}

function BellIcon({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Zm4 4a2 2 0 0 0 4 0" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}


/** `follow`: the list scrolls itself (not the page) to keep the active step in view, with the step before it peeking above. */
export function StepList({ steps, active, follow, times, poured, onEdit, onRemove, onAdd, removable }: { steps: Step[]; active?: number; follow?: boolean; times?: number[]; poured?: Pours;
  /** Brew setup: an edit button and an × on each step, and an "Add step" card (this brew only). */
  onEdit?: (i: number) => void; onRemove?: (i: number) => void; onAdd?: () => void; removable?: (i: number) => boolean }) {
  const weights = useMemo(() => (poured ? pourWeights(steps, poured) : null), [steps, poured]);
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const ol = ref.current;
    if (!follow || !ol || active == null) return;
    const li = ol.children[active] as HTMLElement | undefined;
    if (!li) return;
    const prev = ol.children[active - 1] as HTMLElement | undefined;
    const top = prev ? prev.offsetTop + prev.offsetHeight / 2 : li.offsetTop;
    ol.scrollTo({ top: Math.max(0, top), behavior: "smooth" }); // offsets are relative to the ol (position: relative)
  }, [active, follow]);
  return (
    <>
    <ol ref={ref} className={`steps${follow ? " follow" : ""}${onEdit ? " editable" : ""}`} data-testid="steps" tabIndex={follow ? 0 : undefined} aria-label={follow ? "Pour steps" : undefined}>
      {steps.map((s, i) => (
        <li key={i} className={active === i ? "active" : active != null && i < active ? "done" : ""}>
          <span className="at">{fmtTime(times?.[i] ?? s.atSec ?? 0)}</span>
          <span className="lbl">{s.label}{s.detail ? <span className="muted"> — {s.detail}</span> : null}</span>
          <span className="tgt" data-testid="step-target">{s.targetWaterG != null ? (weights?.[i] != null && weights[i] !== s.targetWaterG ? <span title={`Planned ${fmtG(s.targetWaterG)} g`}>{fmtG(weights[i]!)} g <span className="muted">({fmtDiff(weights[i]! - s.targetWaterG)})</span></span> : `${fmtG(s.targetWaterG)} g`) : ""}</span>
          {onEdit && <span className="step-btns">
            <button type="button" className="step-btn" aria-label={`Edit step ${i + 1}: ${s.label}`} data-testid={`step-edit-${i}`} onClick={() => onEdit(i)}><Glyph name="edit" size={18} /></button>
            {onRemove && <button type="button" className="step-btn" aria-label={`Remove step ${i + 1}: ${s.label}`} data-testid={`step-remove-${i}`} disabled={removable ? !removable(i) : steps.length <= 1} onClick={() => onRemove(i)}><Glyph name="close" size={18} /></button>}
          </span>}
        </li>
      ))}
    </ol>
    {onAdd && <button type="button" className="step-add" data-testid="step-add" onClick={onAdd}><Glyph name="plus" size={18} /> Add step</button>}
    </>
  );
}

const fmtDiff = (d: number) => `${d > 0 ? "+" : "−"}${fmtG(Math.abs(d))} g`;

/**
 * The step's weight with − / + either side, for recording an over- or under-pour: one tap moves it `stepG` grams (Settings →
 * Brewing), holding repeats. Later steps keep their targets. Shows the planned weight while it differs.
 */
function PourAdjust({ target, poured, stepG, label, testId, onStep }: { target: number; poured?: number; stepG: number; label: string; testId?: string; onStep: (d: number) => void }) {
  const value = poured ?? target;
  const timer = useRef<{ t?: number; i?: number; pointer?: boolean }>({});
  const stop = () => { window.clearTimeout(timer.current.t); window.clearInterval(timer.current.i); timer.current.t = timer.current.i = undefined; };
  useEffect(() => stop, []);
  const btn = (d: number, sign: string, name: string) => (
    <button type="button" className="pour-btn" aria-label={`${name} ${fmtG(stepG)} g`} data-testid={d < 0 ? "pour-less" : "pour-more"}
      disabled={d < 0 && value <= 0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        timer.current.pointer = true;
        onStep(d);
        stop();
        timer.current.t = window.setTimeout(() => { timer.current.i = window.setInterval(() => onStep(d), 90); }, 450);
      }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      // Keyboard (Enter/Space) arrives as a click without a pointer press.
      onClick={() => { if (timer.current.pointer) { timer.current.pointer = false; return; } onStep(d); }}>
      {sign}
    </button>
  );
  return (
    <div className="pour-adjust">
      {btn(-stepG, "−", "Poured less:")}
      <div className="pour-value">
        <div className="target" data-testid={testId} aria-live="polite" aria-label={`${label}: ${fmtG(value)} g${poured != null ? `, planned ${fmtG(target)} g` : ""}`}>{fmtG(value)} g</div>
        {poured != null && <div className="pour-planned small" data-testid="pour-planned">{fmtDiff(poured - target)} · planned {fmtG(target)} g</div>}
      </div>
      {btn(stepG, "+", "Poured more:")}
    </div>
  );
}

/**
 * One step of Brew setup's pours, for this brew only: label, detail, the water target (grams, cumulative) and the start (seconds,
 * as the timer will show it). `lastPour`: its grams are the brew's water (they move together), so locked while the water is.
 */
function StepDialog({ step, index, onSave, onClose, waterLocked, lastPour }: {
  step: Step; index: number | null; onSave: (s: Step) => string | null; onClose: () => void; waterLocked: boolean; lastPour: boolean;
}) {
  const { limits } = useData();
  const [label, setLabel] = useState(step.label);
  const [detail, setDetail] = useState(step.detail ?? "");
  const [grams, setGrams] = useState<number | null>(step.targetWaterG ?? null);
  const [at, setAt] = useState<number | null>(step.atSec ?? 0);
  const [error, setError] = useState<string | null>(null);
  const locked = waterLocked && lastPour;
  const save = () => {
    if (!label.trim()) { setError("Give the step a name."); return; }
    if (at == null) { setError("Add a start time (seconds from the start of the timer)."); return; }
    setError(onSave({ label: label.trim(), detail: detail.trim() || null, targetWaterG: grams, atSec: Math.round(at) }));
  };
  return (
    <FullScreen title={index == null ? "Add step" : `Step ${index + 1}`} onClose={onClose}
      footer={<div className="row"><button onClick={onClose}>Cancel</button><button className="primary grow" onClick={save} data-testid="step-save">{index == null ? "Add step" : "Save step"}</button></div>}>
      <div className="stack grouped">
        <p className="hint">For this brew only; the recipe doesn't change.</p>
        <div className="group">
          <Field label="Name" htmlFor="sd-step-label"><AutoTextarea singleLine id="sd-step-label" value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} /></Field>
          <Field label="Detail" htmlFor="sd-step-detail"><textarea id="sd-step-detail" rows={2} value={detail} maxLength={500} onChange={(e) => setDetail(e.target.value)} /></Field>
        </div>
        <div className="group">
          <div className="cols cols-2">
            <Field label="Pour to (g)" htmlFor="sd-step-g"><NumInput id="sd-step-g" value={grams} onChange={setGrams} min={0} max={limits?.targetWaterG.max} decimals={1} readOnly={locked} /></Field>
            <Field label="Start" htmlFor="sd-step-at"><TimeInput id="sd-step-at" value={at} onChange={setAt} min={0} max={limits?.atSec.max} /></Field>
          </div>
        </div>
        {lastPour && <p className="hint" data-testid="step-last-pour">{locked ? "This is the last pour, which is the brew's water, and the water is locked. Unlock it to change these grams." : "This is the last pour: its grams are the brew's water, so changing them changes the water."}</p>}
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
