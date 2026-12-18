// A brew's page (#/brew/log/brew-<id>): everything recorded about one brew, read-only. Your rating, tags and notes
// are changed in Details & rating (the Rate button), the brew itself in Edit; nothing here can be left unsaved.
import { fmtG, fmtRatio, ratioOf, type Step } from "../../shared/brew";
import { useMemo, useState } from "react";
import { api, type Brew } from "../api";
import { useData, useVocab, useTemp, Stars, Menu, fmtDate, fmtTime, fmtRating } from "../ui";
import { grindLabel } from "../grindui";
import { METHOD_LABELS } from "../../shared/grind";
import { fmtTarget, marginSec, targetWords } from "../../shared/target";
import { useMe } from "../Auth";
import { NAV_ICONS } from "../icons";
import { agesAt, effectiveWindow } from "../../shared/coffee";
import { askAssistant, useAssistantAvailable } from "./askAssistant";
import { AdviceCard, SliderDots } from "./Advice";
import { dateBits, peopleLine, nameList as list, useBrewDialogs } from "./BrewLog";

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
  // Just you drank it: the hero's stars already say it all.
  const others = household && !(people.length === 1 && people[0].you);
  return (
    <div className="stack coffee-page brew-page" data-testid={`brew-page-${b.id}`}>
      <section className="card coffee-hero brew-hero">
        <div className="coffee-title">
          <div className="row" style={{ gap: 14, alignItems: "center", minWidth: 0 }}>
            {bag?.photo && <img className="entry-thumb" src={bag.photo} alt="" />}
            <div className="stack tight" style={{ minWidth: 0 }}>
              <span className="eyebrow">{when.weekday} {fmtDate(b.brewedAt)} · {when.time}</span>
              <h2 className="display" data-testid="brew-page-title">{bag ? <a href={`#/brew/stash/bag-${bag.id}`}>{title}</a> : title}</h2>
              {bag?.roaster && <span className="eyebrow quiet">{bag.roaster}</span>}
            </div>
          </div>
          <Menu label={`More actions for this brew`} items={menu} />
        </div>
        <div className="brew-rated">
          {b.rating != null ? <Stars value={b.rating} /> : <span className="muted small">Not rated yet</span>}
        </div>
        {(b.brewedBy || (b.drinkers?.length ?? 0) > 1) && <p className="small muted">{peopleLine(b, me.user?.id)}</p>}
        <div className="row wrap">
          <button onClick={() => dialogs.rebrew(b)} data-testid="brew-rebrew">Re-brew</button>
          <button className={b.rating == null ? "primary" : undefined} onClick={() => dialogs.view(b)} data-testid="brew-rate">{b.rating == null ? "Rate…" : "Rating & notes"}</button>
          {canAsk && <button type="button" className="link small" data-testid="ask-brew" onClick={ask}>Ask the assistant</button>}
        </div>
      </section>

      <BrewNumbers b={b} />

      {(b.notes || b.tasteTags?.length || b.processTags?.length || Object.keys(b.sliders ?? {}).length > 0) && (
        <section className="card stack brew-section" data-testid="brew-page-cup">
          <h3 className="eyebrow">{b.brewedBy ? "Your cup" : "The cup"}</h3>
          {b.notes && <p className="entry-notes">{b.notes}</p>}
          <SliderDots values={b.sliders} />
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
                <span>{d.you ? `${d.name} (you)` : d.name}</span>
                {d.drank === false ? <span className="muted small">made it for {list(people.slice(1).map((x) => (x.you ? "you" : x.name)))}, didn't drink it</span>
                  : <span className="nobr">{d.rating != null ? `${fmtRating(d.rating)}★` : <span className="muted small">not rated yet</span>}{"tasteTags" in d && d.tasteTags?.length ? <span className="muted small"> · {d.tasteTags.join(", ")}</span> : null}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <BrewGear b={b} />
      <BrewSteps b={b} />

      {bag && that && (that.day != null || that.open != null) && (
        <section className="card stack brew-section" data-testid="brew-page-coffee">
          <h3 className="eyebrow">The coffee that day</h3>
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

/** Tags as quiet chips under a small label. */
function TagRow({ label, tags }: { label: string; tags: string[] }) {
  return (
    <div className="tag-row">
      <span className="eyebrow quiet">{label}</span>
      <div className="row wrap" style={{ gap: 6 }}>{tags.map((t) => <span key={t} className="tag-pill">{t}</span>)}</div>
    </div>
  );
}

// Small line icons for the number cards (24-unit grid, stroked like the app's glyphs).
const TILE_ICONS = {
  dose: "M9 3.5C5.5 5 4 10 6 14.5s7.5 6.5 10.5 4S20 10 17.5 6.5 12 2 9 3.5ZM10 4.5c2.5 2.5 2.5 5.5.5 8s-2 5 0 7.5",
  water: "M12 3.5s6 6.5 6 10.8a6 6 0 0 1-12 0c0-4.3 6-10.8 6-10.8Z",
  ratio: "M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM19 5 5 19",
  temp: "M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0Z",
  grind: "M12 3v3M12 18v3M3 12h3M18 12h3M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  time: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.5V12l3 2",
} as const;

type Tile = { key: keyof typeof TILE_ICONS; label: string; value: string; unit?: string; sub?: string | null; bar?: { time: number; target: number; margin: number } };

/**
 * The numbers that made the cup, a card each (like Weather's): an icon and small label, a big rounded value, a line under it.
 * The time gets a wide card with a bar showing where it landed against the target and its margin.
 */
function BrewNumbers({ b }: { b: Brew }) {
  const { gear, settings } = useData();
  const temp = useTemp();
  const espresso = gear.find((g) => g.id === b.brewerId)?.defaultMethod === "espresso" || b.method === "espresso";
  const grinderGear = gear.find((g) => g.id === b.grinderId);
  const grind = grindLabel(b, gear, false);
  const m = /^(\S+) ([^\d·]+)$/.exec(grind); // "60 clicks" → a big 60 and a small unit; anything else as written
  const bt = b.targetSec ?? null;
  const tiles: Tile[] = [
    { key: "dose", label: "Dose", value: fmtG(b.doseG), unit: "g" },
    { key: "water", label: espresso ? "Yield" : "Water", value: fmtG(b.waterG), unit: "g", sub: b.waterName },
    { key: "ratio", label: "Ratio", value: fmtRatio(ratioOf(b.doseG, b.waterG)) },
    ...(b.tempC != null ? [{ key: "temp" as const, label: "Temp", value: temp.fmt(b.tempC) }] : []),
    ...(grind !== "—" ? [{ key: "grind" as const, label: "Grind", value: m ? m[1] : grind, unit: m?.[2], sub: grinderGear?.name ?? b.grinderName }] : []),
    ...(b.totalTimeSec != null
      ? [{ key: "time" as const, label: "Time", value: fmtTime(b.totalTimeSec), sub: bt != null ? targetWords(b.totalTimeSec, bt, settings.targetMarginPct) : null,
        bar: bt != null ? { time: b.totalTimeSec, target: bt, margin: marginSec(bt, settings.targetMarginPct) } : undefined }]
      : bt != null ? [{ key: "time" as const, label: "Target", value: fmtTarget(bt) }] : []),
  ];
  return (
    <section className="brew-numbers" data-testid="brew-facts" aria-label="The numbers">
      {tiles.map((t) => (
        <div key={t.key} className={`num-tile tile-${t.key}`}>
          <span className="tile-head">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={TILE_ICONS[t.key]} /></svg>
            {t.label}
          </span>
          <span className="num">{t.value}{t.unit && <small> {t.unit}</small>}</span>
          {t.bar && <TargetBar {...t.bar} />}
          {t.sub && <span className="num-sub">{t.sub}</span>}
        </div>
      ))}
    </section>
  );
}

/** Where the brew time landed: the target's margin as a band, the target as a tick, the time as a dot. */
function TargetBar({ time, target, margin }: { time: number; target: number; margin: number }) {
  const max = Math.max(time, target + margin) * 1.15 || 1;
  const pct = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  return (
    <div className="target-bar" aria-hidden="true">
      <span className="band" style={{ left: pct(target - margin), width: `calc(${pct(target + margin)} - ${pct(target - margin)})` }} />
      <span className="tick" style={{ left: pct(target) }} />
      <span className="dot" style={{ left: pct(time) }} />
    </div>
  );
}

/** What it was brewed with: brewer, grinder, water and recipe as quiet rows. */
function BrewGear({ b }: { b: Brew }) {
  const { gear } = useData();
  const grinder = gear.find((g) => g.id === b.grinderId)?.name ?? b.grinderName;
  // The method only when it isn't the brewer's usual one (a Switch used for immersion), so an AeroPress isn't "AeroPress · AeroPress".
  const usual = gear.find((g) => g.id === b.brewerId)?.defaultMethod;
  const rows: [string, string | null, string | null][] = [
    ["Brewer", b.brewerName, b.method && b.method !== usual ? METHOD_LABELS[b.method] : null],
    ["Recipe", b.recipeName, null],
    ...(b.grindSetting == null ? [["Grinder", grinder, null] as [string, string | null, string | null]] : []),
  ];
  const shown = rows.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <section className="card brew-section" aria-label="Brewed with">
      <dl className="rows">
        {shown.map(([k, v, note]) => <div key={k}><dt>{k}</dt><dd>{v}{note && <span className="muted"> · {note}</span>}</dd></div>)}
      </dl>
    </section>
  );
}

/**
 * The steps as one timeline: time, step, grams. With a timer record the times and grams are as brewed, with what differed from
 * the plan beside them; long instructions show two lines until tapped.
 */
function BrewSteps({ b }: { b: Brew }) {
  const tl = b.timeline?.steps.length ? b.timeline : null;
  const steps: Step[] = b.steps?.length ? b.steps : (tl?.steps.map((s, i) => ({ label: `Step ${i + 1}`, atSec: s.plannedSec, targetWaterG: s.plannedG ?? null })) ?? []);
  const [open, setOpen] = useState<Set<number>>(new Set());
  if (!steps.length) return null;
  const adjusted = !!tl?.steps.some((s) => s.pouredG != null);
  const toggle = (i: number) => setOpen((o) => { const n = new Set(o); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  return (
    <section className="card stack brew-section" data-testid={tl ? "brew-page-timeline" : "brew-page-steps"}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <h3 className="eyebrow">{tl ? "Steps as brewed" : "Steps"}</h3>
        {tl?.entered && <span className="small muted" data-testid="timeline-entered">Entered after brewing, not timed</span>}
      </div>
      <ol className="timeline">
        {steps.map((s, i) => {
          const t = tl?.steps[i];
          const at = t ? t.startSec : s.atSec ?? 0;
          const off = t ? Math.round(t.startSec - t.plannedSec) : 0;
          const planned = t?.plannedG ?? s.targetWaterG ?? null;
          const grams = t?.pouredG ?? planned;
          const dg = t?.pouredG != null && planned != null ? t.pouredG - planned : 0;
          const long = (s.detail?.length ?? 0) > 90;
          // A step that adds no water (a swirl, the press) leaves the grams out instead of repeating them.
          const prevT = i > 0 ? tl?.steps[i - 1] : undefined;
          const prev = i > 0 ? (prevT?.pouredG ?? prevT?.plannedG ?? steps[i - 1].targetWaterG ?? null) : null;
          const showG = grams != null && (grams !== prev || Math.abs(dg) >= 0.05);
          return (
            <li key={i}>
              <span className="at">{fmtTime(at)}{Math.abs(off) >= 2 && <span className="diff">{off > 0 ? "+" : "−"}{Math.abs(off)} s</span>}</span>
              <div className="what">
                <span className="lbl">{s.label}</span>
                {s.detail && (long
                  ? <button type="button" className={`detail${open.has(i) ? "" : " clamp"}`} aria-expanded={open.has(i)} onClick={() => toggle(i)}>{s.detail}</button>
                  : <span className="detail">{s.detail}</span>)}
              </div>
              {showG && grams != null && <span className="g" data-testid={adjusted ? "timeline-water" : undefined}>{fmtG(grams)} g{Math.abs(dg) >= 0.05 && <span className="diff">{dg > 0 ? "+" : "−"}{fmtG(Math.abs(dg))} g</span>}</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

