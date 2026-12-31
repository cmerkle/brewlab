import { AccessoryFields, AccessoryLines, accessoriesPayload } from "./AccessoryFields";
import { type Accessories } from "../../shared/accessories";
import { prepSteps, type PuckPrep } from "../../shared/puckprep";
import { PrepFields, PrepLines, prepPayload } from "./PuckPrep";
import { basketOn, basketWords, inMode, usedBasket, withBasket, type BasketUsed } from "../../shared/basket";
import { BasketNote, BasketSelect, useBasketNoun } from "./BasketSelect";
import { copyName } from "../../shared/copy";
import { groundWith, preGroundWords, recipeGround, sizeLabel, type GrindSize } from "../../shared/grindsize";
import { bladeWords, byBlade, isBlade } from "../../shared/blade";
import { BladeFields, GroundFields, bladeValue, beansChange, groundValue, usualSize, type GroundValue } from "./GrindFields";
import { useBrewVocab } from "./Advice";
import { drinkWords } from "../../shared/drinks";
import { filterFitsBrewer, filterNames, filtersWords, otherBasketOnly, type FiltersUsed } from "../../shared/coffeefilter";
import { FilterSelect } from "./FilterSelect";
import { DrinkFields, drinkValue } from "./Drink";
import { MetricCards, MetricIcon, StepList, grindMetric, type Metric } from "../cards";
import { CoffeeField } from "./CoffeeField";
import { AIDEN_START, aidenTitle, BASKETS, BASKET_METHOD, recipeFingerprint, type AidenBasket, sameProfile, type AidenProfile } from "../../shared/aiden";
import { asAidenRecipe, withProgram } from "../../shared/aidenfit";
import { httpUrl } from "../../shared/url";
import { GrindInput } from "./GrindInput";
import { FilterStackView, useStack } from "./FilterStack";
import { askFellowsCopy, takenNames, AidenAmountFields, AidenBasketPick, AidenFitNotes, AidenProgramFields, AidenSendSheet, aidenCold, ImportBrewLink, onAiden, useAidenBrewers, takesAidenProfile } from "./AidenProfile";
import { copyForChange, fellowsOwn, nothingToSend } from "../../shared/aidensync";
import { AidenDeleteSheet, AidenKeepCheck, AidenSyncSheet, looksAtAiden } from "./AidenSync";
import { CoffeeJsonFlow, ShareCoffeeJson } from "./CoffeeJson";
import { exportItem } from "../ItemsTransfer";
import { AiDraftNote, AI_EDIT_NOTE, useReportEdits, type DraftProps } from "./AiDraft";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { useMe } from "../Auth";
import { drinkOrEspresso } from "../../shared/drinks";
import { reopenFor, useKeepForReload, type Reopen } from "../reopen";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type Brew, type Recipe } from "../api";
import { useData, useDemo, useOneOpen, UnitInput, WaterInput, Field, FullScreen, ErrorBox, getPref, setPref, useAction, SearchInput, Glyph, useTemp, TempInput, useVocab, confirmDiscard, fmtRating, relativeDayLabel, fmtTime, Menu, AutoTextarea, TimeInput } from "../ui";
import { inUse, offered } from "../../shared/gear";
import { GrinderSwitcher, grindFor, grindLabel, methodOf, useGrinders } from "../grindui";
import { ScaleDialog, planFromRecipe, type BrewPlan } from "./ScaleDialog";
import { fmtG, fmtRatio, ratioOf, scaleSteps, scaleStepTimes, timeFactor, hasTimeText, hasUnscaledQuantities, incompleteWaterTarget, noWaterTargets, validateBrewPlan, type Step } from "../../shared/brew";
import { RatioFields, useHeldRatio } from "./RatioCalculator";
import { METHODS, METHOD_LABELS, settingForMethod, type Method } from "../../shared/grind";
import { WaterSelect } from "./Water";
import { roastLevelOf } from "../../shared/stash";
import { fmtTarget, scaleTarget } from "../../shared/target";
import { RecipesStep, LibraryRecipes } from "../Setup";
import { matchesFilters, NO_FILTERS, type FacetDef, type Filters } from "../../shared/filters";
import { ActiveFilters, BagFilterChip, FilterButton, FilterSheet } from "../filters";
import { Seg, ItemHead } from "../parts";

/** The Recipes filter sheet's facets (a facet with one value isn't shown). */
const RECIPE_FACETS: readonly FacetDef<Recipe>[] = [
  { id: "brewer", label: "Brewer", get: (r) => r.brewerName ?? "Other" },
  { id: "method", label: "Grind category", get: (r) => (r.method ? METHOD_LABELS[r.method] : null) },
  { id: "grinder", label: "Grinder", get: (r) => groundWith({ preGround: r.preGround, grinderName: r.grinderName }) },
  { id: "grindSize", label: "Grind size", get: (r) => sizeLabel(r.grindSize) },
  { id: "coffee", label: "Coffee", get: (r) => r.coffee },
  { id: "prep", label: "Puck prep", get: (r) => prepSteps(r.puckPrep) },
  { id: "filter", label: "Coffee filter", get: (r) => filterNames(r.filters) },
  { id: "drink", label: "Drink", get: (r) => drinkOrEspresso(r, r.method) },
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
  // An editor that was open when the page reloaded (a phone folding) comes back with what was typed.
  const [reopened, setReopened] = useState<Reopen | null>(null);
  const [copying, setCopying] = useState<Recipe | null>(null);
  const [syncing, setSyncing] = useState(false);
  const looked = useRef(false);
  useEffect(() => {
    if (looked.current || !loaded) return;
    looked.current = true;
    const sync = reopenFor(["aiden-sync"]);
    if (sync) { setReopened(sync); return setSyncing(true); }
    const r = reopenFor(["recipe-form"]), was = r?.id == null ? null : recipes.find((x) => x.id === r.id && x.mine !== false);
    if (!r || (r.id != null && !was)) return;
    setReopened(r); setEditing(was ?? "new"); setCopying(recipes.find((x) => x.id === r.state.copyId) ?? null);
  }, [loaded, recipes]);
  useAction("new-recipe", () => setEditing("new"));
  // CoffeeJSON: open what someone sent (its recipes open as unsaved drafts in the editor; its coffees can go to the Stash).
  const [importing, setImporting] = useState(false);
  useAction("open-coffeejson", () => setImporting(true));
  const [library, setLibrary] = useState(false);
  useAction("add-library-recipes", () => setLibrary(true));
  const [brewLink, setBrewLink] = useState(false);
  useAction("import-brewlink", () => setBrewLink(true));
  useAction("sync-aiden", () => setSyncing(true));

  const matchesQuery = (r: Recipe) => {
    const needle = q.trim().toLowerCase();
    return !needle || [r.name, r.coffee, r.brewerName, r.grinderName, drinkOrEspresso(r, r.method), r.milkType, ...(filterNames(r.filters) ?? [])].some((x) => x?.toLowerCase().includes(needle));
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
  const card = (r: Recipe) => <RecipeCard key={r.id} r={r} brews={brewsByRecipe.get(r.id)} onBrew={setBrewing} onEdit={theirs(r) ? undefined : () => setEditing(r)} onDuplicate={() => { setCopying(r); setEditing("new"); }} onEditGrinder={onEditGrinder} />;
  return (
    <div className="stack">
      {(!loaded || recipes.length > 0) && <div className="toolbar">
        <SearchInput placeholder="Search recipes, coffee, brewer" label="Search recipes" value={q} onChange={setQ}
          action={<FilterButton filters={filters} onClick={() => setSheet(true)} />} />
      </div>}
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
            {takesAidenProfile(rs[0], aidenBrewers) && <span className="row"><button type="button" className="link small" data-testid="aiden-sync-open" onClick={() => setSyncing(true)}>Sync</button><button type="button" className="link small" data-testid="aiden-import-open" onClick={() => setBrewLink(true)}>Import a brew.link</button></span>}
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
      {editing && <RecipeEditor recipe={editing === "new" ? null : editing} copyOf={editing === "new" ? copying ?? undefined : undefined} keep resume={reopened?.state} onClose={() => { setEditing(null); setCopying(null); setReopened(null); }} />}
      {syncing && <AidenSyncSheet resume={reopened?.kind === "aiden-sync" ? reopened.state : undefined} onClose={() => { setSyncing(false); setReopened(null); }} />}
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
        <button onClick={onImport} data-testid="cj-import-open-empty">Import CoffeeJSON…</button>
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
export function RecipeCard({ r, brews = [], onBrew, onEdit, onDuplicate, onEditGrinder }: { r: Recipe; brews?: Brew[]; onBrew: (p: BrewPlan) => void; onEdit?: () => void; onDuplicate?: () => void; onEditGrinder?: (id: string) => void }) {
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
  // Only a grinder picked here is remembered; otherwise the recipe's own, also after it's edited.
  const [picked, setGrinderIdRaw] = useState<string | null>(() => getPref<string | null>(prefKey, null));
  const grinderId = picked && gear.some((g) => g.id === picked && inUse(g)) ? picked : r.grinderId;
  const setGrinderId = (id: string) => {
    setGrinderIdRaw(id);
    setPref(prefKey, id);
  };
  const { ref, open, toggle } = useOneOpen();
  const [aiden, setAiden] = useState<"send" | "open" | null>(null);
  const aidenBrewers = useAidenBrewers();
  const canAiden = !theirs && takesAidenProfile(r, aidenBrewers) && !aidenCold(r.method);
  const aidenLink = canAiden || (theirs && takesAidenProfile(r, aidenBrewers)) ? httpUrl(r.aidenProfile?.link) : null;
  const aidenThere = onAiden(r.aidenProfile) && !r.aidenProfile?.oneOff && !!aidenLink && !r.aidenProfile?.linkPending;
  const [sharingCj, setSharingCj] = useState(false);
  const bag = bags.find((b) => b.id === r.inventoryId);
  const espresso = methodOf(r, gear) === "espresso";
  const noun = useBasketNoun(r.brewerId);
  const usual = gear.find((g) => g.id === r.brewerId)?.defaultMethod;
  const method = r.method !== usual ? r.method : null, stacked = useStack(r);
  const grinder = gear.find((g) => g.id === r.grinderId)?.name ?? r.grinderName;
  const choice = grindFor(r, grinderId, grinders, gear);
  // For ground coffee (its own, or its bag's): no grinder or setting. With only the bag ground, the recipe keeps its own for another coffee.
  const ground = preGroundWords(recipeGround(r, bag));
  const grind = ground ?? grindLabel({ grinderId: choice.grinderId, grinderName: choice.grinderName, grindSetting: choice.setting, grindSize: choice.grindSize, grindTimeSec: choice.grindTimeSec }, gear, false);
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
  const [deleting, setDeleting] = useState(false);
  const del = async () => {
    if (canAiden && r.aidenProfile?.deviceProfileId && !fellowsOwn(r.aidenProfile)) return setDeleting(true);
    if (!confirm(`Delete "${r.name}"? Brews made with it keep their recipe name.${r.aidenProfile?.deviceProfileId ? " It stays on your Aiden." : ""}`)) return;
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
  const more = [
    ...(onEdit ? [{ label: "Edit", onClick: onEdit, testId: "recipe-edit" }] : []),
    ...(theirs ? [{ label: "Copy to my recipes", onClick: copy }] : []),
    ...(!theirs && onDuplicate ? [{ label: "Duplicate", onClick: onDuplicate, testId: "duplicate" }] : []),
    ...(canAiden && !(onAiden(r.aidenProfile) && !r.aidenProfile?.oneOff && fellowsOwn(r.aidenProfile)) ? [{ label: aidenThere ? "Aiden and brew.link…" : !r.aidenProfile?.deviceProfileId || fellowsOwn(r.aidenProfile) ? "Send to Aiden" : onAiden(r.aidenProfile) && !aidenLink ? "Make a brew.link" : "Update on Aiden", onClick: () => setAiden(aidenThere ? "open" : "send"), testId: "recipe-aiden" }] : []),
    ...(canShare ? [{ label: r.shared ? "Stop sharing" : "Share with household", onClick: share, testId: "recipe-share" }] : []),
    { label: "Share as CoffeeJSON…", onClick: () => setSharingCj(true), testId: "recipe-coffeejson" },
    ...(canAsk ? [{ label: "Ask the assistant", onClick: () => askAssistant({ kind: "recipe", id: r.id, label: r.name }) }] : []),
    { label: "Export Brewlab JSON…", onClick: () => exportItem("recipes", r.id), testId: "export-json" },
    ...(onEdit ? [{ label: "Delete", onClick: del, danger: true }] : []),
  ];
  return (
    <article ref={ref} className={`card recipe ${open ? "open" : ""}`} data-testid={`recipe-${r.id}`}>
      <div className="row-head">
        <button className="row-main" onClick={toggle} aria-expanded={open} data-testid="recipe-toggle">
          <span className="row-title">{r.name}</span>
          {canShare && r.shared && <span className="muted small">shared</span>}
        </button>
        {!theirs && <button className={`star ${r.favorite ? "on" : ""}`} aria-pressed={r.favorite} aria-label={r.favorite ? "Remove from favorites" : "Add to favorites"} onClick={fav}><Glyph name="star" filled={r.favorite} size={22} /></button>}
        <button className="primary small-btn" data-testid="recipe-brew" onClick={() => onBrew({ ...planFromRecipe(r), selectedGrinderId: grinderId })}>Brew</button>
        <Menu label={`More actions for ${r.name}`} items={more} />
      </div>
      <div className="recipe-preview">
        {/* Open, the measurement cards say the same. */}
        {!open && <ul className="plain recipe-chips" aria-label="Recipe measurements">
          {chips.map(({ icon, label, value }) => <li key={icon} title={`${label}: ${value}`}>
            <MetricIcon name={icon} /><span className="sr-only">{label} </span><span className="recipe-chip-value">{value}</span>
          </li>)}
        </ul>}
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
            { key: "grind", label: "Grind", ...grindMetric(grind, ground ? null : choice.grinderName) },
            ...(r.targetSec != null ? [{ key: "time" as const, label: "Target time", value: fmtTarget(r.targetSec), valueTestId: "recipe-target" }] : []),
          ]} />
          {(r.brewerName || method || r.roastLevel || r.coffee || bag || r.waterName || r.filters) && <dl className="rows">
            {r.brewerName && <div><dt>Brewer</dt><dd>{r.brewerName}{!r.brewerId ? " (removed from gear)" : ""}</dd></div>}
            {r.basket && <div data-testid="recipe-basket"><dt>{noun}</dt><dd>{basketWords(r.basket)}</dd></div>}
            {method && <div><dt>Grind category</dt><dd>{METHOD_LABELS[method]}</dd></div>}
            {r.roastLevel && <div><dt>Roast</dt><dd>{r.roastLevel}</dd></div>}
            {(r.coffee || bag) && <div><dt>Coffee</dt><dd>{bag ? `${bag.name} (from Stash)` : r.coffee}</dd></div>}
            {r.waterName && <div data-testid="recipe-water"><dt>Water</dt><dd>{r.waterName}{r.waterId == null ? " (removed)" : ""}</dd></div>}
            {stacked ? <div className="rows-stack" data-testid="recipe-filter"><dt>{stacked.length > 1 || stacked[0].n > 1 ? "Filters" : "Filter"}</dt><dd><FilterStackView filters={stacked} /></dd></div>
              : r.filters && <div data-testid="recipe-filter"><dt>Filter</dt><dd>{filtersWords(r.filters)}</dd></div>}
            {r.accessories && <div data-testid="recipe-accessories"><dt>Accessories</dt><dd><AccessoryLines used={r.accessories} /></dd></div>}
          </dl>}
          {!ground && <GrinderSwitcher recipe={r} value={grinderId} onChange={setGrinderId} idPrefix={`rc${r.id}`} onEditGrinder={onEditGrinder} />}
          {r.puckPrep && <section className="stack tight" data-testid="recipe-prep">
            <h3 className="eyebrow">Puck prep</h3>
            <PrepLines prep={r.puckPrep} />
          </section>}
          {r.steps.length > 0 && <section className="stack tight">
            <h3 className="eyebrow">Steps</h3>
            <StepList steps={r.steps} />
          </section>}
          {r.notes && <p className="muted small">{r.notes}</p>}
          {(aidenLink || (canAiden && onAiden(r.aidenProfile))) && (
            <div className="muted small" data-testid="recipe-aiden-link">{canAiden && r.aidenProfile?.deviceProfileId ? `${r.aidenProfile.stale ? "Changed since it was sent to" : "On"} ${r.aidenProfile.deviceName ?? "your Aiden"}` : "brew.link"}{aidenLink && <>: <a href={aidenLink} target="_blank" rel="noreferrer">{aidenLink.replace(/^https:\/\//, "")}</a></>}</div>
          )}
          {/* Brew and Edit (or, for someone else's recipe, Copy to my recipes) as buttons; everything is in the ⋯ at the top. */}
          <div className="row wrap card-actions">
            <button className="primary" onClick={() => onBrew({ ...planFromRecipe(r), selectedGrinderId: grinderId })}>Brew</button>
            {onEdit && <button onClick={onEdit}>Edit</button>}
            {theirs && <button onClick={copy}>Copy to my recipes</button>}
          </div>
        </div>
      )}
      {deleting && <AidenDeleteSheet recipe={r} onClose={() => setDeleting(false)} />}
      {aiden && <AidenSendSheet recipe={r} auto={aiden === "send"} onClose={() => setAiden(null)} />}
      {sharingCj && <ShareCoffeeJson recipe={r} onClose={() => setSharingCj(false)} />}
    </article>
  );
}

/* ------------------------------ Editor ------------------------------ */

export function RecipeEditor({ recipe, copyOf, onClose, draft, onBrew, initial, onSaved, sourceNote, carried, aidenDraft, aidenLink, resume, onEdit, warnings, aiEdit, changes, onDiscard, savedId: savedAs, keep = false }: { /** Comes back after a reload (its page reopens it with `resume`). */ keep?: boolean;  recipe: Recipe | null; /** A new one starting from this one. */ copyOf?: Recipe; onClose: () => void; draft?: BrewPlan; /** Brew it (the timer) or, with "log", log it without the timer. */ onBrew?: (plan: BrewPlan, mode?: "timer" | "log") => void; initial?: Partial<Recipe>; onSaved?: (id: number) => void; /** Where an unsaved `initial` came from (instead of the AI note), e.g. a CoffeeJSON file. */ sourceNote?: string;
  /** The CoffeeJSON element an opened recipe came from: saved with it, so sharing it sends what came in. */ carried?: unknown; /** Its settings for the Aiden (the assistant's, a brew.link's). */ aidenDraft?: AidenProfile | null; /** The brew.link they came from. */ aidenLink?: string | null } & DraftProps) {
  const source = draft ?? recipe ?? initial ?? copyOf;
  const { gear, bags, filters, limits, reload, toast, settings, recipes: allRecipes } = useData();
  const vocab = useVocab();
  const aidenBrewers = useAidenBrewers();
  // Saved and sent in one go: the send screen opens over the editor.
  const [sendNow, setSendNow] = useState<Recipe | null>(null);
  const demo = useDemo();
  const baselineLabel = vocab.roastLevels.find((l) => l.id === settings.roastNudge.baseline)?.label ?? "Medium-light";
  const temp = useTemp();
  const brewers = gear.filter((g) => g.type === "brewer");
  const grinders = gear.filter((g) => g.type === "grinder");
  const [f, setF] = useState(() => ({
    name: copyOf ? copyName(copyOf.name, allRecipes.filter((r) => r.mine !== false).map((r) => r.name)) : source?.name ?? "",
    brewerId: (initial ? initial.brewerId ?? null : copyOf ? copyOf.brewerId : source?.brewerId ?? brewers.find(inUse)?.id ?? null) as string | null,
    brewerName: source?.brewerName ?? null,
    method: (source?.method ?? null) as Method | null,
    coffee: source?.coffee || (source?.inventoryId != null ? bags.find((b) => b.id === source.inventoryId)?.name ?? "" : ""),
    doseG: (initial ? initial.doseG ?? null : source?.doseG ?? 20) as number | null,
    waterG: (initial ? initial.waterG ?? null : source?.waterG ?? 320) as number | null,
    tempC: (initial ? initial.tempC ?? null : copyOf ? copyOf.tempC : source?.tempC ?? 93) as number | null,
    grinderId: (initial ? initial.grinderId ?? null : copyOf ? copyOf.grinderId : source?.grinderId ?? grinders.find(inUse)?.id ?? null) as string | null,
    grinderName: source?.grinderName ?? null,
    grindSetting: source?.grindSetting ?? null as number | null,
    grindSecondary: source?.grindSecondary ?? "",
    ...bladeValue(source?.preGround ? null : source),
    // Beans: set here, or null = as its coffee is. The size is the ground coffee's, kept apart from a blade grinder's.
    preGround: (source?.preGround ?? null) as boolean | null,
    groundSize: (source?.preGround ? source.grindSize ?? null : null) as GrindSize | null,
    steps: (source?.steps ?? (initial ? [] : [{ label: "Pour to 320g", targetWaterG: 320, atSec: 0, detail: "" }])) as Step[],
    notes: source?.notes ?? "",
    inventoryId: source?.inventoryId ?? null as number | null,
    waterId: source?.waterId ?? null as number | null,
    waterName: source?.waterName ?? null as string | null,
    filters: source?.filters ?? null as FiltersUsed,
    basket: (source?.basket ?? null) as BasketUsed,
    puckPrep: (source?.puckPrep ?? null) as PuckPrep,
    accessories: (source?.accessories ?? null) as Accessories,
    roastLevel: source?.roastLevel ?? null as string | null,
    targetSec: source?.targetSec ?? null as number | null,
    ...drinkValue(source),
    ...((resume?.f ?? {}) as {}),
    // A suggested change gives one size: the ground coffee's when that's what it is.
    ...(resume?.f && !("groundSize" in resume.f) && ((resume.f as Partial<Recipe>).preGround ?? recipe?.preGround) ? { groundSize: ((resume.f as Partial<Recipe>).grindSize ?? recipe?.grindSize ?? null) as GrindSize | null, ...bladeValue(null) } : {}),
  }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(recipe?.id ?? savedAs ?? null);
  const [timePct, setTimePct] = useState<number | null>(draft && settings.timeNudge.enabled ? settings.timeNudge.percent : null);
  const [quantityWarning, setQuantityWarning] = useState(false);
  const [grindMessage, setGrindMessage] = useState<string | null>(null);
  // Grinder switches convert from the setting last typed (or the original), so A → B → A gives the original back.
  const grindOrigin = useRef({ grinderId: f.grinderId, grindSetting: f.grindSetting, ...bladeValue(f) });
  // Separate adjustments belong to their grinder; retain edits when switching away and back.
  const secondaryByGrinder = useRef(new Map<string, string>(f.grinderId ? [[f.grinderId, f.grindSecondary]] : []));
  const initialForm = useRef<string>(keep && resume?.initial ? resume.initial : JSON.stringify(f));
  const savedTiming = useRef(timePct);
  // An AI recommendation that was never saved is lost on close, so ask even when it's untouched.
  const unsavedDraft = draft != null && savedId == null;
  const close = () => {
    if (saving) return;
    if (onEdit != null || (sourceNote && savedId == null ? confirmDiscard(true, "Discard this recipe? It hasn't been saved.") : unsavedDraft ? confirmDiscard(true, "Discard this recommendation? It hasn't been saved.") : confirmDiscard(prog != null || JSON.stringify(f) !== initialForm.current || (draft != null && timePct !== savedTiming.current)))) onClose();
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
  // A new recipe starts like its method (a shot isn't 20 g to 320 g with a pour), and with its basket's size, until its amounts or steps are touched.
  const starts = useBrewVocab()?.starts, starter = useRef<string | null>(resume ? resume.starter ?? null : source ? null : JSON.stringify([f.doseG, f.waterG, f.steps]));
  useEffect(() => {
    if (starter.current == null || !starts || gear.find((g) => g.id === f.brewerId)?.profiles) return;
    if (JSON.stringify([f.doseG, f.waterG, f.steps]) !== starter.current) { starter.current = null; return; }
    const its = effMethod ? starts[effMethod] : undefined, doseG = its ? f.basket?.grams ?? its.doseG ?? 20 : 20, waterG = its ? Math.round(doseG * its.ratio) : 320;
    const steps: Step[] = [{ label: its?.step ?? `Pour to ${waterG}g`, targetWaterG: waterG, atSec: 0, detail: "" }];
    const now = JSON.stringify([doseG, waterG, steps]);
    if (now === starter.current) return;
    const clean = initialForm.current === JSON.stringify(f), next = { ...f, doseG, waterG, steps };
    starter.current = now; base.current = { steps, water: waterG }; lastWater.current = waterG;
    held.setBoth(doseG, waterG); setF(next);
    if (clean) initialForm.current = JSON.stringify(next);
  }, [starts, effMethod, f.basket, f.brewerId]); // eslint-disable-line react-hooks/exhaustive-deps
  // A recipe for an Aiden is its brew profile: the fields below offer only what the Aiden takes, and its steps are its bloom and pulses.
  // One from elsewhere is made one that fits as it opens (or as its brewer becomes the Aiden), and says what that changed.
  const isAiden = takesAidenProfile(f, aidenBrewers), cold = isAiden && aidenCold(effMethod);
  // A drip machine: its steps are notes for its own screen (gear `automatic`).
  const itsBrewer = gear.find((g) => g.id === f.brewerId), selfBrews = !isAiden && itsBrewer?.automatic === true, brewerName = itsBrewer?.name;
  const [prog, setProg] = useState<AidenProfile | null>(() => (resume && "aiden" in resume ? resume.aiden ?? null : null));
  const [taken, setTaken] = useState(0);
  const aidenBase = useMemo(() => {
    if (!isAiden) return null;
    const saved = recipe ? allRecipes.find((x) => x.id === recipe.id) ?? recipe : copyOf ?? null; // a duplicate starts from its settings, never its brew.link or its place on the Aiden
    const given = aidenDraft ?? (aiEdit && resume?.aiden) ?? null;
    const blank = !source && f.steps.length === 1 && f.steps[0].label === "Pour to 320g";
    const fit = asAidenRecipe({ ...f, method: cold ? "coldbrew" : f.method }, given ? { profile: given } : blank ? { profile: AIDEN_START } : saved?.aidenProfile, settings.aidenWater, (c) => temp.fmt(c));
    return blank ? { ...fit, notes: [] } : fit;
  }, [isAiden, cold, taken]);
  /** What's on the Aiden was kept: the recipe's settings here follow it; what else was changed on this screen stays. */
  const takeAiden = (r: Recipe) => {
    const its = { name: r.name, method: r.method, doseG: r.doseG, waterG: r.waterG, tempC: r.tempC, steps: r.steps }, next = { ...f, ...its };
    base.current = { steps: r.steps, water: r.waterG }; lastWater.current = r.waterG;
    initialForm.current = JSON.stringify({ ...JSON.parse(initialForm.current), ...its });
    setF(next); held.setBoth(r.doseG, r.waterG); setProg(null); setTaken((n) => n + 1);
  };
  /** The recipe as it's saved and brewed: for an Aiden, one it can brew. */
  const fitted = (() => {
    if (!aidenBase) return null;
    const at = asAidenRecipe({ ...f, doseG: held.dose, waterG: held.water, method: cold ? "coldbrew" : f.method }, aidenBase.profile && { profile: aidenBase.profile }, settings.aidenWater);
    return cold || !aidenBase.profile ? at : { ...at, ...withProgram({ name: f.name, doseG: at.doseG, waterG: at.waterG, tempC: null, steps: f.steps }, prog ?? aidenBase.profile, at.basket) };
  })();
  // Its basket has a grind range of its own: a recipe that says another one (an older 320 ml "drip coffee maker", a V60's) has its setting
  // moved to the same place there as it opens. A plain open isn't an edit.
  useEffect(() => {
    if (!fitted?.profile || fitted.method === effMethod) return;
    const g = grinders.find((x) => x.id === f.grinderId), to = fitted.method as Method;
    const moved = f.grindSetting == null ? null : g ? settingForMethod(f.grindSetting, g, effMethod, to) : null;
    const clean = initialForm.current === JSON.stringify(f), next = { ...f, method: to, ...(moved != null ? { grindSetting: moved } : {}) };
    setF(next);
    if (clean) initialForm.current = JSON.stringify(next);
    if (moved != null) grindOrigin.current = { grinderId: f.grinderId, grindSetting: moved, ...bladeValue(null) };
    if (f.grindSetting != null) setGrindMessage(moved != null ? `Moved to the same place in the grinder's range for ${METHOD_LABELS[to].toLowerCase()}. A starting point.` : `Check the setting: it was for ${METHOD_LABELS[effMethod].toLowerCase()}.`);
  }, [isAiden, cold]); // eslint-disable-line react-hooks/exhaustive-deps
  // For ground coffee no grinder is asked for: set here, it's saved without one; when only its bag is ground, an existing setting is kept for
  // another coffee (a new recipe doesn't save the preselected grinder).
  const itsBag = bags.find((b) => b.id === f.inventoryId);
  const beans = groundValue(recipeGround({ preGround: f.preGround, grindSize: f.groundSize, inventoryId: f.inventoryId }, itsBag)), ground = beans.preGround;
  const setBeans = (to: GroundValue) => setF((x) => {
    // Back to how its coffee is: it follows the coffee again.
    const its = groundValue(itsBag), v = beansChange(to, beans, its), same = v.preGround === its.preGround && (!v.preGround || v.grindSize === its.grindSize);
    return { ...x, preGround: same ? null : v.preGround, groundSize: v.preGround && !same ? v.grindSize : null };
  });
  const noGrinder = f.preGround ? { grinderId: null, grinderName: null, grindSetting: null, grindSecondary: "", grindSize: f.groundSize, grindTimeSec: null }
    : ground && !recipe && f.grindSetting == null ? { grinderId: null, grinderName: null, grindSecondary: "", ...bladeValue(null) } : {};
  const out = fitted ? { ...f, ...noGrinder, doseG: fitted.doseG, waterG: fitted.waterG, tempC: fitted.tempC, steps: fitted.steps, method: cold ? f.method : fitted.method as Method } : { ...f, ...noGrinder };
  const itsGrinder = grinders.find((g) => g.id === f.grinderId), blade = byBlade(itsGrinder, f);
  const brewVocab = useBrewVocab();
  useReportEdits(onEdit, { f, base: base.current, aiden: prog });
  useKeepForReload(keep ? "recipe-form" : null, recipe?.id ?? null, { f, base: base.current, aiden: prog, initial: initialForm.current, copyId: copyOf?.id, starter: starter.current });
  // The other basket has its own grind range (and the grind category says which basket it is): the setting moves to the same place there (and back again).
  /** Another brewer: a filter that's known not to go in it gives way to the only one of yours that does, else to none. */
  const basketWas = useRef<BasketUsed>(null);
  const pickBrewer = (id: string | null) => {
    const to = gear.find((g) => g.id === id) ?? null, method = methodOf({ method: null, brewerId: id }, gear) as Method;
    const wrong = to != null && f.filters?.some((x) => { const own = filters.find((m) => m.id === x.id); return own != null && filterFitsBrewer(own.fits, to) === false; });
    const fit = wrong ? filters.filter((m) => filterFitsBrewer(m.fits, to, f.method ?? method) === true) : [];
    if (wrong) filterBasket.current = null;
    // Its own baskets: one by the same name (or your answer when switching back), else none.
    const at = basketOn(to?.baskets, f.basket ?? basketWas.current), basket = at ? usedBasket(at) : null;
    if (f.basket) basketWas.current = f.basket;
    setF((x) => ({ ...x, brewerId: id, basket, ...(wrong ? { filters: fit.length === 1 ? [{ id: fit[0].id, name: fit[0].name, n: 1, place: null }] : null } : {}) }));
  };
  /** What it's brewed in: on an Aiden the one picked for the mode it runs in, else the first that does. */
  const itsBaskets = gear.find((g) => g.id === f.brewerId)?.baskets, aidenOwn = fitted && !cold ? inMode(itsBaskets, fitted.basket, f.basket) : null;
  const basketNow = isAiden ? aidenOwn && usedBasket(aidenOwn) : f.basket;
  /** Another basket: a filter that only goes in the last one gives way to the only one of yours that fits, else to none. */
  const pickBasket = (v: BasketUsed) => {
    const its = gear.find((g) => g.id === f.brewerId) ?? null, same = !isAiden || basketOn(itsBaskets, v)?.mode === fitted?.basket;
    const wrong = same && otherBasketOnly(f.filters, filters, its, null, v), fit = wrong ? filters.filter((x) => filterFitsBrewer(x.fits, withBasket(its, v)!) === true) : [];
    setF((x) => ({ ...x, basket: v, ...(wrong ? { filters: fit.length === 1 ? [{ id: fit[0].id, name: fit[0].name, n: 1, place: null }] : null } : {}) }));
  };
  const filterBasket = useRef<{ method: string; filters: FiltersUsed } | null>(null);
  const grindBasket = useRef<{ method: string; setting: number | null } | null>(null);
  const setAidenAmounts = (doseG: number | null, waterG: number, basket: AidenBasket) => {
    const g = grinders.find((x) => x.id === f.grinderId), from = fitted?.method, to = cold ? "coldbrew" : BASKET_METHOD[basket];
    if (!cold) set("method", to as Method);
    if (from && from !== to) {
      // The other basket takes another filter: one that only goes in this one stays behind (and is back when you switch back).
      const was = filterBasket.current, its = gear.find((g) => g.id === f.brewerId) ?? null;
      if (was?.method === to) { set("filters", was.filters); filterBasket.current = null; }
      else if (otherBasketOnly(f.filters, filters, its, to as Method)) {
        filterBasket.current = { method: from, filters: f.filters };
        const fit = filters.filter((x) => filterFitsBrewer(x.fits, its!, to as Method) === true);
        set("filters", fit.length === 1 ? [{ id: fit[0].id, name: fit[0].name, n: 1, place: null }] : null);
      }
    }
    if (from && from !== to && f.grindSetting != null) {
      const was = grindBasket.current ?? { method: from, setting: f.grindSetting };
      grindBasket.current = was;
      const moved = was.method === to ? was.setting : g ? settingForMethod(was.setting!, g, was.method as Method, to as Method) : null;
      if (moved != null) set("grindSetting", moved);
      setGrindMessage(was.method === to ? null : `${BASKETS[basket]} basket: ${moved != null ? `moved to the same place in the grinder's range for ${METHOD_LABELS[to as Method].toLowerCase()}. A starting point.` : `grind ${to === "batch" ? "coarser" : "finer"} than before.`}`);
    }
    held.setBoth(doseG, waterG);
  };
  const pickedBag = bags.find((b) => b.id === f.inventoryId) ?? null;
  const pickedRoast = roastLevelOf(pickedBag?.roastLevel, vocab.roastLevels);
  const timingFactor = draft && !isAiden ? timeFactor(draft.doseG, f.doseG, timePct) : 1;
  const finalSteps = scaleStepTimes(out.steps, timingFactor);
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

  /** `then`: Save and brew (a recipe for an Aiden is saved first, so it can be sent from Brew setup), or Save and send to the Aiden. */
  const save = async (then: "brew" | "send" | null = null) => {
    setError(null);
    // A plan the AI wrote is checked like a recommendation: new drafts, and an AI change to an existing recipe whose steps
    // differ from the saved ones (an unrelated change to an older recipe with loose steps still saves).
    const stepsOf = (steps: Step[] | undefined) => JSON.stringify((steps ?? []).map((x) => ({ ...x, detail: x.detail || null })));
    const aiSteps = !isAiden && aiEdit && recipe != null && stepsOf(f.steps) !== stepsOf(recipe.steps);
    if ((draft || initial || aiSteps) && !(cold && !out.steps.length)) { const problem = validateBrewPlan(out.name, out.doseG, out.waterG, finalSteps); if (problem) { showPlanError(problem); return; } }
    // One of Fellow's stays as it is: a change to what the Aiden runs is saved as a copy.
    const now = recipe && savedId === recipe.id ? allRecipes.find((x) => x.id === recipe.id) ?? recipe : null;
    setSaving(true);
    const freeName = (taken: string[]) => copyForChange(now, fitted?.profile ?? null, out.name, taken), copyAs = freeName([]) && freeName(demo ? allRecipes.map((x) => x.name) : await takenNames(allRecipes));
    if (copyAs && !askFellowsCopy(copyAs)) { setSaving(false); return; }
    try {
      const body = { ...out, ...(copyAs ? { name: copyAs } : {}), ...finalTarget, coffee: f.coffee || null, notes: f.notes || null, basket: basketNow, puckPrep: prepPayload(f.puckPrep), accessories: accessoriesPayload(f.accessories),
        steps: finalSteps.map((s) => ({ ...s, detail: s.detail || null })), ...(carried && savedId == null ? { coffeejson: carried } : {}) };
      // What the Aiden runs is saved with the recipe, in one go. Imported and unchanged, its brew.link still gives it.
      const profile = fitted?.profile ? { ...fitted.profile, ...(copyAs ? { title: aidenTitle(copyAs) } : {}) } : null;
      const aiden = profile ? { aiden: { profile, ...(aidenLink && aidenDraft && sameProfile(profile, aidenDraft) ? { link: aidenLink } : {}), fromRecipe: recipeFingerprint({ ...body, doseG: body.doseG ?? 0, waterG: body.waterG ?? 0 }) } } : {};
      const saved = savedId != null && !copyAs ? await api.put<Recipe>(`/api/recipes/${savedId}`, { ...body, ...aiden }) : await api.post<Recipe>("/api/recipes", { ...body, ...aiden });
      setSavedId(saved.id); initialForm.current = JSON.stringify(f); savedTiming.current = timePct;
      await reload(["recipes", "water"]);
      toast(copyAs ? `Saved as “${copyAs}”` : "Recipe saved");
      onSaved?.(saved.id);
      // A recommendation stays open after saving, so Brew now is still one tap away.
      if (then === "brew") brewNow("timer", saved.id);
      else if (then === "send") setSendNow(saved);
      else if (!draft && !(initial && onBrew)) onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveFirst = savedId == null && isAiden && !cold;
  // Sending is offered when something the Aiden runs, or the name, isn't what's there already (a grind or a note isn't).
  const itsAiden = savedId != null ? allRecipes.find((x) => x.id === savedId)?.aidenProfile : null;
  const canSend = isAiden && !cold && !demo && !nothingToSend(itsAiden, fitted?.profile);
  const brewNow = (mode: "timer" | "log" = "timer", id = savedId) => {
    const problem = validateBrewPlan(out.name, out.doseG, out.waterG, finalSteps);
    if (problem) { showPlanError(problem); return; }
    const brewer = brewers.find((g) => g.id === f.brewerId), grinder = grinders.find((g) => g.id === f.grinderId);
    onBrew?.({ ...out, ...finalTarget, basket: basketNow, recipeId: id, name: f.name, brewerName: brewer?.name ?? f.brewerName, grinderName: out.grinderId == null ? out.grinderName : grinder?.name ?? f.grinderName,
      doseG: out.doseG!, waterG: out.waterG!, steps: finalSteps, coffee: f.coffee || null, grindSecondary: out.grindSecondary || null, notes: f.notes || null }, mode);
  };

  const opened = recipe && allRecipes.find((x) => x.id === recipe.id), onItsAiden = looksAtAiden(opened, aidenBrewers) ? opened : null;
  const brewerMissing = f.brewerId && !brewers.some((b) => b.id === f.brewerId);
  // With the grinder: it says which of its ranges the setting sits in.
  const category = (
    <Field label="Grind category" info="Selects the reference range for grinder conversions and adjustments. Choose the range closest to this recipe." htmlFor="re-method">
            <select id="re-method" value={f.method ?? ""} onChange={(e) => set("method", (e.target.value || null) as Method | null)}>
              <option value="">{METHOD_LABELS[effMethod]} (default)</option>
              {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
            </select>
          </Field>
  );
  return (
    <FullScreen title={draft ? "Recommended recipe" : recipe ? "Edit recipe" : copyOf ? "Duplicate recipe" : "New recipe"} onClose={close}
      footer={draft || (initial && onBrew) ? <div className="row"><button disabled={saving} onClick={() => save()} aria-label={saving ? undefined : "Save recipe"}>{saving ? "Saving…" : <>Save<span className="wide-word"> recipe</span></>}</button><button disabled={saving} onClick={() => brewNow("log")} data-testid="recipe-log-brew" aria-label="Log brew">Log<span className="wide-word"> brew</span></button><button className="primary grow" disabled={saving} onClick={() => (saveFirst ? save("brew") : brewNow())}>{saveFirst ? "Save and brew" : "Brew now"}</button></div>
        : canSend ? <div className="row"><button disabled={saving} onClick={() => save()} aria-label="Save recipe">Save<span className="wide-word"> recipe</span></button><button className="primary grow" disabled={saving} data-testid="save-send" onClick={() => save("send")}>{saving ? "Saving…" : "Save and send to Aiden"}</button></div>
        : <div className="row"><button onClick={close}>Cancel</button><button className="primary grow" disabled={saving} onClick={() => save()}>{saving ? "Saving…" : "Save recipe"}</button></div>}>
      <div className="stack form grouped" data-testid={draft ? "recommended-recipe-editor" : undefined}>
        {aiEdit && <AiDraftNote onDiscard={onDiscard} text={AI_EDIT_NOTE} warnings={warnings} changes={changes} />}
        {(draft || initial) && <AiDraftNote onDiscard={onDiscard} text={sourceNote ?? `AI-generated starting point. Review and adjust the recipe before saving${draft || onBrew ? " or brewing" : ""}.`} warnings={warnings} />}
        {aidenBase && <AidenFitNotes notes={aidenBase.notes} />}
        <div className="group">
        <Field label="Name" htmlFor="re-name"><AutoTextarea singleLine id="re-name" value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Brewer" htmlFor="re-brewer">
            <select id="re-brewer" value={f.brewerId ?? ""} onChange={(e) => pickBrewer(e.target.value || null)}>
              {(!f.brewerId || brewerMissing) && <option value="">{f.brewerName ?? "None"}{brewerMissing ? " (removed)" : ""}</option>}
              {offered(brewers, f.brewerId, source?.brewerId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          {!isAiden && <BasketSelect id="re-basket" value={f.basket} onChange={pickBasket} brewerId={f.brewerId} />}
          {isAiden ? <Field label="Brew" htmlFor="re-aiden-kind" hint={cold ? "Uses the Aiden's own Cold Brew profile (in Guided Brew), so there's nothing to send." : undefined}>
            <Seg big label="Brew" id="re-aiden-kind" value={cold} onChange={(v) => set("method", v ? "coldbrew" : null)} options={[[false, "Hot"], [true, "Cold brew"]]} />
          </Field> : null}
          {fitted && !cold && <AidenBasketPick recipe={fitted} onChange={setAidenAmounts} idPrefix="re" brewerId={f.brewerId} used={basketNow} onBasket={pickBasket} />}
        </div>
        <FilterSelect id="re-filter" value={f.filters} onChange={(v) => { filterBasket.current = null; set("filters", v); }} brewerId={f.brewerId} basket={basketNow} method={effMethod} whenNone />
        {onItsAiden && !aiEdit && !sendNow && !saving && <AidenKeepCheck recipe={onItsAiden} onTake={takeAiden} />}
        {sendNow && <AidenSendSheet auto recipe={allRecipes.find((x) => x.id === sendNow.id) ?? sendNow} onClose={() => { setSendNow(null); if (!draft && !(initial && onBrew)) onClose(); }} />}
        <div className="group">
        <CoffeeField idPrefix="re" inventoryId={f.inventoryId} coffee={f.coffee} bags={bags} onChange={(v, bag) => {
          // The bag's roast fills an empty "Written for a roast"; one you chose is kept (the button below offers the bag's).
          const roast = roastLevelOf(bag?.roastLevel, vocab.roastLevels)?.label ?? null;
          // Another coffee says for itself whether it's ground.
          setF((x) => ({ ...x, ...v, ...(bag && bag.id !== x.inventoryId ? { preGround: null, groundSize: null } : {}), roastLevel: bag ? x.roastLevel ?? roast : x.roastLevel }));
        }} />
        <GroundFields idPrefix="re" bag={itsBag} value={beans} method={effMethod} onChange={setBeans} />
        {ground && !f.preGround && (f.grindSetting != null || bladeWords(f)) && <p className="hint" data-testid="re-ground-kept">The recipe keeps its grind for other coffees.</p>}
        <Field label="Written for a roast" htmlFor="re-roast" info={`Brew setup moves the grind for a bag of another roast (Settings → Grind for the roast). Not set: ${baselineLabel.toLowerCase()}.`}>
          <select id="re-roast" value={f.roastLevel ?? ""} onChange={(e) => set("roastLevel", e.target.value || null)}>
            <option value="">Not set</option>
            {vocab.roastLevels.map((l) => <option key={l.id} value={l.label}>{l.label}</option>)}
            {f.roastLevel && !vocab.roastLevels.some((l) => l.label === f.roastLevel) && <option value={f.roastLevel}>{f.roastLevel} (as entered)</option>}
          </select>
        </Field>
        {pickedRoast && pickedRoast.label !== f.roastLevel && (
          <button type="button" className="link at-start" data-testid="re-roast-from-bag" onClick={() => set("roastLevel", pickedRoast.label)}>
            Set to {pickedBag!.name}'s roast ({pickedRoast.label.toLowerCase()})
          </button>
        )}
        <WaterSelect id="re-waterrec" value={f.waterId} onChange={(id) => setF((x) => ({ ...x, waterId: id, waterName: id == null ? null : x.waterName }))} keptName={f.waterName} />
        </div>
        {ground ? !isAiden && <div className="group">{category}</div>
        : <div className="group">
          <Field label="Grinder" htmlFor="re-grinder">
            <select id="re-grinder" value={f.grinderId ?? ""} onChange={(e) => { const id = e.target.value || null; if (id === f.grinderId) return;
              if (f.grinderId) secondaryByGrinder.current.set(f.grinderId, f.grindSecondary);
              const secondary = id ? secondaryByGrinder.current.get(id) ?? "" : "";
              const origin = grindOrigin.current;
              if (id != null && id === origin.grinderId) { setGrindMessage(null); setF((x) => ({ ...x, grinderId: id, grinderName: grinders.find((g) => g.id === id)?.name ?? null, grindSetting: origin.grindSetting, ...bladeValue(origin), grindSecondary: secondary })); return; }
              const choice = id ? grindFor({ ...f, ...origin }, id, grinders, gear) : null;
              const toBlade = isBlade(grinders.find((g) => g.id === id));
              setGrindMessage(choice?.warning ?? choice?.message ?? (choice?.converted ? "Estimated from the previous grinder; dial in to taste." : "Enter a setting for this grinder."));
              setF((x) => ({ ...x, grinderId: id, grinderName: choice?.grinderName ?? null, grindSetting: choice?.setting ?? null, grindSize: toBlade ? usualSize(brewVocab, effMethod) : null, grindTimeSec: null, grindSecondary: secondary })); }}>
              {(!f.grinderId || !grinders.some((g) => g.id === f.grinderId)) && <option value="">{f.grinderName ?? "None"}</option>}
              {offered(grinders, f.grinderId, source?.grinderId).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          {!isAiden && category}
          {blade ? <BladeFields idPrefix="re" value={bladeValue(f)} grinderId={f.grinderId} method={effMethod} doseG={held.dose} from={recipe && recipe.grinderId === f.grinderId ? recipe : null}
            onChange={(v) => { setF((x) => ({ ...x, ...v })); setGrindMessage(null); grindOrigin.current = { grinderId: f.grinderId, grindSetting: f.grindSetting, ...v }; }} />
          : <Field label={`Grind setting${grinders.find((g) => g.id === f.grinderId)?.units ? ` (${grinders.find((g) => g.id === f.grinderId)!.units})` : ""}`} htmlFor="re-grind">
            <GrindInput id="re-grind" grinder={grinders.find((g) => g.id === f.grinderId)} value={f.grindSetting} onChange={(n) => { set("grindSetting", n); setGrindMessage(null); grindBasket.current = null; grindOrigin.current = { grinderId: f.grinderId, grindSetting: n, ...bladeValue(null) }; }} />
          </Field>}
        {grindMessage && <div className="hint" role="status">{grindMessage}</div>}
        {!blade && (grinders.find((g) => g.id === f.grinderId)?.grindRanges?.secondaryLabel || f.grindSecondary) && <Field label={`${grinders.find((g) => g.id === f.grinderId)?.grindRanges?.secondaryLabel || "Secondary grind setting"} (optional)`} htmlFor="re-grind-secondary" info="This separate adjustment is recorded but not included in conversions."><input id="re-grind-secondary" maxLength={100} value={f.grindSecondary} onChange={(e) => set("grindSecondary", e.target.value)} /></Field>}
        </div>}
        <div className="group">
          {fitted ? <AidenAmountFields recipe={fitted} cold={cold} brewerId={f.brewerId} used={basketNow} onChange={setAidenAmounts} idPrefix="re" />
            : <RatioFields held={held} idPrefix="re" method={effMethod} waterLabel={effMethod === "espresso" ? "Yield" : "Water"} note={<>The steps' water targets follow the {effMethod === "espresso" ? "yield" : "water"}.</>} />}
        {!isAiden && <BasketNote basket={f.basket} doseG={held.dose} />}
        {draft && !isAiden && f.doseG !== draft.doseG && f.steps.some((s) => (s.atSec ?? 0) > 0) && <>
          <Field label="Timing per 2× dose" htmlFor="re-timing" info="Adjust step times for the change from the recommended dose. Empty or 0 keeps the original times."><UnitInput unit="%" id="re-timing" value={timePct} onChange={setTimePct} min={0} max={100} decimals={1} /></Field>
          {timingFactor !== 1 && <div className="hint" role="status">Step times will be {Math.round(Math.abs(timingFactor - 1) * 100)}% {timingFactor > 1 ? "longer" : "shorter"} when saved or brewed. {hasTimeText(f.steps) && "Times written in instructions do not change; review them before brewing."}</div>}
          {timingTooLong && <div className="note" role="alert">Adjusted step times exceed the supported limit. Reduce the timing percentage before saving or brewing.</div>}
        </>}
        {!fitted?.profile && !cold && <Field label="Water temperature" htmlFor="re-temp"><TempInput id="re-temp" value={f.tempC} onChange={(n) => set("tempC", n)} /></Field>}
        <Field label="Target time" htmlFor="re-target" info="When the whole brew should finish, as m:ss: an espresso shot about 0:30, a V60 about 3:15. Brew setup and the timer show it, and the log compares the time with it (a few seconds either side counts as on target: Settings → Brewing).">
          <TimeInput id="re-target" value={f.targetSec} onChange={(n) => set("targetSec", n)} min={1} max={limits?.totalTimeSec.max} />
        </Field>
        {f.targetSec != null && finalTarget.targetSec !== f.targetSec && <p className="muted small hint" data-testid="re-target-said">{fmtTarget(finalTarget.targetSec!)} with the timing adjustment</p>}
        </div>
        <DrinkFields idPrefix="re" method={effMethod} value={drinkValue(f)} onChange={(d) => setF((x) => ({ ...x, ...d }))} />
        <AccessoryFields idPrefix="re" value={f.accessories} onChange={(v) => set("accessories", v)} />
        <PrepFields idPrefix="re" method={effMethod} value={f.puckPrep} onChange={(v) => set("puckPrep", v)} />
        {fitted?.profile ? <AidenProgramFields p={fitted.profile} onChange={setProg} waterG={fitted.waterG} basket={fitted.basket} idPrefix="ap" /> : cold && !fitted?.steps.length ? null : <>
        <h3 className="group-title">Steps</h3>
        {selfBrews && <p className="hint" data-testid="re-automatic">{brewerName} brews by itself, so there are no pours to time. The first step fills it; add only what you do yourself, like stirring the carafe.</p>}
        {draft && !f.steps.some((s) => s.targetWaterG != null && s.targetWaterG > 0) && <div className="note" role="status">No water targets were provided. Review the instructions and add targets if this brew needs timed pours.</div>}
        {quantityWarning && <div className="note" role="status">Water targets were scaled. Review quantities in the written step instructions; their text does not change automatically. <button type="button" className="link" onClick={() => setQuantityWarning(false)}>Dismiss</button></div>}
        {draft && noWaterTargets(f.steps) && <div className="note" role="status" data-testid="no-water-targets">This recommendation has no water targets. Add them to the steps so the timer can show each pour and scaling can adjust them.</div>}
        {incompleteWaterTarget(f.steps, f.waterG) && <div className="note" role="status">The last water target is below the total water. Check whether the remaining water is described in the instructions.</div>}
        {f.steps.map((s, i) => (
          <div key={i} className="group step-edit">
            <ItemHead title={`Step ${i + 1}`} removeLabel={`Remove step ${i + 1}`} onRemove={() => setSteps(f.steps.filter((_, j) => j !== i))} />
            <AutoTextarea singleLine className="step-detail" id={`re-label${i}`} aria-label={`Step ${i + 1} label`} placeholder="Name" value={s.label} onChange={(e) => setStep(i, { label: e.target.value })} />
            <AutoTextarea className="step-detail" aria-label={`Step ${i + 1} detail`} placeholder="Details" value={s.detail ?? ""} onChange={(e) => setStep(i, { detail: e.target.value })} />
              <div className="cols cols-2">
              <Field label="Target water (total)" htmlFor={`re-st${i}`}><UnitInput unit="g" id={`re-st${i}`} value={s.targetWaterG} onChange={(n) => setStep(i, { targetWaterG: n })} min={0} max={limits?.targetWaterG.max} decimals={1} /></Field>
              <Field label="Start time" htmlFor={`re-sa${i}`} info="When the step starts on the timer, as m:ss (or seconds); 0:00 for the first step."><TimeInput id={`re-sa${i}`} value={s.atSec} onChange={(n) => setStep(i, { atSec: n })} min={0} max={limits?.atSec.max} />
                {timingFactor !== 1 && s.atSec != null && finalSteps[i]?.atSec != null && <span className="muted small hint" data-testid={`re-scaled-at${i}`}>Starts at {fmtTime(finalSteps[i].atSec!)} with the timing adjustment</span>}</Field>
              </div>
            {(initial || draft) && s.atSec == null && <p className="hint" data-testid={`missing-step-time-${i}`}>Add a start time for this step before saving. The time is measured from when you start the timer.</p>}
            {error && new RegExp(`(?:Step|step) ${i + 1}(?:\\D|$)`).test(error) && <div className="error small" role="alert">{error}</div>}
          </div>
        ))}
        <button type="button" onClick={() => setSteps([...f.steps, { label: "", targetWaterG: f.waterG, atSec: (f.steps.at(-1)?.atSec ?? 0) + 30, detail: "" }])}>+ Add step</button>
        </>}
        <div className="group"><Field label="Notes" htmlFor="re-notes"><textarea id="re-notes" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field></div>
        {/* A step's problem is shown under that step, not here as well. */}
        <ErrorBox error={error && /(?:Step|step) \d+/.test(error) && f.steps.length ? null : error} />
      </div>
    </FullScreen>
  );
}
