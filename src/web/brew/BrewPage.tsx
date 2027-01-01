import { AccessoryLines } from "./AccessoryFields";
import { useDelete } from "./useDelete";
import type { ReactNode } from "react";
import { useBasketNoun } from "./BasketSelect";
import { PrepLines } from "./PuckPrep";
import { basketWords as basketName } from "../../shared/basket";
import { AIDEN_PROFILES, BASKETS, basketOf, basketWords } from "../../shared/aiden";
import { useDrankUnit } from "./Drank";
import { bladeWords } from "../../shared/blade";
import { drinkWords } from "../../shared/drinks";
import { filtersWords } from "../../shared/coffeefilter";
import { RoasterNoteResults } from "./RoasterNotes";
import { Photo, BrewPhotos } from "./BrewPhotos";
// A brew's page (#/brew/log/brew-<id>): everything recorded about one brew, read-only. Your rating, tags and notes
// are changed in Details & rating (the Rate button), the brew itself in Edit; nothing here can be left unsaved.
import { useMemo } from "react";
import { api, type Brew } from "../api";
import { FilterStackView, useStack } from "./FilterStack";
import { basketAt } from "../../shared/aidenwater";
import { useData, useVocab, Stars, Menu, fmtDate, fmtTime, fmtRating } from "../ui";
import { METHOD_LABELS } from "../../shared/grind";
import { guestWords, useMe } from "../Auth";
import { BrewNumbers, BrewSteps, FreshnessBar } from "../cards";
import { agesAt, effectiveWindow } from "../../shared/coffee";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { AdviceCard, SliderDots } from "./Advice";
import { FlavourRadar } from "./FlavourRadar";
import { dateBits, forOthers, peopleLine, nameList as list, useBrewDialogs } from "./BrewLog";

const days = (n: number) => `${Math.floor(n)} day${Math.floor(n) === 1 ? "" : "s"}`;

export function BrewPage({ id }: { id: number }) {
  const { brews, loaded } = useData();
  const b = brews.find((x) => x.id === id);
  if (!loaded) return <p className="muted">Loading…</p>;
  if (!b) return <p className="muted card" data-testid="brew-missing">This brew isn't in your log any more. <a className="link" href="#/brew/log">Brew Log ›</a></p>;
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
  const own = b.mine !== false, notDrunk = own && b.brewerDrank === false; // made for others: nothing of yours to rate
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
    const day = at.day == null ? null : Math.floor(at.day);
    const state = day == null || !win ? null : day < win.rest ? "Resting" : day <= win.peakEnd ? "In its peak window" : "Past its peak window";
    return { ...at, win, state };
  }, [bag, b.brewedAt, brews, vocab, settings.restWindows, settings.freshness]);

  const ask = () => askAssistant({ kind: "brew", id: b.id, label: b.brewedBy ? `the brew ${b.brewedBy} made you on ${fmtDate(b.brewedAt)}` : `your brew of ${fmtDate(b.brewedAt)}` });
  const del = useDelete();
  const menu = [
    ...(own ? [{ label: "Edit brew…", onClick: () => dialogs.edit(b), testId: "edit-brew" }, { label: "Duplicate", onClick: () => dialogs.duplicate(b), testId: "duplicate" }] : []),
    own
      ? { label: "Delete", danger: true, testId: "delete", onClick: async () => { if (await del.brew(b)) leave(); } }
      : { label: "Remove from my log…", danger: true, onClick: async () => {
        if (!confirm(`Take this brew out of your log? It stays in ${b.brewedBy ?? "their"}'s.`)) return;
        if (await act(async () => { await api.del(`/api/brews/${b.id}`); await reload(["brews", "bags"]); }, "Removed from your log")) leave();
      } },
  ];
  const drank = useDrankUnit();
  const title = b.coffee ?? b.recipeName ?? "Brew";
  const hasTastingScales = Object.keys(b.sliders ?? {}).length > 0;
  const hasRoasterNotes = Boolean(b.roasterNoteScores?.length);
  const hasCupScales = hasTastingScales || hasRoasterNotes;
  const hasCupDetails = b.notes || hasCupScales || b.tasteTags?.length || b.processTags?.length;
  // Just you drank it: the hero's stars already say it all.
  const guests = guestWords(b.guests), others = Boolean(guests) || (household && !(people.length === 1 && people[0].you));
  const madeFor = [...people.slice(1).map((x) => (x.you ? "you" : x.name)), ...(guests ? [guests] : [])];
  return (
    <div className="stack coffee-page brew-page" data-testid={`brew-page-${b.id}`}>
      <section className="card coffee-hero brew-hero">
        <div className="coffee-title">
          <div className="row hero-name">
            {bag?.photo && <Photo className="entry-thumb" src={bag.photo} fallback={false} alt="" />}
            <div className="stack tight">
              <span className="eyebrow">{when.weekday} {fmtDate(b.brewedAt)} · {when.time}</span>
              <h2 className="display" data-testid="brew-page-title">{bag ? <a href={`#/brew/stash/bag-${bag.id}`}>{title}</a> : title}</h2>
              {bag?.roaster && <span className="eyebrow quiet">{bag.roaster}</span>}
            </div>
          </div>
          <Menu label={`More actions for this brew`} items={menu} />
        </div>
        {!notDrunk && <div className="brew-rated">
          {b.rating != null ? <Stars value={b.rating} /> : <span className="muted small">Not rated yet</span>}
        </div>}
        {forOthers(b) && <p className="small muted">{peopleLine(b, me.user?.id)}</p>}
        <div className="row wrap">
          <button onClick={() => dialogs.rebrew(b)} data-testid="brew-rebrew">Re-brew</button>
          <button className={b.rating == null && !notDrunk ? "primary" : undefined} onClick={() => dialogs.view(b)} data-testid="brew-rate">{notDrunk ? "Notes" : b.rating == null ? "Rate…" : "Rating & notes"}</button>
          {canAsk && <button type="button" className="link small" data-testid="ask-brew" onClick={ask}>Ask the assistant</button>}
        </div>
      </section>

      <BrewPhotos photos={b.photos} />
      <BrewNumbers b={b} />

      {Boolean(hasCupDetails) && (
        <section className="card stack brew-section" data-testid="brew-page-cup">
          <h3 className="eyebrow">{b.brewedBy ? "Your cup" : "The cup"}</h3>
          {b.notes && <p className="entry-notes">{b.notes}</p>}
          {hasCupScales && <div className="cup-profile">
            <FlavourRadar scores={b.sliders} roasterNoteScore={b.roasterNoteScore} />
            <div className="stack cup-scales">
              {hasTastingScales && <div className="stack tight">
                {hasRoasterNotes && <h4 className="eyebrow scale-group-title">Tasting scales</h4>}
                <SliderDots values={b.sliders} />
              </div>}
              <RoasterNoteResults scores={b.roasterNoteScores} />
            </div>
          </div>}
          {b.tasteTags?.length > 0 && <TagRow label="Tasted" tags={b.tasteTags} />}
          {b.processTags?.length > 0 && <TagRow label="How it went" tags={b.processTags} />}
        </section>
      )}

      {others && (
        <section className="card stack brew-section" data-testid="brew-page-others">
          <h3 className="eyebrow">Who drank it</h3>
          <ul className="plain rows">
            {people.map((d) => (
              <li key={d.id}>
                <span>{!d.you ? d.name : me.signin ? `${d.name} (you)` : "You"}</span>
                {d.drank === false ? <span className="muted small">made it for {list(madeFor)}, didn't drink it</span>
                  : <span className="nobr">{d.drankMl != null && <span className="muted" data-testid="brew-page-drank">{drank.exact(d.drankMl)} · </span>}{d.rating != null ? `${fmtRating(d.rating)}★` : <span className="muted small keep">not rated yet</span>}{"tasteTags" in d && d.tasteTags?.length ? <span className="muted small"> · {d.tasteTags.join(", ")}</span> : null}</span>}
              </li>
            ))}
            {guests && <li data-testid="brew-page-guests"><span>{b.guests === 1 ? "Guest" : `${b.guests} guests`}</span>{b.guestMl != null && <span className="muted nobr">{drank.exact(b.guestMl)}</span>}</li>}
          </ul>
        </section>
      )}

      <BrewGear b={b} />
      <BrewSteps b={b} />

      {bag && that && (that.day != null || that.open != null) && (
        <section className="card stack brew-section" data-testid="brew-page-coffee">
          <div className="row between wrap">
            <h3 className="eyebrow">The coffee that day</h3>
            {that.state && <span className="muted small">{that.state}</span>}
          </div>
          {that.win && that.day != null && <FreshnessBar day={that.day} rest={that.win.rest} peakEnd={that.win.peakEnd}
            label={`${that.day != null ? `Brewed on day ${Math.floor(that.day)} off roast. ` : ""}Peak window: days ${that.win.rest}–${that.win.peakEnd}, Brewlab's estimate.`} />}
          <p className="muted small">{[
            that.day != null ? `Day ${Math.floor(that.day)}` : null,
            that.open != null ? `${that.day == null ? "Open" : "open"} ${days(that.open)}` : null,
          ].filter(Boolean).join(" · ")}</p>
          <div><a className="link small" href={`#/brew/stash/bag-${bag.id}`}>{bag.name} ›</a></div>
        </section>
      )}

      {own && <AdviceCard brew={b} offerAsk={settings.brewAdvice.enabled} />}
      {dialogs.dialogs}
    </div>
  );
}

/** Tags as quiet chips under a small label. */
function TagRow({ label, tags }: { label: string; tags: string[] }) {
  return (
    <div className="tag-row">
      <span className="eyebrow quiet">{label}</span>
      <div className="row wrap pill-row">{tags.map((t) => <span key={t} className="tag-pill">{t}</span>)}</div>
    </div>
  );
}

/** What it was brewed with: brewer, grinder, water and recipe as quiet rows. */
function BrewGear({ b }: { b: Brew }) {
  const { gear, settings } = useData();
  const drank = useDrankUnit();
  const grinder = gear.find((g) => g.id === b.grinderId)?.name ?? b.grinderName;
  // The method only when it isn't the brewer's usual one (a Switch used for immersion), so an AeroPress isn't "AeroPress · AeroPress".
  const brewer = gear.find((g) => g.id === b.brewerId), usual = brewer?.defaultMethod;
  // On an Aiden the method is which basket it went in, so that's what it says.
  const at = basketAt(b.waterG, basketOf(b.waterG, b.method), settings.aidenWater);
  const basket = brewer?.profiles === AIDEN_PROFILES && b.method !== "coldbrew" ? (b.basket ? basketName(b.basket) : `${BASKETS[at]} basket`) : null, noun = useBasketNoun(b.brewerId);
  const stacked = useStack(b);
  const rows: [string, ReactNode, string | null][] = [
    ["Brewer", b.brewerName, basket ?? (b.method && b.method !== usual ? METHOD_LABELS[b.method] : null)],
    ["Recipe", b.recipeName, null],
    ["Aiden profile", b.aidenProgram && basket ? `1:${b.aidenProgram.ratio} · ${basketWords(b.aidenProgram, at)}` : null, null],
    [noun, basket ? null : basketName(b.basket), null],
    ["Filter", stacked ? null : filtersWords(b.filters), null],
    ["Drink", drinkWords(b) || null, null],
    // Shared: beside each name under Who drank it.
    ["You drank", (b.drinkers?.length ?? 0) < 2 && !b.guests && b.drankMl != null ? drank.exact(b.drankMl) : null, null],
    ...(b.grindSetting == null && !bladeWords(b) ? [["Grinder", grinder, null] as [string, string | null, string | null]] : []),
  ];
  const shown = rows.filter(([, v]) => v);
  if (!shown.length && !stacked && !b.puckPrep && !b.accessories) return null;
  return (
    <section className="card brew-section" aria-label="Brewed with">
      <dl className="rows">
        {shown.map(([k, v, note]) => <div key={k}><dt>{k}</dt><dd>{v}{note && <span className="muted"> · {note}</span>}</dd></div>)}
        {stacked && <div className="rows-stack"><dt>{stacked.length > 1 || stacked[0].n > 1 ? "Filters" : "Filter"}</dt><dd><FilterStackView filters={stacked} /></dd></div>}
        {b.accessories && <div data-testid="brew-accessories"><dt>Accessories</dt><dd><AccessoryLines used={b.accessories} /></dd></div>}
        {/* Last, so it sits right above the steps. */}
        {b.puckPrep && <div><dt>Puck prep</dt><dd><PrepLines prep={b.puckPrep} /></dd></div>}
      </dl>
    </section>
  );
}
