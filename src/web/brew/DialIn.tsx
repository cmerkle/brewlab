// Dialing in, on a coffee's page: four tabs over that coffee's brews.
//  Best      the best cup's settings (Brew it this way) and the last few changes;
//  Settings  each number setting against an outcome (the rating or one scale) as a scatter of cups, over comparable
//            cups (filters), and the choices (recipe, water, brewer, grinder) against the coffee's average;
//  Compare the latest cup next to the previous one like it or the best one: settings, rating and scales side by side;
//  Compass   cups placed by two chosen taste scales (with clarity as the ring), with For next time;
//  Progress  the ratings cup by cup, numbered like the list of what changed before each.
// The logic is src/shared/dialin.ts; scales and rules are data (catalog/brew-vocab.json).
import { prepWords } from "../../shared/puckprep";
import { basketMost, basketWords } from "../../shared/basket";
import { filtersKey, filtersWords } from "../../shared/coffeefilter";
import { drawdownSec, filterTrial } from "../../shared/filtertime";
import { bladeWords } from "../../shared/blade";
import { groundWith, preGroundWords } from "../../shared/grindsize";
import { useMemo, useState } from "react";
import type { Brew, Gear } from "../api";
import { Switch, useData, usePref, useTemp, fmtDate, fmtRating, fmtTime } from "../ui";
import { useWidth, DriverList, rateColor } from "../insights/charts";
import { ratingDrivers } from "../../shared/insights";
import { programWords, bestCup, dialSteps, compassPoints, ratioOf, onDial, nextCup, comparePair, changesBetween, outcomesOf, outcomeOf, scatterOf, trendOf, bestGroup, applyFilter, comparableTo, filterOptions, FILTER_KEYS, ANY, type DialBrew, type DialFilter, type Outcome } from "../../shared/dialin";
import { agesAt, type BagLife } from "../../shared/coffee";
import { dialToValue, valueToDial, fmtGrind, fmtGrindNumber, stepParts } from "../../shared/grind";
import { adviseFromRules, fitBracketToAiden, stepWord, type AdviceInput, type SliderDef } from "../../shared/suggest";
import { bracketAdvice } from "../../shared/brew-trial";
import { AIDEN_PROFILES } from "../../shared/aiden";
import { methodOf } from "../grindui";
import { timelineDiffs } from "../../shared/timeline";
import { MetricCards, grindMetric, type Metric } from "../cards";
import { useBrewVocab, SliderDots } from "./Advice";
import { Seg } from "../parts";
import { useBasketNoun } from "./BasketSelect";

type Tab = "best" | "settings" | "compare" | "compass" | "progress";
const TABS: { id: Tab; label: string }[] = [{ id: "best", label: "Best" }, { id: "settings", label: "Settings" }, { id: "compare", label: "Compare" }, { id: "compass", label: "Compass" }, { id: "progress", label: "Progress" }];

export function DialIn({ bag, brews, win, dialogs }: {
  bag: BagLife; brews: Brew[]; win: { rest: number; peakEnd: number } | null;
  dialogs: { open: (b: Brew) => void; rebrew: (b: Brew) => void };
}) {
  const { gear } = useData();
  const temp = useTemp();
  const [tab, setTab] = usePref<Tab>("coffee.dialInTab", "best");
  const grind = (b: DialBrew, n: number) => fmtGrind(n, gear.find((g) => g.id === b.grinderId) ?? null);
  const noun = useBasketNoun([...brews].reverse().find((b) => b.basket)?.brewerId ?? null);
  const fmt = useMemo(() => ({ grind, temp: (c: number) => temp.fmt(c), basket: noun }), [gear, temp, noun]); // eslint-disable-line react-hooks/exhaustive-deps
  const filter = useDialFilter(brews);
  const rated = brews.filter((b) => b.rating != null);
  if (!rated.length) return (
    <section className="card dial-in" data-testid="coffee-dial-in">
      <div className="card-head"><h3>Dialing in</h3></div>
      <p className="muted small" data-testid="dial-empty">Rate your cups of this coffee and this shows your best cup so far, how each setting went, where your cups landed (sour or bitter, weak or strong) and what to change next.</p>
    </section>
  );
  return (
    <section className="card dial-in" data-testid="coffee-dial-in">
      <div className="card-head"><h3>Dialing in</h3></div>
      <Seg tabs className="dial-tabs" label="Dialing in view" value={tab} onChange={setTab} options={TABS.map((t) => [t.id, t.label, { testId: `dial-tab-${t.id}` }] as const)} />
      <div role="tabpanel" className="dial-panel" aria-label={TABS.find((t) => t.id === tab)!.label}>
        {tab === "best" && <DialSummary rated={rated} />}
        {tab === "best" && <BestTab bag={bag} brews={brews} fmt={fmt} gear={gear} dialogs={dialogs} onAll={() => setTab("progress")} />}
        {tab === "settings" && <SettingsTab bag={bag} filter={filter} gear={gear} win={win} fmt={fmt} dialogs={dialogs} />}
        {tab === "compare" && <CompareTab bag={bag} brews={brews} gear={gear} fmt={fmt} dialogs={dialogs} />}
        {tab === "compass" && <CompassTab bag={bag} brews={brews} gear={gear} fmt={fmt} dialogs={dialogs} />}
        {tab === "progress" && <ProgressTab bag={bag} brews={brews} gear={gear} fmt={fmt} dialogs={dialogs} />}
      </div>
    </section>
  );
}

/** The coffee's average, best and latest rating, large. */
function DialSummary({ rated }: { rated: Brew[] }) {
  const latest = rated.reduce((m, b) => (b.brewedAt > m.brewedAt ? b : m));
  return (
    <MetricCards label="Rating summary" testId="dial-summary" className="dial-summary" tiles={[
      { key: "cup", label: "Rated cups", value: String(rated.length) },
      { key: "rating", label: "Average", value: `${(rated.reduce((a, b) => a + b.rating!, 0) / rated.length).toFixed(1)}★` },
      { key: "rating", label: "Best", value: `${fmtRating(Math.max(...rated.map((b) => b.rating!)))}★` },
      { key: "time", label: "Latest", value: `${fmtRating(latest.rating!)}★`, sub: fmtDate(latest.brewedAt) },
    ]} />
  );
}

/** A rating's colour on the red (1★ and below) → green (5★) ramp (theme tokens --rate-0…4, mixed between neighbours). */

/** One row of a side-by-side: label, the value as shown, and how cup a differs from cup b in words ("+2°C"), when it can say. */
type CmpRow = { label: string; get: (x: Brew) => string | null; change?: (a: Brew, b: Brew) => string | null };
const signed = (n: number, digits = 0) => `${n > 0 ? "+" : "−"}${Math.abs(n).toFixed(digits).replace(/\.0+$/, "")}`;
/** The settings of two cups side by side, in one order for the Compare tab and Next cup. */
function cmpRows(bag: BagLife, gear: Gear[], fmt: Fmt): CmpRow[] {
  const day = (x: Brew) => { const d = agesAt(bag, new Date(x.brewedAt)).day; return d == null ? null : Math.floor(d); };
  const num = (t: string) => parseFloat(t.replace(/[^0-9.\-]/g, ""));
  return [
    { label: "Grinder", get: (x) => x.grinderName },
    { label: "Grind", get: (x) => preGroundWords(x) ?? bladeWords(x) ?? (x.grindSetting != null ? fmt.grind(x, x.grindSetting) : null), change: (a, b) => {
      if (a.grindTimeSec != null && b.grindTimeSec != null && a.grindTimeSec !== b.grindTimeSec) return `${signed(a.grindTimeSec - b.grindTimeSec)} s`;
      if (a.grindSetting == null || b.grindSetting == null || (a.grinderId ?? a.grinderName) !== (b.grinderId ?? b.grinderName)) return null;
      const g = gear.find((x) => x.id === a.grinderId) ?? null;
      const dv = g ? dialToValue(g, a.grindSetting) - dialToValue(g, b.grindSetting) : a.grindSetting - b.grindSetting;
      if (Math.abs(dv) < 1e-6) return null;
      if (stepParts(g?.grindRanges?.step)) return `${dv > 0 ? "+" : "−"}${fmtGrindNumber(Math.abs(dv), g)}`;
      const shown = fmt.grind(a, a.grindSetting), unit = shown.replace(/^[^A-Za-z]*/, "");
      return `${signed(dv, Number.isInteger(dv) ? 0 : 1)}${unit ? ` ${unit}` : ""}`;
    } },
    { label: "Water temp", get: (x) => (x.tempC != null ? fmt.temp(x.tempC) : null), change: (a, b) => {
      if (a.tempC == null || b.tempC == null) return null;
      const ta = fmt.temp(a.tempC), dv = num(ta) - num(fmt.temp(b.tempC));
      return Math.abs(dv) < 0.05 ? null : `${signed(dv, Number.isInteger(dv) ? 0 : 1)}${ta.match(/°[CF]/)?.[0] ?? ""}`;
    } },
    { label: "Ratio", get: (x) => (ratioOf(x) != null ? `1:${ratioOf(x)}` : null), change: (a, b) => {
      const ra = ratioOf(a), rb = ratioOf(b);
      if (ra == null || rb == null || Math.abs(ra - rb) < 0.05) return null;
      return `${signed((ra / rb - 1) * 100)}% water per gram`;
    } },
    { label: "Dose", get: (x) => `${Math.round(x.doseG * 10) / 10} g`, change: (a, b) => (Math.abs(a.doseG - b.doseG) < 0.05 ? null : `${signed(a.doseG - b.doseG, 1)} g`) },
    // Steps that went differently from the plan (`timelineDiffs`); "as planned" for a recorded brew that didn't.
    { label: "Steps", get: (x) => (timelineDiffs(x.timeline, x.steps).join(" · ") || (x.timeline ? "as planned" : null)) },
    { label: "Aiden pours", get: programWords },
    { label: "Brew time", get: (x) => (x.totalTimeSec != null ? mmss(x.totalTimeSec) : null), change: (a, b) => (a.totalTimeSec == null || b.totalTimeSec == null || a.totalTimeSec === b.totalTimeSec ? null : `${signed(a.totalTimeSec - b.totalTimeSec)} s`) },
    { label: "Off roast", get: (x) => { const d = day(x); return d == null ? null : `day ${d}`; }, change: (a, b) => { const da = day(a), db = day(b); return da == null || db == null || da === db ? null : `${signed(da - db)} day${Math.abs(da - db) === 1 ? "" : "s"}`; } },
    { label: "Recipe", get: (x) => x.recipeName },
    { label: "Brewer", get: (x) => x.brewerName },
    { label: "Water", get: (x) => x.waterName },
    { label: fmt.basket, get: (x) => basketWords(x.basket) },
    { label: "Puck prep", get: (x) => prepWords(x.puckPrep) },
    { label: "Filter", get: (x) => filtersWords(x.filters) },
  ];
}

type Fmt = { grind: (b: DialBrew, n: number) => string; temp: (c: number) => string; basket: string };

function BestTab({ bag, brews, fmt, gear, dialogs, onAll }: { bag: BagLife; brews: Brew[]; fmt: Fmt; gear: Gear[]; dialogs: { open: (b: Brew) => void; rebrew: (b: Brew) => void }; onAll: () => void }) {
  const best = bestCup(brews)!;
  const b = best.brew;
  const day = agesAt(bag, new Date(b.brewedAt)).day;
  const { settings } = useData();
  // Next cup already has the button when it's this very cup it says to brew.
  const saidAbove = nextCup(brews, fmt, settings.freshness.goodRating)?.target?.id === b.id;
  const steps = dialSteps(brews, fmt).filter((s) => s.changes.length).slice(-1);
  const tc = b.tempC != null ? fmt.temp(b.tempC) : null;
  const ratio = ratioOf(b);
  const tiles: Metric[] = [
    ...(b.grindSetting != null ? [{ key: "grind" as const, label: "Grind", ...grindMetric(fmt.grind(b, b.grindSetting)), sub: null }] : b.preGround || bladeWords(b) ? [{ key: "grind" as const, label: "Grind", ...grindMetric(preGroundWords(b) ?? bladeWords(b)!) }] : []),
    ...(tc ? [{ key: "temp" as const, label: "Temp", value: tc.replace(/\s*°[CF]$/, ""), unit: tc.match(/°[CF]$/)?.[0] }] : []),
    ...(ratio != null ? [{ key: "ratio" as const, label: "Ratio", value: `1:${ratio}` }] : []),
    { key: "dose", label: "Dose", value: String(Math.round(b.doseG * 10) / 10), unit: "g" },
    ...(b.totalTimeSec != null ? [{ key: "time" as const, label: "Brew time", value: fmtTime(b.totalTimeSec) }] : []),
    ...(day != null ? [{ key: "bag" as const, label: "Off roast", value: String(Math.floor(day)), unit: Math.floor(day) === 1 ? "day" : "days" }] : []),
  ];
  const how = [b.recipeName, b.brewerName, b.grinderName, b.waterName, basketWords(b.basket), filtersWords(b.filters)].filter(Boolean).join(" · ");
  return (
    <div className="stack" data-testid="dial-best">
      <NextCupCard bag={bag} brews={brews} gear={gear} fmt={fmt} dialogs={dialogs} />
      <div className="dial-best">
        <div className="dial-best-head">
          <span className="eyebrow">{best.same > 1 ? "Best so far" : "Your top cup"}</span>
          <span className="num-featured" data-testid="dial-best-rating">{fmtRating(b.rating!)}★</span>
          <span className="muted small">{best.same > 1 ? `${best.same} cups made this way, ${best.avg.toFixed(1)}★ on average` : fmtDate(b.brewedAt)}</span>
        </div>
        <MetricCards label="Best cup's settings" className="dial-summary dial-best-tiles" tiles={tiles} />
        {how && <p className="muted small">{how}</p>}
        <SliderDots values={b.sliders} compact />
        <div className="row wrap">
          {!saidAbove && <button className="primary" onClick={() => dialogs.rebrew(b)} data-testid="dial-brew-best">Brew it this way</button>}
          <button onClick={() => dialogs.open(b)}>Open that brew</button>
        </div>
      </div>
      {steps.length > 0 && (
        <div className="dial-latest">
          <h4 className="eyebrow">Latest change</h4>
          <ol className="dial-steps">{steps.map((s) => <StepRow key={s.n} s={s} fmt={fmt} onOpen={() => dialogs.open(s.brew)} />)}</ol>
          <button className="link small" onClick={onAll}>Every cup in order</button>
        </div>
      )}
    </div>
  );
}

/** How many changes a row names before "+N more" (the rest are in its label for screen readers, and on the brew). */
const BRIEF_CHANGES = 2;
function StepRow({ s, fmt, onOpen, landed, full = false }: { s: ReturnType<typeof dialSteps<Brew>>[number]; fmt: Fmt; onOpen: () => void; landed?: string; full?: boolean }) {
  const b = s.brew;
  const first = [preGroundWords(b) ?? bladeWords(b)?.toLowerCase() ?? (b.grindSetting != null ? fmt.grind(b, b.grindSetting) : null), b.tempC != null ? fmt.temp(b.tempC) : null, ratioOf(b) != null ? `1:${ratioOf(b)}` : null, `${b.doseG} g`].filter(Boolean).join(", ");
  const what = s.n === 1 ? `First cup · ${first}` : s.changes.length ? s.changes.map((c) => c.text).join(" · ") : "Same again";
  const more = full || s.n === 1 ? 0 : Math.max(0, s.changes.length - BRIEF_CHANGES);
  const shownWhat = more ? `${s.changes.slice(0, BRIEF_CHANGES).map((c) => c.text).join(" · ")} · +${more} more` : what;
  const d = s.delta;
  return (
    <li>
      <button type="button" className="dial-step" onClick={onOpen} aria-label={`Cup ${s.n}, ${fmtDate(s.brew.brewedAt)}: ${landed ? `${landed}. ` : ""}${what}. ${fmtRating(s.brew.rating!)} stars${d ? `, ${Math.abs(d).toFixed(1)} ${d > 0 ? "up" : "down"}` : ""}`}>
        <span className="dial-n" aria-hidden="true">{s.n}</span>
        <span className="dial-what">{landed && <span className="dial-landed block">{landed}</span>}<span className={what === "Same again" ? "muted" : landed ? "small" : ""} aria-hidden="true">{shownWhat}</span><span className="muted small block">{fmtDate(s.brew.brewedAt)}</span></span>
        <strong>{fmtRating(s.brew.rating!)}★</strong>
        <span className={`dial-delta small${d && d > 0 ? " up" : ""}`}>{d == null ? "" : d === 0 ? "±0" : `${d > 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(1)}`}</span>
      </button>
    </li>
  );
}

/* ---------------- Next cup ---------------- */

/**
 * What to do next (shared by Best and Compass): repeat the latest cup, go back to a better one like it, or change one
 * thing (the first change For next time's rules give for the latest cup's scales and rating), the rest held.
 */
function NextCupCard({ bag, brews, gear, fmt, dialogs }: { bag: BagLife; brews: Brew[]; gear: Gear[]; fmt: Fmt; dialogs: { open: (b: Brew) => void; rebrew: (b: Brew) => void } }) {
  const vocab = useBrewVocab();
  const { settings, brews: log, filters } = useData();
  const good = settings.freshness.goodRating;
  const next = useMemo(() => nextCup(brews, fmt, good), [brews, fmt, good]);
  if (!next || !vocab) return null;
  const L = next.latest;
  const grinder = gear.find((g) => g.id === L.grinderId) ?? null;
  const trial = (b: Brew) => ({ ...b, method: methodOf(b, gear) });
  // A machine that pours by itself gets no advice about pouring, and an Aiden only what it can be set to (like For next time).
  const brewer = gear.find((g) => g.id === L.brewerId && g.type === "brewer"), programmed = brewer?.profiles === AIDEN_PROFILES, automatic = !programmed && Boolean(brewer?.automatic);
  const input: AdviceInput = {
    ratings: [L.rating!], tasteTags: L.tasteTags, processTags: L.processTags, sliders: [L.sliders ?? {}], steps: L.steps,
    doseG: L.doseG, waterG: L.waterG, tempC: L.tempC, grindSetting: L.grindSetting, method: methodOf(L, gear), grinder,
    totalTimeSec: L.totalTimeSec ?? L.timeline?.finishSec, targetSec: L.targetSec, targetMarginPct: settings.targetMarginPct,
    filterTrial: filterTrial(trial(L), log.filter((b) => b.mine !== false && b.recipeId != null && b.recipeId === L.recipeId && b.brewedAt <= L.brewedAt).map(trial), filters, brewer ?? null, grinder),
    maxDoseG: basketMost(L.basket, vocab?.basketRoomG ?? 0), ground: L.preGround, programmed, automatic, ...(programmed ? { aidenWater: settings.aidenWater } : {}),
  };
  const advice = fitBracketToAiden(bracketAdvice(trial(L), brews.filter((b) => b.mine !== false).map(trial), grinder, vocab), input) ?? adviseFromRules(input, vocab, settings.brewAdvice.belowRating);
  const one = advice.changes[0] ?? null;
  // The rule's numbers when it has them: "Grind finer: 22 → 21 clicks".
  const nums = one?.kind === "filter" ? `${filtersWords(one.fromFilters)} → ${filtersWords(one.filters)}` : one && one.from != null && one.to != null
    ? one.kind === "grind" ? `${fmt.grind(L, one.from).replace(/\s+[A-Za-z][A-Za-z ]*$/, "")} → ${fmt.grind(L, one.to)}`
      : one.kind === "temp" ? `${fmt.temp(one.from).replace(/\s*°[CF]$/, "")} → ${fmt.temp(one.to)}`
        : one.kind === "dose" || one.kind === "water" ? `${Math.round(one.from * 10) / 10} → ${Math.round(one.to * 10) / 10} g` : null
    : null;
  const oneText = one ? `${one.text.replace(/[.\s]+$/, "")}${nums ? ` (${nums})` : ""}` : null;
  const held = (skip: string | null) => [
    preGroundWords(L)?.toLowerCase() ?? (skip !== "grind" ? bladeWords(L)?.toLowerCase() : null) ?? (skip !== "grind" && L.grindSetting != null ? fmt.grind(L, L.grindSetting) : null),
    skip !== "temp" && L.tempC != null ? fmt.temp(L.tempC) : null,
    skip !== "dose" && skip !== "water" && ratioOf(L) != null ? `1:${ratioOf(L)}` : null,
    skip !== "dose" ? `${Math.round(L.doseG * 10) / 10} g` : null,
  ].filter(Boolean).join(", ");
  const when = (b: Brew) => `${fmtDate(b.brewedAt)}, ${fmtRating(b.rating!)}★`;
  const t = next.target;
  return (
    <div className={`dial-next dial-next-${next.kind}`} data-testid="dial-next">
      <span className="eyebrow">Next cup</span>
      {next.kind === "repeat" && <>
        <strong className="dial-next-head">Brew it the same way</strong>
        <p>Your latest cup ({when(L)}) is as good as any {next.comparable ? "like it" : "so far"}.</p>
        {oneText && advice.diagnosis !== "good" && <p className="muted small">If you want to try something: {oneText.replace(/^./, (c) => c.toLowerCase())}.</p>}
      </>}
      {next.kind === "back" && t && <>
        <strong className="dial-next-head">Go back to your best</strong>
        <p>{fmtDate(t.brewedAt)} rated {fmtRating(t.rating!)}★, your latest {fmtRating(L.rating!)}★. To get back, change:</p>
        <table className="data-table dial-next-back" data-testid="dial-next-back">
          <thead><tr><th /><th>Latest</th><th>Best</th></tr></thead>
          <tbody>{cmpRows(bag, gear, fmt).filter((row) => (row.get(L) ?? "") !== (row.get(t) ?? "")).map((row) => (
            <tr key={row.label}><th scope="row">{row.label}</th><td>{row.get(L) ?? "—"}</td><td><strong>{row.get(t) ?? "—"}</strong></td></tr>
          ))}</tbody>
        </table>
        <p className="muted small">Everything else the same.</p>
        {oneText && <p className="muted small">Or keep dialing in from your latest: {oneText.replace(/^./, (c) => c.toLowerCase())}.</p>}
      </>}
      {next.kind === "same" && t && (() => {
        // What did differ, outside the settings: brew time and days off roast, when both cups have them.
        const other = cmpRows(bag, gear, fmt).filter((row) => (row.label === "Brew time" || row.label === "Off roast") && row.get(L) != null && row.get(t) != null && row.get(L) !== row.get(t));
        const tasted = (vocab.sliders ?? []).filter((s) => !s.retired && s.kind === "dialIn" && L.sliders?.[s.id] != null && L.sliders[s.id] !== (s.target === "high" ? 5 : 3)).map((s) => stepWord(s, L.sliders![s.id]));
        return <>
          <strong className="dial-next-head">Same settings as your best</strong>
          <p data-testid="dial-next-same">Your latest ({fmtRating(L.rating!)}★) used exactly the settings of your {fmtRating(t.rating!)}★ cup on {fmtDate(t.brewedAt)}, so they probably weren't the difference.
            {other.length > 0 ? <> What did differ: {other.map((row) => `${row.label.toLowerCase()} ${row.get(L)} (best: ${row.get(t)})`).join(", ")}.</> : null}
            {" "}{programmed || automatic ? "Grind consistency" : "Pouring, grind consistency"} or the coffee's age is likelier. Brew it the same way again before changing anything.</p>
          {oneText && <p className="muted small">If it's {tasted.length ? tasted.join(" and ") : "off"} again, then: {oneText.replace(/^./, (c) => c.toLowerCase())}.</p>}
        </>;
      })()}
      {next.kind === "adjust" && <>
        <strong className="dial-next-head">Keep dialing in</strong>
        {oneText && advice.diagnosis !== "unclear"
          ? <p><span data-testid="dial-next-one">{oneText}</span>. Keep the rest as your latest cup{held(one?.kind ?? null) ? ` (${held(one?.kind ?? null)})` : ""}, so you can tell what it did.</p>
          : <p>Your latest cup ({when(L)}) doesn't say which way to go. Answer How it brewed on it (sour or bitter, weak or strong) and this can suggest one thing to change.</p>}
      </>}
      <p className="muted small" data-testid="dial-next-evidence">
        {next.kind !== "adjust" && t ? (next.support > 1 ? `${next.support} cups made exactly this way, ${next.avg!.toFixed(1)}★ on average. ` : "Only one cup made exactly this way, so brew it again to be sure. ") : ""}
        {next.comparable ? `From ${next.pool} cups with the same brewer and grinder as your latest.` : next.pool === 1 ? "From your one rated cup." : `From all ${next.pool} rated cups.`}
        {one && next.kind !== "repeat" && next.kind !== "same" ? one.kind === "filter" ? ` ${one.why}` : " The change is a rule of thumb from For next time, not a measurement." : ""}
      </p>
      {next.multi.length > 0 && <p className="dial-next-warn small" data-testid="dial-next-multi"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4 2.5 20h19L12 4ZM12 10v4.5M12 17.5h.01" /></svg> Your latest cup changed {next.multi.length} things at once ({next.multi.map((c) => c.field === "temp" ? "temperature" : c.field === "water" ? "water recipe" : c.field === "program" ? "the Aiden's pours" : c.field).join(", ")}), so it's hard to tell which one made the difference.</p>}
      <div className="row wrap">
        {t && <button className="primary" onClick={() => dialogs.rebrew(t)} data-testid="dial-next-brew">Brew it this way</button>}
        {next.kind === "adjust" && <button onClick={() => dialogs.rebrew(L)} data-testid="dial-next-brew">Start from your latest</button>}
        <button className="link small" onClick={() => dialogs.open(t ?? L)}>Open that brew</button>
      </div>
    </div>
  );
}

/* ---------------- Settings ---------------- */

/** Another filter drains differently, so grind says less where these cups used more than one. */
export const mixedFilters = (cups: Pick<Brew, "filters">[]) => new Set(cups.map((b) => filtersKey(b.filters)).filter((k) => k != null)).size > 1;
export const MIXED_FILTERS = "different filters";

type FilterMode = "comparable" | "all" | "custom";
const FILTER_LABELS: Record<keyof DialFilter, string> = { brewer: "Brewer", grinder: "Grinder", recipe: "Recipe", water: "Water recipe", basket: "Basket", filter: "Filter" };

/**
 * Which cups the analysis uses: like the latest rated cup (same brewer, grinder and filter), all of them, or chosen by hand.
 * Starts on "like the latest" when that still leaves 4 cups, else all. Shared by the tabs that use it.
 */
function useDialFilter(brews: Brew[]) {
  const rated = useMemo(() => brews.filter((b) => b.rating != null), [brews]);
  const latest = useMemo(() => [...rated].sort((a, b) => b.brewedAt.localeCompare(a.brewedAt))[0] ?? null, [rated]);
  const like = useMemo(() => (latest ? comparableTo(latest) : ANY), [latest]);
  const likeN = useMemo(() => applyFilter(rated, like).length, [rated, like]);
  const [chosen, setMode] = useState<FilterMode | null>(null);
  const [custom, setCustom] = useState<DialFilter | null>(null);
  const mode: FilterMode = chosen ?? (likeN >= 4 ? "comparable" : "all");
  const filter = mode === "comparable" ? like : mode === "custom" ? custom ?? like : ANY;
  const cups = useMemo(() => applyFilter(brews, filter), [brews, filter]);
  // Nothing to choose between when every cup was made with the same brewer, grinder, recipe and water.
  const varied = (Object.keys(FILTER_KEYS) as (keyof DialFilter)[]).some((k) => new Set(rated.map(FILTER_KEYS[k])).size > 1);
  return { mode, setMode, filter, setCustom, cups, rated, latest, like, varied };
}

function FilterBar({ f }: { f: ReturnType<typeof useDialFilter> }) {
  const noun = useBasketNoun(f.latest?.brewerId ?? null);
  const n = f.cups.filter((b) => b.rating != null).length;
  const latest = f.latest;
  const what = f.mode === "comparable" && latest ? [latest.brewerName ?? "no brewer", groundWith(latest) ?? "no grinder", basketWords(latest.basket), filtersWords(latest.filters)].filter(Boolean).join(" · ") : null;
  if (!f.varied) return <p className="muted small" data-testid="dial-cups">{n} rated cup{n === 1 ? "" : "s"}, all made with the same gear, recipe, water and filter.</p>;
  return (
    <div className="dial-filter" data-testid="dial-filter">
      <Seg className="dial-filter-mode" label="Which cups" value={f.mode} onChange={(m) => { if (m === "custom" && f.mode !== "custom") f.setCustom(f.filter); f.setMode(m); }}
        options={([["comparable", "Same setup"], ["all", "All cups"], ["custom", "Choose…"]] as [FilterMode, string][]).map(([m, l]) => [m, l, { testId: `dial-filter-${m}` }] as const)} />
      {f.mode === "custom" && (
        <div className="dial-filter-picks">
          {(Object.keys(FILTER_LABELS) as (keyof DialFilter)[]).map((k) => {
            const opts = filterOptions(f.rated, k);
            if (opts.length < 2) return null;
            return (
              <label key={k} className="dial-filter-pick">
                <span className="muted small">{k === "basket" ? noun : FILTER_LABELS[k]}</span>
                <select value={f.filter[k] == null ? "" : `=${f.filter[k]}`} onChange={(e) => f.setCustom({ ...f.filter, [k]: e.target.value === "" ? null : e.target.value.slice(1) })} data-testid={`dial-filter-${k}`}>
                  <option value="">Any</option>
                  {/* From Same setup: that filter, with the cups that don't say. */}
                  {f.filter[k]?.startsWith("~") && <option value={`=${f.filter[k]}`}>{k === "basket" ? basketWords(f.latest?.basket) : filtersWords(f.latest?.filters)} or not recorded</option>}
                  {opts.map((o) => <option key={o.value} value={`=${o.value}`}>{o.label} ({o.n})</option>)}
                </select>
              </label>
            );
          })}
        </div>
      )}
      <p className="muted small" data-testid="dial-cups">{n} of {f.rated.length} rated cups{what ? ` made like your latest: ${what}` : ""}.
        {f.mode !== "all" && n < 4 && f.rated.length > n && <> Only {n} so far: <button type="button" className="link small" onClick={() => f.setMode("all")} data-testid="dial-filter-use-all">use all {f.rated.length}</button>.</>}</p>
    </div>
  );
}

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
/** The blade grinders these cups were timed on (FILTER_KEYS.grinder). */
const timedOn = (cups: Brew[]) => [...new Set(cups.filter((b) => !b.preGround && b.grindTimeSec != null).map(FILTER_KEYS.grinder))];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function SettingsTab({ bag, filter, gear, win, fmt, dialogs }: { bag: BagLife; filter: ReturnType<typeof useDialFilter>; gear: Gear[]; win: { rest: number; peakEnd: number } | null; fmt: Fmt; dialogs: { open: (b: Brew) => void } }) {
  const vocab = useBrewVocab();
  const temp = useTemp();
  const outcomes = useMemo(() => outcomesOf(vocab?.sliders ?? []), [vocab]);
  const [outcomeId, setOutcome] = usePref<string>("coffee.dialOutcome", "rating");
  const outcome = outcomes.find((o) => o.id === outcomeId) ?? outcomes[0];
  const scaleDef = vocab?.sliders.find((s) => s.id === outcome.id) ?? null;
  const say = (v: number) => (scaleDef ? cap(stepWord(scaleDef, Math.round(v))) : `${fmtRating(v)}★`);
  const [asTable, setAsTable] = useState(false);
  const cups = filter.cups;

  const charts = useMemo(() => {
    const out: { id: string; label: string; unit: string; x: (b: Brew) => number | null; show: (v: number) => string; cups: Brew[]; offDial: number; band?: [number, number] }[] = [];
    // Grind: one chart per grinder, on its own dial; settings that can't exist on that dial are left out and counted.
    for (const key of [...new Set(cups.filter((b) => b.grindSetting != null).map(FILTER_KEYS.grinder))]) {
      const mine = cups.filter((b) => FILTER_KEYS.grinder(b) === key);
      const g = gear.find((x) => x.id === mine[0].grinderId) ?? null;
      const show = (v: number) => fmtGrind(g ? valueToDial(g, v) : v, g);
      const alike = new Map<string, number>(); // settings the dial shows the same way are one value
      const x = (b: Brew) => {
        if (FILTER_KEYS.grinder(b) !== key || b.grindSetting == null || !onDial(b.grindSetting, g)) return null;
        const v = g ? dialToValue(g, b.grindSetting) : b.grindSetting, k = show(v);
        if (!alike.has(k)) alike.set(k, v);
        return alike.get(k)!;
      };
      out.push({ id: `grind-${key}`, label: "Grind", unit: mine[0].grinderName ?? "", x, show, cups: mine, offDial: mine.filter((b) => b.grindSetting != null && !onDial(b.grindSetting, g)).length });
    }
    // A blade grinder has no dial: its cups by how long it ran.
    for (const key of timedOn(cups)) {
      const mine = cups.filter((b) => FILTER_KEYS.grinder(b) === key);
      out.push({ id: `grind-time-${key}`, label: "Grind time", unit: mine[0].grinderName ?? "", x: (b) => (FILTER_KEYS.grinder(b) === key ? b.grindTimeSec ?? null : null), show: mmss, cups: mine, offDial: 0 });
    }
    const day = (b: Brew) => { const d = agesAt(bag, new Date(b.brewedAt)).day; return d == null ? null : Math.floor(d); };
    out.push({ id: "temp", label: "Water temperature", unit: "", x: (b) => b.tempC, show: (v) => temp.fmt(v), cups, offDial: 0 });
    out.push({ id: "ratio", label: "Ratio", unit: "water per gram", x: (b) => ratioOf(b), show: (v) => `1:${v}`, cups, offDial: 0 });
    out.push({ id: "dose", label: "Dose", unit: "", x: (b) => b.doseG, show: (v) => `${Math.round(v * 10) / 10} g`, cups, offDial: 0 });
    out.push({ id: "age", label: "Days off roast", unit: "", x: day, show: (v) => `day ${v}`, cups, offDial: 0, band: win ? [win.rest, win.peakEnd] : undefined });
    out.push({ id: "time", label: "Brew time", unit: "", x: (b) => b.totalTimeSec ?? null, show: mmss, cups, offDial: 0 });
    out.push({ id: "drawdown", label: "Last pour to finish", unit: "from the brew timer", x: drawdownSec, show: mmss, cups, offDial: 0 });
    return out.map((c) => ({ ...c, s: scatterOf(c.cups, c.x, outcome.id) }));
  }, [cups, gear, bag, win, temp, outcome.id]);
  const shown = charts.filter((c) => new Set(c.s.points.map((p) => p.x)).size >= 2);
  // A setting every cup shared says what was held the same.
  // Held the same: a setting at one value across 2+ cups — and a grind only when every cup used that grinder.
  const grindCharts = charts.filter((c) => c.id.startsWith("grind-")).length;
  const held = charts.filter((c) => c.s.points.length >= 2 && new Set(c.s.points.map((p) => p.x)).size === 1 && (!c.id.startsWith("grind-") || grindCharts === 1)).map((c) => `${c.label === "Grind" ? `${c.unit} ` : c.label === "Grind time" ? "ground " : ""}${c.show(c.s.points[0].x)}`);
  const withOutcome = cups.filter((b) => outcomeOf(b, outcome.id) != null).length;

  const choices = useMemo(() => ratingDrivers(cups, (b) => outcomeOf(b, outcome.id), [
    { id: "recipe", label: "Recipe", get: (b) => b.recipeName ?? "No recipe" },
    { id: "water", label: "Water recipe", get: (b) => b.waterName ?? "No water recipe" },
    { id: "basket", label: fmt.basket, get: (b) => basketWords(b.basket) },
    { id: "prep", label: "Puck prep", get: (b) => prepWords(b.puckPrep) },
    { id: "filter", label: "Filter", get: (b) => filtersWords(b.filters) },
    { id: "brewer", label: "Brewer", get: (b) => b.brewerName },
    { id: "grinder", label: "Grinder", get: groundWith },
  ], 8), [cups, outcome.id]);

  return (
    <div className="stack" data-testid="dial-settings">
      <FilterBar f={filter} />
      <div className="dial-outcome">
        <label htmlFor="dial-outcome">Compare each setting with</label>
        <select id="dial-outcome" value={outcome.id} onChange={(e) => setOutcome(e.target.value)} data-testid="dial-outcome">
          {outcomes.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        {withOutcome > 0 && <button type="button" className="link small" aria-pressed={asTable} onClick={() => setAsTable((t) => !t)} data-testid="dial-settings-table">{asTable ? "Charts" : "Table"}</button>}
      </div>
      <p className="muted small" data-testid="dial-outcome-n">
        {withOutcome} cup{withOutcome === 1 ? "" : "s"} {outcome.scale ? `answered ${outcome.label}` : "rated"}
        {outcome.scale && cups.length > withOutcome ? `; ${cups.length - withOutcome} without an answer left out` : ""}.
        {shown.length > 0 && !asTable && <>{" "}Tap a dot to open its cup{shown.some((c) => c.s.groups.length) ? "; a bar is the average at that setting" : ""}.</>}
      </p>
      {shown.length > 0 && !asTable && (
        <div className="dial-legend muted small" aria-hidden="true" data-testid="dial-rate-legend">
          <span>Dot color: 1★</span><i className="rate-ramp" /><span>5★</span>{outcome.scale && cups.some((b) => b.rating == null && outcomeOf(b, outcome.id) != null) && <span>· hollow = not rated</span>}
        </div>
      )}
      {asTable && withOutcome > 0 ? <SettingsTable cups={cups} charts={charts} outcome={outcome} say={say} /> : shown.length ? (
        <div className="dial-scatters">
          {shown.map((c) => {
            const best = outcome.scale ? null : bestGroup(c.s.groups);
            return (
              <figure key={c.id} className="dial-scatter" data-testid="dial-scatter">
                <figcaption><span><strong>{c.label}</strong> {c.unit && <span className="muted small">{c.unit}</span>}</span><span className="muted small">{c.s.points.length} cups</span></figcaption>
                <Scatter id={c.id} points={c.s.points} groups={c.s.groups} show={c.show} outcome={outcome} say={say} band={c.band} onOpen={dialogs.open} />
                <p className="muted small dial-scatter-note">
                  {best ? <>Best so far: <strong className="text">{c.show(best.x)}</strong>, {best.avg.toFixed(1)}★ over {best.n} cups</> : null}
                  {c.band ? <>{best ? " · " : ""}Shaded: peak window</> : null}
                  {c.offDial ? <>{best || c.band ? " · " : ""}{c.offDial} left out: not a setting on this grinder's dial</> : null}
                  {c.id.startsWith("grind-") && mixedFilters(c.s.points.map((p) => p.brew)) ? <>{best || c.offDial ? " · " : ""}{MIXED_FILTERS}</> : null}
                </p>
              </figure>
            );
          })}
        </div>
      ) : <p className="muted">{withOutcome ? "Every cup here was made the same way, so there's nothing to compare yet. Change one thing next time and it shows here." : outcome.scale ? `No cup here has an answer for ${outcome.label} yet.` : "No rated cups here yet."}</p>}
      {held.length > 0 && !asTable && <p className="muted small" data-testid="dial-held">The same in every cup: {held.join(" · ")}.</p>}
      {choices.dims.map((d) => (
        <div key={d.id}>
          <h4 className="eyebrow">{d.label}</h4>
          <DriverList rows={d.rows} overall={choices.overall!} few={2} averageLabel="this coffee"
            {...(outcome.scale ? { unit: "", ends: [outcome.low, outcome.high] as [string, string] } : {})} />
        </div>
      ))}
      {choices.dims.some((d) => d.rows.some((r) => r.n < 2)) && <p className="muted small" data-testid="dial-paler">Paler: only one cup, so take it lightly.</p>}
    </div>
  );
}

/** Every cup in the analysis with its settings and the outcome: the charts' table view. */
function SettingsTable({ cups, charts, outcome, say }: { cups: Brew[]; charts: { id: string; label: string; unit: string; x: (b: Brew) => number | null; show: (v: number) => string }[]; outcome: Outcome; say: (v: number) => string }) {
  const cols = charts.filter((c) => cups.some((b) => c.x(b) != null));
  const rows = [...cups].sort((a, b) => a.brewedAt.localeCompare(b.brewedAt));
  return (
    <div className="table-wrap">
      <table className="data-table dial-table" data-testid="dial-table">
        <thead><tr><th>Cup</th>{cols.map((c) => <th key={c.id} className="num">{c.label === "Grind" ? `Grind (${c.unit})` : c.label}</th>)}<th className="num">{outcome.label}</th></tr></thead>
        <tbody>{rows.map((b) => {
          const y = outcomeOf(b, outcome.id);
          return <tr key={b.id}><td>{fmtDate(b.brewedAt)}</td>{cols.map((c) => { const v = c.x(b); return <td key={c.id} className="num">{v == null ? "—" : c.show(v)}</td>; })}<td className="num">{y == null ? "—" : say(y)}</td></tr>;
        })}</tbody>
      </table>
    </div>
  );
}

/**
 * One setting (x, its own units) against the outcome (y: 1–5 stars or a scale's stops, its words at the ends). A dot per
 * cup in the chart colour; cups at the same spot sit side by side (their values unchanged in the tooltip); a muted trend line
 * (`trendOf`) runs through the average outcome along the setting. Each dot is focusable and opens its brew.
 */
export function Scatter({ id, points, show, outcome, say, band, onOpen, yAxis, mono }: {
  id: string; points: { x: number; y: number; brew: Brew }[]; groups: { x: number; n: number; avg: number }[]; show: (v: number) => string;
  outcome: Outcome; say: (v: number) => string; band?: [number, number]; onOpen?: (b: Brew) => void;
  /** Another y scale (Insights: each cup against its coffee's average, around 0); default the outcome's 1–5. */
  yAxis?: { lo: number; hi: number; ticks: number[]; label: (t: number) => string };
  /** One hue, smaller dots (Insights, where the rating may not be the outcome and hundreds of cups share a chart). */
  mono?: boolean;
}) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 172, T = 10, B = 24, L = outcome.scale ? 70 : 34, R = 14;
  const xs = points.map((p) => p.x), lo = Math.min(...xs), hi = Math.max(...xs), pad = (hi - lo) * 0.08 || 1;
  const yLo = yAxis ? yAxis.lo : Math.min(1, ...points.map((p) => Math.floor(p.y * 2) / 2)), yHi = yAxis ? yAxis.hi : 5;
  const x = (v: number) => L + ((v - lo + pad) / (hi - lo + 2 * pad)) * Math.max(0, W - L - R);
  const y = (v: number) => T + ((yHi - v) / (yHi - yLo)) * (H - T - B);
  // Side by side at one spot: deterministic offsets, never a changed value.
  const spot = new Map<string, number[]>();
  points.forEach((p, i) => spot.set(`${p.x}|${p.y}`, [...(spot.get(`${p.x}|${p.y}`) ?? []), i]));
  const dx = new Map<number, number>();
  for (const idx of spot.values()) { const step = Math.min(7, 36 / Math.max(1, idx.length - 1)); idx.forEach((i, k) => dx.set(i, (k - (idx.length - 1) / 2) * step)); }
  const yTicks = yAxis ? yAxis.ticks : outcome.scale ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5].filter((t) => t >= yLo);
  const yLabel = yAxis ? yAxis.label : (t: number) => (outcome.scale ? (t === 1 ? outcome.low : t === 5 ? outcome.high : t === 3 && outcome.middle ? outcome.middle : "") : `${t}★`);
  const distinct = [...new Set(xs)].sort((a, b) => a - b);
  const want = distinct.length <= 5 ? distinct : [lo, distinct[Math.floor(distinct.length / 2)], hi];
  const ticks = want.filter((t, i, all) => i === 0 || x(t) - x(all[i - 1]) >= 46);
  const h = hover != null ? points[hover] : null;
  const trend = trendOf(points);
  const range = (t: { lo: number; hi: number }) => (t.lo === t.hi ? show(t.lo) : `${show(t.lo)}–${show(t.hi)}`);
  return (
    <div className="chart dial-scatter-chart" ref={ref}>
      {W > 0 && (
        <svg width={W} height={H} role="group" aria-label={`${outcome.label} by this setting: ${points.length} cups`} onMouseLeave={() => setHover(null)}>
          {band && band[1] >= lo - pad && band[0] <= hi + pad && <rect x={Math.max(L, x(band[0]))} y={T} width={Math.max(0, Math.min(W - R, x(band[1])) - Math.max(L, x(band[0])))} height={H - T - B} rx={4} className="band"><title>Peak window</title></rect>}
          {yTicks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className={t === yTicks[0] ? "axis" : "grid"} />{yLabel(t) && <text x={L - 6} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle">{yLabel(t)}</text>}</g>)}
          {ticks.map((t) => <text key={t} x={Math.min(Math.max(x(t), L + 14), W - R - 14)} y={H - 6} className="tick" textAnchor="middle">{show(t)}</text>)}
          {points.map((p, i) => <circle key={i} cx={x(p.x) + (dx.get(i) ?? 0)} cy={y(p.y)} r={mono ? (hover === i ? 5.5 : 4) : hover === i ? 6.5 : 5} className={mono ? "dot scatter-dot mono" : `dot scatter-dot${p.brew.rating == null ? " unrated" : ""}`} style={!mono && p.brew.rating != null ? { fill: rateColor(p.brew.rating) } : undefined} />)}
          {trend.length > 0 && (
            <g className="trend" aria-hidden="true">
              <polyline points={trend.map((t) => `${x(t.x)},${y(t.avg)}`).join(" ")} />
              {trend.map((t) => <circle key={t.x} cx={x(t.x)} cy={y(t.avg)} r={2.5}><title>{`${t.n} cup${t.n === 1 ? "" : "s"} at ${range(t)}: ${say(t.avg)} on average`}</title></circle>)}
            </g>
          )}
          {points.map((p, i) => (
            <circle key={`h${i}`} cx={x(p.x) + (dx.get(i) ?? 0)} cy={y(p.y)} r={11} className="hit" tabIndex={0} role={onOpen ? "button" : "img"}
              aria-label={`${fmtDate(p.brew.brewedAt)}: ${show(p.x)}, ${say(p.y)}${onOpen ? ". Open this brew" : ""}`} data-testid={`dial-dot-${id}`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              onClick={() => onOpen?.(p.brew)} onKeyDown={(e) => { if (onOpen && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOpen(p.brew); } }} />
          ))}
        </svg>
      )}
      {h && W > 0 && (
        <div className="tip" style={{ left: Math.min(Math.max(x(h.x), 80), W - 80), top: y(h.y) - 8 }} role="status">
          <strong>{say(h.y)}</strong> at {show(h.x)}{outcome.scale && h.brew.rating != null ? ` · ${fmtRating(h.brew.rating)}★` : ""}
          <div className="muted">{fmtDate(h.brew.brewedAt)}{h.brew.recipeName ? ` · ${h.brew.recipeName}` : ""}</div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Compass ---------------- */

function CompassTab({ bag, brews, gear, fmt, dialogs }: { bag: BagLife; brews: Brew[]; gear: Gear[]; fmt: Fmt; dialogs: { open: (b: Brew) => void; rebrew: (b: Brew) => void } }) {
  const vocab = useBrewVocab();
  const defs = (vocab?.sliders ?? []).filter((d) => !d.retired);
  const [xId, setXId] = usePref("coffee.dialCompassX", "extraction");
  const [yId, setYId] = usePref("coffee.dialCompassY", "strength");
  const xd = defs.find((d) => d.id === xId) ?? defs.find((d) => d.id === "extraction") ?? defs[0];
  const yd = defs.find((d) => d.id === yId && d.id !== xd?.id) ?? defs.find((d) => d.id === "strength" && d.id !== xd?.id) ?? defs.find((d) => d.id !== xd?.id);
  const rd = defs.find((d) => d.id === "clarity");
  const ring = rd && xd?.id !== rd.id && yd?.id !== rd.id ? rd : undefined;
  const chooseX = (id: string) => { setXId(id); if (id === yd?.id && xd) setYId(xd.id); };
  const chooseY = (id: string) => { setYId(id); if (id === xd?.id && yd) setXId(yd.id); };
  const all = useMemo(() => xd && yd ? compassPoints(brews, { x: xd.id, y: yd.id, ring: ring?.id ?? "" }) : [], [brews, xd?.id, yd?.id, ring?.id]);
  const steps = useMemo(() => new Map(dialSteps(brews, fmt).map((s) => [s.n, s])), [brews, fmt]);
  const [every, setEvery] = useState(false);
  const [allRows, setAllRows] = useState(false);
  const RECENT = 8;
  const pts = every ? all : all.slice(-RECENT), older = every ? [] : all.slice(0, -RECENT);
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (!xd || !yd) return null;
  const controls = <div className="row wrap dial-picks">
    <label className="taste-pick"><span>Across</span><select className="pill-select small-select" value={xd.id} onChange={(e) => chooseX(e.target.value)} data-testid="dial-compass-x">{defs.filter((d) => d.id !== yd.id).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
    <label className="taste-pick"><span>Up</span><select className="pill-select small-select" value={yd.id} onChange={(e) => chooseY(e.target.value)} data-testid="dial-compass-y">{defs.filter((d) => d.id !== xd.id).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
  </div>;
  if (!all.length) return (
    <div className="stack" data-testid="dial-compass">{controls}<p className="muted">No rated cups have both <strong>{xd.label}</strong> and <strong>{yd.label}</strong> yet. Rate both scales on a cup to place it here.</p></div>
  );
  const last = pts[pts.length - 1];
  // A square plot with the left/right words in their own margins.
  const side = 52, S = Math.max(0, Math.min(W - 2 * side, 320)), pad = 26, c = S / 2, unit = (S / 2 - pad) / 2;
  const at = (p: { x: number; y: number; n: number }) => {
    // Cups on the same spot fan out a little around it, so each can be seen and focused.
    const same = pts.filter((q) => q.x === p.x && q.y === p.y), i = same.findIndex((q) => q.n === p.n);
    const a = (i / Math.max(1, same.length)) * Math.PI * 2 - Math.PI / 2, r = same.length > 1 ? 7 + 2.2 * same.length : 0;
    return { cx: c + p.x * unit + Math.cos(a) * r, cy: c - p.y * unit + Math.sin(a) * r };
  };
  const words = (b: Brew) => [...new Map([xd, yd, ring].filter((d): d is SliderDef => !!d && b.sliders?.[d.id] != null).map((d) => [d.id, d])).values()].map((d) => stepWord(d, b.sliders![d.id])).join(", ");
  const h = hover != null ? pts[hover] : null;
  return (
    <div className="stack" data-testid="dial-compass">
      {controls}
      <p className="muted small">Where each cup landed on the selected scales, numbered in the order you brewed them. The center is the middle of both scales{ring ? `; a filled dot was ${ring.high.toLowerCase()} in ${ring.label}, a hollow one ${ring.low.toLowerCase()}` : ""}.</p>
      <div className="dial-legend muted small" aria-hidden="true" data-testid="dial-compass-legend"><span>Dot color: 1★</span><i className="rate-ramp" /><span>5★</span></div>
      <div className="chart dial-compass" ref={ref}>
        {S > 0 && (
          <svg width={S + 2 * side} height={S} viewBox={`${-side} 0 ${S + 2 * side} ${S}`} role="group" aria-label={`Compass: ${xd.label}, ${xd.low} to ${xd.high} across; ${yd.label}, ${yd.low} to ${yd.high} up`} className="compass-svg">
            <rect x={pad - 8} y={pad - 8} width={S - 2 * pad + 16} height={S - 2 * pad + 16} rx={14} className="compass-ground" />
            <circle cx={c} cy={c} r={unit * 0.6} className="compass-target" />
            <line x1={pad} x2={S - pad} y1={c} y2={c} className="grid" /><line x1={c} x2={c} y1={pad} y2={S - pad} className="grid" />
            <text x={c} y={12} className="tick" textAnchor="middle">{yd.high}</text>
            <text x={c} y={S - 3} className="tick" textAnchor="middle">{yd.low}</text>
            <text x={pad - 12} y={c + 4} className="tick" textAnchor="end">{xd.low}</text>
            <text x={S - pad + 12} y={c + 4} className="tick">{xd.high}</text>
            {older.map((p) => <circle key={`o${p.n}`} cx={c + p.x * unit} cy={c - p.y * unit} r={4} className="compass-old" style={p.brew.rating != null ? { fill: rateColor(p.brew.rating) } : undefined} />)}
            {pts.length > 1 && <path d={pts.map((p, i) => `${i ? "L" : "M"}${at(p).cx.toFixed(1)},${at(p).cy.toFixed(1)}`).join("")} className="compass-path" />}
            {pts.map((p, i) => {
              const { cx, cy } = at(p), isLast = p === last;
              const hollow = p.ring != null && p.ring <= 2;
              return (
                <g key={p.n}>
                  <circle cx={cx} cy={cy} r={isLast ? 12 : 10} className={`compass-dot${hollow ? " hollow" : ""}${isLast ? " last" : ""}`}
                    style={p.brew.rating == null ? undefined : hollow ? { stroke: rateColor(p.brew.rating) } : { fill: rateColor(p.brew.rating) }} />
                  <text x={cx} y={cy + 3.5} className="compass-n" textAnchor="middle">{p.n}</text>
                  <circle cx={cx} cy={cy} r={13} className="hit" tabIndex={0} role="img" aria-label={`Cup ${p.n}, ${fmtDate(p.brew.brewedAt)}: ${words(p.brew)}${p.brew.rating != null ? `, ${fmtRating(p.brew.rating)} stars` : ""}`}
                    onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={() => dialogs.open(p.brew)} />
                </g>
              );
            })}
          </svg>
        )}
        {h && S > 0 && (
          <div className="tip" style={{ left: (W - S) / 2 + Math.min(Math.max(at(h).cx, 70 - side), S + side - 70), top: at(h).cy - 14 }} role="status">
            <strong>Cup {h.n}</strong> · {words(h.brew)}<div className="muted">{fmtDate(h.brew.brewedAt)}{h.brew.rating != null ? ` · ${fmtRating(h.brew.rating)}★` : ""}</div>
          </div>
        )}
      </div>
      {older.length > 0 || every ? (
        <button className="link small" onClick={() => setEvery(!every)} data-testid="dial-compass-all">
          {every ? `Number only the last ${RECENT} cups` : `Showing the last ${RECENT} cups numbered; ${older.length} older as faint dots. Number them all`}
        </button>
      ) : null}
      <NextCupCard bag={bag} brews={brews} gear={gear} fmt={fmt} dialogs={dialogs} />
      <ol className="dial-steps" data-testid="dial-compass-rows">
        {[...all].reverse().slice(0, allRows ? undefined : 10).map((p) => steps.get(p.n) && (
          <StepRow key={p.n} s={steps.get(p.n)!} fmt={fmt} landed={words(p.brew)} onOpen={() => dialogs.open(p.brew)} />
        ))}
      </ol>
      {all.length > 10 && <button className="link small" onClick={() => setAllRows(!allRows)}>{allRows ? "Show the latest 10" : `Show all ${all.length} cups`}</button>}
    </div>
  );
}

/* ---------------- Compare ---------------- */

/**
 * The latest cup next to the previous one like it, or the best one like it: settings side by side (different ones marked),
 * the rating, and each scale as a track with both cups on it. Answers a cup didn't give show "—".
 */
function CompareTab({ bag, brews, gear, fmt, dialogs }: { bag: BagLife; brews: Brew[]; gear: Gear[]; fmt: Fmt; dialogs: { open: (b: Brew) => void } }) {
  const vocab = useBrewVocab();
  const [mode, setMode] = usePref<"previous" | "best">("coffee.dialCompare", "previous");
  const [trialId, setTrialId] = useState<number | null>(null);
  const trialPairs = useMemo(() => {
    const rated = new Map(brews.filter((b) => b.rating != null).map((b) => [b.id, b]));
    return brews.flatMap((latest) => {
      const other = latest.trialFrom != null ? rated.get(latest.trialFrom) : undefined;
      return other && latest.rating != null ? [{ latest, other, comparable: true }] : [];
    }).sort((a, b) => b.latest.brewedAt.localeCompare(a.latest.brewedAt) || b.latest.id - a.latest.id);
  }, [brews]);
  const trialPair = trialPairs.find((t) => t.latest.id === trialId);
  const latestPair = useMemo(() => comparePair(brews, mode), [brews, mode]);
  const pair = trialPair ?? latestPair;
  const otherPair = useMemo(() => comparePair(brews, mode === "previous" ? "best" : "previous"), [brews, mode]);
  if (!pair) return <p className="muted" data-testid="dial-compare">Rate a second cup of this coffee to compare it with the first.</p>;
  const { latest: a, other: b, comparable } = pair;
  const same = a.id === b.id;
  const rows = cmpRows(bag, gear, fmt);
  const shown = rows.filter((row) => row.get(a) != null || row.get(b) != null);
  const diff = changesBetween(b, a, fmt);
  const d = a.rating! - b.rating!;
  const scales = (vocab?.sliders ?? []).filter((s) => !s.retired && (a.sliders?.[s.id] != null || b.sliders?.[s.id] != null));
  const otherWord = trialPair ? "Before trial" : mode === "previous" ? "Previous" : "Best";
  const primaryWord = trialPair ? "Trial brew" : "Latest";
  return (
    <div className="stack" data-testid="dial-compare">
      {trialPairs.length > 0 && <label className="row wrap small">
        Compare cups
        <select value={trialPair?.latest.id ?? ""} onChange={(e) => setTrialId(e.target.value ? Number(e.target.value) : null)} data-testid="dial-trial-pick">
          <option value="">Latest cup</option>
          {trialPairs.map(({ latest, other }) => <option key={latest.id} value={latest.id}>
            Trial on {fmtDate(latest.brewedAt)} · {fmtRating(other.rating!)}★ → {fmtRating(latest.rating!)}★
          </option>)}
        </select>
      </label>}
      {!trialPair && <div className="dial-compare-pick"><span className="muted small">Your latest cup</span>
      <Seg className="dial-filter-mode" label="Compare your latest cup with" value={mode} onChange={setMode} options={[["previous", "vs previous", { testId: "dial-compare-previous" }], ["best", "vs best", { testId: "dial-compare-best" }]]} /></div>}
      {same ? <p className="muted">Your latest cup is your best one like it.</p> : <>
        {!trialPair && <p className="muted small">{comparable ? `${otherWord === "Previous" ? "The previous cup" : "The best cup"} made with the same brewer and grinder.` : `No earlier cup used the same brewer and grinder, so this is the ${mode === "previous" ? "one just before" : "best earlier cup"}.`}</p>}
        {!trialPair && otherPair && otherPair.other.id === b.id && <p className="muted small" data-testid="dial-compare-also">{mode === "previous" ? "Your previous cup was also your best." : "Your best cup was also your previous one."}</p>}
        <div className="table-wrap">
          <table className="data-table dial-compare" data-testid="dial-compare-table">
            <thead><tr><th />
              <th><button className="link" onClick={() => dialogs.open(a)}>{primaryWord}</button><span className="muted small block">{fmtDate(a.brewedAt)}</span></th>
              <th><button className="link" onClick={() => dialogs.open(b)}>{otherWord}</button><span className="muted small block">{fmtDate(b.brewedAt)}</span></th>
              <th className="cmp-change-col">Change</th>
            </tr></thead>
            <tbody>
              <tr className="dial-compare-rating"><th scope="row">Rating</th><td><strong>{fmtRating(a.rating!)}★</strong>{d !== 0 && <span className={`dial-delta cmp-change-inline small${d > 0 ? " up" : ""}`}> {d > 0 ? "▲" : "▼"} {Math.abs(d).toFixed(1)}</span>}</td><td>{fmtRating(b.rating!)}★</td><td className="cmp-change-col">{d === 0 ? "" : `${signed(d, 1)}★`}</td></tr>
              {shown.map((row) => { const va = row.get(a), vb = row.get(b), changed = (va ?? "") !== (vb ?? ""), ch = changed ? row.change?.(a, b) ?? null : null; return (
                <tr key={row.label} className={changed ? "changed" : undefined}><th scope="row">{row.label}</th>
                  <td>{va ?? "—"}{ch && <span className="cmp-change-inline muted small block">{ch}</span>}</td><td>{vb ?? "—"}</td>
                  <td className="cmp-change-col muted">{ch ?? ""}</td></tr>
              ); })}
            </tbody>
          </table>
        </div>
        {diff.length >= 2 && <p className="dial-next-warn small" data-testid="dial-compare-multi">These cups differ in {diff.length} things, so the change in taste can't be put down to one of them.</p>}
        {scales.length > 0 && (
          <div>
            <h4 className="eyebrow">How they tasted</h4>
            <div className="dial-legend muted small" aria-hidden="true"><i className="cmp-key a" /> {primaryWord} <i className="cmp-key b" /> {otherWord}</div>
            {!scales.some((x) => a.sliders?.[x.id] != null) && <p className="muted small">Your latest cup has no answers for How it brewed or Flavor yet: add them in its Details & rating.</p>}
            <ul className="cmp-scales" data-testid="dial-compare-scales">
              {scales.map((s) => {
                const va = a.sliders?.[s.id], vb = b.sliders?.[s.id];
                const pos = (v: number) => `${((v - 1) / 4) * 100}%`;
                return (
                  <li key={s.id} tabIndex={0} aria-label={`${s.label}: ${primaryWord.toLowerCase()} ${va != null ? stepWord(s, va) : "not answered"}, ${otherWord.toLowerCase()} ${vb != null ? stepWord(s, vb) : "not answered"}`}>
                    <span className="cmp-name">{s.label}</span>
                    <span className="cmp-track" aria-hidden="true">
                      <span className="cmp-end muted small">{s.low}</span>
                      <span className="cmp-line">
                        {[1, 2, 3, 4, 5].map((n) => <i key={n} className="cmp-stop" style={{ left: pos(n) }} />)}
                        {s.kind === "dialIn" && <i className="cmp-target" style={{ left: pos(s.target === "high" ? 5 : 3) }} />}
                        {va != null && vb != null && va !== vb && <i className="cmp-link" style={{ left: pos(Math.min(va, vb)), width: `${(Math.abs(va - vb) / 4) * 100}%` }} />}
                        {vb != null && <i className="cmp-dot b" style={{ left: pos(vb) }} />}
                        {va != null && <i className="cmp-dot a" style={{ left: pos(va) }} />}
                      </span>
                      <span className="cmp-end muted small">{s.high}</span>
                    </span>
                    <span className="cmp-words small" aria-hidden="true">{primaryWord}: {va != null ? stepWord(s, va) : <span className="muted">no answer</span>} <span className="muted">· {otherWord}: {vb != null ? stepWord(s, vb) : "no answer"}</span></span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </>}
    </div>
  );
}

/* ---------------- Progress ---------------- */

/** A setting or scale that can be drawn over the rating line, dashed, on its own scale (labelled on the right). */
interface Lane { id: string; label: string; unit: string; get: (b: Brew) => number | null; show: (v: number) => string; tick: (v: number) => string; ends?: [string, string] }

/** Progress on a narrow chart: the latest CHART_RECENT cups (Show all for the rest). */
const CHART_RECENT = 12, CHART_WIDE = 600;
function ProgressTab({ bag, brews, gear, fmt, dialogs }: { bag: BagLife; brews: Brew[]; gear: Gear[]; fmt: Fmt; dialogs: { open: (b: Brew) => void } }) {
  const steps = useMemo(() => dialSteps(brews, fmt), [brews, fmt]);
  const vocab = useBrewVocab();
  const temp = useTemp();
  const [overlayId, setOverlay] = usePref<string>("coffee.progressOverlay", "");
  const lanes = useMemo(() => {
    const out: Lane[] = [];
    const bare = (t: string) => t.replace(/\s+[A-Za-z][A-Za-z ]*$/, "");
    for (const key of [...new Set(steps.filter((s) => s.brew.grindSetting != null).map((s) => FILTER_KEYS.grinder(s.brew)))]) {
      const first = steps.find((s) => FILTER_KEYS.grinder(s.brew) === key)!.brew, g = gear.find((x) => x.id === first.grinderId) ?? null;
      const show = (v: number) => fmtGrind(g ? valueToDial(g, v) : v, g);
      out.push({ id: `grind-${key}`, label: `Grind · ${first.grinderName ?? "grinder"}`, unit: ((t) => t.slice(bare(t).length).trim())(show(g ? dialToValue(g, first.grindSetting!) : first.grindSetting!)), show, tick: (v) => bare(show(v)),
        get: (b) => (FILTER_KEYS.grinder(b) === key && b.grindSetting != null && onDial(b.grindSetting, g) ? (g ? dialToValue(g, b.grindSetting) : b.grindSetting) : null) });
    }
    for (const key of timedOn(steps.map((s) => s.brew))) {
      const name = steps.find((s) => FILTER_KEYS.grinder(s.brew) === key)!.brew.grinderName;
      out.push({ id: `grind-time-${key}`, label: `Grind time · ${name ?? "grinder"}`, unit: "", show: mmss, tick: mmss, get: (b) => (FILTER_KEYS.grinder(b) === key ? b.grindTimeSec ?? null : null) });
    }
    out.push({ id: "temp", label: "Water temperature", unit: "", get: (b) => b.tempC, show: (v) => temp.fmt(v), tick: (v) => temp.fmt(v).replace(/\s*°[CF]$/, "°") });
    out.push({ id: "ratio", label: "Ratio", unit: "", get: (b) => ratioOf(b), show: (v) => `1:${v}`, tick: (v) => `1:${v}` });
    out.push({ id: "dose", label: "Dose", unit: "g", get: (b) => b.doseG, show: (v) => `${Math.round(v * 10) / 10} g`, tick: (v) => `${Math.round(v * 10) / 10}` });
    out.push({ id: "age", label: "Days off roast", unit: "", get: (b) => { const d = agesAt(bag, new Date(b.brewedAt)).day; return d == null ? null : Math.floor(d); }, show: (v) => `day ${v}`, tick: (v) => `${v}` });
    out.push({ id: "time", label: "Brew time", unit: "", get: (b) => b.totalTimeSec ?? null, show: mmss, tick: mmss });
    out.push({ id: "drawdown", label: "Last pour to finish", unit: "", get: drawdownSec, show: mmss, tick: mmss });
    for (const d of (vocab?.sliders ?? []).filter((x) => !x.retired))
      out.push({ id: d.id, label: d.label, unit: "", get: (b) => b.sliders?.[d.id] ?? null, show: (v) => stepWord(d, v), tick: () => "", ends: [d.low, d.high] });
    return out.filter((l) => steps.some((s) => l.get(s.brew) != null));
  }, [steps, gear, bag, temp, vocab]);
  const ov = lanes.find((l) => l.id === overlayId) ?? null;
  const shown = ov ? [ov] : [];
  const [all, setAll] = useState(false);
  const [everyChange, setEveryChange] = useState(false);
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const avg = steps.reduce((a, s) => a + s.brew.rating!, 0) / steps.length; // the coffee's average, over every cup
  // On a narrow screen the chart shows the latest cups only, until Show all.
  const windowed = !all && W > 0 && W < CHART_WIDE && steps.length > CHART_RECENT;
  const cs = windowed ? steps.slice(-CHART_RECENT) : steps;
  const rs = cs.map((s) => s.brew.rating!);
  const yLo = Math.max(0, Math.floor(Math.min(...rs, avg) - 0.5));
  const L = 30, R = ov ? (ov.ends ? 58 : 46) : 12, T = 12, H = 200, B = 30, ph = H - T - B, pw = Math.max(0, W - L - R);
  const x = (i: number) => L + (cs.length > 1 ? (i / (cs.length - 1)) * pw : pw / 2);
  const y = (r: number) => T + ph - ((r - yLo) / (5 - yLo)) * ph;
  const every = Math.max(1, Math.ceil(cs.length / Math.max(1, Math.floor(pw / 22))));
  const short: Record<string, string> = { grinder: "grinder", grind: "grind", temp: "temp", ratio: "ratio", dose: "dose", recipe: "recipe", brewer: "brewer", water: "water" };
  const h = hover != null ? cs[hover] : null;
  // The overlay: its own scale on the right (a scale's 1–5 with its end words; else its lowest to highest value), dashed.
  const ovVals = ov ? cs.map((s) => ov.get(s.brew)) : [];
  const ovNums = ovVals.filter((v): v is number => v != null);
  const [oLo, oHi] = ov?.ends ? [1, 5] : ovNums.length ? [Math.min(...ovNums), Math.max(...ovNums)] : [0, 1];
  const oy = (v: number) => (oHi === oLo ? T + ph / 2 : T + ph - ((v - oLo) / (oHi - oLo)) * ph);
  const ovPath = ovVals.map((v, i) => (v == null ? "" : `${i && ovVals[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${oy(v).toFixed(1)}`)).join("");
  return (
    <div className="stack" data-testid="dial-progress">
      <p className="muted small">Every rated cup in the order you brewed it. The numbers match the list: what you changed before that cup, and how its rating moved from the cup before.</p>
      {lanes.length > 0 && (
        <div className="dial-outcome">
          <label htmlFor="dial-overlay">Show with the rating</label>
          <select id="dial-overlay" value={ov?.id ?? ""} onChange={(e) => setOverlay(e.target.value)} data-testid="dial-overlay">
            <option value="">Nothing (rating only)</option>
            {lanes.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </div>
      )}
      <div className="chart" ref={ref}>
        {W > 0 && (
          <svg width={W} height={H} role="group" aria-label={`Ratings of ${cs.length} cups in order${ov ? `, with ${ov.label} on its own scale` : ""}`}>
            {Array.from({ length: 5 - yLo + 1 }, (_, i) => yLo + i).filter((r) => r > 0).map((r) => (
              <g key={r}><line x1={L} x2={W - R} y1={y(r)} y2={y(r)} className="grid" /><text x={L - 6} y={y(r)} className="tick" textAnchor="end" dominantBaseline="middle">{r}★</text></g>
            ))}
            <line x1={L} x2={W - R} y1={y(avg)} y2={y(avg)} className="avg-line" />
            <text x={W - R} y={y(avg) - 5} className="tick" textAnchor="end">avg {avg.toFixed(1)}★</text>
            <path d={cs.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(s.brew.rating!).toFixed(1)}`).join("")} className="trend" />
            {ov && <g data-testid="dial-overlay-line">
              <path d={ovPath} className="overlay-line" />
              {ovVals.map((v, i) => v == null ? null : <circle key={i} cx={x(i)} cy={oy(v)} r={hover === i ? 4.5 : 3} className="overlay-dot" />)}
              <text x={W - R + 6} y={oy(oHi)} className="tick overlay-tick" dominantBaseline="middle">{ov.ends ? ov.ends[1] : ov.tick(oHi)}</text>
              {oHi !== oLo && <text x={W - R + 6} y={oy(oLo)} className="tick overlay-tick" dominantBaseline="middle">{ov.ends ? ov.ends[0] : ov.tick(oLo)}</text>}
            </g>}
            {cs.map((s, i) => (
              <g key={s.n}>
                <circle cx={x(i)} cy={y(s.brew.rating!)} r={hover === i ? 6 : 4.5} className="dot" />
                {((i % every === 0 && (every === 1 || cs.length - 1 - i >= Math.max(2, every * 0.6))) || i === cs.length - 1) && <text x={x(i)} y={T + ph + 14} className="tick" textAnchor="middle">{s.n}</text>}
                {s.changes.length > 0 && cs.length <= 16 && pw / Math.max(1, cs.length - 1) >= 36 && <text x={x(i)} y={T + ph + 26} className="tick dial-change-word" textAnchor="middle">{short[s.changes[0].field]}</text>}
                <circle cx={x(i)} cy={y(s.brew.rating!)} r={11} className="hit" tabIndex={0} role="img"
                  aria-label={`Cup ${s.n}: ${fmtRating(s.brew.rating!)} stars${shown.map((l) => { const v = l.get(s.brew); return `, ${l.label} ${v == null ? "not recorded" : l.show(v)}`; }).join("")}`} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
              </g>
            ))}
          </svg>
        )}
        {h && W > 0 && (
          <div className="tip wrap" style={{ left: Math.min(Math.max(x(hover!), Math.min(150, W / 2)), W - Math.min(150, W / 2)), top: y(h.brew.rating!) - 8 }} role="status">
            <strong>Cup {h.n} · {fmtRating(h.brew.rating!)}★</strong><div className="muted">{h.n === 1 ? "First cup" : h.changes.map((c) => c.text).join(" · ") || "Same again"}</div>
            {shown.map((l) => { const v = l.get(h.brew); return v == null ? null : <div key={l.id}>{l.label}: <strong>{l.show(v)}</strong></div>; })}
          </div>
        )}
      </div>
      {(windowed || (all && W < CHART_WIDE && steps.length > CHART_RECENT)) && (
        <p className="muted small" data-testid="dial-progress-window">{windowed ? `The latest ${CHART_RECENT} of ${steps.length} cups. ` : `All ${steps.length} cups. `}
          <button className="link small" onClick={() => setAll(!all)}>{windowed ? "Show all" : `Show the latest ${CHART_RECENT}`}</button></p>
      )}
      {ov && (
        <div className="dial-legend muted small" aria-hidden="true">
          <i className="key-line" /> Rating <i className="key-line dashed" /> {ov.label}{ov.unit ? ` (${ov.unit})` : ""}{ovNums.length < cs.length ? ` · ${ovNums.length} of ${cs.length} cups` : ""}
        </div>
      )}
      {steps.some((s) => s.n > 1 && s.changes.length > BRIEF_CHANGES) && (
        <label className="dial-every-change small"><Switch small checked={everyChange} onChange={(v) => setEveryChange(v)} data-testid="dial-every-change" /> Show every change</label>
      )}
      <ol className="dial-steps">{[...steps].reverse().slice(0, all ? undefined : 10).map((s) => <StepRow key={s.n} s={s} fmt={fmt} full={everyChange} onOpen={() => dialogs.open(s.brew)} />)}</ol>
      {steps.length > 10 && <button className="link small" onClick={() => setAll(!all)} data-testid="dial-progress-all">{all ? "Show the latest 10" : `Show all ${steps.length} cups`}</button>}
    </div>
  );
}
