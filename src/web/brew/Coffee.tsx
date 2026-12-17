// A coffee's page (#/brew/stash/bag-<id>, from its Stash or Archive card): everything about one bag — its details,
// a freshness bar, how it has been brewed and rated, its recipes, and a timeline of everything that happened to it.
import { componentWords, isBlend, speciesOf, unstatedWords } from "../../shared/composition";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type Bag, type Brew, type Recipe } from "../api";
import { useData, useVocab, useTemp, useElevation, Stars, Menu, fmtDate, fmtRating, daysSince } from "../ui";
import { useMe } from "../Auth";
import { httpUrl } from "../../shared/url";
import { freshnessAge, REST_STATE_LABELS, type RestState } from "../../shared/stash";
import { agesAt, bagStats, bagTimeline, effectiveWindow, openDaysLeft, pace, type TimelineEvent } from "../../shared/coffee";
import { fmtRatio, ratioOf } from "../../shared/brew";
import { BagForm, Remaining, useBagActions, useAiReady, dayLabel, durationLabel } from "./Stash";
import { BrewEntry, useBrewDialogs } from "./BrewLog";
import { ScaleDialog, planFromRecipe, type BrewPlan } from "./ScaleDialog";
import { StatTile } from "../insights/charts";
import { DialIn } from "./DialIn";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const days = (n: number) => plural(Math.floor(n), "day");

export function CoffeePage({ id }: { id: number }) {
  const { bags, loaded } = useData();
  const bag = bags.find((b) => b.id === id);
  if (!loaded) return <p className="muted">Loading…</p>;
  if (!bag) return <p className="muted" data-testid="coffee-missing">This coffee isn't in your stash. It may have been deleted. <a href="#/brew/stash">Back to the Stash</a></p>;
  return <CoffeeView bag={bag} />;
}

function CoffeeView({ bag: b }: { bag: Bag }) {
  const { brews: myBrews, recipes, settings } = useData();
  const vocab = useVocab();
  const { me } = useMe();
  const canRecommend = useAiReady();
  const [editing, setEditing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  const actions = useBagActions(b, { canRecommend, onEdit: () => setEditing(true), onDuplicate: () => setCopying(true), page: true });
  const dialogs = useBrewDialogs();
  const brews = useMemo(() => myBrews.filter((x) => x.inventoryId === b.id), [myBrews, b.id]);
  const bagRecipes = useMemo(() => recipes.filter((r) => r.inventoryId === b.id), [recipes, b.id]);
  // Use coffee taps (yours) for the timeline and grams used; refetched when the bag changes (a new tap).
  const [uses, setUses] = useState<{ inventoryId: number | null; grams: number; usedAt: string }[]>([]);
  useEffect(() => {
    let live = true;
    api.get<typeof uses>("/api/coffee-uses").then((u) => live && setUses(u.filter((x) => x.inventoryId === b.id)), () => {});
    return () => { live = false; };
  }, [b.id, b.unloggedG]);

  const win = useMemo(() => effectiveWindow(b, brews, vocab.roastLevels, settings.restWindows, settings.freshness), [b, brews, vocab, settings.restWindows, settings.freshness]);
  // A finished bag is shown as it was on its last day.
  const at = b.finishedDate ? new Date(`${b.finishedDate}T23:59:00`) : new Date();
  const now = agesAt(b, at);
  const age = freshnessAge(b.roastDate, b.frozenPeriods, at);
  const activeFreeze = age.frozen ? b.frozenPeriods.find((p) => !p.to) : undefined;
  // Whole days, like "Day N of aging" and the Stash card: day 64 and some hours is still inside a window ending on day 64.
  const wholeDay = now.day != null ? Math.floor(now.day) : null;
  const state: RestState | null = win && wholeDay != null ? (wholeDay < win.rest ? "resting" : wholeDay <= win.peakEnd ? "peak" : "past") : null;
  const left = b.status === "open" ? openDaysLeft(settings.freshness.openDays, now.open) : null;

  const rated = brews.filter((x) => x.rating != null);
  const avg = rated.length ? rated.reduce((a, x) => a + x.rating!, 0) / rated.length : null;
  const best = rated.reduce<Brew | null>((m, x) => (!m || x.rating! > m.rating! || (x.rating === m.rating && x.brewedAt > m.brewedAt) ? x : m), null);
  const bestAges = best ? agesAt(b, new Date(best.brewedAt)) : null;
  const stats = useMemo(() => bagStats(b, brews, uses), [b, brews, uses]);
  const elev = useElevation();
  const usedG = stats.usedG;
  const speed = b.status === "open" ? pace(b.remainingG, usedG, now.open) : null;
  const timeline = useMemo(() => bagTimeline(b, [...brews].reverse(), uses), [b, brews, uses]);

  const blend = isBlend(b);
  const chips = (blend ? [b.roastLevel, "Blend", ...speciesOf(b)] : [b.roastLevel, b.processMethod, b.origin, b.variety, b.species]).filter(Boolean) as string[];
  const facts: [string, React.ReactNode, string?][] = [
    ["Roasted", b.roastDate ? <>{fmtDate(b.roastDate)}<span className="muted"> · {dayLabel(daysSince(b.roastDate) ?? 0).toLowerCase()} ago</span></> : "—", "coffee-roasted"],
    ["Bought", b.purchaseDate || b.price != null ? [b.purchaseDate && fmtDate(b.purchaseDate), b.price != null && `$${b.price}`, b.amountG != null && `${b.amountG} g`].filter(Boolean).join(" · ") : "—"],
    ["Opened", b.openedDate ? <>{fmtDate(b.openedDate)}{now.open != null && !b.finishedDate && <span className="muted"> · open {days(now.open)}</span>}</> : "Not yet"],
    ...(b.frozenPeriods.length ? [["Frozen", activeFreeze ? `Since ${fmtDate(activeFreeze.from)}` : `${plural(b.frozenPeriods.length, "time")} · ${durationLabel(age.frozenDays)} in all`] as [string, React.ReactNode]] : []),
    ...(b.finishedDate ? [["Finished", fmtDate(b.finishedDate)] as [string, React.ReactNode]] : []),
    // A blend: one line per component (its own process, species, variety, producer, elevation); a single origin: the bag's fields.
    ...(blend ? [["Blend", <ul className="blend-parts" data-testid="coffee-blend">
      {b.components!.map((c, i) => <li key={i}><strong>{componentWords(c)}</strong>{[c.name && c.origin ? c.name : null, c.processMethod, c.species, c.variety, c.producer, elev.fmt(c)].filter(Boolean).map((x) => <span key={x} className="muted"> · {x}</span>)}</li>)}
      {unstatedWords(b.components!) && <li className="muted">{unstatedWords(b.components!)}</li>}
    </ul>] as [string, React.ReactNode]] : [
      ...(b.species ? [["Species", b.species] as [string, React.ReactNode]] : []),
      ...(b.producer ? [["Producer", b.producer] as [string, React.ReactNode]] : []),
      ...(b.variety ? [["Variety", b.variety] as [string, React.ReactNode]] : []),
      ...(elev.fmt(b) ? [["Elevation", elev.fmt(b)] as [string, React.ReactNode]] : []),
    ]),
    ...(httpUrl(b.url) ? [["Source", <a href={httpUrl(b.url)!} target="_blank" rel="noreferrer noopener">{new URL(httpUrl(b.url)!).hostname.replace(/^www\./, "")} ↗</a>] as [string, React.ReactNode]] : []),
    ["Remaining", <span data-testid="bag-remaining"><Remaining b={b} act={actions} offerFinish /></span>],
  ];

  return (
    <div className="stack coffee-page" data-testid={`coffee-${b.id}`}>
      <section className="card coffee-hero">
        {b.photo && <img className="coffee-photo" src={b.photo} alt="" />}
        <div className="coffee-hero-text stack tight">
          <div className="coffee-title">
            <div className="stack tight">
              {b.roaster && <div className="eyebrow">{b.roaster}</div>}
              <h2 data-testid="coffee-name">{b.name}</h2>
            </div>
            <Menu label={`More actions for ${b.name}`} items={actions.menu} />
          </div>
          <ul className="chips" aria-label="About this coffee">
            <li className={`status ${b.status}`} data-testid="bag-status">{b.status}</li>
            {age.frozen && <li className="status frozen"><span aria-hidden="true">❄︎</span> Frozen</li>}
            {chips.map((c) => <li key={c}>{c}</li>)}
          </ul>
          {b.tastingNotes.length > 0 && <p className="coffee-notes">“{b.tastingNotes.map((t) => t[0].toUpperCase() + t.slice(1)).join(", ")}”</p>}
          <div className="row wrap card-actions">
            <button className="primary" onClick={() => dialogs.create(b.id)} data-testid="coffee-log">Log brew</button>
            <button onClick={() => setEditing(true)} data-testid="coffee-edit">Edit</button>
            {actions.buttons}
          </div>
          {actions.forms}
        </div>
      </section>

      <section className="card" aria-labelledby="coffee-facts-h">
        <h3 id="coffee-facts-h" className="sr-only">Details</h3>
        <dl className="coffee-facts">
          {avg != null && <div className="wide"><dt>Verdict</dt><dd><Stars value={Math.round(avg * 2) / 2} /> <span className="muted small">{plural(brews.length, "brew")}{rated.length < brews.length ? ` (${rated.length} rated)` : ""}, averaging {avg.toFixed(1)}★</span></dd></div>}
          {facts.map(([k, v, t]) => <div key={k} data-testid={t}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </section>

      {b.roastDate && win && now.day != null && (
        <section className="card stack tight" data-testid="coffee-freshness">
          <header className="row between">
            <h3>Freshness</h3>
            {state && <span className={`nudge ${age.frozen ? "info" : state === "peak" ? "ok" : state === "past" ? "warn" : "info"}`}>{age.frozen ? "Clock paused" : REST_STATE_LABELS[state]}</span>}
          </header>
          <FreshnessBar day={now.day} rest={win.rest} peakEnd={win.peakEnd} finished={!!b.finishedDate} />
          <p className="muted small">
            {[`Day ${Math.floor(now.day)} of aging`, age.frozenDays >= 1 ? `${days(age.frozenDays)} frozen` : null, now.open != null && left == null ? `open ${days(now.open)}` : null].filter(Boolean).join(" · ")}
          </p>
          {left != null && (
            <p data-testid="coffee-open-rule">{left >= 1 ? `Open ${days(now.open!)}: finish within ${days(left)}.` : `Open ${days(now.open!)}: past the ${settings.freshness.openDays}-day rule of thumb for an open bag.`}</p>
          )}
          {win.own && <p className="muted small">This bag has its own window (Edit bag): best from day {win.rest} until day {win.peakEnd}.</p>}
          {(win.earlier || win.later) && (
            <p className="muted small" data-testid="coffee-rated-window">
              From your ratings: {[win.earlier && `a ${fmtRating(win.earlier.rating)}★ cup on day ${Math.floor(win.earlier.day)}`, win.later && `a ${fmtRating(win.later.rating)}★ cup on day ${Math.floor(win.later.day)}`].filter(Boolean).join(" and ")}, so this bag's window is widened to days {win.rest}–{win.peakEnd}{win.base && win.levelLabel ? ` (a ${win.levelLabel.toLowerCase()} roast's is ${win.base.rest}–${win.base.peakEnd})` : ""}. Brewlab's estimate.
            </p>
          )}
          {best && bestAges?.day != null && (
            <p className="small" data-testid="coffee-best">Best cup: {fmtRating(best.rating!)}★ on day {Math.floor(bestAges.day)}{bestAges.open != null ? `, ${days(bestAges.open)} open` : ""} ({fmtDate(best.brewedAt)}).</p>
          )}
        </section>
      )}

      <div className="coffee-insights">
        {(brews.length > 0 || uses.length > 0) && (
          <div className="coffee-stats" data-testid="coffee-stats">
            <StatTile label="Coffee used" value={`${Math.round(stats.usedG)} g`} delta={plural(stats.cups, "cup")} testId="coffee-used" />
            {stats.cupsLeft != null && <StatTile label="Cups left" value={`about ${stats.cupsLeft}`} delta={`at ${Math.round(stats.usualDose! * 10) / 10} g a cup`} testId="coffee-cups-left" />}
            {speed && <StatTile label="Pace" value={`${speed.perDay.toFixed(1)} g/day`} delta={`empty about ${fmtDate(speed.emptyOn)}`} testId="coffee-pace" />}
            {stats.costPerCup != null && <StatTile label="Cost per cup" value={money(stats.costPerCup)} delta={`at ${Math.round(stats.usualDose! * 10) / 10} g`} testId="coffee-cost" />}
            {stats.lastBrewed && <StatTile label="Last brewed" value={lastLabel(stats.lastBrewed)} delta={fmtDate(stats.lastBrewed)} testId="coffee-last" />}
            {stats.usualRecipe && <StatTile label="Usual recipe" value={stats.usualRecipe.name} delta={`${stats.usualRecipe.n} of ${plural(stats.cups, "cup")}`} testId="coffee-usual" />}
          </div>
        )}
        <DialIn key={b.id} bag={b} brews={brews} win={win} dialogs={dialogs} />
      </div>

      <BrewsCard bag={b} brews={brews} dialogs={dialogs} meId={me.user?.id} />
      <RecipesCard bag={b} recipes={bagRecipes} onBrew={(r) => setBrewing({ ...planFromRecipe(r), inventoryId: b.id })} />
      <TimelineCard events={timeline} bag={b} brews={brews} onOpen={(x) => dialogs.open(x)} />

      {(b.rating != null || b.notes || (b.others?.length ?? 0) > 0) && (
        <section className="card stack tight" data-testid="coffee-your-notes">
          <h3>{me.signin ? "Your notes" : "Notes"}</h3>
          {b.rating != null && <div className="row"><span className="muted small">Your rating of this coffee</span><Stars value={b.rating} /></div>}
          {b.notes && <p className="entry-notes">{b.notes}</p>}
          {(b.others ?? []).map((o) => <p key={o.name} className="small"><strong>{o.name}</strong>{o.rating != null ? ` · ${fmtRating(o.rating)}★` : ""}{o.notes ? ` · “${o.notes}”` : ""}</p>)}
        </section>
      )}

      {actions.dialogs}
      {dialogs.dialogs}
      {brewing && <ScaleDialog plan={brewing} onClose={() => setBrewing(null)} />}
      {editing && <BagForm bag={b} onClose={() => setEditing(false)} />}
      {copying && <BagForm bag={null} copyOf={b} onClose={() => setCopying(false)} />}
    </div>
  );
}

/** "Today", "Yesterday", "3 days ago" (local days) for a brew's time. */
function lastLabel(iso: string): string {
  const d = new Date(iso), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const n = daysSince(day) ?? 0;
  return n <= 0 ? "Today" : n === 1 ? "Yesterday" : `${n} days ago`;
}

/** A price the way the bag's price is shown (a dollar sign, two decimals). */
const money = (n: number) => "$" + n.toFixed(2);

/**
 * Roast → resting → peak window → past peak as one bar, with today (or the finishing day) marked and a tick per rated
 * brew. The scale runs a little past the peak window (or today, if later).
 */
function FreshnessBar({ day, rest, peakEnd, finished }: { day: number; rest: number; peakEnd: number; finished: boolean }) {
  const end = Math.max(Math.ceil(peakEnd * 1.35), Math.ceil(day + 3), peakEnd + 7);
  const pct = (d: number) => `${Math.min(100, Math.max(0, (d / end) * 100))}%`;
  const label = `${finished ? "Finished on" : "Today is"} day ${Math.floor(day)} off roast. Resting until day ${rest}, at its best until day ${peakEnd}.`;
  // The peak label sits under the middle of its segment, kept clear of "Roast" and "Past …"; with no room between them
  // (a short window near the start, a narrow screen) it drops to a line of its own.
  const scale = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; below: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = scale.current;
    if (!el) return;
    const measure = () => {
      const [first, peak, last] = [...el.children] as HTMLElement[];
      const w = el.clientWidth, pw = peak.offsetWidth, gap = 8;
      const want = (w * Math.min(1, (rest + peakEnd) / 2 / end)) - pw / 2;
      const min = first.offsetWidth + gap, max = w - last.offsetWidth - gap - pw;
      setPlace(max >= min ? { left: Math.min(max, Math.max(min, want)), below: false } : { left: Math.max(0, Math.min(w - pw, want)), below: true });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rest, peakEnd, end]);
  return (
    <div className="fresh-bar" role="img" aria-label={label} data-testid="fresh-bar">
      <div className="fresh-track">
        <span className="fresh-seg resting" style={{ left: 0, width: pct(rest) }} />
        <span className="fresh-seg peak" style={{ left: pct(rest), width: `calc(${pct(peakEnd)} - ${pct(rest)})` }} />
        <span className="fresh-seg past" style={{ left: pct(peakEnd), right: 0 }} />
        <span className="fresh-now" style={{ left: pct(day) }}><span>{finished ? "Finished" : "Today"}</span></span>
      </div>
      <div ref={scale} className={`fresh-scale muted small${place?.below ? " two-lines" : ""}`} aria-hidden="true">
        <span>Roast</span>
        <span className="fresh-peak-label" style={place ? { left: place.left, ...(place.below ? { top: "1.5em" } : {}) } : { visibility: "hidden" }}>Peak {rest}–{peakEnd}d</span>
        <span>Past {peakEnd}d+</span>
      </div>
    </div>
  );
}

function BrewsCard({ bag, brews, dialogs, meId }: { bag: Bag; brews: Brew[]; dialogs: ReturnType<typeof useBrewDialogs>; meId: number | undefined }) {
  const [all, setAll] = useState(false);
  const shown = all ? brews : brews.slice(0, 5);
  return (
    <section className="card stack tight" data-testid="coffee-brews">
      <header className="row between">
        <h3>Brews <span className="muted small">{brews.length ? plural(brews.length, "cup") : ""}</span></h3>
        {brews.length > 0 && <a className="small" href={`#/brew/log/bag-${bag.id}`}>In the Brew Log ›</a>}
      </header>
      {brews.length === 0 ? <p className="muted small">No brews with this coffee yet. Log one, or brew one of its recipes.</p> : (
        <ul className="log">
          {shown.map((x) => <BrewEntry key={x.id} b={x} bag={bag} meId={meId} actions={dialogs} coffee={false} />)}
        </ul>
      )}
      {brews.length > 5 && <button type="button" className="link" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${brews.length}`}</button>}
    </section>
  );
}

function RecipesCard({ bag, recipes, onBrew }: { bag: Bag; recipes: Recipe[]; onBrew: (r: Recipe) => void }) {
  return (
    <section className="card stack tight" data-testid="coffee-recipes">
      <header className="row between">
        <h3>Recipes</h3>
        {recipes.length > 0 && <a className="small" href={`#/brew/recipes/bag-${bag.id}`}>In Recipes ›</a>}
      </header>
      {recipes.length === 0 ? <p className="muted small">No recipes are linked to this coffee. A recipe's Coffee field links it; Recommend a brew… (in ⋯) writes one.</p> : (
        <ul className="plain coffee-recipes">
          {recipes.map((r) => (
            <li key={r.id} className="row between">
              <span className="stack tight">
                <strong>{r.name}</strong>
                <span className="muted small">{[r.brewerName, `${r.doseG} g / ${r.waterG} g`, fmtRatio(ratioOf(r.doseG, r.waterG))].filter(Boolean).join(" · ")}</span>
              </span>
              <button className="small-btn" onClick={() => onBrew(r)} aria-label={`Brew ${r.name}`}>Brew</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const EVENT_WORDS: Record<TimelineEvent["kind"], string> = {
  roasted: "Roasted", bought: "Bought", added: "Added", opened: "Opened", frozen: "Frozen", thawed: "Thawed", brew: "Brewed", use: "Used", finished: "Finished",
};

/** Everything that happened to the bag, oldest first; a long list keeps the first and the latest few until expanded. */
function TimelineCard({ events, bag, brews, onOpen }: { events: TimelineEvent[]; bag: Bag; brews: Brew[]; onOpen: (b: Brew) => void }) {
  const [all, setAll] = useState(false);
  if (!events.length) return null;
  const long = events.length > 12;
  const shown = !long || all ? events : [...events.slice(0, 3), null, ...events.slice(-7)];
  const dayOf = (e: TimelineEvent) => {
    if (!bag.roastDate || e.kind === "roasted") return null;
    const d = agesAt(bag, new Date(e.at.length === 10 ? `${e.at}T12:00:00` : e.at)).day;
    return d == null ? null : `day ${Math.floor(d)}`;
  };
  return (
    <section className="card stack tight" data-testid="coffee-timeline">
      <h3>Timeline</h3>
      <ol className="timeline">
        {shown.map((e, i) => e == null ? (
          <li key={`gap${i}`} className="gap"><button type="button" className="link small" onClick={() => setAll(true)}>Show {events.length - 10} more</button></li>
        ) : (
          <li key={i} className={`ev ${e.kind}`}>
            <span className="ev-dot" aria-hidden="true" />
            <span className="ev-text">
              {e.kind === "brew" ? (
                <button type="button" className="link" onClick={() => { const x = brews.find((y) => y.id === e.brewId); if (x) onOpen(x); }}>
                  Brewed{e.label ? ` · ${e.label}` : ""}{e.rating != null ? ` · ${fmtRating(e.rating)}★` : ""}
                </button>
              ) : <span>{EVENT_WORDS[e.kind]}{e.kind === "use" && e.grams != null ? ` ${e.grams} g` : ""}</span>}
              <span className="muted small">{fmtDate(e.at)}{dayOf(e) ? ` · ${dayOf(e)}` : ""}</span>
            </span>
          </li>
        ))}
      </ol>
      {long && all && <button type="button" className="link small" onClick={() => setAll(false)}>Show fewer</button>}
    </section>
  );
}
