import { AccessoryFields, accessoriesPayload, useAccessoryStart } from "./AccessoryFields";
import { accessoryWords, type Accessories } from "../../shared/accessories";
import { useDelete } from "./useDelete";
import { prepWords, type PuckPrep } from "../../shared/puckprep";
import { PrepFields, prepPayload, usePrepStart } from "./PuckPrep";
import { basketOn, basketWords, type BasketUsed } from "../../shared/basket";
import { BasketNote, BasketSelect, useBasketLabels, useBasketNoun, useBasketStart } from "./BasketSelect";
import { offered } from "../../shared/gear";
import { GrindInput } from "./GrindInput";
import { BladeFields, GroundFields, beansChange, bladeValue, groundValue, type GroundValue } from "./GrindFields";
import { byBlade, isBlade } from "../../shared/blade";
import { drinkWords } from "../../shared/drinks";
import { filtersWords, otherBasketOnly, type FiltersUsed } from "../../shared/coffeefilter";
import { FilterSelect, filterNote, useFilterStart } from "./FilterSelect";
import { methodOf, grindFor } from "../grindui";
import { DrinkFields, drinkPayload, drinkValue, type DrinkValue } from "./Drink";
import { asksDrink } from "../../shared/drinks";
import { RoasterNoteFields, RoasterNoteResults } from "./RoasterNotes";
import type { RoasterNoteScore } from "../../shared/roaster-notes";
import { Photo, BrewPhotoFields, BrewPhotos } from "./BrewPhotos";
import { BrewSteps, StepList, brewCaffeineMetric } from "../cards";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { NAV_ICONS } from "../icons";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { guestWords, useMe, WhoDrank } from "../Auth";
import { type Recipe, api, type Bag, type Brew } from "../api";
import { useData, useBandedBags, Field, FullScreen, ErrorBox, Menu, NumInput, WaterInput, Stars, fmtDate, fmtTime, fmtRating, useAction, fireAction, SearchInput, useTemp, TempInput, confirmDiscard, TimeInput, usePref, DateInput } from "../ui";
import { PhotoLibrary } from "./PhotoLibrary";
import { ExtraDialog, ExtraEntry, extraMatches, LOG_DATES, LOG_FACETS, reopenedExtra, usedTotal, useLogExtras, type LogExtra, type LogItem } from "./LogExtras";
import { brewMatchesQuery, withBags, type FilterBag } from "../../shared/brewfilter";
import { matchesFilters, NO_FILTERS, type Filters } from "../../shared/filters";
import { ActiveFilters, BagFilterChip, FilterButton, FilterSheet } from "../filters";
import { ScaleDialog, planFromBrew, type BrewPlan } from "./ScaleDialog";
import { fmtRatio, ratioOf, scaleSteps, type Step } from "../../shared/brew";
import { fmtTarget, targetWords } from "../../shared/target";
import { RatioFields, useHeldRatio } from "./RatioCalculator";
import { DrankAmounts, DrankField, pickKeys, useDrankUnit } from "./Drank";
import { grindLabel } from "../grindui";
import { METHOD_LABELS, type Method } from "../../shared/grind";
import { BASKETS, AIDEN_LIMITS, AIDEN_PROFILES, AIDEN_START, BASKET_METHOD, aidenPours, aidenRatio, aidenTitle, basketOf, basketTemp, profileFromRecipe, programFor, pulsesLogged, usualProfile, type AidenBasket, type AidenProfile } from "../../shared/aiden";
import { asAidenRecipe } from "../../shared/aidenfit";
import { AidenAmountFields, AidenBasketPick, AidenProgramFields, useAidenBrewers } from "./AidenProfile";
import { AidenKeepCheck, looksAtAiden } from "./AidenSync";
import { basketAt, type AidenWater } from "../../shared/aidenwater";
import { WaterSelect } from "./Water";
import { brewDate, dayKey, gramsOf } from "../../shared/insights";
import { localDay } from "../../shared/filters";
import { CoffeeField } from "./CoffeeField";
import { AiDraftNote, AI_EDIT_NOTE, useReportEdits, type DraftProps } from "./AiDraft";
import { keepForLater, newOpId, sendBrew } from "./brewQueue";
import { WaitingBrews } from "./BrewQueue";
import { reopenFor, useKeepForReload, type Reopen } from "../reopen";
import { baseWater, differsFromPlan, plannedTimeline, timelineSummary, setStepGrams, setStepStart, withWater, type Timeline } from "../../shared/timeline";
import { StepRecordFields } from "./StepRecord";
import { AdviceCard, BrewTagFields, SliderFields, SliderDots, useBrewVocab } from "./Advice";
import { Seg } from "../parts";

export function BrewLog({ bagId = null }: { bagId?: number | null }) {
  const { gear, brews: myBrews, loaded, settings } = useData();
  const bags = useBandedBags(); // elevation bands in the person's unit for the Elevation filter
  const { me } = useMe();
  // With Insights sharing on, you can look at someone else's log (read-only; Re-brew makes it yours).
  const others = me.signin && settings.sharing.insights ? (me.household ?? []).filter((u) => u.id !== me.user?.id) : [];
  const [whoPick, setWho] = useState("me");
  const who = others.some((u) => String(u.id) === whoPick) ? whoPick : "me";
  const [theirs, setTheirs] = useState<{ who: string; brews: Brew[] } | null>(null);
  useEffect(() => {
    if (who === "me") return;
    let live = true;
    api.get<Brew[]>(`/api/brews?who=${who}`).then((b) => live && setTheirs({ who, brews: b }), () => live && setWho("me"));
    return () => { live = false; };
  }, [who]);
  const brews = who === "me" ? myBrews : theirs?.who === who ? theirs.brews : [];
  const viewingOther = who !== "me";
  const [filters, setFilters] = useState<Filters>(NO_FILTERS), facets = useBasketLabels().label(LOG_FACETS);
  const [sheet, setSheet] = useState(false);
  const [q, setQ] = useState("");
  const dialogs = useBrewDialogs(viewingOther ? { whose: others.find((u) => String(u.id) === who)?.name ?? null, selfId: Number(who) } : undefined);
  useAction("log-brew", () => dialogs.create());
  // A new entry is always yours: saved from someone else's log, it opens your own.
  const [form, setForm] = useState(reopenedExtra);
  const extras = useLogExtras(who, me.user?.id, bags);
  useAction("use-coffee", () => setForm({ kind: "use" }));
  useAction("add-caffeine", () => setForm({ kind: "caffeine" }));

  const bagMap = useMemo(() => new Map(bags.map((b) => [b.id, b as FilterBag])), [bags]);
  // Opened for one bag (its ⋯ menu in the Stash): only that bag's brews.
  const items = useMemo(() => withBags(bagId == null ? brews : brews.filter((b) => b.inventoryId === bagId), bagMap, (b) => methodOf(b, gear)), [brews, bagMap, bagId, gear]);
  const passes = (x: LogItem) => matchesFilters(x, LOG_FACETS, LOG_DATES, filters);
  const shown = useMemo(() => items.filter((brew) => passes({ brewedAt: brew.brewedAt, brew }) && brewMatchesQuery(brew, q)), [items, filters, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const nOn = Object.values(filters.picked).some((v) => v?.length) || Object.values(filters.dates).some((r) => r?.from || r?.to);
  // Caffeine and coffee without a brew, between the brews: one bag's log has its uses.
  const besides = extras.list.filter((x) => bagId == null || x.use?.inventoryId === bagId);
  const between = besides.filter((extra) => passes({ brewedAt: extra.brewedAt, extra }) && (!q.trim() || extraMatches(extra, q)));
  const entries = useMemo(() => {
    const out: { brewedAt: string; brew?: (typeof shown)[number]; extra?: LogExtra }[] = [];
    let i = 0;
    for (const brew of shown) {
      while (i < between.length && Date.parse(between[i].brewedAt) > +brewDate(brew.brewedAt)) out.push({ brewedAt: between[i].brewedAt, extra: between[i++] });
      out.push({ brewedAt: brew.brewedAt, brew });
    }
    out.push(...between.slice(i).map((extra) => ({ brewedAt: extra.brewedAt, extra })));
    return out;
  }, [shown, extras.list, filters, q, bagId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only caffeine or used coffee found: their totals in place of the brews', and nothing to show as photos.
  const extrasOnly = shown.length === 0 && between.length > 0;
  const stats = useMemo(() => {
    const rated = shown.filter((b) => b.rating != null);
    const avg = rated.length ? rated.reduce((a, b) => a + (b.rating ?? 0), 0) / rated.length : null;
    const grams = shown.reduce((a, b) => a + gramsOf(b), 0); // a shared brew: your share, with your guests'
    return { n: shown.length, avg, grams };
  }, [shown]);
  // A long log is drawn in batches: more as you scroll near the end. Coming back to the page (Back from a brew) draws as
  // many as before, so the place is still there; a new search or filter starts over.
  const [limit, setLimit] = useState(() => drawn.get(location.hash) ?? BATCH);
  const narrow = JSON.stringify([q, filters, who, bagId]);
  const lastNarrow = useRef(narrow);
  useEffect(() => { if (lastNarrow.current !== narrow) { lastNarrow.current = narrow; setLimit(BATCH); } }, [narrow]);
  useEffect(() => { drawn.set(location.hash, limit); }, [limit]);
  useEffect(() => {
    const all = () => flushSync(() => setLimit(Infinity)); // print the whole log
    window.addEventListener("beforeprint", all);
    return () => window.removeEventListener("beforeprint", all);
  }, []);
  const months = useMemo(() => {
    let left = limit;
    return byMonth(entries).flatMap((m) => {
      if (left <= 0) return [];
      const brews = m.brews.slice(0, left);
      left -= brews.length;
      return [{ ...m, brews, total: m.brews.filter((x) => x.brew).length }];
    });
  }, [entries, limit]);
  // List or Photos (every photo on the brews shown, by date: e.g. latte art over time); a per-device pref.
  const [view, setView] = usePref<"list" | "photos">("log.view", "list");
  const photoCount = useMemo(() => shown.reduce((n, b) => n + (b.photos?.length ?? 0), 0), [shown]);

  return (
    <div className="stack">
      {!viewingOther && bagId == null && <WaitingBrews />}
      <div className="toolbar">
        {(brews.length > 0 || extras.list.length > 0) && <SearchInput placeholder="Search your log" label="Search your log" value={q} onChange={setQ}
          action={<FilterButton filters={filters} onClick={() => setSheet(true)} />} />}
        {others.length > 0 && (
          <select className="pill-select" aria-label="Whose brew log" value={who} onChange={(e) => setWho(e.target.value)} data-testid="log-who">
            <option value="me">My log</option>
            {others.map((u) => <option key={u.id} value={String(u.id)}>{u.name}'s log</option>)}
          </select>
        )}
      </div>
      {bagId != null && <BagFilterChip name={bags.find((b) => b.id === bagId)?.name ?? "This coffee"} onClear={() => location.replace("#/brew/log")} />}
      <ActiveFilters facets={facets} dates={LOG_DATES} filters={filters} onChange={setFilters} />
      {!loaded && <p className="muted">Loading…</p>}
      {loaded && brews.length === 0 && (viewingOther ? <p className="muted">No brews logged yet.</p> : <section className="card stack" data-testid="log-empty">
        <h2>No brews logged yet</h2>
        <div className="row wrap"><a className="button primary" href="#/brew/recipes">Brew a recipe</a><button onClick={() => fireAction("log-brew")}>Log a brew</button></div>
      </section>)}
      {brews.length > 0 && bagId != null && items.length === 0 && !entries.length && <p className="muted" data-testid="no-matches">No brews logged with this coffee yet.</p>}
      {(items.length > 0 || besides.length > 0) && entries.length === 0 && <p className="muted" data-testid="no-matches">No {besides.length ? "entries" : "brews"} match{nOn ? " these filters" : ""}{q.trim() ? ` and “${q.trim()}”` : ""}.</p>}
      {extrasOnly && (
        <div className="stats" data-testid="extra-stats">
          {between.some((x) => x.drink) && <span><strong>{Math.round(between.reduce((a, x) => a + (x.drink?.mg ?? 0), 0)).toLocaleString()}</strong> mg caffeine</span>}
          {between.some((x) => x.use) && <span><strong>{usedTotal(between)}</strong> g coffee used</span>}
        </div>
      )}
      {brews.length > 0 && !extrasOnly && (
        <div className="stats" data-testid="brew-stats">
          <span><strong>{stats.n}</strong> brew{stats.n === 1 ? "" : "s"}</span>
          {stats.avg != null && <span>avg <strong>{stats.avg.toFixed(1)}</strong>★</span>}
          <span><strong>{Math.round(stats.grams).toLocaleString()}</strong> g coffee</span>
        </div>
      )}
      {brews.length > 0 && !extrasOnly && (
        <Seg className="log-view" label="Show brews as" value={view} onChange={setView}
          options={[["list", "List", { testId: "log-view-list" }], ["photos", `Photos${photoCount ? ` (${photoCount})` : ""}`, { testId: "log-view-photos" }]]} />
      )}
      {view === "photos" && shown.length > 0 && <PhotoLibrary brews={shown} narrowed={nOn || Boolean(q.trim()) || bagId != null} whose={viewingOther ? others.find((u) => String(u.id) === who)?.name ?? null : null} onOpenBrew={dialogs.open} />}
      {(view === "list" || extrasOnly) && months.map((m) => (
        <section key={m.key} className="log-month" aria-labelledby={`month-${m.key}`}>
          <h2 className="log-month-head eyebrow" id={`month-${m.key}`}><span>{m.label}</span>{m.total > 0 && <span className="muted small">{m.total} {m.total === 1 ? "brew" : "brews"}</span>}</h2>
          <ul className="log">
            {m.brews.map(({ brew: b, extra: x }) => (x ? (
              <ExtraEntry key={x.key} x={x} when={dateBits(x.brewedAt)} readOnly={viewingOther} onEdit={() => setForm(x.drink ? { kind: "caffeine", drink: x.drink } : { kind: "edit-use", use: x.use, name: x.name })} onDuplicate={() => setForm(x.drink ? { kind: "caffeine", copy: x.drink } : { kind: "use", copy: x.use })} onGone={() => void extras.reload()} />
            ) : b && (
              <BrewEntry key={b.id} b={b} bag={bags.find((x) => x.id === b.inventoryId) ?? null} meId={me.user?.id} actions={dialogs} readOnly={viewingOther} whose={viewingOther ? others.find((u) => String(u.id) === who)?.name : null} />
            )))}
          </ul>
        </section>
      ))}
      {(view === "list" || extrasOnly) && entries.length > limit && <LoadMore onMore={() => setLimit((n) => n + BATCH)} left={entries.length - limit} />}
      {sheet && <FilterSheet title={besides.length ? "Filter the log" : "Filter brews"} items={[...items.map((brew): LogItem => ({ brewedAt: brew.brewedAt, brew })), ...besides.map((extra): LogItem => ({ brewedAt: extra.brewedAt, extra }))]} facets={facets} dates={LOG_DATES} filters={filters} onChange={setFilters} onClose={() => setSheet(false)}
        query={(x) => (x.brew ? brewMatchesQuery(x.brew, q) : !q.trim() || extraMatches(x.extra!, q))} noun={besides.length ? ["entry", "entries"] : ["brew", "brews"]} />}
      {dialogs.dialogs}
      {form && <ExtraDialog form={form} onClose={() => setForm(null)} onSaved={() => (viewingOther ? setWho("me") : void extras.reload())} />}
    </div>
  );
}

const BATCH = 60;
/** How many entries each log page had drawn, for the session. */
const drawn = new Map<string, number>();
/** Draws the next batch when it comes near the screen; a button too, for a browser that doesn't watch scrolling. */
function LoadMore({ onMore, left }: { onMore: () => void; left: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    if (!ref.current || !("IntersectionObserver" in window)) return;
    // Watched again after each batch (`left`): a batch shorter than the margin leaves this in view, which fires no change.
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) more.current(); }, { root: document.querySelector("html.tabbar main"), rootMargin: "1200px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [left]);
  return <div ref={ref} className="log-more"><button type="button" onClick={onMore} data-testid="log-more">Show more ({left} older)</button></div>;
}

/** Brews (newest first) grouped by local month: "December 2026". */
export function byMonth<T extends { brewedAt: string }>(brews: T[]): { key: string; label: string; brews: T[] }[] {
  const out: { key: string; label: string; brews: T[] }[] = [];
  for (const b of brews) {
    const d = new Date(b.brewedAt);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    if (out[out.length - 1]?.key !== key) out.push({ key, label: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }), brews: [] });
    out[out.length - 1].brews.push(b);
  }
  return out;
}

/**
 * The brew dialogs (Details, Re-brew, Edit, Log a brew) for a list of brews: the Brew Log and a coffee's page.
 * `viewing` = someone else's log (read-only; their name and id).
 */
export function useBrewDialogs(viewing?: { whose: string | null; selfId?: number }) {
  const { recipes } = useData();
  const { me } = useMe();
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  const [editing, setEditing] = useState<Brew | "new" | null>(null);
  const [newFor, setNewFor] = useState<number | null>(null);
  const [copying, setCopying] = useState<Brew | null>(null);
  const [details, setDetails] = useState<Brew | null>(null);
  // A dialog open on this page when it reloaded (iOS Safari reloads when an iPhone Duo folds or unfolds) comes back as it was.
  const { brews, loaded } = useData();
  const [reopened, setReopened] = useState<Reopen | null>(null);
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current || !loaded || viewing) return;
    tried.current = true;
    const r = reopenFor(["brew-details", "brew-form"]);
    if (!r) return;
    const b = r.id != null ? brews.find((x) => x.id === r.id) : null;
    if (r.id != null && !b) return;
    setReopened(r);
    if (r.kind === "brew-details" && b) setDetails(b);
    else if (r.kind === "brew-form") { setNewFor(r.state.bagId ?? null); setCopying(brews.find((x) => x.id === r.state.copyId) ?? null); setEditing(b ?? "new"); }
  }, [loaded, brews, viewing]);
  const kept = (kind: string, id: number | null) => reopened && reopened.kind === kind && reopened.id === id ? reopened.state : undefined;
  const rebrew = (b: Brew) => {
    // Start that exact brew again: the logged dose / water / grinder / grind setting / steps.
    const plan = planFromBrew(b);
    if (!plan.steps.length) {
      // Older log entries (e.g. imported ones) have no stored steps: use the recipe's,
      // pre-scaled to the logged water (the dialog scales relative to plan.waterG).
      const r = recipes.find((x) => x.id === b.recipeId);
      plan.steps = r ? scaleSteps(r.steps, r.waterG, b.waterG) : [{ label: `Pour to ${b.waterG}g`, targetWaterG: b.waterG, atSec: 0 }];
    }
    setBrewing(plan);
  };
  const readOnly = Boolean(viewing);
  const dialogs = (
    <>
      {brewing && <ScaleDialog plan={brewing} onClose={() => setBrewing(null)} />}
      {editing && <BrewForm brew={editing === "new" ? null : editing} copyOf={editing === "new" ? copying ?? undefined : undefined} bagId={editing === "new" ? newFor : null} keep resume={kept("brew-form", editing === "new" ? null : editing.id)}
        onClose={() => { setEditing(null); setNewFor(null); setCopying(null); setReopened(null); }} />}
      {details && <BrewDetails brew={details} whose={viewing?.whose ?? null} readOnly={readOnly} kept={kept("brew-details", details.id)}
        selfId={viewing ? viewing.selfId : me.user?.id}
        onSaved={setDetails}
        onClose={() => { setDetails(null); setReopened(null); }} onRebrew={() => { const b = details; setDetails(null); setReopened(null); rebrew(b); }}
        onEdit={readOnly || details.mine === false ? undefined : () => { const b = details; setDetails(null); setReopened(null); setEditing(b); }} />}
    </>
  );
  return {
    /** Details & rating (the dialog). */
    view: setDetails, rebrew, edit: (b: Brew) => setEditing(b),
    /** Log a new brew starting from this one. */
    duplicate: (b: Brew) => { setCopying(b); setEditing("new"); },
    /** A brew's page; someone else's log (read-only) keeps the dialog. */
    open: (b: Brew) => { if (viewing) setDetails(b); else location.hash = `#/brew/log/brew-${b.id}`; },
    /** Log a brew (optionally with this bag already picked). */
    create: (bagId: number | null = null) => { setNewFor(bagId); setEditing("new"); },
    dialogs,
  };
}

export const dateBits = (iso: string) => {
  const d = new Date(iso);
  return { day: d.getDate(), month: d.toLocaleDateString(undefined, { month: "short" }), weekday: d.toLocaleDateString(undefined, { weekday: "short" }),
    time: d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) };
};

/**
 * One brew as a journal entry: the date, the coffee (its roaster above it, its photo beside it), stars, the recipe and
 * water, one line of numbers, the taste sliders and tags, and the notes in full. The top opens Details.
 * On a coffee's page (`coffee` false) the recipe is the title.
 */
export function BrewEntry({ b, bag, meId, actions, readOnly = false, whose = null, coffee = true }: {
  b: Brew; bag: Bag | null; meId: number | undefined; actions: ReturnType<typeof useBrewDialogs>; readOnly?: boolean; whose?: string | null; coffee?: boolean;
}) {
  const { gear } = useData(), remove = useDelete();
  const temp = useTemp();
  const title = coffee ? b.coffee ?? b.recipeName ?? "Brew" : b.recipeName ?? "Brew";
  const when = dateBits(b.brewedAt);
  const grind = grindLabel(b, gear);
  const numbers = [grind !== "—" ? grind : null, `${b.doseG} g / ${b.waterG} g`, fmtRatio(ratioOf(b.doseG, b.waterG)), b.tempC != null ? temp.fmt(b.tempC) : null, b.totalTimeSec != null ? fmtTime(b.totalTimeSec) : null].filter(Boolean) as string[];
  const recipeChip = coffee && b.coffee && b.recipeName ? b.recipeName : null;
  const stepSummary = timelineSummary(b.timeline);
  const drink = drinkWords(b);
  const thumbnail = b.photos?.[0] ?? (coffee ? bag?.photo : null);
  return (
    <li className="card entry" data-testid={`brew-${b.id}`}>
      <div className="entry-date" aria-hidden="true"><span className="entry-day">{when.day}</span><span>{when.month}</span><span className="muted">{when.weekday}</span><span className="entry-time muted" data-testid="brew-time">{when.time}</span></div>
      <div className="entry-main">
        {/* The top opens the brew's page (in someone else's log, Details); its ⋯ sits top right, like a Stash card's. */}
        <div className="entry-top">
        <button type="button" className="brew-open" onClick={() => actions.open(b)} data-testid="brew-details-open" aria-label={`Details: ${b.recipeName ?? "Brew"}, ${fmtDate(b.brewedAt)} ${when.time}`}>
          <span className="entry-head">
            {thumbnail && <Photo className="entry-thumb" src={thumbnail} fallback={false} alt="" loading="lazy" />}
            <span className="entry-titles">
              {coffee && bag?.roaster && <span className="eyebrow">{bag.roaster}</span>}
              <span className="brew-title">{title}</span>
              {coffee && b.coffee && <span className="sr-only" data-testid="brew-coffee">{b.coffee}</span>}
            </span>
          </span>
        </button>
        {!readOnly && b.mine !== false && <Menu label="More actions for this entry" items={[
          { label: "Edit", onClick: () => actions.edit(b), testId: "edit-brew" },
          { label: "Duplicate", onClick: () => actions.duplicate(b), testId: "duplicate" },
          { label: "Delete", danger: true, onClick: () => void remove.brew(b), testId: "delete" },
        ]} />}
        </div>
        {(b.rating != null || recipeChip || b.waterName || drink) && (
          <div className="brew-rated">
            {b.rating != null && <Stars value={b.rating} />}
            {drink && <span className="chip" data-testid="brew-drink">{drink}</span>}
            {recipeChip && <span className="chip">{recipeChip}</span>}
            {b.waterName && <span className="chip water-chip"><span className="sr-only">Water: </span><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d={NAV_ICONS.drop} fill="currentColor" /></svg>{b.waterName}</span>}
          </div>
        )}
        <div className="small muted brew-line">
          {/* Lines break between the pieces, never inside one ("Fellow Ode Gen 2 4.2" stays together). */}
          {numbers.flatMap((x, i) => [...(i ? [" · "] : []), <span key={i} className="nobr">{x}</span>])}
        </div>
        {/* What went differently from the plan (a step over- or under-poured, started late or early); nothing when it went to plan. */}
        {stepSummary.length > 0 && <div className="small muted brew-line" data-testid="entry-pours">
          {stepSummary.join(" · ")}
        </div>}
        {forOthers(b) && <div className="small brew-people" data-testid="brew-people">{peopleLine(b, meId, whose)}</div>}
        <SliderDots values={b.sliders} compact offMiddle />
        {(b.tasteTags?.length || b.processTags?.length) ? (
          <div className="small muted" data-testid="brew-tags">
            {[b.tasteTags?.length ? b.tasteTags.join(", ") : null, b.processTags?.length ? `went ${b.processTags.join(", ")}` : null].filter(Boolean).join(" · ")}
          </div>
        ) : null}
        {b.notes && <p className="entry-notes">{b.notes}</p>}
        <div className="row wrap entry-actions">
          <button className="small-btn" onClick={() => actions.rebrew(b)}>Re-brew</button>
          {/* An unrated brew in your log gets a nudge to rate it. */}
          {!readOnly && b.rating == null && !(b.mine !== false && b.brewerDrank === false) && <button className="small-btn" onClick={() => actions.view(b)}>Rate</button>}
        </div>
      </div>
    </li>
  );
}

/** "Sam", "Sam and you", "Ana, Sam, and you". */
export const nameList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")}${xs.length > 2 ? "," : ""} and ${xs.at(-1)}`);

/** Someone besides the person whose log it is: made by or for the household's others, or guests. */
export const forOthers = (b: Brew) => Boolean(b.brewedBy || (b.drinkers?.length ?? 0) > 1 || b.guests);

/**
 * "Alex made it for you and Jo" / "You, Sam, and a guest" / "Made for Sam" (you didn't drink it): who a shared brew was for.
 * `whose`: the person whose log it's read in, when that isn't yours.
 */
export function peopleLine(b: Brew, myId: number | undefined, whose?: string | null) {
  const guests = guestWords(b.guests), names = [...(b.drinkers ?? []).slice(1).map((d) => (d.id === myId ? "you" : d.name)), ...(guests ? [guests] : [])];
  const list = nameList;
  const maker = b.userId === myId ? "You" : b.brewedBy ?? whose ?? "You";
  return b.brewedBy ? `${maker} made it for ${list(names)}` : b.brewerDrank === false ? (maker === "You" ? `Made for ${list(names)}` : `${maker} made it for ${list(names)}`) : list([maker, ...names]);
}

/** Everything recorded about a brew, read-only: the details and its pour steps. */
export function BrewFacts({ brew: b, stepsOpen = false }: { brew: Brew; stepsOpen?: boolean }) {
  const { gear, bags, settings } = useData();
  const temp = useTemp();
  const bag = bags.find((x) => x.id === b.inventoryId);
  const grind = grindLabel(b, gear);
  const bt = b.targetSec ?? null;
  const caffeine = brewCaffeineMetric(b);
  const noun = useBasketNoun(b.brewerId);
  const facts: [string, string | null, ReactNode?][] = [
    ["Brewer", b.brewerName],
    ["Grind category", b.method ? METHOD_LABELS[b.method] : null],
    ["Drink", drinkWords(b) || null],
    ["Coffee", bag ? `${bag.name}${bag.roaster ? ` · ${bag.roaster}` : ""}` : b.coffee],
    ["Dose", `${b.doseG} g`],
    ["Estimated caffeine", caffeine ? `${caffeine.value} mg${caffeine.sub ? ` · ${caffeine.sub}` : ""}` : null, caffeine?.action],
    [gear.find((g) => g.id === b.brewerId)?.defaultMethod === "espresso" || b.method === "espresso" ? "Yield" : "Water", `${b.waterG} g`],
    ["Ratio", fmtRatio(ratioOf(b.doseG, b.waterG))],
    ["Temp", b.tempC != null ? temp.fmt(b.tempC) : null],
    ["Grind", grind !== "—" ? grind : null],
    ["Time", b.totalTimeSec != null ? `${fmtTime(b.totalTimeSec)}${bt != null ? ` · ${targetWords(b.totalTimeSec, bt, settings.targetMarginPct)}` : ""}` : null],
    ...(bt != null && b.totalTimeSec == null ? [["Target time", fmtTarget(bt)] as [string, string]] : []),
    ["Water recipe", b.waterName],
    [noun, basketWords(b.basket)],
    ["Puck prep", prepWords(b.puckPrep)],
    ["Accessories", accessoryWords(b.accessories)],
    ["Filter", filtersWords(b.filters)],
  ];
  return (
    <>
      <dl className="rows" data-testid="brew-facts">
        {facts.filter(([, v]) => v).map(([k, v, action]) => <div key={k}><dt className={action ? "fact-with-action" : undefined}>{k}{action}</dt><dd>{v}</dd></div>)}
      </dl>
      {(b.steps?.length ?? 0) > 0 && (
        <details className="their-steps" open={stepsOpen}>
          <summary className="small">Pour steps ({b.steps!.length})</summary>
          <StepList steps={b.steps!} />
        </details>
      )}
    </>
  );
}

/**
 * A brew's Details & rating page, the same for everyone who drank it: the brew read-only, your own
 * rating and notes (editable), and everyone else's ratings. The brewer also gets Edit brew (the full
 * editor); viewing someone else's log (`whose`) it's all read-only.
 */
function BrewDetails({ brew: b, whose, readOnly, selfId, onClose, onEdit, onRebrew, onSaved, kept }: {
  brew: Brew; whose: string | null; readOnly: boolean; selfId: number | undefined; onClose: () => void; onEdit?: () => void; onRebrew: () => void; onSaved: (brew: Brew) => void;
  /** What was typed here before a page reload (`useKeepForReload`). */
  kept?: Record<string, any>;
}) {
  const canAsk = useAssistantAvailable();
  const { me } = useMe();
  const { reload, act } = useData();
  const household = readOnly && whose === null;
  const theirs = b.mine === false && !readOnly;
  const [rating, setRating] = useState<number | null>(kept ? kept.rating : b.rating);
  const [drankMl, setDrankMl] = useState<number | null>(kept && "drankMl" in kept ? kept.drankMl ?? null : b.drankMl ?? null);
  const [notes, setNotes] = useState<string>(kept?.notes ?? b.notes ?? "");
  const [taste, setTaste] = useState<string[]>(kept?.taste ?? b.tasteTags ?? []);
  const [sliders, setSliders] = useState<Record<string, number>>(kept?.sliders ?? b.sliders ?? {});
  const [process, setProcess] = useState<string[]>(kept?.process ?? b.processTags ?? []);
  const [roasterScores, setRoasterScores] = useState<RoasterNoteScore[]>(kept?.roasterScores ?? b.roasterNoteScores ?? []);
  useKeepForReload(readOnly ? null : "brew-details", b.id, { drankMl, rating, notes, taste, sliders, process, roasterScores });
  const own = !readOnly && b.mine !== false;
  const { exact } = useDrankUnit();
  // Someone's log, and they didn't drink it (or, in the household's, only guests did): no rating to show.
  const noCup = readOnly && b.share === 0;
  // Your own brew you made for others and didn't drink: nothing of yours to rate, only notes and how it went.
  const notMine = own && b.brewerDrank === false;
  const { settings, bags } = useData();
  const same = (a: string[], c: string[] | undefined) => JSON.stringify(a) === JSON.stringify(c ?? []);
  const sameSliders = (a: Record<string, number>, c: Record<string, number> | undefined) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(c ?? {}).sort());
  const sameRoasterScores = (a: RoasterNoteScore[], c: RoasterNoteScore[] = []) => JSON.stringify(a) === JSON.stringify(c);
  const changed = drankMl !== (b.drankMl ?? null) || !sameRoasterScores(roasterScores, b.roasterNoteScores) || rating !== b.rating || notes !== (b.notes ?? "") || !same(taste, b.tasteTags) || !sameSliders(sliders, b.sliders) || (own && !same(process, b.processTags));
  const close = () => { if (confirmDiscard(changed)) onClose(); };
  // The rating here is the log owner's (yours, or theirs when viewing their log); list everyone else's.
  const others = (b.drinkers ?? []).filter((d) => d.id !== selfId && d.drank !== false);
  const save = () => act(async () => {
    const saved = await api.put<Brew>(`/api/brews/${b.id}`, { drankMl, rating, notes: notes.trim() || null, tasteTags: taste, sliders, roasterNoteScores: roasterScores, ...(own ? { processTags: process } : {}) });
    await reload(["brews"]);
    setRating((current) => current === rating ? saved.rating : current);
    setNotes((current) => current === notes ? saved.notes ?? "" : current);
    setTaste((current) => same(current, taste) ? saved.tasteTags ?? [] : current);
    setSliders((current) => sameSliders(current, sliders) ? saved.sliders ?? {} : current);
    setRoasterScores((current) => sameRoasterScores(current, roasterScores) ? saved.roasterNoteScores ?? [] : current);
    if (own) setProcess((current) => same(current, process) ? saved.processTags ?? [] : current);
    onSaved(saved);
  }, "Saved");
  const remove = () => {
    if (!confirm(`Take this brew out of your log? It stays in ${b.brewedBy ?? "their"}'s.`)) return;
    act(async () => { await api.del(`/api/brews/${b.id}`); await reload(["brews", "bags"]); onClose(); }, "Removed from your log");
  };
  const facts = <>
    <div className="card"><BrewFacts brew={b} /></div>
    {readOnly && !!b.timeline?.steps.length && <BrewSteps b={b} />}
  </>;
  return (
    <FullScreen title={b.coffee ?? b.recipeName ?? "Brew"} onClose={close}
      footer={readOnly ? <div className="row"><button className="primary grow" onClick={onRebrew}>Re-brew</button></div>
        : <div className="row">
          {onEdit ? <button onClick={() => { if (confirmDiscard(changed)) onEdit(); }} data-testid="edit-brew">Edit brew</button> : <button onClick={() => { if (confirmDiscard(changed)) onRebrew(); }}>Re-brew</button>}
          <button className="primary grow" onClick={save} disabled={!changed} data-testid="save-rating">{notMine ? "Save" : "Save my rating"}</button>
        </div>}>
      <div className="stack grouped" data-testid="brew-details">
        <p className="muted small">
          {fmtDate(b.brewedAt)}
          {readOnly ? ` · ${b.userId === me.user?.id ? "You" : b.brewedBy ?? whose ?? "A household member"} made this brew`
            : forOthers(b) ? ` · ${peopleLine(b, me.user?.id).replace("made it for", "made this brew for")}` : ""}
        </p>
        {/* Yours to fill in comes first; what was brewed is below it. Someone else's log leads with the brew. */}
        {readOnly && facts}
        {readOnly ? (!noCup || b.notes || b.processTags?.length > 0) && (
          <section className="card stack tight">
            <h3 className="eyebrow">{noCup ? "Notes" : household ? "Household rating" : `${whose}'s rating`}</h3>
            {noCup ? null : b.rating != null ? <Stars value={b.rating} /> : <p className="muted small">Not rated</p>}
            <SliderDots values={b.sliders} />
            <RoasterNoteResults scores={b.roasterNoteScores} />
            {!household && b.tasteTags?.length > 0 && <p className="small">Tasted: {b.tasteTags.join(", ")}</p>}
            {b.processTags?.length > 0 && <p className="small">Went: {b.processTags.join(", ")}</p>}
            {b.notes && <p className="small">{household ? `Brewer notes: ${b.notes}` : b.notes}</p>}
          </section>
        ) : (
          <div className="group">
            {notMine && <p className="hint" data-testid="brew-not-drunk">You didn't drink this one, so there's no rating of yours. Edit brew changes who drank it.</p>}
            {!notMine && <Field label="Your rating"><Stars value={rating} onChange={setRating} /></Field>}
            {!notMine && <DrankField idPrefix="bd" brew={b} value={drankMl} onChange={setDrankMl} shared={others.length > 0 || !!b.guests} others={others.reduce((a, d) => a + (d.drankMl ?? 0), b.guestMl ?? 0)} />}
            {!notMine && <>
              <SliderFields idPrefix="bd" value={sliders} onChange={setSliders} />
              <RoasterNoteFields notes={b.roasterNotes ?? bags.find((x) => x.id === b.inventoryId)?.tastingNotes ?? []}
                scores={roasterScores} onChange={setRoasterScores} />
            </>}
            <BrewTagFields idPrefix="bd" taste={taste} onTaste={setTaste} process={process} onProcess={own ? setProcess : undefined}
              bagNotes={bags.find((x) => x.id === b.inventoryId)?.tastingNotes ?? []} showTaste={!notMine} />
            {theirs && b.processTags?.length > 0 && <p className="small" data-testid="their-process">How it went ({b.brewedBy}): {b.processTags.join(", ")}</p>}
            <Field label="Your notes" htmlFor="bd-notes"><textarea id="bd-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            {theirs && <p className="hint">{b.brewedBy} made this brew, so only your rating, tags and notes are yours to change.</p>}
          </div>
        )}
        {(others.length > 0 || !!b.guests) && (
          <section className="card stack tight drank-it" data-testid="brew-household">
            <h3 className="eyebrow">{household || notMine || noCup ? "Drank it" : "Also drank it"}</h3>
            <ul className="plain small">
              {others.map((d) => <li key={d.id}><strong>{d.name}</strong>{d.drankMl != null ? ` · ${exact(d.drankMl)}` : ""}{d.rating != null ? ` · ${fmtRating(d.rating)}★` : " · not rated yet"}{d.tasteTags?.length ? ` · ${d.tasteTags.join(", ")}` : ""}</li>)}
              {!!b.guests && <li><strong>{b.guests === 1 ? "Guest" : `${b.guests} guests`}</strong>{b.guestMl != null ? ` · ${exact(b.guestMl)}` : ""}</li>}
            </ul>
          </section>
        )}
        {!readOnly && facts}
        {/* Only brews in your own log (yours, or made for you): the assistant can't see another person's log. */}
        {canAsk && !readOnly && <button type="button" className="link small at-start" data-testid="ask-brew" onClick={() => askAssistant({ kind: "brew", id: b.id, label: b.brewedBy ? `the brew ${b.brewedBy} made you on ${fmtDate(b.brewedAt)}` : `your brew of ${fmtDate(b.brewedAt)}` })}>Ask the assistant about this brew</button>}
        <BrewPhotos photos={b.photos} />
        {own && <AdviceCard brew={b} offerAsk={settings.brewAdvice.enabled} unsaved={changed} />}
        {theirs && <button type="button" className="link danger small" onClick={remove} data-testid="remove-from-log">Remove from my log</button>}
      </div>
    </FullScreen>
  );
}

/** The drink fields still as a recipe left them (or empty), so picking another recipe may replace them; edited ones stay. */
/** The profile a recipe puts on the Aiden. */
const recipeAiden = (r: Recipe, w: AidenWater): AidenProfile | null => asAidenRecipe(r, r.aidenProfile && { profile: usualProfile(r.aidenProfile) }, w).profile;
const sameDrink = (a: DrinkValue, b: DrinkValue) => a.drink.trim() === b.drink.trim() && a.milkG === b.milkG && a.milkType.trim() === b.milkType.trim()
  || (!a.drink.trim() && a.milkG == null && !a.milkType.trim());

/** Without a coffee from the Stash, the picked recipe says whether it's ground (`was`: the recipe before it), unless that was set here or a grinder picked. */
const recipeBeans = (x: { preGround: boolean; grindSize: string | null; inventoryId: number | null; grinderId: string | null }, r: Recipe, was: Recipe | undefined): GroundValue => {
  const before = groundValue(was?.preGround ? was : null), untouched = x.preGround === before.preGround && (!x.preGround || x.grindSize === before.grindSize);
  return x.inventoryId == null && !x.grinderId && untouched && (r.preGround || x.preGround) ? groundValue(r.preGround ? r : null) : groundValue(x);
};

export type AssistantBrewDraft = { photo?: string | null; photoId?: string | null; coffee: string | null; inventoryId: number | null; recipeId: number | null; waterId?: number | null; brewedOn: string | null; brewerId: string | null; grinderId: string | null; doseG: number | null; waterG: number | null; tempC: number | null; grindSetting: number | null; grindTimeSec?: number | null; preGround?: boolean | null; grindSize?: string | null; rating: number | null; tasteTags: string[]; processTags: string[]; notes: string | null; totalTimeSec: number | null; scales?: { id: string; stop: number }[]; drink?: string | null; basket?: BasketUsed; puckPrep?: PuckPrep; accessories?: Accessories; milkG?: number | null; milkType?: string | null; drankMl?: number | null; filters?: FiltersUsed };
export function BrewForm({ brew, copyOf, onClose, draft, onSaved, resume, onEdit, warnings, aiEdit, changes, onDiscard, bagId = null, keep = false }: { brew: Brew | null; /** A new log starting from how this one was made; how it tasted, its photos and notes start empty. */ copyOf?: Brew; onClose: () => void; draft?: AssistantBrewDraft; onSaved?: () => void; /** A new log with this bag picked (a coffee's page). */ bagId?: number | null;
  /** Keep what's typed for a page reload (`useKeepForReload`; `resume` then carries it back, with `base` = the form as first opened). */ keep?: boolean } & DraftProps) {
  const { limits, gear, bags, recipes, reload, toast, act, settings, filters: myFilters } = useData();
  const grinders = gear.filter((g) => g.type === "grinder");
  const brewers = gear.filter((g) => g.type === "brewer");
  const draftRecipe = draft?.recipeId != null ? recipes.find((r) => r.id === draft.recipeId) ?? null : null;
  const today = dayKey(new Date());
  // A new log is dated today unless you pick another day; an edit keeps its time unless you change the day.
  const savedDay = brew ? localDay(brew.brewedAt) : null;
  const [brewedOn, setBrewedOn] = useState(() => resume?.brewedOn ?? savedDay ?? (draft?.brewedOn && draft.brewedOn <= today ? draft.brewedOn : today));
  const src: Brew | null = brew ?? (copyOf ? { ...copyOf, rating: null, notes: null, photos: [], tasteTags: [], processTags: [], roasterNoteScores: [], sliders: {}, drankMl: null, guests: 0, guestMl: null, brewerDrank: copyOf.brewerDrank !== false || (copyOf.drinkers?.length ?? 0) < 2, // guests were there that once
    drinkers: copyOf.drinkers?.map((d) => ({ ...d, drankMl: null })) } : null);
  const [f, setF] = useState({
    recipeId: src?.recipeId ?? draftRecipe?.id ?? null as number | null,
    recipeName: src?.recipeName ?? draftRecipe?.name ?? "",
    brewerId: src?.brewerId ?? draft?.brewerId ?? draftRecipe?.brewerId ?? null as string | null,
    brewerName: src?.brewerName ?? null as string | null,
    coffee: src?.coffee ?? draft?.coffee ?? "",
    doseG: src?.doseG ?? draft?.doseG ?? null as number | null,
    waterG: src?.waterG ?? draft?.waterG ?? null as number | null,
    tempC: src?.tempC ?? draft?.tempC ?? null as number | null,
    grinderId: src?.grinderId ?? draft?.grinderId ?? null as string | null,
    grinderName: src?.grinderName ?? null as string | null,
    grindSetting: src?.grindSetting ?? draft?.grindSetting ?? null as number | null,
    grindSecondary: src?.grindSecondary ?? "",
    // Bought ground (then no grinder): the brew's own, else as the picked bag is.
    grindTimeSec: src?.grindTimeSec ?? draft?.grindTimeSec ?? null as number | null,
    ...groundValue(src ?? (draft?.preGround != null ? draft : bags.find((b) => b.id === (draft?.inventoryId ?? bagId)))),
    // …or a blade grinder's size, which a draft gives without saying it's pre-ground.
    ...(!src && draft?.grindSize && !draft.preGround && isBlade(grinders.find((g) => g.id === draft.grinderId)) ? { grindSize: draft.grindSize } : {}),
    inventoryId: src?.inventoryId ?? draft?.inventoryId ?? bagId ?? null as number | null,
    rating: src?.rating ?? draft?.rating ?? null as number | null,
    notes: src?.notes ?? draft?.notes ?? "",
    photos: src?.photos ?? (draft?.photo ? [draft.photo] : []),
    totalTimeSec: src?.totalTimeSec ?? draft?.totalTimeSec ?? null as number | null,
    waterId: src?.waterId ?? draft?.waterId ?? draftRecipe?.waterId ?? null as number | null,
    waterName: src?.waterName ?? null as string | null,
    // undefined (a new log, untouched) = its recipe's, or what you used last on that brewer (`filterStart`).
    filters: (src ? src.filters ?? null : draft?.filters ?? undefined) as FiltersUsed | undefined,
    // …and the basket, the same way.
    basket: (src ? src.basket ?? null : draft?.basket ?? undefined) as BasketUsed | undefined,
    puckPrep: (src ? src.puckPrep ?? null : draft?.puckPrep ?? undefined) as PuckPrep | undefined,
    accessories: (src ? src.accessories ?? null : draft?.accessories ?? undefined) as Accessories | undefined,
    // The other people it was for ("Who drank this?").
    // The Aiden basket picked here (none: the brew's own, or its recipe's).
    aidenBasket: (copyOf?.aidenProgram ? basketOf(copyOf.waterG, copyOf.method) : null) as AidenBasket | null,
    // …and the profile it ran, once something in it is set here.
    aidenProgram: (copyOf?.aidenProgram ?? null) as AidenProfile | null,
    drinkers: (src?.drinkers ?? []).slice(1).map((d) => d.id) as number[],
    // false: made for the people in `drinkers`, not drunk by you (no rating, scales or tasting notes of yours).
    brewerDrank: src?.brewerDrank !== false,
    drinkerMl: Object.fromEntries((src?.drinkers ?? []).slice(1).map((d) => [d.id, d.drankMl ?? null])) as Record<number, number | null>,
    guests: src?.guests ?? 0,
    guestMl: src?.guestMl ?? null as number | null,
    drankMl: src?.drankMl ?? draft?.drankMl ?? null as number | null,
    tasteTags: src?.tasteTags ?? draft?.tasteTags ?? [] as string[],
    processTags: src?.processTags ?? draft?.processTags ?? [] as string[],
    roasterNoteScores: src?.roasterNoteScores ?? [] as RoasterNoteScore[],
    sliders: src?.sliders ?? Object.fromEntries((draft?.scales ?? []).map((x) => [x.id, x.stop])) as Record<string, number>,
    ...drinkValue(src ?? (draft?.drink || draft?.milkG != null || draft?.milkType ? draft : draftRecipe)),
    ...((resume?.f ?? {}) as {}),
  });
  // The brew's own method; a new log goes by its recipe, else its brewer (the drink fields are for espresso and moka).
  const vocab = useBrewVocab();
  // The same order as the server (`drinkValues`): the brew's method, its recipe's, its brewer's usual one. Unknown (no brewer
  // and no recipe left) keeps a recorded drink showing rather than dropping it.
  const pickedRecipe = recipes.find((r) => r.id === f.recipeId) ?? null;
  const aidenBrewers = useAidenBrewers();
  const knownBrewer = gear.find((g) => g.id === f.brewerId);
  // Still the duplicated brew's recipe and brewer: its method, steps and target time go with it.
  const likeCopy = copyOf && f.recipeId === copyOf.recipeId && f.brewerId === copyOf.brewerId ? copyOf : null;
  const logMethod = brew?.method ?? likeCopy?.method ?? pickedRecipe?.method ?? (knownBrewer ? methodOf({ method: null, brewerId: f.brewerId }, gear) : null);
  const held = useHeldRatio(f.doseG, f.waterG, (logMethod && vocab?.starts?.[logMethod as Method]?.ratio) || settings.defaultRatio);
  const [savedBrew, setSavedBrew] = useState<Brew | null>(brew);
  // An Aiden brew is set like the machine (owner's choice 2026-12-27): a basket, an amount on its dial, a ratio, and the profile it ran in place of the pours.
  const onAiden = knownBrewer?.profiles === AIDEN_PROFILES, aidenIsCold = onAiden && logMethod === "coldbrew", aidenHot = onAiden && !aidenIsCold;
  // The brew as last saved (this form can stay open after a save).
  const was = savedBrew ?? brew, itsWater = held.water ?? 0, sameBrewer = !!was && f.brewerId === was.brewerId;
  // A brew opened as it was logged keeps what it says; anything set here goes by the dial.
  const movedAmounts = !sameBrewer || held.water !== was.waterG || f.aidenBasket != null;
  const usualBasket = basketOf(itsWater, was?.method ?? pickedRecipe?.method);
  // The water decides: a brew logged as a batch (the Aiden's usual category) with 320 ml went in the single-serve basket.
  const itsBasket: AidenBasket = f.aidenBasket ?? (itsWater > 0 ? basketAt(itsWater, usualBasket, settings.aidenWater) : usualBasket);
  const itsMethod = aidenHot && (movedAmounts || itsBasket !== usualBasket) && (itsWater > 0 || f.aidenBasket) ? BASKET_METHOD[itsBasket] : null;
  // What the brew kept, else (older logs) what its pours say; a new log starts from its recipe's profile. Null = not recorded.
  const aidenStart = useMemo((): AidenProfile | null => {
    if (!aidenHot) return null;
    if (was && sameBrewer) return was.aidenProgram ?? (pulsesLogged(was.steps) != null && was.doseG && was.waterG ? profileFromRecipe({ name: was.recipeName || "Brew", doseG: was.doseG, waterG: was.waterG, tempC: was.tempC, steps: was.steps!, method: was.method }) : null);
    return pickedRecipe && pickedRecipe.brewerId === f.brewerId ? recipeAiden(pickedRecipe, settings.aidenWater) : null;
  }, [aidenHot, was, sameBrewer, pickedRecipe, f.brewerId, settings.aidenWater]);
  // The temperature logged is the one it ran at.
  const ran = !aidenHot ? null : f.aidenProgram ?? (aidenStart && programFor(aidenStart, itsBasket, { tempC: f.tempC != null && f.tempC >= AIDEN_LIMITS.temperature.min && f.tempC <= AIDEN_LIMITS.temperature.max ? f.tempC : null }));
  const itsRatio = ran?.ratio ?? (held.dose && itsWater ? aidenRatio(itsWater / held.dose) : AIDEN_START.ratio);
  const setProgram = (p: AidenProfile, k = itsBasket) => setF((x) => ({ ...x, aidenProgram: p, tempC: basketTemp(p, k) }));
  const setAidenAmounts = (dose: number | null, water: number, k: AidenBasket, ratio: number) => {
    if (water > 0) held.setBoth(dose, water);
    if (aidenIsCold) return;
    const other = k !== itsBasket;
    if (other || water !== itsWater) setF((x) => ({ ...x, aidenBasket: k, ...(other && (!was || x.filters?.length) ? { filters: undefined } : {}) }));
    if (ran && (other || ratio !== ran.ratio)) setProgram({ ...ran, ratio }, k);
  };
  const filterMethod = itsMethod ?? logMethod ?? null;
  const basketStart = useBasketStart(pickedRecipe?.basket, f.brewerId, onAiden ? (aidenHot ? itsBasket : null) : undefined);
  // On an Aiden the basket goes with the mode it ran in. A brew that never said which stays that way until one is picked.
  // One taken off the brewer since stays on a brew made with it, until another is picked or it moves to the other mode.
  const keptBasket = onAiden && was && sameBrewer && f.basket && !basketOn(knownBrewer?.baskets, f.basket) && itsBasket === basketAt(was.waterG ?? 0, basketOf(was.waterG ?? 0, was.method), settings.aidenWater);
  const basketNow = keptBasket ? f.basket! : f.basket === undefined || (onAiden && f.basket && (aidenIsCold || basketOn(knownBrewer?.baskets, f.basket)?.mode !== itsBasket)) ? basketStart.basket : f.basket;
  const pickBasket = (v: BasketUsed) => setF((x) => ({ ...x, basket: v, ...(x.filters !== undefined && otherBasketOnly(x.filters, myFilters, knownBrewer ?? null, null, v) ? { filters: undefined } : {}) }));
  const prepStart = usePrepStart(pickedRecipe?.puckPrep, f.brewerId, logMethod ?? filterMethod), prepNow = f.puckPrep === undefined ? prepStart.prep : f.puckPrep;
  const extrasStart = useAccessoryStart(pickedRecipe?.accessories, f.brewerId), extrasNow = f.accessories === undefined ? extrasStart.used : f.accessories;
  const filterStart = useFilterStart(pickedRecipe?.filters, f.brewerId, filterMethod, pickedRecipe?.method as Method | undefined, basketNow, pickedRecipe?.basket);
  const filtersNow = f.filters === undefined ? filterStart.filters : f.filters;
  const drinkShown = logMethod ? Boolean(vocab && asksDrink(logMethod, vocab)) : Boolean(f.drink || f.milkG != null || f.milkType);
  const waterLabel = filterMethod === "espresso" ? "Yield" : "Water";
  // "Steps as brewed": an edit keeps the brew's record (or offers its steps to correct); a new log takes its recipe's steps, scaled
  // to the water, until one is changed. The last pour follows the water (`withWater`).
  type Rec = { tl: Timeline; base: number | null; steps: Step[]; edited: boolean };
  const recipeOf = recipes.find((r) => r.id === f.recipeId) ?? null;
  const [rec, setRec] = useState<Rec | null>(() => resume?.rec ?? (brew?.steps?.length
    ? { tl: brew.timeline ?? plannedTimeline(brew.steps)!, base: baseWater(brew.timeline, brew.waterG), steps: brew.steps, edited: false } : null));
  const autoRec = useMemo((): Rec | null => {
    // A machine that brews by itself has no pours to correct.
    const from = likeCopy?.steps?.length ? { steps: likeCopy.steps, waterG: likeCopy.waterG, brewerId: likeCopy.brewerId } : recipeOf;
    if (brew || !from?.steps.length || held.water == null || gear.some((g) => g.id === (f.brewerId ?? from.brewerId) && g.type === "brewer" && (g.automatic || g.profiles))) return null;
    const steps = scaleSteps(from.steps, from.waterG, held.water);
    const tl = plannedTimeline(steps);
    return tl ? { tl, base: held.water, steps, edited: false } : null;
  }, [brew, likeCopy, recipeOf, held.water]);
  const record = brew || rec?.edited ? rec : autoRec;
  // The Aiden's pours are its profile's.
  const shownTl = record && !ran ? withWater(record.tl, held.water, record.base) : null;
  const sendTl = !shownTl ? brew?.timeline ?? null
    : brew?.timeline ? shownTl
    : differsFromPlan(shownTl) ? { ...shownTl, finishSec: f.totalTimeSec } : null;
  const form = { ...f, doseG: held.dose, waterG: held.water, timeline: sendTl, ...(!brew && record ? { steps: record.steps } : {}),
    // Undefined (an Aiden brew left as it was, or no profile to record) isn't sent.
    aidenProgram: undefined as AidenProfile | undefined, ...(ran && itsWater > 0 && (!sameBrewer || movedAmounts || f.aidenProgram) ? { aidenProgram: ran, tempC: basketTemp(ran, itsBasket), steps: aidenPours(ran, itsWater, itsBasket), timeline: null } : {}) };
  const blade = !f.preGround && byBlade(grinders.find((g) => g.id === f.grinderId), f);
  const { me } = useMe();
  // One id for this form's save, kept with it: saving again after a lost reply finds the brew already made.
  const op = useRef<{ id: string; at?: string }>(resume?.op ?? { id: newOpId() });
  useReportEdits(onEdit, { f: form, brewedOn, rec, op: op.current });
  const [savedForm, setSavedForm] = useState<string>(() => resume?.base ?? JSON.stringify(form));
  useKeepForReload(keep ? "brew-form" : null, brew?.id ?? null, { f: form, brewedOn, bagId, copyId: copyOf?.id, base: savedForm, rec, op: op.current });
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const changed = JSON.stringify(form) !== savedForm || brewedOn !== (savedBrew ? localDay(savedBrew.brewedAt) : today);
  const close = () => { if (!saving && (onEdit != null || confirmDiscard(changed))) onClose(); };
  // This is the brewer's full editor; someone else's brew opens Details & rating instead.
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setError(null);
    if (saving || uploadingPhoto) return;
    // A day the brew can't have been made isn't quietly swapped for today: say so and keep the form.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(brewedOn) || brewedOn > today) {
      setError("Brewed on must be today or an earlier day.");
      requestAnimationFrame(() => document.getElementById("bl-date")?.focus());
      return;
    }
    setSaving(true);
    // Another day: noon local time, so it stays on that day in every time zone view of the log.
    const moved = (brew ? brewedOn !== localDay(savedBrew?.brewedAt ?? brew.brewedAt) : brewedOn < today);
    const [y, m, d] = brewedOn.split("-").map(Number);
    const { photos, aidenBasket: _basket, ...fields } = form;
    const body = { ...fields, filters: filtersNow, basket: basketNow, puckPrep: prepPayload(prepNow), accessories: accessoriesPayload(extrasNow), ...(!brew || JSON.stringify(photos) !== JSON.stringify(savedBrew?.photos ?? []) ? { photos } : {}),
      recipeName: f.recipeName || null, coffee: f.coffee || null, notes: f.notes || null,
      ...(f.preGround ? { grinderId: null, grinderName: null, grindSetting: null, grindSecondary: null, grindTimeSec: null } : blade ? { grindSecondary: null } : { grindSize: null, grindTimeSec: null }),
      // Only the amounts changed here, so one that person has since put right in their own log isn't undone.
      drinkerMl: Object.fromEntries(Object.entries(pickKeys(f.drinkerMl, f.drinkers)).filter(([id, ml]) => ml !== ((savedBrew?.drinkers ?? []).slice(1).find((d) => d.id === Number(id))?.drankMl ?? null))),
      // The drink only where it's asked (a recipe's latte doesn't follow it onto a V60 brew).
      ...(vocab && !drinkShown ? { drink: null, milkG: null, milkType: null } : drinkPayload(drinkValue(f))),
      // A new log from a recipe records the recipe's method, so the server judges the drink as the form did.
      ...(itsMethod && (movedAmounts || f.aidenProgram) ? { method: itsMethod } : !brew && (likeCopy?.method ?? pickedRecipe?.method) ? { method: likeCopy?.method ?? pickedRecipe!.method } : {}),
      // A new brew keeps its recipe's target time; an edit keeps the brew's own (the server merges it).
      ...(!brew && (likeCopy ?? recipeOf)?.targetSec != null ? { targetSec: (likeCopy ?? recipeOf)!.targetSec } : {}),
      ...(moved ? { brewedAt: (brewedOn === today ? new Date() : new Date(y, m - 1, d, 12)).toISOString() } : {}) };
    try {
      let saved: Brew;
      if (brew) saved = await api.put<Brew>(`/api/brews/${brew.id}`, body);
      else {
        // The time this form was first saved, kept for a second try.
        const full = { brewedAt: (op.current.at ??= new Date().toISOString()), ...body };
        const uid = me.user?.id ?? 1;
        try { saved = await sendBrew(full, op.current.id, uid); }
        catch (e) {
          const kept = keepForLater(e, uid, op.current.id, full);
          if (!kept) throw e;
          toast(kept);
          onSaved?.(); onClose();
          return;
        }
      }
      await reload(["brews", "bags", "water"]);
      toast("Brew saved");
      if (brew && !onSaved) { setSavedBrew(saved); setSavedForm(JSON.stringify(form)); }
      else { onSaved?.(); onClose(); }
    } catch (e: any) {
      setError(e.message);
    } finally { setSaving(false); }
  };
  const deleting = useDelete();
  const del = async () => {
    if (brew && await deleting.brew(brew)) onClose();
  };
  return (
    <FullScreen title={brew ? "Edit brew" : copyOf ? "Duplicate brew" : "Log a brew"} onClose={close}
      footer={<div className="row">{brew && <button className="danger" onClick={del}>Delete</button>}<button onClick={close}>{brew ? "Close" : "Cancel"}</button><button className="primary grow" onClick={save} disabled={saving || uploadingPhoto || (!f.brewerDrank && !f.drinkers.length && !f.guests)}>{saving ? "Saving…" : "Save brew"}</button></div>}>
      <div className="stack form grouped" data-testid="brew-form">
        <>
        {(draft || aiEdit) && <AiDraftNote onDiscard={onDiscard} text={aiEdit ? AI_EDIT_NOTE : "AI-generated draft. Check the details before saving."} warnings={warnings} changes={aiEdit ? changes : undefined} />}
        <div className="group">
        <Field label="Brewed on" htmlFor="bl-date"><DateInput always id="bl-date" value={brewedOn} max={today} onChange={(v) => setBrewedOn(v || savedDay || today)} /></Field>
          <Field label="Recipe" htmlFor="bl-recipe">
            <select id="bl-recipe" value={f.recipeId ?? ""} onChange={(e) => {
              const r = recipes.find((x) => x.id === Number(e.target.value));
              // On an Aiden the recipe is what the machine was set to, so its amounts come with it.
              const fresh = !!r && !brew && brewers.some((b) => b.id === r.brewerId && b.profiles === AIDEN_PROFILES);
              if (r) held.setBoth(fresh ? r.doseG : held.dose ?? r.doseG, fresh ? r.waterG : held.water ?? r.waterG);
              setF((x) => r ? { ...x, ...(!brew || r.brewerId !== x.brewerId ? { aidenBasket: null, aidenProgram: null } : {}), ...(fresh ? { tempC: null } : {}), recipeId: r.id, recipeName: r.name, brewerId: r.brewerId, brewerName: r.brewerName, tempC: x.tempC ?? r.tempC, grinderId: x.grinderId ?? r.grinderId, grindSetting: x.grindSetting ?? r.grindSetting, ...recipeBeans(x, r, recipes.find((y) => y.id === x.recipeId)), ...(!recipeBeans(x, r, recipes.find((y) => y.id === x.recipeId)).preGround && !x.grinderId && byBlade(grinders.find((g) => g.id === r.grinderId), r) ? bladeValue(r) : {}), ...(sameDrink(drinkValue(x), drinkValue(recipes.find((y) => y.id === x.recipeId))) ? drinkValue(r) : {}), grindSecondary: x.grindSecondary || ((!x.grinderId || x.grinderId === r.grinderId) ? r.grindSecondary ?? "" : ""), waterId: x.waterId ?? r.waterId } : { ...x, recipeId: null });
            }}>
              <option value="">{f.recipeName && !f.recipeId ? f.recipeName : "None"}</option>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label="Brewer" htmlFor="bl-brewer">
            <select id="bl-brewer" value={f.brewerId ?? ""} onChange={(e) => { const id = e.target.value || null; setF((x) => ({ ...x, brewerId: id, basket: brew && id === brew.brewerId ? brew.basket ?? null : undefined, aidenBasket: null, aidenProgram: null })); }}>
              <option value="">{f.brewerName && !f.brewerId ? f.brewerName : "None"}</option>
              {offered(brewers, f.brewerId, brew?.brewerId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        {!onAiden && <BasketSelect id="bl-basket" value={basketNow} onChange={pickBasket} brewerId={f.brewerId} />}
        {aidenHot && <AidenBasketPick recipe={{ waterG: itsWater, ratio: itsRatio, basket: itsBasket }} onChange={setAidenAmounts} idPrefix="bl" brewerId={f.brewerId} used={basketNow} onBasket={pickBasket} />}
        </div>
        <FilterSelect id="bl-filter" value={filtersNow} onChange={(v) => set("filters", v)} brewerId={f.brewerId} basket={basketNow} method={filterMethod} whenNone note={aidenHot && otherBasketOnly(filtersNow, myFilters, knownBrewer ?? null, filterMethod as Method | null) ? `This goes in the ${BASKETS[itsBasket === "ss" ? "batch" : "ss"].toLowerCase()} basket.` : brew ? null : filterNote(filtersNow, filterStart, pickedRecipe?.filters)} />
        <div className="group">
          <CoffeeField idPrefix="bl" keepName inventoryId={f.inventoryId} coffee={f.coffee} bags={bags} onChange={(v) => setF((x) => ({
            ...x, ...v,
            // Another bag says whether it's ground; back on the brew's own bag, what the brew recorded.
            ...(v.inventoryId === x.inventoryId || v.inventoryId == null ? {} : groundValue(brew && v.inventoryId === brew.inventoryId ? brew : bags.find((b) => b.id === v.inventoryId))),
            roasterNoteScores: v.inventoryId === x.inventoryId ? x.roasterNoteScores : [],
          }))} />
          <GroundFields idPrefix="bl" bag={bags.find((b) => b.id === f.inventoryId)} value={groundValue(f)} method={itsMethod ?? logMethod} onChange={(v) => setF((x) => ({ ...x, ...beansChange(v, groundValue(x), groundValue(brew && x.inventoryId === brew.inventoryId ? brew : bags.find((b) => b.id === x.inventoryId))) }))} />
          <WaterSelect id="bl-waterrec" value={f.waterId} onChange={(id) => setF((x) => ({ ...x, waterId: id, waterName: id == null ? null : x.waterName }))} keptName={f.waterName} />
        </div>
        {!f.preGround && <div className="group">
          <Field label="Grinder" htmlFor="bl-grinder">
            <select id="bl-grinder" value={f.grinderId ?? ""} onChange={(e) => { const id = e.target.value || null, was = blade, now = isBlade(grinders.find((g) => g.id === id));
              // A size and time are for a blade grinder, a number for a dial: neither carries over to the other kind.
              // The number belongs to its grinder: this brew's own again on the one it was logged with, else a new brew's recipe on this one, else empty.
              const own = brew && id === brew.grinderId, its = !brew && !now ? recipes.find((r) => r.id === f.recipeId) : null;
              setF((x) => ({ ...x, grinderId: id, grindSecondary: own ? brew.grindSecondary ?? "" : "", ...bladeValue(own ? brew : null), grindSetting: own ? brew.grindSetting ?? null : its && id ? grindFor(its, id, grinders, gear).setting : null })); }}>
              <option value="">{f.grinderName && !f.grinderId ? f.grinderName : "None"}</option>
              {offered(grinders, f.grinderId, brew?.grinderId).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          {blade ? <BladeFields idPrefix="bl" value={bladeValue(f)} onChange={(v) => setF((x) => ({ ...x, ...v }))} grinderId={f.grinderId} method={itsMethod ?? brew?.method ?? pickedRecipe?.method ?? null} doseG={held.dose} />
          : <Field label={`Grind setting${grinders.find((g) => g.id === f.grinderId)?.units ? ` (${grinders.find((g) => g.id === f.grinderId)!.units})` : ""}`} htmlFor="bl-grind">
            <GrindInput id="bl-grind" grinder={grinders.find((g) => g.id === f.grinderId)} value={f.grindSetting} onChange={(n) => set("grindSetting", n)} />
          </Field>}
        {!blade && (grinders.find((g) => g.id === f.grinderId)?.grindRanges?.secondaryLabel || f.grindSecondary) && <Field label={`${grinders.find((g) => g.id === f.grinderId)?.grindRanges?.secondaryLabel || "Secondary grind setting"} (optional)`} htmlFor="bl-grind-secondary" hint="This separate adjustment is not included in conversions."><input id="bl-grind-secondary" maxLength={100} value={f.grindSecondary} onChange={(e) => set("grindSecondary", e.target.value)} /></Field>}
        </div>}
        <div className="group">
          {onAiden ? <AidenAmountFields recipe={{ waterG: itsWater, doseG: held.dose, ratio: itsRatio, basket: itsBasket }} cold={aidenIsCold} weighed past idPrefix="bl" brewerId={f.brewerId} used={basketNow} onChange={setAidenAmounts} />
            : <RatioFields held={held} idPrefix="bl" method={filterMethod} waterLabel={waterLabel} />}
          <BasketNote basket={basketNow} doseG={held.dose} />
        {!ran && <Field label="Water temperature" htmlFor="bl-temp"><TempInput id="bl-temp" value={f.tempC} onChange={(n) => set("tempC", n)} /></Field>}
        <Field label="Total time" htmlFor="bl-time"><TimeInput id="bl-time" value={f.totalTimeSec} onChange={(n) => set("totalTimeSec", n)} min={0} max={limits?.totalTimeSec.max} />{(() => { const t = brew ? brew.targetSec : (likeCopy ?? recipeOf)?.targetSec; return t != null && f.totalTimeSec != null ? <span className="muted small hint" data-testid="bl-target">{targetWords(f.totalTimeSec, t, settings.targetMarginPct)}</span> : null; })()}</Field>
        </div>
        {ran ? <AidenProgramFields key={`${f.brewerId}-${brew ? "" : f.recipeId}-${itsBasket}`} logged p={ran} onChange={(p) => setProgram(p)} waterG={itsWater} basket={itsBasket} idPrefix="bl" />
          : aidenHot && <div className="group"><div className="field"><span className="label">Aiden profile</span>
            <button type="button" className="link" data-testid="bl-aiden-add" onClick={() => setProgram({ ...(pickedRecipe?.brewerId === f.brewerId && recipeAiden(pickedRecipe!, settings.aidenWater) || { ...AIDEN_START, title: aidenTitle(f.recipeName || "Brew") }), ratio: itsRatio })}>Add what it ran</button></div></div>}
        <DrinkFields idPrefix="bl" method={logMethod} shown={drinkShown} value={drinkValue(f)} onChange={(d) => setF((x) => ({ ...x, ...d }))} />
        <AccessoryFields idPrefix="bl" value={extrasNow} onChange={(v) => set("accessories", v)} />
        <PrepFields idPrefix="bl" method={logMethod ?? filterMethod} value={prepNow} onChange={(v) => set("puckPrep", v)} />
        {shownTl && record && (
          <StepRecordFields idPrefix="bl" steps={record.steps} timeline={shownTl} entered={!!record.tl.entered} waterLocked={held.lock === "water"}
            onStart={(i, sec) => setRec({ ...record, tl: setStepStart(record.tl, i, sec), edited: true })}
            onGrams={(i, g) => { const r = setStepGrams(shownTl, i, g, held.water); setRec({ ...record, tl: r.timeline, edited: true }); if (r.water !== held.water && r.water != null) held.setWaterTyped(r.water); }} />
        )}
        <WhoDrank value={f.drinkers} onChange={(ids) => set("drinkers", ids)} self={f.brewerDrank} onSelf={(v) => set("brewerDrank", v)} guests={f.guests} onGuests={(n) => setF((x) => ({ ...x, guests: n, guestMl: n ? x.guestMl : null }))} />
        <DrankAmounts idPrefix="bl" brew={{ waterG: held.water, doseG: held.dose, method: logMethod }} self={f.brewerDrank} mine={f.drankMl} onMine={(v) => set("drankMl", v)}
          drinkers={f.drinkers} theirs={f.drinkerMl} onTheirs={(v) => set("drinkerMl", v)} guests={f.guests} guestMl={f.guestMl} onGuestMl={(v) => set("guestMl", v)} />
        </>
        <div className="group">
        {f.brewerDrank && <Field label={f.drinkers.length ? "Your rating" : "Rating"}><Stars value={f.rating} onChange={(n) => set("rating", n)} /></Field>}
        {f.brewerDrank && <>
          <SliderFields idPrefix="bl" value={f.sliders} onChange={(v) => set("sliders", v)} />
          <RoasterNoteFields
            notes={(savedBrew?.inventoryId === f.inventoryId ? savedBrew.roasterNotes : null) ?? bags.find((x) => x.id === f.inventoryId)?.tastingNotes ?? []}
            scores={f.roasterNoteScores} onChange={(v) => set("roasterNoteScores", v)} />
        </>}
        <BrewTagFields idPrefix="bl" taste={f.tasteTags} onTaste={(t) => set("tasteTags", t)} process={f.processTags} onProcess={(t) => set("processTags", t)}
          bagNotes={bags.find((x) => x.id === f.inventoryId)?.tastingNotes ?? []} showTaste={f.brewerDrank} />
        <Field label={f.drinkers.length ? "Your notes" : "Notes"} htmlFor="bl-notes"><textarea id="bl-notes" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        </div>
        <BrewPhotoFields id="bl-photos" photos={f.photos} onChange={(photos) => set("photos", photos)} onProcessing={setUploadingPhoto} disabled={saving || uploadingPhoto} />
        {savedBrew && <AdviceCard brew={savedBrew} offerAsk={settings.brewAdvice.enabled} unsaved={changed || saving} />}
        <ErrorBox error={error} />
      </div>
      {looksAtAiden(pickedRecipe, aidenBrewers) && <AidenKeepCheck recipe={pickedRecipe} onTake={(r) => {
        // A new log starts from the recipe; a brew keeps what it says.
        if (brew || copyOf || draft) return;
        if (!held.dose || !held.water || Math.abs(r.waterG / r.doseG - held.water / held.dose) > 0.05) held.setBoth(r.doseG, r.waterG);
        setF((x) => ({ ...x, recipeName: r.name, tempC: null, aidenBasket: null, aidenProgram: null }));
      }} />}
    </FullScreen>
  );
}
