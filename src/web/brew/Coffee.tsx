import { preGroundWords } from "../../shared/grindsize";
import { Photo } from "./BrewPhotos";
// A coffee's page (#/brew/stash/bag-<id>, from its Stash or Archive card): everything about one bag — its details,
// a freshness bar, how it has been brewed and rated, its recipes, and a timeline of everything that happened to it.
import { componentWords, isBlend, speciesOf, unstatedWords } from "../../shared/composition";
import { DECAFFEINATION_METHODS } from "../../shared/decaffeination";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Bag, type Brew, type Recipe } from "../api";
import { useInfo, Glyph, useData, useVocab, useTemp, useElevation, Stars, Menu, FullScreen, fmtDate, fmtRating, daysSince, relativeDayLabel, useMoney } from "../ui";
import { useMe } from "../Auth";
import { httpUrl } from "../../shared/url";
import { freshnessAge, REST_STATE_LABELS, type RestState } from "../../shared/stash";
import { agesAt, bagStats, bagTimeline, effectiveWindow, openDaysLeft, pace, type TimelineEvent } from "../../shared/coffee";
import { fmtRatio, ratioOf } from "../../shared/brew";
import { BagForm, BagRecipePicker, Remaining, useBagActions, useAiReady, dayLabel, durationLabel } from "./Stash";
import { BrewEntry, useBrewDialogs } from "./BrewLog";
import { ScaleDialog, getActiveBrew, planFromRecipe, resumesUnderPicker, type ActiveBrew, type BrewPlan } from "./ScaleDialog";
import { FreshnessBar, MetricCards } from "../cards";
import { RoasterNotesFound } from "./RoasterNotes";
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
  const [photoOpen, setPhotoOpen] = useState(false);
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  // Brew: the same recipe picker as the Stash card's; a reload with Brew setup open from it comes back to both.
  const [pickerResume] = useState<ActiveBrew | null>(() => { const a = getActiveBrew(); return resumesUnderPicker(a) && a?.origin?.bagId === b.id ? a : null; });
  const [picking, setPicking] = useState(Boolean(pickerResume));
  const resumeOnce = useRef(pickerResume);
  const empty = b.remainingG != null && b.remainingG <= 0 && b.status === "open" && !b.frozenPeriods.some((x) => !x.to);
  const actions = useBagActions(b, { canRecommend, onEdit: () => setEditing(true), onDuplicate: () => setCopying(true), page: true });
  const dialogs = useBrewDialogs();
  const brews = useMemo(() => myBrews.filter((x) => x.inventoryId === b.id), [myBrews, b.id]);
  const bagRecipes = useMemo(() => recipes.filter((r) => r.inventoryId === b.id), [recipes, b.id]);
  // Use coffee taps (yours) for the timeline and grams used; refetched when the bag changes (a new tap, or one edited in Usage history).
  const [uses, setUses] = useState<{ inventoryId: number | null; grams: number; usedAt: string }[]>([]);
  useEffect(() => {
    let live = true;
    api.get<typeof uses>("/api/coffee-uses").then((u) => live && setUses(u.filter((x) => x.inventoryId === b.id)), () => {});
    return () => { live = false; };
  }, [b]);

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
  const elev = useElevation(), money = useMoney();
  // The card keeps to the facts; what they rest on is behind its ⓘ.
  const freshInfo = useInfo("Freshness", win && <>
    <p>Days are counted from the roast date{b.frozenPeriods.length ? ", without the time it was frozen" : ""}. {win.own ? "The peak window is the one set for this bag (Edit bag)." : `At its best on days ${win.rest}–${win.peakEnd}${win.levelLabel ? `, for a ${win.levelLabel.toLowerCase()} roast` : ""}.`}</p>
    {(win.earlier || win.later) && (
      <p data-testid="coffee-rated-window">
        That's wider than usual{win.base ? ` (${win.base.rest}–${win.base.peakEnd})` : ""} because you rated {[win.earlier && `a cup ${fmtRating(win.earlier.rating)}★ on day ${Math.floor(win.earlier.day)}`, win.later && `a cup ${fmtRating(win.later.rating)}★ on day ${Math.floor(win.later.day)}`].filter(Boolean).join(" and ")}.
      </p>
    )}
    {left != null && <p data-testid="coffee-open-left">An open bag is best finished within {settings.freshness.openDays} days, as a rule of thumb{left >= 1 ? `: ${days(left)} to go` : ". This one is past that, so use it soon"}.</p>}
    {best && bestAges?.day != null && <p data-testid="coffee-best">Your best cup: {fmtRating(best.rating!)}★ on day {Math.floor(bestAges.day)}.</p>}
    {b.preGround && <p data-testid="coffee-ground-fresh">These days are for whole beans. Ground coffee goes stale much sooner after opening.</p>}
  </>);
  const usedG = stats.usedG;
  const speed = b.status === "open" ? pace(b.remainingG, usedG, now.open) : null;
  const timeline = useMemo(() => bagTimeline(b, [...brews].reverse(), uses), [b, brews, uses]);

  const blend = isBlend(b);
  const chips = (blend ? [b.roastLevel, "Blend", ...speciesOf(b)] : [b.roastLevel, b.processMethod, b.origin, b.variety, b.species]).filter(Boolean) as string[];
  if (b.decaffeination && b.decaffeination !== "none") chips.push(b.decaffeination === "decaf" ? "Decaf" : `Decaf · ${DECAFFEINATION_METHODS[b.decaffeination]}`);
  if (b.preGround) chips.push(preGroundWords(b)!);
  const facts: [string, React.ReactNode, string?][] = [
    ["Roasted", b.roastDate ? <>{fmtDate(b.roastDate)}<span className="muted"> · {dayLabel(daysSince(b.roastDate) ?? 0).toLowerCase()} ago</span></> : "—", "coffee-roasted"],
    ["Bought", b.purchaseDate || b.price != null ? [b.purchaseDate && fmtDate(b.purchaseDate), b.price != null && money.whole(b.price), b.amountG != null && `${b.amountG} g`].filter(Boolean).join(" · ") : "—"],
    ["Opened", b.openedDate ? <>{fmtDate(b.openedDate)}{now.open != null && !b.finishedDate && <span className="muted"> · open {days(now.open)}</span>}</> : "Not yet", b.openedDate ? "bag-opened" : undefined],
    ...(b.frozenPeriods.length ? [["Frozen", activeFreeze ? `Since ${fmtDate(activeFreeze.from)} · ${durationLabel((at.getTime() - Date.parse(activeFreeze.from)) / 86400000)}` : `${plural(b.frozenPeriods.length, "time")} · ${durationLabel(age.frozenDays)} in all`] as [string, React.ReactNode]] : []),
    ...(b.finishedDate ? [["Finished", fmtDate(b.finishedDate)] as [string, React.ReactNode]] : []),
    // A blend: one line per component (its own process, species, variety, producer, elevation); a single origin: the bag's fields.
    ...(blend ? [["Blend", <ul className="blend-parts" data-testid="coffee-blend">
      {b.components!.map((c, i) => <li key={i}><strong>{componentWords(c)}</strong>{[c.name && c.origin ? c.name : null, c.processMethod, c.decaffeination ? DECAFFEINATION_METHODS[c.decaffeination] : null, c.species, c.variety, c.producer, elev.fmt(c)].filter(Boolean).map((x) => <span key={x} className="muted"> · {x}</span>)}</li>)}
      {unstatedWords(b.components!) && <li className="muted">{unstatedWords(b.components!)}</li>}
    </ul>] as [string, React.ReactNode]] : [
      ...(b.species ? [["Species", b.species] as [string, React.ReactNode]] : []),
      ...(b.producer ? [["Producer", b.producer] as [string, React.ReactNode]] : []),
      ...(b.variety ? [["Variety", b.variety] as [string, React.ReactNode]] : []),
      ...(elev.fmt(b) ? [["Elevation", elev.fmt(b)] as [string, React.ReactNode]] : []),
    ]),
    ...(httpUrl(b.url) ? [["Source", <a href={httpUrl(b.url)!} target="_blank" rel="noreferrer noopener">{new URL(httpUrl(b.url)!).hostname.replace(/^www\./, "")} ↗</a>] as [string, React.ReactNode]] : []),
  ];

  return (
    <div className="stack coffee-page" data-testid={`coffee-${b.id}`}>
      {picking && <BagRecipePicker bag={b} resume={resumeOnce.current ?? undefined} onClose={() => { resumeOnce.current = null; setPicking(false); }} />}
      {photoOpen && b.photo && <FullScreen title={b.name} onClose={() => setPhotoOpen(false)}>
        <Photo className="photo-large" src={b.photo} alt={`Photo of ${b.name}`} data-testid="coffee-photo-large" />
      </FullScreen>}
      <section className="card coffee-hero">
        <div className="coffee-hero-text stack tight">
          <div className="coffee-title">
            <div className="row hero-name">
              {/* The bag photo: tap for a large view (to read a photographed label). */}
              {b.photo && <button type="button" className="photo-thumb-btn" onClick={() => setPhotoOpen(true)} aria-label={`Show the photo of ${b.name}`} data-testid="coffee-photo"><Photo className="entry-thumb" src={b.photo} alt="" /></button>}
              <div className="stack tight">
                <h2 className="display" data-testid="coffee-name">{b.name}</h2>
                {b.roaster && <span className="eyebrow quiet">{b.roaster}</span>}
              </div>
            </div>
            <Menu label={`More actions for ${b.name}`} items={actions.menu} />
          </div>
          <ul className="chips" aria-label="About this coffee">
            <li className={`status ${b.status}`} data-testid="bag-status">{b.status}</li>
            {age.frozen && <li className="status frozen"><Glyph name="frozen" size={12} /> Frozen</li>}
            {chips.map((c) => <li key={c}>{c}</li>)}
          </ul>
          {b.tastingNotes.length > 0 && <p className="coffee-notes">“{b.tastingNotes.map((t) => t[0].toUpperCase() + t.slice(1)).join(", ")}”</p>}
          <div className="row wrap card-actions">
            {/* An empty bag leads with Mark finished. */}
            {empty && actions.buttons}
            <button className={empty ? undefined : "primary"} onClick={() => setPicking(true)} data-testid="coffee-brew">Brew</button>
            <button onClick={() => dialogs.create(b.id)} data-testid="coffee-log">Log brew</button>
            <button onClick={() => setEditing(true)} data-testid="coffee-edit">Edit</button>
            {!empty && actions.buttons}
          </div>
          {actions.forms}
        </div>
      </section>

      <div className="coffee-condition">
        {b.roastDate && win && now.day != null && (
          <section className="card stack tight" data-testid="coffee-freshness">
            <header className="card-head">
              <span className="card-title"><h3 className="eyebrow">Freshness</h3>{freshInfo.button}</span>
            </header>
            <FreshnessBar day={now.day} rest={win.rest} peakEnd={win.peakEnd} testId="fresh-bar" compact
              label={`${b.finishedDate ? "Finished on" : "Today is"} day ${Math.floor(now.day)} off roast. Resting until day ${win.rest}, at its best until day ${win.peakEnd}.`} />
            <p className="muted small" data-testid="coffee-age">
              {[`Day ${wholeDay}`, age.frozen ? "clock paused" : state === "peak" ? "peak" : state && REST_STATE_LABELS[state].toLowerCase(), age.frozenDays >= 1 ? `${days(age.frozenDays)} frozen` : null].filter(Boolean).join(" · ")}
            </p>
            {now.open != null && <p className="muted small" data-testid="coffee-open-rule">Open {days(now.open)}</p>}
            {freshInfo.panel}
          </section>
        )}
        <Remaining b={b} act={actions} />
      </div>

      <DialIn key={b.id} bag={b} brews={brews} win={win} dialogs={dialogs} />
      <RoasterNotesFound cups={brews} notes={b.tastingNotes} />

      {(brews.length > 0 || uses.length > 0) && (
        <MetricCards label="Coffee stats" className="coffee-stats" testId="coffee-stats" tiles={[
          { key: "dose", label: "Coffee used", value: String(Math.round(stats.usedG)), unit: "g", sub: plural(stats.cups, "cup"), testId: "coffee-used" },
          ...(stats.cupsLeft != null ? [{ key: "cup" as const, label: "Cups left", value: String(stats.cupsLeft), sub: `Est. at ${Math.round(stats.serving! * 10) / 10} g/cup`, testId: "coffee-cups-left" }] : []),
          ...(speed ? [{ key: "ratio" as const, label: "Pace", value: speed.perDay.toFixed(1), unit: "g/day", sub: `Empty about ${fmtDate(speed.emptyOn)}`, testId: "coffee-pace" }] : []),
          ...(stats.costPerCup != null ? [{ key: "cost" as const, label: "Cost per cup", value: money.fmt(stats.costPerCup), sub: `At ${Math.round(stats.serving! * 10) / 10} g`, testId: "coffee-cost" }] : []),
          ...(stats.lastBrewed ? [{ key: "time" as const, label: "Last brewed", value: relativeDayLabel(stats.lastBrewed), sub: fmtDate(stats.lastBrewed), testId: "coffee-last" }] : []),
          ...(stats.usualRecipe ? [{ key: "recipe" as const, label: "Usual recipe", value: stats.usualRecipe.name, sub: `${stats.usualRecipe.n} of ${plural(stats.cups, "cup")}`, testId: "coffee-usual" }] : []),
        ]} />
      )}

      <BrewsCard bag={b} brews={brews} dialogs={dialogs} meId={me.user?.id} />
      <RecipesCard bag={b} canRecommend={canRecommend && b.status !== "finished"} recipes={bagRecipes} onBrew={(r) => setBrewing({ ...planFromRecipe(r), inventoryId: b.id })} />
      <TimelineCard events={timeline} bag={b} brews={brews} onOpen={(x) => dialogs.open(x)} onUse={actions.showUsage} />

      {(b.rating != null || b.notes || (b.others?.length ?? 0) > 0) && (
        <section className="card stack tight" data-testid="coffee-your-notes">
          <h3 className="eyebrow">{me.signin ? "Your notes" : "Notes"}</h3>
          {b.rating != null && <div className="row"><span className="muted small">Your rating</span><Stars value={b.rating} /></div>}
          {b.notes && <p className="entry-notes">{b.notes}</p>}
          {!!b.others?.length && <div className="stack tight" data-testid="bag-others">
            {b.others.map((o) => <p key={o.name} className="small"><strong>{o.name}</strong>{o.rating != null ? ` · ${fmtRating(o.rating)}★` : ""}{o.notes ? ` · “${o.notes}”` : ""}</p>)}
          </div>}
        </section>
      )}

      <section className="card coffee-details" aria-labelledby="coffee-facts-h">
        <h3 id="coffee-facts-h" className="eyebrow">Details</h3>
        <dl className="rows">
          {avg != null && <div><dt>Verdict</dt><dd><Stars value={Math.round(avg * 2) / 2} /> <span className="muted small">{plural(brews.length, "brew")}{rated.length < brews.length ? ` (${rated.length} rated)` : ""}, averaging {avg.toFixed(1)}★</span></dd></div>}
          {facts.filter(([, v]) => v !== "—").map(([k, v, t]) => <div key={k} data-testid={t}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </section>

      {actions.dialogs}
      {dialogs.dialogs}
      {brewing && <ScaleDialog plan={brewing} onClose={() => setBrewing(null)} />}
      {editing && <BagForm bag={b} onClose={() => setEditing(false)} />}
      {copying && <BagForm bag={null} copyOf={b} onClose={() => setCopying(false)} />}
    </div>
  );
}


function BrewsCard({ bag, brews, dialogs, meId }: { bag: Bag; brews: Brew[]; dialogs: ReturnType<typeof useBrewDialogs>; meId: number | undefined }) {
  const [all, setAll] = useState(false);
  const shown = all ? brews : brews.slice(0, 5);
  return (
    <section className="card stack tight" data-testid="coffee-brews">
      <header className="row between">
        <h3 className="eyebrow">Brews <span className="muted small">{brews.length ? plural(brews.length, "cup") : ""}</span></h3>
        {brews.length > 0 && <a className="link small" href={`#/brew/log/bag-${bag.id}`}>In the Brew Log ›</a>}
      </header>
      {brews.length === 0 ? <p className="muted small">No brews yet.</p> : (
        <ul className="log">
          {shown.map((x) => <BrewEntry key={x.id} b={x} bag={bag} meId={meId} actions={dialogs} coffee={false} />)}
        </ul>
      )}
      {brews.length > 5 && <button type="button" className="link" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${brews.length}`}</button>}
    </section>
  );
}

function RecipesCard({ bag, canRecommend, recipes, onBrew }: { bag: Bag; canRecommend: boolean; recipes: Recipe[]; onBrew: (r: Recipe) => void }) {
  return (
    <section className="card stack tight" data-testid="coffee-recipes">
      <header className="row between">
        <h3 className="eyebrow">Recipes</h3>
        {recipes.length > 0 && <a className="link small" href={`#/brew/recipes/bag-${bag.id}`}>In Recipes ›</a>}
      </header>
      {recipes.length === 0 ? <p className="muted small">No recipes are linked to this coffee. To link one, open it in <a href="#/brew/recipes">Recipes</a> and set its Coffee.{canRecommend ? " Or let AI write one: Recommend a brew… in the ⋯ menu above." : ""}</p> : (
        <ul className="plain coffee-recipes">
          {recipes.map((r) => (
            <li key={r.id} className="row between">
              <span className="stack tight">
                <strong>{r.name}</strong>
                <span className="muted small">{[r.brewerName, `${r.doseG} g / ${r.waterG} g`, fmtRatio(ratioOf(r.doseG, r.waterG))].filter(Boolean).join(" · ")}</span>
              </span>
              <button className="primary small-btn" onClick={() => onBrew(r)} aria-label={`Brew ${r.name}`}>Brew</button>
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
function TimelineCard({ events, bag, brews, onOpen, onUse }: { events: TimelineEvent[]; bag: Bag; brews: Brew[]; onOpen: (b: Brew) => void; onUse: () => void }) {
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
      <h3 className="eyebrow">Timeline</h3>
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
              ) : e.kind === "use" ? <button type="button" className="link" title="Usage history" onClick={onUse}>{EVENT_WORDS.use}{e.grams != null ? ` ${e.grams} g` : ""}</button>
                : <span>{EVENT_WORDS[e.kind]}</span>}
              <span className="muted small">{fmtDate(e.at)}{dayOf(e) ? ` · ${dayOf(e)}` : ""}</span>
            </span>
          </li>
        ))}
      </ol>
      {long && all && <button type="button" className="link small" onClick={() => setAll(false)}>Show fewer</button>}
    </section>
  );
}
