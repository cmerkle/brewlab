import { Icon, NAV_ICONS } from "./icons";
import { DEFAULT_CURRENCY, currencyCode, currencyDecimals, fmtMoney, priceFromWords, type PriceFrom } from "../shared/money";
import { DEFAULT_BREW_NEXT, type BrewNextSettings } from "../shared/brewnext";
import { DEFAULT_AIDEN_WATER, type AidenWater } from "../shared/aidenwater";
import { DEFAULT_GEAR_CARE, type CareItem, type CareTask, type GearCareSettings } from "../shared/care";
import { fractionOf, contactAssumed, DEFAULT_DOSE_NUDGE, DEFAULT_ROAST_NUDGE, type DoseNudge, type RoastNudge } from "../shared/grind";
import { useMe } from "./Auth";
import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type { RestOverrides, RoastLevelDef } from "../shared/stash";
import { emptyPrefs, type Prefs } from "../shared/prefs";
import { DEFAULT_BREW_ADVICE, type BrewAdviceSettings } from "../shared/suggest";
import { api, type Bag, type Brew, type Gear, type Limits, type Recipe, type WaterRecipe, type CoffeeFilter } from "./api";
import { DEFAULT_CAFFEINE_LIMIT_MG, DEFAULT_LARGE_BREW_G } from "../shared/caffeine";
import { G_PER_OZ, DEFAULT_TIME_NUDGE, DEFAULT_POUR_STEP_G, type TimeNudge } from "../shared/brew";
import { DEFAULT_FILTER_LOW } from "../shared/coffeefilter";
import { DEFAULT_TARGET_MARGIN_PCT } from "../shared/target";
import { clockDigits, digitsToSec, fmtClock, fmtDigits, parseClock } from "../shared/clock";
export { fmtClock, parseClock };
import { DEFAULT_FRESHNESS, type FreshnessSettings } from "../shared/coffee";
import { fmtElevation, inUnit, fromUnit, MAX_ELEVATION_M, type Elevation, type ElevationUnit } from "../shared/elevation";
import { withElevationBands } from "../shared/composition";
import { tagMatches, suggestMatches, type Suggestion } from "../shared/filters";
import { DEFAULT_APPEARANCE, palette, themeVars, type Appearance } from "../shared/theme";

/* ------------------------------ App data ------------------------------ */

/* ------------------------------ Preferences (per device) ------------------------------ */

export function getPref<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`brewlab.${key}`);
    return v == null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
export function setPref(key: string, value: unknown) {
  try {
    localStorage.setItem(`brewlab.${key}`, JSON.stringify(value));
  } catch {
    /* private mode / storage blocked — preference just isn't remembered */
  }
}
/** useState that persists to localStorage. */
/** Colour theme, per device (dark unless picked otherwise). index.html applies it before the first paint. */
export type Theme = "dark" | "light";
export function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  paintTheme();
}

// Printing (Print / Save as PDF) uses the light colours: browsers leave backgrounds out by default, and dark-theme text
// would print light on white. The device's own choice comes back after printing.
if (typeof window !== "undefined") {
  let before: Theme | null = null;
  window.addEventListener("beforeprint", () => {
    if (before) return; // already printing (some browsers fire it again)
    before = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    if (before !== "light") applyTheme("light");
  });
  window.addEventListener("afterprint", () => { if (before && before !== "light") applyTheme(before); before = null; });
}

/**
 * Colours (per person, `settings.appearance`): both modes' CSS variables are kept on this device too
 * (`brewlab.themeVars`), so index.html paints them before the app loads; the light/dark choice picks one set.
 */
export function applyAppearance(a: Appearance | null | undefined) {
  const vars = { light: themeVars(palette(a ?? DEFAULT_APPEARANCE, "light")), dark: themeVars(palette(a ?? DEFAULT_APPEARANCE, "dark")) };
  setPref("themeVars", vars);
  paintTheme();
}
function paintTheme() {
  const mode = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  const vars = getPref<Record<string, Record<string, string>> | null>("themeVars", null)?.[mode] ?? themeVars(palette(DEFAULT_APPEARANCE, mode));
  const style = document.documentElement.style;
  for (const [k, v] of Object.entries(vars)) style.setProperty(k, v);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", vars["--bg"]);
}

export function usePref<T>(key: string, fallback: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => getPref(key, fallback));
  return [v, (n: T) => { setV(n); setPref(key, n); }];
}


export interface Settings {
  dailyCaffeineLimitMg: number;
  largeBrewG: number | null;
  /** The household's currency (ISO 4217): what bag prices are in. */
  currency: string;
  tempUnit: "C" | "F"; elevationUnit: ElevationUnit; elevationBand: number | null; waterUnit: "g" | "oz"; defaultRatio: number; discoverEnabled: boolean; assistantEnabled: boolean; assistantWebSearch: boolean; assistantKeepDays: number;
  /** Settings → App → Appearance colours (per person; light/dark is per device). */
  appearance: Appearance;
  /** Discover → Your taste: tag-based preferences (see src/shared/prefs.ts). */
  prefs: Prefs;
  palateNotes: string;
  dismissedSuggestions: string[];
  doseNudge: DoseNudge;
  roastNudge: RoastNudge;
  /** Brew setup: stretch the step times for a different dose (src/shared/brew.ts timeFactor). */
  timeNudge: TimeNudge;
  /** Brew timer: grams per tap of a step's − / +. */
  pourStepG: number;
  filterLow: number;
  /** % of a recipe's target time, either side, that still counts as on target. */
  targetMarginPct: number;
  /** The water amounts a Fellow Aiden can be set to (src/shared/aidenwater.ts). */
  aidenWater: AidenWater;
  updateCheck: boolean;
  metrics: boolean;
  backupKeep: number | null;
  backupPhotos: boolean;
  restWindows: RestOverrides;
  freshness: FreshnessSettings;
  /** What the household shares (the admin's choice; Settings → Household → Sharing). */
  sharing: Sharing;
  /** Brew improvement suggestions (src/shared/suggest.ts). */
  brewAdvice: BrewAdviceSettings;
  /** The Stash's "What should I brew?" card and when coffee counts as low. */
  brewNext: BrewNextSettings;
  /** Gear care reminders (src/shared/care.ts). */
  gearCare: GearCareSettings;
  /** Reminders sent to you: by email, the hour of the daily check, and whether brews can set one off (push itself is per device). */
  notifications: { email: boolean; hour: number; when: "due" | "daily" };
  /** Sign-in sessions (the admin's): signed out after this many minutes without use. */
  sessions: { minutes: number };
}
export interface Sharing { gear: boolean; stash: boolean; water: boolean; recipes: "off" | "per-recipe" | "all"; insights: boolean; ai: boolean }
/** Set on the online demo (DEMO=1): each visitor's copy is dropped after `idleMinutes` idle. */
export interface DemoInfo { idleMinutes: number; repo: string }
export interface SetupState { onboarded: boolean; empty: boolean; settings: Settings; timeZone?: string; demo?: DemoInfo | null }

interface CareData { tasks: CareTask[]; items: CareItem[] }
/** A button in the message ("View brew"). */
interface ToastAction { label: string; run: () => void }
interface Data {
  loaded: boolean;
  /** First-run state + preferences (null until loaded). */
  setup: SetupState | null;
  settings: Settings;
  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  reloadSetup: () => Promise<SetupState>;
  limits: Limits | null;
  gear: Gear[];
  recipes: Recipe[];
  brews: Brew[];
  bags: Bag[];
  water: WaterRecipe[];
  /** Coffee filters (Gear → Filters). */
  filters: CoffeeFilter[];
  /** Gear care: the tasks, and where each stands on your gear (no items while reminders are off). */
  care: CareData;
  setFilters: React.Dispatch<React.SetStateAction<CoffeeFilter[]>>;
  setCare: (c: CareData) => void;
  /** Read the reminders again (opening Gear, a tapped notification). */
  refreshCare: () => Promise<void>;
  reload: (what?: ("gear" | "recipes" | "brews" | "bags" | "water" | "filters")[]) => Promise<void>;
  toast: (msg: string, kind?: "ok" | "err", action?: ToastAction) => void;
  /** Run an action, toasting `ok` on success and the error message on failure. */
  act: (fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;
}
const Ctx = createContext<Data | null>(null);
export const DEFAULT_SETTINGS: Settings = {
  dailyCaffeineLimitMg: DEFAULT_CAFFEINE_LIMIT_MG, largeBrewG: DEFAULT_LARGE_BREW_G, currency: DEFAULT_CURRENCY,
  tempUnit: "C", elevationUnit: "m", elevationBand: null, waterUnit: "g", defaultRatio: 16, discoverEnabled: true, assistantEnabled: true, assistantWebSearch: true, assistantKeepDays: 7,
  appearance: DEFAULT_APPEARANCE,
  prefs: emptyPrefs(), palateNotes: "", dismissedSuggestions: [],
  doseNudge: DEFAULT_DOSE_NUDGE,
  roastNudge: DEFAULT_ROAST_NUDGE,
  timeNudge: DEFAULT_TIME_NUDGE,
  pourStepG: DEFAULT_POUR_STEP_G, filterLow: DEFAULT_FILTER_LOW,
  targetMarginPct: DEFAULT_TARGET_MARGIN_PCT,
  aidenWater: DEFAULT_AIDEN_WATER,
  updateCheck: false,
  metrics: false,
  backupKeep: null,
  backupPhotos: false,
  restWindows: {},
  freshness: DEFAULT_FRESHNESS,
  sharing: { gear: true, stash: true, water: true, recipes: "per-recipe", insights: false, ai: false },
  brewAdvice: DEFAULT_BREW_ADVICE,
  brewNext: DEFAULT_BREW_NEXT,
  gearCare: DEFAULT_GEAR_CARE,
  notifications: { email: false, hour: 9, when: "due" },
  sessions: { minutes: 180 * 1440 },
};

/* ------------------------------ coffee words (catalog/coffee-vocab.json) ------------------------------ */

export type { CaffeineModel } from "../shared/caffeine";
import type { CaffeineModel } from "../shared/caffeine";
import { RemoveButton, Seg } from "./parts";
export interface CoffeeVocab { roastLevels: RoastLevelDef[]; species: string[]; varieties: (Suggestion & { species: string })[]; processes: string[]; origins: string[]; tastingNotes: string[]; caffeine?: CaffeineModel & { sources: string[] } }
const EMPTY_VOCAB: CoffeeVocab = { roastLevels: [], species: [], varieties: [], processes: [], origins: [], tastingNotes: [] };
/**
 * Data that's the same for the whole session (coffee and brew words, the water library), loaded once and shared.
 * A failed load (signed out for a moment, the network gone while the app was in the background) is retried by
 * itself — after a pause that grows, and at once when the app comes back to the foreground or online — so one
 * hiccup can't leave, say, every Stash card without its freshness pill until the app is restarted.
 */
type Shared = { value: unknown; loading: boolean; failures: number; timer: ReturnType<typeof setTimeout> | null; subs: Set<(v: unknown) => void> };
const shared = new Map<string, Shared>();
function loadShared(path: string) {
  const s = shared.get(path)!;
  if (s.value !== undefined || s.loading) return;
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  s.loading = true;
  api.get<unknown>(path).then((v) => {
    s.value = v; s.loading = false; s.failures = 0;
    for (const f of s.subs) f(v);
  }, () => {
    s.loading = false; s.failures++;
    if (s.subs.size) s.timer = setTimeout(() => loadShared(path), Math.min(60_000, 2_000 * 2 ** (s.failures - 1)));
  });
}
const retryShared = () => { if (document.visibilityState !== "hidden") for (const [path, s] of shared) if (s.value === undefined && s.subs.size) loadShared(path); };
if (typeof window !== "undefined") {
  window.addEventListener("online", retryShared);
  window.addEventListener("focus", retryShared);
  document.addEventListener("visibilitychange", retryShared);
}
/** `path`'s JSON (null until it arrives); `reload` drops what's kept and loads it again. */
export function useShared<T>(path: string, reload = 0): T | null {
  if (!shared.has(path)) shared.set(path, { value: undefined, loading: false, failures: 0, timer: null, subs: new Set() });
  const s = shared.get(path)!;
  const [v, setV] = useState<T | null>((s.value as T | undefined) ?? null);
  useEffect(() => {
    if (reload && s.value !== undefined && !s.loading) { s.value = undefined; s.failures = 0; }
    const sub = (x: unknown) => setV(x as T);
    s.subs.add(sub);
    if (s.value !== undefined) setV(s.value as T); else loadShared(path);
    return () => { s.subs.delete(sub); };
  }, [path, reload]); // eslint-disable-line react-hooks/exhaustive-deps
  return v;
}

/** Roast levels, processes, origins and tasting-note suggestions. */
export function useVocab(): CoffeeVocab {
  return useShared<CoffeeVocab>("/api/vocab") ?? EMPTY_VOCAB;
}

/**
 * The text box of a tag field: Enter (or a comma) adds what you typed; matching suggestions show as
 * you type, below the box — tap one, or ↓/↑ then Enter. Leaving the box adds what's typed.
 */
export function TagTextInput({ id, suggestions = [], taken, onAdd, onBackspaceEmpty, placeholder, describedBy }: {
  id: string; suggestions?: string[]; taken: string[]; onAdd: (raw: string) => void; onBackspaceEmpty?: () => void; placeholder?: string; describedBy?: string;
}) {
  const [text, setText] = useState("");
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  // A finger on a suggestion: iOS blurs the box before the tap's click (preventDefault doesn't stop
  // it), and leaving the box adds what's typed — so while picking, the blur leaves the text alone.
  const picking = useRef(false);
  const matches = tagMatches(text, suggestions, taken);
  const add = (raw: string) => {
    if (raw.trim()) onAdd(raw);
    setText("");
    setActive(-1);
  };
  const listId = `${id}-suggest`;
  return (
    <div className="tag-entry">
      <input ref={input} id={id} value={text} placeholder={placeholder} enterKeyHint="done" autoComplete="off" aria-describedby={describedBy}
        role="combobox" aria-autocomplete="list" aria-expanded={matches.length > 0} aria-controls={listId}
        aria-activedescendant={active >= 0 && matches[active] ? `${listId}-${active}` : undefined}
        onChange={(e) => { setActive(-1); if (/[,;]/.test(e.target.value)) add(e.target.value); else setText(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); add(active >= 0 && matches[active] ? matches[active] : text); }
          else if (e.key === "ArrowDown" && matches.length) { e.preventDefault(); setActive((a) => (a + 1) % matches.length); }
          else if (e.key === "ArrowUp" && matches.length) { e.preventDefault(); setActive((a) => (a <= 0 ? matches.length - 1 : a - 1)); }
          else if (e.key === "Escape" && matches.length) { e.preventDefault(); e.stopPropagation(); setText(""); setActive(-1); }
          else if (e.key === "Backspace" && !text) onBackspaceEmpty?.();
        }}
        onFocus={() => { picking.current = false; }} onBlur={() => { if (!picking.current) add(text); }} />
      <ul id={listId} role="listbox" className="tag-suggest" aria-label="Suggestions" hidden={!matches.length}>
        {matches.map((m, i) => (
          // Pointer/mouse-down keep the focus in the box where the browser allows it; `picking` covers iOS.
          <li key={m} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "on" : ""}
            onPointerDown={(e) => { picking.current = true; e.preventDefault(); }} onMouseDown={(e) => e.preventDefault()}
            onPointerCancel={() => { picking.current = false; }} onPointerLeave={() => { picking.current = false; }}
            onClick={() => { picking.current = false; add(m); input.current?.focus(); }}>{m}</li>
        ))}
      </ul>
    </div>
  );
}

/** Values already used (`GET /api/suggestions`), for ListTextInput; null until they arrive. Loaded each time a form opens. */
export type UsedValues = { roasters: string[]; coffees: string[]; producers: string[]; brands: string[]; burrs: string[] };
export function useUsedValues(): UsedValues | null {
  const [v, setV] = useState<UsedValues | null>(null);
  useEffect(() => { let live = true; api.get<UsedValues>("/api/suggestions").then((x) => { if (live) setV(x); }).catch(() => {}); return () => { live = false; }; }, []);
  return v;
}
/** Plain names as suggestions. */
export const asSuggestions = (names: string[] | null | undefined): Suggestion[] => (names ?? []).map((name) => ({ name }));

/**
 * A text box with suggestions below it like TagTextInput's: tap one, or ↓/↑ then Enter. By default it holds a
 * comma-separated list ("SL28, SL34") and a suggestion completes the part being typed; `single` = one value, which a
 * suggestion replaces. Anything typed is kept as typed.
 */
export function ListTextInput({ id, value, onChange, suggestions, placeholder, maxLength, single }: {
  id: string; value: string; onChange: (v: string) => void; suggestions: Suggestion[]; placeholder?: string; maxLength?: number; single?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const cut = single ? 0 : Math.max(value.lastIndexOf(","), value.lastIndexOf(";")) + 1;
  const head = value.slice(0, cut), part = value.slice(cut);
  const matches = open ? suggestMatches(part, suggestions, single ? [] : head.split(/[,;]/)) : [];
  const pick = (m: string) => { onChange((head ? `${head.trimEnd()} ` : "") + m); setOpen(false); setActive(-1); };
  const listId = `${id}-suggest`;
  return (
    <div className="list-entry">
      <input ref={input} id={id} value={value} placeholder={placeholder} maxLength={maxLength} autoComplete="off"
        role="combobox" aria-autocomplete="list" aria-expanded={matches.length > 0} aria-controls={listId}
        aria-activedescendant={active >= 0 && matches[active] ? `${listId}-${active}` : undefined}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && active >= 0 && matches[active]) { e.preventDefault(); pick(matches[active]); }
          else if (e.key === "ArrowDown" && matches.length) { e.preventDefault(); setActive((a) => (a + 1) % matches.length); }
          else if (e.key === "ArrowUp" && matches.length) { e.preventDefault(); setActive((a) => (a <= 0 ? matches.length - 1 : a - 1)); }
          else if (e.key === "Escape" && matches.length) { e.preventDefault(); e.stopPropagation(); setOpen(false); setActive(-1); }
        }}
        onBlur={() => { setOpen(false); setActive(-1); }} />
      <ul id={listId} role="listbox" className="tag-suggest" aria-label="Suggestions" hidden={!matches.length}>
        {matches.map((m, i) => (
          // Pointer/mouse-down keep the focus in the box, so the blur doesn't close the list before the click.
          <li key={m} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "on" : ""}
            onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
            onClick={() => { pick(m); input.current?.focus(); }}>{m}</li>
        ))}
      </ul>
    </div>
  );
}

/** Tags as chips: type and press Enter or comma to add, × to remove. Suggestions from a list. */
export function TagInput({ id, label, tags, onChange, suggestions = [], placeholder = "Type and press Enter", hint }: {
  id: string; label: string; tags: string[]; onChange: (t: string[]) => void; suggestions?: string[]; placeholder?: string; hint?: string;
}) {
  const add = (raw: string) => {
    const parts = raw.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean);
    if (!parts.length) return;
    const next = [...tags];
    for (const t of parts) if (!next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t);
    onChange(next);
  };
  return (
    <div className="field tag-field">
      <label htmlFor={id}>{label}</label>
      {tags.length > 0 && (
        <ul className="tag-chips" aria-label={label}>
          {tags.map((t) => (
            <li key={t} className="tag-chip">
              <span>{t}</span>
              <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}>×</button>
            </li>
          ))}
        </ul>
      )}
      <TagTextInput id={id} suggestions={suggestions} taken={tags} onAdd={add} placeholder={placeholder}
        onBackspaceEmpty={() => tags.length && onChange(tags.slice(0, -1))} />
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}
export const useData = () => useContext(Ctx)!;
/** The online demo's info, or null on a real install. */
export const useDemo = () => useData().setup?.demo ?? null;

/** Sent when what's on screen changes without the address changing: a dialog opens or closes, or setup moves a step. */
export const SCREEN_CHANGED = "brewlab:screen";
/** When the person last tapped or pressed a key: a message from before it is old news once the screen changes; one since then belongs to it ("Saved" as a form closes). */
let lastTap = 0;
if (typeof document !== "undefined") for (const k of ["pointerdown", "keydown"] as const) document.addEventListener(k, () => { lastTap = Date.now(); }, true);

export function DataProvider({ children }: { children: React.ReactNode }) {
  const [limits, setLimits] = useState<Limits | null>(null);
  const [gear, setGear] = useState<Gear[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [brews, setBrews] = useState<Brew[]>([]);
  const [bags, setBags] = useState<Bag[]>([]);
  const [water, setWater] = useState<WaterRecipe[]>([]);
  const [filters, setFilters] = useState<CoffeeFilter[]>([]);
  const [care, setCareState] = useState<CareData>({ tasks: [], items: [] });
  // Only the latest answer counts: a slow refresh doesn't undo a Done or Undo made meanwhile.
  const careTurn = useRef(0);
  const setCare = useCallback((c: CareData) => { careTurn.current++; setCareState(c); }, []);
  const refreshCare = useCallback(async () => {
    const turn = ++careTurn.current;
    const c = await api.get<CareData>("/api/care");
    if (turn === careTurn.current) setCareState(c);
  }, []);
  const [toasts, setToasts] = useState<{ id: number; at: number; msg: string; kind: string; action?: ToastAction }[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [setup, setSetup] = useState<SetupState | null>(null);
  // This person's colours, once their settings are loaded (and whenever they change).
  const appearanceKey = setup ? JSON.stringify(setup.settings.appearance ?? null) : null;
  useEffect(() => { if (setup) applyAppearance(setup.settings.appearance); }, [appearanceKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const reloadSetup = useCallback(async () => {
    const s = await api.get<SetupState>("/api/setup");
    setSetup(s);
    // The instance's water unit is the starting point; each device can still flip the toggle.
    if (getPref<string | null>("waterUnit", null) == null) setPref("waterUnit", s.settings.waterUnit);
    return s;
  }, []);
  const saveSettings = useCallback(async (patch: Partial<Settings>) => {
    const settings = await api.put<Settings>("/api/settings", patch);
    if (patch.waterUnit) setPref("waterUnit", patch.waterUnit);
    setSetup((s) => (s ? { ...s, settings } : s));
    if (patch.gearCare) await refreshCare();
  }, [refreshCare]);

  const reload = useCallback(async (what: ("gear" | "recipes" | "brews" | "bags" | "water" | "filters")[] = ["gear", "recipes", "brews", "bags", "water", "filters"]) => {
    await Promise.all([
      what.includes("gear") && api.get<Gear[]>("/api/gear").then(setGear),
      what.includes("recipes") && api.get<Recipe[]>("/api/recipes").then(setRecipes),
      what.includes("brews") && api.get<Brew[]>("/api/brews").then(setBrews),
      what.includes("bags") && api.get<Bag[]>("/api/inventory").then(setBags),
      what.includes("water") && api.get<WaterRecipe[]>("/api/water").then(setWater),
      what.includes("filters") && api.get<CoffeeFilter[]>("/api/filters").then(setFilters),
      // Reminders move with brews and gear. A miss here never fails the save that asked for the reload.
      (what.includes("gear") || what.includes("brews")) && refreshCare().catch(() => {}),
      // How many filters are left moves with the brews too.
      what.includes("brews") && !what.includes("filters") && api.get<CoffeeFilter[]>("/api/filters").then(setFilters, () => {}),
    ]);
  }, [refreshCare]);
  // Someone else in the household may have changed what's shared, or what's in it: an open app looks again when it comes back to the front
  // or moves to another page (at most every 30 s, and never under an open dialog).
  const signedIn = useMe().me.signin;
  const shared = useRef("");
  shared.current = JSON.stringify(setup?.settings.sharing);
  useEffect(() => {
    if (!signedIn) return;
    let at = Date.now(), asked = 0, again = 0;
    const look = () => {
      if (document.visibilityState === "hidden" || anyDialogOpen()) return;
      if (Date.now() - at < 30_000) {
        // Sooner than that: only whether what's shared has changed.
        clearTimeout(again);
        if (Date.now() - asked < 1000) { again = window.setTimeout(look, 1000); return; } // once more after a quick run of pages
        asked = Date.now();
        api.get<{ settings: Settings }>("/api/setup").then((s) => {
          const now = JSON.stringify(s.settings.sharing);
          if (now !== shared.current) { at = Date.now(); return Promise.all([reload(), reloadSetup()]); }
        }).catch(() => {});
        return;
      }
      at = Date.now();
      Promise.all([reload(), reloadSetup()]).catch(() => {});
    };
    window.addEventListener("focus", look); document.addEventListener("visibilitychange", look); window.addEventListener("hashchange", look);
    return () => { clearTimeout(again); window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); window.removeEventListener("hashchange", look); };
  }, [signedIn, reload, reloadSetup]);
  // Days pass and others brew while the app stays open: look again when it comes back to the front.
  const careOn = Boolean(setup?.settings.gearCare.enabled);
  useEffect(() => {
    if (!careOn) return;
    let at = Date.now();
    const look = () => { if (document.visibilityState === "hidden" || Date.now() - at < 10_000) return; at = Date.now(); refreshCare().catch(() => {}); };
    window.addEventListener("focus", look); document.addEventListener("visibilitychange", look);
    return () => { window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [careOn, refreshCare]);
  const toast = useCallback((msg: string, kind: "ok" | "err" = "ok", action?: ToastAction) => {
    const at = Date.now(), id = at + Math.random();
    // One at a time: a new message takes the place of the last. An error from the same tap stays with it.
    setToasts((t) => [...t.filter((x) => x.kind === "err" && x.at >= lastTap && at - x.at < 1000), { id, at, msg, kind, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 6000 : 3500);
  }, []);
  // Another page, dialog or setup step: what was said on the last one goes (not what this tap just said, like "Saved" as a form closes).
  useEffect(() => {
    const clear = () => setToasts((t) => (t.some((x) => x.at < lastTap) ? t.filter((x) => x.at >= lastTap) : t));
    window.addEventListener("hashchange", clear); window.addEventListener(SCREEN_CHANGED, clear);
    return () => { window.removeEventListener("hashchange", clear); window.removeEventListener(SCREEN_CHANGED, clear); };
  }, []);
  // A form's error shows where the "saved" messages do: they make way for it.
  useEffect(() => {
    const clear = () => setToasts((t) => (t.some((x) => x.kind === "ok") ? t.filter((x) => x.kind !== "ok") : t));
    window.addEventListener("brewlab:form-error", clear);
    return () => window.removeEventListener("brewlab:form-error", clear);
  }, []);
  const act = useCallback(async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast(ok);
      return true;
    } catch (e: any) {
      toast(e?.message || "Something went wrong", "err");
      return false;
    }
  }, [toast]);
  useEffect(() => {
    api.get<{ limits: Limits }>("/api/schema").then((s) => setLimits(s.limits)).catch(() => {});
    reloadSetup().catch(() => setSetup({ onboarded: true, empty: false, settings: DEFAULT_SETTINGS }));
    reload().then(() => setLoaded(true), (e) => {
      setLoaded(true);
      toast(`Couldn't load your data: ${e.message}`, "err");
    });
    // Safety net: no failed request should ever be silent.
    const onRej = (ev: PromiseRejectionEvent) => {
      const m = ev.reason?.message;
      if (m) toast(m, "err");
    };
    window.addEventListener("unhandledrejection", onRej);
    return () => window.removeEventListener("unhandledrejection", onRej);
  }, [reload, reloadSetup, toast]);

  return (
    <Ctx.Provider value={{ loaded, setup, settings: setup?.settings ?? DEFAULT_SETTINGS, saveSettings, reloadSetup, limits, gear, recipes, brews, bags, water, filters, setFilters, care, setCare, refreshCare, reload, toast, act }}>
      {children}
      {/* At the document root, outside what an open dialog makes inert, so it's still announced. */}
      {createPortal(
        <div className="toasts" role="status" aria-live="polite" data-dialog-exempt="">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`} onClick={() => setToasts((l) => l.filter((x) => x.id !== t.id))}><span>{t.msg}</span>{t.action && <button type="button" className="link" onClick={t.action.run}>{t.action.label}</button>}</div>
          ))}
        </div>,
        document.body,
      )}
    </Ctx.Provider>
  );
}

/* ------------------------------ Inputs ------------------------------ */

const fmtNum = (n: number | null | undefined, maxDecimals = 2) =>
  n == null || !Number.isFinite(n) ? "" : String(Math.round(n * 10 ** maxDecimals) / 10 ** maxDecimals);

/**
 * Numeric input that is fully clearable: while focused it keeps the in-progress
 * text and never snaps the old number back. Empty → null.
 */
export function NumInput(props: {
  value: number | null | undefined;
  onChange: (n: number | null) => void;
  min?: number;
  max?: number;
  decimals?: number;
  id?: string;
  placeholder?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  className?: string;
  /** Also accept fractions like "1/3" (kept exact), and show such values that way. A phone's number pad has no "/": a rounded one counts too (0.33, 0.17: `fractionOf`). */
  fractions?: boolean;
  /** Shown but not typed in (the ratio card's locked field). */
  readOnly?: boolean;
  /** Always all its decimals once you leave the field: a price reads 285.80, not 285.8. */
  fixed?: boolean;
}) {
  const { value, onChange, decimals = 2 } = props;
  const show = (v: number | null | undefined) => (props.fractions ? fmtFraction(v, decimals) : props.fixed && v != null ? v.toFixed(decimals) : fmtNum(v, decimals));
  const [text, setText] = useState(show(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(show(value));
  }, [value, decimals]); // eslint-disable-line react-hooks/exhaustive-deps
  const outOfRange = (() => {
    const n = parseFloat(text);
    if (text.trim() === "" || Number.isNaN(n)) return false;
    return (props.min != null && n < props.min) || (props.max != null && n > props.max);
  })();
  return (
    <input
      id={props.id}
      className={`num ${outOfRange ? "invalid" : ""} ${props.className ?? ""}`}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-label={props["aria-label"]}
      aria-describedby={props["aria-describedby"]}
      aria-invalid={outOfRange || undefined}
      placeholder={props.placeholder}
      readOnly={props.readOnly}
      value={text}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        setText(show(value));
      }}
      onChange={(e) => {
        const t = e.target.value.replace(",", ".");
        const frac = props.fractions ? /^(\d+)\/(\d*)$/.exec(t) : null;
        if (!frac && !/^-?\d*\.?\d*$/.test(t)) return;
        setText(t);
        if (frac) {
          if (Number(frac[2]) > 0) onChange(Number(frac[1]) / Number(frac[2]));
        } else if (t.trim() === "" || t === "." || t === "-") onChange(null);
        else {
          const n = parseFloat(t);
          if (!Number.isNaN(n)) onChange((props.fractions && fractionOf(t)) || n);
        }
      }}
    />
  );
}

/** A time field: shows m:ss and takes digits that fill from the right (315 → 3:15; 90 → 1:30 once you leave it), so a phone's
    number pad is enough. The value stays whole seconds (owner's choices 2026-12-16). */
export function TimeInput(props: { value: number | null | undefined; onChange: (n: number | null) => void; min?: number; max?: number; id?: string; "aria-label"?: string; className?: string; placeholder?: string }) {
  const { value, onChange } = props;
  const [text, setText] = useState(fmtClock(value));
  const input = useRef<HTMLInputElement>(null);
  const focused = useRef(false), fresh = useRef(false), composing = useRef(false);
  const selection = useRef<{ start: number | null; end: number | null } | null>(null);
  const rememberSelection = (el: HTMLInputElement) => { selection.current = { start: el.selectionStart, end: el.selectionEnd }; };
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const beforeInput = () => rememberSelection(el);
    el.addEventListener("beforeinput", beforeInput);
    return () => el.removeEventListener("beforeinput", beforeInput);
  }, []);
  useEffect(() => { if (!focused.current) setText(fmtClock(value)); }, [value]);
  const n = digitsToSec(clockDigits(text));
  const bad = n != null && ((props.min != null && n < props.min) || (props.max != null && n > props.max));
  const accept = (raw: string, format = fmtDigits) => {
    fresh.current = false;
    const digits = clockDigits(raw);
    const seconds = digitsToSec(digits);
    setText(format(digits));
    onChange(seconds);
  };
  return (
    <input ref={input} id={props.id} className={`num time ${bad ? "invalid" : ""} ${props.className ?? ""}`} type="text" inputMode="numeric" autoComplete="off"
      aria-label={props["aria-label"]} aria-invalid={bad || undefined} placeholder={props.placeholder ?? "m:ss"} value={text}
      onFocus={(e) => {
        focused.current = true; fresh.current = true;
        // A phone may put the caret where the finger was after focus. Remember what was selected before the edit.
        const el = e.currentTarget;
        rememberSelection(el);
        requestAnimationFrame(() => { if (document.activeElement === el && fresh.current) el.select(); });
      }}
      onPointerUp={(e) => { if (fresh.current) { e.preventDefault(); e.currentTarget.select(); } }}
      onBlur={(e) => {
        focused.current = false;
        if (composing.current) {
          composing.current = false;
          accept(e.currentTarget.value, (digits) => fmtClock(digitsToSec(digits)));
        } else setText(fmtClock(value));
      }}
      onCompositionStart={() => { composing.current = true; fresh.current = false; }}
      onCompositionEnd={(e) => {
        if (!composing.current) return;
        composing.current = false;
        accept(e.currentTarget.value);
      }}
      onChange={(e) => {
        let raw = e.currentTarget.value;
        const event = e.nativeEvent as InputEvent;
        if (composing.current || event.isComposing) { setText(raw); return; }
        const sel = selection.current;
        if (fresh.current && text && sel?.start != null && sel.start === sel.end) {
          const before = text.slice(0, sel.start), after = text.slice(sel.start);
          if (event.inputType === "insertText" && typeof event.data === "string" && /^\d$/.test(event.data) && raw === before + event.data + after) raw = event.data;
          if (event.inputType === "deleteContentBackward" && before && raw === before.slice(0, -1) + after) raw = "";
        }
        accept(raw);
      }} />
  );
}

/** "1/3" for values that decimals can't show exactly (thirds, sixths …); otherwise like fmtNum. */
function fmtFraction(v: number | null | undefined, decimals: number): string {
  if (v == null || !Number.isFinite(v)) return "";
  const f = 10 ** decimals;
  if (Math.abs(Math.round(v * f) / f - v) > 1e-9) {
    for (const den of [3, 6, 7, 9, 12]) {
      const num = Math.round(v * den);
      if (num > 0 && Math.abs(num / den - v) < 1e-9) return `${num}/${den}`;
    }
  }
  return fmtNum(v, decimals);
}

export type WaterUnit = "g" | "oz";

/** Water field with a g / oz toggle above it. Value is always grams. */
export function WaterInput({
  grams, onChange, id, label = "Water", readOnly, extra,
}: {
  grams: number | null;
  onChange: (g: number | null) => void;
  id?: string;
  /** "Yield" for espresso. */
  label?: string;
  readOnly?: boolean;
  /** A small button inside the box, at its right (the ratio card's lock). */
  extra?: React.ReactNode;
}) {
  const { limits } = useData();
  // g / oz choice is remembered on this device and shared by every water field.
  const [unit, onUnit] = usePref<WaterUnit>("waterUnit", "g");
  const lim = limits?.waterG;
  return (
    <div className="field">
      <div className="label-row">
        <label htmlFor={id}>{label}</label>
        <Seg label="Water units" value={unit} onChange={onUnit} options={[["g", "g"], ["oz", "oz"]]} />
      </div>
      <div className={extra ? "with-suffix has-lock" : "with-suffix"}>
        <NumInput
          id={id}
          value={grams == null ? null : unit === "oz" ? grams / G_PER_OZ : grams}
          decimals={unit === "oz" ? 1 : 1}
          min={lim ? (unit === "oz" ? lim.min / G_PER_OZ : lim.min) : undefined}
          max={lim ? (unit === "oz" ? lim.max / G_PER_OZ : lim.max) : undefined}
          onChange={(n) => onChange(n == null ? null : unit === "oz" ? Math.round(n * G_PER_OZ * 10) / 10 : n)}
          readOnly={readOnly}
        />
        <span className="suffix">{unit}</span>
        {extra}
      </div>
      {unit === "oz" && grams != null && <div className="hint water-grams">= {Math.round(grams)} g on the scale</div>}
    </div>
  );
}

const CUSTOM_CHOICE = "__custom";
/** A vocabulary choice with an editable custom value. */
export function ChoiceField({ id, label, value, options, onChange, groupOf, required, maxLength }: { /** Always one of them: no "Not set". */ required?: boolean; maxLength?: number; id: string; label: string; value: string; options: string[]; onChange: (v: string) => void; /** Options under a heading of the list. */ groupOf?: (option: string) => string | undefined }) {
  const groups = [...new Set(options.map((o) => groupOf?.(o)))].filter((g): g is string => g != null);
  const known = options.find((o) => o.toLowerCase() === value.trim().toLowerCase());
  const [custom, setCustom] = useState(Boolean(value.trim()) && !known);
  useEffect(() => { if (value.trim() && !known && options.length) setCustom(true); }, [value, known, options.length]);
  return <Field label={label} htmlFor={id}>
    <div className="joined"><select id={id} value={custom ? CUSTOM_CHOICE : known ?? ""} onChange={(e) => {
      if (e.target.value === CUSTOM_CHOICE) { setCustom(true); if (known) onChange(""); }
      else { setCustom(false); onChange(e.target.value); }
    }}>
      {!required && <option value="">Not set</option>}
      {options.filter((o) => !groupOf?.(o)).map((o) => <option key={o} value={o}>{o}</option>)}
      {groups.map((g) => <optgroup key={g} label={g}>{options.filter((o) => groupOf!(o) === g).map((o) => <option key={o} value={o}>{o}</option>)}</optgroup>)}
      <option value={CUSTOM_CHOICE}>Custom…</option>
    </select>
    {custom && <input id={`${id}-custom`} aria-label={`${label} (your own)`} maxLength={maxLength} value={value} onChange={(e) => onChange(e.target.value)} placeholder={required ? "Your own word" : `Your own ${label.toLowerCase()}`} />}</div>
  </Field>;
}

export function InfoIcon() {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12 10.5v6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /><circle cx="12" cy="7.4" r="1.15" fill="currentColor" /></svg>;
}

/** A small ⓘ next to a title or label that reveals an explanation inline. */
export function useInfo(about: string, body: React.ReactNode) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!body) return { button: null, panel: null };
  const button = (
    <button type="button" className="info-btn" aria-label="More info" title={`More about ${about.toLowerCase()}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
      <InfoIcon />
    </button>
  );
  const panel = <div id={id} className="info-panel" hidden={!open}>{body}</div>;
  return { button, panel };
}

/** A card title with an optional ⓘ explanation and an optional one-line subtitle. */
export function CardHead({ title, info, sub, level = 2, plain, titleAction, children }: { /** A settings row's name rather than a heading: body weight. */ plain?: boolean; title: React.ReactNode; info?: React.ReactNode; sub?: React.ReactNode; level?: 2 | 3; titleAction?: React.ReactNode; children?: React.ReactNode }) {
  const { button, panel } = useInfo(typeof title === "string" ? title : "this", info);
  const H = level === 2 ? "h2" : "h3";
  return (
    <>
      <div className={plain ? "card-head plain" : "card-head"}><span className="card-title"><H>{title}</H>{button}{titleAction}</span>{children}</div>
      {sub && <p className="sub">{sub}</p>}
      {panel}
    </>
  );
}

/**
 * Every on/off setting. It moves at once; `onChange` may return the save, and the switch shows the saved value again when that ends
 * (so a failed save puts it back). `small`: beside small text in a chart's controls. Checkboxes are for picking from a list.
 */
export function Switch({ checked, onChange, small, ...rest }: { checked: boolean; onChange: (on: boolean) => unknown; small?: boolean; id?: string; disabled?: boolean; "aria-label"?: string; "data-testid"?: string }) {
  const [moved, setMoved] = useState<boolean | null>(null);
  const turn = useRef(0);
  return <input {...rest} type="checkbox" role="switch" className={small ? "switch small" : "switch"} checked={moved ?? checked} onChange={(e) => {
    const on = e.target.checked, mine = ++turn.current;
    setMoved(on);
    void Promise.resolve(onChange(on)).catch(() => {}).finally(() => { if (turn.current === mine) setMoved(null); });
  }} />;
}

/** Just the ⓘ and its panel, for places without a title (after a line of text, beside a control). */
export function Info({ about, children }: { about: string; children: React.ReactNode }) {
  const { button, panel } = useInfo(about, children);
  return <>{button}{panel}</>;
}

/** Focus a field from code. iOS opens a picker that gets the focus, so on a touch screen the row around it takes it instead. */
export function focusField(el: HTMLElement | null | undefined, options?: FocusOptions) {
  const row = el instanceof HTMLSelectElement && !matchMedia("(pointer: fine)").matches ? el.closest<HTMLElement>(".field, .switcher, .group") : null;
  if (row) row.tabIndex = -1;
  (row ?? el)?.focus(options);
}

export function Field({ label, htmlFor, children, hint, info }: { label: string; htmlFor?: string; children: React.ReactNode; hint?: React.ReactNode; info?: React.ReactNode }) {
  const { button, panel } = useInfo(label, info);
  return (
    <div className="field">
      {button ? <div className="label-info"><label htmlFor={htmlFor}>{label}</label>{button}</div> : <label htmlFor={htmlFor}>{label}</label>}
      {panel}
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

/** A short list with a box per entry, × to remove one and a button to add another (Enter adds one too). Empty boxes are the form's to drop. */
export function ListFields({ id, label, item, values, onChange, info, placeholder, max = 20 }: {
  id: string; label: string; /** One entry, lower case: "size". */ item: string; values: string[]; onChange: (v: string[]) => void;
  info?: React.ReactNode; placeholder?: string; max?: number;
}) {
  const { button, panel } = useInfo(label, info);
  const box = useRef<HTMLDivElement>(null), add = useRef<HTMLButtonElement>(null);
  const [focusOn, setFocusOn] = useState<number | null>(null);
  useEffect(() => {
    if (focusOn == null) return;
    box.current?.querySelectorAll("input")[focusOn]?.focus();
    setFocusOn(null);
  }, [focusOn]);
  const one = `${item[0].toUpperCase()}${item.slice(1)}`;
  const more = () => { if (values.length < max) { onChange([...values, ""]); setFocusOn(values.length); } };
  return (
    <div className="field list-fields" role="group" aria-labelledby={`${id}-label`} ref={box} data-testid={id}>
      <div className="label-info"><span className="label" id={`${id}-label`}>{label}</span>{button}</div>
      {panel}
      {values.map((v, i) => (
        <div className="list-line" key={i}>
          <input id={`${id}-${i}`} aria-label={`${one} ${i + 1}`} value={v} placeholder={placeholder} maxLength={200} autoComplete="off"
            onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && v.trim()) { e.preventDefault(); more(); } }} />
          <RemoveButton label={`Remove ${v.trim() || `${item} ${i + 1}`}`} onClick={() => { onChange(values.filter((_, j) => j !== i)); add.current?.focus(); }} />
        </div>
      ))}
      <button type="button" className="small-btn" ref={add} disabled={values.length >= max} onClick={more} data-testid={`${id}-add`}>+ Add {values.length ? "another " : `${/^[aeiou]/.test(item) ? "an" : "a"} `}{item}</button>
    </div>
  );
}

/** "4", "3.5" — ratings go in half stars. */
export const fmtRating = (r: number) => (Number.isInteger(r) ? String(r) : r.toFixed(1));

/**
 * Star rating in half stars (0.5–5). Read-only: filled, half-filled and empty stars. As an input,
 * each star has two tap zones — its left half gives x.5, its right half x — and tapping the
 * current value again clears it. The number shows beside the stars.
 */
export function Stars({ value, onChange, label = "Rating" }: { value: number | null; onChange?: (n: number | null) => void; label?: string }) {
  const fill = (n: number) => (value == null ? "" : value >= n ? "on" : value >= n - 0.5 ? "half" : "");
  if (!onChange)
    return (
      <span className="stars" role="img" aria-label={value != null ? `${fmtRating(value)} of 5 stars` : "Not rated"}>
        {[1, 2, 3, 4, 5].map((n) => <span key={n} className={fill(n)} aria-hidden="true">★</span>)}
      </span>
    );
  // One Tab stop, on the rating (or the first choice); the arrows move and pick, like native radio buttons.
  const steps = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
  const onKey = (e: React.KeyboardEvent<HTMLElement>) => {
    const at = value == null ? -1 : steps.indexOf(value), last = steps.length - 1;
    const to = e.key === "ArrowRight" || e.key === "ArrowUp" ? (at >= last ? 0 : at + 1) : e.key === "ArrowLeft" || e.key === "ArrowDown" ? (at <= 0 ? last : at - 1)
      : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to == null) return;
    e.preventDefault();
    onChange(steps[to]);
    e.currentTarget.querySelector<HTMLElement>(`[data-v="${steps[to]}"]`)?.focus();
  };
  return (
    <span className="stars input" role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={`rstar ${fill(n)}`}>
          <span aria-hidden="true">★</span>
          {[n - 0.5, n].map((v) => (
            <button key={v} type="button" role="radio" data-v={v} tabIndex={v === (value ?? 0.5) ? 0 : -1} aria-checked={value === v} aria-label={`${fmtRating(v)} star${v === 1 ? "" : "s"}`}
              className={Number.isInteger(v) ? "rh" : "lh"} onClick={() => onChange(value === v ? null : v)} />
          ))}
        </span>
      ))}
      <span className="stars-val" aria-hidden="true">{value != null ? fmtRating(value) : ""}</span>
    </span>
  );
}

/* ------------------------------ Dialogs, history & back navigation ------------------------------
   Every full-screen dialog:
   - has a "‹ Back" button at the top-left (clear of the Dynamic Island / status area, which sits
     top-right on the iPhone Duo — the old ✕ in that corner could be unreachable);
   - adds a history entry, so the system / browser back gesture closes the top dialog instead of
     leaving the page; closing via the button removes that entry again;
   - closes on a swipe from the left edge (iOS home-screen apps have no reliable back swipe). */

type DialogEntry = { id: number; close: () => void; el: HTMLElement | null };

/**
 * Only the top-most dialog can be used: everything else at the document root (the app, dialogs
 * underneath) is made inert — not focusable, clickable or read out — except elements marked
 * data-dialog-exempt (the toasts). With no dialog open, nothing is inert.
 */
function applyInert() {
  window.dispatchEvent(new Event(SCREEN_CHANGED));
  const top = dialogStack[dialogStack.length - 1]?.el ?? null;
  for (const child of Array.from(document.body.children) as HTMLElement[]) {
    const keep = !top || child === top || child.hasAttribute("data-dialog-exempt") || child.tagName === "SCRIPT";
    if (keep) child.removeAttribute("inert");
    else child.setAttribute("inert", "");
  }
}
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), summary';
const focusables = (el: HTMLElement) =>
  (Array.from(el.querySelectorAll(FOCUSABLE)) as HTMLElement[]).filter((x) => !x.hasAttribute("hidden") && x.getClientRects().length > 0);
const dialogStack: DialogEntry[] = [];
export const anyDialogOpen = () => dialogStack.length > 0;
let nextDialogId = 1;
let ignorePops = 0;
/** Dialogs that opened as another closed (a library's "Add custom gear"): their history entries wait until the closed one's is gone, or going back would take theirs with it. */
let waiting: DialogEntry[] = [];
const pushEntry = (entry: DialogEntry) => history.pushState({ brewlabDialogDepth: dialogStack.indexOf(entry) + 1, brewlabDialogId: entry.id }, "");
const pushWaiting = () => { const open = waiting.filter((x) => dialogStack.includes(x)); waiting = []; open.forEach(pushEntry); };
let popListening = false;

function ensurePopListener() {
  if (popListening) return;
  popListening = true;
  window.addEventListener("popstate", () => {
    if (ignorePops > 0) {
      ignorePops--;
      if (ignorePops) return;
      // Two closed together (Done on what followed the library): the one underneath left its entry too.
      if ((history.state?.brewlabDialogDepth || 0) > dialogStack.filter((x) => !waiting.includes(x)).length) { ignorePops++; history.back(); return; }
      pushWaiting();
      return;
    }
    const depth = (history.state && history.state.brewlabDialogDepth) || 0;
    const top = dialogStack[dialogStack.length - 1];
    // Forward onto the entry of a dialog that's closed: nothing is there, so go back to the page's own.
    if (depth > dialogStack.length) { ignorePops++; history.back(); return; }
    if (!top || dialogStack.length === depth) return;
    top.close();
    // If the dialog declined to close (e.g. "Stop this brew?" → Cancel), restore its history entry.
    setTimeout(() => {
      if (dialogStack.includes(top)) history.pushState({ brewlabDialogDepth: dialogStack.length, brewlabDialogId: top.id }, "");
    }, 80);
  });
}

/**
 * A page reloaded with a dialog open (iOS Safari does this when a phone folds) starts on that dialog's history entry, though no
 * dialog is open yet: the first Back then only reached the leftover entry and seemed to do nothing. Step back to the page's own
 * entry before the app draws; a dialog that reopens adds its own. Resolves at once when there's nothing left over.
 */
export async function dropLeftoverDialogs(): Promise<void> {
  if (!history.state?.brewlabDialogDepth) return ensurePopListener();
  // Safari: moving through history while the page is still loading leaves it loading for good.
  if (document.readyState !== "complete") await new Promise((done) => window.addEventListener("load", () => setTimeout(done), { once: true }));
  while (history.state?.brewlabDialogDepth) {
    const moved = await new Promise<boolean>((done) => {
      const end = (ok: boolean) => { window.removeEventListener("popstate", on); clearTimeout(t); done(ok); };
      const on = () => end(true);
      const t = setTimeout(() => end(false), 500); // never hold up the app
      window.addEventListener("popstate", on);
      history.back();
    });
    if (!moved) break;
  }
  ensurePopListener(); // from the start, so Forward onto a closed dialog's entry is noticed before any dialog has opened
}

/** Swipe right from the left edge → callback. */
export function useEdgeSwipeBack(onBack: () => void, enabled = true) {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    if (!enabled) return;
    // A fold, unfold or rotation mid-touch moves a resting thumb's coordinates by the change in width, which looked like a swipe and
    // closed Brew setup on an iPhone Duo: a gesture only counts if the screen kept its size since it began.
    let x0 = 0, y0 = 0, w0 = 0, h0 = 0, tracking = false, fired = false;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      tracking = e.touches.length === 1 && t.clientX <= 28;
      fired = false;
      x0 = t.clientX;
      y0 = t.clientY;
      w0 = window.innerWidth;
      h0 = window.innerHeight;
    };
    const stop = () => { tracking = false; };
    const move = (e: TouchEvent) => {
      if (!tracking || fired) return;
      if (window.innerWidth !== w0 || window.innerHeight !== h0) { tracking = false; return; }
      const t = e.touches[0];
      const dx = t.clientX - x0, dy = Math.abs(t.clientY - y0);
      if (dy > 60) tracking = false;
      else if (dx > 70) {
        fired = true;
        ref.current();
      }
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchcancel", stop, { passive: true });
    window.addEventListener("resize", stop);
    window.addEventListener("orientationchange", stop);
    window.visualViewport?.addEventListener("resize", stop);
    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchcancel", stop);
      window.removeEventListener("resize", stop);
      window.removeEventListener("orientationchange", stop);
      window.visualViewport?.removeEventListener("resize", stop);
    };
  }, [enabled]);
}

export function BackButton({ onClick, label = "Back" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="back-btn" onClick={onClick} aria-label={label === "Back" ? "Back" : `Back to ${label}`}>
      <Glyph name="back" size={22} />
      <span>{label}</span>
    </button>
  );
}

/** Confirm before discarding unsaved changes, including dialog back and swipe navigation. */
export function confirmDiscard(dirty: boolean, message = "Discard your unsaved changes?"): boolean {
  return !dirty || window.confirm(message);
}

/** A page's section tabs: one row that scrolls sideways. Keeps the open tab in view, and a mouse wheel over the row scrolls it. */
export function useTabRow(on: string | undefined) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("a.on")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [on]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Not React's onWheel: that listener is passive, and the page would scroll along.
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const was = el.scrollLeft;
      el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      if (el.scrollLeft !== was) e.preventDefault();
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [on]); // again when the row appears
  return ref;
}

/**
 * An editor's way out: asks first when `state` (its form) differs from how it was once the person first typed or tapped in it, so values
 * filled in while it loads aren't edits. `skip`: the edits are kept elsewhere (a draft opened from the assistant).
 */
export function useDiscardGuard(state: unknown, onClose: () => void, skip = false): () => void {
  const now = JSON.stringify(state), latest = useRef(now), first = useRef<string | null>(null);
  latest.current = now;
  useEffect(() => {
    const mark = () => { first.current ??= latest.current; };
    const kinds = ["pointerdown", "keydown", "beforeinput", "change"] as const;
    kinds.forEach((k) => document.addEventListener(k, mark, true));
    return () => kinds.forEach((k) => document.removeEventListener(k, mark, true));
  }, []);
  return () => { if (skip || confirmDiscard(first.current != null && first.current !== now)) onClose(); };
}

/** Full-screen dialog: fixed to the viewport so it is always visible on a phone. */
/** `bodyClassName`: e.g. "pinned" — the body fills the screen without scrolling and a child scrolls instead. */
export function FullScreen({ title, onClose, children, footer, bodyClassName }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; bodyClassName?: string }) {
  const [errorSlot, setErrorSlot] = useState<HTMLElement | null>(null);
  // Counts taps on the footer's buttons, so the same error shows again after another try at saving.
  const [footerTaps, setFooterTaps] = useState(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [isTop, setIsTop] = useState(true);
  const entryRef = useRef<DialogEntry | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    ensurePopListener();
    const active = document.activeElement;
    const opener = active instanceof HTMLElement || active instanceof SVGElement ? active : null;
    const entry: DialogEntry = { id: nextDialogId++, close: () => closeRef.current(), el: boxRef.current };
    entryRef.current = entry;
    dialogStack.push(entry);
    applyInert();
    // Focus into the dialog: a field that asked for it (autoFocus), else the title.
    if (!boxRef.current?.contains(document.activeElement)) titleRef.current?.focus({ preventScroll: true });
    // The timer: in case the browser never says the closed one's entry is gone.
    if (ignorePops > 0) { waiting.push(entry); setTimeout(() => { if (waiting.includes(entry)) pushWaiting(); }, 400); }
    else pushEntry(entry);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== entry) return;
      // Escape closes the dialog unless something inside used it first (a suggestion list closing, a menu).
      if (e.key === "Escape" && !e.defaultPrevented) closeRef.current();
      // Tab and Shift+Tab go round inside the dialog.
      if (e.key === "Tab" && boxRef.current) {
        const list = focusables(boxRef.current);
        if (!list.length) { e.preventDefault(); titleRef.current?.focus(); return; }
        const first = list[0], last = list[list.length - 1];
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === titleRef.current || !boxRef.current.contains(at))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (at === last || !boxRef.current.contains(at))) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey);
    const sync = () => setIsTop(dialogStack[dialogStack.length - 1] === entry);
    const iv = window.setInterval(sync, 250);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      const i = dialogStack.indexOf(entry);
      if (i >= 0) dialogStack.splice(i, 1);
      applyInert();
      // Back to what opened it (when it's still there and usable).
      if (opener && opener.isConnected && !opener.closest("[inert]")) opener.focus({ preventScroll: true });
      // Closed by a button (not by the back gesture): drop the history entry we added.
      if (history.state && history.state.brewlabDialogId === entry.id) {
        ignorePops++;
        history.back();
      }
    };
  }, []);

  // Edge swipe closes only the top-most dialog.
  useEdgeSwipeBack(() => {
    if (dialogStack[dialogStack.length - 1] === entryRef.current) closeRef.current();
  }, isTop);

  // Portal to <body>: iOS WebKit confines position:fixed overlays that live inside a scrolling
  // container (the touch layout's <main>) to that container — the dialog then sat under the
  // app header with its Back button hidden. At the document root it always covers the screen.
  return createPortal(
    <div className="fullscreen" role="dialog" aria-modal="true" aria-label={title} ref={boxRef}>
      <header className="fs-head">
        <BackButton onClick={() => closeRef.current()} />
        <h2 ref={titleRef} tabIndex={-1}>{title}</h2>
      </header>
      {/* Scrolls on small screens, so it can take focus too (keyboard scrolling). */}
      <DialogErrorSlot.Provider value={footer ? { el: errorSlot, taps: footerTaps } : null}>
        <div className={bodyClassName ? `fs-body ${bodyClassName}` : "fs-body"} tabIndex={0} role="region" aria-label={title}>{children}</div>
        {/* Errors from the form (ErrorBox) float as a card just above the buttons (their own layer, not in the footer),
            where they can't be scrolled out of sight, and go after a few seconds. */}
        {footer && <div className="fs-errors" ref={setErrorSlot} />}
        {footer && <footer className="fs-foot" onClickCapture={(e) => { if ((e.target as HTMLElement).closest("button")) setFooterTaps((n) => n + 1); }}>{footer}</footer>}
      </DialogErrorSlot.Provider>
    </div>,
    document.body,
  );
}

/**
 * The nearest dialog's place for errors, a layer just above its footer buttons (null outside a dialog, or in one without a
 * footer): an error at the end of a long scrolled form was out of sight when it appeared. `taps` counts footer button taps.
 */
const DialogErrorSlot = createContext<{ el: HTMLElement | null; taps: number } | null>(null);
/** How long a dialog's error card stays: a few seconds, longer for a long message. */
const errorMs = (text: string) => Math.min(10000, 5000 + Math.max(0, text.length - 80) * 40);

export function ErrorBox({ error }: { error: string | null }) {
  const slot = useContext(DialogErrorSlot);
  const [hidden, setHidden] = useState(false);
  const taps = slot?.taps ?? 0;
  // In a dialog the card goes after a few seconds; a new error, or another tap on the buttons, shows it again.
  useEffect(() => {
    setHidden(false);
    if (!slot?.el || !error) return;
    window.dispatchEvent(new Event("brewlab:form-error"));
    const t = setTimeout(() => setHidden(true), errorMs(error));
    return () => clearTimeout(t);
  }, [error, taps, slot?.el]);
  if (!error) return null;
  if (!slot) return <div className="error" role="alert">{error}</div>;
  if (!slot.el || hidden) return null;
  return createPortal(<div className="error error-card" role="alert" onClick={() => setHidden(true)}>{error}</div>, slot.el);
}

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

export const daysSince = (date: string | null | undefined) => {
  if (!date) return null;
  const d = new Date(date + "T00:00:00");
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today.getTime() - d.getTime()) / 86400000);
};

/** "Today", "Yesterday", "3 days ago", based on the device's calendar day. */
export function relativeDayLabel(iso: string): string {
  const d = new Date(iso);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const n = daysSince(day) ?? 0;
  return n <= 0 ? "Today" : n === 1 ? "Yesterday" : `${n} days ago`;
}

export const fmtTime = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * "⋯" overflow menu for secondary actions: an ARIA menu with its keyboard behaviour — opening moves
 * focus to the first item, ↑/↓ (and Home/End) move between items, Escape closes it and returns to
 * the button, Tab closes it.
 */
/** A "⋯" menu; with `icon` the button is a title-bar action (the "+" that offers new, import …). */
/** `part`: a new number starts a new section, set apart by a gap (a long menu reads as a few short ones). */
export interface MenuItem { label: string; onClick: () => void; danger?: boolean; testId?: string; part?: number }
export function Menu({ items, label = "More actions", icon, primary }: { items: MenuItem[]; label?: string; icon?: keyof typeof ICONS; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const itemEls = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  // Open downward, or upward when there's more room above; never past the visible area (the scroller, else the
  // window), scrolling inside when it's taller than that.
  const [place, setPlace] = useState<{ up: boolean; max: number; top?: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const pop = ref.current?.querySelector<HTMLElement>(".menu-pop");
    if (!pop || !btn.current || !ref.current) return;
    const b = btn.current.getBoundingClientRect(), at = ref.current.getBoundingClientRect();
    const box = btn.current.closest("main")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    const top = Math.max(box.top, 0) + 8, bottom = Math.min(box.bottom, window.innerHeight) - 8;
    const below = bottom - b.bottom - 4, above = b.top - top - 4, need = pop.offsetHeight; // 4: the gap to its button
    if (need <= below) setPlace({ up: false, max: below });
    else if (need <= above) setPlace({ up: true, max: above });
    else {
      // Fits neither side: slide it up over its own button, as far as needed (scrolling inside only if taller than the view).
      const y = Math.max(top, bottom - need);
      // Taller than the view: it ends halfway down a row, so it's plain that there's more to scroll to.
      const rows = need > bottom - y ? itemEls().map((el) => el.offsetTop + el.offsetHeight / 2).filter((mid) => mid <= bottom - y) : [];
      setPlace({ up: false, max: rows.length ? rows[rows.length - 1] : bottom - y, top: y - at.top });
    }
  }, [open, items.length]);
  const placed = place != null;
  useEffect(() => {
    if (!open || !placed) return; // focus once it's placed (it's hidden while measured)
    itemEls()[0]?.focus({ preventScroll: true });
    const outside = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    // The page scrolled under it (a mouse wheel or trackpad): its room has changed, so it closes, as iOS's own do.
    const at = btn.current?.getBoundingClientRect().top ?? 0;
    const scrolled = (e: Event) => {
      if (ref.current?.contains(e.target as Node) || !(e.target as Node).contains(ref.current)) return;
      if (Math.abs((btn.current?.getBoundingClientRect().top ?? at) - at) < 4) return; // a scroll from before it opened
      if (ref.current?.contains(document.activeElement)) btn.current?.focus({ preventScroll: true });
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("scroll", scrolled, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("scroll", scrolled, true); };
  }, [open, placed]);
  // Keep the open menu on screen sideways: it hangs from the button's right edge, so a ⋯ near the left (an opened recipe's
  // Brew · Edit · ⋯) would run off that side. Up/down placement is `place` above.
  useLayoutEffect(() => {
    const pop = ref.current?.querySelector<HTMLElement>(".menu-pop");
    if (!open || !pop || !place) return;
    pop.style.transform = "";
    pop.style.animation = "none"; // measured at its full size, not while it grows
    const r = pop.getBoundingClientRect();
    pop.style.animation = "";
    const margin = 8, vw = document.documentElement.clientWidth;
    let dx = 0;
    if (r.left < margin) dx = margin - r.left;
    if (r.right + dx > vw - margin) dx -= r.right + dx - (vw - margin);
    if (dx) pop.style.transform = `translateX(${Math.round(dx)}px)`;
  }, [open, place]);
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) return;
    const list = itemEls();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus(); };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  };
  return (
    <div className={open ? "menu open" : "menu"} ref={ref} onKeyDown={onKey}>
      {icon
        ? <button ref={btn} type="button" className={`icon-action ${primary ? "primary" : ""}`} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Glyph name={icon} /></button>
        : <button ref={btn} className="icon-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Glyph name="more" size={22} /></button>}
      {open && (
        <div className={`menu-pop${place?.up ? " up" : ""}`} role="menu" aria-label={label} style={place ? { maxHeight: place.max, ...(place.top != null ? { top: place.top } : {}) } : { visibility: "hidden" }}>
          {items.map((it, i) => (
            <button key={it.label} role="menuitem" tabIndex={-1} className={[it.danger && "danger", i > 0 && it.part !== items[i - 1].part && "starts-part"].filter(Boolean).join(" ")} data-testid={it.testId} onClick={() => {
              btn.current?.focus({ preventScroll: true });
              setOpen(false);
              it.onClick();
            }}>{it.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Page header actions ------------------------------ */

/** Title-bar actions. The App renders the buttons for the current route itself (so they can't
    go missing); a button fires a named action and the visible page handles it. */
export type PageAction = "new-recipe" | "open-coffeejson" | "add-library-recipes" | "add-bag" | "log-brew" | "use-coffee" | "add-caffeine" | "add-gear" | "add-custom-gear" | "add-water" | "add-own-water" | "import-brewlink" | "sync-aiden";
export const fireAction = (name: PageAction) => window.dispatchEvent(new CustomEvent("brewlab:action", { detail: name }));
export function useAction(name: PageAction, fn: () => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const h = (e: Event) => {
      if ((e as CustomEvent).detail === name) ref.current();
    };
    window.addEventListener("brewlab:action", h);
    return () => window.removeEventListener("brewlab:action", h);
  }, [name]);
}

const ICONS = {
  plus: "M12 5v14M5 12h14",
  calc: "M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm1 4h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h.01M12 19h4",
  filter: "M3 5h18l-7 8v6l-4 2v-8L3 5Z",
  camera: "M4 8a2 2 0 0 1 2-2h1.8l1.4-2h5.6l1.4 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Zm8 7.5a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5Z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.35-4.35",
  star: "m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z",
  edit: "M4 20h4L19 9l-4-4L4 16v4Zm9-13 4 4",
  close: "M6 6l12 12M18 6 6 18",
  more: NAV_ICONS.more,
  sort: "M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  back: "m15 5-7 7 7 7",
  next: "m9 5 7 7-7 7",
  frozen: "M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5",
} as const;
export function Glyph({ name, filled = false, size = 20 }: { name: keyof typeof ICONS; filled?: boolean; size?: number }) {
  return <Icon d={ICONS[name]} size={size} filled={filled} />;
}
export function IconButton({ label, icon, onClick, primary = false }: { label: string; icon: keyof typeof ICONS; onClick: () => void; primary?: boolean }) {
  return (
    <button type="button" className={`icon-action ${primary ? "primary" : ""}`} aria-label={label} title={label} onClick={onClick}>
      <Glyph name={icon} />
    </button>
  );
}
/** Search input with a leading magnifier. */
/** A rounded search field; `action` (e.g. a filter button) sits inside it on the right. */
export function SearchInput({ value, onChange, placeholder, label, action }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; action?: React.ReactNode }) {
  return (
    <div className={`search-wrap${action ? " has-action" : ""}`}>
      <Glyph name="search" size={18} />
      <input type="search" placeholder={placeholder} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
      {action && <div className="search-action">{action}</div>}
    </div>
  );
}

/* ------------------------------ Temperature (stored °C, shown in the chosen unit) ------------------------------ */

export const cToF = (c: number) => (c * 9) / 5 + 32;
export const fToC = (f: number) => Math.round(((f - 32) * 5) / 9 * 10) / 10;
export function useTemp() {
  const { settings } = useData();
  const unit = settings.tempUnit;
  return {
    unit,
    label: `°${unit}`,
    fmt: (c: number | null | undefined) => (c == null ? "" : unit === "F" ? `${Math.round(cToF(c))}°F` : `${Math.round(c * 10) / 10}°C`),
  };
}
/** The household's currency and amounts written in it: `fmt` always with its decimals; `tick` for a chart's scale, plain on a whole amount. */
export function useMoney() {
  const code = useData().settings.currency ?? DEFAULT_CURRENCY;
  return useMemo(() => ({ code, decimals: currencyDecimals(code), fmt: (n: number) => fmtMoney(n, code), tick: (n: number) => fmtMoney(n, code, { whole: true }) }), [code]);
}
/**
 * A price an import or lookup found, as it's told under the form: converted (what the source said, the rate and its day), or left
 * out because its currency isn't stated or has no rate. Null when it was filled as it is.
 */
export function foundPriceNote(d: { price?: unknown; priceCurrency?: unknown; priceFrom?: any } | undefined, code: string): string | null {
  if (d?.price == null) return null;
  if (d.priceFrom) return `Price: ${priceFromWords(d.priceFrom as PriceFrom, fmtDate)}. Change it if you paid something else.`;
  const from = currencyCode(d.priceCurrency);
  if (from === code) return null;
  return from ? `The page's price is ${fmtMoney(Number(d.price), from, { named: true })}. There's no exchange rate for it, so it wasn't filled in: enter what you paid.`
    : `The page's price is ${d.price}, but it doesn't say in which currency, so it wasn't filled in: check the page and enter what you paid.`;
}

/** The person's elevation unit (settings.elevationUnit) and elevations formatted in it. */
export function useElevation() {
  const { settings } = useData();
  const unit: ElevationUnit = settings.elevationUnit ?? "m";
  return { unit, fmt: (e: Partial<Elevation> | null | undefined) => fmtElevation(e, unit) };
}
/** The bags with their elevation bands in the person's unit and band size (settings.elevationBand), for filters and charts. */
export function useBandedBags(): (Bag & { elevationBands: string[] })[] {
  const { bags, settings } = useData();
  const unit: ElevationUnit = settings.elevationUnit ?? "m";
  return useMemo(() => withElevationBands(bags, unit, settings.elevationBand), [bags, unit, settings.elevationBand]);
}
/**
 * Elevation: a low and an optional high, typed in the person's unit and kept in metres (src/shared/elevation.ts). The boxes
 * are `${id}Low` (the row's label points at it) and `${id}High`.
 */
export function ElevationInput({ id, low, high, onChange }: { id: string; low: number | null; high: number | null; onChange: (low: number | null, high: number | null) => void }) {
  const { unit } = useElevation();
  const show = (m: number | null) => (m == null ? null : inUnit(m, unit));
  const max = inUnit(MAX_ELEVATION_M, unit);
  // A top below the bottom can't be saved: said here, tied to the top's box (the save's error says it too).
  const reversed = low != null && high != null && high < low;
  const topOnly = low == null && high != null;
  return (
    <div className="elev-range">
      {/* Short placeholders: at 320 px each box is about five characters wide. */}
      <UnitInput unit={unit} id={`${id}Low`} aria-label={`Elevation (${unit === "ft" ? "feet" : "meters"}), or the bottom of a range`} value={show(low)} decimals={0} min={0} max={max} placeholder="low"
        onChange={(n) => onChange(n == null ? null : fromUnit(n, unit), high)} />
      <span aria-hidden="true">–</span>
      <UnitInput unit={unit} id={`${id}High`} aria-label={`Elevation, top of the range (optional, ${unit === "ft" ? "feet" : "meters"})`} value={show(high)} decimals={0} min={0} max={max} placeholder="high"
        aria-describedby={reversed || topOnly ? `${id}-order` : undefined}
        onChange={(n) => onChange(low, n == null ? null : fromUnit(n, unit))} />
      {(reversed || topOnly) && <span className="error small elev-error" id={`${id}-order`} role="alert">{reversed ? "The top is below the bottom." : "A single elevation goes in the first box."}</span>}
    </div>
  );
}

/** A price: the currency inside the box, always with the decimals that currency is written with (2; yen 0). */
export function PriceInput({ currency, ...p }: Omit<Parameters<typeof NumInput>[0], "decimals" | "fixed"> & { currency: string }) {
  return <UnitInput {...p} unit={currency} decimals={currencyDecimals(currency)} fixed />;
}
/** A number with its unit inside the box, at the right edge, so boxes under each other line up whatever they count. */
export function UnitInput({ unit, ...p }: Parameters<typeof NumInput>[0] & { unit: string }) {
  return <span className="with-suffix unit-box"><NumInput {...p} aria-describedby={[p["aria-describedby"], p.id && `${p.id}-unit`].filter(Boolean).join(" ") || undefined} /><span className="suffix" id={p.id && `${p.id}-unit`}>{unit}</span></span>;
}

/** A date with a × that empties it: a phone's date picker often can't. */
export function DateInput({ value, onChange, label, always, ...p }: {
  id?: string; value: string; onChange: (v: string) => void; /** What the × clears. */ label?: string; /** There's always a date (a brew's day), so no ×. */ always?: boolean;
  min?: string; max?: string; "aria-label"?: string;
}) {
  const box = <input type="date" {...p} value={value} onChange={(e) => onChange(e.target.value)} />;
  if (always) return box;
  // The × is always there, disabled while it's empty: phones' date pickers often can't empty a date. Focus goes back to the box only with a
  // mouse or keyboard: on a touch screen that would open the picker.
  return <div className="date-clear">{box}
    <RemoveButton testId={p.id && `${p.id}-clear`} label={`Clear ${label}`} title="Clear" disabled={!value} onClick={() => { onChange(""); if (p.id && matchMedia("(pointer: fine)").matches) document.getElementById(p.id)?.focus(); }} /></div>;
}

/** A moment as two rows, its day and its time, each in the usual column. `value`: "2026-01-31T08:30" (a part left out isn't a valid time); `clear`: it can be empty. */
export function WhenFields({ id, label, value, onChange, max, clear }: { id: string; label: string; value: string; onChange: (v: string) => void; max?: string; clear?: boolean }) {
  const [day = "", time = ""] = value.split("T"), now = () => new Date().toTimeString().slice(0, 5);
  const setDay = (d: string) => onChange(d ? `${d}T${time || now()}` : "");
  return <>
    <Field label={label} htmlFor={id}><DateInput id={id} always={!clear} label={label.toLowerCase()} value={day} max={max?.split("T")[0]} onChange={setDay} /></Field>
    <Field label="Time" htmlFor={`${id}-time`}><input id={`${id}-time`} type="time" aria-label={`${label}, time`} value={time} disabled={!day} onChange={(e) => onChange(`${day}T${e.target.value}`)} /></Field>
  </>;
}

/** Temperature field: the database keeps °C; the user types in their unit. */
export function TempInput({ id, value, onChange }: { id: string; value: number | null; onChange: (c: number | null) => void }) {
  const { limits } = useData();
  const { unit, label } = useTemp();
  const lim = limits?.tempC;
  const f = unit === "F";
  return (
    <div className="with-suffix"><NumInput
      id={id}
      value={value == null ? null : f ? Math.round(cToF(value)) : value}
      onChange={(n) => onChange(n == null ? null : f ? fToC(n) : n)}
      min={lim ? (f ? Math.floor(cToF(lim.min)) : lim.min) : undefined}
      max={lim ? (f ? Math.ceil(cToF(lim.max)) : lim.max) : undefined}
      decimals={0}
    /><span className="suffix">{label}</span></div>
  );
}

/** Copy text from a tap. The clipboard API only exists on https (or localhost); over plain http on the local network
    (how many people reach Brewlab) fall back to selecting a hidden text box and the older copy command, which
    browsers, iOS Safari included, still allow during a tap. False when neither worked. */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.setAttribute("data-dialog-exempt", "");
  ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;"; // 16px: iOS doesn't zoom
  const active = document.activeElement as HTMLElement | null;
  // Inside a dialog everything else under <body> is inert, so the box goes in the open dialog when there is one.
  (document.querySelector(".fullscreen:last-of-type") ?? document.body).appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  active?.focus?.({ preventScroll: true });
  return ok;
}

/** A textarea as tall as its text (one line when empty): long step details wrap instead of running off the side. */
/** A textarea that grows with its text. `singleLine`: one line of text that still wraps on screen (a step's name):
    Enter adds no line break and pasted line breaks become spaces. */
export function AutoTextarea({ value, singleLine, onChange, onKeyDown, className, boxRef, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; singleLine?: boolean; boxRef?: React.RefObject<HTMLTextAreaElement> }) {
  const own = useRef<HTMLTextAreaElement>(null), ref = boxRef ?? own;
  const fit = () => { const el = ref.current; if (!el) return; el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; };
  useLayoutEffect(fit, [value]);
  useEffect(() => { const ro = new ResizeObserver(fit); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, []);
  return <textarea ref={ref} rows={1} value={value} enterKeyHint={singleLine ? "done" : undefined} className={`auto-grow ${singleLine ? "one-line" : ""} ${className ?? ""}`} {...rest}
    onKeyDown={(e) => { if (singleLine && e.key === "Enter") e.preventDefault(); onKeyDown?.(e); }}
    onChange={(e) => { if (singleLine && /[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*[\r\n]+\s*/g, " "); onChange?.(e); }} />;
}

/** Shown where grind moves are sized while a grinder's burr contact point isn't set (0 is assumed). */
export function ContactAssumedNote({ grinder }: { grinder: { name: string; grindRanges?: unknown } | null | undefined }) {
  if (!grinder || !contactAssumed(grinder as Parameters<typeof contactAssumed>[0])) return null;
  return <p className="muted small" data-testid="contact-assumed">
    Grind moves assume {grinder.name}'s burrs touch at 0. If they touch at another setting, set <em>Burrs touch at</em> in{" "}
    <a href="#/brew/gear">Gear</a> → {grinder.name} → Edit so the moves are sized right.
  </p>;
}

let closeOpenCard: (() => void) | null = null;
/**
 * Cards that open in a list (recipes, gear, filters): one at a time (owner's choice 2026-12-27). Opening one closes the other, and the
 * card tapped stays where it is on screen, also when the one that closed was above it.
 */
export function useOneOpen(): { ref: React.RefObject<HTMLElement>; open: boolean; toggle: () => void } {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => () => { if (closeOpenCard === close) closeOpenCard = null; }, [close]);
  const toggle = () => {
    if (open) { closeOpenCard = null; setOpen(false); return; }
    const top = () => ref.current?.getBoundingClientRect().top ?? 0, before = top();
    flushSync(() => { closeOpenCard?.(); setOpen(true); });
    closeOpenCard = close;
    const moved = top() - before, main = document.querySelector("main");
    if (Math.abs(moved) >= 1) (main && main.scrollHeight > main.clientHeight && getComputedStyle(main).overflowY !== "visible" ? main : window).scrollBy(0, moved);
  };
  return { ref, open, toggle };
}
