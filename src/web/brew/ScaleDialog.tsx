import { AccessoryFields, accessoriesPayload, useAccessoryStart } from "./AccessoryFields";
import { type Accessories } from "../../shared/accessories";
import type { PuckPrep } from "../../shared/puckprep";
import { PrepFields, PrepLines, prepPayload, usePrepStart } from "./PuckPrep";
import { basketOn, basketWords, type BasketUsed } from "../../shared/basket";
import { BasketNote, BasketSelect, useBasketStart } from "./BasketSelect";
import { GrindInput, HoldButton } from "./GrindInput";
import { filtersWords, otherBasketOnly, type FiltersUsed } from "../../shared/coffeefilter";
import { FilterSelect, filterNote, useFilterStart } from "./FilterSelect";
import { filterTimeLine } from "../../shared/filtertime";
import { preGroundWords, recipeGround, type GrindSize } from "../../shared/grindsize";
import { bladeHow, bladeWords, byBlade } from "../../shared/blade";
import { BladeFields, GroundFields, bladeValue, beansChange, groundValue, usualSize, type BladeValue, type GroundValue } from "./GrindFields";
import { drinkWords } from "../../shared/drinks";
import { DrinkFields, drinkPayload, drinkValue, type DrinkValue } from "./Drink";
import { decafBadge } from "../../shared/decaffeination";
import { RoasterNoteFields } from "./RoasterNotes";
import type { RoasterNoteScore } from "../../shared/roaster-notes";
import { BrewPhotoFields } from "./BrewPhotos";
import { StepList } from "../cards";
import { useMe, WhoDrank } from "../Auth";
import { keepForLater, newOpId, sendBrew, type SavedBrew } from "./brewQueue";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type Brew, type Recipe } from "../api";
import { SCREEN_CHANGED, Switch, FullScreen, Glyph, NumInput, UnitInput, AutoTextarea, WaterInput, TempInput, useData, Field, Info, Stars, fmtRating, ErrorBox, fmtTime, fmtDate, getPref, setPref, usePref, useTemp, useVocab, TimeInput, ContactAssumedNote } from "../ui";
import { againstTarget, fmtTarget, scaleTarget, targetWords } from "../../shared/target";
import { fmtRatio, ratioOf, scaleSteps, scaleStepTimes, timeFactor, fmtG, stepTimes, timerState, nextStepNow, adjustPour, pouredWater, pourWeights, type Pours, type Step, type StepShift, hasUnscaledQuantities, hasTimeText, incompleteWaterTarget } from "../../shared/brew";
import { DrankAmounts, pickKeys } from "./Drank";
import { GrinderSwitcher, grindFor, grindLabel, useGrinders, methodOf } from "../grindui";
import { doseGrindMove, roastGrindMove, moveGrind, fmtGrindMove, effectiveRanges, fmtGrind, toGrindNumber, settingForMethod, METHOD_LABELS, rangeFor, dialToValue, activeGrindInCurrentUnits, fromThirds, inThirds } from "../../shared/grind";
import { roastLevelOf } from "../../shared/stash";
import { RatioFields, useHeldRatio } from "./RatioCalculator";
import { MachineBrewScreen, TargetNow } from "./MachineBrew";
import { WaterSelect } from "./Water";
import { calendarDateForZone, dayKey } from "../../shared/insights";
import { caffeineShareMg, drinkCups, type CaffeineDrink } from "../../shared/caffeine";
import { askFellowsCopy, changesFellows, takenNames, AidenAmountFields, AidenBasketPick, AidenBrewScreen, AidenSendSheet, AidenSetupCard, aidenCold, onAiden, takesAidenProfile, useAidenBrewers, useFellowAccount, type AidenRun } from "./AidenProfile";
import { fellowsOwn, mineName } from "../../shared/aidensync";
import { AidenKeep, looksAtAiden, useOnAidenNow } from "./AidenSync";
import { aidenPours, aidenRatio, basketOf, basketTemp, BASKETS, BASKET_METHOD, bothBaskets, eitherBasket, type AidenBasket, type AidenProfile, programFor, pulseCount, pulsesLogged, sameProfile, shiftProfileTemp } from "../../shared/aiden";
import { basketAt, coffeeFor, fitAidenWater } from "../../shared/aidenwater";
import { aidenAmountsFor, asAidenRecipe, ratioRan } from "../../shared/aidenfit";
import { AdviceCard, BrewTagFields, SliderFields, FollowUpCard, NextTimeBanner, useBrewVocab } from "./Advice";
import type { FollowUp, Suggestion } from "../api";
import { brewedSteps, differsFromPlan, lastPourGroup, plannedTimeline, setStepGrams, setStepStart, withWater, type Timeline } from "../../shared/timeline";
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
  /** For coffee bought ground: a logged brew's, or the recipe's own (null = as its coffee is). A bag picked here says it for itself. */
  preGround?: boolean | null;
  /** Its size: pre-ground, or on a blade grinder (with how long it ran). */
  grindSize?: GrindSize | null;
  grindTimeSec?: number | null;
  steps: Step[];
  inventoryId: number | null;
  /** The recipe's default water recipe. */
  waterId?: number | null;
  waterName?: string | null;
  /** Coffee filters: the recipe's, or a re-brewed cup's own. */
  filters?: FiltersUsed;
  /** The brewer's basket, the same way. */
  basket?: BasketUsed;
  puckPrep?: PuckPrep;
  accessories?: Accessories;
  /** Grinder picked on the recipe card's switcher (converted from the original). */
  selectedGrinderId?: string | null;
  /** The roast the recipe was written for (null = the roast nudge's baseline). */
  roastLevel?: string | null;
  /** A logged setting already includes the roast offset for the original bag. */
  replay?: boolean;
  sourceBrewId?: number;
  /** When the brew should finish, in seconds (the recipe's, or a re-brewed brew's). */
  targetSec?: number | null;
  /** Espresso / moka: the drink and its milk (src/shared/drinks.ts). */
  drink?: string | null;
  milkG?: number | null;
  milkType?: string | null;
  /** The settings the Aiden ran for a logged brew: brewing it again repeats them, not the recipe as it is now. */
  aidenProgram?: AidenProfile | null;
}

/** A saved brew whose pours go past its water (they were written for a bigger recipe, or by another app): the same pours for the water it says. */
const fitSteps = (steps: Step[], waterG: number): Step[] => {
  const last = Math.max(0, ...steps.map((s) => s.targetWaterG ?? 0));
  return waterG > 0 && last > waterG + 1 ? scaleSteps(steps, last, waterG) : steps;
};
export const planFromRecipe = (r: Recipe): BrewPlan => ({ ...r, recipeId: r.id });
export const planFromBrew = (b: Brew): BrewPlan => ({
  recipeId: b.recipeId, name: b.recipeName || "Re-brew", brewerId: b.brewerId, brewerName: b.brewerName, method: b.method,
  coffee: b.coffee, doseG: b.doseG, waterG: b.waterG, tempC: b.tempC, grinderId: b.grinderId, grinderName: b.grinderName,
  grindSetting: b.grindSetting, grindSecondary: b.grindSecondary, preGround: b.preGround, grindSize: b.grindSize, grindTimeSec: b.grindTimeSec, steps: fitSteps(brewedSteps(b.steps ?? [], b.timeline), b.waterG), replay: true, sourceBrewId: b.id, inventoryId: b.inventoryId, waterId: b.waterId, waterName: b.waterName, filters: b.filters, basket: b.basket, puckPrep: b.puckPrep, accessories: b.accessories,
  targetSec: b.targetSec ?? null, drink: b.drink ?? null, milkG: b.milkG ?? null, milkType: b.milkType ?? null, aidenProgram: b.aidenProgram ?? null,
});

/* ------------------------------ active brew (survives the PWA being closed) ------------------------------ */

/** What opened Brew setup, when a reload must rebuild it underneath (the Stash's recipe picker, with its search). */
export type BrewOrigin = { kind: "bag-picker"; bagId: number; query: string; hash: string };
type TrialUndo = {
  aidenRatio?: number | null; aidenPick?: AidenBasket | null; tempSet?: boolean; aidenBasis?: AidenProfile | null;
  dose: number | null; water: number | null; ratio: number | null; tempC: number | null;
  typedGrind: { value: number | null } | null; bladePick?: BladeValue | null; grindSecondary: string;
  waterId: number | null; filterPick?: FiltersUsed; timePct: number | null; own: ActiveBrew["own"]; pulses?: number | null;
};

export interface ActiveBrew {
  origin?: BrewOrigin;
  drink?: DrinkValue;
  plan: BrewPlan;
  dose: number | null;
  water: number | null;
  grinderId: string | null;
  grind: number | null;
  grindSecondary?: string | null;
  /** A blade grinder's size and time, once changed here. */
  bladePick?: BladeValue | null;
  /** Beans (whole or pre-ground, and the size), once changed here. */
  groundPick?: GroundValue | null;
  tempC?: number | null;
  inventoryId: number | null;
  waterId?: number | null;
  /** The coffee filters picked here (left out = still what setup started with). */
  filterPick?: FiltersUsed;
  /** …and the basket. */
  basketPick?: BasketUsed;
  prepPick?: PuckPrep;
  extrasPick?: Accessories;
  /** The screen it was on. Brew setup, the timer before Start and a log without the timer are kept too (`notStarted`), so a
   *  reload (iOS Safari moving between a foldable's screens) brings them back; `startAt` is then when it was saved. */
  phase: "setup" | "timer" | "aiden" | "machine" | "log";
  startAt: number;
  notStarted?: boolean;
  /** Brew setup's own steps (edited for this brew) and the water they were made at. */
  own?: { steps: Step[]; water: number; targetSec?: number | null } | null;
  /** Save to Brew Log as filled in so far. */
  log?: { rating: number | null; notes: string; drinkers: number[]; guests?: number; guestMl?: number | null; brewerDrank?: boolean; drankMl?: number | null; drinkerMl?: Record<number, number | null>; tasteTags: string[]; processTags: string[]; sliders: Record<string, number>;
    dose: number | null; water: number | null; time: number | null; tempC: number | null; timeline?: Timeline | null; photos?: string[]; roasterNoteScores?: RoasterNoteScore[] };
  endAt: number | null;
  /** "Next step now" moves (older versions: none). */
  shifts?: StepShift[];
  /** "Wait": the step held until you tap Next step now. */
  waitFor?: number | null;
  /** − / +: grams actually poured, by step index, where it differed from the target. */
  pours?: Pours;
  /** The earlier brew whose "For next time" suggestion this brew applied. */
  suggestionFrom?: number | null;
  trialUndo?: TrialUndo | null;
  trialWaterName?: string | null;
  techniqueTip?: string | null;
  techniqueTried?: boolean;
  /** On an Aiden: the number of pulses a trial asks for, and the program it runs once at the machine. */
  pulses?: number | null;
  aidenRun?: AidenRun | null;
  /** The Aiden basket picked in setup (none: the recipe's). */
  aidenPick?: AidenBasket | null;
  /** The temperature was set for this brew (typed, or a trial's): it goes to the Aiden even when it's the recipe's other basket's. */
  tempSet?: boolean;
  /** The logged brew's settings this one starts from (a re-brew, a trial). */
  aidenBasis?: AidenProfile | null;
  /** The ratio it's set to for this brew (none: the recipe's). */
  aidenRatio?: number | null;
  /** Unit-aware snapshots do not need legacy grind conversion when resumed. */
  grindUnitVersion?: number;
  grindMigrationMarker?: string | null;
  planGrindMigrationMarker?: string | null;
  /** Brew setup's "Timing per 2× dose" (% per doubling; null = off). */
  timePct?: number | null;
  /** The save's operation id, and whose brew this is (a shared device: nobody else is shown it). */
  opId?: string;
  uid?: number;
  firstSave?: number | null;
}
const ACTIVE_KEY = "activeBrew";
const STALE_MS = 3 * 3600 * 1000;
export function getActiveBrew(): ActiveBrew | null {
  const a = getPref<ActiveBrew | null>(ACTIVE_KEY, null);
  // A finished brew waits on its log form until it's saved or discarded; anything else is old news after three hours.
  const finished = a?.phase === "log" && !notStarted(a);
  if (!a || !a.startAt || (!finished && Date.now() - a.startAt > STALE_MS)) return null;
  // Saved by an older version: grind was free text.
  if (a.grind === undefined) a.grind = toGrindNumber((a as any).grindText);
  return a;
}
export const clearActiveBrew = () => setPref(ACTIVE_KEY, null);
/** Saved before the timer started (Brew setup, the timer at 0:00, a log without the timer): not a brew in progress. */
export const notStarted = (a: Pick<ActiveBrew, "phase" | "notStarted">) => a.phase === "setup" || a.notStarted === true;

/** Wait for the gear data before adapting an active brew saved before the unit migration. */
/** A reloaded brew opened from the Stash's recipe picker: the Stash rebuilds the picker and resumes setup on top of it. */
export const resumesUnderPicker = (a: ActiveBrew | null) => a?.origin?.kind === "bag-picker" && a.origin.hash === location.hash;

export function ResumeScaleDialog({ resume, onClose }: { resume: ActiveBrew; onClose: (saved?: boolean) => void }) {
  const { loaded, gear, reload, act } = useData();
  const [acceptedUnknownUnits, setAcceptedUnknownUnits] = useState(false);
  const { me } = useMe();
  if (!loaded || (resume.uid != null && resume.uid !== (me.user?.id ?? 1))) return null;
  const missing = (resume.grindUnitVersion ?? 0) < 2 && [resume.grinderId, resume.plan.grindSetting != null ? resume.plan.grinderId : null]
    .some((id) => id && !gear.some((item) => item.id === id));
  if (missing && !acceptedUnknownUnits) return <FullScreen title="Resume brew" onClose={() => onClose()}>
    <div className="stack">
      <p>The grinder for this saved brew isn't available, so Brewlab can't verify the units of its saved grind setting. The timer continues to run.</p>
      <button type="button" onClick={() => act(() => reload(["gear"]))}>Try loading gear again</button>
      <button type="button" onClick={() => setAcceptedUnknownUnits(true)}>Continue with the saved setting</button>
    </div>
  </FullScreen>;
  const adapt = (value: number | null, id: string | null, marker?: string | null) => {
    const g = gear.find((item) => item.id === id), v = activeGrindInCurrentUnits(value, g, resume.grindUnitVersion, marker);
    // Kept by a version that wrote a dial in thirds as 5.1 for 5⅓.
    return v != null && (resume.grindUnitVersion ?? 0) < 3 && inThirds(g) ? fromThirds(v) : v;
  };
  const adjusted: ActiveBrew = {
    ...resume,
    grindUnitVersion: 3,
    grindMigrationMarker: gear.find((g) => g.id === resume.grinderId)?.grindUnitMigratedAt ?? null,
    planGrindMigrationMarker: gear.find((g) => g.id === resume.plan.grinderId)?.grindUnitMigratedAt ?? null,
    grind: adapt(resume.grind, resume.grinderId, resume.grindMigrationMarker),
    // What Undo trial puts back.
    trialUndo: resume.trialUndo?.typedGrind ? { ...resume.trialUndo, typedGrind: { value: adapt(resume.trialUndo.typedGrind.value, resume.grinderId, resume.grindMigrationMarker) } } : resume.trialUndo,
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

export function ScaleDialog({ plan: given, onClose, onEditGrinder, resume, origin, startAtTimer = false, startAtLog = false }: {
  plan: BrewPlan;
  /** Saved with the active brew so a reload rebuilds what opened setup underneath it. */
  origin?: BrewOrigin;
  startAtTimer?: boolean;
  /** Straight to Save to Brew Log with the plan's numbers, no timer (a recipe's "Log brew"). Back still reaches setup. */
  startAtLog?: boolean;
  /** `saved`: closed with the brew in the log, so whatever led here (the recipe picker) is done too. */
  onClose: (saved?: boolean) => void;
  onEditGrinder?: (id: string) => void;
  resume?: ActiveBrew;
}) {
  const { limits, gear, bags, brews, recipes, water: waters, filters: allFilters, reload, toast, settings, setup } = useData();
  // One of Fellow's, changed for this brew, becomes a recipe of your own: the brew is that one's.
  const [copied, setCopied] = useState<{ recipeId: number; name: string } | null>(null);
  const plan = useMemo(() => (copied ? { ...given, ...copied } : given), [given, copied]);
  // Drinks you didn't brew count toward the day's caffeine said after saving.
  const [others, setOthers] = useState<CaffeineDrink[]>([]);
  useEffect(() => { api.get<CaffeineDrink[]>("/api/caffeine-drinks").then(setOthers, () => {}); }, []);
  const caffeineNow = (b: Brew) => caffeineToday(b, [...brews, ...drinkCups(others)], setup?.timeZone, settings.dailyCaffeineLimitMg);
  const vocab = useVocab(), brewVocab = useBrewVocab();
  const temp = useTemp();
  const grinders = useGrinders();
  const canAsk = useAssistantAvailable();
  const planMethod = methodOf(plan, gear);
  const espresso = planMethod === "espresso";
  const waterLabel = espresso ? "Yield" : "Water";

  // For a Fellow Aiden, setup starts on amounts it can be set to (owner's choice 2026-12-25): the recipe as it's fitted, or a logged brew's
  // own coffee with its water moved to the dial.
  const aidenBrewers = useAidenBrewers();
  const aiden = takesAidenProfile(plan, aidenBrewers), cold = aidenCold(planMethod);
  const onDial = (d: number, w: number) => { const fit = fitAidenWater(w, settings.aidenWater); return !fit || fit.exact ? { doseG: d, waterG: w } : { doseG: coffeeFor(fit.nearest.g, w / d), waterG: fit.nearest.g }; };
  const [begin] = useState(() => {
    if (resume || startAtLog || !aiden || !plan.doseG || !plan.waterG) return null;
    const at = plan.replay ? onDial(plan.doseG, plan.waterG) : asAidenRecipe({ ...plan, method: planMethod }, null, settings.aidenWater);
    return { doseG: at.doseG, waterG: at.waterG, moved: Math.abs(at.doseG - plan.doseG) >= 0.05 || Math.abs(at.waterG - plan.waterG) >= 0.05 };
  });
  const [aidenMoved, setAidenMoved] = useState(!!begin?.moved);
  const held = useHeldRatio(resume?.dose ?? begin?.doseG ?? plan.doseG, resume?.water ?? begin?.waterG ?? plan.waterG);
  const { dose, water, setDoseTyped, setBoth } = held;
  const [grinderId, setGrinderIdRaw] = useState<string | null>(resume?.grinderId ?? plan.selectedGrinderId ?? plan.grinderId);
  const [grindMigrationMarker, setGrindMigrationMarker] = useState(() => resume?.grindMigrationMarker ?? gear.find((g) => g.id === (resume?.grinderId ?? plan.selectedGrinderId ?? plan.grinderId))?.grindUnitMigratedAt ?? null);
  const [planGrindMigrationMarker] = useState(() => resume?.planGrindMigrationMarker ?? gear.find((g) => g.id === plan.grinderId)?.grindUnitMigratedAt ?? null);
  const [grindSecondary, setGrindSecondary] = useState(() => resume?.grindSecondary ?? ((resume?.grinderId ?? plan.selectedGrinderId ?? plan.grinderId) === plan.grinderId ? plan.grindSecondary ?? "" : ""));
  const [bladePick, setBladePick] = useState<BladeValue | null>(resume?.bladePick ?? null);
  const [groundPick, setGroundPick] = useState<GroundValue | null>(resume?.groundPick ?? null);
  const setGrinderId = (id: string) => {
    setGrinderIdRaw(id);
    // A number set for one grinder means nothing on another: the recipe's, converted.
    if (id !== grinderId) setTypedGrind(null);
    setBladePick(null);
    setGrindMigrationMarker(gear.find((g) => g.id === id)?.grindUnitMigratedAt ?? null);
    setGrindSecondary(id === plan.grinderId ? plan.grindSecondary ?? "" : "");
    if (plan.recipeId != null) setPref(`grinder.recipe.${plan.recipeId}`, id);
  };
  const choice = grindFor(plan, grinderId, grinders, gear);
  const grinder = grinders.find((g) => g.id === choice.grinderId) ?? null;
  const [tempC, setTempC] = useState<number | null>(resume?.tempC !== undefined ? resume.tempC : plan.tempC);
  // Whether that was set for this brew (kept with it; an older kept brew: when it isn't the recipe's).
  const [tempSet, setTempSet] = useState(resume ? resume.tempSet ?? resume.tempC !== plan.tempC : false);
  // Espresso / moka: the drink it's made into and the milk, from the recipe (or the re-brewed brew); editable here and in the log.
  const [drink, setDrink] = useState<DrinkValue>(() => resume?.drink ?? drinkValue(plan));
  // A re-brew of someone else's brew may name a bag or water you don't see (not shared): start
  // without it (its name stays on the brew), so saving doesn't fail.
  const seen = <T,>(id: T | null | undefined, list: { id: T }[]) => (id != null && list.some((x) => x.id === id) ? id : null);
  const [inventoryId, setInventoryId] = useState<number | null>(resume?.inventoryId ?? seen(plan.inventoryId, bags));
  const [waterId, setWaterId] = useState<number | null>(resume?.waterId !== undefined ? resume.waterId : seen(plan.waterId, waters));
  const [filterPick, setFilterPick] = useState<FiltersUsed | undefined>(resume?.filterPick);
  const [basketPick, setBasketPick] = useState<BasketUsed | undefined>(resume?.basketPick);
  const [prepPick, setPrepPick] = useState<PuckPrep | undefined>(resume?.prepPick);
  const [extrasPick, setExtrasPick] = useState<Accessories | undefined>(resume?.extrasPick);
  const [trialWaterName, setTrialWaterName] = useState(resume?.trialWaterName);
  const keptWater = waterId != null ? null : trialWaterName !== undefined ? trialWaterName
    : seen(plan.waterId, waters) == null ? plan.waterName ?? null : null;
  const waterRec = waters.find((w) => w.id === waterId) ?? null;
  // A Fellow Aiden pours by itself: setup sends the recipe's profile, and the "aiden" screen says what to do at the machine
  // instead of the timer (owner's feedback 2026-12-25). A draft's Brew now starts at setup for it, where the profile is sent.
  const aidenRecipe = aiden ? recipes.find((r) => r.id === plan.recipeId) ?? null : null;
  const aidenTheirs = !!aidenRecipe?.owner;
  const [aidenSheet, setAidenSheet] = useState<"again" | "send" | null>(null);
  // A drip machine brews by itself (gear `automatic`; owner's choice 2026-12-25): the "machine" screen says what to do at it, with an
  // optional count-up time, in place of the pours and the step timer (nobody pours, so it has none).
  const automatic = !aiden && gear.some((g) => g.id === plan.brewerId && g.type === "brewer" && g.automatic === true);
  const { account: fellow, unreached: noFellow } = useFellowAccount();
  // What it brews with: the amounts on its dial, and one program (the recipe's usual profile, with this brew's temperature and pulses
  // when they were changed here). That program is what's sent, shown at the machine and logged; it's kept with the brew from there on.
  const aidenWater = aiden && water ? fitAidenWater(water, settings.aidenWater)?.nearest.g ?? water : 0;
  // The basket picked here, else the recipe's; water only the other one takes uses that one.
  const planBasket = basketAt(plan.waterG, basketOf(plan.waterG, planMethod), settings.aidenWater);
  const [aidenPick, setAidenPick] = useState<AidenBasket | null>(resume?.aidenPick ?? null);
  const basketFor = (g: number) => basketAt(g, aidenPick ?? planBasket, settings.aidenWater);
  const aidenBasket = basketFor(aidenWater);
  const amounts = aiden && dose && water ? aidenAmountsFor(dose, water, "dose", settings.aidenWater, aidenBasket, cold) : null;
  // A brew logged before its settings were kept says how many pulses it had in its steps.
  const [pulses, setPulses] = useState<number | null>(resume ? resume.pulses ?? null : plan.replay && !plan.aidenProgram ? pulsesLogged(plan.steps) : null);
  const aidenSaved = aiden && !cold ? aidenRecipe?.aidenProfile ?? null : null;
  // The recipe as the Aiden brews it: the recipe is the profile, so its temperature here is the one the Aiden is set to.
  const aidenUsual = useMemo(() => (aiden && !cold ? asAidenRecipe(aidenRecipe ?? plan, aidenSaved, settings.aidenWater).profile : null),
    [aiden, cold, aidenSaved, aidenRecipe, plan, settings.aidenWater]);
  // A re-brew or a trial starts from what that cup ran, under the recipe's name; else the recipe's own.
  const [aidenBasis, setAidenBasis] = useState<AidenProfile | null>(resume?.aidenBasis !== undefined ? resume.aidenBasis : plan.aidenProgram ?? null);
  const aidenBase = useMemo(() => (aidenUsual && aidenBasis ? { ...aidenBasis, title: aidenUsual.title } : aidenUsual), [aidenUsual, aidenBasis]);
  // The ratio is the profile's, so another one is sent for this brew; the coffee you weigh out may be another amount than it asks for.
  const [ratioPick, setRatioPick] = useState<number | null>(resume?.aidenRatio ?? null);
  const planRatio = useMemo(() => (aidenUsual && plan.replay && !aidenBasis ? ratioRan(plan, aidenUsual) : aidenBase?.ratio ?? 16), [aidenUsual, aidenBase, aidenBasis, plan]);
  const aidenSet = ratioPick ?? planRatio;
  const askedTemp = tempC != null && (tempSet || (plan.replay && !aidenBasis)) ? Math.round(Math.min(99, Math.max(50, tempC)) * 2) / 2 : null;
  /** The temperature shown: on an Aiden, what this basket is set to until another is typed. */
  const shownTemp = aidenBase && askedTemp == null && tempC != null ? basketTemp(aidenBase, aidenBasket) : tempC;
  const asked = aidenBase && programFor(aidenBase, aidenBasket, { tempC: askedTemp, pulses, ratio: aidenSet });
  const program = asked && eitherBasket(aidenWater, aidenBasket) ? bothBaskets(asked, aidenBasket) : asked;
  const aidenAsks = !!program && !sameProfile(program, aidenUsual!);
  // What's on the Aiden now, when it can be reached: a recipe changed or removed there isn't what this brew would run.
  const onAidenNow = useOnAidenNow(aidenTheirs || cold ? null : aidenRecipe, setup?.demo || noFellow ? false : fellow?.connected ?? null);
  const aidenElse = onAidenNow.state === "aiden" || onAidenNow.state === "both" || onAidenNow.state === "gone";
  const onIt = !!program && !!aidenSaved && onAiden(aidenSaved) && sameProfile(program, aidenSaved.profile) && !aidenElse;
  /** What the Aiden runs if this brew goes ahead now: the profile that's on it, else the program to enter by hand. */
  const runNow = (): AidenRun | null => !program ? null
    : onAidenNow.state === "gone" ? { profile: program, ready: false, deviceName: aidenSaved?.deviceName ?? null }
    : aidenElse && onAidenNow.there ? { profile: onAidenNow.there, ready: true, deviceName: aidenSaved?.deviceName ?? null }
    : aidenSaved && onAiden(aidenSaved) && (onIt || fellow?.connected !== false) ? { profile: aidenSaved.profile, ready: true, deviceName: aidenSaved.deviceName ?? null }
    : { profile: program, ready: false, deviceName: aidenSaved?.deviceName ?? null };
  /** Logged straight from setup: what setup shows, whatever is on the Aiden ("Brew with what's on it" is the way to log that). */
  const asSetUp = (): AidenRun | null => program && { profile: program, ready: onIt, deviceName: aidenSaved?.deviceName ?? null };
  const [aidenRun, setAidenRun] = useState<AidenRun | null>(() => resume?.aidenRun ?? (startAtLog ? asSetUp() : null));
  // The basket it brews in decides the grind range, whatever the recipe calls itself (an older 320 ml one can say drip coffee maker).
  const methodFor = (g: number) => aiden && !cold && g ? BASKET_METHOD[basketFor(g)] : planMethod;
  const method = methodFor(aidenWater), otherBasket = method !== planMethod;
  // The filter follows the basket until one is picked here; what's shown is what's logged.
  const prepStart = usePrepStart(plan.puckPrep, plan.brewerId, method), prepNow = prepPick === undefined ? prepStart.prep : prepPick;
  const extrasStart = useAccessoryStart(plan.accessories, plan.brewerId), extrasNow = extrasPick === undefined ? extrasStart.used : extrasPick;
  const itsBaskets = gear.find((g) => g.id === plan.brewerId)?.baskets, basketStart = useBasketStart(plan.basket, plan.brewerId, aiden ? (cold ? null : aidenBasket) : undefined);
  // On an Aiden the basket goes with the mode it brews in: one picked for the other mode gives way.
  const basketNow = basketPick === undefined || (aiden && (cold || basketOn(itsBaskets, basketPick)?.mode !== aidenBasket)) ? basketStart.basket : basketPick;
  const filterStart = useFilterStart(plan.filters, plan.brewerId, method, planMethod, basketNow, plan.basket);
  const filtersNow = filterPick === undefined ? filterStart.filters : filterPick;
  const [phase, setPhase] = useState<"setup" | "timer" | "aiden" | "machine" | "log" | "done">(resume?.phase ?? (startAtLog ? "log" : startAtTimer && !aiden ? (automatic ? "machine" : "timer") : "setup"));
  // Past setup the filter is settled: a brew logged elsewhere meanwhile doesn't change this one's after a reload.
  useEffect(() => { if (phase !== "setup" && phase !== "done" && filterPick === undefined && filterStart.ready) setFilterPick(filterStart.filters); }, [phase, filterPick, filterStart.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (phase !== "setup" && phase !== "done" && prepPick === undefined && prepStart.ready) setPrepPick(prepStart.prep); }, [phase, prepPick, prepStart.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (phase !== "setup" && phase !== "done" && extrasPick === undefined && extrasStart.ready) setExtrasPick(extrasStart.used); }, [phase, extrasPick, extrasStart.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (phase !== "setup" && phase !== "done" && basketPick === undefined && basketStart.ready) setBasketPick(basketStart.basket); }, [phase, basketPick, basketStart.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.dispatchEvent(new Event(SCREEN_CHANGED)); }, [phase]); // another screen: messages about the last one go
  // The earlier brew whose "For next time" suggestion this brew applied (Brew setup's Apply).
  const [trialUndo, setTrialUndo] = useState<TrialUndo | null>(resume?.trialUndo ?? null);
  const [suggestionFrom, setSuggestionFrom] = useState<number | null>(resume?.suggestionFrom ?? null);
  const [techniqueTip, setTechniqueTip] = useState<string | null>(resume?.techniqueTip ?? null);
  const [techniqueTried, setTechniqueTried] = useState(resume?.techniqueTried === true);
  // A saved Brew setup (phase "setup") has no timer yet: its startAt is only when it was saved.
  const [startAt, setStartAt] = useState<number | null>(resume && notStarted(resume) ? null : resume?.startAt ?? null);
  const [endAt, setEndAt] = useState<number | null>(resume && notStarted(resume) ? null : resume?.endAt ?? null);
  const [shifts, setShifts] = useState<StepShift[]>(resume?.shifts ?? []);
  const [waitFor, setWaitFor] = useState<number | null>(resume?.waitFor ?? null);
  const [pours, setPours] = useState<Pours>(resume?.pours ?? {});
  const [now, setNow] = useState(Date.now());
  const [sound, setSound] = usePref<boolean>("sound", true);
  const chime = useChime();
  useEffect(() => () => chime.release(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Grind: the recipe's (converted to the chosen grinder), moved for the bag's roast and the dose
  // (both settings) — until you type your own number.
  const bag = bags.find((b) => b.id === inventoryId) ?? null;
  // Bought ground: no grinder or setting. What's set for them stays underneath, so another bag brings it back.
  // Set here, else the recipe's own or its coffee's (a re-brewed cup whose bag has since been marked as ground goes by the bag).
  const itsBeans = groundValue(recipeGround({ ...plan, preGround: plan.replay ? plan.preGround || null : plan.preGround }, bag)), beans = groundPick ?? itsBeans;
  const { preGround: ground, grindSize } = beans;
  const bagRoast = roastLevelOf(bag?.roastLevel, vocab.roastLevels);
  const replayBag = plan.replay ? bags.find((b) => b.id === plan.inventoryId) : null;
  const recipeRoast = roastLevelOf(replayBag?.roastLevel ?? plan.roastLevel ?? recipes.find((r) => r.id === plan.recipeId)?.roastLevel, vocab.roastLevels);
  // On a blade grinder: the recipe's own size and time, else the size this method usually takes. A time is never worked out.
  const blade = !ground && byBlade(grinder, plan);
  const bladeNow = bladePick ?? (choice.grindSize || choice.grindTimeSec != null ? bladeValue(choice) : { grindSize: grinder && grinder.id !== plan.grinderId ? usualSize(brewVocab, method) : null, grindTimeSec: null });
  const roastAdj = grinder && choice.setting != null && !(plan.replay && plan.inventoryId === inventoryId) ? roastGrindMove(grinder, method, choice.setting, bagRoast, recipeRoast, vocab.roastLevels, settings.roastNudge) : null;
  // For the other basket, the same place in its range; that already allows for the bigger or smaller brew.
  const basketGrind = otherBasket && grinder && choice.setting != null ? settingForMethod(choice.setting, grinder, planMethod, method) : null;
  const baseGrind = basketGrind ?? choice.setting;
  const doseMove = grinder && choice.setting != null && dose && !otherBasket ? doseGrindMove(grinder, method, choice.setting, plan.doseG, dose, settings.doseNudge) : 0;
  const nudge = grinder && choice.setting != null ? moveGrind(grinder, baseGrind!, doseMove + (roastAdj?.move ?? 0)) : null;
  const suggested = nudge?.dial ?? baseGrind;
  const moveWords = (move: number) => fmtGrindMove(move, grinder) ? `about ${fmtGrindMove(move, grinder)}` : `less than a step ${move > 0 ? "coarser" : "finer"}`;
  const [typedGrind, setTypedGrind] = useState<{ value: number | null } | null>(resume ? { value: resume.grind } : null);
  const grind = blade ? null : typedGrind ? typedGrind.value : suggested;
  const bladeDo = blade ? bladeHow(bladeNow) : "";
  const grindSaid = blade ? bladeWords(bladeNow)?.toLowerCase() ?? "" : fmtGrind(grind, grinder);

  // Timing for a different dose (setting; Brew setup's field can change it for this brew): step times × timeScale.
  const [timePct, setTimePct] = useState<number | null>(resume ? resume.timePct ?? null : settings.timeNudge.enabled ? settings.timeNudge.percent : null);
  const timeScale = timeFactor(plan.doseG, dose, timePct);
  // Only a recipe with timed steps (a step after 0:00) has anything to stretch.
  const timedSteps = plan.steps.some((s) => (s.atSec ?? 0) > 0);
  // The pours for this brew: the recipe's, or Brew setup's own copy once one was edited, added or removed (the recipe never changes;
  // owner's choices 2026-12-15). Either scales with the water from the water it was made at, then the timing for the dose.
  const [own, setOwn] = useState<NonNullable<ActiveBrew["own"]> | null>(resume?.own ?? null);
  // A trial keeps the previous brew's target. Otherwise the target moves with dose timing.
  const target = own?.targetSec !== undefined ? own.targetSec : scaleTarget(plan.targetSec, timeScale), margin = settings.targetMarginPct;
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
    setOwn({ ...own, steps: sorted.map((s) => ({ ...s, atSec: s.atSec == null ? s.atSec : Math.round(s.atSec / timeScale) })), water: newWater ?? baseW });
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
  const lowCoffee = bag && bag.remainingG != null && dose != null && dose > bag.remainingG;

  // Dial-in history: recent brews of this bag (or, without a bag, of this recipe).
  const history = useMemo(() => {
    const rel = brews.filter((b) => (inventoryId != null ? b.inventoryId === inventoryId : plan.recipeId != null && b.recipeId === plan.recipeId));
    return rel.slice(0, 3);
  }, [brews, inventoryId, plan.recipeId]);

  // Wall-clock timer: elapsed is always Date.now() - startAt, so a locked screen can't drift it.
  useEffect(() => {
    if ((phase !== "timer" && phase !== "machine") || !startAt || endAt) return;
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
  // The next step says its grams only if it pours: one that keeps the water so far ("Press") has nothing to add.
  const nextPours = next?.targetWaterG != null && next.targetWaterG !== Math.max(0, ...steps.slice(0, currentIdx + 1).map((s) => s.targetWaterG ?? 0));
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
  const [photos, setPhotos] = useState<string[]>(kept?.photos ?? []);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [notes, setNotes] = useState(kept?.notes ?? "");
  const [drinkers, setDrinkers] = useState<number[]>(kept?.drinkers ?? []);
  const [guests, setGuests] = useState(kept?.guests ?? 0), [guestMl, setGuestMl] = useState<number | null>(kept?.guestMl ?? null);
  const [brewerDrank, setBrewerDrank] = useState(kept?.brewerDrank !== false);
  const [drankMl, setDrankMl] = useState<number | null>(kept?.drankMl ?? null);
  const [drinkerMl, setDrinkerMl] = useState<Record<number, number | null>>(kept?.drinkerMl ?? {});
  const [tasteTags, setTasteTags] = useState<string[]>(kept?.tasteTags ?? []);
  const [processTags, setProcessTags] = useState<string[]>(kept?.processTags ?? []);
  const [roasterNoteScores, setRoasterNoteScores] = useState<RoasterNoteScore[]>(kept?.roasterNoteScores ?? []);
  const [sliders, setSliders] = useState<Record<string, number>>(kept?.sliders ?? {});
  // "For next time": after saving, the new suggestion (and a follow-up on the one this brew applied).
  const [saved, setSaved] = useState<{ brew: Brew; advice: Suggestion | null; thinking: boolean; followUp: FollowUp | null } | null>(null);
  const [logDose, setLogDose] = useState<number | null>(kept ? kept.dose : resume ? resume.dose : startAtLog ? plan.doseG : null);
  const [logWater, setLogWater] = useState<number | null>(kept ? kept.water : resume ? (resume.water != null ? pouredWater(scaleSteps(resume.own?.steps ?? plan.steps, resume.own?.water ?? plan.waterG, resume.water), resume.pours ?? {}, resume.water) : resume.water) : startAtLog ? plan.waterG : null);
  const [logTime, setLogTime] = useState<number | null>(kept ? kept.time : resume?.endAt ? Math.round((resume.endAt - resume.startAt) / 1000) : null);
  const [logTemp, setLogTemp] = useState<number | null>(kept ? kept.tempC : startAtLog && !resume && aiden ? (aidenRun ? basketTemp(aidenRun.profile, aidenBasket) : null) : resume?.tempC !== undefined ? resume.tempC : plan.tempC);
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
  const savedToLog = useRef(false);
  // One id for this brew's save, kept with it: saving again after a lost reply finds the brew already made.
  const [opId] = useState(() => resume?.opId ?? newOpId());
  // When a brew without the timer was first saved, kept for a second try: the same time, so it's the same save.
  const [firstSave, setFirstSave] = useState<number | null>(() => resume?.firstSave ?? null);
  const uid = useMe().me.user?.id ?? 1;
  useEffect(() => {
    if (savedToLog.current || phase === "done") { persisted.current = false; return; }
    const log = phase === "log" ? { rating, notes, photos, drinkers, guests, guestMl, brewerDrank, drankMl, drinkerMl, tasteTags, processTags, sliders, roasterNoteScores, dose: logDose, water: logWater, time: logTime, tempC: logTemp, timeline: logTl } : undefined;
    const snap = { opId, uid, firstSave, origin: origin ?? resume?.origin, drink, plan, dose, water, grinderId, grind, bladePick, groundPick, grindSecondary, tempC, inventoryId, waterId, filterPick, basketPick, prepPick, extrasPick, suggestionFrom, trialUndo, trialWaterName, techniqueTip, techniqueTried, pulses, aidenRun, aidenPick, aidenRatio: ratioPick, tempSet, aidenBasis, grindUnitVersion: 3, grindMigrationMarker, planGrindMigrationMarker, timePct, log, own };
    if (startAt) setPref(ACTIVE_KEY, { ...snap, phase, startAt, endAt, shifts, waitFor, pours } satisfies ActiveBrew);
    else setPref(ACTIVE_KEY, { ...snap, phase, notStarted: true, startAt: setupSavedAt.current, endAt: null, shifts: [], waitFor: null, pours: {} } satisfies ActiveBrew);
    persisted.current = true;
  }, [phase, startAt, endAt, shifts, waitFor, pours, drink, plan, dose, water, grinderId, grind, bladePick, groundPick, grindSecondary, tempC, inventoryId, waterId, filterPick, basketPick, prepPick, extrasPick, suggestionFrom, trialUndo, trialWaterName, techniqueTip, techniqueTried, pulses, aidenRun, aidenPick, ratioPick, tempSet, aidenBasis, grindMigrationMarker, planGrindMigrationMarker, timePct,
    rating, notes, photos, drinkers, guests, guestMl, brewerDrank, drankMl, drinkerMl, tasteTags, processTags, sliders, roasterNoteScores, logDose, logWater, logTime, logTemp, logTl, own, firstSave]);

  /** Setup done: show the timer, not running yet — Start begins it when you pour. At a brewer that brews by itself: what to do there. */
  const ready = () => {
    lastIdx.current = null;
    setStartAt(null);
    setEndAt(null);
    setPhase(automatic ? "machine" : "timer");
  };
  /** On to the machine: with the amounts it's set to. `sent`: just now, and exactly what (the recipe may have been changed elsewhere meanwhile). */
  const toAiden = (sent?: Recipe, program?: AidenProfile) => {
    if (!amounts || amounts.blocked) return;
    if (!amounts.exact) setBoth(amounts.dose, amounts.g);
    const a = sent?.aidenProfile;
    setAidenRun(a ? { profile: program ?? a.profile, ready: true, deviceName: a.deviceName ?? null } : runNow());
    setAidenSheet(null);
    setStartAt(null);
    setEndAt(null);
    setPhase("aiden");
  };
  // Sending comes first while the Aiden doesn't have this brew's program: not sent, changed since, or another temperature or pulses here.
  // Without a Fellow account it's offered on the card instead: a profile can be entered on the Aiden by hand.
  const mustSend = !!aidenRecipe && !aidenTheirs && !cold && !setup?.demo && fellow?.connected !== false && !onIt;
  /** The recipe took what's on the Aiden: its amounts too, when its ratio is another one. */
  const takeAiden = (r: Recipe) => { if (!dose || !water || Math.abs(r.waterG / r.doseG - water / dose) > 0.05) setBoth(r.doseG, r.waterG); };
  const [copyAs, setCopyAs] = useState<string | null>(null), [naming, setNaming] = useState(false);
  const sendTap = async () => {
    if (aidenRecipe && program && changesFellows(aidenRecipe, { profile: program, usual: aidenUsual! })) {
      setNaming(true);
      const name = mineName(aidenRecipe.name, await takenNames(recipes));
      setNaming(false);
      if (!askFellowsCopy(name)) return;
      setCopyAs(name);
    }
    setAidenSheet("send");
  };
  // Tapped before the Aiden has answered: a moment for that, so the log says what it runs. Changed or removed there, setup stays and says so.
  const [goOn, setGoOn] = useState(false), goNow = useRef(() => {});
  goNow.current = () => { setGoOn(false); if (!mustSend) toAiden(); else document.querySelector('[data-testid="aiden-setup"]')?.scrollIntoView({ block: "center" }); };
  useEffect(() => {
    if (!goOn) return;
    if (!onAidenNow.checking) return goNow.current();
    const t = setTimeout(() => goNow.current(), 3000);
    return () => clearTimeout(t);
  }, [goOn, onAidenNow.checking]);
  const start = () => {
    if (phase !== "machine") chime.unlock();
    lastIdx.current = 0; // the first step is on screen; the next change chimes
    setStartAt(Date.now());
    setNow(Date.now());
    setEndAt(null);
    setShifts([]);
    setWaitFor(null);
    setPours({});
    if (phase !== "machine") setPhase("timer");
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
    setLogTemp(!aiden ? tempC : aidenRun ? basketTemp(aidenRun.profile, aidenBasket) : null);
    setLogTime(startAt ? Math.round((end - startAt) / 1000) : null);
    setPhase("log");
  };
  /** Log a brew without the timer (a batch brewer, a brew made elsewhere): setup's numbers go straight to the log. */
  const logOnly = () => {
    const timed = phase === "machine" && startAt ? Math.round(((endAt ?? Date.now()) - startAt) / 1000) : null;
    setStartAt(null);
    setEndAt(null);
    setLogDose(dose);
    setLogWater(water);
    // The program the Aiden ran: the one it was sent to the machine with, or, straight from setup, the one setup shows. Its own Cold Brew
    // doesn't say its temperature: one you measured can be added in the log.
    const run = phase === "aiden" ? aidenRun ?? runNow() : asSetUp();
    if (aiden) setAidenRun(run);
    setLogTemp(!aiden ? tempC : run ? basketTemp(run.profile, aidenBasket) : null);
    setLogTime(timed);
    setLogTl(aiden || automatic ? null : plannedTimeline(steps)); // the machine pours: there are no steps to correct
    setPhase("log");
  };
  /** Every way back from the drip machine's screen (its button, the title's, the Back gesture) goes to Brew setup (owner's choice 2026-12-25). */
  const leaveMachine = () => {
    if (startAt && !confirm("Go back? The time will be discarded.")) return;
    setPhase("setup"); setStartAt(null); setEndAt(null);
  };
  /** Leaving the log form for good: a timed brew, or anything typed, is only here. */
  const typed = notes.trim() || rating != null || guests > 0 || drinkers.length > 0 || !brewerDrank || drankMl != null || photos.length > 0
    || tasteTags.length > 0 || processTags.length > 0 || roasterNoteScores.length > 0 || Object.keys(sliders).length > 0;
  const mayDiscard = () => !(startAt || typed) || confirm("Discard this brew? It hasn't been saved.");
  const close = () => {
    // A brew logged without the timer goes back to setup (nothing is lost but the log form).
    if (phase === "log" && !startAt && (!resume || notStarted(resume))) { setPhase("setup"); return; }
    if (phase === "machine") return leaveMachine();
    // The Aiden's screen goes back the same way: its button, the title's and the gesture (owner's choice 2026-12-25).
    if (phase === "aiden") { setPhase("setup"); return; }
    // So does the timer: one Back, to setup, asking first once it runs.
    if (phase === "timer") {
      if (startAt && !confirm("Stop this brew? The timer will be discarded.")) return;
      setPhase("setup"); setStartAt(null); clearActiveBrew();
      return;
    }
    if (phase === "log" && !mayDiscard()) return;
    clearActiveBrew();
    onClose(savedToLog.current);
  };

  /** What the Aiden poured (nothing for its own Cold Brew, which Brewlab doesn't know). A temperature corrected in the log moves them all. */
  const aidenRan = () => {
    const ran = aidenRun?.profile ?? program, g = logWater || aidenWater;
    return ran && logTemp != null && logTemp >= 50 && logTemp <= 99 && Math.abs(logTemp - basketTemp(ran, basketFor(g))) > 0.25 ? shiftProfileTemp(ran, logTemp, basketFor(g)) : ran;
  };
  const aidenSteps = () => { const ran = aidenRan(), g = logWater || aidenWater; return ran ? aidenPours(ran, g, basketFor(g)) : []; };
  const save = async () => {
    if (saving || uploadingPhoto) return;
    setError(null);
    setSaving(true);
    const savedAt = firstSave ?? Date.now();
    setFirstSave(savedAt);
    try {
      // The record as edited on this screen; an older saved brew (no record kept) takes the timer's. A record typed in by hand is
      // only kept when it differs from the plan.
      const rec = shownTl ? { ...shownTl, finishSec: shownTl.entered ? logTime : shownTl.finishSec } : startAt ? timerTimeline(endAt) : null;
      const timeline = rec && (!rec.entered || differsFromPlan(rec)) ? rec : null;
      const body = {
        // When it was made: the timer's finish, or the first Save. A brew saved the next morning stays on its day.
        brewedAt: new Date(endAt ?? savedAt).toISOString(),
        recipeId: plan.recipeId, recipeName: plan.name, brewerId: plan.brewerId, brewerName: plan.brewerName,
        method: aiden && !startAt ? methodFor(logWater || aidenWater) : method, coffee: bag?.name ?? plan.coffee, doseG: logDose, waterG: logWater, tempC: logTemp,
        ...(ground ? { preGround: true, grindSize, grinderId: null, grinderName: null, grindSetting: null, grindSecondary: null }
          : { preGround: false, grinderId: choice.grinderId, grinderName: choice.grinderName, ...(blade ? { grindSetting: null, grindSecondary: null, ...bladeNow } : { grindSetting: grind, grindSecondary: grindSecondary.trim() || null }) }),
        // The steps as brewed; rescaled only when the log's water was changed from what the timer ended with.
        // The steps as planned when there's a record (the water's difference is the last pour's); else rescaled to a changed water.
        photos, steps: aiden && !startAt ? aidenSteps() : timeline || !logWater || (startAt && logWater === timerWater) ? steps : scaleStepTimes(scaleSteps(baseSteps, baseW, logWater), timeScale), inventoryId, rating, notes: notes || null,
        totalTimeSec: logTime, targetSec: target, waterId, waterName: waterId == null ? keptWater : undefined, filters: filtersNow, basket: basketNow, puckPrep: prepPayload(prepNow), accessories: accessoriesPayload(extrasNow), drinkers, guests, guestMl, brewerDrank, drankMl: brewerDrank ? drankMl : null, drinkerMl: pickKeys(drinkerMl, drinkers),
        tasteTags, processTags, sliders, roasterNoteScores, timeline, suggestionFrom, techniqueTried, ...drinkPayload(drink), // Timed by hand (startAt), the Aiden ran nothing.
        ...(aiden && !cold && !startAt ? { aidenProgram: aidenRan() } : {}),
      };
      let b: SavedBrew;
      try { b = await sendBrew(firstSave == null ? { ...body, firstTry: true } : body, opId, uid); }
      catch (e) {
        // Already saved from another window: this stays a first try, so tapping Save again doesn't replace it either.
        if (firstSave == null && e instanceof ApiError && e.status === 409) setFirstSave(null);
        let kept: string | null;
        try { kept = keepForLater(e, uid, opId, body, firstSave == null); } catch (x) { setFirstSave(null); throw x; }
        if (!kept) throw e;
        savedToLog.current = true;
        clearActiveBrew();
        toast(kept);
        return onClose(true);
      }
      savedToLog.current = true;
      clearActiveBrew();
      await reload(["brews", "bags", "water"]);
      const follow = b.followUp && b.followUp.before != null && b.followUp.after != null && b.followUp.changes.length ? b.followUp : null;
      const done = () => { const c = caffeineNow(b); toast(c ? `Brew saved to the log · ${c.text}` : "Brew saved to the log", "ok", { label: "View brew", run: () => { location.hash = `#/brew/log/brew-${b.id}`; } }); onClose(true); };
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


  const trialSetup = (source: Brew, changes: AdviceChange[]) => {
    const to = (kind: AdviceChange["kind"], fallback: number | null) => changes.find((c) => c.kind === kind)?.to ?? fallback;
    const trialWater = to("water", source.waterG) ?? source.waterG;
    const brewed = brewedSteps(source.steps ?? [], source.timeline);
    return {
      dose: to("dose", source.doseG), water: trialWater,
      tempC: to("temp", source.tempC), grind: to("grind", source.grindSetting), blade: bladeValue(source), secondary: source.grindSecondary ?? "",
      waterId: seen(source.waterId, waters), waterName: source.waterName ?? null, filters: changes.find((c) => c.kind === "filter")?.filters ?? source.filters, basket: source.basket ?? null, puckPrep: source.puckPrep ?? null, accessories: source.accessories ?? null,
      own: { steps: trialWater === source.waterG ? brewed : scaleSteps(brewed, source.waterG, trialWater), water: trialWater, targetSec: source.targetSec ?? null },
    };
  };
  /** On an Aiden: the pulses a trial runs with (the ones it suggests, else the earlier brew's). */
  const trialPulses = (source: Brew, changes: AdviceChange[]) => !aidenUsual ? null : changes.find((c) => c.pulses != null)?.pulses ?? (source.aidenProgram ? pulseCount(source.aidenProgram, basketOf(source.waterG, source.method)) : pulsesLogged(source.steps));
  const trialPreview = (source: Brew, changes: AdviceChange[]) => {
    const trial = trialSetup(source, changes);
    const grams = (n: number | null) => n == null ? "—" : `${fmtG(n)} g`;
    const temperature = (n: number | null) => n == null ? "—" : temp.fmt(n);
    const times = (n: number | null) => n == null ? "—" : fmtTarget(n);
    const setup = [
      ["Coffee", grams(dose), grams(trial.dose)],
      [waterLabel, grams(water), grams(trial.water)],
      ["Temperature", temperature(shownTemp), temperature(trial.tempC)],
      ...(ground || source.preGround ? [] : [["Grind", grindSaid, blade ? bladeWords(trial.blade)?.toLowerCase() ?? "" : fmtGrind(trial.grind, grinder)],
        ["Secondary grind", grindSecondary || "—", trial.secondary || "—"]]),
      ["Water recipe", waterRec?.name ?? keptWater ?? "—", trial.waterName ?? "—"],
      ...(trial.filters == null ? [] : [["Filter", filtersWords(filtersNow) ?? "—", filtersWords(trial.filters)!]]),
      ["Target time", times(target), times(trial.own.targetSec)],
    ].flatMap(([label, before, after]) => before !== after ? [`${label}: ${before} → ${after}`] : []);
    const to = trialPulses(source, changes);
    if (aiden) { const now = aidenBase ? pulses ?? pulseCount(aidenBase, aidenBasket) : null; if (to != null && to !== now) setup.push(`Pulses: ${now ?? "—"} → ${to}`); }
    else if (JSON.stringify(steps) !== JSON.stringify(trial.own.steps))
      setup.push(trial.own.steps.length ? "Use the previous brew’s recorded pours and timing." : "Clear the current pour steps.");
    if (timePct != null) setup.push("Turn off dose-based timing for this brew.");
    return setup;
  };
  const applySuggestion = (sg: Suggestion, changes: AdviceChange[], source: Brew) => {
    const trial = trialSetup(source, changes);
    setTrialUndo({ dose, water, ratio: held.ratio, tempC, typedGrind, bladePick, grindSecondary, waterId, filterPick, timePct, own, pulses, aidenRatio: ratioPick, aidenPick, tempSet, aidenBasis });
    setAidenBasis(source.aidenProgram ?? null);
    setPulses(trialPulses(source, changes));
    if (aiden && trial.dose && trial.water) {
      const at = onDial(trial.dose, trial.water);
      setBoth(at.doseG, at.waterG);
      setAidenPick(basketOf(at.waterG, source.method));
      setRatioPick(!aidenUsual ? null : changes.some((c) => c.kind === "dose" || c.kind === "water") ? aidenRatio(at.waterG / at.doseG) : source.aidenProgram?.ratio ?? ratioRan(source, aidenUsual));
      setAidenMoved(false);
    } else setBoth(trial.dose, trial.water);
    setTempC(trial.tempC); setTempSet(true);
    if (!ground && !source.preGround) { setTypedGrind({ value: trial.grind }); setBladePick(blade ? trial.blade : null); setGrindSecondary(trial.secondary); }
    setWaterId(trial.waterId);
    setTrialWaterName(trial.waterName);
    // A trial changes one thing: the paper stays the earlier cup's, unless it's the trial.
    if (trial.filters != null) setFilterPick(trial.filters);
    setTimePct(null);
    setOwn(trial.own);
    setSuggestionFrom(sg.brewId);
    setTechniqueTip(changes.find((c) => c.kind === "technique" && c.pulses == null)?.text ?? null);
    setTechniqueTried(false);
  };
  const undoTrial = () => {
    if (!trialUndo) return;
    setBoth(trialUndo.dose, trialUndo.water, trialUndo.ratio);
    setTempC(trialUndo.tempC); setTempSet(trialUndo.tempSet ?? false); setAidenBasis(trialUndo.aidenBasis ?? null);
    setTypedGrind(trialUndo.typedGrind);
    setBladePick(trialUndo.bladePick ?? null);
    setGrindSecondary(trialUndo.grindSecondary);
    setWaterId(trialUndo.waterId);
    setFilterPick(trialUndo.filterPick);
    setTrialWaterName(undefined);
    setTimePct(trialUndo.timePct);
    setOwn(trialUndo.own ?? null);
    setPulses(trialUndo.pulses ?? null);
    setRatioPick(trialUndo.aidenRatio ?? null);
    setAidenPick(trialUndo.aidenPick ?? null);
    setSuggestionFrom(null);
    setTechniqueTip(null);
    setTechniqueTried(false);
    setTrialUndo(null);
  };
  const waterPicker = (id: string) => (
    <WaterSelect id={id} value={waterId} onChange={(id) => { setWaterId(id); setTrialWaterName(undefined); }} keptName={keptWater} />
  );
  // With another filter than the recipe's: how long your own brews of it took with each (said, never a setting changed).
  const filterTime = plan.recipeId == null || plan.filters == null || filtersNow == null ? null : filterTimeLine(brews.filter((b) => b.mine !== false && b.recipeId === plan.recipeId).map((b) => ({ ...b, method: methodOf(b, gear) })),
    { recipeId: plan.recipeId, brewerId: plan.brewerId, grinderId: ground ? null : choice.grinderId, method, doseG: dose, grindSetting: ground || blade ? null : grind, preGround: ground, ...(ground ? { grindSize } : blade ? bladeNow : {}), filters: filtersNow }, plan.filters, grinder);
  const filterPicker = (id: string) => (
    <FilterSelect id={id} value={filtersNow} onChange={setFilterPick} brewerId={plan.brewerId} basket={basketNow} method={method} note={[filterNote(filtersNow, filterStart, plan.filters, { filters: allFilters, at: settings.filterLow }), filterTime].filter(Boolean).join(" ") || null} />
  );
  // Another coffee says for itself whether it's ground.
  const pickBag = (id: number | null) => { setInventoryId(id); setGroundPick(null); setRoasterNoteScores([]); };
  const setAidenAmounts = (d: number | null, w: number, k: AidenBasket, r: number) => { setAidenMoved(false); if (k !== aidenBasket && otherBasketOnly(filterPick, allFilters, gear.find((g) => g.id === plan.brewerId) ?? null, BASKET_METHOD[k])) setFilterPick(undefined); setAidenPick(k); setRatioPick(r); setBoth(d, w); };
  /** Another basket: a filter picked here that only goes in the last one stays behind. */
  const pickBasket = (v: BasketUsed) => { setBasketPick(v); if (otherBasketOnly(filterPick, allFilters, gear.find((g) => g.id === plan.brewerId) ?? null, method, v)) setFilterPick(undefined); };
  /** The first groups, as in every brew form: what's brewed, on what; then the filters. */
  const headGroup = (idPrefix: string) => (
    <><div className="group" data-testid={`${idPrefix}-head`}>
      <div className="field static-row"><span className="label">Recipe</span><span className="muted">{plan.name}</span></div>
      <div className="field static-row"><span className="label">Brewer</span><span className="muted">{plan.brewerName ?? "None"}</span></div>
      {idPrefix === "sd" && aiden && water && !cold ? <AidenBasketPick recipe={{ waterG: aidenWater, ratio: aidenSet, basket: aidenBasket }} onChange={setAidenAmounts} idPrefix="sd" brewerId={plan.brewerId} used={basketNow} onBasket={pickBasket} /> : null}
      {!aiden && <BasketSelect id={`${idPrefix}-basket`} value={basketNow} onChange={pickBasket} brewerId={plan.brewerId} />}
    </div>
    {filterPicker(`${idPrefix}-filter`)}</>
  );
  /** The coffee's group: the coffee, how it comes, and the water. */
  const coffeeGroup = (idPrefix: string) => (
    <div className="group">
      {bagPicker(`${idPrefix}-bag`)}
      <GroundFields idPrefix={idPrefix} bag={bag} value={beans} method={method} onChange={(v) => setGroundPick(beansChange(v, beans, itsBeans))} />
      {(waters.length > 0 || plan.waterName) && waterPicker(`${idPrefix}-waterrec`)}
    </div>
  );
  const bagPicker = (id: string) => (
    <Field label="Coffee" htmlFor={id}>
      <select id={id} value={inventoryId ?? ""} onChange={(e) => {
        pickBag(e.target.value ? Number(e.target.value) : null);
      }}>
        <option value="">None{plan.coffee ? ` (${plan.coffee})` : ""}</option>
        {bags.filter((b) => b.status !== "finished" || b.id === inventoryId).map((b) => (
          <option key={b.id} value={b.id}>{b.name}{b.roaster ? ` — ${b.roaster}` : ""}{decafBadge(b) ? ` · ${decafBadge(b)}` : ""}{b.remainingG != null ? ` · ${Math.max(0, b.remainingG)} g left` : ""}</option>
        ))}
      </select>
    </Field>
  );

  const grindField = (id: string, hint?: string) => (
    <Field label={`Grind setting${grinder?.units ? ` (${grinder.units})` : ""}`} htmlFor={id} hint={hint}>
      <GrindInput id={id} grinder={grinder} value={grind} onChange={(n) => setTypedGrind({ value: n })} />
    </Field>
  );

  const title = phase === "setup" ? "Brew setup" : phase === "timer" ? plan.name : phase === "aiden" ? "Brew on the Aiden" : phase === "machine" ? "At the machine" : phase === "done" ? "For next time" : "Save to Brew Log";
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
            {aiden && mustSend
              ? <button className="primary grow" disabled={!valid || !!amounts?.blocked || naming} aria-describedby={amounts?.blocked ? "sd-aiden-amounts" : undefined} data-testid="aiden-setup-send" onClick={sendTap}>{naming ? "Checking your Aiden…" : aidenRecipe?.aidenProfile?.deviceProfileId && !fellowsOwn(aidenRecipe.aidenProfile) && onAidenNow.state !== "gone" ? "Update on Aiden" : "Send to Aiden"}</button>
              : <button className="primary grow" disabled={!valid || !!amounts?.blocked || goOn} aria-describedby={amounts?.blocked ? "sd-aiden-amounts" : undefined} onClick={aiden ? () => (onAidenNow.checking ? setGoOn(true) : toAiden()) : () => ready()}>{goOn ? "Checking your Aiden…" : "Ready to brew"}</button>}
          </div>
        ) : phase === "aiden" ? (
          <div className="row">
            <button className="primary grow" onClick={logOnly} data-testid="aiden-log">Log brew</button>
          </div>
        ) : phase === "machine" ? (
          <div className="row">
            <button className="primary grow" onClick={logOnly} data-testid="machine-log">Log brew</button>
          </div>
        ) : phase === "timer" ? (
          <div className="row">
            <button className="icon-btn" aria-pressed={sound} aria-label={sound ? "Mute step chime" : "Unmute step chime"} onClick={() => { chime.unlock(); if (!sound) chime.play(); setSound(!sound); }}><BellIcon off={!sound} /></button>
            {startAt ? (
              <button className="primary grow" onClick={finish}>Finish</button>
            ) : (
              <button className="primary grow" disabled={timingTooLong} onClick={start}>Start timer</button>
            )}
          </div>
        ) : phase === "done" ? (
          <button className="primary block" onClick={() => onClose(true)} data-testid="advice-done">Done</button>
        ) : (
          <div className="row">
            <button onClick={() => { if (!mayDiscard()) return; clearActiveBrew(); onClose(); }}>Discard</button>
            <button className="primary grow" disabled={saving || uploadingPhoto || (!brewerDrank && !drinkers.length && !guests)} onClick={save}>{saving ? "Saving…" : "Save brew"}</button>
          </div>
        )
      }
    >
      {phase === "setup" && (
        <div className="stack grouped">
          {(!resume || notStarted(resume)) && <NextTimeBanner sourceBrewId={plan.sourceBrewId} recipeId={plan.recipeId} inventoryId={inventoryId} grinderId={ground ? null : choice.grinderId} brewerId={plan.brewerId} method={method} appliedId={suggestionFrom} preview={trialPreview} onApply={applySuggestion}
            onPickBag={pickBag} />}
          {trialUndo && <div className="note row wrap" data-testid="trial-applied">
            <span className="small">{techniqueTip ? "Trial applied. Confirm the technique after brewing." : "Trial applied to this brew."}</span>
            <button type="button" className="link" onClick={undoTrial}>Undo trial</button>
          </div>}
          {headGroup("sd")}
          {coffeeGroup("sd")}
          {lowCoffee && <div className="note" role="status">Only {Math.max(0, bag!.remainingG!)} g left in this bag — less than the {dose} g dose.</div>}
          {!ground && <div className="group">
          <GrinderSwitcher recipe={plan} value={grinderId} onChange={setGrinderId} idPrefix="sd" withSetting onEditGrinder={onEditGrinder} />
          {blade ? <BladeFields idPrefix="sd" value={bladeNow} onChange={setBladePick} grinderId={choice.grinderId} method={method} doseG={dose} from={choice.grindTimeSec != null ? { grindTimeSec: choice.grindTimeSec, doseG: plan.doseG } : null} /> : grindField("sd-grind")}
          {!blade && (grinder?.grindRanges?.secondaryLabel || grindSecondary) && <Field label={`${grinder?.grindRanges?.secondaryLabel || "Secondary grind setting"} (optional)`} htmlFor="sd-grind-secondary" info="This separate adjustment is recorded but not included in conversions."><input id="sd-grind-secondary" maxLength={100} value={grindSecondary} onChange={(e) => setGrindSecondary(e.target.value)} /></Field>}
          {otherBasket && !blade && <div className="note" role="status" data-testid="aiden-grind-note">This brew uses the {BASKETS[aidenBasket].toLowerCase()} basket, and this recipe's grind is for {planMethod === "pourover" || planMethod === "batch" ? "the other one" : METHOD_LABELS[planMethod].toLowerCase()}. {basketGrind != null && !typedGrind
            ? <>{fmtGrind(suggested, grinder)} is a starting point: the same place in the grinder's range for {METHOD_LABELS[method].toLowerCase()} (the recipe says {fmtGrind(choice.setting, grinder)}).</>
            : `Check the setting: it needs to be ${aidenBasket === "batch" ? "coarser" : "finer"} than the recipe's.`}</div>}
          {nudge && !typedGrind && !otherBasket && choice.setting != null && (
            <div className="hint" role="status" data-testid="grind-nudge">
              {[
                roastAdj && bagRoast && `${bagRoast.label} roast ${roastAdj.assumed ? `(recipes count as ${roastAdj.from.label.toLowerCase()} unless set)` : `for a ${roastAdj.from.label.toLowerCase()} recipe`}, so ${roastAdj.move > 0 ? "coarser" : "finer"}`,
                doseMove && `${dose! > plan.doseG ? "bigger" : "smaller"} dose than the recipe's ${fmtG(plan.doseG)} g, so ${doseMove > 0 ? "coarser" : "finer"}`,
              ].filter(Boolean).join("; ").replace(/^./, (c) => c.toUpperCase())}
              : {fmtGrind(nudge.dial, grinder)} instead of {fmtGrind(choice.setting, grinder)}.{" "}
              <button type="button" className="link" onClick={() => setTypedGrind({ value: choice.setting })}>Use {fmtGrind(choice.setting, grinder)}</button><Info about="the suggested grind"><p>Recipe baseline: {fmtGrind(choice.setting, grinder)}
                {doseMove !== 0 && ` · Dose (${plan.doseG} g → ${dose} g): ${moveWords(doseMove)}`}
                {roastAdj && ` · Roast (${roastAdj.from.label} → ${bagRoast?.label}): ${moveWords(roastAdj.move)}`}
                {` · Together, rounded to the dial: ${fmtGrindMove(effectiveRanges(grinder!)?.direction === "finer-up" ? -nudge.delta : nudge.delta, grinder)}`}</p><p>Estimated starting point; refine it for taste, extraction and drawdown.</p><ContactAssumedNote grinder={grinder} /></Info>
              {grinder && rangeFor(grinder, method) && (dialToValue(grinder, nudge.dial) < rangeFor(grinder, method)!.low || dialToValue(grinder, nudge.dial) > rangeFor(grinder, method)!.high) && <p>Outside the suggested brewing range; adjust to taste.</p>}
            </div>
          )}
          {/* A dose or roast change that rounded to no move: with the contact point assumed, the move may be sized wrong. */}
          {!nudge && !typedGrind && (doseMove !== 0 || Boolean(roastAdj?.move)) && <ContactAssumedNote grinder={grinder} />}
          {!blade && typedGrind && suggested != null && <div className="hint">{suggested != null && <button type="button" className="link" onClick={() => setTypedGrind(null)}>Restore automatic recommendation ({fmtGrind(suggested, grinder)})</button>}</div>}
          </div>}
          <div className="group">
            {aiden && water ? <>
              {aidenMoved && <p className="note" role="status" data-testid="aiden-water-note">Your Aiden can't be set to {fmtG(plan.doseG)} g of coffee with {fmtG(plan.waterG)} g of water, so this brew starts from the closest it can.</p>}
              <AidenAmountFields recipe={{ waterG: aidenWater, doseG: dose, ratio: aidenSet, basket: aidenBasket }} cold={cold} weighed idPrefix="sd" brewerId={plan.brewerId} used={basketNow} onChange={setAidenAmounts} />
            </> : <RatioFields held={held} idPrefix="sd" method={planMethod} waterLabel={waterLabel} />}
            <BasketNote basket={basketNow} doseG={dose} />
          {!(aiden && cold) && (!automatic || plan.tempC != null || tempC != null) && <Field label="Water temperature" htmlFor="sd-temp" hint={program && askedTemp != null && !onIt ? "Sent to the Aiden for this brew: see the Fellow Aiden card." : undefined}><TempInput id="sd-temp" value={shownTemp} onChange={(c) => { setTempC(c); setTempSet(true); }} /></Field>}
          {target != null && <div className="field static-row" data-testid="sd-target"><span className="label">Target time</span><span className="muted">{fmtTarget(target)}{timeScale !== 1 ? <span className="small"> · Adjusted for dose</span> : null}</span></div>}
          </div>
          {aiden && <AidenSetupCard recipe={aidenRecipe} theirs={aidenTheirs} cold={cold} basket={aidenBasket} program={program} onIt={onIt} asks={aidenAsks} blocked={!valid || !!amounts?.blocked || naming} connected={fellow?.connected !== false && !setup?.demo}
            now={onAidenNow} onTake={takeAiden}
            onSend={sendTap} onSkip={() => toAiden()} />}
          {!aiden && !automatic && timingTooLong && <div className="note" role="alert">Adjusted step times exceed the supported limit. Reduce the timing percentage before starting.</div>}
          {!aiden && !automatic && timedSteps && dose !== plan.doseG && (
            <div className="group">
              <Field label="Timing per 2× dose" htmlFor="sd-timing" info="Step times grow by this much for each doubling of the recipe's dose and shrink the same way for each halving. Empty or 0 = recipe times. The default is in Settings → Brewing → Timing for a different dose.">
                <UnitInput unit="%" id="sd-timing" value={timePct} onChange={setTimePct} min={0} max={100} decimals={1} />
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
          <DrinkFields idPrefix="sd" method={method} value={drink} onChange={setDrink} />
          <AccessoryFields idPrefix="sd" value={extrasNow} onChange={setExtrasPick} />
          <PrepFields idPrefix="sd" method={method} value={prepNow} onChange={setPrepPick} />
          {!aiden && !automatic && scaledTextWarning && <div className="note" role="status">Pour targets were scaled. Review quantities in the written step instructions; their text does not change automatically. <button type="button" className="link" onClick={() => setScaledTextWarning(false)}>Dismiss</button></div>}
          {!aiden && !automatic && incompleteWaterTarget(steps, water) && <div className="note" role="status">The last water target is below the total water. Check whether the remaining water is described in the instructions.</div>}
          {!aiden && !automatic && <section className="card">
            <h3 className="eyebrow">Steps</h3>
            <StepList steps={steps}
              onEdit={(i) => setStepEdit({ index: i, step: steps[i] })}
              onRemove={(i) => commitSteps(steps.filter((_, j) => j !== i))}
              removable={removable}
              onAdd={() => setStepEdit({ index: null, step: { label: "", detail: null, targetWaterG: water, atSec: (steps.at(-1)?.atSec ?? 0) + 30 } })} />
            {own && <button type="button" className="link small" data-testid="steps-reset" onClick={() => setOwn(null)}>Use the recipe's steps</button>}
          </section>}
          {history.length > 0 && (
            <section className="card" aria-label="Dial-in history" data-testid="dialin">
              <h3 className="eyebrow">Last time{bag ? ` with ${bag.name}` : ""}</h3>
              <ul className="plain small brew-history">
                {history.map((b) => (
                  <li key={b.id}>
                    <time dateTime={b.brewedAt}>{fmtDate(b.brewedAt)}</time>
                    <div>
                      {[
                        `${fmtG(b.doseG)} g / ${fmtG(b.waterG)} g`,
                        (b.preGround || b.grindSetting != null || bladeWords(b)) && grindLabel(b, gear),
                        b.tempC != null && temp.fmt(b.tempC),
                        b.totalTimeSec != null && fmtTime(b.totalTimeSec),
                        b.rating != null && `${fmtRating(b.rating)}★`,
                      ].filter(Boolean).join(" · ")}
                      {inventoryId != null && b.recipeName && <div className="muted">{b.recipeName}</div>}
                      {b.notes && <div className="muted">“{b.notes}”</div>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {canAsk && <button type="button" className="link small" data-testid="ask-setup" onClick={() => askAssistant({ kind: "setup", label: `Brew setup: ${plan.name}`, setup: { recipeId: plan.recipeId ?? null, filters: filtersNow, basket: basketNow, puckPrep: prepPayload(prepNow), accessories: accessoriesPayload(extrasNow), bagId: inventoryId, grinderId: ground ? null : choice.grinderId ?? null, preGround: ground, doseG: dose, waterG: water, tempC: aiden && cold ? null : shownTemp, grindSetting: ground ? null : grind, ...(blade ? bladeNow : {}), ...(aiden && !cold ? { aidenBasket, aidenRatio: aidenSet, aidenPulses: pulses ?? (aidenBasis ? pulseCount(aidenBasis, aidenBasket) : null) } : {}), ...drinkPayload(drink) } })}>Ask the assistant about this brew</button>}
        </div>
      )}

      {phase === "aiden" && (
        <AidenBrewScreen run={aidenRun ?? runNow()} cold={cold} basket={aidenBasket} brewerId={plan.brewerId} used={basketNow} name={plan.name} onResend={aidenRecipe && !aidenTheirs && fellow?.connected ? () => setAidenSheet("again") : undefined}
          dose={dose ?? 0} water={water ?? 0} grind={grindSaid} blade={bladeDo} grinderName={choice.grinderName} ground={ground} filter={filtersWords(filtersNow)} />
      )}

      {phase === "machine" && (
        <MachineBrewScreen brewer={plan.brewerName ?? "the brewer"} dose={dose ?? 0} water={water ?? 0} grind={grindSaid} blade={bladeDo} grinderName={choice.grinderName} grindSecondary={grindSecondary} tempC={tempC}
          steps={steps} ground={ground} bag={bag?.name ?? null} waterName={waterRec?.name ?? null} filter={filtersNow?.length === 0 ? "" : filtersWords(filtersNow)} target={target} margin={margin} elapsed={startAt ? elapsed : null} stopped={!!endAt}
          onStart={start} onStop={() => { const t = Date.now(); setNow(t); setEndAt(t); }} onClear={() => { setStartAt(null); setEndAt(null); }} />
      )}

      {phase === "timer" && (
        <div className="timer">
          {timingTooLong && <div className="note" role="alert">Step times exceed the supported limit. Go back and reduce the timing adjustment before starting.</div>}
          {resume && startAt && <div className="hint">Resumed — the timer kept running while the app was closed.</div>}
          {!startAt && <div className="hint" data-testid="timer-ready"><strong>Start timer</strong> when you start {method === "espresso" ? "the shot" : "pouring"}.</div>}
          <div className="timer-clock">
            <div className="clock" data-testid="clock">{fmtTime(elapsed)}</div>
            {target != null && <TargetNow className="timer-target" testId="timer-target" target={target} at={againstTarget(elapsed, target, margin)} started={Boolean(startAt)} />}
          </div>
          {(concurrent.length > 0 || next) && <div className="now-step">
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
            {next && <div className="progress" role="progressbar" aria-label="This step" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(stepProgress * 100)}>
              <span style={{ width: `${stepProgress * 100}%` }} />
            </div>}
          </div>}
          {!startAt && prepPayload(prepNow) ? (
            <div className="next-step prep-first" data-testid="timer-prep"><span className="muted small">Before the shot</span><PrepLines prep={prepNow} /></div>
          ) : next ? (
            <div className={`next-step${holding ? " holding" : ""}`} data-testid="next-step">
              {holding ? (
                <>
                  <div className="next-count" data-testid="wait-count">+{fmtTime(elapsed - nextAt)}</div>
                  <div>Waiting — tap <strong>Next step now</strong> for <strong>{next.label}</strong>{nextPours ? ` → ${fmtG(next.targetWaterG!)} g` : ""}</div>
                </>
              ) : (
                <>
                  <div className="next-count">{fmtTime(nextAt - elapsed)}</div>
                  <div>{waitFor != null ? "then wait for " : "until "}<strong>{next.label}</strong>{nextPours ? ` → ${fmtG(next.targetWaterG!)} g` : ""}</div>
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
            <div className="next-step done"><div>Tap <strong>Finish</strong> when {method === "espresso" ? "you stop the shot" : "drained"}.</div></div>
          )}
          <ul className="plain timer-summary">
            {ground ? <li>{preGroundWords({ preGround: true, grindSize })}</li> : <li>{bladeDo ? "Grind" : `Grind ${grindSaid || "—"}`}{grindSecondary && ` · secondary: ${grindSecondary}`}{choice.grinderName && ` on ${choice.grinderName}`}{bladeDo && ` ${bladeDo}`}</li>}
            {tempC != null && <li>{temp.fmt(tempC)}</li>}
            <li>{dose} g coffee / {water != null ? fmtG(water) : "—"} g {waterLabel.toLowerCase()}</li>
            {bag && <li>{bag.name}</li>}
            {waterRec && <li>{waterRec.name}</li>}
            {basketNow && <li data-testid="timer-basket">{basketWords(basketNow)}</li>}
            {filtersNow && <li data-testid="timer-filter">{filtersWords(filtersNow)}</li>}
            {drinkWords(drinkPayload(drink)) && <li data-testid="timer-drink">{drinkWords(drinkPayload(drink))}</li>}
          </ul>
          <StepList steps={steps} active={currentIdx} times={times} poured={pours} follow />
        </div>
      )}

      {phase === "done" && saved && (
        <div className="stack" data-testid="after-brew">
          <p className="ok-note small" role="status">Saved to your Brew Log.</p>
          {(() => { const c = caffeineNow(saved.brew); return c && <p className={c.over ? "warn small" : "muted small"} data-testid="after-brew-caffeine">{c.text}</p>; })()}
          {saved.followUp && <FollowUpCard f={saved.followUp} brew={saved.brew} onDone={() => setSaved({ ...saved, followUp: null })} />}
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
          {headGroup("lg")}
          {coffeeGroup("lg")}
          {!ground && <div className="group">
            <GrinderSwitcher recipe={plan} value={grinderId} onChange={setGrinderId} idPrefix="lg" withSetting />
            {blade && <BladeFields idPrefix="lg" value={bladeNow} onChange={setBladePick} grinderId={choice.grinderId} method={method} doseG={logDose} />}
            {!blade && grindField("lg-grind")}
            {!blade && (grinder?.grindRanges?.secondaryLabel || grindSecondary) && <Field label={`${grinder?.grindRanges?.secondaryLabel || "Secondary grind setting"} (optional)`} htmlFor="lg-grind-secondary"><input id="lg-grind-secondary" maxLength={100} value={grindSecondary} onChange={(e) => setGrindSecondary(e.target.value)} /></Field>}
          </div>}
          <div className="group">
            <div className="cols cols-2">
            <Field label="Coffee (g)" htmlFor="lg-dose">
              <NumInput id="lg-dose" value={logDose} onChange={setLogDose} min={limits?.doseG.min} max={limits?.doseG.max} decimals={1} />
            </Field>
            <WaterInput id="lg-water" label={waterLabel} grams={logWater} onChange={setLogWater} />
            </div>
            {/* What was brewed: each amount is corrected on its own, so the ratio only says what they make. */}
            {!!logDose && !!logWater && <div className="field static-row" data-testid="lg-ratio"><span className="label">Ratio</span><span className="muted">{fmtRatio(ratioOf(logDose, logWater))}</span></div>}
            <Field label="Water temperature" htmlFor="lg-temp">
              <TempInput id="lg-temp" value={logTemp} onChange={setLogTemp} />
            </Field>
            <Field label="Total time" htmlFor="lg-time">
              <TimeInput id="lg-time" value={logTime} onChange={setLogTime} min={0} max={limits?.totalTimeSec.max} />
            </Field>
            {target != null && logTime != null && <p className="muted small hint" data-testid="lg-target">{fmtTime(logTime)}: {targetWords(logTime, target, margin)}</p>}
          </div>
          <DrinkFields idPrefix="lg" method={method} value={drink} onChange={setDrink} />
          <AccessoryFields idPrefix="lg" value={extrasNow} onChange={setExtrasPick} />
          <PrepFields idPrefix="lg" method={method} value={prepNow} onChange={setPrepPick} />
          {shownTl && logTl && (
            <StepRecordFields idPrefix="lg" steps={steps} timeline={shownTl} entered={!!logTl.entered}
              onStart={(i, sec) => setLogTl(setStepStart(logTl, i, sec))}
              onGrams={(i, g) => { const r = setStepGrams(shownTl, i, g, logWater); setLogTl(r.timeline); if (r.water !== logWater) setLogWater(r.water); }} />
          )}
          {techniqueTip && <div className="card stack"><p>{techniqueTip}</p>
            <label className="check"><Switch checked={techniqueTried} onChange={(v) => setTechniqueTried(v)} />I tried this technique</label>
          </div>}
          <WhoDrank value={drinkers} onChange={setDrinkers} self={brewerDrank} onSelf={setBrewerDrank} guests={guests} onGuests={(n) => { setGuests(n); if (!n) setGuestMl(null); }} />
          <DrankAmounts idPrefix="lg" brew={{ waterG: logWater, doseG: logDose, method }} self={brewerDrank} mine={drankMl} onMine={setDrankMl} drinkers={drinkers} theirs={drinkerMl} onTheirs={setDrinkerMl} guests={guests} guestMl={guestMl} onGuestMl={setGuestMl} />
          <div className="group">
          {brewerDrank && <Field label={drinkers.length ? "Your rating" : "Rating"}><Stars value={rating} onChange={setRating} /></Field>}
          {brewerDrank && <>
            <SliderFields idPrefix="lg" value={sliders} onChange={setSliders} />
            <RoasterNoteFields notes={bag?.tastingNotes ?? []} scores={roasterNoteScores} onChange={setRoasterNoteScores} />
          </>}
          <BrewTagFields idPrefix="lg" taste={tasteTags} onTaste={setTasteTags} process={processTags} onProcess={setProcessTags} bagNotes={bag?.tastingNotes ?? []} showTaste={brewerDrank} />
          <Field label="Notes" htmlFor="lg-notes"><textarea id="lg-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
          <BrewPhotoFields id="lg-photos" photos={photos} onChange={setPhotos} onProcessing={setUploadingPhoto} disabled={saving || uploadingPhoto} />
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
    {phase === "setup" && !aidenSheet && looksAtAiden(aidenRecipe, aidenBrewers) && <AidenKeep recipe={aidenRecipe} now={onAidenNow} onTake={takeAiden} />}
    {aidenSheet && aidenRecipe && <AidenSendSheet recipe={aidenRecipe} auto seen={onAidenNow.state === "gone" ? null : onAidenNow.there} onClose={() => setAidenSheet(null)} onSent={toAiden} copyAs={copyAs} onCopied={(r) => setCopied({ recipeId: r.id, name: r.name })}
      run={program && { profile: aidenSheet === "again" && aidenRun ? aidenRun.profile : program, usual: aidenUsual!, basket: aidenBasket }} />}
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


const fmtDiff = (d: number) => `${d > 0 ? "+" : "−"}${fmtG(Math.abs(d))} g`;

/**
 * The step's weight with − / + either side, for recording an over- or under-pour: one tap moves it `stepG` grams (Settings →
 * Brewing), holding repeats. Later steps keep their targets. Shows the planned weight while it differs.
 */
function PourAdjust({ target, poured, stepG, label, testId, onStep }: { target: number; poured?: number; stepG: number; label: string; testId?: string; onStep: (d: number) => void }) {
  const value = poured ?? target;
  const btn = (d: number, sign: string, name: string) => (
    <HoldButton label={`${name} ${fmtG(stepG)} g`} testId={d < 0 ? "pour-less" : "pour-more"} disabled={d < 0 && value <= 0} onStep={() => onStep(d)}>{sign}</HoldButton>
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
            <Field label="Pour to" htmlFor="sd-step-g"><UnitInput unit="g" id="sd-step-g" value={grams} onChange={setGrams} min={0} max={limits?.targetWaterG.max} decimals={1} readOnly={locked} /></Field>
            <Field label="Start" htmlFor="sd-step-at"><TimeInput id="sd-step-at" value={at} onChange={setAt} min={0} max={limits?.atSec.max} /></Field>
          </div>
        </div>
        {lastPour && <p className="hint" data-testid="step-last-pour">{locked ? "This is the last pour, which is the brew's water, and the water is locked. Unlock it to change these grams." : "This is the last pour: its grams are the brew's water, so changing them changes the water."}</p>}
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}

/** Today's estimated caffeine, this brew included, against the person's daily limit (days in the server's time zone, like Insights). */
function caffeineToday(saved: Brew, log: (Brew | { id?: undefined; brewedAt: string; caffeineMg: number })[], timeZone: string | undefined, limitMg: number): { text: string; over: boolean } | null {
  if (!(caffeineShareMg(saved) > 0)) return null; // made for others: none of it was yours
  const dateOf = calendarDateForZone(timeZone);
  const today = dayKey(dateOf(saved.brewedAt));
  const total = caffeineShareMg(saved) + log.filter((x) => x.id !== saved.id && dayKey(dateOf(x.brewedAt)) === today)
    .reduce((sum, x) => sum + caffeineShareMg(x), 0);
  if (!(total > 0)) return null;
  const over = total > limitMg;
  return { over, text: `About ${Math.round(total).toLocaleString()} mg of caffeine ${today === dayKey(dateOf(new Date().toISOString())) ? "today" : "that day"}, ${over ? "over your" : "your limit is"} ${limitMg.toLocaleString()} mg${over ? " limit" : ""}.` };
}
