// Insights → Taste and Brewing tabs: how your cups land on the scales and what goes with a good one, across coffees.
// The two tabs share their filters (the Brew Log's facets; Overview, Coffee and Setup don't use them) and one weighting
// toggle: averages count each cup, or each coffee once (scatters, distributions, the compass and correlations always
// count cups). The page's period applies as everywhere. The arithmetic is src/shared/taste.ts.
import { useId, useMemo, useState, type ReactNode } from "react";
import type { Brew, Bag, Gear } from "../api";
import { Switch, useData, useBandedBags, usePref, useTemp, useElevation, fmtRating, Info } from "../ui";
import { elevationsOf } from "../../shared/composition";
import { fmtElevation } from "../../shared/elevation";
import { ChartCard, useWidth, rateColor } from "./charts";
import { MetricCards } from "../cards";
import { useBrewVocab } from "../brew/Advice";
import type { Drill } from "./Drill";
import { MIXED_FILTERS, Scatter, mixedFilters, mmss } from "../brew/DialIn";
import { FilterTimes, filterFindingLines } from "./FilterTimes";
import { drawdownSec, FILTER_FINDING } from "../../shared/filtertime";
import { methodOf } from "../grindui";
import { BREW_FACETS, filterBrews, withBags, type BrewItem, type FilterBag } from "../../shared/brewfilter";
import { NO_FILTERS, activeCount, type Filters, type DateDef } from "../../shared/filters";
import { ActiveFilters, FilterButton, FilterSheet } from "../filters";
import { outcomesOf, ratioOf, onDial, type Outcome } from "../../shared/dialin";
import { agesAt, type BagLife } from "../../shared/coffee";
import { dialToValue, valueToDial, fmtGrind, METHOD_LABELS, type Method } from "../../shared/grind";
import type { SliderDef } from "../../shared/suggest";
import { ROASTER_NOTE_SCALE } from "../../shared/roaster-notes";
import * as T from "../../shared/taste";
import { DIST_STEPS } from "../../shared/theme";

type Item = BrewItem<Brew>;
/** The section's filters: the Brew Log's, less rating and the free-typed tags (they'd decide the outcome). Dates: the page's period. */
const FACETS = BREW_FACETS.filter((f) => !["rating", "tasted", "went"].includes(f.id)) as unknown as typeof BREW_FACETS;
const NO_DATES: readonly DateDef<Item>[] = [];
/** What the group cards can group by, in this order. */
const GROUP_IDS = ["origin", "process", "roastLevel", "roaster", "variety", "species", "elevation", "blend", "coffee", "brewer", "grinder", "recipe", "method", "water", "filter"];
const GROUPS = GROUP_IDS.map((id) => FACETS.find((f) => f.id === id)!).filter(Boolean);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const unitWord = (w: T.Weighting) => (w === "coffee" ? "each coffee counts once" : "each cup counts");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const nWord = (s: { n: number; coffees: number }) => `${plural(s.n, "cup")} · ${plural(s.coffees, "coffee")}`;
const roasterScale = (id: string) => id === ROASTER_NOTE_SCALE.id;
const scaleLabel = (s: { id: string; label: string }) => s.id === "extraction" ? "Sour / bitter" : s.label;
const scaleColumn = (s: { id: string; label: string }) => roasterScale(s.id) ? "Roaster notes" : scaleLabel(s);
const chartOutcomes = (scales: SliderDef[]) => {
  const labels = new Map(scales.map((s) => [s.id, scaleLabel(s)]));
  return outcomesOf(scales).map((o) => ({ ...o, label: labels.get(o.id) ?? o.label }));
};
const outcomeWord = (v: number, def: SliderDef | null) => def
  ? roasterScale(def.id) ? `${Number(v.toFixed(2))}/5 · ${cap(T.scaleWord(def, Math.round(v)))}` : cap(T.scaleWord(def, Math.round(v)))
  : `${fmtRating(Math.round(v * 2) / 2)}★`;
const f1 = (v: number | null) => (v == null ? "—" : v.toFixed(1));
/** Below this many cups (or, by coffee, coffees) a summary is drawn paler: the coffee page's rule. */
const FEW = 3;
const isFew = (s: { n: number; units: number }, w: T.Weighting) => (w === "coffee" ? s.units : s.n) < FEW;

export type TasteView = "taste" | "brewing";

/** The Coffee tab's chart of the coffee's own numbers (days off roast, elevation) against how cups turned out: the period's cups, no Taste filters. */
export function CoffeeSettings({ brews, onDrill, onOpen }: { brews: Brew[]; onDrill: (d: Drill) => void; onOpen: (b: Brew) => void }) {
  const { gear } = useData();
  const bags = useBandedBags();
  const vocab = useBrewVocab();
  const scales: SliderDef[] = useMemo(() => vocab ? [...vocab.sliders.filter((s) => !s.retired), ROASTER_NOTE_SCALE] : [], [vocab]);
  const bagMap = useMemo(() => new Map(bags.map((b) => [b.id, b as unknown as FilterBag])), [bags]);
  const cups = useMemo(() => withBags(brews, bagMap, (b) => methodOf(b, gear)), [brews, bagMap, gear]);
  // Any outcome will do: a rating or an answer to a scale (the card picks which).
  if (!vocab || !cups.some((b) => b.rating != null || scales.some((x) => T.answerOf(b, x.id) != null))) return null;
  const none = () => {};
  const ctx: Ctx = { cups, scales, w: "brew", gear, bags, onDrill, onOpen, comparison: "high-rest", setComparison: none,
    breakBy: "process", setBreakBy: none, breakScale: "extraction", setBreakScale: none, showScale: none };
  return <SettingsVsOutcome c={ctx} kind="coffee" />;
}
export function TasteSection({ brews, view, person, household, onDrill, onOpen }: { brews: Brew[]; view: TasteView; person?: string; household: boolean; onDrill: (d: Drill) => void; onOpen: (b: Brew) => void }) {
  const { gear } = useData();
  const bags = useBandedBags(); // elevation bands in the person's unit (filters, group-by)
  const vocab = useBrewVocab();
  const scales: SliderDef[] = useMemo(() => vocab ? [...vocab.sliders.filter((s) => !s.retired), ROASTER_NOTE_SCALE] : [], [vocab]);
  const [filters, setFilters] = usePref<Filters>("insights.tasteFilters", NO_FILTERS);
  const [weighting, setWeighting] = usePref<T.Weighting>("insights.tasteWeight", "brew");
  const w: T.Weighting = weighting === "coffee" ? "coffee" : "brew";
  const [sheet, setSheet] = useState(false);
  // Shared by the findings and the taste profile, and by the heatmap's column links and One scale across groups.
  const [cmp, setCmp] = usePref<T.Comparison>("insights.tasteCompare", "high-rest");
  const comparison: T.Comparison = T.COMPARISONS.some((x) => x.id === cmp) ? cmp : "high-rest";
  const [breakBy, setBreakBy] = usePref<string>("insights.tasteBreakBy", "process");
  const [breakScale, setBreakScale] = usePref<string>("insights.tasteBreakScale", "extraction");

  const bagMap = useMemo(() => new Map(bags.map((b) => [b.id, b as unknown as FilterBag])), [bags]);
  const items = useMemo(() => withBags(brews, bagMap, (b) => methodOf(b, gear)), [brews, bagMap, gear]);
  const cups = useMemo(() => filterBrews(items, filters ?? NO_FILTERS, ""), [items, filters]);
  const coffees = T.coffeesIn(cups), unknown = T.noCoffee(cups);
  const rated = cups.filter((b) => b.rating != null);
  const avgRating = T.summarize(cups, (b) => b.rating, w).mean;
  const brewers = new Set(cups.map((b) => b.brewerName).filter(Boolean)).size, grinders = new Set(cups.map((b) => b.grinderName).filter(Boolean)).size;
  const answered = cups.filter((b) => scales.some((s) => T.answerOf(b, s.id) != null)).length;
  const roaster = view === "taste" ? T.summarize(cups, (b) => T.answerOf(b, ROASTER_NOTE_SCALE.id), w) : null;
  const hasRoasterScores = roaster?.mean != null;
  const whoseCups = person ? `cups ${person} drank` : "cups you drank";

  const ctx: Ctx = { cups, scales, w, gear, bags, onDrill, onOpen, comparison, setComparison: setCmp,
    breakBy, setBreakBy, breakScale, setBreakScale,
    showScale: (by, scale) => {
      setBreakBy(by); setBreakScale(scale);
      requestAnimationFrame(() => document.querySelector('[data-testid="taste-breakdown"]')?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } };

  return (
    <section className="stack taste" data-testid="taste-section">
      <div className="insight-section-head">
        <div>
          <h2 className="insight-section">{view === "taste" ? "Tasting results" : "Brewing settings and outcomes"}</h2>
          {household && <div className="muted small">Each brew combines its drinkers’ ratings and scale answers.</div>}
        </div>
        <div className="row wrap taste-controls">
          <div className="seg" role="group" aria-label="Averages count">
            {([["brew", "Each cup"], ["coffee", "Each coffee"]] as const).map(([k, l]) => (
              <button key={k} className={w === k ? "on" : ""} aria-pressed={w === k} onClick={() => setWeighting(k)} data-testid={`taste-weight-${k}`}>{l}</button>
            ))}
          </div>
          <FilterButton filters={filters ?? NO_FILTERS} onClick={() => setSheet(true)} />
        </div>
      </div>
      <ActiveFilters facets={FACETS} dates={NO_DATES} filters={filters ?? NO_FILTERS} onChange={setFilters} />
      {/* The same metric cards as Overview's headline numbers. */}
      <MetricCards label="Taste totals" className="taste-stats" testId="taste-stats" tiles={[
        { key: "cup", label: household ? "Brews" : "Cups", value: String(cups.length) },
        { key: "dose", label: "Coffees", value: String(coffees), testId: "taste-coffees", sub: unknown ? `+ ${plural(unknown, "cup")} with no coffee recorded` : null },
        { key: "rating", label: "Average rating", value: avgRating != null ? `${avgRating.toFixed(2)}★` : "—" },
        { key: "scales", label: "With scale answers", value: String(answered) },
        ...(hasRoasterScores ? [{
          key: "scales" as const, label: ROASTER_NOTE_SCALE.label, value: f1(roaster.mean), unit: "/5",
          sub: plural(roaster.n, household ? "brew" : "cup"), testId: "taste-roaster-notes",
        }] : []),
      ]} />
      <div className="muted small inline-info" data-testid="taste-mix">
        <span>What these show</span>
        <Info about="how these are counted">
          The filters apply to Taste and Brewing. {household && "Ratings round to half stars and individual scales to whole stops; roaster-note averages keep their precision. "}
          {w === "coffee" ? `A coffee's cups are averaged first${unknown ? "; a cup with no coffee recorded counts on its own" : ""}. ` : ""}The switch changes averages only: scatters, the spread of answers, the compass and correlations always count each cup.
          {coffees > 1 || brewers > 1 || grinders > 1 ? ` These ${cups.length} cups span ${[coffees > 1 && `${coffees} coffees`, brewers > 1 && `${brewers} brewers`, grinders > 1 && `${grinders} grinders`].filter(Boolean).join(", ")}, so a difference may come from any of them: filter to narrow it down.` : ""}
          {" "}These show what goes together, not what causes what.
        </Info>
      </div>
      {!vocab ? <p className="muted small">Loading…</p> : !rated.length && !answered ? (
        <p className="muted card">{cups.length ? "Rate your cups and answer How it brewed / Flavour, and these fill in." : activeCount(filters ?? NO_FILTERS) ? "No cups match these filters in this period." : "No cups in this period."}</p>
      ) : view === "brewing" ? (
        <div className="insights-grid">
          <SettingFindings c={ctx} />
          <SettingsVsOutcome c={ctx} />
          <FilterTimes cups={cups} onDrill={onDrill} />
          <SettingCorrelations c={ctx} />
        </div>
      ) : !answered ? (
        <p className="muted card taste-note" data-testid="taste-no-scales">None of these cups has scale answers yet. Answer them when you rate a cup (Details &amp; rating) and this tab fills in; the Brewing tab already works from ratings.</p>
      ) : (
        <div className="insights-grid">
          <TasteFindings c={ctx} />
          <TasteProfile c={ctx} />
          <GreatCup c={ctx} />
          <Distributions c={ctx} />
          <ProfileByGroup c={ctx} />
          <ScaleCorrelations c={ctx} />
          <ScaleByGroup c={ctx} />
          <CompareTwo c={ctx} />
          <GlobalCompass c={ctx} />
          <OverTime c={ctx} />
        </div>
      )}
      {sheet && <FilterSheet title="Filter this section" items={items} facets={FACETS} dates={NO_DATES} filters={filters ?? NO_FILTERS} onChange={setFilters}
        onClose={() => setSheet(false)} query={() => true} noun={["cup", "cups"]} />}
    </section>
  );
}

interface Ctx {
  cups: Item[]; scales: SliderDef[]; w: T.Weighting; gear: Gear[]; bags: Bag[]; onDrill: (d: Drill) => void; onOpen: (b: Brew) => void;
  comparison: T.Comparison; setComparison: (c: T.Comparison) => void;
  breakBy: string; setBreakBy: (v: string) => void; breakScale: string; setBreakScale: (v: string) => void;
  /** Open One scale across groups on this grouping and scale (the heatmap's column headings). */
  showScale: (by: string, scale: string) => void;
}

/* ---------------- shared pieces ---------------- */

/** A labelled picker (the label sits above, like a form field). */
export function Pick({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (v: string) => void; options: { id: string; label: string }[]; testId?: string }) {
  return (
    <label className="taste-pick">
      <span>{label}</span>
      <select className="pill-select small-select" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
}
function SegPick<K extends string>({ label, value, onChange, options }: { label: string; value: K; onChange: (v: K) => void; options: readonly (readonly [K, string])[] }) {
  const id = useId();
  return (
    <div className="taste-pick">
      <span id={id}>{label}</span>
      <div className="seg" role="group" aria-labelledby={id}>
        {options.map(([k, l]) => <button key={k} className={value === k ? "on" : ""} aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}
      </div>
    </div>
  );
}

/** A small multiple's own box: title, chart, a count line. */
export function Panel({ title, aside, foot, children, testId }: { title: ReactNode; aside?: ReactNode; foot?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <figure className="taste-panel" data-testid={testId}>
      <figcaption><strong>{title}</strong>{aside && <span className="muted small">{aside}</span>}</figcaption>
      {children}
      {foot && <div className="muted small taste-panel-foot">{foot}</div>}
    </figure>
  );
}

function Legend2({ a, b }: { a: string; b: string }) {
  return <div className="taste-legend muted small" aria-hidden="true"><span><i className="tp-key b" />{b}</span><span><i className="tp-key a" />{a}</span></div>;
}

/** A scale's 1–5 slider with two markers: b (grey, above the line) and a (the chart colour, below), so close values never hide each other. */
function ProfileTrack({ def, a, b, aLabel, bLabel, onA, onB }: { def: SliderDef; a: number | null; b: number | null; aLabel: string; bLabel: string; onA?: () => void; onB?: () => void }) {
  const pos = (v: number) => `${((v - 1) / 4) * 100}%`;
  const lbl = (who: string, v: number) => `${who}: ${v.toFixed(2)}, ${T.scaleWord(def, Math.round(v))}. Show these cups`;
  return (
    <div className="tp-track">
      <i className="tp-line" />
      {[1, 2, 3, 4, 5].map((n) => <i key={n} className="tp-stop" style={{ left: pos(n) }} />)}
      {b != null && <button type="button" className="tp-dot b" style={{ left: pos(b) }} aria-label={lbl(bLabel, b)} title={`${bLabel}: ${b.toFixed(2)}`} onClick={onB} />}
      {a != null && <button type="button" className="tp-dot a" style={{ left: pos(a) }} aria-label={lbl(aLabel, a)} title={`${aLabel}: ${a.toFixed(2)}`} onClick={onA} />}
    </div>
  );
}

/** "+0.62 toward Sweet": how far `a` sits from `b` on a scale, in stops. */
export const diffWord = (def: SliderDef, d: number | null) => {
  if (d == null) return "—";
  const n = `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d).toFixed(2)}`;
  // Under a tenth of a stop isn't a lean either way.
  return Math.abs(d) < 0.1 ? `${n}, about the same` : `${n} toward ${d > 0 ? def.high : def.low}`;
};

/**
 * Two groups of cups on every scale: the taste profile's and Compare two's body. `b` is listed first and drawn grey
 * (above the line), `a` in the chart colour (below); the difference is a − b.
 */
function TwoProfiles({ c, a, b, aLabel, bLabel, testId }: { c: Ctx; a: Item[]; b: Item[]; aLabel: string; bLabel: string; testId: string }) {
  return (
    <>
      <Legend2 a={aLabel} b={bLabel} />
      <ul className="taste-profile" data-testid={testId}>
        {c.scales.map((def) => {
          const sa = T.summarize(a, (x) => T.answerOf(x, def.id), c.w), sb = T.summarize(b, (x) => T.answerOf(x, def.id), c.w);
          const d = sa.mean != null && sb.mean != null ? sa.mean - sb.mean : null;
          return (
            <li key={def.id}>
              <div className="tp-ends"><span>{def.low}</span><span className="muted small">{def.label}</span><span>{def.high}</span></div>
              <ProfileTrack def={def} a={sa.mean} b={sb.mean} aLabel={aLabel} bLabel={bLabel}
                onA={() => c.onDrill({ title: `${def.label}: ${aLabel}`, cups: a.filter((x) => T.answerOf(x, def.id) != null), scales: [def] })}
                onB={() => c.onDrill({ title: `${def.label}: ${bLabel}`, cups: b.filter((x) => T.answerOf(x, def.id) != null), scales: [def] })} />
              <div className="muted small taste-figs">
                <span><i className="tp-key b" aria-hidden="true" /><span title={nWord(sb)}>{f2(sb.mean)}</span><span className="sr-only"> ({nWord(sb)})</span></span>
                <span><i className="tp-key a" aria-hidden="true" /><span title={nWord(sa)}>{f2(sa.mean)}</span><span className="sr-only"> ({nWord(sa)})</span></span>
                <b className="tp-diff" data-testid="tp-diff" title={`${aLabel} against ${bLabel}`}>{diffWord(def, d)}</b>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
const f2 = (v: number | null) => (v == null ? "—" : v.toFixed(2));

/**
 * A small line/dot plot: dots at x positions, joined only where neighbours both have a value (gaps stay gaps).
 * Each dot is focusable, has a tooltip and opens its cups.
 */
function MiniPlot({ points, xTicks, ends, line, aria, height = 160, yMin = 1, refLine, counts }: {
  points: { x: number; y: number | null; r?: number; few?: boolean; tip: string; sub?: string; onClick?: () => void }[];
  xTicks: { x: number; label: string }[]; ends?: [string, string]; line?: boolean; aria: string; height?: number;
  /** The y axis runs yMin–5 (½ when a half-star rating would fall below 1). */
  yMin?: number;
  /** A dashed reference line (e.g. the average rating) with a short label. */
  refLine?: { y: number; label: string } | null;
  /** A count under each point (how many answers it rests on); shown where there's room, always in the tooltip. */
  counts?: number[];
}) {
  const [box, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const L = 26, R = 12, Tp = 12, B = counts ? 38 : 24, H = height + (counts ? 14 : 0);
  const xs = [...points.map((p) => p.x), ...xTicks.map((t) => t.x)], lo = Math.min(...xs), hi = Math.max(...xs);
  const px = (v: number) => L + 10 + (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * Math.max(0, W - L - R - 20);
  const py = (v: number) => Tp + ((5 - v) / (5 - yMin)) * (H - Tp - B);
  const h = hover != null ? points[hover] : null;
  const ticks = yMin < 1 ? [0.5, 1, 2, 3, 4, 5] : [1, 2, 3, 4, 5];
  const roomy = points.length < 2 || (W - L - R - 20) / (points.length - 1) >= 22;
  const labelled = new Set(xTicks.filter((t) => t.label).map((t) => t.x));
  return (
    <div className="chart" ref={box}>
      {W > 0 && (
        <svg width={W} height={H} role="group" aria-label={aria} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={py(t)} y2={py(t)} className={t === ticks[0] ? "axis" : "grid"} /><text x={L - 8} y={py(t)} className="tick" textAnchor="end" dominantBaseline="middle">{t === 0.5 ? "½" : t}</text></g>)}
          {refLine && <g className="taste-ref" aria-label={refLine.label}><line x1={L} x2={W - R} y1={py(refLine.y)} y2={py(refLine.y)} /></g>}
          {xTicks.map((t) => <text key={t.x} x={px(t.x)} y={H - 6} className="tick" textAnchor="middle">{t.label}</text>)}
          {counts && points.map((p, i) => (roomy || labelled.has(p.x)) && counts[i] != null ? <text key={`n${i}`} x={px(p.x)} y={H - 22} className="tick taste-count" textAnchor="middle">{counts[i] ? `n=${counts[i]}` : "–"}</text> : null)}
          {line && points.map((p, i) => { const q = points[i + 1]; return q && p.y != null && q.y != null ? <line key={`s${i}`} x1={px(p.x)} y1={py(p.y)} x2={px(q.x)} y2={py(q.y)} className="taste-line" /> : null; })}
          {points.map((p, i) => p.y == null ? null : <circle key={i} cx={px(p.x)} cy={py(p.y)} r={(p.r ?? 5) + (hover === i ? 1.5 : 0)} className={`dot taste-dot${p.few ? " few" : ""}`} />)}
          {points.map((p, i) => p.y == null ? null : (
            <circle key={`h${i}`} cx={px(p.x)} cy={py(p.y)} r={Math.max(12, (p.r ?? 5) + 4)} className="hit" tabIndex={0} role={p.onClick ? "button" : "img"} aria-label={`${p.tip}${p.sub ? `, ${p.sub}` : ""}`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={p.onClick}
              onKeyDown={(e) => { if (p.onClick && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); p.onClick(); } }} />
          ))}
        </svg>
      )}
      {ends && <div className="taste-plot-ends muted small" style={{ marginInline: `${L}px ${R}px` }}><span>{ends[0]}</span><span>{ends[1]}</span></div>}
      {h && h.y != null && W > 0 && (
        <div className="tip" style={{ left: Math.min(Math.max(px(h.x), 80), W - 80), top: py(h.y) - 8 }} role="status">
          <strong>{h.tip}</strong>{h.sub && <div className="muted">{h.sub}</div>}
        </div>
      )}
    </div>
  );
}
const stopTicks = [1, 2, 3, 4, 5].map((x) => ({ x, label: String(x) }));

/** A heatmap tile's fill: the colour mixed into the card by strength (0–1), capped so text-colour numbers stay readable on it. */
const tile = (color: string, strength: number) => ({ background: `color-mix(in oklab, ${color} ${Math.round(8 + Math.min(1, Math.max(0, strength)) * 47)}%, var(--surface))` });

/* ---------------- findings: a few plain sentences, worked out here (no AI) ---------------- */

/** How each comparison names its groups in a sentence. */
const GROUP_WORDS: Record<T.Comparison, [string, string]> = {
  "high-rest": [`${T.HIGH_RATED}★+ cups`, "the rest"],
  quarters: ["Top cups", "bottom-quarter cups"],
  "high-all": [`${T.HIGH_RATED}★+ cups`, "all these cups"],
};
const RULE = `A difference is listed only when it's at least ${T.FINDING.diff} of a stop, from ${T.FINDING.cups}+ answers and ${T.FINDING.coffees}+ coffees on each side, and points the same way whether each cup or each coffee counts; a pair of scales only from a rank correlation of ${T.FINDING.rho} over ${T.FINDING.pairs}+ cups.`;

function FindingsCard({ testId, title, items, empty, rule, details = [] }: { testId: string; title: string; items: ReactNode[]; empty: string; rule: string; details?: string[] }) {
  return (
    // Text, not a chart: no Table view. How it's worked out sits behind the ⓘ.
    <section className="card insight-card wide taste-findings-card" data-testid={testId}>
      <header className="insight-head"><div className="insight-title inline-info"><h3>{title}</h3>
        <Info about={title}>Worked out from these cups by fixed rules: tendencies, not causes. {rule}
          {details.length > 0 && <ul className="finding-details" data-testid="finding-details">{details.map((d, i) => <li key={i}>{d}</li>)}</ul>}</Info></div></header>
      {items.length ? <ul className="taste-findings">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="muted small" data-testid="findings-none">{empty}</p>}
    </section>
  );
}

function TasteFindings({ c }: { c: Ctx }) {
  const g = T.comparisonOf(c.cups, c.comparison);
  const ids = c.scales.map((s) => s.id), def = (id: string) => c.scales.find((s) => s.id === id)!;
  const [aw, bw] = GROUP_WORDS[c.comparison];
  const details: string[] = [];
  const items: ReactNode[] = [
    ...T.scaleFindings(g, ids, c.w).map((f) => {
      const d = def(f.scale), word = roasterScale(d.id) ? (f.diff > 0 ? "more strongly detected roaster notes" : "less strongly detected roaster notes") : (f.diff > 0 ? d.high : d.low).toLowerCase();
      details.push(`${aw} on ${d.label}: ${f.a.mean!.toFixed(1)} (${nWord(f.a)}) against ${f.b.mean!.toFixed(1)} for ${bw} (${nWord(f.b)}).`);
      return <span data-testid="finding">{aw} lean <b>{word}</b>: {f.a.mean!.toFixed(1)} vs {f.b.mean!.toFixed(1)}<span className="sr-only"> on {d.label} for {bw} ({nWord(f.a)} vs {nWord(f.b)})</span></span>;
    }),
    ...T.pairFindings(c.cups, ids).map((f) => {
      const x = def(f.x), y = def(f.y);
      details.push(`${x.high} and ${y.high.toLowerCase()}: rank correlation ${sr(f.r)} over ${f.n} cups.`);
      if (roasterScale(x.id) || roasterScale(y.id)) {
        const other = roasterScale(x.id) ? y : x;
        return <span data-testid="finding">More strongly detected roaster notes tend to go with <b>{(f.r > 0 ? other.high : other.low).toLowerCase()}</b> cups.</span>;
      }
      return <span data-testid="finding">{x.high} cups tend to be {f.r > 0 ? "" : "less "}<b>{y.high.toLowerCase()}</b><span className="sr-only"> (rank correlation {sr(f.r)} over {f.n} cups)</span></span>;
    }),
  ];
  const label = T.COMPARISONS.find((x) => x.id === c.comparison)!.label;
  return <FindingsCard testId="taste-findings" title="What stands out" items={items} details={details} rule={`Comparing ${label.toLowerCase()} (change it in Your taste profile). ${RULE}`}
    empty={!g.ok ? `Nothing to compare yet: ${g.why}` : "Nothing stands out by these rules in these cups — differences are small or rest on too few cups or coffees."} />;
}

/* ---------------- 1 · personal taste profile ---------------- */

function TasteProfile({ c }: { c: Ctx }) {
  const g = T.comparisonOf(c.cups, c.comparison);
  return (
    <ChartCard wide testId="taste-profile" title="Your taste profile" sub={`Your better-rated cups against the others on each scale · averages: ${unitWord(c.w)}`}
      controls={<Pick label="Compare" value={c.comparison} onChange={(v) => c.setComparison(v as T.Comparison)} options={T.COMPARISONS.map((x) => ({ id: x.id, label: x.label }))} testId="taste-cohort" />}
      table={{ head: ["Scale", g.bLabel, "Cups", g.aLabel, "Cups", "Difference"], rows: c.scales.map((def) => {
        const a = T.summarize(g.a, (x) => T.answerOf(x, def.id), c.w), b = T.summarize(g.b, (x) => T.answerOf(x, def.id), c.w);
        return [`${def.label} (${def.low} → ${def.high})`, f2(b.mean), b.n, f2(a.mean), a.n, diffWord(def, a.mean != null && b.mean != null ? a.mean - b.mean : null)];
      }) }}>
      {g.ok ? <TwoProfiles c={c} a={g.a} b={g.b} aLabel={g.aLabel} bLabel={g.bLabel} testId="taste-profile-rows" />
        : <p className="muted small" data-testid="taste-profile-none">{g.why}</p>}
      <p className="muted small insight-foot">The difference is the better-rated group minus the other, in stops. It shows what you tend to enjoy, not what matters most or what causes it. Tap a marker for its cups.</p>
    </ChartCard>
  );
}

/* ---------------- 2 · what makes a great cup ---------------- */

function GreatCup({ c }: { c: Ctx }) {
  const rows = c.scales.map((def) => ({ def, stops: T.stopsOf(c.cups, def.id, c.w) }));
  const any = rows.some((x) => x.stops.some((s) => s.rating.n > 0));
  const overall = T.summarize(c.cups, (b) => b.rating, c.w);
  const yMin = T.ratingFloor([overall.mean, ...rows.flatMap((x) => x.stops.map((s) => s.rating.mean))]);
  return (
    <ChartCard wide testId="taste-stops" title="What makes a great cup?" sub={`Your average rating at each stop of each scale · bigger dot = more cups · dashed: your average across these cups · averages: ${unitWord(c.w)}`}
      table={{ head: ["Scale", "Stop", "Average rating", "Rated cups", "Coffees"], rows: rows.flatMap(({ def, stops }) => stops.map((s) => [def.label, cap(T.scaleWord(def, s.stop)), s.rating.mean != null ? `${s.rating.mean.toFixed(2)}★` : "—", s.rating.n, s.rating.coffees])) }}>
      {!any ? <p className="muted small">No rated cups with scale answers yet: rate a cup and answer How it brewed / Flavour.</p> : (
        <div className="taste-panels">
          {rows.map(({ def, stops }) => {
            const max = Math.max(1, ...stops.map((s) => s.rating.n));
            const n = stops.reduce((a, s) => a + s.rating.n, 0);
            return (
              <Panel key={def.id} title={def.label} foot={`${n} rated cup${n === 1 ? "" : "s"}${overall.mean != null ? ` · dashed: your average, ${overall.mean.toFixed(1)}★` : ""} · tap a dot`} testId="taste-stop-chart">
                {n === 0 ? <p className="muted small">No answers yet.</p> : <MiniPlot line yMin={yMin} refLine={overall.mean != null ? { y: overall.mean, label: `avg ${overall.mean.toFixed(1)}★` } : null} aria={`${def.label}: average rating at each stop`} xTicks={stopTicks} ends={[def.low, def.high]}
                  points={stops.map((s) => ({ x: s.stop, y: s.rating.mean, r: 3.5 + Math.sqrt(s.rating.n / max) * 6, few: isFew(s.rating, c.w),
                    tip: `${s.stop} · ${cap(T.scaleWord(def, s.stop))}: ${f1(s.rating.mean)}★`, sub: nWord(s.rating),
                    onClick: () => c.onDrill({ title: `${def.label}: ${T.scaleWord(def, s.stop)}`, cups: s.cups, scales: [def] }) }))} />}
              </Panel>
            );
          })}
        </div>
      )}
      <p className="muted small insight-foot">Roaster-note scores group by the nearest stop. Empty stops stay empty and aren't joined; paler dots rest on fewer than {FEW} {c.w === "coffee" ? "coffees" : "cups"}, so take them lightly.</p>
    </ChartCard>
  );
}

/* ---------------- 3 · distributions ---------------- */

/** Five steps of the chart colour into the card, light → strong (DIST_STEPS, held apart by tests/theme.test.mjs); the numbers sit on them in --dist-ink-N. */
const shade = (i: number) => `color-mix(in oklab, var(--chart-1) ${DIST_STEPS[i]}%, var(--surface))`;

function Distributions({ c }: { c: Ctx }) {
  const [mode, setMode] = usePref<"percent" | "count">("insights.tasteDist", "percent");
  const m = mode === "count" ? "count" : "percent";
  return (
    <ChartCard wide testId="taste-dist" title="How your answers spread" sub="Each scale's answers over its five stops, per cup; cups that didn't answer aren't counted"
      controls={<SegPick label="Display" value={m} onChange={setMode} options={[["percent", "Percent"], ["count", "Cups"]] as const} />}
      table={{ head: ["Scale", "1", "2", "3", "4", "5", "Answered", "Not answered"], rows: c.scales.map((def) => { const d = T.distributionOf(c.cups, def.id); return [`${def.label} (1 ${def.low} → 5 ${def.high})`, ...d.counts, d.n, d.unanswered]; }) }}>
      <div className="dist-key muted small" aria-hidden="true">
        <span>Stops:</span>
        {DIST_STEPS.map((_, i) => <span key={i}><i style={{ background: shade(i) }} />{i + 1}</span>)}
        <span><i className="empty" />no cups</span>
      </div>
      <div className="taste-dists">
        {c.scales.map((def) => {
          const d = T.distributionOf(c.cups, def.id);
          return (
            <div key={def.id} className="taste-dist" data-testid="taste-dist-chart">
              <div className="taste-dist-head"><strong>{def.label}</strong>{d.unanswered > 0 && <span className="muted small">{d.unanswered} didn't answer</span>}</div>
              {d.n ? (
                <div className="dist-bar" role="group" aria-label={`${def.label}: ${d.n} answers`}>
                  {d.counts.map((n, i) => {
                    const word = cap(T.scaleWord(def, i + 1)), pct = (n / d.n) * 100;
                    // A stop nobody picked keeps a narrow dashed slot, so every bar has all five stops in order.
                    if (!n) return <span key={i} className="dist-seg empty" title={`${i + 1} · ${word}: no cups`} role="img" aria-label={`${i + 1}, ${word}: no cups`}><b>{i + 1}</b></span>;
                    return (
                      <button key={i} type="button" className="dist-seg" style={{ flexGrow: n, background: shade(i), color: `var(--dist-ink-${i + 1})` }}
                        title={`${i + 1} · ${word}: ${n} cup${n === 1 ? "" : "s"} (${Math.round(pct)}%)`} aria-label={`${i + 1}, ${word}: ${n} cup${n === 1 ? "" : "s"}, ${Math.round(pct)}%. Show these cups`}
                        onClick={() => c.onDrill({ title: `${def.label}: ${T.scaleWord(def, i + 1)}`, cups: c.cups.filter((b) => T.answerStop(b, def.id) === i + 1), scales: [def] })}>
                        <b>{i + 1}</b>
                        {pct >= 9 && <span>{m === "percent" ? `${Math.round(pct)}%` : n}</span>}
                      </button>
                    );
                  })}
                </div>
              ) : <p className="muted small">No answers yet.</p>}
              <div className="taste-ends muted small"><span>1 · {def.low}</span><span>n={d.n}</span><span>{def.high} · 5</span></div>
            </div>
          );
        })}
      </div>
      <p className="muted small insight-foot">Roaster-note scores group by the nearest stop. Each bar runs from stop 1 (left, lightest) to stop 5 (right, strongest); a dashed slot is a stop no cup landed on. Narrow segments show only their stop: tap one, or see the table, for its numbers.</p>
    </ChartCard>
  );
}

/* ---------------- 4 · profile by category ---------------- */

const groupDef = (id: string) => GROUPS.find((g) => g.id === id) ?? GROUPS[0];
const GROUP_OPTS = GROUPS.map((g) => ({ id: g.id, label: g.label }));

function ProfileByGroup({ c }: { c: Ctx }) {
  const [by, setBy] = usePref<string>("insights.tasteMatrixBy", "origin");
  const [show, setShow] = usePref<"avg" | "diff">("insights.tasteMatrixShow", "avg");
  const diff = show === "diff";
  const g = groupDef(by);
  const groups = T.groupsOf(c.cups, (b) => g.get(b) as string | string[] | null, g.order);
  const cell = (cups: Item[], def: SliderDef) => T.summarize(cups, (x) => T.answerOf(x, def.id), c.w);
  const overall = new Map(c.scales.map((def) => [def.id, cell(c.cups, def).mean]));
  const delta = (s: T.Summary, def: SliderDef) => (s.mean != null && overall.get(def.id) != null ? s.mean - overall.get(def.id)! : null);
  const sd = (d: number) => (Math.abs(d) < 0.05 ? "0.0" : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}`);
  return (
    <ChartCard wide testId="taste-matrix" title="Scales by group"
      sub={diff ? `Difference from all cups, in scale stops · + = higher · averages: ${unitWord(c.w)}`
        : `Each group's average on every scale, 1–5 · darker = higher · averages: ${unitWord(c.w)}`}
      controls={<>
        <Pick label="Group by" value={g.id} onChange={setBy} options={GROUP_OPTS} testId="taste-matrix-by" />
        <SegPick label="Show" value={diff ? "diff" : "avg"} onChange={setShow} options={[["avg", "Average"], ["diff", "Against all cups"]] as const} />
      </>}
      table={{ head: [g.label, "Coffees", ...c.scales.map(scaleColumn)], rows: [
        ...(diff ? [["All these cups", T.coffeesIn(c.cups), ...c.scales.map((def) => f2(overall.get(def.id) ?? null))]] : []),
        ...groups.map((x) => [x.label, T.coffeesIn(x.cups), ...c.scales.map((def) => { const s = cell(x.cups, def), d = delta(s, def); return s.mean == null ? "—" : diff ? `${sd(d!)} (${s.n})` : `${s.mean.toFixed(1)} (${s.n})`; })]),
      ] }}>
      {diff && <CorrLegend lo="lower than all cups" hi="higher" ends={["−1", "+1"]} />}
      {groups.length ? (
        <div className="table-wrap heat-wrap" tabIndex={0} role="region" aria-label="Scales by group">
          <table className="heat">
            <thead><tr><th />{c.scales.map((s) => (
              <th key={s.id} scope="col">
                <button type="button" className="heat-col" title={`${s.label}: 1 ${s.low} → 5 ${s.high}. Show this scale across groups`} aria-label={`${s.label}: show it across ${g.label.toLowerCase()}`}
                  onClick={() => c.showScale(g.id, s.id)}>{scaleColumn(s)}</button>
              </th>
            ))}</tr></thead>
            <tbody>{groups.map((x) => {
              const k = T.coffeesIn(x.cups);
              return (
                <tr key={x.label}>
                  <th scope="row">{x.label}<span>{k} coffee{k === 1 ? "" : "s"}</span></th>
                  {c.scales.map((def) => {
                    const s = cell(x.cups, def), d = delta(s, def);
                    if (s.mean == null) return <td key={def.id} className="heat-none">—</td>;
                    const vs = d != null ? `, ${diffWord(def, d)} against all cups` : "";
                    return (
                      <td key={def.id}>
                        <button type="button" className="heat-tile"
                          style={diff ? tile(d! >= 0 ? "var(--corr-pos)" : "var(--corr-neg)", Math.abs(d!)) : tile("var(--chart-1)", (s.mean - 1) / 4)}
                          title={`${x.label}, ${def.label}: ${s.mean.toFixed(1)} (${T.scaleWord(def, Math.round(s.mean))})${vs}, ${nWord(s)}`}
                          aria-label={`${x.label}, ${def.label}: ${s.mean.toFixed(1)}, ${T.scaleWord(def, Math.round(s.mean))}${vs}, ${nWord(s)}. Show these cups`}
                          onClick={() => c.onDrill({ title: `${x.label} · ${def.label}`, cups: x.cups.filter((b) => T.answerOf(b, def.id) != null), scales: [def] })}>
                          <b>{diff ? sd(d!) : s.mean.toFixed(1)}</b><span>n={s.n}</span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      ) : <p className="muted small">Nothing to group here yet.</p>}
      <p className="muted small insight-foot">Tap a heading to compare that scale across groups, or a tile to see its cups.</p>
    </ChartCard>
  );
}

/* ---------------- 5 · one scale across groups ---------------- */

function ScaleByGroup({ c }: { c: Ctx }) {
  const by = c.breakBy, setBy = c.setBreakBy, scaleId = c.breakScale, setScale = c.setBreakScale;
  const g = groupDef(by), def = c.scales.find((s) => s.id === scaleId) ?? c.scales[0];
  if (!def) return null;
  const rows = T.groupsOf(c.cups, (b) => g.get(b) as string | string[] | null, g.order)
    .map((x) => ({ ...x, s: T.summarize(x.cups, (b) => T.answerOf(b, def.id), c.w) })).filter((x) => x.s.mean != null)
    .sort((a, b) => b.s.mean! - a.s.mean!);
  const pos = (v: number) => `${((v - 1) / 4) * 100}%`;
  const grid = [1, 2, 3, 4, 5].map((n) => <i key={n} className="bd-grid" style={{ left: pos(n) }} />);
  return (
    <ChartCard wide testId="taste-breakdown" title="One scale across groups" sub={`The average (dot) and the middle half of ${c.w === "coffee" ? "coffees" : "cups"} (bar) · averages: ${unitWord(c.w)}`}
      controls={<>
        <Pick label="Group by" value={g.id} onChange={setBy} options={GROUP_OPTS} testId="taste-break-by" />
        <Pick label="Scale" value={def.id} onChange={setScale} options={c.scales.map((s) => ({ id: s.id, label: scaleLabel(s) }))} testId="taste-break-scale" />
      </>}
      table={{ head: [g.label, "Average", "Middle half", "Cups", "Coffees"], rows: rows.map((x) => [x.label, f2(x.s.mean), x.s.q1 != null ? `${f1(x.s.q1)}–${f1(x.s.q3)}` : "—", x.s.n, x.s.coffees]) }}>
      {rows.length ? (
        <div className="bd" role="list">
          {rows.map((x) => (
            <button key={x.label} type="button" role="listitem" className={`bd-row${isFew(x.s, c.w) ? " few" : ""}`}
              onClick={() => c.onDrill({ title: `${x.label} · ${def.label}`, cups: x.cups.filter((b) => T.answerOf(b, def.id) != null), scales: [def] })}
              aria-label={`${x.label}: ${x.s.mean!.toFixed(2)}, ${T.scaleWord(def, Math.round(x.s.mean!))}; middle half ${f1(x.s.q1)} to ${f1(x.s.q3)}; ${nWord(x.s)}. Show these cups`}>
              <span className="bd-name">{x.label}</span>
              <span className="bd-track" aria-hidden="true">
                {grid}
                {x.s.q1 != null && <span className="bd-band" style={{ left: pos(x.s.q1), width: `calc(${pos(x.s.q3!)} - ${pos(x.s.q1)})` }} />}
                <b style={{ left: pos(x.s.mean!) }} />
              </span>
              <span className="bd-fig">{x.s.mean!.toFixed(2)} <span className="muted">({x.s.n})</span></span>
            </button>
          ))}
          <div className="bd-axis" aria-hidden="true">
            <span />
            <span className="bd-track">{[1, 2, 3, 4, 5].map((n) => <span key={n} className="bd-tick" style={{ left: pos(n) }}>{n}</span>)}</span>
            <span />
            <span />
            <span className="bd-words"><span>{def.low}</span><span>{def.high}</span></span>
            <span />
          </div>
        </div>
      ) : <p className="muted small">No answers for {def.label} here yet.</p>}
      <p className="muted small insight-foot">The number is the average and, in brackets, how many cups answered. Paler: fewer than {FEW} {c.w === "coffee" ? "coffees" : "cups"}. Tap a row for its cups.</p>
    </ChartCard>
  );
}

/* ---------------- 6 · settings against an outcome ---------------- */

/** The settings that are times: more is "longer". */
const TIMES = ["time", "drawdown"];
type Setting = { id: string; label: string; unit: string; x: (b: Item) => number | null; show: (v: number) => string; cups: Item[]; offDial: number; coffee?: boolean };
/** Brewing shows what you set when brewing; the coffee's own numbers (days off roast, elevation) are on the Coffee tab (owner's choice 2026-12-18). */
type SettingKind = "brew" | "coffee";
/** The settings a cup records, as numbers: temperature, ratio, dose, brew time, days off roast, then grind (one per grinder and method, on its dial's linear scale). */
function useSettings(cups: Item[], gear: Gear[], bags: Bag[]): Setting[] {
  const temp = useTemp(), elevUnit = useElevation().unit;
  return useMemo(() => {
    const bagById = new Map(bags.map((b) => [b.id, b as unknown as BagLife]));
    const out: Setting[] = [], grinds: Setting[] = [];
    const gkey = (b: Item) => `${b.grinderId ?? b.grinderName ?? ""}|${b.method ?? ""}`;
    for (const key of [...new Set(cups.filter((b) => b.grindSetting != null && (b.grinderId || b.grinderName)).map(gkey))]) {
      const mine = cups.filter((b) => gkey(b) === key);
      const g = gear.find((x) => x.id === mine[0].grinderId) ?? null;
      const show = (v: number) => fmtGrind(g ? valueToDial(g, v) : v, g);
      const x = (b: Item) => (gkey(b) !== key || b.grindSetting == null || !onDial(b.grindSetting, g) ? null : g ? dialToValue(g, b.grindSetting) : b.grindSetting);
      const m = mine[0].method ? METHOD_LABELS[mine[0].method as Method] ?? mine[0].method : null;
      grinds.push({ id: `grind-${key}`, label: "Grind", unit: [mine[0].grinderName, m].filter(Boolean).join(" · "), x, show, cups: mine, offDial: mine.filter((b) => b.grindSetting != null && !onDial(b.grindSetting, g)).length });
    }
    // A blade grinder has no dial: how long it ran.
    for (const key of [...new Set(cups.filter((b) => !b.preGround && b.grindTimeSec != null && (b.grinderId || b.grinderName)).map(gkey))]) {
      const mine = cups.filter((b) => gkey(b) === key), m = mine[0].method ? METHOD_LABELS[mine[0].method as Method] ?? mine[0].method : null;
      grinds.push({ id: `grind-time-${key}`, label: "Grind", unit: `${[mine[0].grinderName, m].filter(Boolean).join(" · ")} (grind time)`, x: (b) => (gkey(b) === key ? b.grindTimeSec ?? null : null), show: mmss, cups: mine, offDial: 0 });
    }
    const day = (b: Item) => { const bag = b.inventoryId != null ? bagById.get(b.inventoryId) : null; const d = bag ? agesAt(bag, new Date(b.brewedAt)).day : null; return d == null ? null : Math.floor(d); };
    out.push({ id: "temp", label: "Water temperature", unit: "", x: (b) => b.tempC ?? null, show: (v) => temp.fmt(v), cups, offDial: 0 });
    out.push({ id: "ratio", label: "Ratio", unit: "water per gram", x: (b) => ratioOf(b), show: (v) => `1:${v}`, cups, offDial: 0 });
    out.push({ id: "dose", label: "Dose", unit: "", x: (b) => b.doseG ?? null, show: (v) => `${Math.round(v * 10) / 10} g`, cups, offDial: 0 });
    out.push({ id: "time", label: "Brew time", unit: "", x: (b) => b.totalTimeSec ?? null, show: mmss, cups, offDial: 0 });
    out.push({ id: "drawdown", label: "Last pour to finish", unit: "from the brew timer", x: drawdownSec, show: mmss, cups, offDial: 0 });
    out.push({ id: "age", label: "Days off roast", unit: "frozen days left out", x: day, show: (v) => `day ${v}`, cups, offDial: 0, coffee: true });
    // Elevation (the coffee's, middle of a range): a blend's cup counts once per component that has one (owner's choice 2026-12-16).
    const ELEV = Symbol("elevation");
    const byElev = cups.flatMap((b) => {
      const bag = b.inventoryId != null ? bags.find((x) => x.id === b.inventoryId) : null;
      return elevationsOf(bag).map((m) => ({ ...b, [ELEV]: m }) as Item);
    });
    const blendCups = byElev.length > new Set(byElev.map((b) => b.id)).size;
    if (byElev.length) out.push({ id: "elevation", label: "Elevation", unit: blendCups ? "a blend counts once per component" : "", x: (b) => (b as any)[ELEV] ?? null,
      show: (v) => fmtElevation({ elevationLow: v, elevationHigh: null }, elevUnit) ?? "", cups: byElev, offDial: 0, coffee: true });
    // Grind last, one per grinder and method, the most-used first.
    return [...out, ...grinds.sort((a, b) => b.cups.length - a.cups.length)];
  }, [cups, gear, bags, temp, elevUnit]);
}

function useOutcome(key: string, scales: SliderDef[]) {
  const outcomes = useMemo(() => chartOutcomes(scales), [scales]);
  const [id, setId] = usePref<string>(key, "rating");
  const outcome: Outcome = outcomes.find((o) => o.id === id) ?? outcomes[0];
  const def = scales.find((s) => s.id === outcome.id) ?? null;
  const say = (v: number) => outcomeWord(v, def);
  return { outcomes, outcome, setId, def, say };
}

/** Points for a setting against the outcome (or each cup against its coffee's average), with means where 2+ cups share a value. */
function pointsOf(s: Setting, value: (b: Item) => number | null) {
  const points = s.cups.map((b) => ({ x: s.x(b), y: value(b), brew: b as Brew })).filter((p): p is { x: number; y: number; brew: Brew } => p.x != null && p.y != null);
  const by = new Map<number, number[]>();
  for (const p of points) by.set(p.x, [...(by.get(p.x) ?? []), p.y]);
  const groups = [...by].filter(([, v]) => v.length >= 2).map(([x, v]) => ({ x, n: v.length, avg: v.reduce((a, c) => a + c, 0) / v.length }));
  return { points, groups };
}
const settingName = (s: Setting) => (s.label === "Grind" ? `Grind · ${s.unit}` : s.label);

function SettingFindings({ c }: { c: Ctx }) {
  const settings = useSettings(c.cups, c.gear, c.bags).filter((x) => !x.coffee);
  const name = (s: Setting) => (s.label === "Grind" ? `the grind setting on ${s.unit}` : s.label.toLowerCase());
  const items = T.settingFindings(c.cups, settings).map((f) => {
    const s = settings.find((x) => x.id === f.setting)!;
    return <span data-testid="finding">A {TIMES.includes(s.id) ? "longer" : "higher"} {name(s)} tends to go with <b>{f.r > 0 ? "higher" : "lower"} ratings</b> (rank correlation {sr(f.r)} over {f.n} cups{f.within != null ? `; ${sr(f.within)} within coffees` : "; too few repeat cups of a coffee to check within coffees"}).</span>;
  });
  const filters = filterFindingLines(c.cups, c.gear);
  return <FindingsCard testId="brewing-findings" title="What stands out" items={[...items, ...filters]}
    rule={`A coffee filter is listed only over matched cups: the same recipe on the same gear, the grind within a step of the dial and about the same dose, with ${FILTER_FINDING.cups}+ cups of each. A setting is listed only with a rank correlation of ${T.FINDING.rho} or more with the rating over ${T.FINDING.pairs}+ cups, and not if it points the other way within coffees (against each coffee's average). Across coffees and gear a link can come from which you used.`}
    empty="No setting stands out by these rules in these cups." />;
}

function SettingsVsOutcome({ c, kind = "brew" }: { c: Ctx; kind?: SettingKind }) {
  const settings = useSettings(c.cups, c.gear, c.bags).filter((x) => !!x.coffee === (kind === "coffee"));
  const o = useOutcome("insights.tasteOutcome", c.scales);
  const [centred, setCentred] = usePref<boolean>("insights.tasteCentred", false);
  const dev = useMemo(() => T.centredBy(c.cups, o.outcome.id), [c.cups, o.outcome.id]);
  const value = (b: Item) => (centred ? dev.get(b.id) ?? null : T.answerOf(b, o.outcome.id));
  const all = settings.map((s) => ({ ...s, ...pointsOf(s, value) })).filter((s) => new Set(s.points.map((p) => p.x)).size >= 2);
  const grinds = all.filter((s) => s.label === "Grind");
  const [grindPick, setGrind] = usePref<string>("insights.tasteGrind", "");
  const grindShown = grindPick === "all" ? grinds : grinds.filter((s) => s.id === grindPick).concat(grinds.some((s) => s.id === grindPick) ? [] : grinds.slice(0, 1));
  const charts = all.filter((s) => s.label !== "Grind");
  const answered = c.cups.filter((b) => T.answerOf(b, o.outcome.id) != null);
  const leftOut = answered.length - answered.filter((b) => dev.has(b.id)).length;
  const baseCoffees = T.coffeesIn(answered.filter((b) => dev.has(b.id)));
  const span = Math.max(1, Math.ceil(Math.max(0, ...[...dev.values()].map(Math.abs))));
  const unit = o.outcome.scale ? "" : "★";
  const yAxis = centred ? { lo: -span, hi: span, ticks: Array.from({ length: span * 2 + 1 }, (_, i) => i - span), label: (t: number) => (t === 0 ? "avg" : `${t > 0 ? "+" : "−"}${Math.abs(t)}${unit}`) } : undefined;
  const sayDev = (v: number) => (Math.abs(v) < 0.05 ? "its coffee's average" : `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}${unit} ${o.outcome.scale ? `toward ${(v > 0 ? o.outcome.high : o.outcome.low).toLowerCase()}` : v > 0 ? "above" : "below"} its coffee's average`);
  const withAnswer = c.cups.filter((b) => T.answerOf(b, o.outcome.id) != null).length;
  return (
    <ChartCard wide testId={kind === "coffee" ? "coffee-settings" : "taste-settings"} title={kind === "coffee" ? "The coffee and how cups turned out" : "Settings and how cups turned out"}
      sub={kind === "coffee" ? "Days off roast and elevation against the rating or a scale, a dot per cup" : "Each setting against the rating or a scale, a dot per cup (per cup, whatever the weighting)"}
      controls={<>
        <Pick label="Outcome" value={o.outcome.id} onChange={o.setId} options={o.outcomes.map((x) => ({ id: x.id, label: x.label }))} testId="taste-outcome" />
        <label className="check small taste-centred"><Switch small checked={!!centred} onChange={(v) => setCentred(v)} data-testid="taste-centred" /> Against each coffee's average</label>
      </>}
      table={{ head: ["Setting", "Values", "Cups"], rows: all.map((s) => [settingName(s), `${s.show(Math.min(...s.points.map((p) => p.x)))} – ${s.show(Math.max(...s.points.map((p) => p.x)))}`, s.points.length]) }}>
      <p className="muted small" data-testid="taste-settings-n">
        {withAnswer} cup{withAnswer === 1 ? "" : "s"} {o.outcome.scale ? `answered ${o.outcome.label}` : "rated"}{o.outcome.scale && c.cups.length > withAnswer ? `; ${c.cups.length - withAnswer} without an answer left out` : ""}.
        {centred ? ` Each dot is the cup against the average of its coffee's cups in this view (${plural(baseCoffees, "coffee")}), so the coffee itself drops out; ${kind === "coffee" ? "the period sets" : "the filters and the period set"} those averages, so changing ${kind === "coffee" ? "it moves" : "them moves"} the baselines.${leftOut ? ` ${plural(leftOut, "cup")} left out: the only cup of its coffee here, or no coffee recorded.` : ""}` : kind === "coffee" ? " Across different coffees a pattern can come from the coffees themselves: try Against each coffee's average." : " Across different coffees a pattern can come from the coffees: try Against each coffee's average, or filter to one coffee."}
      </p>
      {grinds.length > 0 && (
        <div className="taste-grind" data-testid="taste-grind">
          <div className="taste-grind-head">
            <h4>Grind</h4>
            <Pick label="Grinder and method" value={grindPick === "all" ? "all" : grindShown[0]?.id ?? ""} onChange={setGrind} testId="taste-grind-pick"
              options={[...grinds.map((g) => ({ id: g.id, label: `${g.unit} (${g.points.length})` })), ...(grinds.length > 1 ? [{ id: "all", label: "Show every grinder" }] : [])]} />
          </div>
          <div className="taste-panels">
            {grindShown.map((s) => (
              <Panel key={s.id} title={<>Grind <span className="muted small">{s.unit}</span></>} testId="taste-scatter"
                foot={`${s.points.length} cups · ${plural(T.coffeesIn(s.points.map((p) => p.brew)), "coffee")}${mixedFilters(s.points.map((p) => p.brew)) ? ` · ${MIXED_FILTERS}` : ""}${s.offDial ? ` · ${s.offDial} off this grinder's dial left out` : ""}`}>
                <Scatter mono id={s.id} points={s.points} groups={s.groups} show={s.show} outcome={o.outcome} say={centred ? sayDev : o.say} yAxis={yAxis} onOpen={c.onOpen} />
              </Panel>
            ))}
          </div>
        </div>
      )}
      {charts.length ? (
        <div className="taste-panels taste-panels-even">
          {charts.map((s) => (
            <Panel key={s.id} title={s.label === "Grind" ? <>Grind <span className="muted small">{s.unit}</span></> : s.label} testId="taste-scatter"
              foot={`${plural(s.points.length, "cup")} · ${plural(T.coffeesIn(s.points.map((p) => p.brew)), "coffee")}${s.unit && s.label !== "Grind" ? ` · ${s.unit}` : ""}${s.offDial ? ` · ${s.offDial} off this grinder's dial left out` : ""}`}>
              <Scatter mono id={s.id} points={s.points} groups={s.groups} show={s.show} outcome={o.outcome} say={centred ? sayDev : o.say} yAxis={yAxis} onOpen={c.onOpen} />
            </Panel>
          ))}
        </div>
      ) : !grinds.length && <p className="muted small">Not enough variety in these cups' {kind === "coffee" ? "days off roast or elevations" : "settings"} to compare yet.</p>}
      <p className="muted small insight-foot">The grey line follows the average outcome along each {kind === "coffee" ? "chart" : "setting"} (by value, or in groups of cups where there are many).{kind === "coffee" ? "" : " Grind is per grinder and grind category, on its own dial, never mixed."} Tap a dot to open its cup.</p>
    </ChartCard>
  );
}

/* ---------------- 7 / 8 · correlations ---------------- */

const sr = (r: number) => `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(2)}`;
/** A correlation tile: filled in the accent (+) or its opposite hue (−), stronger = more colour; the number and n on it in the text colour. */
function CorrCell({ r, n, label, onClick }: { r: number | null; n: number; label: string; onClick?: () => void }) {
  if (r == null) return <td className="heat-none" title={`${label}: not enough cups (${n} paired, ${T.MIN_PAIRS} needed) or one side never varies`}><b>—</b><span>n={n}</span></td>;
  return (
    <td>
      <button type="button" className="heat-tile" style={tile(r >= 0 ? "var(--corr-pos)" : "var(--corr-neg)", Math.abs(r))} onClick={onClick} title={`${label}: ${sr(r)}, ${n} cups`}
        aria-label={`${label}: ${sr(r)} (${Math.abs(r) < 0.1 ? "no clear link" : r > 0 ? "rise together" : "one rises as the other falls"}), ${n} cups. Show them`}>
        <b>{sr(r)}</b><span>n={n}</span>
      </button>
    </td>
  );
}
function CorrLegend({ lo = "one rises as the other falls", hi = "rise together", ends = ["−1", "+1"] }: { lo?: string; hi?: string; ends?: [string, string] }) {
  return (
    <div className="corr-legend muted small" aria-hidden="true">
      <span>{ends[0]}</span>
      <i className="corr-ramp" />
      <span>{ends[1]}</span>
      <span className="corr-legend-words">← {lo} · {hi} →</span>
    </div>
  );
}

function SettingCorrelations({ c }: { c: Ctx }) {
  const settings = useSettings(c.cups, c.gear, c.bags).filter((x) => !x.coffee); // the coffee's own numbers are on the Coffee tab
  const grinds = settings.filter((s) => s.id.startsWith("grind-"));
  const [grindPick, setGrind] = useState<string>("none");
  const rows = settings.filter((s) => !s.id.startsWith("grind-") || s.id === grindPick);
  const outcomes = useMemo(() => chartOutcomes(c.scales), [c.scales]);
  return (
    <ChartCard wide testId="taste-corr" title="Brewing correlations" sub={`Spearman rank correlation of each setting with each outcome, per cup; pairs with both values only, shown from ${T.MIN_PAIRS}`}
      controls={<Pick label="Grind" value={grindPick} onChange={setGrind} options={[{ id: "none", label: "Leave grind out" }, ...grinds.map((g) => ({ id: g.id, label: g.unit }))]} testId="taste-corr-grind" />}
      table={{ head: ["Setting", ...outcomes.map((o) => o.label)], rows: rows.map((s) => [settingName(s), ...outcomes.map((o) => { const k = T.spearman(s.cups, s.x, (b) => T.answerOf(b, o.id)); return k.r == null ? `— (n=${k.n})` : `${sr(k.r)} (n=${k.n})`; })]) }}>
      <CorrLegend />
      <div className="table-wrap heat-wrap" tabIndex={0} role="region" aria-label="Brewing correlations">
        <table className="heat">
          <thead><tr><th />{outcomes.map((o) => <th key={o.id} scope="col" title={o.label}>{o.scale ? scaleColumn(o) : "Rating"}</th>)}</tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.label}{s.label === "Grind" && <span>{s.unit}</span>}</th>
              {outcomes.map((o) => {
                const k = T.spearman(s.cups, s.x, (b) => T.answerOf(b, o.id));
                const sc = pointsOf(s, (b) => T.answerOf(b, o.id));
                const def = c.scales.find((d) => d.id === o.id) ?? null;
                const say = (v: number) => outcomeWord(v, def);
                return <CorrCell key={o.id} r={k.r} n={k.n} label={`${s.label} and ${o.label}`}
                  onClick={() => c.onDrill({ title: `${s.label} and ${o.label}`, sub: `Spearman ${sr(k.r!)} over ${k.n} cups.`, cups: k.pairs as Item[], scales: def ? [def] : undefined,
                    chart: <Scatter mono id={`corr-${s.id}-${o.id}`} points={sc.points} groups={sc.groups} show={s.show} outcome={o} say={say} onOpen={c.onOpen} /> })} />;
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="muted small insight-foot">A positive value means the outcome is higher as the setting rises. Filter by coffee or gear to narrow the comparison. Tap a tile for its scatter and cups.</p>
    </ChartCard>
  );
}

function ScaleCorrelations({ c }: { c: Ctx }) {
  const cols = c.scales.slice(0, -1), rows = c.scales.slice(1);
  return (
    <ChartCard wide testId="taste-scorr" title="Scales that go together" sub={`Spearman rank correlation between your answers, per cup; shown from ${T.MIN_PAIRS} pairs`}
      table={{ head: ["", ...c.scales.map(scaleColumn)], rows: c.scales.map((a, i) => [scaleColumn(a), ...c.scales.map((b, j) => { if (j >= i) return ""; const k = T.spearman(c.cups, (x) => T.answerOf(x, a.id), (x) => T.answerOf(x, b.id)); return k.r == null ? `— (n=${k.n})` : `${sr(k.r)} (n=${k.n})`; })]) }}>
      <CorrLegend />
      <div className="table-wrap heat-wrap" tabIndex={0} role="region" aria-label="Scales that go together">
        <table className="heat">
          <thead><tr><th />{cols.map((s) => <th key={s.id} scope="col" title={s.label}>{scaleColumn(s)}</th>)}</tr></thead>
          <tbody>{rows.map((a, ii) => (
            <tr key={a.id}>
              <th scope="row" title={a.label}>{scaleColumn(a)}</th>
              {cols.map((b, j) => {
                if (j > ii) return <td key={b.id} className="heat-blank" />;
                const k = T.spearman(c.cups, (x) => T.answerOf(x, a.id), (x) => T.answerOf(x, b.id));
                return <CorrCell key={b.id} r={k.r} n={k.n} label={`${a.label} and ${b.label}`}
                  onClick={() => c.onDrill({ title: `${a.label} and ${b.label}`, sub: `How the ${k.n} cups that answered both spread over the two scales.`, cups: k.pairs as Item[], scales: [a, b],
                    chart: <CompassGrid cells={T.compassGrid(k.pairs as Item[], b.id, a.id)} xDef={b} yDef={a} mode="count" /> })} />;
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="muted small insight-foot">A positive value means the two scores tend to rise together. Tap a tile for the 5 × 5 spread.</p>
    </ChartCard>
  );
}

/* ---------------- 9 · global compass ---------------- */

type CompassMode = "count" | "rating" | "share";
/** Two scales as a 5 × 5 lattice: a bubble on each crossing, its area by cups, its number inside. */
function CompassGrid({ cells, xDef, yDef, mode, onCell }: { cells: T.Cell<Item>[]; xDef: SliderDef; yDef: SliderDef; mode: CompassMode; onCell?: (cell: T.Cell<Item>) => void }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const side = Math.max(xDef.low.length, xDef.high.length) * 7.5 + 12;
  const size = Math.max(0, Math.min(W - 2 * side, 440)), step = size / 4.6, top = 26, H = top + size + 26;
  const ox = (W - size) / 2 + step * 0.3, oy = top + step * 0.3;
  const cx = (x: number) => ox + (x - 1) * step, cy = (y: number) => oy + (5 - y) * step;
  const max = Math.max(1, ...cells.map((x) => x.cups.length));
  const value = (k: T.Cell<Item>) => mode === "count" ? String(k.cups.length) : mode === "rating" ? (k.meanRating != null ? k.meanRating.toFixed(1) : "–") : k.highShare != null ? `${Math.round(k.highShare * 100)}%` : "–";
  const tip = (k: T.Cell<Item>) => `${cap(T.scaleWord(xDef, k.x))}, ${T.scaleWord(yDef, k.y)}: ${k.cups.length} cup${k.cups.length === 1 ? "" : "s"}${mode === "count" ? "" : k.meanRating == null ? ` (fewer than ${T.MIN_CELL} rated: no summary)` : mode === "rating" ? `, ${k.meanRating.toFixed(1)}★ on average` : `, ${Math.round(k.highShare! * 100)}% rated ${T.HIGH_RATED}★ or more`}`;
  const h = hover != null ? cells[hover] : null;
  const mid = W / 2, midY = cy(3);
  return (
    <div className="chart" ref={ref}>
      {W > 0 && size > 0 && (
        <svg width={W} height={H} role="group" aria-label={`${xDef.label} against ${yDef.label}`} onMouseLeave={() => setHover(null)}>
          {[1, 2, 3, 4, 5].map((i) => <g key={i}><line x1={cx(i)} x2={cx(i)} y1={cy(5)} y2={cy(1)} className="grid compass-grid" /><line x1={cx(1)} x2={cx(5)} y1={cy(i)} y2={cy(i)} className="grid compass-grid" /></g>)}
          <text x={mid} y={14} className="compass-axis" textAnchor="middle">{yDef.high}</text>
          <text x={mid} y={H - 6} className="compass-axis" textAnchor="middle">{yDef.low}</text>
          <text x={cx(1) - step * 0.3 - 6} y={midY} className="compass-axis" textAnchor="end" dominantBaseline="middle">{xDef.low}</text>
          <text x={cx(5) + step * 0.3 + 6} y={midY} className="compass-axis" textAnchor="start" dominantBaseline="middle">{xDef.high}</text>
          {cells.map((k, i) => {
            if (!k.cups.length) return null;
            const r = Math.max(Math.min(11, step * 0.3), Math.sqrt(k.cups.length / max) * step * 0.47);
            const fill = mode === "rating" ? (k.meanRating != null ? `color-mix(in oklab, ${rateColor(k.meanRating)} 60%, var(--surface))` : null) : mode === "share" ? (k.highShare != null ? `color-mix(in oklab, var(--chart-1) ${Math.round(15 + k.highShare * 45)}%, var(--surface))` : null) : "color-mix(in oklab, var(--chart-1) 55%, var(--surface))";
            return (
              <g key={i}>
                <circle cx={cx(k.x)} cy={cy(k.y)} r={r} className={`compass-cell${fill ? "" : " unrated"}`} style={fill ? { fill } : undefined} />
                <text x={cx(k.x)} y={cy(k.y)} className="compass-fig" textAnchor="middle" dominantBaseline="central">{value(k)}</text>
              </g>
            );
          })}
          {cells.map((k, i) => (
            <rect key={`h${i}`} x={cx(k.x) - step / 2} y={cy(k.y) - step / 2} width={step} height={step} className="hit" tabIndex={k.cups.length ? 0 : -1} role={onCell && k.cups.length ? "button" : "img"}
              aria-label={tip(k)} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              onClick={() => k.cups.length && onCell?.(k)} onKeyDown={(e) => { if (onCell && k.cups.length && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onCell(k); } }} />
          ))}
        </svg>
      )}
      {h && W > 0 && <div className="tip" style={{ left: Math.min(Math.max(cx(h.x), 90), W - 90), top: cy(h.y) - step / 2 }} role="status">{tip(h)}</div>}
    </div>
  );
}

function GlobalCompass({ c }: { c: Ctx }) {
  const [xId, setX] = usePref<string>("insights.tasteCompassX", "extraction");
  const [yId, setY] = usePref<string>("insights.tasteCompassY", "strength");
  const [mode, setMode] = usePref<CompassMode>("insights.tasteCompassMode", "count");
  const xDef = c.scales.find((s) => s.id === xId) ?? c.scales[0], yDef = c.scales.find((s) => s.id === yId) ?? c.scales[1] ?? c.scales[0];
  if (!xDef || !yDef) return null;
  const cells = T.compassGrid(c.cups, xDef.id, yDef.id);
  const placed = cells.reduce((a, k) => a + k.cups.length, 0);
  const m: CompassMode = mode === "rating" || mode === "share" ? mode : "count";
  const opts = c.scales.map((s) => ({ id: s.id, label: scaleLabel(s) }));
  return (
    <ChartCard wide testId="taste-compass" title="Where your cups land" sub={`Two scales as a 5 × 5 grid · ${placed} cups answered both`}
      controls={<>
        <Pick label="Across" value={xDef.id} onChange={setX} options={opts} testId="taste-compass-x" />
        <Pick label="Up" value={yDef.id} onChange={setY} options={opts} testId="taste-compass-y" />
        <SegPick label="Show" value={m} onChange={setMode} options={[["count", "Cups"], ["rating", "Avg rating"], ["share", `${T.HIGH_RATED}★+ share`]] as const} />
      </>}
      table={{ head: [scaleLabel(xDef), scaleLabel(yDef), "Cups", "Rated", "Average rating", `Rated ${T.HIGH_RATED}★+`], rows: cells.filter((k) => k.cups.length).map((k) => [cap(T.scaleWord(xDef, k.x)), cap(T.scaleWord(yDef, k.y)), k.cups.length, k.rated, k.meanRating != null ? `${k.meanRating.toFixed(1)}★` : "—", k.highShare != null ? `${Math.round(k.highShare * 100)}%` : "—"]) }}>
      {placed ? <CompassGrid cells={cells} xDef={xDef} yDef={yDef} mode={m} onCell={(k) => c.onDrill({ title: `${cap(T.scaleWord(xDef, k.x))}, ${T.scaleWord(yDef, k.y)}`, cups: k.cups, scales: [xDef, yDef] })} />
        : <p className="muted small">No cups answered both {xDef.label} and {yDef.label} yet.</p>}
      <p className="muted small insight-foot">Bubble area = cups (per cup, whatever the weighting).{[xDef, yDef].some((s) => roasterScale(s.id)) ? " Roaster-note scores group by the nearest stop." : ""}{m === "rating" ? " Coloured by the average rating, red 1★ → green 5★." : ""}{m !== "count" ? ` A spot with fewer than ${T.MIN_CELL} rated cups shows no ${m === "rating" ? "average" : "share"} (hollow).` : ""} There's no ideal spot for everyone. Tap a bubble for its cups.</p>
    </ChartCard>
  );
}

/* ---------------- 10 · compare two ---------------- */

function CompareTwo({ c }: { c: Ctx }) {
  const [by, setBy] = usePref<string>("insights.tasteCompareBy", "origin");
  const g = groupDef(by);
  const groups = T.groupsOf(c.cups, (b) => g.get(b) as string | string[] | null, g.order);
  const [aPick, setA] = useState<string | null>(null), [bPick, setB] = useState<string | null>(null);
  const a = groups.find((x) => x.label === aPick) ?? groups[0], b = groups.find((x) => x.label === bPick) ?? groups.find((x) => x !== a) ?? groups[0];
  const both = a && b ? a.cups.filter((x) => b.cups.includes(x)).length : 0;
  const head = (x: { label: string; cups: Item[] }) => { const s = T.summarize(x.cups, (y) => y.rating, c.w); return { rating: s.mean, n: x.cups.length, coffees: T.coffeesIn(x.cups) }; };
  const opts = groups.map((x) => ({ id: x.label, label: x.label }));
  return (
    <ChartCard wide testId="taste-compare" title="Compare two" sub={`Two groups side by side on every scale · averages: ${unitWord(c.w)}`}
      controls={<>
        <Pick label="Group by" value={g.id} onChange={(v) => { setBy(v); setA(null); setB(null); }} options={GROUP_OPTS} testId="taste-compare-by" />
        {groups.length >= 2 && a && b && <>
          <div className="taste-pair" data-testid="taste-pair">
            <Pick label="First" value={a.label} onChange={setA} options={opts} testId="taste-compare-a" />
            <Pick label="Second" value={b.label} onChange={setB} options={opts} testId="taste-compare-b" />
          </div>
        </>}
      </>}
      table={{ head: ["Scale", a?.label ?? "First", "Cups", b?.label ?? "Second", "Cups", "Second against first"], rows: a && b ? c.scales.map((def) => {
        const sa = T.summarize(a.cups, (x) => T.answerOf(x, def.id), c.w), sb = T.summarize(b.cups, (x) => T.answerOf(x, def.id), c.w);
        return [def.label, f2(sa.mean), sa.n, f2(sb.mean), sb.n, diffWord(def, sa.mean != null && sb.mean != null ? sb.mean - sa.mean : null)];
      }) : [] }}>
      {groups.length >= 2 && a && b ? (
        <>
          <div className="taste-compare-heads">
            {[a, b].map((x, i) => { const h = head(x); return <div key={i} className="stat-tile" data-testid={i ? "compare-second" : "compare-first"}><div className="stat-label"><i className={`tp-key ${i ? "a" : "b"}`} aria-hidden="true" />{x.label}</div><div className="stat-value">{h.rating != null ? `${h.rating.toFixed(2)}★` : "—"}</div><div className="muted small">{plural(h.n, "cup")} · {plural(h.coffees, "coffee")}</div></div>; })}
          </div>
          {a === b && <p className="muted small">Pick two different groups.</p>}
          {both > 0 && a !== b && <p className="muted small">{both} cup{both === 1 ? " is" : "s are"} in both groups.</p>}
          {/* First is listed first and drawn grey; the difference reads Second against First. */}
          <TwoProfiles c={c} a={b.cups} b={a.cups} aLabel={b.label} bLabel={a.label} testId="taste-compare-rows" />
        </>
      ) : <p className="muted small">These cups have only one {g.label.toLowerCase()} so far.</p>}
    </ChartCard>
  );
}

/* ---------------- 11 · over time ---------------- */

function OverTime({ c }: { c: Ctx }) {
  const [period, setPeriod] = usePref<T.Period>("insights.tastePeriod", "month");
  const [pick, setPick] = usePref<string>("insights.tasteTimeScales", "flavour");
  const p: T.Period = period === "week" || period === "quarter" ? period : "month";
  const defaults = ["clarity", "acidity", "sweetness"].map((id) => c.scales.find((s) => s.id === id)).filter((s): s is SliderDef => !!s);
  const shown = pick === "flavour" ? (defaults.length ? defaults : c.scales.slice(0, 3)) : c.scales.filter((s) => s.id === pick);
  const series = shown.map((def) => ({ def, rows: T.overTime(c.cups, def.id, p, c.w) }));
  return (
    <ChartCard wide testId="taste-time" title="Scales over time" sub={`Each period's average, 1–5 · averages: ${unitWord(c.w)} · periods without an answer stay empty`}
      controls={<>
        <SegPick label="Period" value={p} onChange={setPeriod} options={[["week", "Weekly"], ["month", "Monthly"], ["quarter", "Quarterly"]] as const} />
        <Pick label="Scales" value={shown.length > 1 ? "flavour" : shown[0]?.id ?? "flavour"} onChange={setPick} testId="taste-time-scales"
          options={[{ id: "flavour", label: defaults.map((d) => d.label).join(" / ") || "Three scales" }, ...c.scales.map((s) => ({ id: s.id, label: s.label }))]} />
      </>}
      table={{ head: ["Period", ...series.map((s) => scaleLabel(s.def)), "Cups"], rows: (series[0]?.rows ?? []).map((r, i) => [r.label, ...series.map((s) => (s.rows[i]?.s.mean != null ? `${s.rows[i].s.mean!.toFixed(1)} (${s.rows[i].s.n})` : "—")), r.cups.length]) }}>
      <div className="taste-panels">
        {series.map(({ def, rows }) => {
          const every = Math.max(1, Math.ceil(rows.length / 6));
          const n = rows.reduce((a, r) => a + r.s.n, 0);
          return (
            <Panel key={def.id} title={def.label} aside={`1 ${def.low} → 5 ${def.high}`} foot={`${n} answers · tap a period`} testId="taste-time-chart">
              {rows.some((r) => r.s.mean != null) ? <MiniPlot line aria={`${def.label} per ${p}`}
                xTicks={rows.map((r, i) => ({ x: i, label: i % every === 0 || i === rows.length - 1 ? r.label : "" })).filter((t) => t.label)}
                counts={rows.map((r) => r.s.n)}
                points={rows.map((r, i) => ({ x: i, y: r.s.mean, few: isFew(r.s, c.w), tip: `${r.label}: ${f1(r.s.mean)}${r.s.mean != null ? `, ${T.scaleWord(def, Math.round(r.s.mean))}` : ""}`, sub: nWord(r.s),
                  onClick: () => c.onDrill({ title: `${def.label}: ${r.label}`, cups: r.cups.filter((b) => T.answerOf(b, def.id) != null), scales: [def] }) }))} />
                : <p className="muted small">No answers yet.</p>}
            </Panel>
          );
        })}
      </div>
      <p className="muted small insight-foot">n = how many cups answered that scale in the period (– = none). A trend can come from changing coffees or gear as much as from your taste.</p>
    </ChartCard>
  );
}
