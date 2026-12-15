import { WhoDrank } from "../Auth";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Brew, type Recipe } from "../api";
import { FullScreen, NumInput, WaterInput, TempInput, useData, Field, Info, Stars, fmtRating, ErrorBox, fmtTime, fmtDate, getPref, setPref, usePref, useTemp, useVocab } from "../ui";
import { scaleSteps, scaleStepTimes, timeFactor, ratioOf, fmtRatio, RATIO_TOGGLES, fmtG, stepTimes, timerState, nextStepNow, type Step, type StepShift, hasUnscaledQuantities, hasTimeText, incompleteWaterTarget } from "../../shared/brew";
import { GrinderSwitcher, grindFor, grindLabel, useGrinders, methodOf } from "../grindui";
import { dosePercent, roastPercent, shiftGrind, fmtGrind, toGrindNumber, adjustmentSpan, rangeFor, dialToValue, activeGrindInCurrentUnits } from "../../shared/grind";
import { roastLevelOf } from "../../shared/stash";
import { RatioCalculator, useHeldRatio } from "./RatioCalculator";
import { WaterSelect } from "./Water";
import { AdviceCard, BrewTagFields, SliderFields, FollowUpCard, NextTimeBanner } from "./Advice";
import type { FollowUp, Suggestion } from "../api";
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
}

export const planFromRecipe = (r: Recipe): BrewPlan => ({ ...r, recipeId: r.id });
export const planFromBrew = (b: Brew): BrewPlan => ({
  recipeId: b.recipeId, name: b.recipeName || "Re-brew", brewerId: b.brewerId, brewerName: b.brewerName, method: b.method,
  coffee: b.coffee, doseG: b.doseG, waterG: b.waterG, tempC: b.tempC, grinderId: b.grinderId, grinderName: b.grinderName,
  grindSetting: b.grindSetting, grindSecondary: b.grindSecondary, steps: b.steps ?? [], inventoryId: b.inventoryId, waterId: b.waterId, waterName: b.waterName,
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
  phase: "timer" | "log";
  startAt: number;
  endAt: number | null;
  /** "Next step now" moves (older versions: none). */
  shifts?: StepShift[];
  /** "Wait": the step held until you tap Next step now. */
  waitFor?: number | null;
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

  const { dose, water, ratio: ratioIn, last, setDoseTyped, setWaterTyped, setRatio: applyR, setBoth } =
    useHeldRatio(resume?.dose ?? plan.doseG, resume?.water ?? plan.waterG);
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
  const [startAt, setStartAt] = useState<number | null>(resume?.startAt ?? null);
  const [endAt, setEndAt] = useState<number | null>(resume?.endAt ?? null);
  const [shifts, setShifts] = useState<StepShift[]>(resume?.shifts ?? []);
  const [waitFor, setWaitFor] = useState<number | null>(resume?.waitFor ?? null);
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
  // Only a recipe with timed steps (a step after 0:00) has anything to stretch.
  const timedSteps = plan.steps.some((s) => (s.atSec ?? 0) > 0);
  const steps = useMemo(() => scaleStepTimes(water && water !== plan.waterG ? scaleSteps(plan.steps, plan.waterG, water) : plan.steps, timeScale), [plan, water, timeScale]);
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

  // Persist the running brew so it can be resumed if iOS closes the app.
  useEffect(() => {
    if ((phase === "timer" || phase === "log") && startAt)
      setPref(ACTIVE_KEY, { plan, dose, water, grinderId, grind, grindSecondary, tempC, inventoryId, waterId, phase: phase as "timer" | "log", startAt, endAt, shifts, waitFor, suggestionFrom, grindUnitVersion: 2, grindMigrationMarker, planGrindMigrationMarker, timePct } satisfies ActiveBrew);
  }, [phase, startAt, endAt, shifts, waitFor, plan, dose, water, grinderId, grind, grindSecondary, tempC, inventoryId, waterId, suggestionFrom, grindMigrationMarker, planGrindMigrationMarker, timePct]);

  const elapsed = startAt ? ((endAt ?? now) - startAt) / 1000 : 0;
  // Step times after any "Next step now" / "Wait" (each step keeps its duration; the clock stays real time).
  const times = useMemo(() => stepTimes(steps, shifts), [steps, shifts]);
  const { idx: currentIdx, holding } = timerState(times, elapsed, waitFor);
  const cur = steps[currentIdx];
  const concurrent = steps.map((step, i) => ({ step, time: times[i] })).filter((item, i) => i <= currentIdx && item.time === times[currentIdx]);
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
  const [rating, setRating] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [drinkers, setDrinkers] = useState<number[]>([]);
  const [tasteTags, setTasteTags] = useState<string[]>([]);
  const [processTags, setProcessTags] = useState<string[]>([]);
  const [sliders, setSliders] = useState<Record<string, number>>({});
  // "For next time": after saving, the new suggestion (and a follow-up on the one this brew applied).
  const [saved, setSaved] = useState<{ brew: Brew; advice: Suggestion | null; thinking: boolean; followUp: FollowUp | null } | null>(null);
  const [logDose, setLogDose] = useState<number | null>(resume ? resume.dose : startAtLog ? plan.doseG : null);
  const [logWater, setLogWater] = useState<number | null>(resume ? resume.water : startAtLog ? plan.waterG : null);
  const [logTime, setLogTime] = useState<number | null>(resume?.endAt ? Math.round((resume.endAt - resume.startAt) / 1000) : null);
  const [logTemp, setLogTemp] = useState<number | null>(resume?.tempC !== undefined ? resume.tempC : plan.tempC);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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
    setPhase("timer");
  };
  const finish = () => {
    const end = Date.now();
    setEndAt(end);
    setLogDose(dose);
    setLogWater(water);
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
    setPhase("log");
  };
  const close = () => {
    // A brew logged without the timer goes back to setup (nothing is lost but the log form).
    if (phase === "log" && !startAt && !resume) { setPhase("setup"); return; }
    if (phase === "timer" && startAt && !confirm("Stop this brew? The timer will be discarded.")) return;
    clearActiveBrew();
    onClose();
  };

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      // When each step actually started (after any Next step now / Wait), for "For next time".
      const finishSec = startAt && endAt ? Math.round((endAt - startAt) / 1000) : null;
      const timeline = startAt && steps.length
        ? { steps: steps.map((s, i) => ({ plannedSec: s.atSec ?? 0, startSec: Math.round(times[i] ?? 0) })).filter((_, i) => finishSec == null || (times[i] ?? 0) <= finishSec), finishSec }
        : null;
      const b = await api.post<Brew & { followUp: FollowUp | null }>("/api/brews", {
        recipeId: plan.recipeId, recipeName: plan.name, brewerId: plan.brewerId, brewerName: plan.brewerName,
        method, coffee: bag?.name ?? plan.coffee, doseG: logDose, waterG: logWater, tempC: logTemp,
        grinderId: choice.grinderId, grinderName: choice.grinderName, grindSetting: grind, grindSecondary: grindSecondary.trim() || null,
        steps: logWater ? scaleStepTimes(scaleSteps(plan.steps, plan.waterG, logWater), timeScale) : steps, inventoryId, rating, notes: notes || null,
        totalTimeSec: logTime, waterId, waterName: waterId == null ? keptWater : undefined, drinkers,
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
            <button className="primary grow" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save brew"}</button>
          </div>
        )
      }
    >
      {phase === "setup" && (
        <div className="stack grouped">
          <div className="muted">{plan.name}{plan.brewerName ? ` · ${plan.brewerName}` : ""}</div>
          {!resume && <NextTimeBanner recipeId={plan.recipeId} inventoryId={inventoryId} grinderId={choice.grinderId} onApply={applySuggestion} />}
          <div className="group">
            <div className="cols cols-3">
            <Field label="Coffee (g)" htmlFor="sd-dose">
              <NumInput id="sd-dose" value={dose} onChange={setDoseTyped} min={limits?.doseG.min} max={limits?.doseG.max} decimals={1} />
            </Field>
            <WaterInput id="sd-water" label={waterLabel} grams={water} onChange={setWaterTyped} />
            <Field label="Ratio 1:" htmlFor="sd-ratio" info={<>The ratio stays put: change the coffee and the {waterLabel.toLowerCase()} follows, and the other way round. A new ratio keeps {last === "water" ? `the ${waterLabel.toLowerCase()}` : "the coffee dose"} fixed (whichever you edited last).</>}><NumInput id="sd-ratio" value={ratioIn} onChange={applyR} decimals={1} min={1} max={30} /></Field>
            </div>
          <div className="toggles" role="group" aria-label="Ratio quick toggles">
            {RATIO_TOGGLES.map((r) => (
              <button key={r} type="button" className={ratio != null && Math.abs(ratio - r) < 0.05 ? "on" : ""} onClick={() => applyR(r)}>
                1:{r}
              </button>
            ))}
            <button type="button" className="link" onClick={() => setCalc(true)}>Ratio calculator</button>
          </div>
          </div>
          {timingTooLong && <div className="note" role="alert">Adjusted step times exceed the supported limit. Reduce the timing percentage before starting.</div>}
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
          <StepList steps={steps} />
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
          <div className="now-step">
            {!startAt && concurrent.length > 1 && <div className="hint">Review these steps before starting the timer.</div>}
            {concurrent.map(({ step }, i) => <div key={i}>
              <div className="target" data-testid={i === concurrent.length - 1 ? "timer-target" : undefined}>{step.targetWaterG != null ? `${fmtG(step.targetWaterG)} g` : "—"}</div>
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
          <StepList steps={steps} active={currentIdx} times={times} follow />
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
          {resume && (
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
            <Field label="Total time (s)" htmlFor="lg-time">
              <NumInput id="lg-time" value={logTime} onChange={setLogTime} min={0} max={limits?.totalTimeSec.max} decimals={0} />
            </Field>
            </div>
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
          <WhoDrank value={drinkers} onChange={setDrinkers} />
          <div className="group">
          <Field label={drinkers.length ? "Your rating" : "Rating"}><Stars value={rating} onChange={setRating} /></Field>
          <SliderFields idPrefix="lg" value={sliders} onChange={setSliders} />
          <BrewTagFields idPrefix="lg" taste={tasteTags} onTaste={setTasteTags} process={processTags} onProcess={setProcessTags} bagNotes={bag?.tastingNotes ?? []} />
          <Field label="Notes" htmlFor="lg-notes"><textarea id="lg-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
          <ErrorBox error={error} />
        </div>
      )}
    </FullScreen>
    {/* Layered on top (not a replacement), so Back returns to the brew. */}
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
export function StepList({ steps, active, follow, times }: { steps: Step[]; active?: number; follow?: boolean; times?: number[] }) {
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
    <ol ref={ref} className={follow ? "steps follow" : "steps"} data-testid="steps" tabIndex={follow ? 0 : undefined} aria-label={follow ? "Pour steps" : undefined}>
      {steps.map((s, i) => (
        <li key={i} className={active === i ? "active" : active != null && i < active ? "done" : ""}>
          <span className="at">{fmtTime(times?.[i] ?? s.atSec ?? 0)}</span>
          <span className="lbl">{s.label}{s.detail ? <span className="muted"> — {s.detail}</span> : null}</span>
          <span className="tgt" data-testid="step-target">{s.targetWaterG != null ? `${fmtG(s.targetWaterG)} g` : ""}</span>
        </li>
      ))}
    </ol>
  );
}
