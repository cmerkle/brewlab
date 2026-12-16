// A brew's page (#/brew/log/brew-<id>): everything recorded about one brew, read-only. Your rating, tags and notes
// are changed in Details & rating (the Rate button), the brew itself in Edit; nothing here can be left unsaved.
import { fmtG } from "../../shared/brew";
import { useMemo } from "react";
import { api, type Brew } from "../api";
import { useData, useVocab, Stars, Menu, fmtDate, fmtTime, fmtRating } from "../ui";
import { useMe } from "../Auth";
import { NAV_ICONS } from "../icons";
import { agesAt, effectiveWindow } from "../../shared/coffee";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { AdviceCard, SliderDots } from "./Advice";
import { BrewFacts, dateBits, peopleLine, nameList as list, useBrewDialogs } from "./BrewLog";

const days = (n: number) => `${Math.floor(n)} day${Math.floor(n) === 1 ? "" : "s"}`;

export function BrewPage({ id }: { id: number }) {
  const { brews, loaded } = useData();
  const b = brews.find((x) => x.id === id);
  if (!loaded) return <p className="muted">Loading…</p>;
  if (!b) return <p className="muted card" data-testid="brew-missing">This brew isn't in your log any more. <a href="#/brew/log">Brew Log ›</a></p>;
  return <BrewView b={b} />;
}

function BrewView({ b }: { b: Brew }) {
  const { bags, brews, settings, reload, act } = useData();
  const vocab = useVocab();
  const { me } = useMe();
  const canAsk = useAssistantAvailable();
  const dialogs = useBrewDialogs();
  const bag = bags.find((x) => x.id === b.inventoryId) ?? null;
  const when = dateBits(b.brewedAt);
  const own = b.mine !== false;
  // Everyone who drank it, the brewer first (or "made it" when they made it for the others). Shown whenever the household has
  // other people, so a brew just you drank says so too.
  const household = me.signin && (me.household?.length ?? 0) > 1;
  const people = (b.drinkers?.length ? b.drinkers : me.user ? [{ id: me.user.id, name: me.user.name, rating: b.rating }] : [])
    .map((d) => ({ ...d, you: d.id === me.user?.id }));
  const leave = () => { if (history.length > 1) history.back(); else location.replace("#/brew/log"); };

  // The coffee on the day: its age then, and where that fell in its window (frozen time left out).
  const that = useMemo(() => {
    if (!bag) return null;
    const at = agesAt(bag, new Date(b.brewedAt));
    const win = effectiveWindow(bag, brews, vocab.roastLevels, settings.restWindows, settings.freshness);
    const state = at.day == null || !win ? null : at.day < win.rest ? "resting" : at.day <= win.peakEnd ? "in its peak window" : "past its peak window";
    return { ...at, win, state };
  }, [bag, b.brewedAt, brews, vocab, settings.restWindows, settings.freshness]);

  const ask = () => askAssistant({ kind: "brew", id: b.id, label: b.brewedBy ? `the brew ${b.brewedBy} made you on ${fmtDate(b.brewedAt)}` : `your brew of ${fmtDate(b.brewedAt)}` });
  const menu = [
    ...(own ? [{ label: "Edit brew…", onClick: () => dialogs.edit(b), testId: "edit-brew" }] : []),
    own
      ? { label: "Delete…", danger: true, onClick: async () => {
        if (!confirm((b.drinkers?.length ?? 0) > 1 ? `Delete this brew? It's also gone from ${b.drinkers!.slice(1).map((d) => d.name).join(" and ")}'s log.` : "Delete this brew?")) return;
        if (await act(async () => { await api.del(`/api/brews/${b.id}`); await reload(["brews", "bags", "water"]); }, "Brew deleted")) leave();
      } }
      : { label: "Remove from my log…", danger: true, onClick: async () => {
        if (!confirm(`Take this brew out of your log? It stays in ${b.brewedBy ?? "their"}'s.`)) return;
        if (await act(async () => { await api.del(`/api/brews/${b.id}`); await reload(["brews", "bags"]); }, "Removed from your log")) leave();
      } },
  ];
  const title = b.coffee ?? b.recipeName ?? "Brew";
  const tl = b.timeline;
  // Planned / poured grams (the timer's − / +): a Water column once any step was adjusted.
  const grams = !!tl?.steps.some((s) => s.pouredG != null);
  return (
    <div className="stack coffee-page brew-page" data-testid={`brew-page-${b.id}`}>
      <section className="card coffee-hero brew-hero">
        <div className="coffee-title">
          <div className="row" style={{ gap: 12, alignItems: "center", minWidth: 0 }}>
            {bag?.photo && <img className="entry-thumb" src={bag.photo} alt="" />}
            <div className="stack tight" style={{ minWidth: 0 }}>
              <span className="eyebrow">{when.weekday} {fmtDate(b.brewedAt)} · {when.time}</span>
              <h2 data-testid="brew-page-title">{bag ? <a href={`#/brew/stash/bag-${bag.id}`}>{title}</a> : title}</h2>
              {bag?.roaster && <span className="muted small">{bag.roaster}</span>}
            </div>
          </div>
          <Menu label={`More actions for this brew`} items={menu} />
        </div>
        <div className="brew-rated">
          {b.rating != null ? <Stars value={b.rating} /> : <span className="muted small">Not rated yet</span>}
          {b.coffee && b.recipeName && <span className="chip">{b.recipeName}</span>}
          {b.waterName && <span className="chip water-chip"><span className="sr-only">Water: </span><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d={NAV_ICONS.drop} fill="currentColor" /></svg>{b.waterName}</span>}
        </div>
        {(b.brewedBy || (b.drinkers?.length ?? 0) > 1) && <p className="small">{peopleLine(b, me.user?.id)}</p>}
        <div className="row wrap">
          <button onClick={() => dialogs.rebrew(b)} data-testid="brew-rebrew">Re-brew</button>
          <button className={b.rating == null ? "primary" : undefined} onClick={() => dialogs.view(b)} data-testid="brew-rate">{b.rating == null ? "Rate…" : "Rating & notes"}</button>
        </div>
        {canAsk && <button type="button" className="link small" style={{ alignSelf: "flex-start" }} data-testid="ask-brew" onClick={ask}>Ask the assistant about this brew</button>}
      </section>

      {(b.notes || b.tasteTags?.length || b.processTags?.length || Object.keys(b.sliders ?? {}).length > 0) && (
        <section className="card stack tight" data-testid="brew-page-cup">
          <h3>{b.brewedBy ? "Your cup" : "The cup"}</h3>
          {b.notes && <p className="entry-notes">{b.notes}</p>}
          <SliderDots values={b.sliders} />
          {b.tasteTags?.length > 0 && <p className="small"><span className="muted">Tasted</span> {b.tasteTags.join(", ")}</p>}
          {b.processTags?.length > 0 && <p className="small"><span className="muted">How it went</span> {b.processTags.join(", ")}</p>}
        </section>
      )}

      {household && people.length > 0 && (
        <section className="card stack tight" data-testid="brew-page-others">
          <h3>Who drank it</h3>
          <ul className="plain stack tight">
            {people.map((d) => (
              <li key={d.id} className="small">
                <strong>{d.you ? `${d.name} (you)` : d.name}</strong>
                {d.drank === false ? <span className="muted"> · made it for {list(people.slice(1).map((x) => (x.you ? "you" : x.name)))}, didn't drink it</span>
                  : <>{d.rating != null ? ` · ${fmtRating(d.rating)}★` : <span className="muted"> · not rated yet</span>}{"tasteTags" in d && d.tasteTags?.length ? ` · ${d.tasteTags.join(", ")}` : ""}</>}
              </li>
            ))}
          </ul>
          {people.length === 1 && <p className="muted small" data-testid="brew-just-you">Just you. Edit the brew to add who else drank it.</p>}
        </section>
      )}

      <section className="card stack tight">
        <h3>The brew</h3>
        <BrewFacts brew={b} stepsOpen />
      </section>

      {tl && tl.steps.length > 0 && (
        <section className="card stack tight" data-testid="brew-page-timeline">
          <h3>Steps as brewed</h3>
          {tl.entered && <p className="small muted" data-testid="timeline-entered">Entered after brewing, not timed.</p>}
          <table className="plain-table small">
            {/* Time over grams in each cell, so it fits a phone: Planned, then As brewed with what differed. */}
            <thead><tr><th scope="col">Step</th><th scope="col">Planned</th><th scope="col">As brewed</th></tr></thead>
            <tbody>
              {tl.steps.map((s, i) => {
                const off = Math.round(s.startSec - s.plannedSec);
                const planned = s.plannedG ?? b.steps?.[i]?.targetWaterG ?? null;
                const dg = s.pouredG != null && planned != null ? s.pouredG - planned : 0;
                return (
                  <tr key={i}>
                    <td>{b.steps?.[i]?.label || `Step ${i + 1}`}</td>
                    <td><span className="nobr">{fmtTime(s.plannedSec)}</span>{planned != null && <><br /><span className="nobr">{fmtG(planned)} g</span></>}</td>
                    <td>
                      <span className="nobr">{fmtTime(s.startSec)}{Math.abs(off) >= 2 && <span className="muted"> {off > 0 ? "+" : "−"}{Math.abs(off)} s</span>}</span>
                      {planned != null && <><br /><span className="nobr" data-testid={grams ? "timeline-water" : undefined}>{fmtG(s.pouredG ?? planned)} g{Math.abs(dg) >= 0.05 && <span className="muted"> {dg > 0 ? "+" : "−"}{fmtG(Math.abs(dg))} g</span>}</span></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {tl.finishSec != null && <p className="small">Finished at {fmtTime(tl.finishSec)}.</p>}
        </section>
      )}

      {bag && that && (that.day != null || that.open != null) && (
        <section className="card stack tight" data-testid="brew-page-coffee">
          <h3>The coffee that day</h3>
          <p className="small">
            {[that.day != null ? `Day ${Math.floor(that.day)} off roast` : null, that.open != null ? `open ${days(that.open)}` : null].filter(Boolean).join(", ")}
            {that.state ? `: ${that.state}` : ""}{that.win ? <span className="muted"> (days {that.win.rest}–{that.win.peakEnd}, Brewlab's estimate)</span> : null}.
          </p>
          <a className="small" href={`#/brew/stash/bag-${bag.id}`}>{bag.name} ›</a>
        </section>
      )}

      {own && <AdviceCard brew={b} offerAsk={settings.brewAdvice.enabled} />}
      {dialogs.dialogs}
    </div>
  );
}
