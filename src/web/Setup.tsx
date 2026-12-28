// First-run setup: welcome → brewers → grinders → preferences → starter recipes → Discover.
// Every step can be skipped; More → Settings → "Run setup again" brings it back (data is kept).
import { BLADE_GRINDER, bladeWords, isBlade } from "../shared/blade";
import { useMe, useIsAdmin } from "./Auth";
import { currencyCodes, currencyName, fmtMoney } from "../shared/money";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type CoffeeFilter, type FilterCatalog, type Gear } from "./api";
import { filterFitsBrewer } from "../shared/coffeefilter";
import { fmtGrind } from "../shared/grind";
import { DEFAULT_BAND } from "../shared/elevation";
import { AiProvider, AiSettings } from "./AiProvider";
import { Wordmark } from "./Logo";
import { FilterLibraryList, libraryFits, useFilterCatalog } from "./brew/Filters";
import { CATEGORY_LABELS, GearLibraryBrowser, type LibGear } from "./GearLibrary";
import { PrefsEditor, ResetPrefs } from "./discover/Taste";
import { Switch, useData, BackButton, NumInput, Field, useEdgeSwipeBack, useTemp, type Settings, CardHead, FullScreen, SCREEN_CHANGED } from "./ui";

interface Template {
  id: string; name: string; method: string; credit: string | null; brewerId: string | null; brewerName: string | null; grinderName: string | null;
  grindSetting: number | null; grindSize?: string | null; grinderId: string | null; doseG: number; waterG: number; tempC: number | null; alreadyAdded: boolean;
}

export { CATEGORY_LABELS };
const BREWER_CATEGORIES = Object.keys(CATEGORY_LABELS).filter((c) => !c.endsWith("grinder") && c !== "other");

/** Brewers, grinders and filters each have their own page. Filters only shows when the library has some for the brewers just added. */
const HOUSEHOLD_STEPS = ["Welcome", "Brewers", "Grinders", "Filters", "Preferences", "Starter recipes", "Discover"] as const;
/** Someone new in the household: the gear is already set up, so just their own preferences. */
const MEMBER_STEPS = ["Welcome", "Preferences", "Starter recipes", "Discover"] as const;

/**
 * First-run setup. `member`: a person's own short welcome the first time they sign in to a
 * household that's already set up (their units, starter recipes for the household's gear, Discover).
 */
export function Setup({ member = false }: { member?: boolean } = {}) {
  const { setup, reloadSetup, reload, act, gear } = useData();
  const { me, reload: reloadMe } = useMe();
  const cat = useFilterCatalog();
  // Each step is a history entry, so the browser's Back goes to the one before, and a reload stays on it.
  const at = (): string => { const n = history.state?.brewlabSetup; return typeof n === "string" && (member ? MEMBER_STEPS as readonly string[] : HOUSEHOLD_STEPS).includes(n) ? n : "Welcome"; };
  // By name, not number: the list grows by a step when a brewer that takes filters is added.
  const [name, setName] = useState(at);
  const STEPS: readonly string[] = member ? MEMBER_STEPS : HOUSEHOLD_STEPS.filter((s) => s !== "Filters" || name === s || libraryFits(cat, gear));
  const step = STEPS.indexOf(name);
  const mainRef = useRef<HTMLElement>(null);
  const show = (s: string) => {
    setName(s);
    window.dispatchEvent(new Event(SCREEN_CHANGED));
    window.scrollTo(0, 0);
    mainRef.current?.scrollTo(0, 0);
  };
  const entries = () => (at() === "Welcome" ? 0 : Number(history.state?.brewlabSetupEntries) || 0);
  const goto = (n: number) => {
    if (n === step - 1) return history.back(); // the entry this step added
    history.pushState({ brewlabSetup: STEPS[n], brewlabSetupEntries: entries() + 1 }, "");
    show(STEPS[n]);
  };
  const shown = useRef(name);
  shown.current = name;
  useEffect(() => {
    // A dialog's own entry (it carries no step) and the way back out of one change nothing here.
    const on = () => { if (!history.state?.brewlabDialogDepth && at() !== shown.current) show(at()); };
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Setup is over: Back from the app doesn't walk through its steps. */
  const leaveSteps = async () => {
    const n = entries();
    if (!n) return;
    await new Promise<void>((done) => { const t = setTimeout(done, 500); window.addEventListener("popstate", () => { clearTimeout(t); done(); }, { once: true }); shown.current = "Welcome"; history.go(-n); });
  };
  const finish = () =>
    act(async () => {
      await api.post(member ? "/api/auth/me/welcomed" : "/api/setup/complete");
      await leaveSteps();
      await Promise.all([reloadSetup(), reload(), reloadMe()]);
      location.hash = "#/brew/recipes";
    });
  useEdgeSwipeBack(() => step > 0 && goto(step - 1), step > 0);
  const next = () => (step < STEPS.length - 1 ? goto(step + 1) : finish());

  return (
    <div className="shell setup" data-testid="setup" data-step={name} data-mode={member ? "member" : "household"}>
      <header className="top">
        <div className="pagebar">
          {step > 0 && <BackButton onClick={() => goto(step - 1)} />}
          <h1>{step === 0 ? (member ? `Welcome, ${me.user?.name ?? ""}` : "Welcome") : name}</h1>
          <div className="head-actions">
            {step > 0 && <span className="muted small" aria-label={`Step ${step} of ${STEPS.length - 1}`}>{step}/{STEPS.length - 1}</span>}
          </div>
        </div>
      </header>
      <main ref={mainRef}>
        <div className="stack setup-body">
          {step === 0 && (member ? <MemberWelcome onStart={next} onSkip={finish} /> : <Welcome empty={setup?.empty ?? true} onFresh={next} onDone={finish} />)}
          {name === "Brewers" && <GearStep kind="brewer" />}
          {name === "Filters" && <FiltersStep />}
          {name === "Grinders" && <GearStep kind="grinder" />}
          {name === "Preferences" && <section className="card" aria-label="Preferences"><PrefsForm /></section>}
          {name === "Starter recipes" && <RecipesStep onAdded={next} />}
          {name === "Discover" && <DiscoverStep member={member} />}
          {step > 0 && name !== "Starter recipes" && (
            <div className="setup-nav">
              <button className="primary block" onClick={next}>{step === STEPS.length - 1 ? "Finish setup" : "Next"}</button>
              {step < STEPS.length - 1 && <button className="link" onClick={next}>Skip this step</button>}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

/* ------------------------------ 0 · Welcome ------------------------------ */

function Welcome({ empty, onFresh, onDone }: { empty: boolean; onFresh: () => void; onDone: () => void }) {
  const { act, reload, reloadSetup } = useData();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const demo = async () => {
    setBusy(true);
    const ok = await act(async () => {
      await api.post("/api/setup/demo");
      await reload();
    }, "Demo data loaded — everything in it is fictional");
    setBusy(false);
    if (ok) onDone();
  };
  const restore = async (f: File) => {
    setBusy(true);
    const ok = await act(async () => {
      let data: unknown;
      try {
        data = JSON.parse(await f.text());
      } catch {
        throw new Error("That file isn't valid JSON — choose a Brewlab export (.json).");
      }
      await api.post("/api/setup/restore", data);
      await Promise.all([reload(), reloadSetup()]);
    }, "Backup restored");
    setBusy(false);
    if (ok) location.hash = "#/brew/recipes";
  };
  if (!empty)
    return (
      <>
        <p>Setting things up again. Nothing you already have is removed — add gear, change preferences or pick more starter recipes. </p>
        <button className="primary block" onClick={onFresh}>Start</button>
        <button className="block" onClick={onDone}>Exit setup</button>
      </>
    );
  return (
    <>
      <Wordmark height={64} className="welcome-logo" />
      <p>Brewlab keeps your recipes, grind settings, beans and brews in one place, and converts grind settings between your grinders.</p>
      <p className="muted small">A few quick steps set it up around your gear. Every step can be skipped and changed later.</p>
      <div className="choice-list">
        <button className="choice primary" onClick={onFresh} disabled={busy}>
          <strong>Set up my gear</strong>
          <span>Pick your brewers and grinders and get recipes that fit them.</span>
        </button>
        <button className="choice" onClick={demo} disabled={busy}>
          <strong>Explore with demo data</strong>
          <span>A sample setup with fictional coffees. You can run setup later from More → Settings.</span>
        </button>
        <button className="choice" onClick={() => file.current?.click()} disabled={busy}>
          <strong>Restore an export</strong>
          <span>The JSON file from your other Brewlab: Settings → Data → Export all data (JSON).</span>
        </button>
      </div>
      <input ref={file} type="file" accept="application/json,.json" hidden aria-label="Brewlab export file"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = ""; }} />
    </>
  );
}

/* ------------------------------ 1–2 · Gear ------------------------------ */

function GearStep({ kind }: { kind: "brewer" | "grinder" }) {
  const { gear, reload, act } = useData();
  const [lib, setLib] = useState<LibGear[] | null>(null);
  const [custom, setCustom] = useState(false);
  const load = () => api.get<{ gear: LibGear[] }>("/api/catalog").then((c) => setLib(c.gear));
  useEffect(() => {
    load().catch(() => setLib([]));
  }, []);
  const mineFor = (id: string) => gear.find((g) => g.catalogId === id);
  const toggle = (g: LibGear) => {
    const mine = mineFor(g.id);
    if (mine && !confirm(`Remove ${mine.name} from your gear? Recipes that use it are kept.`)) return;
    return act(async () => {
      if (mine) await api.del(`/api/gear/${encodeURIComponent(mine.id)}`);
      else await api.post("/api/gear/from-catalog", { catalogId: g.id });
      await reload(["gear"]);
      await load();
    });
  };
  const yours = gear.filter((g) => (kind === "grinder" ? g.type === "grinder" : g.type !== "grinder"));

  return (
    <>
      <p className="hint">
        {kind === "brewer" ? "What do you brew with? Tap to add." : "Which grinders do you use? Library grinders come with grind ranges, so settings convert between them."}
      </p>
      {yours.length > 0 && (
        <p className="small" data-testid="setup-yours"><strong>Yours:</strong> {yours.map((g) => g.name).join(", ")}</p>
      )}
      <GearLibraryBrowser items={lib} kind={kind} emptyHint="Nothing in the library matches — add it as your own below."
        row={(g) => {
          const on = Boolean(mineFor(g.id));
          return (
            <>
              <div className="lib-main">
                <strong>{g.name}</strong>
                {kind === "grinder" && (
                  <span className="muted small">{g.hasRanges ? `Converts for ${g.methods.length} method${g.methods.length === 1 ? "" : "s"}` : isBlade(g) ? "No dial: grind by size and time" : "No grind ranges yet"}</span>
                )}
              </div>
              <button className={on ? "small-btn on" : "small-btn"} aria-pressed={on} onClick={() => toggle(g)} aria-label={on ? `Remove ${g.name}` : `Add ${g.name}`}>
                {on ? "✓ Added" : "Add"}
              </button>
            </>
          );
        }} />
      {custom ? (
        kind === "brewer" ? <CustomBrewer onDone={() => setCustom(false)} /> : <CustomGrinder onDone={() => setCustom(false)} />
      ) : (
        <button className="block" onClick={() => setCustom(true)}>{kind === "brewer" ? "Not listed? Add your own brewer" : "Not listed? Add your own grinder"}</button>
      )}
    </>
  );
}

function FiltersStep() {
  const { filters } = useData();
  return (
    <>
      <p className="hint">Which filters do you use? These fit your brewers. Different papers brew at different speeds, so Brewlab keeps track of which one made each cup.</p>
      {filters.length > 0 && <p className="small" data-testid="setup-filters"><strong>Yours:</strong> {filters.map((f) => f.name).join(", ")}</p>}
      <FilterLibraryList setup />
    </>
  );
}

function CustomBrewer({ onDone }: { onDone: () => void }) {
  const { reload, act } = useData();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("cone-dripper");
  const save = () =>
    act(async () => {
      await api.post("/api/gear", { name: name.trim(), type: "brewer", category });
      await reload(["gear"]);
      onDone();
    }, `Added ${name.trim()}`);
  return (
    <section className="card stack" data-testid="custom-brewer">
      <h2>Your own brewer</h2>
      <Field label="Name" htmlFor="cb-name"><input id="cb-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kalita Wave 185" /></Field>
      <Field label="Kind" htmlFor="cb-cat" hint="Used to suggest recipes that fit it.">
        <select id="cb-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
          {BREWER_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </select>
      </Field>
      <div className="row-actions">
        <button className="link" onClick={onDone}>Cancel</button>
        <button className="primary" disabled={!name.trim()} onClick={save}>Add brewer</button>
      </div>
    </section>
  );
}

const UNIT_CHOICES = [
  { value: "clicks", label: "Clicks", step: 1 },
  { value: "rotations", label: "Rotations", step: 0.1 },
  { value: "", label: "Numbered dial", step: 0.5 },
];

/** Custom grinder + calibration helper: one familiar setting proposes a pour-over range. */
function CustomGrinder({ onDone }: { onDone: () => void }) {
  const { reload, act } = useData();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("hand-grinder");
  const [units, setUnits] = useState("clicks");
  const [v60, setV60] = useState<number | null>(null);
  const [low, setLow] = useState<number | null>(null);
  const [high, setHigh] = useState<number | null>(null);
  const step = UNIT_CHOICES.find((u) => u.value === units)!.step;
  const round = (n: number) => Math.round(Math.round(n / step) * step * 1000) / 1000;
  // ±10% around the setting they use, at least one step either side — a starting point they adjust.
  const propose = (v: number | null) => {
    setV60(v);
    if (v == null || v <= 0) return;
    const d = Math.max(step, round(v * 0.1));
    setLow(round(v - d));
    setHigh(round(v + d));
  };
  const blade = category === BLADE_GRINDER;
  const valid = !blade && low != null && high != null && low <= high;
  const save = () =>
    act(async () => {
      await api.post("/api/gear", {
        name: name.trim(), type: "grinder", category, units: blade ? null : units,
        grindRanges: valid ? { step, ...(units === "clicks" ? {} : { stepless: true }), methods: { pourover: { low, high } } } : null,
      });
      await reload(["gear"]);
      onDone();
    }, `Added ${name.trim()}`);
  return (
    <section className="card stack" data-testid="custom-grinder">
      <h2>Your own grinder</h2>
      <Field label="Name" htmlFor="cg-name"><input id="cg-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Comandante C40" /></Field>
      <div className="grid2">
        <Field label="Kind" htmlFor="cg-cat">
          <select id="cg-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="hand-grinder">Hand grinder</option>
            <option value="electric-grinder">Electric grinder</option>
            <option value="blade-grinder">Blade grinder</option>
          </select>
        </Field>
        {!blade && <Field label="Settings are in" htmlFor="cg-units">
          <select id="cg-units" value={units} onChange={(e) => { setUnits(e.target.value); setLow(null); setHigh(null); setV60(null); }}>
            {UNIT_CHOICES.map((u) => <option key={u.label} value={u.value}>{u.label}</option>)}
          </select>
        </Field>}
      </div>
      {blade && <p className="hint" data-testid="cg-blade">It has no dial, so your recipes and brews get a grind size and, if you time it, a grind time.</p>}
      {!blade && <Field label="What setting do you use for a V60 / pour-over?" htmlFor="cg-v60" info="Optional — skip it and the grinder still works; you just type settings yourself.">
        <NumInput id="cg-v60" value={v60} onChange={propose} decimals={2} />
      </Field>}
      {!blade && (low != null || high != null) && (
        <div className="stack" data-testid="calibration">
          <p className="small">Proposed pour-over range — adjust it to match your dial. Conversions use where a setting sits inside this range.</p>
          <div className="grid2">
            <Field label="Finest pour-over" htmlFor="cg-low"><NumInput id="cg-low" value={low} onChange={setLow} decimals={2} /></Field>
            <Field label="Coarsest pour-over" htmlFor="cg-high"><NumInput id="cg-high" value={high} onChange={setHigh} decimals={2} /></Field>
          </div>
          {!valid && <p className="error small">The finest setting must be at or below the coarsest.</p>}
          <p className="muted small">Other methods (espresso, French press…) can be added later under Gear, if you know them.</p>
        </div>
      )}
      <div className="row-actions">
        <button className="link" onClick={onDone}>Cancel</button>
        <button className="primary" disabled={!name.trim() || (!blade && low != null && !valid)} onClick={save}>Add grinder</button>
      </div>
    </section>
  );
}

/* ------------------------------ 3 · Preferences (also More → Settings) ------------------------------ */

export function PrefsForm() {
  const { settings, saveSettings, act } = useData();
  const set = (patch: Partial<Settings>) => act(() => saveSettings(patch));
  const Seg = <T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: { v: T; l: string }[]; onPick: (v: T) => void }) => (
    <div className="pref-row">
      <span>{label}</span>
      <div className="seg big" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.v)} type="button" className={value === o.v ? "on" : ""} aria-pressed={value === o.v} onClick={() => onPick(o.v)}>{o.l}</button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="stack" data-testid="prefs">
      <CurrencyField />
      <Seg label="Water" value={settings.waterUnit} options={[{ v: "g", l: "grams" }, { v: "oz", l: "ounces" }]} onPick={(v) => set({ waterUnit: v })} />
      <Seg label="Temperature" value={settings.tempUnit} options={[{ v: "C", l: "°C" }, { v: "F", l: "°F" }]} onPick={(v) => set({ tempUnit: v })} />
      {/* A band size is in the unit it was typed in, so switching the unit goes back to that unit's default. */}
      <Seg label="Elevation" value={settings.elevationUnit ?? "m"} options={[{ v: "m", l: "metres" }, { v: "ft", l: "feet" }]} onPick={(v) => set({ elevationUnit: v, elevationBand: null })} />
      <ElevationBandField key={`${settings.elevationUnit}-${settings.elevationBand}`} onSave={(n) => set({ elevationBand: n })} />
      <Seg label="Default ratio" value={settings.defaultRatio} options={[13, 14, 15, 16, 17].map((r) => ({ v: r, l: `1:${r}` }))} onPick={(v) => set({ defaultRatio: v })} />
      <p className="muted small">The brew timer always reads grams. Each device can still flip g/oz on any water field.</p>
    </div>
  );
}

/** Offered first; every other currency follows. */
const COMMON_CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "NZD", "CHF", "JPY"];
/**
 * The household's currency (the admin's to change). It says what prices are in: changing it relabels the prices already
 * saved and converts none of them, so with prices in the Stash it asks first.
 */
function CurrencyField() {
  const { settings, saveSettings, act, bags } = useData();
  const admin = useIsAdmin();
  const code = settings.currency;
  const all = useMemo(() => currencyCodes().map((c) => ({ c, l: `${c} · ${currencyName(c)}` })), []);
  const opt = (c: string) => <option key={c} value={c}>{all.find((x) => x.c === c)?.l ?? c}</option>;
  const { me } = useMe();
  // Bags kept to themselves by others in the household: their prices change too, unseen here.
  const unseen = settings.sharing?.stash === false && (me.household?.length ?? 0) > 1;
  const priced = bags.filter((b) => b.price != null);
  const pick = (next: string) => {
    if (next === code) return;
    const n = priced.length, was = priced[0]?.price ?? 0;
    if (n && !confirm(`Show prices in ${next}? ${n === 1 ? "The price" : `The ${n} prices`} already saved keep${n === 1 ? "s its" : " their"} number, so ${fmtMoney(was, code, { named: true })} becomes ${fmtMoney(was, next, { named: true })}. Nothing is converted.`)) return;
    if (!n && unseen && !confirm(`Change the household's currency to ${next}? Prices others have saved keep their number and are shown in ${next}. Nothing is converted.`)) return;
    act(() => saveSettings({ currency: next }), `Prices are now in ${next}`);
  };
  return (
    <>
      <div className="pref-row">
        <label htmlFor="pref-currency">Currency</label>
        {admin ? <select id="pref-currency" className="pref-select" value={code} onChange={(e) => pick(e.target.value)}>
          <optgroup label="Common">{COMMON_CURRENCIES.map(opt)}</optgroup>
          <optgroup label="All currencies">{all.filter((x) => !COMMON_CURRENCIES.includes(x.c)).map((x) => opt(x.c))}</optgroup>
        </select> : <span id="pref-currency">{currencyName(code)} ({code})</span>}
      </div>
      <p className="muted small">{admin ? "" : "The household's admin sets this. "}What bag prices and costs are in. A price in another currency, from a roaster's page or the assistant, is converted when it's added.</p>
    </>
  );
}

/** How wide the elevation groups are (filters, Taste's group-by, Your coffee), in the person's unit; saved when the box is left. */
function ElevationBandField({ onSave }: { onSave: (n: number | null) => void }) {
  const { settings } = useData();
  const unit = settings.elevationUnit ?? "m";
  const [v, setV] = useState<number | null>(settings.elevationBand);
  // The setting takes 10–10,000 (in the person's unit): anything else is said here and not saved.
  const bad = v != null && (v < 10 || v > 10000);
  const save = () => { if (bad) return; const n = v != null ? Math.round(v) : null; if (n !== settings.elevationBand) onSave(n); };
  return (
    <>
      <div className="pref-row" onBlur={save}>
        <label htmlFor="pref-elevation-band">Group elevations every</label>
        <span className="row elev-band"><NumInput id="pref-elevation-band" value={v} onChange={setV} placeholder={String(DEFAULT_BAND[unit])} decimals={0} min={10} max={10000} aria-describedby={bad ? "pref-elevation-band-error" : undefined} /><span className="unit">{unit}</span></span>
      </div>
      {bad && <p className="error small" role="alert" id="pref-elevation-band-error">Pick a size from 10 to 10,000 {unit}; empty = every {DEFAULT_BAND[unit].toLocaleString("en-US")} {unit}.</p>}
    </>
  );
}

/* ------------------------------ 4 · Starter recipes ------------------------------ */

const tplKey = (t: Template) => `${t.id}::${t.brewerId}`;

/** Library recipes for the gear you can use, each brewer on its own: setup's starter recipes, Recipes' + → From the
    recipe library, and the offer after adding a brewer (`brewerId`). Setup ticks them all; the library starts empty. */
export function RecipesStep({ onAdded, doneLabel = "Next", brewerId, preselect = true, hint }: { onAdded: () => void; doneLabel?: string; brewerId?: string; preselect?: boolean; hint?: string }) {
  const { reload, act, gear } = useData();
  const temp = useTemp();
  const [list, setList] = useState<Template[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => {
    api.get<Template[]>(`/api/setup/templates${brewerId ? `?brewerId=${encodeURIComponent(brewerId)}` : ""}`).then((l) => {
      setList(l);
      if (preselect) setPicked(new Set(l.filter((t) => !t.alreadyAdded).map(tplKey)));
    }).catch(() => setList([]));
  }, [brewerId]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = picked.size;
  const add = async () => {
    if (!n) return onAdded();
    const items = (list ?? []).filter((t) => picked.has(tplKey(t)) && t.brewerId).map((t) => ({ id: t.id, brewerId: t.brewerId }));
    const ok = await act(async () => {
      const r = await api.post<{ created: unknown[] }>("/api/recipes/from-templates", { items });
      await reload(["recipes"]);
      return r;
    }, `Added ${n} recipe${n === 1 ? "" : "s"}`);
    if (ok) onAdded();
  };
  const groups = useMemo(() => {
    const m = new Map<string, Template[]>();
    for (const t of list ?? []) m.set(t.brewerId ?? "", [...(m.get(t.brewerId ?? "") ?? []), t]);
    return [...m.entries()];
  }, [list]);
  return (
    <>
      <p className="hint">{hint ?? (preselect ? "Recipes your gear can brew, with grind settings already in your grinder's units. Untick any you don't want." : "Recipes your gear can brew, with grind settings already in your grinder's units. Tick the ones you want.")}</p>
      {!list && <p className="muted">Loading…</p>}
      {list && list.length === 0 && <p className="muted">No starter recipes fit your gear yet — add a brewer (Back), or skip and write your own.</p>}
      {list && list.length > 0 && (
        <div className="row wrap" data-testid="tpl-bulk">
          {/* Recipes already in your list stay unticked: they're never added twice. */}
          <button type="button" disabled={!list.some((t) => !t.alreadyAdded)} onClick={() => setPicked(new Set(list.filter((t) => !t.alreadyAdded).map(tplKey)))}>Select all</button>
          <button type="button" disabled={!n} onClick={() => setPicked(new Set())}>Deselect all</button>
          {!list.some((t) => !t.alreadyAdded) && <span className="muted small">All of these are already in your recipes.</span>}
        </div>
      )}
      {groups.map(([brewer, ts]) => (
        <section key={brewer}>
          {!brewerId && <h2 className="group">{ts[0].brewerName}</h2>}
          <ul className="lib-list">
            {ts.map((t) => (
              <li key={tplKey(t)} data-template={t.id}>
                <label className="tpl">
                  <input type="checkbox" checked={picked.has(tplKey(t))} disabled={t.alreadyAdded}
                    onChange={(e) => setPicked((s) => { const x = new Set(s); e.target.checked ? x.add(tplKey(t)) : x.delete(tplKey(t)); return x; })} />
                  <span className="lib-main">
                    <strong>{t.name}</strong>
                    <span className="muted small" data-testid="tpl-detail">
                      {t.doseG} g : {t.waterG} g{t.tempC != null ? ` · ${temp.fmt(t.tempC)}` : ""} · {t.grinderName ? `${t.grinderName}${t.grindSetting != null ? ` at ${fmtGrind(t.grindSetting, gear.find((g) => g.id === t.grinderId))}` : bladeWords(t) ? `, ${bladeWords(t)!.toLowerCase()}` : " — set the grind yourself"}` : "no grinder"}
                      {t.alreadyAdded ? " · already in your recipes" : ""}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="setup-nav">
        <button className="primary block" onClick={add}>{n ? `Add ${n} recipe${n === 1 ? "" : "s"}` : doneLabel}</button>
        {n > 0 && doneLabel === "Next" && <button className="link" onClick={onAdded}>Skip this step</button>}
      </div>
    </>
  );
}

export interface BrewerOffer { id: string; name: string; recipes: boolean; filters: boolean }
/** What the libraries have for a brewer just added: recipes not in your list yet, and filters when none of yours fits it. */
export async function brewerOffer(g: Gear, filters: CoffeeFilter[]): Promise<BrewerOffer | null> {
  const cat = await api.get<FilterCatalog>("/api/filters/catalog").catch(() => null);
  const o = { id: g.id, name: g.name, recipes: await hasLibraryRecipes(g.id), filters: libraryFits(cat, [g]) && !filters.some((f) => filterFitsBrewer(f.fits, g)) };
  return o.recipes || o.filters ? o : null;
}

/** Recipes' + → From the recipe library (nothing ticked), or the offer after adding a brewer: its recipes (ticked), then filters that fit it. One dialog, so Back leaves both. */
export function LibraryRecipes({ brewer, onClose, onDone = onClose }: { brewer?: BrewerOffer; onClose: () => void; /** Finished with it, not just Back. */ onDone?: () => void }) {
  const { gear, filters } = useData();
  const [onFilters, setOnFilters] = useState(brewer ? !brewer.recipes : false);
  const [had] = useState(() => new Set(filters.map((f) => f.id)));
  const g = brewer && gear.find((x) => x.id === brewer.id);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (onFilters && brewer?.recipes) { top.current?.scrollIntoView(); top.current?.focus(); } }, [onFilters]); // eslint-disable-line react-hooks/exhaustive-deps
  if (brewer && onFilters) return (
    <FullScreen title={`Filters for ${brewer.name}`} onClose={onClose}>
      <div className="stack" data-testid="brewer-filters" ref={top} tabIndex={-1}>
        <p className="hint">Which filters do you use with it? You can add others in Gear later.</p>
        {g && <FilterLibraryList setup brewer={g} />}
        <div className="setup-nav"><button className="primary block" onClick={onDone}>{filters.some((f) => !had.has(f.id)) ? "Done" : "Not now"}</button></div>
      </div>
    </FullScreen>
  );
  return (
    <FullScreen title={brewer ? `Recipes for ${brewer.name}` : "Recipes from the library"} onClose={onClose}>
      <div className="stack" data-testid="library-recipes">
        <RecipesStep brewerId={brewer?.id} preselect={!!brewer} doneLabel={brewer ? "Not now" : "Close"} onAdded={brewer?.filters ? () => setOnFilters(true) : onDone}
          hint={brewer ? `The recipe library has recipes for your ${brewer.name}, with grind settings already in your grinder's units. Untick any you don't want.` : undefined} />
      </div>
    </FullScreen>
  );
}

/** A brewer just added: does the library have recipes for it that aren't in your list yet? */
export async function hasLibraryRecipes(brewerId: string) {
  try {
    return (await api.get<Template[]>(`/api/setup/templates?brewerId=${encodeURIComponent(brewerId)}`)).some((t) => !t.alreadyAdded);
  } catch {
    return false;
  }
}

/* ------------------------------ 5 · Discover ------------------------------ */

/** A new member's first screen: what's theirs, what's shared, and a way to skip. */
function MemberWelcome({ onStart, onSkip }: { onStart: () => void; onSkip: () => void }) {
  const { settings } = useData();
  const sh = settings.sharing;
  const shared = [sh.gear && "gear", sh.stash && "stash", sh.water && "water"].filter(Boolean) as string[];
  return (
    <div className="stack">
      <p>This is the household's Brewlab. Your recipes, brew log, ratings, Discover board and settings are your own.</p>
      {shared.length > 0 && <p className="muted small">The household's {shared.join(", ").replace(/, ([^,]*)$/, " and $1")} {shared.length === 1 ? "is" : "are"} already set up and shared with you.</p>}
      <p className="muted small">Three quick steps: your units, starter recipes for the household's gear, and Discover. Everything can be changed later in Settings.</p>
      <button className="primary block" onClick={onStart} data-testid="member-start">Get started</button>
      <button className="link" onClick={onSkip}>Skip for now</button>
    </div>
  );
}

function DiscoverStep({ member = false }: { member?: boolean }) {
  const { settings, saveSettings, act } = useData();
  const on = settings.discoverEnabled;
  return (
    <>
      <p>Discover is a weekly board of coffees to try, filtered against what you've tried and what you avoid. It's optional.</p>
      <div className="pref-row">
        <span>Show Discover</span>
        <Switch aria-label="Show Discover" checked={on} onChange={(v) => act(() => saveSettings({ discoverEnabled: v }))} />
      </div>
      {on && (
        <>
          <section className="card" data-testid="setup-taste">
            <CardHead title="Your taste (optional)" info={<>With no ratings yet, the first boards are popular, approachable coffees. Tap a few tags to point them your way; rating what you drink does the rest. More in Discover → Your taste.</>} />
          </section>
          <PrefsEditor sections={["notes", "processes", "roasts"]} />
          <div><ResetPrefs /></div>
          <section className="card">
            <CardHead title="AI provider (optional)" info={<>Lets Brewlab research the weekly board and read bag photos. Without one, you add board candidates yourself and Brewlab filters and ranks them.</>} />
            {member ? <AiSettings admin={false} signin /> : <AiProvider />}
          </section>
        </>
      )}
    </>
  );
}

