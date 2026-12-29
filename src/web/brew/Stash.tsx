import { useBrewVocab } from "./Advice";
import { methodOf } from "../grindui";
import { preGroundWords, sizeFits, sizeRange } from "../../shared/grindsize";
import { GroundFields, groundValue } from "./GrindFields";
import type { PriceFrom } from "../../shared/money";
import { BrewNextCard } from "./BrewNext";
import { Photo, RemovablePhoto } from "./BrewPhotos";
import { ImagePicker } from "./ImagePicker";
import { BLEND_ORIGIN, MAX_COMPONENTS, blendWords, varietySuggestions, summaryOf, isBlend, componentsProblem, pctTotal, tidyComponents, unstatedWords, type Component } from "../../shared/composition";
import { DECAFFEINATION_METHODS, decafBadge, separateDecaffeination, type Decaffeination } from "../../shared/decaffeination";
import { AiDraftNote, AI_EDIT_NOTE, useReportEdits, type DraftProps } from "./AiDraft";
import { exportItem } from "../ItemsTransfer";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { httpUrl } from "../../shared/url";
import { useEffect, useMemo, useRef, useState } from "react";
import { readElevation } from "../../shared/elevation";
import { api, opId, type Bag, type Brew, type Recipe } from "../api";
import { useMe } from "../Auth";
import { AutoTextarea, Glyph, Switch, useData, useBandedBags, useDemo, Field, ChoiceField, FullScreen, ErrorBox, NumInput, Stars, Menu, fmtDate, daysSince, useAction, usePref, SearchInput, useVocab, TagInput, ListTextInput, useUsedValues, asSuggestions, ElevationInput, getPref, confirmDiscard, CardHead, useMoney, foundPriceNote } from "../ui";
import { usualDose } from "../../shared/brewnext";
import { BAG_SORTS, BAG_FACETS, BAG_DATES, sortBags, bagMatches, freshnessNote, freshnessAge, restState, splitTags, type BagSort, type SortDir, type RestOverrides, type RoastLevelDef, type FilterableBag, type FrozenPeriod } from "../../shared/stash";
import { NO_FILTERS, matchesFilters, type Filters } from "../../shared/filters";
import { effectiveWindow } from "../../shared/coffee";
import { fmtG } from "../../shared/brew";
import { FreshnessBar, MetricIcon, MetricTile, RangeBar } from "../cards";
import { CoffeePage } from "./Coffee";
import { ActiveFilters, FilterButton, FilterSheet } from "../filters";
import { RecipeEditor } from "./Recipes";
import { RecommendBrew } from "./RecommendBrew";
import { ScaleDialog, ResumeScaleDialog, getActiveBrew, resumesUnderPicker, planFromRecipe, type BrewPlan, type ActiveBrew } from "./ScaleDialog";
import { CoffeeJsonFlow, ShareCoffeeJson } from "./CoffeeJson";

const VERDICTS = [
  { id: "loved", label: "Loved" },
  { id: "liked", label: "Liked" },
  { id: "not_for_me", label: "Not for me" },
  { id: "disliked", label: "Disliked" },
];

/** Whether this person has a usable AI provider (Recommend a brew); never in the demo. */
export function useAiReady() {
  const demo = useDemo();
  const [ready, setReady] = useState(false);
  useEffect(() => { if (!demo) api.get<{ enabled: boolean }>("/api/ai").then((a) => setReady(Boolean(a.enabled)), () => setReady(false)); }, [demo]);
  return ready;
}

/** The Stash shows bags you have (unopened, open); finished bags go to the Archive (#/brew/stash/archive). */
export function Stash({ view }: { view?: string }) {
  if (view && /^bag-\d+$/.test(view)) return <CoffeePage id={Number(view.slice(4))} />;
  return <StashList view={view} />;
}

function StashList({ view }: { view?: string }) {
  const { loaded, settings, brews, gear } = useData();
  const bags = useBandedBags(); // elevation bands in the person's unit for the Elevation filter
  const vocab = useVocab();
  const demo = useDemo();
  // Recommend a brew needs an AI provider for this person; ask once per visit, not per bag.
  const aiReady = useAiReady();
  const [editing, setEditing] = useState<Bag | "new" | null>(null);
  const [picking, setPicking] = useState<Bag | null>(null);
  const [nextPlan, setNextPlan] = useState<BrewPlan | null>(null); // Brew on the "What should I brew?" card
  // After a reload with Brew setup open from the recipe picker: reopen the picker (with its search), setup resumes on top.
  const [pickerResume, setPickerResume] = useState<ActiveBrew | null>(() => { const a = getActiveBrew(); return resumesUnderPicker(a) ? a : null; });
  useEffect(() => {
    if (!pickerResume || picking || !loaded) return;
    const bag = bags.find((b) => b.id === pickerResume.origin!.bagId);
    if (bag) setPicking(bag);
  }, [pickerResume, loaded, bags]); // eslint-disable-line react-hooks/exhaustive-deps
  // CoffeeJSON: open what someone sent (its coffees go to the Stash through the bag editor).
  const [importing, setImporting] = useState(false);
  useAction("open-coffeejson", () => setImporting(true));
  const [copying, setCopying] = useState<Bag | null>(null);
  useAction("add-bag", () => setEditing("new"));
  const archive = view === "archive";
  const money = useMoney();
  const current = bags.filter((b) => b.status !== "finished");
  const finished = bags.filter((b) => b.status === "finished");
  // Each tab keeps its own sort (per device); search applies to whichever tab is showing.
  const [stashSort, setStashSort] = usePref<{ by: BagSort; dir: SortDir }>("stash.sort", { by: "status", dir: "asc" });
  const [archiveSort, setArchiveSort] = usePref<{ by: BagSort; dir: SortDir }>("stash.archiveSort", { by: "finishedDate", dir: "desc" });
  const [sort, setSort] = archive ? [archiveSort, setArchiveSort] : [stashSort, setStashSort];
  const by: BagSort = sort.by in BAG_SORTS ? sort.by : "status";
  const [q, setQ] = useState("");
  // Each tab has its own filters too (the Stash has status and rest window; the Archive doesn't need them).
  const [stashFilters, setStashFilters] = useState<Filters>(NO_FILTERS);
  const [archiveFilters, setArchiveFilters] = useState<Filters>(NO_FILTERS);
  const [filters, setFilters] = archive ? [archiveFilters, setArchiveFilters] : [stashFilters, setStashFilters];
  const [sheet, setSheet] = useState(false);
  const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
  // Latest brew per bag (brewedAt is ISO, so string order is time order), for the "Last brewed" sort.
  const lastBrewed = useMemo(() => {
    const m = new Map<number, string>();
    for (const x of brews) if (x.inventoryId != null && x.brewedAt > (m.get(x.inventoryId) ?? "")) m.set(x.inventoryId, x.brewedAt);
    return m;
  }, [brews]);
  const pool: (Bag & FilterableBag)[] = useMemo(() => (archive ? finished : current).map((b) => ({
    ...b, lastBrewed: lastBrewed.get(b.id) ?? null, rest: b.status === "finished" ? null : restState(b.roastDate, b.roastLevel, today, vocab.roastLevels, settings.restWindows, b.frozenPeriods, effectiveWindow(b, brews, vocab.roastLevels, settings.restWindows, settings.freshness)),
  })), [bags, brews, archive, vocab, settings.restWindows, settings.freshness, today, lastBrewed]); // eslint-disable-line react-hooks/exhaustive-deps
  const matchQ = (b: FilterableBag) => bagMatches(b, q, fmtDate, money.code);
  const shown = sortBags(pool.filter((b) => matchesFilters(b, BAG_FACETS, BAG_DATES, filters) && matchQ(b)), by, sort.dir);
  const filtersOn = Object.values(filters.picked).some((v) => v?.length) || Object.values(filters.dates).some((r) => r?.from || r?.to);
  const filtering = filtersOn || !!q.trim();
  const kind = BAG_SORTS[by].kind;
  const dirLabel = (d: SortDir) =>
    kind === "text" ? (d === "asc" ? "A → Z" : "Z → A") : kind === "date" ? (d === "asc" ? "oldest first" : "newest first")
      : kind === "number" ? (d === "asc" ? "lowest first" : "highest first") : d === "asc" ? "open first" : "unopened first";
  return (
    <div className="stack">
      <div className="stash-head">
        <div className="tabs small" role="tablist" aria-label="Stash or archive">
          <button role="tab" aria-selected={!archive} className={!archive ? "on" : ""} onClick={() => { location.hash = "#/brew/stash"; }}>In your stash ({current.length})</button>
          <button role="tab" aria-selected={archive} className={archive ? "on" : ""} onClick={() => { location.hash = "#/brew/stash/archive"; }}>Archive ({finished.length})</button>
        </div>
        {pool.length > 0 && (
          // Sort: a native picker behind a compact icon (the phone's own wheel), and the direction beside it.
          <div className="sort-row">
            <label className="sort-pick" title={`Sort: ${BAG_SORTS[by].label}`}>
              <Glyph name="sort" />
              <span className="sort-name">{BAG_SORTS[by].label}</span>
              <select aria-label="Sort by" value={by}
                onChange={(e) => { const b = e.target.value as BagSort; setSort({ by: b, dir: BAG_SORTS[b].dir }); }}>
                {(Object.keys(BAG_SORTS) as BagSort[]).filter((k) => archive ? k !== "status" && k !== "remainingG" : k !== "finishedDate").map((k) => <option key={k} value={k}>{BAG_SORTS[k].label}</option>)}
              </select>
            </label>
            <button type="button" className="icon-btn sort-dir" data-testid="sort-dir"
              aria-label={`Sort direction: ${dirLabel(sort.dir)}. Switch to ${dirLabel(sort.dir === "asc" ? "desc" : "asc")}`} title={dirLabel(sort.dir)}
              onClick={() => setSort({ by, dir: sort.dir === "asc" ? "desc" : "asc" })}>
              <Glyph name={sort.dir === "asc" ? "up" : "down"} />
            </button>
          </div>
        )}
      </div>
      {pool.length > 0 && (
        <div className="toolbar">
          <SearchInput placeholder={archive ? "Search the archive" : "Search your stash"} label={archive ? "Search the archive" : "Search your stash"} value={q} onChange={setQ}
            action={<FilterButton filters={filters} onClick={() => setSheet(true)} />} />
        </div>
      )}
      {pool.length > 0 && <ActiveFilters facets={BAG_FACETS} dates={BAG_DATES} filters={filters} onChange={setFilters} />}
      {pool.length > 0 && filtering && <p className="muted small" data-testid="stash-count">{shown.length} of {pool.length} bag{pool.length === 1 ? "" : "s"}</p>}
      {loaded && !archive && !filtering && <BrewNextCard onChoose={setPicking} onBrew={(bag, recipe) => setNextPlan(planForBag(recipe, bag, gear))} />}
      {!loaded && <p className="muted">Loading…</p>}
      {loaded && !archive && !finished.length && pool.length === 0 && <section className="card stack" data-testid="stash-empty">
        <h2>No bags yet</h2>
        <div className="row wrap"><button className="primary" onClick={() => setEditing("new")}>Add a bag</button></div>
      </section>}
      {loaded && pool.length === 0 && (archive || finished.length > 0) && (
        <p className="card muted" data-testid="stash-empty">
          {archive ? "No finished bags yet. When you mark a bag finished, it moves here." : finished.length ? "Nothing in your stash: every bag is finished. Add one with +." : ""}
        </p>
      )}
      {loaded && pool.length > 0 && shown.length === 0 && (
        <p className="muted" data-testid="stash-no-match">No bags match {[q.trim() && `“${q.trim()}”`, filtersOn && "these filters"].filter(Boolean).join(" and ")}.</p>
      )}
      {archive && finished.length > 0 && !q && <p className="muted small">Finished bags. Their brews and tasting notes are kept.</p>}
      <div className="cards">
        {shown.map((b) => <BagCard key={b.id} b={b} photos={shown.some((x) => x.photo)} canRecommend={aiReady} onBrew={() => setPicking(b)} onEdit={() => setEditing(b)} onDuplicate={() => setCopying(b)} />)}
      </div>
      {sheet && <FilterSheet title={archive ? "Filter the archive" : "Filter your stash"} items={pool} facets={BAG_FACETS} dates={BAG_DATES} filters={filters}
        onChange={setFilters} onClose={() => setSheet(false)} query={matchQ} noun={["bag", "bags"]} />}
      {editing && <BagForm bag={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {importing && <CoffeeJsonFlow onClose={() => setImporting(false)} />}
      {copying && <BagForm bag={null} copyOf={copying} onClose={() => setCopying(null)} />}
      {nextPlan && <ScaleDialog plan={nextPlan} onClose={() => setNextPlan(null)} />}
      {picking && <BagRecipePicker bag={picking} resume={pickerResume ?? undefined} onClose={() => { setPicking(null); setPickerResume(null); }} />}
      {pickerResume && !picking && loaded && !bags.some((b) => b.id === pickerResume.origin!.bagId) && <ResumeScaleDialog resume={pickerResume} onClose={() => setPickerResume(null)} />}
    </div>
  );
}

/** Brew setup for a recipe with this bag, on the grinder last used for the recipe. */
function planForBag(r: Recipe, bag: Bag, gear: { id: string }[]): BrewPlan {
  const saved = getPref<string | null>(`grinder.recipe.${r.id}`, null);
  return { ...planFromRecipe(r), inventoryId: bag.id, selectedGrinderId: gear.some((g) => g.id === saved) ? saved : r.grinderId };
}

export function BagRecipePicker({ bag, onClose, resume }: { bag: Bag; onClose: () => void; resume?: ActiveBrew }) {
  const { recipes, brews, gear } = useData();
  // Ground to a size that doesn't suit a recipe's method: listed last, and it says so (still yours to pick).
  const words = useBrewVocab();
  const unsuited = (r: Recipe) => Boolean(bag.preGround) && sizeFits(bag.grindSize, methodOf(r, gear), words) === false;
  const [query, setQuery] = useState(resume?.origin?.query ?? "");
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  const [resumed, setResumed] = useState<ActiveBrew | null>(resume ?? null);
  const uses = new Map<number, number>();
  for (const brew of brews) {
    if (brew.inventoryId === bag.id && brew.recipeId != null && brew.mine !== false) {
      uses.set(brew.recipeId, (uses.get(brew.recipeId) ?? 0) + 1);
    }
  }
  const ownRecipes = recipes.filter((r) => r.mine !== false).sort((a, b) =>
    Number(b.inventoryId === bag.id) - Number(a.inventoryId === bag.id) || Number(unsuited(a)) - Number(unsuited(b)) ||
    (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || a.name.localeCompare(b.name));
  const needle = query.trim().toLowerCase();
  const shown = ownRecipes.filter((r) => [r.name, r.brewerName, r.coffee].some((v) => v?.toLowerCase().includes(needle)));
  const pick = (r: Recipe) => setBrewing(planForBag(r, bag, gear));

  return (
    <>
      <FullScreen title="Choose a recipe" onClose={onClose}>
        <div className="stack grouped">
          {ownRecipes.length > 0 && <SearchInput label="Search recipes" placeholder="Search recipes" value={query} onChange={setQuery} />}
          {ownRecipes.length === 0 && <p className="card muted">Add a recipe in Recipes to brew this coffee.</p>}
          {ownRecipes.length > 0 && shown.length === 0 && <p className="card muted">No recipes match.</p>}
          {shown.map((r) => <button type="button" className="card bag-recipe-option" key={r.id} onClick={() => pick(r)}>
            <strong>{r.name}</strong>
            {r.brewerName && <span className="muted small">{r.brewerName}</span>}
            {unsuited(r) && <span className="muted small" data-testid="recipe-unsuited">Usually ground {sizeRange(words!.sizesFor![methodOf(r, gear)]!)}</span>}
          </button>)}
        </div>
      </FullScreen>
      {brewing && <ScaleDialog plan={brewing} origin={{ kind: "bag-picker", bagId: bag.id, query, hash: location.hash }} onClose={(saved) => { setBrewing(null); if (saved) onClose(); }} />}
      {resumed && <ResumeScaleDialog resume={resumed} onClose={(saved) => { setResumed(null); if (saved) onClose(); }} />}
    </>
  );
}

/** Rest / peak guidance from the roast date (filter coffee; espresso usually wants a little longer). */
/** Rest / peak guidance from the roast date and roast level; the windows are a setting (More). */
export function freshness(b: Pick<Bag, "roastDate" | "status" | "roastLevel" | "frozenPeriods" | "restWindow">, levels: RoastLevelDef[], overrides?: RestOverrides): { text: string; short: string; tone: "info" | "ok" | "warn" } | null {
  if (b.status === "finished") return null;
  const age = freshnessAge(b.roastDate, b.frozenPeriods);
  const note = freshnessNote(b.frozenPeriods?.length ? (age.effective == null ? null : Math.floor(age.effective)) : daysSince(b.roastDate), b.roastLevel, levels, overrides, b.restWindow);
  if (!note || !b.frozenPeriods?.length) return note;
  const text = note.text.replace("off roast", "effective age");
  return age.frozen ? { text: `Frozen · ${text} (estimated clock paused)`, short: "Clock paused", tone: "info" } : { ...note, text };
}

/** The Stash card and Insights table show the same freshness scale and state. */
export function MiniFreshness({ day, rest, peakEnd, text, compact }: { day: number; rest: number; peakEnd: number; text: string; compact?: boolean }) {
  const d = Math.floor(day);
  const word = d < rest ? compact ? "resting" : `resting until day ${rest}` : d <= peakEnd ? compact ? "peak" : "peak window" : "past peak";
  return (
    <div className="mini-fresh" title={text} data-testid="bag-fresh">
      <FreshnessBar day={day} rest={rest} peakEnd={peakEnd} label={text} compact={compact} />
      <div className="muted small" aria-hidden="true">Day {d} · {word}</div>
    </div>
  );
}

/** The window this bag is judged by (its own, else its roast level's widened by your well-rated brews), or null. */
export function useBagWindow(b: Bag) {
  const { brews, settings } = useData();
  const vocab = useVocab();
  return useMemo(() => {
    const w = effectiveWindow(b, brews, vocab.roastLevels, settings.restWindows, settings.freshness);
    return w ? { rest: w.rest, peakEnd: w.peakEnd } : null;
  }, [b, brews, vocab, settings.restWindows, settings.freshness]);
}

/** Low-stock estimate at the bag's usual dose, the same as What should I brew's. */
export function stock(b: Bag, brews: Brew[], lowCups: number): { text: string; tone: "warn" } | null {
  if (b.remainingG == null || b.status === "finished") return null;
  if (b.remainingG <= 0) return null; // the card and the coffee's page offer Mark finished
  const left = Math.floor(b.remainingG / usualDose(b.id, brews));
  if (left <= lowCups || left <= 0) return { text: left <= 0 ? "Less than one brew left" : `About ${left} brew${left === 1 ? "" : "s"} left`, tone: "warn" };
  return null;
}

/**
 * Everything a bag's buttons and ⋯ menu do, with their dialogs: shared by its Stash card and its coffee page.
 * `menu` = the ⋯ items, `buttons` = the next steps for the current bag status,
 * `forms` = the inline Use coffee / bag size rows, `dialogs` = render once.
 */
export function useBagActions(b: Bag, { canRecommend, onEdit, onDuplicate, page = false }: { canRecommend: boolean; onEdit: () => void; onDuplicate: () => void; page?: boolean }) {
  const canAsk = useAssistantAvailable();
  const [recommending, setRecommending] = useState(false);
  const [sharingCj, setSharingCj] = useState(false);
  const [recommendedDraft, setRecommendedDraft] = useState<BrewPlan | null>(null);
  const [recommendedBrew, setRecommendedBrew] = useState<"timer" | "log" | null>(null);
  const { reload, act, toast, limits } = useData();
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [sizing, setSizing] = useState(false);
  const [size, setSize] = useState<number | null>(null);
  // "Use coffee": grams taken without logging a brew.
  const [using, setUsing] = useState(false);
  const [usedG, setUsedG] = useState<number | null>(null);
  const [usingBusy, setUsingBusy] = useState(false);
  // One id per amount entered: a retry after a lost answer is applied once; a different amount is a new use.
  const useOp = useRef<{ grams: number; id: string } | null>(null);
  const [storage, setStorage] = useState<"freeze" | "thaw" | "history" | null>(null);
  const [usage, setUsage] = useState(false);
  const age = freshnessAge(b.roastDate, b.frozenPeriods);

  // Recipes and brews for this bag open on their own tabs, filtered to it (Back returns here).
  const showOn = (tab: "recipes" | "log") => { location.hash = `#/brew/${tab}/bag-${b.id}`; };
  const markOpened = () =>
    act(async () => {
      await api.post(`/api/inventory/${b.id}/open`);
      await reload(["bags"]);
    }, "Marked opened");
  // Opened by mistake (or by a brew logged from the wrong bag): back to unopened. Its brews stay logged; logging
  // another from it, or using coffee, opens it again.
  const markUnopened = () => {
    if (!confirm(`Mark ${b.name} unopened? Its opened date${b.openedDate ? ` (${fmtDate(b.openedDate)})` : ""} is cleared.`)) return;
    return act(async () => {
      await api.put(`/api/inventory/${b.id}`, { openedDate: null });
      await reload(["bags"]);
    }, `${b.name} is marked unopened`);
  };
  const del = async () => {
    if (!confirm(`Delete ${b.name}? Linked recipes and brews keep the coffee name.`)) return;
    await act(async () => {
      await api.del(`/api/inventory/${b.id}`);
      await reload(["bags", "recipes", "brews"]);
      if (page) location.replace(b.status === "finished" ? "#/brew/stash/archive" : "#/brew/stash");
    }, "Bag deleted");
  };
  // Finished by mistake: clear the finished date and it's back in the Stash.
  const unfinish = () =>
    act(async () => {
      await api.put(`/api/inventory/${b.id}`, { finishedDate: null });
      await reload(["bags"]);
    }, `${b.name} is back in your stash`);
  const saveSize = () =>
    act(async () => {
      await api.put(`/api/inventory/${b.id}`, { amountG: size });
      await reload(["bags"]);
      setSizing(false);
    }, "Bag size saved");

  const canUse = b.status !== "finished" && b.amountG != null;
  const startUsing = () => { setUsedG(null); useOp.current = null; setUsing(true); requestAnimationFrame(() => document.getElementById(`bag-use-${b.id}`)?.focus()); };
  const startSizing = () => { setSize(null); setSizing(true); };
  const useCoffee = () => {
    if (!usedG || usedG <= 0 || usingBusy) return;
    if (useOp.current?.grams !== usedG) useOp.current = { grams: usedG, id: opId() };
    const op = useOp.current.id;
    setUsingBusy(true);
    return act(async () => {
      const after = await api.post<Bag>(`/api/inventory/${b.id}/use`, { grams: usedG, opId: op });
      setUsing(false);
      useOp.current = null;
      await reload(["bags"]).catch(() => {});
      const left = after.remainingG ?? 0;
      toast(`Used ${usedG} g of ${b.name} · ${left > 0 ? `${left} g left` : "none left — mark it finished when it's empty"}`);
    }).finally(() => setUsingBusy(false));
  };

  // Three sections: using it, the bag itself, then files and deleting.
  const menu = [
    ...[
      ...(canUse ? [{ label: "Use coffee…", onClick: startUsing }] : []),
      ...(b.status !== "finished" && canRecommend ? [{ label: "Recommend a brew…", onClick: () => setRecommending(true) }] : []),
      ...(canAsk ? [{ label: "Ask the assistant…", onClick: () => askAssistant({ kind: "bag", id: b.id, label: b.name }) }] : []),
      { label: "Recipes", onClick: () => showOn("recipes") }, { label: "Brews", onClick: () => showOn("log") },
    ].map((x) => ({ ...x, part: 1 })),
    ...[
      { label: "Edit", onClick: onEdit, testId: page ? "coffee-edit" : undefined },
      { label: "Duplicate", onClick: onDuplicate },
      ...((!page || (b.status === "unopened" && !(b.remainingG != null && b.remainingG <= 0))) && b.status !== "finished" ? [{ label: "Mark finished", onClick: () => setFinishing(true) }] : []),
      ...(b.status === "open" ? [{ label: "Mark unopened", onClick: markUnopened }] : []),
      ...(b.status !== "finished" && !age.frozen ? [{ label: "Freeze…", onClick: () => setStorage("freeze") }] : []),
      { label: "Usage history", onClick: () => setUsage(true), testId: "usage-history" },
      { label: "Storage history", onClick: () => setStorage("history") },
    ].map((x) => ({ ...x, part: 2 })),
    ...[
      { label: "Export Brewlab JSON…", onClick: () => exportItem("bags", b.id), testId: "export-json" },
      { label: "Share as CoffeeJSON…", onClick: () => setSharingCj(true), testId: "bag-coffeejson" },
      { label: "Delete", onClick: del, danger: true },
    ].map((x) => ({ ...x, part: 3 })),
  ];
  const buttons = (
    <>
      {b.status !== "finished" && age.frozen && <button className={page ? undefined : "primary"} onClick={() => setStorage("thaw")}>Thaw…</button>}
      {b.status === "unopened" && <button onClick={markOpened}>Mark opened</button>}
      {page && (b.status === "open" || (b.status === "unopened" && b.remainingG != null && b.remainingG <= 0)) && <button className={b.remainingG != null && b.remainingG <= 0 ? "primary" : undefined} data-testid="coffee-finish" onClick={() => setFinishing(true)}>Mark finished</button>}
      {b.status === "finished" && <button className={page ? undefined : "primary"} onClick={unfinish}>Back to stash</button>}
    </>
  );
  const forms = (
    <>
      {using && (
        <form className="row inline-edit" data-testid="bag-use" onSubmit={(e) => { e.preventDefault(); void useCoffee(); }}>
          <NumInput id={`bag-use-${b.id}`} aria-label="Grams used" placeholder="Grams used" value={usedG} onChange={setUsedG} min={0.1} max={limits?.amountG.max} decimals={1} />
          <span className="muted">g</span>
          <button type="button" onClick={() => setUsing(false)}>Cancel</button>
          <button type="submit" className="primary" disabled={!usedG || usedG <= 0 || usingBusy}>{usingBusy ? "Using…" : "Use"}</button>
        </form>
      )}
      {sizing && (
        <div className="row inline-edit">
          <NumInput aria-label="Bag size in grams" placeholder="e.g. 340" value={size} onChange={setSize} min={limits?.amountG.min} max={limits?.amountG.max} decimals={0} />
          <span className="muted">g</span>
          <button onClick={() => setSizing(false)}>Cancel</button>
          <button className="primary" disabled={!size} onClick={saveSize}>Save</button>
        </div>
      )}
    </>
  );
  const dialogs = (
    <>
      {recommending && <RecommendBrew bag={b} onClose={() => setRecommending(false)} onBrew={(plan) => { setRecommending(false); setRecommendedDraft(plan); }} />}
      {recommendedDraft && <RecipeEditor recipe={null} draft={recommendedDraft} onClose={() => setRecommendedDraft(null)} onBrew={(plan, mode) => { setRecommendedDraft(null); setRecommendedBrew(mode ?? "timer"); setBrewing(plan); }} />}
      {brewing && <ScaleDialog plan={{ ...brewing, inventoryId: brewing.inventoryId ?? b.id }} startAtTimer={recommendedBrew === "timer"} startAtLog={recommendedBrew === "log"} onClose={() => { setRecommendedBrew(null); setBrewing(null); }} />}
      {finishing && <FinishDialog bag={b} onClose={() => setFinishing(false)} />}
      {storage && <StorageDialog bag={b} mode={storage} onClose={() => setStorage(null)} />}
      {usage && <UsageDialog bag={b} onClose={() => setUsage(false)} />}
      {sharingCj && <ShareCoffeeJson bag={b} onClose={() => setSharingCj(false)} />}
    </>
  );
  return { menu, buttons, forms, dialogs, canUse, using, sizing, startUsing, startSizing, setStorage, showUsage: () => setUsage(true), startFinishing: () => setFinishing(true) };
}

export function Remaining({ b, act }: { b: Bag; act: ReturnType<typeof useBagActions> }) {
  const empty = b.remainingG != null && b.remainingG <= 0 && b.status !== "finished";
  return (
    <MetricTile tile={{
      key: "bag", label: "Remaining", testId: "bag-remaining",
      value: b.remainingG != null ? fmtG(Math.max(0, b.remainingG)) : "—",
      unit: b.remainingG != null ? "g" : undefined,
      bar: b.amountG && b.remainingG != null ? { max: b.amountG, fill: b.remainingG } : undefined,
      sub: b.amountG != null ? `of ${b.amountG} g` : undefined,
    }}>
      {b.remainingG == null && !act.sizing && <button type="button" className="link small" onClick={act.startSizing}>Add bag size</button>}
      {!empty && act.canUse && !act.using && (
        <button type="button" className="link small" onClick={act.startUsing} aria-label={`Use coffee from ${b.name}`}>Use some</button>
      )}
      {b.unloggedG !== 0 && b.remainingG != null && (
        <button type="button" className="link small" data-testid="bag-unlogged" title="Usage history" onClick={act.showUsage}>{b.unloggedG > 0 ? `${b.unloggedG} g without a brew` : `${-b.unloggedG} g more than the brews leave`}</button>
      )}
    </MetricTile>
  );
}

const compactDays = (days: number) => `${days} d`;

function BagCard({ b, photos, canRecommend, onBrew, onEdit, onDuplicate }: { b: Bag; /** Some bag in the list has a photo: one without gets a plain tile, so the names line up. */ photos: boolean; canRecommend: boolean; onBrew: () => void; onEdit: () => void; onDuplicate: () => void }) {
  const { brews, settings } = useData();
  const vocab = useVocab();
  const window = useBagWindow(b);
  const fresh = freshness({ ...b, restWindow: window }, vocab.roastLevels, settings.restWindows);
  const age = freshnessAge(b.roastDate, b.frozenPeriods);
  const low = stock(b, brews, settings.brewNext.lowCups);
  const empty = b.remainingG != null && b.remainingG <= 0 && b.status !== "finished";
  const coffee = [b.roaster, ...(isBlend(b) ? [blendWords(b)] : [b.origin, b.processMethod]), b.roastLevel].filter(Boolean).join(" · ");
  const actions = useBagActions(b, { canRecommend, onEdit, onDuplicate });
  const restore = b.status === "finished" || age.frozen;

  return (
    <article className={`card bag ${b.status}`} data-testid={`bag-${b.id}`}>
      <header>
        {b.photo && <Photo className="bag-thumb" src={b.photo} fallback={false} alt="" loading="lazy" />}
        {!b.photo && photos && <span className="bag-thumb none" aria-hidden="true"><MetricIcon name="bag" /></span>}
        <div className="bag-heading">
          <div className="bag-title">
            <h3><a className="bag-open" href={`#/brew/stash/bag-${b.id}`} data-testid="bag-open">{b.name}</a></h3>
            <span className={`status ${b.status}`} data-testid="bag-status">{b.status}</span>
            {decafBadge(b) && <span className="status">{decafBadge(b)}</span>}
            {b.preGround && <span className="status as-is" data-testid="bag-ground">{preGroundWords(b)}</span>}
            {age.frozen && <span className="status frozen" title="Freshness clock paused"><Glyph name="frozen" size={12} /> Frozen</span>}
          </div>
          {coffee && <p className="small muted bag-coffee-line" title={coffee} data-testid="bag-line">{coffee}</p>}
          {b.finishedDate && <p className="muted small" data-testid="bag-finished">Finished {fmtDate(b.finishedDate)}</p>}
        </div>
        <Menu label={`More actions for ${b.name}`} items={actions.menu} />
      </header>
      {!age.frozen && fresh && window && age.effective != null && <MiniFreshness day={age.effective} rest={window.rest} peakEnd={window.peakEnd} text={fresh.text} compact />}
      {/* How much is left, as a bar over the bag's size (the text under it gives the grams). */}
      <div className="bag-left">
      {b.amountG && b.remainingG != null && b.status !== "finished" ? <div className="bag-remaining-bar" data-testid="bag-remaining-bar"><RangeBar max={b.amountG} fill={Math.max(0, b.remainingG)} /></div> : null}
      <div className="row wrap small muted bag-stock-actions">
        {b.remainingG != null ? (
          <span><span data-testid="bag-remaining">{fmtG(Math.max(0, b.remainingG))} g</span> left</span>
        ) : (
          <span data-testid="bag-remaining">{!actions.sizing && <button type="button" className="link" onClick={actions.startSizing}>Add bag size</button>}</span>
        )}
        {low && <span data-testid="bag-low">{low.text}</span>}
      </div>
      </div>
      {b.tastingNotes.length > 0 && (
        <ul className="tag-list" aria-label="Tasting notes" title={b.tastingNotes.join(", ")} data-testid="bag-tags">
          {b.tastingNotes.map((t) => <li key={t}>{t}</li>)}
        </ul>
      )}
      {!b.roastDate && b.frozenPeriods.length > 0 && <p className="hint">Roast date unknown. <button type="button" className="link" onClick={onEdit}>Add roast date</button> to estimate freshness.</p>}
      {actions.forms}
      <div className="row wrap card-actions">
        {/* A finished or frozen bag leads with what brings it back to use (Back to stash / Thaw…; owner's choice 2026-12-18), Brew after it. */}
        {restore && actions.buttons}
        {empty && !restore && <button type="button" className="primary" onClick={actions.startFinishing} data-testid="bag-empty-finish">Mark finished</button>}
        <button type="button" className={restore || empty ? undefined : "primary"} onClick={onBrew}>Brew</button>
        {!restore && actions.buttons}
      </div>
      {actions.dialogs}
    </article>
  );
}

export const dayLabel = (days: number) => days === 0 ? "Today" : `${days} ${Math.abs(days) === 1 ? "day" : "days"}`;
export function durationLabel(days: number, compact = false): string {
  const minutes = Math.max(0, Math.floor(days * 1440));
  if (minutes < 60) return minutes < 1 ? "Just now" : `${minutes} ${compact ? "min" : minutes === 1 ? "minute" : "minutes"}`;
  if (minutes < 1440) { const hours = Math.floor(minutes / 60); return `${hours} ${compact ? "h" : hours === 1 ? "hour" : "hours"}`; }
  return compact ? compactDays(Math.floor(days)) : dayLabel(Math.floor(days));
}
const localDateTime = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
/** Retain the selected local offset so roast-day comparisons use the date the person entered. */
function storageTimestamp(value: string): string {
  const d = new Date(value);
  if (!value || !Number.isFinite(d.getTime())) return "";
  const offset = -d.getTimezoneOffset(), sign = offset < 0 ? "-" : "+";
  return `${value}:00${sign}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")}`;
}
function localNow(): string {
  const d = new Date(), offset = -d.getTimezoneOffset(), sign = offset < 0 ? "-" : "+";
  return `${localDateTime(d.toISOString())}:${String(d.getSeconds()).padStart(2, "0")}.${String(d.getMilliseconds()).padStart(3, "0")}${sign}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")}`;
}

/** Freeze/thaw are quick actions; the same saved intervals can also be corrected in history. */
function StorageDialog({ bag, mode, onClose }: { bag: Bag; mode: "freeze" | "thaw" | "history"; onClose: () => void }) {
  const { reload, toast } = useData();
  const [periods, setPeriods] = useState<FrozenPeriod[]>(bag.frozenPeriods ?? []);
  const [initialNow] = useState(localNow);
  const [when, setWhen] = useState(() => localDateTime(initialNow));
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState({ from: "", to: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const age = freshnessAge(bag.roastDate, periods);
  const save = async (next: FrozenPeriod[], close: boolean) => {
    setError(null);
    setBusy(true);
    try {
      const sorted = [...next].sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
      await api.put(`/api/inventory/${bag.id}`, { frozenPeriods: sorted });
      await reload(["bags"]);
      setPeriods(sorted);
      setEditing(null);
      toast(mode === "freeze" ? "Marked frozen" : mode === "thaw" ? "Marked thawed" : "Storage history saved");
      if (close) onClose();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const quickSave = () => {
    const at = when === localDateTime(initialNow) ? initialNow : storageTimestamp(when);
    if (!at) return setError("Choose a valid date and time.");
    if (mode === "freeze") return void save([...periods, { from: at, to: null }], true);
    const i = periods.findIndex((p) => !p.to);
    if (i < 0) return setError("This bag is no longer marked frozen. Refresh and try again.");
    void save(periods.map((p, j) => j === i ? { ...p, to: at } : p), true);
  };
  const edit = (i: number | "new") => {
    const p = i === "new" ? null : periods[i];
    setDraft({ from: p ? localDateTime(p.from) : localDateTime(localNow()), to: p?.to ? localDateTime(p.to) : "" });
    setError(null);
    setEditing(i);
  };
  const saveDraft = () => {
    const original = typeof editing === "number" ? periods[editing] : null;
    const from = original && draft.from === localDateTime(original.from) ? original.from : storageTimestamp(draft.from);
    const to = original?.to && draft.to === localDateTime(original.to) ? original.to : draft.to ? storageTimestamp(draft.to) : null;
    if (!from || (draft.to && !to)) return setError("Enter valid freeze and thaw dates.");
    const entry = { from, to };
    void save(editing === "new" ? [...periods, entry] : periods.map((p, i) => i === editing ? entry : p), false);
  };
  const title = mode === "freeze" ? `Freeze ${bag.name}` : mode === "thaw" ? `Thaw ${bag.name}` : "Storage history";
  return <FullScreen title={title} onClose={onClose} footer={mode === "history" ? undefined : <div className="row"><button disabled={busy} onClick={onClose}>Cancel</button><button className="primary grow" disabled={busy} onClick={quickSave}>{mode === "freeze" ? "Freeze" : "Thaw"}</button></div>}>
    <div className={mode === "history" ? "stack form history" : "stack grouped"} data-testid="storage-dialog">
      {mode !== "history" ? <>
        <p>{mode === "freeze" ? "Freezing pauses the estimated freshness clock until you thaw the beans. This assumes sealed freezer storage." : "Thawing resumes the estimated freshness clock from where it paused."}</p>
        {!bag.roastDate && <p className="hint">The roast date is unknown, so Brewlab can't estimate freshness until you add it to the bag.</p>}
        <div className="group"><Field label={mode === "freeze" ? "Frozen on" : "Thawed on"} htmlFor="storage-when"><input id="storage-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field></div>
      </> : <>
        <dl className="card rows"><div><dt>Since roast</dt><dd>{bag.roastDate ? dayLabel(daysSince(bag.roastDate)!) : "Unknown"}</dd></div><div><dt>Effective age</dt><dd>{age.effective == null ? "Unknown" : durationLabel(age.effective)}</dd></div><div><dt>Total frozen</dt><dd>{periods.length ? durationLabel(age.frozenDays) : "None"}</dd></div><div><dt>Since opened</dt><dd>{bag.openedDate ? dayLabel(daysSince(bag.openedDate)!) : "—"}</dd></div></dl>
        {!periods.length && editing == null && <p className="muted">No frozen storage periods yet.</p>}
        {periods.map((p, i) => <section className="storage-period" key={`${p.from}-${i}`}>
          <div className="row wrap"><strong>{p.to ? "Frozen period" : "Currently frozen"}</strong><span className="muted small">{durationLabel(((p.to ? Date.parse(p.to) : Date.now()) - Date.parse(p.from)) / 86400000)}</span></div>
          <p className="small">Frozen {fmtDate(p.from)}{p.to ? ` · Thawed ${fmtDate(p.to)}` : " · Still frozen"}</p>
          {editing !== i && <div className="row wrap"><button className="small-btn" disabled={busy || editing !== null} onClick={() => edit(i)}>Edit</button><button className="small-btn" disabled={busy || editing !== null} onClick={() => { if (confirm("Remove this frozen period?")) void save(periods.filter((_, j) => j !== i), false); }}>Delete</button></div>}
          {editing === i && editor()}
        </section>)}
        {editing === "new" && <section className="storage-period"><h3>New frozen period</h3>{editor()}</section>}
        {editing == null && <button onClick={() => edit("new")}>+ Add a freeze period</button>}
      </>}
      <ErrorBox error={error} />
    </div>
  </FullScreen>;

  function editor() {
    return <div className="stack tight"><Field label="Frozen on" htmlFor="history-from"><input id="history-from" type="datetime-local" value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} /></Field><Field label="Thawed on (leave empty if still frozen)" htmlFor="history-to"><input id="history-to" type="datetime-local" value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} /></Field><div className="row wrap"><button className="primary" disabled={busy} onClick={saveDraft}>Save period</button><button disabled={busy} onClick={() => { setEditing(null); setError(null); }}>Cancel</button></div></div>;
  }
}

interface UsageEntry { id: number; kind: "use" | "correction"; grams: number; at: string; mine: boolean; by: string | null }
/**
 * Everything that took coffee from a bag without a brew: uses, corrections of what's left, and the grams with no entry, adding up to
 * the coffee page's number. Your own uses can be changed, your own entries removed; what's left follows.
 */
function UsageDialog({ bag, onClose }: { bag: Bag; onClose: () => void }) {
  const { reload, toast, limits } = useData();
  const [usage, setUsage] = useState<{ entries: UsageEntry[]; unloggedG: number; undatedG: number } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [grams, setGrams] = useState<number | null>(null);
  const [when, setWhen] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => setUsage(await api.get(`/api/inventory/${bag.id}/usage`));
  useEffect(() => { load().catch((e) => setError(e.message)); }, [bag.id]);
  const change = async (run: () => Promise<unknown>, done: string) => {
    setError(null);
    setBusy(true);
    try {
      await run();
      setEditing(null);
      toast(done);
      await Promise.all([load(), reload(["bags"])]);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const save = (u: UsageEntry) => {
    const usedAt = when === localDateTime(u.at) ? u.at : storageTimestamp(when);
    if (!usedAt) return setError("Enter a valid date and time.");
    void change(() => api.put(`/api/coffee-uses/${u.id}`, { grams, usedAt }), "Use saved");
  };
  const remove = (u: UsageEntry) => {
    const use = u.kind === "use";
    if (confirm(use ? `Remove this use of ${u.grams} g? It goes back to what's left in the bag.` : `Undo this correction? What's left goes ${u.grams > 0 ? "up" : "down"} by ${Math.abs(u.grams)} g.`))
      void change(() => api.del(`/api/${use ? "coffee-uses" : "bag-corrections"}/${u.id}`), use ? "Use removed" : "Correction undone");
  };
  const words = (u: UsageEntry) => (u.kind === "use" ? `${u.grams} g` : `Corrected · ${Math.abs(u.grams)} g ${u.grams > 0 ? "less" : "more"}`);
  const said = (u: UsageEntry) => `${u.kind === "use" ? `the use of ${u.grams} g` : `the correction of ${Math.abs(u.grams)} g`} on ${fmtDate(u.at)}`;
  return <FullScreen title="Usage history" onClose={onClose}>
    <div className="stack form" data-testid="usage-dialog">
      <p className="muted">Coffee taken without logging a brew. Changes here also change what's left in the bag.</p>
      {usage && (usage.entries.length > 0 || usage.undatedG !== 0) && <dl className="facts"><div><dt>Without a brew</dt><dd data-testid="usage-total">{usage.unloggedG} g</dd></div>{bag.remainingG != null && <div><dt>Left in the bag</dt><dd>{bag.remainingG} g</dd></div>}</dl>}
      {usage && !usage.entries.length && usage.undatedG === 0 && <p className="muted">Nothing yet. Use coffee… in the bag's ⋯ menu records some.</p>}
      {usage?.entries.map((u) => <section className="storage-period" key={`${u.kind}-${u.id}`} data-testid={`${u.kind}-${u.id}`}>
        {editing === u.id && u.kind === "use" ? (
          <form className="stack tight" onSubmit={(e) => { e.preventDefault(); save(u); }}>
            <Field label="Grams used" htmlFor="use-grams"><NumInput id="use-grams" value={grams} onChange={setGrams} min={0.1} max={limits?.amountG.max} decimals={1} /></Field>
            <Field label="Used on" htmlFor="use-when"><input id="use-when" type="datetime-local" value={when} max={localDateTime(new Date().toISOString())} onChange={(e) => setWhen(e.target.value)} /></Field>
            <div className="row wrap"><button type="submit" className="primary" disabled={busy || !grams || !when}>Save</button><button type="button" disabled={busy} onClick={() => { setEditing(null); setError(null); }}>Cancel</button></div>
          </form>
        ) : <>
          <div className="row wrap"><strong>{words(u)}</strong><span className="muted small">{u.mine ? "" : `${u.by ?? "Someone else"} · `}{fmtDate(u.at)} · {new Date(u.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span></div>
          {u.mine && <div className="row wrap">
            {u.kind === "use" && <button className="small-btn" disabled={busy || editing !== null} aria-label={`Edit ${said(u)}`} onClick={() => { setGrams(u.grams); setWhen(localDateTime(u.at)); setError(null); setEditing(u.id); }}>Edit</button>}
            <button className="small-btn" disabled={busy || editing !== null} aria-label={`${u.kind === "use" ? "Delete" : "Undo"} ${said(u)}`} onClick={() => remove(u)}>{u.kind === "use" ? "Delete" : "Undo"}</button>
          </div>}
        </>}
      </section>)}
      {usage && usage.undatedG !== 0 && <section className="storage-period" data-testid="usage-undated">
        <div className="row wrap"><strong>{Math.abs(usage.undatedG)} g {usage.undatedG > 0 ? "" : "more "}with no date</strong></div>
        <p className="muted small">Corrections or uses from before Brewlab kept their dates.</p>
      </section>}
      <ErrorBox error={error} />
    </div>
  </FullScreen>;
}

/** Finishing a bag can log a verdict, which feeds the Discover matching rules. */
function FinishDialog({ bag, onClose }: { bag: Bag; onClose: () => void }) {
  const { reload, toast } = useData();
  const [verdict, setVerdict] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    const withVerdict = verdict !== "";
    setError(null);
    setBusy(true);
    try {
      const r = await api.post<{ alreadyLogged: boolean; tasting: unknown }>(`/api/inventory/${bag.id}/finish`, withVerdict ? { verdict, notes } : {});
      await reload(["bags"]);
      toast(!withVerdict ? "Finished — moved to the Archive" : r.alreadyLogged ? "Finished and moved to the Archive — it was already in your tasting log" : "Finished, moved to the Archive and added to the tasting log");
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FullScreen title={`Finish ${bag.name}`} onClose={onClose}
      footer={<div className="row"><button onClick={onClose}>Cancel</button><button className="primary grow" disabled={busy} onClick={finish}>Finish bag</button></div>}>
      <div className="stack grouped">
        <div className="group">
        <Field label="How was it?" htmlFor="fin-verdict" info="Optional. Your answer goes in Discover's tasting log, so the weekly board learns what you like and won't suggest this coffee again.">
          <select id="fin-verdict" value={verdict} onChange={(e) => setVerdict(e.target.value)}>
            <option value="">Skip</option>
            {VERDICTS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </Field>
        {verdict && <Field label="Notes" htmlFor="fin-notes"><textarea id="fin-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What stood out?" /></Field>}
        </div>
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}

type Draft = Record<string, string | number | boolean | undefined> & { decaffeination?: Decaffeination; preGround?: boolean; grindSize?: string; priceCurrency?: string; priceFrom?: PriceFrom };
interface ImportRes { found: boolean; message: string; draft?: Draft; fields?: string[]; aiFields?: string[]; rawText?: string; photo?: string; rateLimited?: boolean }
interface LookupRes { found: boolean; message: string; draft?: Draft; sources?: Record<string, "page" | "search">; url?: string }

const FIELD_LABELS: Record<string, string> = {
  name: "name", roaster: "roaster", origin: "origin", processMethod: "process", decaffeination: "decaffeination", roastLevel: "roast level", roastDate: "roast date",
  amountG: "bag size", price: "price", url: "link", tastingNotes: "tasting notes", details: "details", preGround: "pre-ground", grindSize: "grind size",
};

/**
 * Add / edit a bag. `copyOf` starts a NEW bag from an existing one (bought more than one bag):
 * everything about the coffee is copied; opened/finished dates and the rating start empty.
 */
export type FormPart = { coffeejsonIndex?: number; name: string; origin: string; processMethod: string; decaffeination?: Decaffeination | null; variety: string; species: string; producer: string; elevationLow: number | null; elevationHigh: number | null; pct: number | null };
export const EMPTY_PART: FormPart = { name: "", origin: "", processMethod: "", variety: "", species: "", producer: "", elevationLow: null, elevationHigh: null, pct: null };
export const formPart = (c: Component): FormPart => ({ ...(c.coffeejsonIndex == null ? {} : { coffeejsonIndex: c.coffeejsonIndex }), name: c.name ?? "", origin: c.origin ?? "", processMethod: c.processMethod ?? "", decaffeination: c.decaffeination, variety: c.variety ?? "", species: c.species ?? "", producer: c.producer ?? "", ...elevOf(c), pct: c.pct ?? null });

export function DecaffeinationField({ id, value, onChange, label = "Decaffeination" }: {
  id: string; value?: Decaffeination | null; onChange: (value: Decaffeination | null) => void; label?: string;
}) {
  return <Field label={label} htmlFor={id}>
    <select id={id} value={value ?? ""} onChange={(event) => onChange((event.target.value || null) as Decaffeination | null)}>
      <option value="">Not set</option>
      {Object.entries(DECAFFEINATION_METHODS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </Field>;
}
/** Elevation numbers from a bag, component or draft, reading old text ("1,900 m") when there are no numbers, as the server does. */
const elevOf = (x: { elevationLow?: number | null; elevationHigh?: number | null; elevation?: string | null } | null | undefined) => {
  if (x?.elevationLow != null || x?.elevationHigh != null) return { elevationLow: x.elevationLow ?? null, elevationHigh: x.elevationHigh ?? null };
  const r = readElevation(x?.elevation);
  return { elevationLow: r.elevationLow, elevationHigh: r.elevationHigh };
};
/** What old elevation text couldn't say as numbers ("Elevation: up to 1,900 m"), for the notes; null when nothing. */
const elevNote = (x: { elevationLow?: number | null; elevation?: string | null } | null | undefined) => (x?.elevationLow != null ? null : readElevation(x?.elevation).note);

/**
 * A blend's component cards (the bag editor's and a Discover candidate's): two or more, each with origin, share, process,
 * species, variety, producer, elevation and an optional name; the summary of what the coffee as a whole says above them
 * and the shares line below. Removing down to one gives that one back (`onSingle`) to become the single origin's fields.
 */
export function BlendFields({ prefix, parts, onChange, onSingle, varieties, producers }: {
  prefix: string; parts: FormPart[]; onChange: (p: FormPart[]) => void; onSingle: (p: FormPart) => void;
  varieties: ReturnType<typeof varietySuggestions>; producers: ReturnType<typeof asSuggestions>;
}) {
  const vocab = useVocab();
  const setPart = (i: number, p: Partial<FormPart>) => onChange(parts.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const removePart = (i: number) => {
    const rest = parts.filter((_, j) => j !== i);
    if (rest.length >= 2) return onChange(rest);
    onSingle(rest[0] ?? EMPTY_PART);
  };
  // The shares line counts every card on screen (an empty one still needs its share).
  const shown = parts.map((c) => ({ pct: c.pct }));
  const shares = pctTotal(shown);
  const sum = summaryOf(tidyComponents(parts));
  const summary = ([["Origin", sum.origin], ["Process", sum.processMethod], ["Species", sum.species], ["Variety", sum.variety]] as const)
    .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(" · ") || null;
  const id = (i: number, k: string) => `${prefix}-c${i}-${k}`;
  return <>
    <h3 className="group-title">Blend</h3>
    {/* What the coffee as a whole says (its own fields, saved from the components), updating as they're edited. */}
    {summary && <p className="hint blend-total" data-testid={`${prefix}-blend-summary`}>{summary}</p>}
    {parts.map((c, i) => (
      <div key={i} className="group step-edit blend-part" data-testid={`${prefix}-part-${i}`}>
        <div className="step-head"><strong>Component {i + 1}</strong><button type="button" className="row-x" aria-label={`Remove component ${i + 1}`} title="Remove" data-testid={`${prefix}-part-remove-${i}`} onClick={() => removePart(i)}>×</button></div>
        <ChoiceField id={id(i, "origin")} label="Origin" value={c.origin} options={vocab.origins.filter((o) => !BLEND_ORIGIN.test(o))} onChange={(v) => setPart(i, { origin: v })} />
        <Field label="Share (%)" htmlFor={id(i, "pct")} info="Optional. When every component has one they must add up to 100%."><NumInput id={id(i, "pct")} value={c.pct} min={0} max={100} decimals={1} onChange={(n) => setPart(i, { pct: n })} /></Field>
        <ChoiceField id={id(i, "processMethod")} label="Process" value={c.processMethod} options={vocab.processes.filter((process) => !separateDecaffeination(process).decaffeination)} onChange={(v) => setPart(i, { processMethod: v })} />
        <DecaffeinationField id={id(i, "decaffeination")} value={c.decaffeination} onChange={(v) => setPart(i, { decaffeination: v })} />
        <ChoiceField id={id(i, "species")} label="Species" value={c.species} options={vocab.species} onChange={(v) => setPart(i, { species: v })} />
        <Field label="Variety" htmlFor={id(i, "variety")}><ListTextInput id={id(i, "variety")} value={c.variety} maxLength={200} placeholder="e.g. Caturra, Castillo" suggestions={varieties} onChange={(v) => setPart(i, { variety: v })} /></Field>
        <Field label="Producer" htmlFor={id(i, "producer")}><ListTextInput single id={id(i, "producer")} value={c.producer} maxLength={200} placeholder="Farm or person" suggestions={producers} onChange={(v) => setPart(i, { producer: v })} /></Field>
        <Field label="Elevation" htmlFor={id(i, "elevationLow")}><ElevationInput id={id(i, "elevation")} low={c.elevationLow} high={c.elevationHigh} onChange={(lo, hi) => setPart(i, { elevationLow: lo, elevationHigh: hi })} /></Field>
        <Field label="Name" htmlFor={id(i, "name")}><AutoTextarea singleLine id={id(i, "name")} value={c.name} maxLength={200} placeholder="Optional" onChange={(e) => setPart(i, { name: e.target.value })} /></Field>
      </div>
    ))}
    <p className="hint blend-total" data-testid={`${prefix}-blend-total`} role="status">
      {!shares?.any ? "No shares given (that's fine if the roaster doesn't publish them)."
        : shares.all ? (Math.abs(shares.total - 100) <= 0.5 ? "Shares add up to 100%." : `Shares add up to ${shares.total}%: they must add up to 100%.`)
        : `${shares.total}% stated · ${unstatedWords(shown) ?? "nothing left for the rest"}`}
    </p>
    {parts.length < MAX_COMPONENTS && <button type="button" className="blend-add" data-testid={`${prefix}-add-part`} onClick={() => onChange([...parts, { ...EMPTY_PART }])}>+ Add a component</button>}
  </>;
}

export type AssistantBagDraft = { preGround?: boolean | null; grindSize?: string | null; name: string | null; roaster: string | null; origin: string | null; processMethod: string | null; decaffeination?: Decaffeination | null; variety?: string | null; producer?: string | null; elevationLow?: number | null; elevationHigh?: number | null; elevation?: string | null; species?: string | null; components?: Component[] | null; roastLevel: string | null; roastDate: string | null; purchaseDate: string | null; tastingNotes: string[]; amountG: number | null; price: number | null; url: string | null; notes: string | null; restWindow?: { rest: number; peakEnd: number } | null };
export function BagForm({ bag, copyOf, onClose, draft, onSaved, sourceNote, carried, resume, onEdit, warnings, aiEdit, changes, onDiscard }: {
  bag: Bag | null; copyOf?: Bag; onClose: () => void; draft?: AssistantBagDraft; onSaved?: (id?: number) => void;
  /** Where an unsaved `draft` came from (instead of the AI note), e.g. a CoffeeJSON file. */ sourceNote?: string;
  /** The CoffeeJSON element an opened coffee came from: saved with the bag, so sharing it sends what came in. */ carried?: unknown;
} & DraftProps) {
  const signin = useMe().me.signin;
  const src = bag ?? copyOf ?? (draft ? { ...draft, photo: null, restWindow: draft.restWindow ?? null } : null);
  const { limits, reload, toast } = useData();
  const money = useMoney();
  // Varieties already in the Stash (archive included), suggested as you type one.
  const [stashBags, setStashBags] = useState<Bag[]>([]);
  useEffect(() => { api.get<Bag[]>("/api/inventory").then(setStashBags).catch(() => {}); }, []);
  const [f, setF] = useState({
    name: src?.name ?? "", roaster: src?.roaster ?? "", origin: src?.origin ?? "", processMethod: src?.processMethod ?? "", decaffeination: src?.decaffeination ?? null,
    variety: src?.variety ?? "", producer: src?.producer ?? "", ...elevOf(src as any), species: src?.species ?? "",
    // A blend's components (two or more), as typed; empty = a single origin.
    components: (src?.components ?? []).map(formPart),
    ...groundValue(src),
    roastLevel: src?.roastLevel ?? "", roastDate: src?.roastDate ?? "", purchaseDate: src?.purchaseDate ?? "",
    openedDate: bag?.openedDate ?? "", finishedDate: bag?.finishedDate ?? "", amountG: src?.amountG ?? null as number | null,
    price: src?.price ?? null as number | null, url: src?.url ?? "", rating: bag?.rating ?? null as number | null,
    notes: [src?.notes, elevNote(src as any)].filter(Boolean).join("\n"),
    photo: src?.photo ?? null as string | null,
    tastingNotes: src?.tastingNotes ?? ([] as string[]),
    restWindow: src?.restWindow ?? null as { rest: number; peakEnd: number } | null,
    ...((resume?.f ?? {}) as {}),
    // Components from a resumed draft (the assistant's) come in the API's shape.
    ...(Array.isArray((resume?.f as any)?.components) ? { components: ((resume!.f as any).components as Component[]).map(formPart) } : {}),
  });
  const initialForm = useRef(JSON.stringify(f));
  const vocab = useVocab();
  const used = useUsedValues();
  const varieties = useMemo(() => varietySuggestions(stashBags, vocab.varieties), [stashBags, vocab.varieties]);
  const { bags } = useData();
  const usedTags = [...new Set(bags.flatMap((x) => x.tastingNotes))];
  const [error, setError] = useState<string | null>(null);
  const [imp, setImp] = useState<ImportRes | null>(null);
  const [busy, setBusy] = useState<"" | "photo" | "link" | "lookup">("");
  const [canLookup, setCanLookup] = useState(false);
  const demo = useDemo();
  const [look, setLook] = useState<(LookupRes & { filled: string[] }) | null>(null);
  useEffect(() => {
    if (demo) return; // no AI in the online demo
    api.get<{ researchSupported: boolean }>("/api/ai").then((a) => setCanLookup(Boolean(a.researchSupported))).catch(() => {});
  }, [demo]);
  // A draft's product link (an assistant search) is ready to Fetch.
  const [link, setLink] = useState<string>(resume?.link ?? draft?.url ?? "");
  const [importOpen, setImportOpen] = useState(Boolean(link));
  useReportEdits(onEdit, { f, link });
  const currentLink = useRef(link);
  currentLink.current = link;
  const [rateLimited, setRateLimited] = useState(false);
  const [productText, setProductText] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const applyDraft = (r: ImportRes, before?: typeof f, sourceLink?: string) => {
    setImp(r);
    if (r.photo) setF((x) => ({ ...x, photo: r.photo! }));
    setF((x) => {
      const n = { ...x };
      const unchanged = (k: keyof typeof f) => !before || JSON.stringify(x[k]) === JSON.stringify(before[k]);
      const d = r.found ? r.draft : undefined;
      if (unchanged("url") && httpUrl(d?.url ?? sourceLink)) n.url = String(d?.url ?? sourceLink);
      if (!d) return n;
      for (const k of ["name", "roaster", "origin", "roastLevel", "roastDate"] as const) if (d[k] && unchanged(k)) n[k] = String(d[k]);
      const processing = separateDecaffeination(d.processMethod == null ? null : String(d.processMethod), d.decaffeination);
      if (processing.processMethod && unchanged("processMethod")) n.processMethod = processing.processMethod;
      if (processing.decaffeination && unchanged("decaffeination")) n.decaffeination = processing.decaffeination;
      for (const k of ["variety", "producer"] as const) if (d[k] && unchanged(k)) n[k] = String(d[k]);
      if (d.preGround && unchanged("preGround") && unchanged("grindSize")) Object.assign(n, groundValue(d));
      const old = { elevation: d.elevation == null ? null : String(d.elevation) };
      const e = elevOf(old), note = elevNote(old);
      if (unchanged("elevationLow") && unchanged("elevationHigh")) {
        if (e.elevationLow != null) Object.assign(n, e);
        // Wording the page used that isn't a plain number ("up to 1,900 m", "around 1,600 m") is kept in the notes.
        if (note && !n.notes.includes(note)) n.notes = [n.notes, note].filter(Boolean).join("\n");
      }
      if (d.amountG != null && unchanged("amountG")) n.amountG = Number(d.amountG);
      if (d.price != null && d.priceCurrency === money.code && unchanged("price")) n.price = Number(d.price);
      if (d.tastingNotes && unchanged("tastingNotes")) n.tastingNotes = [...new Set([...n.tastingNotes, ...splitTags(String(d.tastingNotes))])];
      if (d.details && unchanged("notes")) n.notes = [n.notes, String(d.details)].filter(Boolean).join(" · ");
      return n;
    });
  };
  /** Fill only fields that are still empty — the label and anything typed always win. */
  const lookup = async (known: { name?: string; roaster?: string; origin?: string; processMethod?: string; roastLevel?: string }) => {
    setBusy("lookup");
    setLook(null);
    try {
      const r = await api.post<LookupRes>("/api/import/lookup", known);
      const filled: string[] = [];
      if (r.found && r.draft) {
        const d = r.draft;
        setF((x) => {
          const n = { ...x };
          for (const k of ["name", "roaster", "origin", "roastLevel"] as const)
            if (d[k] && !n[k]) { n[k] = String(d[k]); filled.push(k); }
          const processing = separateDecaffeination(d.processMethod == null ? null : String(d.processMethod), d.decaffeination);
          if (processing.processMethod && !n.processMethod) { n.processMethod = processing.processMethod; filled.push("processMethod"); }
          if (processing.decaffeination && !n.decaffeination) { n.decaffeination = processing.decaffeination; filled.push("decaffeination"); }
          if (d.preGround && !n.preGround) { Object.assign(n, groundValue(d)); filled.push("preGround"); }
          if (d.amountG != null && n.amountG == null) { n.amountG = Number(d.amountG); filled.push("amountG"); }
          if (d.price != null && d.priceCurrency === money.code && n.price == null) { n.price = Number(d.price); filled.push("price"); }
          if (d.url && !n.url) { n.url = String(d.url); filled.push("url"); }
          if (d.tastingNotes && !n.tastingNotes.length) { n.tastingNotes = splitTags(String(d.tastingNotes)); filled.push("tastingNotes"); }
          if (d.details && !n.notes.includes(String(d.details))) { n.notes = [n.notes, String(d.details)].filter(Boolean).join(" · "); filled.push("details"); }
          return n;
        });
      }
      setLook({ ...r, filled });
    } catch (e: any) {
      setLook({ found: false, message: e.message, filled: [] });
    } finally {
      setBusy("");
    }
  };
  const fromPhoto = async (file: File, read = true) => {
    setBusy("photo");
    setImp(null);
    setLook(null);
    let r: ImportRes | null = null;
    try {
      const fd = new FormData();
      fd.append("photo", file);
      r = await api.post<ImportRes>(`/api/import/photo${read ? "" : "?read=0"}`, fd);
      applyDraft(r);
    } catch (e: any) {
      setImp({ found: false, message: e.message });
    } finally {
      setBusy("");
    }
    // Then look the coffee up on the roaster's site to fill what the label doesn't say.
    if (read && r?.found && canLookup) {
      const d = r.draft ?? {};
      const v = (k: string) => (d[k] ? String(d[k]) : (f as any)[k] || undefined);
      if (v("name") || v("roaster"))
        await lookup({ name: v("name"), roaster: v("roaster"), origin: v("origin"), processMethod: v("processMethod"), roastLevel: v("roastLevel") });
    }
  };
  const fromLink = async (fromText = false) => {
    const before = f;
    const requestedLink = link;
    setBusy("link");
    setImp(null);
    try {
      const result = await api.post<ImportRes>(fromText ? "/api/import/text" : "/api/import/link", fromText ? { text: productText } : { url: requestedLink });
      if (currentLink.current !== requestedLink) { setImp({ found: false, message: "The link changed while fetching. Fetch the new link to fill its details." }); return; }
      if (!fromText) setRateLimited(Boolean(result.rateLimited));
      applyDraft(result, before, requestedLink);
    } catch (e: any) {
      setImp({ found: false, message: e.message });
    } finally {
      setBusy("");
    }
  };
  // Coffee left: follows the bag size until you type your own (coffee used without logging a brew).
  const [leftTyped, setLeftTyped] = useState<number | null | undefined>(undefined);
  const close = () => { if (onEdit != null || confirmDiscard(JSON.stringify(f) !== initialForm.current || leftTyped !== undefined || Boolean(link || productText))) onClose(); };
  const leftAuto = bag && f.amountG != null ? Math.round((f.amountG - bag.usedG - (bag.unloggedG ?? 0)) * 10) / 10 : null;
  const left = leftTyped !== undefined ? leftTyped : leftAuto == null ? null : Math.max(0, leftAuto);
  const save = async () => {
    setError(null);
    const parts = blend ? tidyComponents(f.components) : [];
    const partProblem = blend ? componentsProblem(parts) : null;
    if (partProblem) return setError(partProblem);
    const body = { ...f, url: f.url || null, notes: f.notes || null, variety: f.variety.trim() || null, producer: f.producer.trim() || null, elevationLow: f.elevationLow, elevationHigh: f.elevationHigh,
      species: f.species.trim() || null, components: blend ? f.components : null };
    if (leftTyped !== undefined && (leftTyped == null || leftTyped < 0 || f.amountG == null || leftTyped > f.amountG))
      return setError(`Coffee left must be between 0 and the bag size${f.amountG != null ? ` (${f.amountG} g)` : ""}.`);
    try {
      if (bag) {
        await api.put(`/api/inventory/${bag.id}`, body);
        if (leftTyped !== undefined) await api.post(`/api/inventory/${bag.id}/remaining`, { remainingG: leftTyped });
      }
      const saved = bag ? undefined : await api.post<Bag>("/api/inventory", { ...body, source: "manual", ...(carried ? { coffeejson: carried } : {}) });
      await reload(bag ? ["bags", "recipes", "brews"] : ["bags", "recipes"]);
      toast(bag ? "Bag updated" : copyOf ? "Another bag added to the Stash" : "Bag added to the Stash");
      onSaved?.(saved?.id ?? bag?.id);
      onClose();
    } catch (e: any) {
      setError(e.message);
    }
  };
  // Blends: two or more components; removing down to one makes it a single origin again (its fields become the bag's).
  const blend = f.components.length >= 2;
  const makeBlend = () => setF((x) => ({ ...x, decaffeination: null, components: [
    { ...EMPTY_PART, origin: x.origin, processMethod: x.processMethod, decaffeination: x.decaffeination, variety: x.variety, species: x.species, producer: x.producer, elevationLow: x.elevationLow, elevationHigh: x.elevationHigh },
    { ...EMPTY_PART },
  ] }));
  const text = (k: "name" | "roaster" | "origin" | "processMethod" | "roastLevel" | "variety" | "producer", label: string, placeholder?: string) => (
    <Field label={label} htmlFor={`bf-${k}`}>{k === "variety"
      ? <ListTextInput id="bf-variety" value={f.variety} maxLength={200} placeholder={placeholder} suggestions={varieties} onChange={(v) => set("variety", v)} />
      : k === "roaster" || k === "producer"
      ? <ListTextInput single id={`bf-${k}`} value={f[k]} maxLength={200} placeholder={placeholder} suggestions={asSuggestions(k === "roaster" ? used?.roasters : used?.producers)} onChange={(v) => set(k, v)} />
      : k === "name" ? <AutoTextarea singleLine id="bf-name" value={f.name} maxLength={200} onChange={(e) => set("name", e.target.value)} />
      : <input id={`bf-${k}`} value={f[k]} maxLength={200} placeholder={placeholder} onChange={(e) => set(k, e.target.value)} />}</Field>
  );
  const dateF = (k: "roastDate" | "purchaseDate" | "openedDate" | "finishedDate", label: string) => (
    // × clears (always shown, disabled while empty): phones' date pickers often can't empty a date once it's set. Focus goes back to the field only with a
    // mouse/keyboard: on a touch screen, focusing a date field opens its picker.
    <Field label={label} htmlFor={`bf-${k}`}><div className="date-clear"><input id={`bf-${k}`} type="date" value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} />
      <button type="button" className="row-x" data-testid={`bf-${k}-clear`} aria-label={`Clear ${label.toLowerCase()}`} title="Clear" disabled={!f[k]} onClick={() => { set(k, ""); if (matchMedia("(pointer: fine)").matches) document.getElementById(`bf-${k}`)?.focus(); }}>×</button></div></Field>
  );

  return (
    <FullScreen title={bag ? "Edit bag" : copyOf ? "Add another bag" : "Add a bag"} onClose={close}
      footer={<div className="row"><button onClick={close}>Cancel</button><button className="primary grow" onClick={save}>Save bag</button></div>}>
      <div className="stack form grouped" data-testid="bag-form">
        {(draft || aiEdit) && <AiDraftNote onDiscard={onDiscard} text={aiEdit ? AI_EDIT_NOTE : sourceNote ?? "AI-generated draft. Check the details before saving."} warnings={warnings} changes={aiEdit ? changes : undefined} />}
        {copyOf && (
          <p className="note small" data-testid="bag-copy-note">
            A copy of <strong>{copyOf.name}</strong>{copyOf.roaster ? ` (${copyOf.roaster})` : ""} as a new, unopened bag — opened and finished dates and the rating start empty. Change anything that's different, like the roast date, then save.
          </p>
        )}
        {!bag && !copyOf && demo && !carried && (
          <p className="note small" data-testid="demo-no-import">On your own install you can fill this form from a photo of the bag or the roaster's product link. The online demo leaves those out — type the details instead.</p>
        )}
        {!bag && !copyOf && !demo && !carried && (
          <details className="group import-fold" open={importOpen} onToggle={(e) => { if (e.currentTarget.open !== importOpen) setImportOpen(e.currentTarget.open); }}>
            <summary data-testid="bag-import">Fill in from a photo or link</summary>
            <section className="import">
            <ImagePicker id="bf-photo" label="Photo of the bag" disabled={!!busy} onImage={(file) => fromPhoto(file)} />
            <div className="field">
              <label htmlFor="bf-link">Roaster product link</label>
              <div className="row import-link-row">
                <input id="bf-link" type="url" placeholder="https://roaster.com/products/…" value={link} onChange={(e) => setLink(e.target.value)} />
                <button onClick={() => fromLink()} disabled={!link || !!busy}>{busy === "link" ? "Fetching…" : "Fetch"}</button>
              </div>
              {rateLimited && <><Field label="Product details copied from the page" htmlFor="bf-product-text"><textarea id="bf-product-text" rows={4} value={productText} onChange={(e) => setProductText(e.target.value)} maxLength={50000} /></Field><button type="button" onClick={() => fromLink(true)} disabled={!productText.trim() || !!busy}>Fill from pasted details</button></>}
            </div>
            {busy === "photo" && <p className="muted" role="status">Reading the label…</p>}
            {busy === "lookup" && <p className="muted" role="status">Looking it up on the roaster's site…</p>}
            {imp && (
              <div className={imp.found ? "ok-box" : "note"} role="status" data-testid="import-result">
                {imp.message}
                {imp.found && imp.fields && <div className="small">Available: {imp.fields.filter((k) => k !== "price" || imp.draft?.priceCurrency === money.code).map((k) => FIELD_LABELS[k] ?? k).join(", ")}</div>}
                {imp.found && foundPriceNote(imp.draft, money.code) && <p className="small" data-testid="import-price">{foundPriceNote(imp.draft, money.code)}</p>}
                {imp.aiFields?.length ? <p className="small">AI web search reported: {imp.aiFields.map((k) => FIELD_LABELS[k] ?? k).join(", ")}. Changes you made while fetching were kept. Verify AI details against the product page{imp.aiFields.includes("price") ? ", including currency and bag size" : ""}.</p> : null}
                {imp.rawText && <details><summary>Text read from the photo</summary><pre>{imp.rawText}</pre></details>}
              </div>
            )}
            {look && (
              <div className={look.found ? "ok-box" : "note"} role="status" data-testid="lookup-result">
                {look.message}
                {look.found && (
                  <div className="small">
                    {look.filled.length
                      ? <>Filled from the web: {look.filled.map((k) => `${FIELD_LABELS[k] ?? k}${look.sources?.[k] === "search" || (k === "price" && look.sources?.priceCurrency === "search") ? "*" : ""}`).join(", ")}.</>
                      : "Nothing new — the form already had those details."}
                    {httpUrl(look.url) && <> <a href={httpUrl(look.url)!} target="_blank" rel="noreferrer noopener">Roaster's page ↗</a></>}
                    {look.filled.some((k) => look.sources?.[k] === "search" || (k === "price" && look.sources?.priceCurrency === "search")) && <div className="muted">* from the AI's read of that page — check the details, including the currency and bag size for prices.</div>}
                    {foundPriceNote(look.draft, money.code) && <div className="muted" data-testid="lookup-price">{foundPriceNote(look.draft, money.code)}</div>}
                  </div>
                )}
              </div>
            )}
            {canLookup && (f.name || f.roaster) && !busy && (
              <button type="button" className="link" data-testid="lookup-online"
                onClick={() => lookup({ name: f.name || undefined, roaster: f.roaster || undefined, origin: f.origin || undefined, processMethod: f.processMethod || undefined, roastLevel: f.roastLevel || undefined })}>
                Look it up online — fill empty fields from the roaster's site
              </button>
            )}
            </section>
          </details>
        )}
        {f.photo ? (
          <div className="photo-card"><RemovablePhoto className="bag-photo" src={f.photo} alt="Bag photo" onRemove={() => set("photo", null)} /></div>
        ) : bag ? <ImagePicker id="bf-attach" label="Photo" disabled={!!busy} onImage={(file) => fromPhoto(file, false)} /> : null}
        <div className="group">
          {text("name", "Name")}{text("roaster", "Roaster")}
          <Field label="Roast level" htmlFor="bf-roastLevel">
            <select id="bf-roastLevel" value={f.roastLevel} onChange={(e) => set("roastLevel", e.target.value)}>
              <option value="">Not set</option>
              {vocab.roastLevels.map((l) => <option key={l.id} value={l.label}>{l.label}</option>)}
              {f.roastLevel && !vocab.roastLevels.some((l) => l.label === f.roastLevel) && <option value={f.roastLevel}>{f.roastLevel} (as entered)</option>}
            </select>
          </Field>
        </div>
        <div className="group"><GroundFields idPrefix="bf" value={groundValue(f)} onChange={(v) => setF((x) => ({ ...x, ...v }))} /></div>
        {!blend ? <>
          <div className="group">
            {/* The coffee itself: one card for a single origin; a blend turns it into component cards. */}
            <ChoiceField id="bf-origin" label="Origin" value={f.origin} options={vocab.origins} onChange={(v) => set("origin", v)} />
            <ChoiceField id="bf-processMethod" label="Process" value={f.processMethod} options={vocab.processes.filter((process) => !separateDecaffeination(process).decaffeination)} onChange={(v) => set("processMethod", v)} />
            <DecaffeinationField id="bf-decaffeination" value={f.decaffeination} onChange={(v) => set("decaffeination", v)} />
            <ChoiceField id="bf-species" label="Species" value={f.species} options={vocab.species} onChange={(v) => set("species", v)} />
            {text("variety", "Variety", "e.g. Caturra, Castillo")}{text("producer", "Producer", "Farm or person")}
            <Field label="Elevation" htmlFor="bf-elevationLow"><ElevationInput id="bf-elevation" low={f.elevationLow} high={f.elevationHigh} onChange={(lo, hi) => setF((x) => ({ ...x, elevationLow: lo, elevationHigh: hi }))} /></Field>
          </div>
          <button type="button" className="blend-add" data-testid="bf-make-blend" onClick={makeBlend}>Make it a blend (several origins)</button>
        </> : <>
          <BlendFields prefix="bf" parts={f.components} onChange={(c) => set("components", c)} onSingle={(c) => setF((x) => ({ ...x, components: [], origin: c.origin, processMethod: c.processMethod, decaffeination: c.decaffeination ?? x.decaffeination, variety: c.variety, species: c.species, producer: c.producer, elevationLow: c.elevationLow, elevationHigh: c.elevationHigh }))}
            varieties={varieties} producers={asSuggestions(used?.producers)} />
          <div className="group"><DecaffeinationField id="bf-decaffeination" label="Decaffeination (whole blend)" value={f.decaffeination} onChange={(v) => set("decaffeination", v)} /></div>
        </>}
        <div className="group">
          <TagInput id="bf-tags" label="Tasting notes" tags={f.tastingNotes} onChange={(t) => set("tastingNotes", t)}
            suggestions={[...new Set([...usedTags, ...vocab.tastingNotes])]} placeholder="e.g. strawberry, then Enter" />
        </div>
        <div className="group">
          {dateF("roastDate", "Roast date")}{dateF("purchaseDate", "Purchase date")}{dateF("openedDate", "Opened date")}{dateF("finishedDate", "Finished date")}
        </div>
        <details className="fold-group"><summary>Roaster's freshness recommendation</summary><div className="group">
          <Field label="Own window for this bag" htmlFor="bf-window" info="Optional estimates for this bag; otherwise your roast-level settings apply."><Switch id="bf-window" checked={f.restWindow != null} onChange={(v) => set("restWindow", v ? { rest: 7, peakEnd: 35 } : null)} /></Field>
          {f.restWindow && <><Field label="Best from day" htmlFor="bf-rest"><NumInput id="bf-rest" value={f.restWindow.rest} min={0} max={365} decimals={0} onChange={(n) => { if (n != null) set("restWindow", { ...f.restWindow!, rest: n }); }} /></Field><Field label="Best until day" htmlFor="bf-peak"><NumInput id="bf-peak" value={f.restWindow.peakEnd} min={1} max={730} decimals={0} onChange={(n) => { if (n != null) set("restWindow", { ...f.restWindow!, peakEnd: n }); }} /></Field></>}
        </div></details>
        <div className="group">
          <div className="cols cols-2">
          <Field label="Bag size (g)" htmlFor="bf-amount"><NumInput id="bf-amount" value={f.amountG} onChange={(n) => set("amountG", n)} min={limits?.amountG.min} max={limits?.amountG.max} decimals={0} /></Field>
          <Field label={`Price (${money.code})`} htmlFor="bf-price"><NumInput id="bf-price" value={f.price} onChange={(n) => set("price", n)} min={limits?.price.min} max={limits?.price.max} decimals={money.decimals} /></Field>
          </div>
        {bag && f.amountG != null && (
          <Field label="Coffee left (g)" htmlFor="bf-left"
            info={`${bag.usedG ? `${bag.usedG} g went into logged brews. ` : ""}Change it for coffee used without logging a brew; logged brews keep counting down from here.`}>
            <NumInput id="bf-left" value={left} onChange={setLeftTyped} min={0} max={f.amountG} decimals={1} />
          </Field>
        )}
          <Field label="Product link" htmlFor="bf-url"><input id="bf-url" type="url" placeholder="https://" value={f.url} onChange={(e) => set("url", e.target.value)} /></Field>
        </div>
        <div className="group">
        <Field label={signin ? "Your rating" : "Rating"}><Stars value={f.rating} onChange={(n) => set("rating", n)} /></Field>
        <Field label={signin ? "Your notes" : "Notes"} htmlFor="bf-notes" info={signin ? "Only yours: everyone in the household has their own rating and notes on a bag." : undefined}><textarea id="bf-notes" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        </div>
        {bag?.source && bag.source !== "manual" && <p className="muted small" data-testid="bag-source">Added from: {bag.source}</p>}
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
