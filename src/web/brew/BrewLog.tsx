import { useCallback, useEffect, useMemo, useState } from "react";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { useMe, WhoDrank } from "../Auth";
import { api, type Brew } from "../api";
import { useData, Field, FullScreen, ErrorBox, NumInput, WaterInput, Stars, fmtDate, fmtTime, fmtRating, useAction, SearchInput, useTemp, TempInput, confirmDiscard } from "../ui";
import { BREW_DATES, BREW_FACETS, brewMatchesQuery, filterBrews, withBags, type FilterBag } from "../../shared/brewfilter";
import { NO_FILTERS, type Filters } from "../../shared/filters";
import { ActiveFilters, FilterButton, FilterSheet } from "../filters";
import { ScaleDialog, StepList, planFromBrew, type BrewPlan } from "./ScaleDialog";
import { fmtRatio, ratioOf, scaleSteps, RATIO_TOGGLES } from "../../shared/brew";
import { useHeldRatio } from "./RatioCalculator";
import { grindLabel } from "../grindui";
import { METHOD_LABELS } from "../../shared/grind";
import { WaterSelect } from "./Water";
import { dayKey } from "../../shared/insights";
import { localDay } from "../../shared/filters";
import { CoffeeField } from "./CoffeeField";
import { AiDraftNote, AI_EDIT_NOTE, useReportEdits, type DraftProps } from "./AiDraft";
import { AdviceCard, BrewTagFields } from "./Advice";

export function BrewLog() {
  const { brews: myBrews, recipes, bags, gear, loaded, settings } = useData();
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
  const temp = useTemp();
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  const [editing, setEditing] = useState<Brew | "new" | null>(null);
  const [viewing, setViewing] = useState<Brew | null>(null);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sheet, setSheet] = useState(false);
  const [q, setQ] = useState("");
  useAction("log-brew", () => setEditing("new"));

  const bagMap = useMemo(() => new Map(bags.map((b) => [b.id, b as FilterBag])), [bags]);
  const bagOf = useCallback((b: Brew) => (b.inventoryId != null ? bagMap.get(b.inventoryId) ?? null : null), [bagMap]);
  const items = useMemo(() => withBags(brews, bagMap), [brews, bagMap]);
  const shown = useMemo(() => filterBrews(items, filters, q), [items, filters, q]);
  const nOn = Object.values(filters.picked).some((v) => v?.length) || Object.values(filters.dates).some((r) => r?.from || r?.to);
  // The comparisons below narrow to a single picked recipe / coffee, when exactly one is picked.
  const only = (id: string) => (filters.picked[id]?.length === 1 ? filters.picked[id]![0] : "");
  const recipe = only("recipe");
  const coffee = only("coffee");
  const stats = useMemo(() => {
    const rated = shown.filter((b) => b.rating != null);
    const avg = rated.length ? rated.reduce((a, b) => a + (b.rating ?? 0), 0) / rated.length : null;
    const grams = shown.reduce((a, b) => a + (b.doseG || 0) * (b.share ?? 1), 0); // a shared brew: your share
    return { n: shown.length, avg, grams };
  }, [shown]);
  // Average rating per coffee (for the filtered recipe, if any) — which beans worked best.
  const byCoffee = useMemo(() => {
    const m = new Map<string, { n: number; sum: number }>();
    for (const b of brews) {
      if (!b.coffee || b.rating == null || (recipe && b.recipeName !== recipe)) continue;
      const e = m.get(b.coffee) ?? { n: 0, sum: 0 };
      e.n++;
      e.sum += b.rating;
      m.set(b.coffee, e);
    }
    return [...m.entries()].map(([c, e]) => ({ coffee: c, n: e.n, avg: e.sum / e.n })).sort((a, b) => b.avg - a.avg).slice(0, 5);
  }, [brews, recipe]);
  // The same for waters (for the filtered recipe and coffee, if any) — which water suits them best.
  const byWater = useMemo(() => {
    const m = new Map<string, { n: number; sum: number }>();
    for (const b of brews) {
      if (!b.waterName || b.rating == null || (recipe && b.recipeName !== recipe) || (coffee && (bagOf(b)?.name ?? b.coffee) !== coffee)) continue;
      const e = m.get(b.waterName) ?? { n: 0, sum: 0 };
      e.n++;
      e.sum += b.rating;
      m.set(b.waterName, e);
    }
    return [...m.entries()].map(([w, e]) => ({ water: w, n: e.n, avg: e.sum / e.n })).sort((a, b) => b.avg - a.avg);
  }, [brews, recipe, coffee, bagOf]);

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
  return (
    <div className="stack">
      <div className="toolbar">
        <SearchInput placeholder="Search brews" label="Search brews" value={q} onChange={setQ}
          action={<FilterButton filters={filters} onClick={() => setSheet(true)} />} />
        {others.length > 0 && (
          <select className="pill-select" aria-label="Whose brew log" value={who} onChange={(e) => setWho(e.target.value)} data-testid="log-who">
            <option value="me">My log</option>
            {others.map((u) => <option key={u.id} value={String(u.id)}>{u.name}'s log</option>)}
          </select>
        )}
      </div>
      <ActiveFilters facets={BREW_FACETS} dates={BREW_DATES} filters={filters} onChange={setFilters} />
      {!loaded && <p className="muted">Loading…</p>}
      {loaded && brews.length === 0 && <p className="muted">No brews logged yet.</p>}
      {brews.length > 0 && shown.length === 0 && <p className="muted" data-testid="no-matches">No brews match{nOn ? " these filters" : ""}{q.trim() ? ` and “${q.trim()}”` : ""}.</p>}
      {brews.length > 0 && (
        <div className="stats" data-testid="brew-stats">
          <span><strong>{stats.n}</strong> brew{stats.n === 1 ? "" : "s"}</span>
          {stats.avg != null && <span>avg <strong>{stats.avg.toFixed(1)}</strong>★</span>}
          <span><strong>{Math.round(stats.grams)}</strong> g coffee</span>
        </div>
      )}
      {byCoffee.length > 1 && !filters.picked.coffee?.length && (
        <details className="card small">
          <summary>Best-rated coffees{recipe ? ` for ${recipe}` : ""}</summary>
          <ol className="small">{byCoffee.map((c) => <li key={c.coffee}>{c.coffee} — {c.avg.toFixed(1)}★ ({c.n})</li>)}</ol>
        </details>
      )}
      {byWater.length > 1 && !filters.picked.water?.length && (
        <details className="card small" data-testid="water-compare">
          <summary>Waters compared{[recipe, coffee].filter(Boolean).length ? ` for ${[recipe, coffee].filter(Boolean).join(" · ")}` : ""}</summary>
          <ol className="small">{byWater.map((w) => <li key={w.water}>{w.water} — {w.avg.toFixed(1)}★ ({w.n})</li>)}</ol>
        </details>
      )}
      <ul className="log">
        {shown.map((b) => {
          const bag = bags.find((x) => x.id === b.inventoryId);
          return (
            <li key={b.id} className="card" data-testid={`brew-${b.id}`}>
              <header>
                <h3>{b.recipeName ?? "Brew"}</h3>
                <span className="muted small">{fmtDate(b.brewedAt)}</span>
              </header>
              <div className="small">
                {/* What's recorded, without placeholders for what isn't. */}
                {[b.brewerName, `${b.doseG} g / ${b.waterG} g (${fmtRatio(ratioOf(b.doseG, b.waterG))})`, b.tempC != null ? temp.fmt(b.tempC) : null].filter(Boolean).join(" · ")}
                {grindLabel(b, gear) !== "—" && <> · <span data-testid="brew-grind">{grindLabel(b, gear)}</span></>}
                {b.totalTimeSec != null ? ` · ${fmtTime(b.totalTimeSec)}` : ""}
              </div>
              {(b.brewedBy || (b.drinkers?.length ?? 0) > 1) && (
                <div className="small brew-people" data-testid="brew-people">
                  {peopleLine(b, me.user?.id)}
                </div>
              )}
              {b.coffee && <div className="small" data-testid="brew-coffee">Coffee: {b.coffee}{bag ? " (from Stash)" : ""}</div>}
              {b.waterName && <div className="small" data-testid="brew-water">Water: {b.waterName}</div>}
              {b.rating != null && <Stars value={b.rating} />}
              {(b.tasteTags?.length || b.processTags?.length) ? (
                <div className="small muted" data-testid="brew-tags">
                  {[b.tasteTags?.length ? `Tasted: ${b.tasteTags.join(", ")}` : null, b.processTags?.length ? `Went: ${b.processTags.join(", ")}` : null].filter(Boolean).join(" · ")}
                </div>
              ) : null}
              {b.notes && <p className="small">{b.notes}</p>}
              <div className="row wrap">
                <button className="primary" onClick={() => rebrew(b)}>Re-brew</button>
                {/* Someone else's brew for you: its details and your rating on one screen. Yours: Details, then Edit. */}
                {/* The same Details & rating page for everyone who drank it; the brewer can also edit the brew itself. */}
                <button onClick={() => setViewing(b)} data-testid="brew-details-open">{viewingOther ? "Details" : "Details & rating"}</button>
                {!viewingOther && b.mine !== false && <button onClick={() => setEditing(b)}>Edit</button>}
              </div>
            </li>
          );
        })}
      </ul>
      {sheet && <FilterSheet title="Filter brews" items={items} facets={BREW_FACETS} dates={BREW_DATES} filters={filters} onChange={setFilters} onClose={() => setSheet(false)}
        query={(b) => brewMatchesQuery(b, q)} noun={["brew", "brews"]} />}
      {brewing && <ScaleDialog plan={brewing} onClose={() => setBrewing(null)} />}
      {editing && <BrewForm brew={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {viewing && <BrewDetails brew={viewing} whose={viewingOther ? others.find((u) => String(u.id) === who)?.name ?? null : null}
        selfId={viewingOther ? Number(who) : me.user?.id}
        onSaved={setViewing}
        onClose={() => setViewing(null)} onRebrew={() => { const b = viewing; setViewing(null); rebrew(b); }}
        onEdit={viewingOther || viewing.mine === false ? undefined : () => { const b = viewing; setViewing(null); setEditing(b); }} />}
    </div>
  );
}

/** "Alex made it for you and Jo" / "For you and Sam": who a shared brew was for. */
function peopleLine(b: Brew, myId: number | undefined) {
  const names = (b.drinkers ?? []).slice(1).map((d) => (d.id === myId ? "you" : d.name));
  const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  return b.brewedBy ? `${b.brewedBy} made it for ${list(names)}` : `For you and ${list(names)}`;
}

/** Everything recorded about a brew, read-only: the details grid and its pour steps. */
const WIDE_FACTS = new Set(["Coffee", "Grind", "Water recipe"]);

function BrewFacts({ brew: b, stepsOpen = false }: { brew: Brew; stepsOpen?: boolean }) {
  const { gear, bags } = useData();
  const temp = useTemp();
  const bag = bags.find((x) => x.id === b.inventoryId);
  const grind = grindLabel(b, gear);
  const facts: [string, string | null][] = [
    ["Brewer", b.brewerName],
    ["Grind category", b.method ? METHOD_LABELS[b.method] : null],
    ["Coffee", bag ? `${bag.name}${bag.roaster ? ` · ${bag.roaster}` : ""}` : b.coffee],
    ["Dose", `${b.doseG} g`],
    [gear.find((g) => g.id === b.brewerId)?.defaultMethod === "espresso" || b.method === "espresso" ? "Yield" : "Water", `${b.waterG} g`],
    ["Ratio", fmtRatio(ratioOf(b.doseG, b.waterG))],
    ["Temp", b.tempC != null ? temp.fmt(b.tempC) : null],
    ["Grind", grind !== "—" ? grind : null],
    ["Time", b.totalTimeSec != null ? fmtTime(b.totalTimeSec) : null],
    ["Water recipe", b.waterName],
  ];
  return (
    <>
      <dl className="facts brew-facts" data-testid="brew-facts">
        {/* Names (coffee, grinder, water) get two columns so they don't wrap a word per line. */}
        {facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className={WIDE_FACTS.has(k) ? "wide" : undefined}><dt>{k}</dt><dd>{v}</dd></div>)}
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
function BrewDetails({ brew: b, whose, selfId, onClose, onEdit, onRebrew, onSaved }: {
  brew: Brew; whose: string | null; selfId: number | undefined; onClose: () => void; onEdit?: () => void; onRebrew: () => void; onSaved: (brew: Brew) => void;
}) {
  const canAsk = useAssistantAvailable();
  const { me } = useMe();
  const { reload, act } = useData();
  const readOnly = Boolean(whose);
  const theirs = b.mine === false && !readOnly;
  const [rating, setRating] = useState<number | null>(b.rating);
  const [notes, setNotes] = useState(b.notes ?? "");
  const [taste, setTaste] = useState<string[]>(b.tasteTags ?? []);
  const [process, setProcess] = useState<string[]>(b.processTags ?? []);
  const own = !readOnly && b.mine !== false;
  const { settings, bags } = useData();
  const same = (a: string[], c: string[] | undefined) => JSON.stringify(a) === JSON.stringify(c ?? []);
  const changed = rating !== b.rating || notes !== (b.notes ?? "") || !same(taste, b.tasteTags) || (own && !same(process, b.processTags));
  const close = () => { if (confirmDiscard(changed)) onClose(); };
  // The rating here is the log owner's (yours, or theirs when viewing their log); list everyone else's.
  const others = (b.drinkers ?? []).filter((d) => d.id !== selfId);
  const save = () => act(async () => {
    const saved = await api.put<Brew>(`/api/brews/${b.id}`, { rating, notes: notes.trim() || null, tasteTags: taste, ...(own ? { processTags: process } : {}) });
    await reload(["brews"]);
    setRating((current) => current === rating ? saved.rating : current);
    setNotes((current) => current === notes ? saved.notes ?? "" : current);
    setTaste((current) => same(current, taste) ? saved.tasteTags ?? [] : current);
    if (own) setProcess((current) => same(current, process) ? saved.processTags ?? [] : current);
    onSaved(saved);
  }, "Saved");
  const remove = () => {
    if (!confirm(`Take this brew out of your log? It stays in ${b.brewedBy ?? "their"}'s.`)) return;
    act(async () => { await api.del(`/api/brews/${b.id}`); await reload(["brews", "bags"]); onClose(); }, "Removed from your log");
  };
  return (
    <FullScreen title={b.recipeName ?? "Brew"} onClose={close}
      footer={readOnly ? <div className="row"><button className="primary grow" onClick={onRebrew}>Re-brew</button></div>
        : <div className="row">
          {onEdit ? <button onClick={() => { if (confirmDiscard(changed)) onEdit(); }} data-testid="edit-brew">Edit brew</button> : <button onClick={() => { if (confirmDiscard(changed)) onRebrew(); }}>Re-brew</button>}
          <button className="primary grow" onClick={save} disabled={!changed} data-testid="save-rating">Save my rating</button>
        </div>}>
      <div className="stack" data-testid="brew-details">
        <p className="muted small">
          {fmtDate(b.brewedAt)}
          {b.brewedBy ? ` · ${b.brewedBy} made this brew${(b.drinkers?.length ?? 0) > 2 ? ` for ${b.drinkers!.slice(1).map((d) => (d.id === me.user?.id ? "you" : d.name)).join(", ")}` : " for you"}` : (b.drinkers?.length ?? 0) > 1 ? ` · ${peopleLine(b, me.user?.id)}` : ""}
        </p>
        <BrewFacts brew={b} />
        {/* Only brews in your own log (yours, or made for you): the assistant can't see another person's log. */}
        {canAsk && !readOnly && <button type="button" className="link small" style={{ alignSelf: "flex-start" }} data-testid="ask-brew" onClick={() => askAssistant({ kind: "brew", id: b.id, label: b.brewedBy ? `the brew ${b.brewedBy} made you on ${fmtDate(b.brewedAt)}` : `your brew of ${fmtDate(b.brewedAt)}` })}>Ask the assistant about this brew</button>}
        {readOnly ? (
          <section className="stack tight">
            <h3 className="small">{whose}'s rating</h3>
            {b.rating != null ? <Stars value={b.rating} /> : <p className="muted small">Not rated</p>}
            {b.tasteTags?.length > 0 && <p className="small">Tasted: {b.tasteTags.join(", ")}</p>}
            {b.processTags?.length > 0 && <p className="small">Went: {b.processTags.join(", ")}</p>}
            {b.notes && <p className="small">{b.notes}</p>}
          </section>
        ) : (
          <>
            <Field label="Your rating"><Stars value={rating} onChange={setRating} /></Field>
            <BrewTagFields idPrefix="bd" taste={taste} onTaste={setTaste} process={process} onProcess={own ? setProcess : undefined}
              bagNotes={bags.find((x) => x.id === b.inventoryId)?.tastingNotes ?? []} />
            {theirs && b.processTags?.length > 0 && <p className="small" data-testid="their-process">How it went ({b.brewedBy}): {b.processTags.join(", ")}</p>}
            <Field label="Your notes" htmlFor="bd-notes"><textarea id="bd-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            {theirs && <p className="hint">{b.brewedBy} made this brew, so only your rating, tags and notes are yours to change.</p>}
          </>
        )}
        {others.length > 0 && (
          <section className="stack tight drank-it" data-testid="brew-household">
            <h3 className="small">Also drank it</h3>
            <ul className="plain small">
              {others.map((d) => <li key={d.id}><strong>{d.name}</strong>{d.rating != null ? ` · ${fmtRating(d.rating)}★` : " · not rated yet"}{d.tasteTags?.length ? ` · ${d.tasteTags.join(", ")}` : ""}</li>)}
            </ul>
          </section>
        )}
        {own && <AdviceCard brew={b} offerAsk={settings.brewAdvice.enabled} unsaved={changed} />}
        {theirs && <button type="button" className="link danger small" onClick={remove} data-testid="remove-from-log">Remove from my log</button>}
      </div>
    </FullScreen>
  );
}

export type AssistantBrewDraft = { coffee: string | null; inventoryId: number | null; recipeId: number | null; brewedOn: string | null; brewerId: string | null; grinderId: string | null; doseG: number | null; waterG: number | null; tempC: number | null; grindSetting: number | null; rating: number | null; tasteTags: string[]; processTags: string[]; notes: string | null; totalTimeSec: number | null };
export function BrewForm({ brew, onClose, draft, onSaved, resume, onEdit, warnings, aiEdit, changes, onDiscard }: { brew: Brew | null; onClose: () => void; draft?: AssistantBrewDraft; onSaved?: () => void } & DraftProps) {
  const { limits, gear, bags, recipes, reload, toast, act, settings } = useData();
  const temp = useTemp();
  const grinders = gear.filter((g) => g.type === "grinder");
  const brewers = gear.filter((g) => g.type === "brewer");
  const draftRecipe = draft?.recipeId != null ? recipes.find((r) => r.id === draft.recipeId) ?? null : null;
  const today = dayKey(new Date());
  // A new log is dated today unless you pick another day; an edit keeps its time unless you change the day.
  const savedDay = brew ? localDay(brew.brewedAt) : null;
  const [brewedOn, setBrewedOn] = useState(() => resume?.brewedOn ?? savedDay ?? (draft?.brewedOn && draft.brewedOn <= today ? draft.brewedOn : today));
  const [f, setF] = useState({
    recipeId: brew?.recipeId ?? draftRecipe?.id ?? null as number | null,
    recipeName: brew?.recipeName ?? draftRecipe?.name ?? "",
    brewerId: brew?.brewerId ?? draft?.brewerId ?? draftRecipe?.brewerId ?? null as string | null,
    brewerName: brew?.brewerName ?? null as string | null,
    coffee: brew?.coffee ?? draft?.coffee ?? "",
    doseG: brew?.doseG ?? draft?.doseG ?? null as number | null,
    waterG: brew?.waterG ?? draft?.waterG ?? null as number | null,
    tempC: brew?.tempC ?? draft?.tempC ?? null as number | null,
    grinderId: brew?.grinderId ?? draft?.grinderId ?? null as string | null,
    grinderName: brew?.grinderName ?? null as string | null,
    grindSetting: brew?.grindSetting ?? draft?.grindSetting ?? null as number | null,
    grindSecondary: brew?.grindSecondary ?? "",
    inventoryId: brew?.inventoryId ?? draft?.inventoryId ?? null as number | null,
    rating: brew?.rating ?? draft?.rating ?? null as number | null,
    notes: brew?.notes ?? draft?.notes ?? "",
    totalTimeSec: brew?.totalTimeSec ?? draft?.totalTimeSec ?? null as number | null,
    waterId: brew?.waterId ?? null as number | null,
    waterName: brew?.waterName ?? null as string | null,
    // The other people it was for ("Who drank this?").
    drinkers: (brew?.drinkers ?? []).slice(1).map((d) => d.id) as number[],
    tasteTags: brew?.tasteTags ?? draft?.tasteTags ?? [] as string[],
    processTags: brew?.processTags ?? draft?.processTags ?? [] as string[],
    ...((resume?.f ?? {}) as {}),
  });
  const held = useHeldRatio(f.doseG, f.waterG, settings.defaultRatio);
  const waterLabel = gear.find((g) => g.id === f.brewerId)?.defaultMethod === "espresso" ? "yield" : "water";
  const form = { ...f, doseG: held.dose, waterG: held.water };
  useReportEdits(onEdit, { f: form, brewedOn });
  const [savedBrew, setSavedBrew] = useState<Brew | null>(brew);
  const [savedForm, setSavedForm] = useState(() => JSON.stringify(form));
  const [saving, setSaving] = useState(false);
  const changed = JSON.stringify(form) !== savedForm || brewedOn !== (savedBrew ? localDay(savedBrew.brewedAt) : today);
  const close = () => { if (!saving && (onEdit != null || confirmDiscard(changed))) onClose(); };
  // This is the brewer's full editor; someone else's brew opens Details & rating instead.
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setError(null);
    if (saving) return;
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
    const body = { ...form, recipeName: f.recipeName || null, coffee: f.coffee || null, notes: f.notes || null,
      ...(moved ? { brewedAt: (brewedOn === today ? new Date() : new Date(y, m - 1, d, 12)).toISOString() } : {}) };
    try {
      const saved = brew ? await api.put<Brew>(`/api/brews/${brew.id}`, body) : await api.post<Brew>("/api/brews", body);
      await reload(["brews", "bags", "water"]);
      toast("Brew saved");
      if (brew && !onSaved) { setSavedBrew(saved); setSavedForm(JSON.stringify(form)); }
      else { onSaved?.(); onClose(); }
    } catch (e: any) {
      setError(e.message);
    } finally { setSaving(false); }
  };
  const del = async () => {
    if (!brew || !confirm((brew.drinkers?.length ?? 0) > 1 ? `Delete this brew? It's also gone from ${brew.drinkers!.slice(1).map((d) => d.name).join(" and ")}'s log.` : "Delete this brew?")) return;
    const ok = await act(async () => {
      await api.del(`/api/brews/${brew.id}`);
      await reload(["brews", "bags", "water"]);
    }, "Brew deleted");
    if (ok) onClose();
  };
  return (
    <FullScreen title={brew ? "Edit brew" : "Log a brew"} onClose={close}
      footer={<div className="row">{brew && <button className="danger" onClick={del}>Delete</button>}<button onClick={close}>{brew ? "Close" : "Cancel"}</button><button className="primary grow" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save brew"}</button></div>}>
      <div className="stack form" data-testid="brew-form">
        <>
        {(draft || aiEdit) && <AiDraftNote onDiscard={onDiscard} text={aiEdit ? AI_EDIT_NOTE : "AI-generated draft. Check the details before saving."} warnings={warnings} changes={aiEdit ? changes : undefined} />}
        <Field label="Brewed on" htmlFor="bl-date"><input id="bl-date" type="date" value={brewedOn} max={today} onChange={(e) => setBrewedOn(e.target.value || savedDay || today)} /></Field>
        <div className="grid2">
          <Field label="Recipe" htmlFor="bl-recipe">
            <select id="bl-recipe" value={f.recipeId ?? ""} onChange={(e) => {
              const r = recipes.find((x) => x.id === Number(e.target.value));
              if (r) held.setBoth(held.dose ?? r.doseG, held.water ?? r.waterG);
              setF((x) => r ? { ...x, recipeId: r.id, recipeName: r.name, brewerId: r.brewerId, brewerName: r.brewerName, tempC: x.tempC ?? r.tempC, grinderId: x.grinderId ?? r.grinderId, grindSetting: x.grindSetting ?? r.grindSetting, grindSecondary: x.grindSecondary || ((!x.grinderId || x.grinderId === r.grinderId) ? r.grindSecondary ?? "" : ""), waterId: x.waterId ?? r.waterId } : { ...x, recipeId: null });
            }}>
              <option value="">{f.recipeName && !f.recipeId ? f.recipeName : "— none —"}</option>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label="Brewer" htmlFor="bl-brewer">
            <select id="bl-brewer" value={f.brewerId ?? ""} onChange={(e) => set("brewerId", e.target.value || null)}>
              <option value="">{f.brewerName && !f.brewerId ? f.brewerName : "— none —"}</option>
              {brewers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid2">
          <CoffeeField idPrefix="bl" keepName inventoryId={f.inventoryId} coffee={f.coffee} bags={bags} onChange={(v) => setF((x) => ({ ...x, ...v }))} />
        </div>
        <div className="grid3">
          <Field label="Coffee (g)" htmlFor="bl-dose"><NumInput id="bl-dose" value={held.dose} onChange={held.setDoseTyped} min={limits?.doseG.min} max={limits?.doseG.max} decimals={1} /></Field>
          <WaterInput id="bl-water" label={waterLabel === "yield" ? "Yield" : "Water"} grams={held.water} onChange={held.setWaterTyped} />
          <Field label="Ratio 1:" htmlFor="bl-ratio"><NumInput id="bl-ratio" value={held.ratio} onChange={held.setRatio} decimals={1} min={1} max={30} /></Field>
        </div>
        <div className="toggles" role="group" aria-label="Ratio quick toggles">
          {RATIO_TOGGLES.map((r) => <button key={r} type="button" className={held.ratio != null && Math.abs(held.ratio - r) < 0.05 ? "on" : ""} onClick={() => held.setRatio(r)}>1:{r}</button>)}
        </div>
        <div className="hint">The ratio stays put: change the coffee and the {waterLabel} follows, and the other way round. A new ratio keeps {held.last === "water" ? `the ${waterLabel}` : "the coffee dose"} fixed (whichever you edited last).</div>
        <Field label={`Temp (${temp.label})`} htmlFor="bl-temp"><TempInput id="bl-temp" value={f.tempC} onChange={(n) => set("tempC", n)} /></Field>
        <div className="grid2">
          <Field label="Grinder" htmlFor="bl-grinder">
            <select id="bl-grinder" value={f.grinderId ?? ""} onChange={(e) => { const id = e.target.value || null; setF((x) => ({ ...x, grinderId: id, grindSecondary: "" })); }}>
              <option value="">{f.grinderName && !f.grinderId ? f.grinderName : "— none —"}</option>
              {grinders.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          <Field label={`Grind setting${grinders.find((g) => g.id === f.grinderId)?.units ? ` (${grinders.find((g) => g.id === f.grinderId)!.units})` : ""}`} htmlFor="bl-grind">
            <NumInput id="bl-grind" value={f.grindSetting} onChange={(n) => set("grindSetting", n)} min={0} max={10000} decimals={2} />
          </Field>
        </div>
        {(grinders.find((g) => g.id === f.grinderId)?.grindRanges?.secondaryLabel || f.grindSecondary) && <Field label={`${grinders.find((g) => g.id === f.grinderId)?.grindRanges?.secondaryLabel || "Secondary grind setting"} (optional)`} htmlFor="bl-grind-secondary" hint="This separate adjustment is not included in conversions."><input id="bl-grind-secondary" maxLength={100} value={f.grindSecondary} onChange={(e) => set("grindSecondary", e.target.value)} /></Field>}
        <WaterSelect id="bl-waterrec" value={f.waterId} onChange={(id) => setF((x) => ({ ...x, waterId: id, waterName: id == null ? null : x.waterName }))} keptName={f.waterName} />
        <Field label="Total time (s)" htmlFor="bl-time"><NumInput id="bl-time" value={f.totalTimeSec} onChange={(n) => set("totalTimeSec", n)} min={0} max={limits?.totalTimeSec.max} decimals={0} /></Field>
        <WhoDrank value={f.drinkers} onChange={(ids) => set("drinkers", ids)} />
        </>
        <Field label={f.drinkers.length ? "Your rating" : "Rating"}><Stars value={f.rating} onChange={(n) => set("rating", n)} /></Field>
        <BrewTagFields idPrefix="bl" taste={f.tasteTags} onTaste={(t) => set("tasteTags", t)} process={f.processTags} onProcess={(t) => set("processTags", t)}
          bagNotes={bags.find((x) => x.id === f.inventoryId)?.tastingNotes ?? []} />
        <Field label={f.drinkers.length ? "Your notes" : "Notes"} htmlFor="bl-notes"><textarea id="bl-notes" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        {savedBrew && <AdviceCard brew={savedBrew} offerAsk={settings.brewAdvice.enabled} unsaved={changed || saving} />}
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
