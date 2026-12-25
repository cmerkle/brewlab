import { drinkWords } from "../../shared/drinks";
import { DrinkFields, drinkValue } from "./Drink";
import { MetricCards, MetricIcon, StepList, grindMetric, type Metric } from "../cards";
import { CoffeeField } from "./CoffeeField";
import { aidenProfileText, profileFromRecipe, recipeFingerprint, sameProfile, usualProfile, type AidenProfile } from "../../shared/aiden";
import { httpUrl } from "../../shared/url";
import { AidenFitCard, AidenProfileSheet, aidenCold, ImportBrewLink, useAidenBrewers, takesAidenProfile } from "./AidenProfile";
import { CoffeeJsonFlow, ShareCoffeeJson } from "./CoffeeJson";
import { exportItem } from "../ItemsTransfer";
import { AiDraftNote, AI_EDIT_NOTE, useReportEdits, type DraftProps } from "./AiDraft";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { useMe } from "../Auth";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type Brew, type Recipe } from "../api";
import { useData, useDemo, NumInput, WaterInput, Field, FullScreen, ErrorBox, getPref, setPref, useAction, SearchInput, Glyph, useTemp, TempInput, useVocab, confirmDiscard, fmtRating, relativeDayLabel, fmtTime, Menu, AutoTextarea, TimeInput } from "../ui";
import { GrinderSwitcher, grindFor, grindLabel, methodOf, useGrinders } from "../grindui";
import { ScaleDialog, planFromRecipe, type BrewPlan } from "./ScaleDialog";
import { fmtG, fmtRatio, ratioOf, RATIO_TOGGLES, scaleSteps, scaleStepTimes, timeFactor, hasTimeText, hasUnscaledQuantities, incompleteWaterTarget, noWaterTargets, validateBrewPlan, type Step } from "../../shared/brew";
import { RatioFields, useHeldRatio } from "./RatioCalculator";
import { METHODS, METHOD_LABELS, type Method } from "../../shared/grind";
import { WaterSelect } from "./Water";
import { roastLevelOf } from "../../shared/stash";
import { fmtTarget, scaleTarget } from "../../shared/target";
import { RecipesStep, LibraryRecipes } from "../Setup";
import { matchesFilters, NO_FILTERS, type FacetDef, type Filters } from "../../shared/filters";
import { ActiveFilters, BagFilterChip, FilterButton, FilterSheet } from "../filters";

/** The Recipes filter sheet's facets (a facet with one value isn't shown). */
const RECIPE_FACETS: readonly FacetDef<Recipe>[] = [
  { id: "brewer", label: "Brewer", get: (r) => r.brewerName ?? "Other" },
  { id: "method", label: "Grind category", get: (r) => (r.method ? METHOD_LABELS[r.method] : null) },
  { id: "grinder", label: "Grinder", get: (r) => r.grinderName },
  { id: "coffee", label: "Coffee", get: (r) => r.coffee },
  { id: "drink", label: "Drink", get: (r) => r.drink },
  { id: "milk", label: "Milk", get: (r) => r.milkType },
  { id: "owner", label: "From", get: (r) => (r.mine === false ? r.owner ?? "Someone" : "You") },
];

export function Recipes({ onEditGrinder, bagId = null }: { onEditGrinder: (id: string) => void; bagId?: number | null }) {
  const { recipes, loaded, bags, brews } = useData();
  const bag = bagId != null ? bags.find((b) => b.id === bagId) : undefined;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sheet, setSheet] = useState(false);
  const [q, setQ] = useState("");
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  const [editing, setEditing] = useState<Recipe | "new" | null>(null);
  useAction("new-recipe", () => setEditing("new"));
  // CoffeeJSON: open what someone sent (its recipes open as unsaved drafts in the editor; its coffees can go to the Stash).
  const [importing, setImporting] = useState(false);
  useAction("open-coffeejson", () => setImporting(true));
  const [library, setLibrary] = useState(false);
  useAction("add-library-recipes", () => setLibrary(true));
  const [brewLink, setBrewLink] = useState(false);
  useAction("import-brewlink", () => setBrewLink(true));

  const matchesQuery = (r: Recipe) => {
    const needle = q.trim().toLowerCase();
    return !needle || [r.name, r.coffee, r.brewerName, r.grinderName, r.drink, r.milkType].some((x) => x?.toLowerCase().includes(needle));
  };
  const visible = recipes.filter((r) => (bagId == null || r.inventoryId === bagId) && matchesFilters(r, RECIPE_FACETS, [], filters) && matchesQuery(r));
  const theirs = (r: Recipe) => r.mine === false;
  const favorites = visible.filter((r) => r.favorite && !theirs(r));
  // Recipes the household shares with you, by person, after your own.
  const shared = useMemo(() => {
    const g = new Map<string, Recipe[]>();
    for (const r of visible) if (theirs(r)) g.set(r.owner ?? "Someone", [...(g.get(r.owner ?? "Someone") ?? []), r]);
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visible]);
  const groups = useMemo(() => {
    const g = new Map<string, Recipe[]>();
    for (const r of visible) {
      if (r.favorite || theirs(r)) continue;
      const key = r.brewerId ?? `name:${r.brewerName ?? "Other"}`;
      if (!g.has(key)) g.set(key, []);
      g.get(key)!.push(r);
    }
    // Your own recipes first within each brewer, then starters.
    for (const list of g.values()) list.sort((a, b) => Number(a.starter) - Number(b.starter) || a.name.localeCompare(b.name));
    return [...g.entries()].sort((a, b) => (a[1][0].brewerName ?? "").localeCompare(b[1][0].brewerName ?? ""));
  }, [visible]);

  const aidenBrewers = useAidenBrewers();
  const brewsByRecipe = useMemo(() => {
    const groups = new Map<number, Brew[]>();
    for (const brew of brews) {
      if (brew.recipeId == null || brew.mine === false) continue;
      if (!groups.has(brew.recipeId)) groups.set(brew.recipeId, []);
      groups.get(brew.recipeId)!.push(brew);
    }
    return groups;
  }, [brews]);
  const card = (r: Recipe) => <RecipeCard key={r.id} r={r} brews={brewsByRecipe.get(r.id)} onBrew={setBrewing} onEdit={theirs(r) ? undefined : () => setEditing(r)} onEditGrinder={onEditGrinder} />;
  return (
    <div className="stack">
      <div className="toolbar">
        <SearchInput placeholder="Search recipes, coffee, brewer" label="Search recipes" value={q} onChange={setQ}
          action={<FilterButton filters={filters} onClick={() => setSheet(true)} />} />
      </div>
      {bagId != null && <BagFilterChip name={bag?.name ?? "This coffee"} onClear={() => location.replace("#/brew/recipes")} />}
      <ActiveFilters facets={RECIPE_FACETS} dates={[]} filters={filters} onChange={setFilters} />
      {!loaded && <p className="muted">Loading…</p>}
      {loaded && visible.length === 0 && bagId != null && !q.trim() && !Object.values(filters.picked).some((v) => v?.length) && <p className="muted" data-testid="no-matches">No recipes use this coffee yet.</p>}
      {loaded && visible.length === 0 && !(bagId != null && !q.trim() && !Object.values(filters.picked).some((v) => v?.length)) && (recipes.length ? <p className="muted" data-testid="no-matches">No recipes match.</p> : <NoRecipes onImport={() => setImporting(true)} onNew={() => setEditing("new")} />)}
      {favorites.length > 0 && (
        <section>
          <h2 className="group">★ Favorites</h2>
          <div className="rows recipe-rows">{favorites.map((r) => card(r))}</div>
        </section>
      )}
      {groups.map(([key, rs]) => (
        <section key={key}>
          {/* Rows under a brewer don't repeat it, so a brewer removed from gear says so here. */}
          <div className="recipe-group-head">
            <h2 className="group">{rs[0].brewerName ?? "Other"}{!rs[0].brewerId && rs[0].brewerName ? " (removed from gear)" : ""}</h2>
            {takesAidenProfile(rs[0], aidenBrewers) && <button type="button" className="link small" data-testid="aiden-import-open" onClick={() => setBrewLink(true)}>Import a brew.link</button>}
          </div>
          <div className="rows recipe-rows">{rs.map((r) => card(r))}</div>
        </section>
      ))}
      {shared.map(([owner, rs]) => (
        <section key={`from:${owner}`} data-testid="shared-recipes">
          <h2 className="group">From {owner}</h2>
          <div className="rows recipe-rows">{rs.map((r) => card(r))}</div>
        </section>
      ))}
      {brewing && <ScaleDialog plan={brewing} onClose={() => setBrewing(null)} onEditGrinder={(id) => { setBrewing(null); onEditGrinder(id); }} />}
      {editing && <RecipeEditor recipe={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {brewLink && <ImportBrewLink onClose={() => setBrewLink(false)} />}
      {importing && <CoffeeJsonFlow onClose={() => setImporting(false)} onEditGrinder={(id) => { setImporting(false); onEditGrinder(id); }} />}
      {library && <LibraryRecipes onClose={() => setLibrary(false)} />}
      {sheet && <FilterSheet title="Filter recipes" items={recipes} facets={RECIPE_FACETS} dates={[]} filters={filters} onChange={setFilters} onClose={() => setSheet(false)} query={matchesQuery} noun={["recipe", "recipes"]} />}
    </div>
  );
}

/** No recipes at all (e.g. a new household member who skipped setup): somewhere to start. */
function NoRecipes({ onNew, onImport }: { onNew: () => void; onImport: () => void }) {
  const { settings } = useData();
  const { me } = useMe();
  const [starters, setStarters] = useState(false);
  const shared = me.signin && settings.sharing.recipes !== "off";
  return (
    <section className="card stack" data-testid="no-recipes">
      <h2>No recipes yet</h2>
      <p className="muted small">Start from recipes made for {me.signin ? "the household's" : "your"} gear, with the grind already in your grinder's units, or write your own.
        {shared ? " Recipes others in the household share show up here too." : ""}</p>
      <div className="row wrap">
        <button className="primary" onClick={() => setStarters(true)} data-testid="add-starters">Add starter recipes…</button>
        <button onClick={onNew}>New recipe</button>
        <button onClick={onImport} data-testid="cj-import-open-empty">Import from CoffeeJSON…</button>
      </div>
      {starters && (
        <FullScreen title="Starter recipes" onClose={() => setStarters(false)}>
          <div className="stack"><RecipesStep onAdded={() => setStarters(false)} doneLabel="Close" /></div>
        </FullScreen>
      )}
    </section>
  );
}

/** Compact row that expands on tap; Brew is always one tap away. */
export function RecipeCard({ r, brews = [], onBrew, onEdit, onEditGrinder, startOpen = false }: { r: Recipe; brews?: Brew[]; onBrew: (p: BrewPlan) => void; onEdit?: () => void; onEditGrinder?: (id: string) => void; startOpen?: boolean }) {
  const canAsk = useAssistantAvailable();
  const { reload, toast, bags, gear, act, settings } = useData();
  const { me } = useMe();
  const temp = useTemp();
  const grinders = useGrinders();
  const theirs = r.mine === false;
  // "Share with household": your own recipes, when sign-in is on and the admin allows it per recipe
  // (even before anyone else is in the household, so recipes can be shared ahead of time).
  const canShare = !theirs && me.signin && settings.sharing.recipes === "per-recipe";
  const share = () =>
    act(async () => {
      await api.patch(`/api/recipes/${r.id}/shared`, { shared: !r.shared });
      await reload(["recipes"]);
    }, r.shared ? "No longer shared" : "Shared with the household");
  const prefKey = `grinder.recipe.${r.id}`;
  const [grinderId, setGrinderIdRaw] = useState<string | null>(() => {
    const saved = getPref<string | null>(prefKey, null);
    return saved && gear.some((g) => g.id === saved) ? saved : r.grinderId;
  });
  const setGrinderId = (id: string) => {
    setGrinderIdRaw(id);
    setPref(prefKey, id);
  };
  const [open, setOpen] = useState(startOpen);
  const [aiden, setAiden] = useState(false);
  const aidenBrewers = useAidenBrewers();
  const canAiden = !theirs && takesAidenProfile(r, aidenBrewers) && !aidenCold(r.method);
  const aidenLink = httpUrl(r.aidenProfile?.link);
  const [sharingCj, setSharingCj] = useState(false);
  const bag = bags.find((b) => b.id === r.inventoryId);
  const espresso = methodOf(r, gear) === "espresso";
  const usual = gear.find((g) => g.id === r.brewerId)?.defaultMethod;
  const method = r.method !== usual ? r.method : null;
  const grinder = gear.find((g) => g.id === r.grinderId)?.name ?? r.grinderName;
  const choice = grindFor(r, grinderId, grinders, gear);
  const grind = grindLabel({ grinderId: choice.grinderId, grinderName: choice.grinderName, grindSetting: choice.setting }, gear, false);
  const chips: { icon: Metric["key"]; label: string; value: string }[] = [
    { icon: "dose", label: espresso ? "Dose → yield" : "Dose → water", value: `${fmtG(r.doseG)} → ${fmtG(r.waterG)} g` },
    { icon: "ratio", label: "Ratio", value: fmtRatio(ratioOf(r.doseG, r.waterG)) },
  ];
  if (grind !== "—") chips.push({ icon: "grind", label: "Grind", value: grind });
  if (r.tempC != null) chips.push({ icon: "temp", label: "Temperature", value: temp.fmt(r.tempC) });
  if (r.targetSec != null) chips.push({ icon: "time", label: "Target time", value: fmtTarget(r.targetSec) });
  const rated = brews.filter((b) => b.rating != null);
  const average = rated.length ? fmtRating(rated.reduce((sum, b) => sum + b.rating!, 0) / rated.length) : null;
  const summary = brews[0]
    ? `Last brewed ${relativeDayLabel(brews[0].brewedAt).toLowerCase()}${average ? ` · ${average}★ over ${rated.length} ${rated.length === 1 ? "cup" : "cups"}` : ""}`
    : bag?.name ?? "Not brewed yet"; // always a line, so the cards in a row are the same height

  const copy = async () => {
    try {
      const c = await api.post<Recipe>(`/api/recipes/${r.id}/copy`);
      await reload(["recipes"]);
      toast(`Saved "${c.name}"`);
    } catch (e: any) {
      toast(e instanceof ApiError && e.status === 409 ? e.message : `Copy failed: ${e.message}`, e.status === 409 ? "ok" : "err");
    }
  };
  const del = async () => {
    if (!confirm(`Delete "${r.name}"? Brews made with it keep their recipe name.`)) return;
    await act(async () => {
      await api.del(`/api/recipes/${r.id}`);
      await reload(["recipes", "brews"]);
    }, "Recipe deleted");
  };
  const fav = () =>
    act(async () => {
      await api.patch(`/api/recipes/${r.id}/favorite`, { favorite: !r.favorite });
      await reload(["recipes"]);
    });
  return (
    <article className={`card recipe ${open ? "open" : ""}`} data-testid={`recipe-${r.id}`}>
      <div className="row-head">
        <button className="row-main" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="recipe-toggle">
          <span className="row-title">{r.name}</span>
          {canShare && r.shared && <span className="muted small">shared</span>}
        </button>
        {!theirs && <button className={`star ${r.favorite ? "on" : ""}`} aria-pressed={r.favorite} aria-label={r.favorite ? "Remove from favorites" : "Add to favorites"} onClick={fav}><Glyph name="star" filled={r.favorite} size={22} /></button>}
        <button className="primary small-btn" data-testid="recipe-brew" onClick={() => onBrew({ ...planFromRecipe(r), selectedGrinderId: grinderId })}>Brew</button>
      </div>
      <div className="recipe-preview">
        <ul className="plain recipe-chips" aria-label="Recipe measurements">
          {chips.map(({ icon, label, value }) => <li key={icon} title={`${label}: ${value}`}>
            <MetricIcon name={icon} /><span className="sr-only">{label} </span><span className="recipe-chip-value">{value}</span>
          </li>)}
        </ul>
        {drinkWords(r) && <p className="small" data-testid="recipe-drink">{drinkWords(r)}</p>}
        {summary && <p className="small muted">{summary}</p>}
      </div>
      {open && (
        <div className="row-body">
          <MetricCards label="Recipe measurements" tiles={[
            { key: "dose", label: "Dose", value: String(r.doseG), unit: "g" },
            { key: "water", label: espresso ? "Yield" : "Water", value: String(r.waterG), unit: "g" },
            { key: "ratio", label: "Ratio", value: fmtRatio(ratioOf(r.doseG, r.waterG)) },
            { key: "temp", label: "Temp", value: r.tempC != null ? temp.fmt(r.tempC).slice(0, -2) : "—", unit: r.tempC != null ? `°${temp.unit}` : undefined },
            { key: "grind", label: "Grind", ...grindMetric(grindLabel(r, gear, false), grinder) },
            ...(r.targetSec != null ? [{ key: "time" as const, label: "Target time", value: fmtTarget(r.targetSec), valueTestId: "recipe-target" }] : []),
          ]} />
          {(r.brewerName || method || r.roastLevel || r.coffee || bag || r.waterName) && <dl className="rows">
            {r.brewerName && <div><dt>Brewer</dt><dd>{r.brewerName}{!r.brewerId ? " (removed from gear)" : ""}</dd></div>}
            {method && <div><dt>Grind category</dt><dd>{METHOD_LABELS[method]}</dd></div>}
            {r.roastLevel && <div><dt>Roast</dt><dd>{r.roastLevel}</dd></div>}
            {(r.coffee || bag) && <div><dt>Coffee</dt><dd>{bag ? `${bag.name} (from Stash)` : r.coffee}</dd></div>}
            {r.waterName && <div data-testid="recipe-water"><dt>Water</dt><dd>{r.waterName}{r.waterId == null ? " (removed)" : ""}</dd></div>}
          </dl>}
          <GrinderSwitcher recipe={r} value={grinderId} onChange={setGrinderId} idPrefix={`rc${r.id}`} onEditGrinder={onEditGrinder} />
          {r.steps.length > 0 && <section className="stack tight">
            <h3 className="eyebrow">Steps</h3>
            <StepList steps={r.steps} />
          </section>}
          {r.notes && <p className="muted small">{r.notes}</p>}
          {aidenLink && (
            <div className="muted small" data-testid="recipe-aiden-link">Aiden profile: <a href={aidenLink} target="_blank" rel="noreferrer">{aidenLink.replace(/^https:\/\//, "")}</a>{r.aidenProfile?.stale ? " (changed since; update it)" : ""}</div>
          )}
          {/* Brew and Edit (or, for someone else's recipe, Copy to my recipes) as buttons; the rest in ⋯. */}
          <div className="row wrap card-actions">
            <button className="primary" onClick={() => onBrew({ ...planFromRecipe(r), selectedGrinderId: grinderId })}>Brew</button>
            {onEdit && <button onClick={onEdit}>Edit</button>}
            {theirs && <button onClick={copy}>Copy to my recipes</button>}
            {(() => {
              const more = [
                ...(!theirs ? [{ label: "Copy recipe", onClick: copy }] : []),
                ...(canAiden ? [{ label: "Aiden profile…", onClick: () => setAiden(true), testId: "recipe-aiden" }] : []),
                ...(canShare ? [{ label: r.shared ? "Stop sharing" : "Share with household", onClick: share, testId: "recipe-share" }] : []),
                { label: "Share as CoffeeJSON…", onClick: () => setSharingCj(true), testId: "recipe-coffeejson" },
                ...(canAsk ? [{ label: "Ask the assistant", onClick: () => askAssistant({ kind: "recipe", id: r.id, label: r.name }) }] : []),
                { label: "Export Brewlab JSON…", onClick: () => exportItem("recipes", r.id), testId: "export-json" },
                ...(onEdit ? [{ label: "Delete", onClick: del, danger: true }] : []),
              ];
              return more.length > 0 && <Menu label={`More actions for ${r.name}`} items={more} />;
            })()}
          </div>
        </div>
      )}
      {aiden && <AidenProfileSheet recipe={r} onClose={() => setAiden(false)} />}
      {sharingCj && <ShareCoffeeJson recipe={r} onClose={() => setSharingCj(false)} />}
    </article>
  );
}

/* ------------------------------ Editor ------------------------------ */

export function RecipeEditor({ recipe, onClose, draft, onBrew, initial, onSaved, sourceNote, carried, aidenDraft, aidenLink, resume, onEdit, warnings, aiEdit, changes, onDiscard, savedId: savedAs }: { recipe: Recipe | null; onClose: () => void; draft?: BrewPlan; /** Brew it (the timer) or, with "log", log it without the timer. */ onBrew?: (plan: BrewPlan, mode?: "timer" | "log") => void; initial?: Partial<Recipe>; onSaved?: (id: number) => void; /** Where an unsaved `initial` came from (instead of the AI note), e.g. a CoffeeJSON file. */ sourceNote?: string;
  /** The CoffeeJSON element an opened recipe came from: saved with it, so sharing it sends what came in. */ carried?: unknown; aidenDraft?: AidenProfile | null; /** The brew.link the pending profile came from (an import). */ aidenLink?: string | null } & DraftProps) {
  const source = draft ?? recipe ?? initial;
  const { gear, bags, limits, reload, toast, settings, recipes: allRecipes } = useData();
  const vocab = useVocab();
  const aidenBrewers = useAidenBrewers();
  const [aidenOpen, setAidenOpen] = useState(false);
  // Saved with a profile the assistant wrote: sending it to the Aiden is the next step, so it's offered at once.
  const [sendNow, setSendNow] = useState<Recipe | null>(null);
  const demo = useDemo();
  // Remove (in the Aiden profile row) is applied by Save recipe, like the editor's other changes; Cancel keeps it.
  const [removeAiden, setRemoveAiden] = useState(false);
  // A profile the assistant suggested: shown in the row and saved with the recipe (kept with the draft's other edits).
  const [pendingAiden, setPendingAiden] = useState<AidenProfile | null>(() => (resume && "aiden" in resume ? resume.aiden ?? null : aidenDraft ?? null));
  const baselineLabel = vocab.roastLevels.find((l) => l.id === settings.roastNudge.baseline)?.label ?? "Medium-light";
  const temp = useTemp();
  const brewers = gear.filter((g) => g.type === "brewer");
  const grinders = gear.filter((g) => g.type === "grinder");
  const [f, setF] = useState(() => ({
    name: source?.name ?? "",
    brewerId: (initial ? initial.brewerId ?? null : source?.brewerId ?? brewers[0]?.id ?? null) as string | null,
    brewerName: source?.brewerName ?? null,
    method: (source?.method ?? null) as Method | null,
    coffee: source?.coffee || (source?.inventoryId != null ? bags.find((b) => b.id === source.inventoryId)?.name ?? "" : ""),
    doseG: (initial ? initial.doseG ?? null : source?.doseG ?? 20) as number | null,
    waterG: (initial ? initial.waterG ?? null : source?.waterG ?? 320) as number | null,
    tempC: (initial ? initial.tempC ?? null : source?.tempC ?? 93) as number | null,
    grinderId: (initial ? initial.grinderId ?? null : source?.grinderId ?? grinders[0]?.id ?? null) as string | null,
    grinderName: source?.grinderName ?? null,
    grindSetting: source?.grindSetting ?? null as number | null,
    grindSecondary: source?.grindSecondary ?? "",
    steps: (source?.steps ?? (initial ? [] : [{ label: "Pour to 320g", targetWaterG: 320, atSec: 0, detail: "" }])) as Step[],
    notes: source?.notes ?? "",
    inventoryId: source?.inventoryId ?? null as number | null,
    waterId: source?.waterId ?? null as number | null,
    waterName: source?.waterName ?? null as string | null,
    roastLevel: source?.roastLevel ?? null as string | null,
    targetSec: source?.targetSec ?? null as number | null,
    ...drinkValue(source),
    ...((resume?.f ?? {}) as {}),
  }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(recipe?.id ?? savedAs ?? null);
  const [timePct, setTimePct] = useState<number | null>(draft && settings.timeNudge.enabled ? settings.timeNudge.percent : null);
  const [quantityWarning, setQuantityWarning] = useState(false);
  const [grindMessage, setGrindMessage] = useState<string | null>(null);
  // Grinder switches convert from the setting last typed (or the original), so A → B → A gives the original back.
  const grindOrigin = useRef({ grinderId: f.grinderId, grindSetting: f.grindSetting });
  // Separate adjustments belong to their grinder; retain edits when switching away and back.
  const secondaryByGrinder = useRef(new Map<string, string>(f.grinderId ? [[f.grinderId, f.grindSecondary]] : []));
  const initialForm = useRef(JSON.stringify(f));
  const savedTiming = useRef(timePct);
  // An AI recommendation that was never saved is lost on close, so ask even when it's untouched.
  const unsavedDraft = draft != null && savedId == null;
  const close = () => {
    if (saving) return;
    if (onEdit != null || (sourceNote && savedId == null ? confirmDiscard(true, "Discard this recipe? It hasn't been saved.") : unsavedDraft ? confirmDiscard(true, "Discard this recommendation? It hasn't been saved.") : confirmDiscard(removeAiden || JSON.stringify(f) !== initialForm.current || (draft != null && timePct !== savedTiming.current)))) onClose();
  };
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  // Coffee, water and ratio work as in Brew setup (the ratio holds), and the steps' water targets follow the water.
  const held = useHeldRatio(f.doseG, f.waterG, settings.defaultRatio);
  // Steps are always scaled from `base` (the steps as last edited by hand and the water they were written for), never
  // from the previous keystroke's result: typing 3 → 33 → 330 must not round the targets away on the way.
  // An assistant change to an existing recipe opens with the new water already in the form: unless it also brings its
  // own steps, the recipe's steps are still written for the recipe's water, so that's the base they scale from. Reopened,
  // the base comes back with the rest of the edits.
  const base = useRef<{ steps: Step[]; water: number | null }>(resume?.base ?? (aiEdit && recipe && JSON.stringify(f.steps) === JSON.stringify(recipe.steps)
    ? { steps: recipe.steps, water: recipe.waterG } : { steps: f.steps, water: f.waterG }));
  useReportEdits(onEdit, { f, base: base.current, aiden: pendingAiden });
  const lastWater = useRef(f.waterG);
  useEffect(() => {
    const to = held.water;
    if (to) lastWater.current = to;
    const { steps: baseSteps, water: from } = base.current;
    if (to && from && to === from) setQuantityWarning(false);
    else if (to && from && hasUnscaledQuantities(baseSteps)) setQuantityWarning(true);
    setF((x) => ({ ...x, doseG: held.dose, waterG: to, steps: !to || !from ? x.steps : to === from ? baseSteps : scaleSteps(baseSteps, from, to) }));
  }, [held.dose, held.water]);
  /** A step edited, added or removed by hand: the new steps become the base for later water changes. */
  const setSteps = (steps: Step[]) => { base.current = { steps, water: lastWater.current }; set("steps", steps); };
  const setStep = (i: number, patch: Partial<Step>) => { setError(null); setSteps(f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s))); };
  const effMethod = f.method ?? methodOf({ method: null, brewerId: f.brewerId }, gear);
  const pickedBag = bags.find((b) => b.id === f.inventoryId) ?? null;
  const pickedRoast = roastLevelOf(pickedBag?.roastLevel, vocab.roastLevels);
  const timingFactor = draft ? timeFactor(draft.doseG, f.doseG, timePct) : 1;
  const finalSteps = scaleStepTimes(f.steps, timingFactor);
  // The target time moves with the step times.
  const finalTarget = { targetSec: scaleTarget(f.targetSec, timingFactor) };
  const timingTooLong = finalSteps.some((s) => s.atSec != null && s.atSec > (limits?.atSec.max ?? 36000));

  const showPlanError = (problem: string) => {
    setError(problem);
    const match = /(?:Step|step) (\d+)/.exec(problem);
    const index = match ? Number(match[1]) - 1 : null;
    const id = index == null ? (/name/i.test(problem) ? "re-name" : /coffee/i.test(problem) ? "re-dose" : /water/i.test(problem) ? "re-water" : null)
      : /label/i.test(problem) ? `re-label${index}` : /water/i.test(problem) ? `re-st${index}` : `re-sa${index}`;
    if (id) requestAnimationFrame(() => document.getElementById(id)?.focus());
  };

  /** `brew`: Save and brew (a recipe for an Aiden is saved first, so its profile can be sent from Brew setup). */
  const save = async (brew = false) => {
    setError(null);
    // A plan the AI wrote is checked like a recommendation: new drafts, and an AI change to an existing recipe whose steps
    // differ from the saved ones (an unrelated change to an older recipe with loose steps still saves).
    const stepsOf = (steps: Step[] | undefined) => JSON.stringify((steps ?? []).map((x) => ({ ...x, detail: x.detail || null })));
    const aiSteps = aiEdit && recipe != null && stepsOf(f.steps) !== stepsOf(recipe.steps);
    if (draft || initial || aiSteps) { const problem = validateBrewPlan(f.name, f.doseG, f.waterG, finalSteps); if (problem) { showPlanError(problem); return; } }
    setSaving(true);
    try {
      const body = { ...f, ...finalTarget, coffee: f.coffee || null, notes: f.notes || null,
        steps: finalSteps.map((s) => ({ ...s, detail: s.detail || null })), ...(carried && savedId == null ? { coffeejson: carried } : {}) };
      // The profile goes with the recipe in the same save (never a recipe without the profile it came with).
      const aiden = pendingAiden && takesAidenProfile(f, aidenBrewers)
        ? { aiden: { profile: pendingAiden, ...(aidenLink ? { link: aidenLink } : { fromRecipe: recipeFingerprint({ ...body, doseG: body.doseG ?? 0, waterG: body.waterG ?? 0 }) }) } }
        : removeAiden ? { aiden: null } : {};
      const saved = savedId != null ? await api.put<Recipe>(`/api/recipes/${savedId}`, { ...body, ...aiden }) : await api.post<Recipe>("/api/recipes", { ...body, ...aiden });
      setSavedId(saved.id); initialForm.current = JSON.stringify(f); savedTiming.current = timePct;
      if ("aiden" in aiden) { setRemoveAiden(false); setPendingAiden(null); }
      await reload(["recipes", "water"]);
      toast("aiden" in aiden && aiden.aiden ? "Recipe saved with its Aiden profile" : "Recipe saved");
      onSaved?.(saved.id);
      // A recommendation stays open after saving, so Brew now is still one tap away.
      if (brew) brewNow("timer", saved.id);
      else if ("aiden" in aiden && aiden.aiden && !aidenLink && !demo) setSendNow(saved);
      else if (!draft && !(initial && onBrew)) onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveFirst = savedId == null && takesAidenProfile(f, aidenBrewers) && !aidenCold(effMethod);
  const brewNow = (mode: "timer" | "log" = "timer", id = savedId) => {
    const problem = validateBrewPlan(f.name, f.doseG, f.waterG, finalSteps);
    if (problem) { showPlanError(problem); return; }
    const brewer = brewers.find((g) => g.id === f.brewerId), grinder = grinders.find((g) => g.id === f.grinderId);
    onBrew?.({ ...f, ...finalTarget, recipeId: id, name: f.name, brewerName: brewer?.name ?? f.brewerName, grinderName: grinder?.name ?? f.grinderName,
      doseG: f.doseG!, waterG: f.waterG!, steps: finalSteps, coffee: f.coffee || null, grindSecondary: f.grindSecondary || null, notes: f.notes || null }, mode);
  };

  // A saved profile someone tuned (it isn't what the saved recipe would fill in) is what the Aiden runs, so the fit is checked against it.
  const tunedAiden = (() => {
    const was = recipe && !removeAiden ? allRecipes.find((x) => x.id === recipe.id) ?? recipe : null, a = was?.aidenProfile;
    if (!was || !a || (a.fromRecipe && a.fromRecipe !== recipeFingerprint(was))) return null;
    const usual = usualProfile(a);
    return sameProfile({ ...profileFromRecipe(was), title: usual.title }, usual) ? null : usual;
  })();
  const brewerMissing = f.brewerId && !brewers.some((b) => b.id === f.brewerId);
  return (
    <FullScreen title={draft ? "Recommended recipe" : recipe ? "Edit recipe" : "New recipe"} onClose={close}
      footer={draft || (initial && onBrew) ? <div className="row"><button disabled={saving} onClick={() => save()} aria-label={saving ? undefined : "Save recipe"}>{saving ? "Saving…" : <>Save<span className="wide-word"> recipe</span></>}</button><button disabled={saving} onClick={() => brewNow("log")} data-testid="recipe-log-brew" aria-label="Log brew">Log<span className="wide-word"> brew</span></button><button className="primary grow" disabled={saving} onClick={() => (saveFirst ? save(true) : brewNow())}>{saveFirst ? "Save and brew" : "Brew now"}</button></div> : <div className="row"><button onClick={close}>Cancel</button><button className="primary grow" disabled={saving} onClick={() => save()}>{saving ? "Saving…" : "Save recipe"}</button></div>}>
      <div className="stack form grouped" data-testid={draft ? "recommended-recipe-editor" : undefined}>
        {aiEdit && <AiDraftNote onDiscard={onDiscard} text={AI_EDIT_NOTE} warnings={warnings} changes={changes} />}
        {(draft || initial) && <AiDraftNote onDiscard={onDiscard} text={sourceNote ?? `AI-generated starting point. Review and adjust the recipe before saving${draft || onBrew ? " or brewing" : ""}.`} warnings={warnings} />}
        <div className="group">
        <Field label="Name" htmlFor="re-name"><input id="re-name" value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Brewer" htmlFor="re-brewer">
            <select id="re-brewer" value={f.brewerId ?? ""} onChange={(e) => set("brewerId", e.target.value || null)}>
              {(!f.brewerId || brewerMissing) && <option value="">{f.brewerName ?? "— none —"}{brewerMissing ? " (removed)" : ""}</option>}
              {brewers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          {!draft && (() => {
            // The latest copy (the sheet saves the profile on its own), with what's on screen for filling it in.
            const saved = recipe ? allRecipes.find((x) => x.id === recipe.id) ?? recipe : null;
            const a = saved?.aidenProfile;
            if (!takesAidenProfile(f, aidenBrewers)) {
              // Another brewer: a profile it already has can still be removed (it's kept until then, with its link).
              if (!a) return null;
              return (
                <Field label="Aiden profile" htmlFor="re-aiden"
                  hint={removeAiden ? `Removed when you save the recipe${a.deviceProfileId ? ". It stays on your Aiden, and its brew.link keeps working" : ""}.` : "This brewer doesn't take Aiden profiles, so the profile can't be changed or sent. Pick your Aiden again, or remove it."}>
                  <span className="row-actions">
                    {removeAiden ? <button type="button" id="re-aiden" className="link" data-testid="re-aiden-undo" onClick={() => setRemoveAiden(false)}>Undo remove</button>
                      : <button type="button" id="re-aiden" className="link" data-testid="re-aiden-remove" onClick={() => setRemoveAiden(true)}>Remove</button>}
                  </span>
                </Field>
              );
            }
            if (pendingAiden) return (
              <Field label="Aiden profile" htmlFor="re-aiden-pending"
                hint={<span data-testid="re-aiden-suggested" className="pre-line">{aidenProfileText(pendingAiden).replace(/(\d+(?:\.\d)?)°C/g, (_m, c) => temp.fmt(Number(c)))}{"\n"}Saved with the recipe{a ? `, replacing its current profile${a.link ? " (then Update on Aiden)" : ""}` : ""}.</span>}>
                <span className="row-actions">
                  <span id="re-aiden-pending" className="muted">{aidenLink ? "From the brew.link" : "From the assistant"}</span>
                  <button type="button" className="date-x" data-testid="re-aiden-drop" aria-label="Leave out the suggested Aiden profile" title="Leave out" onClick={() => setPendingAiden(null)}>×</button>
                </span>
              </Field>
            );
            return (
              <Field label="Aiden profile" htmlFor="re-aiden"
                hint={!saved ? "Save the recipe first. Its profile is then filled in from the steps when you open it here, or tap Brew to send it."
                  : removeAiden ? `Removed when you save the recipe${a?.deviceProfileId ? ". It stays on your Aiden, and its brew.link keeps working" : ""}.` : undefined}>
                {removeAiden ? (
                  <span className="row-actions"><button type="button" id="re-aiden" className="link" data-testid="re-aiden-undo" onClick={() => setRemoveAiden(false)}>Undo remove</button></span>
                ) : (
                  <span className="row-actions">
                    <button type="button" id="re-aiden" className="link" data-testid="re-aiden" disabled={!saved} onClick={() => setAidenOpen(true)}>
                      {!a ? "Set up…" : a.link && !a.stale ? "brew.link ready ›" : a.link ? "Changed: update ›" : "Saved ›"}
                    </button>
                    {a && <button type="button" className="date-x" data-testid="re-aiden-remove" aria-label="Remove the Aiden profile" title="Remove" onClick={() => setRemoveAiden(true)}>×</button>}
                  </span>
                )}
              </Field>
            );
          })()}
          <Field label="Grind category" info="Selects the reference range for grinder conversions and adjustments. Choose the range closest to this recipe." htmlFor="re-method">
            <select id="re-method" value={f.method ?? ""} onChange={(e) => set("method", (e.target.value || null) as Method | null)}>
              <option value="">Brewer default ({METHOD_LABELS[effMethod]})</option>
              {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
            </select>
          </Field>
        </div>
        <DrinkFields idPrefix="re" method={effMethod} value={drinkValue(f)} onChange={(d) => setF((x) => ({ ...x, ...d }))} />
        {sendNow && <AidenProfileSheet recipe={allRecipes.find((x) => x.id === sendNow.id) ?? sendNow} onClose={() => { setSendNow(null); if (!draft && !(initial && onBrew)) onClose(); }} />}
        {aidenOpen && recipe && (
          <AidenProfileSheet onClose={() => setAidenOpen(false)}
            recipe={{ ...(allRecipes.find((x) => x.id === recipe.id) ?? recipe), name: f.name, brewerId: f.brewerId, doseG: held.dose ?? recipe.doseG, waterG: held.water ?? recipe.waterG, tempC: f.tempC, steps: f.steps }} />
        )}
        <div className="group">
        <CoffeeField idPrefix="re" inventoryId={f.inventoryId} coffee={f.coffee} bags={bags} onChange={(v, bag) => {
          // The bag's roast fills an empty "Written for a roast"; one you chose is kept (the button below offers the bag's).
          const roast = roastLevelOf(bag?.roastLevel, vocab.roastLevels)?.label ?? null;
          setF((x) => ({ ...x, ...v, roastLevel: bag ? x.roastLevel ?? roast : x.roastLevel }));
        }} />
        <Field label="Written for a roast" htmlFor="re-roast" info={`Brew setup moves the grind for a bag of another roast (Settings → Grind for the roast). Not set: ${baselineLabel.toLowerCase()}.`}>
          <select id="re-roast" value={f.roastLevel ?? ""} onChange={(e) => set("roastLevel", e.target.value || null)}>
            <option value="">Not set</option>
            {vocab.roastLevels.map((l) => <option key={l.id} value={l.label}>{l.label}</option>)}
            {f.roastLevel && !vocab.roastLevels.some((l) => l.label === f.roastLevel) && <option value={f.roastLevel}>{f.roastLevel} (as entered)</option>}
          </select>
        </Field>
        {pickedRoast && pickedRoast.label !== f.roastLevel && (
          <button type="button" className="link" style={{ alignSelf: "flex-start", textAlign: "left" }} data-testid="re-roast-from-bag" onClick={() => set("roastLevel", pickedRoast.label)}>
            Set to {pickedBag!.name}'s roast ({pickedRoast.label.toLowerCase()})
          </button>
        )}
        <WaterSelect id="re-waterrec" value={f.waterId} onChange={(id) => setF((x) => ({ ...x, waterId: id, waterName: id == null ? null : x.waterName }))} keptName={f.waterName} label="Water recipe (default)" />
        </div>
        <div className="group">
          <RatioFields held={held} idPrefix="re" waterLabel={effMethod === "espresso" ? "Yield" : "Water"} note={<>The steps' water targets follow the {effMethod === "espresso" ? "yield" : "water"}.</>} />
          {takesAidenProfile(f, aidenBrewers) && <AidenFitCard recipe={{ ...f, doseG: held.dose, waterG: held.water }} method={effMethod} pending={pendingAiden} savedProfile={tunedAiden}
            onFit={(r) => {
              // The new steps are written for the new water, so the water moving doesn't scale them again.
              base.current = { steps: r.steps, water: r.waterG };
              held.setBoth(r.doseG, r.waterG);
              setF((x) => ({ ...x, doseG: r.doseG, waterG: r.waterG, tempC: r.tempC, steps: r.steps, method: effMethod === "pourover" || effMethod === "batch" ? r.method : x.method }));
            }} />}
        {draft && f.doseG !== draft.doseG && f.steps.some((s) => (s.atSec ?? 0) > 0) && <>
          <Field label="Timing per 2× dose (%)" htmlFor="re-timing" info="Adjust step times for the change from the recommended dose. Empty or 0 keeps the original times."><NumInput id="re-timing" value={timePct} onChange={setTimePct} min={0} max={100} decimals={1} /></Field>
          {timingFactor !== 1 && <div className="hint" role="status">Step times will be {Math.round(Math.abs(timingFactor - 1) * 100)}% {timingFactor > 1 ? "longer" : "shorter"} when saved or brewed. {hasTimeText(f.steps) && "Times written in instructions do not change; review them before brewing."}</div>}
          {timingTooLong && <div className="note" role="alert">Adjusted step times exceed the supported limit. Reduce the timing percentage before saving or brewing.</div>}
        </>}
        <Field label={`Water temperature (${temp.label})`} htmlFor="re-temp"><TempInput id="re-temp" value={f.tempC} onChange={(n) => set("tempC", n)} /></Field>
        <Field label="Target time" htmlFor="re-target" info="When the whole brew should finish, as m:ss: an espresso shot about 0:30, a V60 about 3:15. Brew setup and the timer show it, and the log compares the time with it (a few seconds either side counts as on target: Settings → Brewing).">
          <TimeInput id="re-target" value={f.targetSec} onChange={(n) => set("targetSec", n)} min={1} max={limits?.totalTimeSec.max} />
        </Field>
        {f.targetSec != null && <p className="muted small hint" data-testid="re-target-said">Finish at {fmtTarget(finalTarget.targetSec!)}{timingFactor !== 1 ? " with the timing adjustment" : ""}</p>}
        </div>
        <div className="group">
          <Field label="Grinder" htmlFor="re-grinder">
            <select id="re-grinder" value={f.grinderId ?? ""} onChange={(e) => { const id = e.target.value || null; if (id === f.grinderId) return;
              if (f.grinderId) secondaryByGrinder.current.set(f.grinderId, f.grindSecondary);
              const secondary = id ? secondaryByGrinder.current.get(id) ?? "" : "";
              const origin = grindOrigin.current;
              if (id != null && id === origin.grinderId) { setGrindMessage(null); setF((x) => ({ ...x, grinderId: id, grinderName: grinders.find((g) => g.id === id)?.name ?? null, grindSetting: origin.grindSetting, grindSecondary: secondary })); return; }
              const choice = id ? grindFor({ ...f, grinderId: origin.grinderId, grindSetting: origin.grindSetting }, id, grinders, gear) : null;
              setGrindMessage(choice?.warning ?? choice?.message ?? (choice?.converted ? "Estimated from the previous grinder; dial in to taste." : "Enter a setting for this grinder."));
              setF((x) => ({ ...x, grinderId: id, grinderName: choice?.grinderName ?? null, grindSetting: choice?.setting ?? null, grindSecondary: secondary })); }}>
              {(!f.grinderId || !grinders.some((g) => g.id === f.grinderId)) && <option value="">{f.grinderName ?? "— none —"}</option>}
              {grinders.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          <Field label={`Grind setting${grinders.find((g) => g.id === f.grinderId)?.units ? ` (${grinders.find((g) => g.id === f.grinderId)!.units})` : ""}`} htmlFor="re-grind" hint="Just the number you set on the grinder, e.g. 5.0, 72 or 5.1">
            <NumInput id="re-grind" value={f.grindSetting} onChange={(n) => { set("grindSetting", n); setGrindMessage(null); grindOrigin.current = { grinderId: f.grinderId, grindSetting: n }; }} min={0} max={10000} decimals={2} />
          </Field>
        {grindMessage && <div className="hint" role="status">{grindMessage}</div>}
        {(grinders.find((g) => g.id === f.grinderId)?.grindRanges?.secondaryLabel || f.grindSecondary) && <Field label={`${grinders.find((g) => g.id === f.grinderId)?.grindRanges?.secondaryLabel || "Secondary grind setting"} (optional)`} htmlFor="re-grind-secondary" info="This separate adjustment is recorded but not included in conversions."><input id="re-grind-secondary" maxLength={100} value={f.grindSecondary} onChange={(e) => set("grindSecondary", e.target.value)} /></Field>}
        </div>
        <h3 className="group-title">Steps</h3>
        {draft && !f.steps.some((s) => s.targetWaterG != null && s.targetWaterG > 0) && <div className="note" role="status">No water targets were provided. Review the instructions and add targets if this brew needs timed pours.</div>}
        {quantityWarning && <div className="note" role="status">Water targets were scaled. Review quantities in the written step instructions; their text does not change automatically. <button type="button" className="link" onClick={() => setQuantityWarning(false)}>Dismiss</button></div>}
        {draft && noWaterTargets(f.steps) && <div className="note" role="status" data-testid="no-water-targets">This recommendation has no water targets. Add them to the steps so the timer can show each pour and scaling can adjust them.</div>}
        {incompleteWaterTarget(f.steps, f.waterG) && <div className="note" role="status">The last water target is below the total water. Check whether the remaining water is described in the instructions.</div>}
        {f.steps.map((s, i) => (
          <div key={i} className="group step-edit">
            <div className="step-head"><strong>Step {i + 1}</strong><button type="button" className="link danger" onClick={() => setSteps(f.steps.filter((_, j) => j !== i))}>Remove step</button></div>
            <AutoTextarea singleLine className="step-detail" id={`re-label${i}`} aria-label={`Step ${i + 1} label`} placeholder="Label" value={s.label} onChange={(e) => setStep(i, { label: e.target.value })} />
            <AutoTextarea className="step-detail" aria-label={`Step ${i + 1} detail`} placeholder="Detail" value={s.detail ?? ""} onChange={(e) => setStep(i, { detail: e.target.value })} />
              <div className="cols cols-2">
              <Field label="Target water (g, cumulative)" htmlFor={`re-st${i}`}><NumInput id={`re-st${i}`} value={s.targetWaterG} onChange={(n) => setStep(i, { targetWaterG: n })} min={0} max={limits?.targetWaterG.max} decimals={1} /></Field>
              <Field label="Start time" htmlFor={`re-sa${i}`} info="When the step starts on the timer, as m:ss (or seconds); 0:00 for the first step."><TimeInput id={`re-sa${i}`} value={s.atSec} onChange={(n) => setStep(i, { atSec: n })} min={0} max={limits?.atSec.max} />
                {timingFactor !== 1 && s.atSec != null && finalSteps[i]?.atSec != null && <span className="muted small hint" data-testid={`re-scaled-at${i}`}>Starts at {fmtTime(finalSteps[i].atSec!)} with the timing adjustment</span>}</Field>
              </div>
            {(initial || draft) && s.atSec == null && <p className="hint" data-testid={`missing-step-time-${i}`}>Add a start time for this step before saving. The time is measured from when you start the timer.</p>}
            {error && new RegExp(`(?:Step|step) ${i + 1}(?:\\D|$)`).test(error) && <div className="error small" role="alert">{error}</div>}
          </div>
        ))}
        <button type="button" onClick={() => setSteps([...f.steps, { label: "", targetWaterG: f.waterG, atSec: (f.steps.at(-1)?.atSec ?? 0) + 30, detail: "" }])}>Add step</button>
        <div className="group"><Field label="Notes" htmlFor="re-notes"><textarea id="re-notes" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field></div>
        {/* A step's problem is shown under that step, not here as well. */}
        <ErrorBox error={error && /(?:Step|step) \d+/.test(error) && f.steps.length ? null : error} />
      </div>
    </FullScreen>
  );
}
