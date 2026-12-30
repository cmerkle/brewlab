import { Icon } from "./icons";
import { PRE_GROUND } from "../shared/grindsize";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtG, fmtRatio, pourWeights, ratioOf, type Pours, type Step } from "../shared/brew";
import { fmtTarget, marginSec, targetWords } from "../shared/target";
import { caffeineShareMg } from "../shared/caffeine";
import { CaffeineInfo } from "./CaffeineInfo";
import type { Brew } from "./api";
import { grindLabel } from "./grindui";
import { fmtTime, Glyph, useData, useTemp } from "./ui";

// Small line icons for the number cards (24-unit grid, stroked like the app's glyphs).
const TILE_ICONS = {
  scales: "M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4",
  dose: "M9 3.5C5.5 5 4 10 6 14.5s7.5 6.5 10.5 4S20 10 17.5 6.5 12 2 9 3.5ZM10 4.5c2.5 2.5 2.5 5.5.5 8s-2 5 0 7.5",
  water: "M12 3.5s6 6.5 6 10.8a6 6 0 0 1-12 0c0-4.3 6-10.8 6-10.8Z",
  ratio: "M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM19 5 5 19",
  temp: "M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0Z",
  grind: "M12 3v3M12 18v3M3 12h3M18 12h3M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  cost: "M3.5 4.5h8l9 9-7 7-9-9v-7ZM8 9h.01",
  recipe: "M5 4h14v16H5zM8 8h8M8 12h8M8 16h5",
  cup: "M4 5h13v6a6.5 6.5 0 0 1-13 0V5ZM17 6h3v3a3 3 0 0 1-3 3M3 20h16",
  filter: "M3 5h18l-6.5 14h-5L3 5ZM3 5l6.5 3.5h5L21 5",
  kettle: "M6 9h9l1.5 11h-12L6 9ZM8 9a2.5 2.5 0 0 1 5 0M15.5 13l3-1.5L20 6h2M6 11H3.5v6H5",
  scale: "M4 6h16v13H4zM4 14.5h16M8 17h3M7 6V4h10v2",
  server: "M8 3h8M9 3v4L5.5 15a4 4 0 0 0 3.7 5.5h5.6a4 4 0 0 0 3.7-5.5L15 7V3M6.5 13h11",
  pitcher: "M4 5h12.5v3l1.3 9.2a3 3 0 0 1-3 3.3H9a3 3 0 0 1-3-3.3L7.2 9 4 5ZM16.7 8.5H20v7h-2.4",
  storage: "M6 7h12v13H6zM5 3.5h14V7H5zM6 13h12",
  tool: "M9 3h6v4.5l-1.5 2V14h-3V9.5L9 7.5V3ZM6 14h12v3.5H6zM7.5 20.5h9",
  caffeine: "M13 2 5 14h6l-1 8 9-13h-6l1-7Z",
  time: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.5V12l3 2",
  rating: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z",
  bag: "M7 3h10l3 7v11H4V10l3-7ZM4 10h16M9 15h6",
} as const;

export type Metric = {
  key: keyof typeof TILE_ICONS;
  label: string;
  value: string;
  unit?: string;
  sub?: string | null;
  testId?: string;
  valueTestId?: string;
  bar?: RangeBarProps;
  featured?: boolean;
  action?: React.ReactNode;
  /** A tiny trend line (no axes) of the period's values, one per day/week/month; null = a gap. Decoration only: the number says it. */
  spark?: (number | null)[];
};

/** A sparkline: the shape of a series, in the chart colour, scaled to its own min–max; gaps break the line. */
export function Sparkline({ values }: { values: (number | null)[] }) {
  const nums = values.filter((v): v is number => v != null);
  if (values.length < 2 || nums.length < 2) return null;
  const lo = Math.min(...nums), hi = Math.max(...nums), span = hi - lo || 1;
  const W = 100, H = 24, x = (i: number) => (i / (values.length - 1)) * W, y = (v: number) => H - 2 - ((v - lo) / span) * (H - 4);
  const runs: string[] = [];
  let cur: string[] = [];
  values.forEach((v, i) => {
    if (v == null) { if (cur.length) runs.push(cur.join(" ")); cur = []; return; }
    cur.push(`${x(i).toFixed(2)},${y(v).toFixed(2)}`);
  });
  if (cur.length) runs.push(cur.join(" "));
  return (
    <svg className="sparkline" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" data-testid="sparkline">
      {runs.map((pts, i) => pts.includes(" ")
        ? <polyline key={i} points={pts} fill="none" stroke="var(--chart-1)" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        : <circle key={i} cx={pts.split(",")[0]} cy={pts.split(",")[1]} r="1.2" fill="var(--chart-1)" />)}
    </svg>
  );
}

export function MetricIcon({ name }: { name: Metric["key"] }) {
  return <Icon d={TILE_ICONS[name]} size={15} />;
}

/** A long amount ("$1,234.50") is set smaller, so it stays on one line in a third of a phone's width. */
const longNumber = (value: string) => { const n = /^\D{0,4}(\d[\d.,\s]*)\D{0,4}$/.exec(value)?.[1].trim().length ?? 0; return n >= 10 ? " long longer" : n >= 8 ? " long" : ""; };
export function MetricTile({ tile: t, children, place }: { tile: Metric; children?: React.ReactNode; place?: Place }) {
  return (
    <div className={`num-tile tile-${t.key}${t.featured ? " featured" : ""}${place?.lone ?? ""}`} style={place?.style} data-testid={t.testId}>
      <span className="tile-head"><MetricIcon name={t.key} /><span>{t.label}</span>{t.action}</span>
      <span className={`num${/^[A-Z][a-z]+([ -][a-z]+)*$/.test(t.value) ? " words" : ""}${longNumber(t.value)}`} data-testid={t.valueTestId}>{t.value}{t.unit && <small> {t.unit}</small>}</span>
      {t.bar && <RangeBar {...t.bar} />}
      {t.spark && <Sparkline values={t.spark} />}
      {t.sub && <span className="num-sub">{t.sub}</span>}
      {children}
    </div>
  );
}

/**
 * Where each card sits, per width (the container's: s < 410 px, m < 700 px, w wider): cards per row, and the short row
 * at the end shared evenly so no row ends ragged. A card alone in its row spans it as a strip (label
 * left, number right). The grid has 12 tracks, so rows hold 1, 2, 3, 4 or 6 cards.
 */
type Place = { style: React.CSSProperties; lone: string };
const BP = ["s", "m", "w"] as const;
function perRow(n: number, bp: (typeof BP)[number], max: number): number {
  const ok = (k: number) => Math.min(k, max);
  if (bp === "s") return ok(Math.min(2, n));
  if (bp === "m") return ok(n <= 3 ? n : n % 3 !== 1 ? 3 : n % 2 === 0 ? 2 : 3);
  if (n <= max && [1, 2, 3, 4, 6].includes(n)) return n;
  const pick = [4, 3].filter((k) => k <= max).sort((a, b) => score(n % b) - score(n % a))[0] ?? ok(2);
  return pick;
}
const score = (r: number) => (r === 0 ? 2 : r >= 2 ? 1 : 0);
function places(n: number, max: number, roomy = false): Place[] {
  const out: Place[] = Array.from({ length: n }, () => ({ style: {}, lone: "" }));
  for (const bp of BP) {
    const k = roomy && n === 6 && bp !== "s" ? Math.min(bp === "m" ? 2 : 3, max) : perRow(n, bp, max), r = n % k;
    for (let i = 0; i < n; i++) {
      const short = r !== 0 && i >= n - r;
      const span = 12 / (short ? r : k);
      (out[i].style as Record<string, string>)[`--sp-${bp}`] = String(span);
      if (span === 12 && n > 1) out[i].lone += ` lone-${bp}`;
    }
  }
  return out;
}

export function MetricCards({ tiles, label, testId, className, max = 6 }: {
  tiles: Metric[]; label: string; testId?: string; className?: string;
  /** Most cards in a row on wide screens. */ max?: number;
}) {
  // Six cards, one with a button beside its label: two a row, three on wide screens, so the label isn't broken mid-word.
  const at = places(tiles.length, max, tiles.some((t) => t.action));
  return (
    <section className={className ? `metric-cards ${className}` : "metric-cards"} data-testid={testId} aria-label={label}>
      <div className="brew-numbers">{tiles.map((t, i) => <MetricTile key={t.label} tile={t} place={at[i]} />)}</div>
    </section>
  );
}

/** Keep the unit small even when the setting has a secondary adjustment to show underneath. */
export function grindMetric(grind: string, grinder?: string | null) {
  if (grind.startsWith(PRE_GROUND)) {
    const size = grind.slice(PRE_GROUND.length + 2);
    return size ? { value: size.replace(/^./, (c) => c.toUpperCase()), unit: undefined, sub: PRE_GROUND } : { value: PRE_GROUND, unit: undefined, sub: undefined };
  }
  // A blade grinder's "Medium, 12 s": the size large, the time under it.
  const blade = /^([A-Z][a-z]+[a-z -]*), (\d+ (?:min|s)\b.*)$/.exec(grind);
  if (blade) return { value: blade[1], unit: undefined, sub: [blade[2], grinder].filter(Boolean).join(" · ") };
  const [primary, ...secondary] = grind.split(" · ");
  const setting = /^(\d[\d.,]*[½⅓⅔⅙⅚⅐⅑]?(?: \d+\/\d+)?)(?: (.+))?$/.exec(primary);
  return { value: setting?.[1] ?? primary, unit: setting?.[2], sub: [grinder, ...secondary].filter(Boolean).join(" · ") };
}

export function BrewNumbers({ b }: { b: Brew }) {
  const { gear, settings } = useData();
  const temp = useTemp();
  const espresso = gear.find((g) => g.id === b.brewerId)?.defaultMethod === "espresso" || b.method === "espresso";
  const grinderGear = gear.find((g) => g.id === b.grinderId);
  const grind = grindLabel(b, gear, false);
  const bt = b.targetSec ?? null;
  // An older or imported brew may have its finish only in the timer's timeline.
  const total = b.totalTimeSec ?? b.timeline?.finishSec ?? null;
  const caffeine = brewCaffeineMetric(b);
  const tiles: Metric[] = [
    { key: "dose", label: "Dose", value: fmtG(b.doseG), unit: "g" },
    { key: "water", label: espresso ? "Yield" : "Water", value: fmtG(b.waterG), unit: "g", sub: b.waterName },
    { key: "ratio", label: "Ratio", value: fmtRatio(ratioOf(b.doseG, b.waterG)) },
    ...(b.tempC != null ? [{ key: "temp" as const, label: "Temp", value: temp.fmt(b.tempC).slice(0, -2), unit: `°${temp.unit}` }] : []),
    ...(grind !== "—" ? [{ key: "grind" as const, label: "Grind", ...grindMetric(grind, grinderGear?.name ?? b.grinderName) }] : []),
    ...(total != null
      ? [{ key: "time" as const, label: "Time", value: fmtTime(total), sub: bt != null ? targetWords(total, bt, settings.targetMarginPct) : null,
        bar: bt != null ? targetRange(total, bt, marginSec(bt, settings.targetMarginPct)) : undefined }]
      : bt != null ? [{ key: "time" as const, label: "Target", value: fmtTarget(bt) }] : []),
    ...(caffeine ? [caffeine] : []),
  ];
  return <MetricCards tiles={tiles} label="The numbers" testId="brew-facts" />;
}

export function brewCaffeineMetric(b: Brew): Metric | null {
  if (b.caffeineMg == null) return null;
  return {
    key: "caffeine", label: "Est. caffeine", value: Math.round(caffeineShareMg(b)).toLocaleString(), unit: "mg", testId: "brew-caffeine", action: <CaffeineInfo />,
    sub: (b.drankShare ?? b.share ?? 1) < 0.995 ? `${Math.round(b.caffeineMg).toLocaleString()} mg in the full brew` : undefined,
  };
}

type RangeBarProps = {
  max: number;
  fill?: number;
  segments?: { from: number; to: number; style: "muted" | "band" }[];
  tick?: number;
  dot?: number;
};

function targetRange(time: number, target: number, margin: number): RangeBarProps {
  return { max: Math.max(time, target + margin) * 1.15, segments: [{ from: target - margin, to: target + margin, style: "band" }], tick: target, dot: time };
}

/** A visual scale whose meaning is given by the surrounding card's text or accessible description. */
export function RangeBar({ max, fill, segments, tick, dot }: RangeBarProps) {
  const pct = (v: number) => Math.min(100, Math.max(0, (v / (max || 1)) * 100));
  return (
    <div className="range-bar" aria-hidden="true">
      {fill != null && fill > 0 && <span className="range-segment range-fill" style={{ width: `${pct(fill)}%` }} />}
      {segments?.filter(({ from, to }) => pct(to) > pct(from)).map(({ from, to, style }) => (
        <span key={`${style}-${from}-${to}`} className={`range-segment range-${style}`} style={{ left: `${pct(from)}%`, width: `${pct(to) - pct(from)}%` }} />
      ))}
      {tick != null && <span className="range-tick" style={{ left: `${pct(tick)}%` }} />}
      {dot != null && <span className="range-dot" style={{ left: `${pct(dot)}%` }} />}
    </div>
  );
}

export function FreshnessBar({ day, rest, peakEnd, label, testId, compact }: {
  day: number | null; rest: number; peakEnd: number; label: string; testId?: string; compact?: boolean;
}) {
  const max = Math.max(Math.ceil(peakEnd * 1.35), Math.ceil((day ?? 0) + 3), peakEnd + 7);
  return (
    <div className="fresh-bar" role="img" aria-label={label} data-testid={testId}>
      <RangeBar max={max} dot={day ?? undefined} segments={[
        { from: 0, to: rest, style: "muted" },
        { from: rest, to: peakEnd, style: "band" },
      ]} />
      {!compact && <div className="fresh-scale muted" aria-hidden="true">
        <span>Roast</span>
        <span>Peak {rest}–{peakEnd} d</span>
        <span>Past</span>
      </div>}
    </div>
  );
}

export function BrewSteps({ b }: { b: Brew }) {
  const tl = b.timeline?.steps.length ? b.timeline : null;
  const steps: Step[] = b.steps?.length ? b.steps : (tl?.steps.map((s, i) => ({ label: `Step ${i + 1}`, atSec: s.plannedSec, targetWaterG: s.plannedG ?? null })) ?? []);
  if (!steps.length) return null;
  return (
    <section className="card stack brew-section" data-testid={tl ? "brew-page-timeline" : "brew-page-steps"}>
      <div className="row between">
        <h3 className="eyebrow">{tl ? "Steps as brewed" : "Steps"}</h3>
        {tl?.entered && <span className="small muted" data-testid="timeline-entered">Entered after brewing, not timed</span>}
      </div>
      <StepList steps={steps} recorded={tl?.steps} />
    </section>
  );
}

function StepDetail({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const [overflow, setOverflow] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const detail = ref.current;
    if (!detail) return;
    const measure = () => setOverflow(detail.scrollHeight > 2 * parseFloat(getComputedStyle(detail).lineHeight) + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(detail);
    return () => observer.disconnect();
  }, [text]);
  return (
    <div className="detail">
      <span ref={ref} id={id} className={open ? undefined : "clamp"}>{text}</span>
      {overflow && <button type="button" aria-label={open ? "Collapse step instructions" : "Expand step instructions"} aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)} />}
    </div>
  );
}

type StepListProps = {
  steps: Step[];
  active?: number;
  follow?: boolean;
  times?: number[];
  poured?: Pours;
  recorded?: NonNullable<Brew["timeline"]>["steps"];
  onEdit?: (i: number) => void;
  onRemove?: (i: number) => void;
  onAdd?: () => void;
  removable?: (i: number) => boolean;
};

/** The timer follows the active row inside the list. Setup inserts editing controls on the same rows. */
export function StepList({ steps, active, follow, times, poured, recorded, onEdit, onRemove, onAdd, removable }: StepListProps) {
  const weights = useMemo(() => poured ? pourWeights(steps, poured) : null, [steps, poured]);
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const ol = ref.current;
    if (!follow || !ol || active == null) return;
    const li = ol.children[active] as HTMLElement | undefined;
    if (!li) return;
    const prev = ol.children[active - 1] as HTMLElement | undefined;
    const top = prev ? prev.offsetTop + prev.offsetHeight / 2 : li.offsetTop;
    ol.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }, [active, follow]);

  const adjusted = recorded?.some((s) => s.pouredG != null);
  let previousGrams: number | null = null;
  let previousDiff = 0;
  return (
    <>
      <ol ref={ref} className={`timeline steps${follow ? " follow" : ""}${onEdit ? " editable" : ""}`} data-testid={recorded ? undefined : "steps"} tabIndex={follow ? 0 : undefined} aria-label={follow ? "Pour steps" : undefined}>
        {steps.map((s, i) => {
          const record = recorded?.[i];
          const at = record?.startSec ?? times?.[i] ?? s.atSec ?? 0;
          const off = record ? Math.round(record.startSec - record.plannedSec) : 0;
          const planned = record?.plannedG ?? s.targetWaterG ?? null;
          const grams = record?.pouredG ?? weights?.[i] ?? planned;
          const diff = grams != null && planned != null ? grams - planned : 0;
          const changed = Math.abs(diff) >= 0.05;
          const repeated = grams != null && grams === previousGrams && (!changed || Math.abs(diff - previousDiff) < 0.05);
          if (grams != null) {
            previousGrams = grams;
            previousDiff = diff;
          }
          return (
            <li key={i} className={active === i ? "active" : active != null && i < active ? "done" : ""} aria-current={active === i ? "step" : undefined}>
              <span className="at">{fmtTime(at)}{Math.abs(off) >= 2 && <span className="diff">{off > 0 ? "+" : "−"}{Math.abs(off)} s</span>}</span>
              <div className="what">
                <span className="lbl">{s.label}</span>
                {s.detail && <StepDetail text={s.detail} />}
              </div>
              <span className="g" data-testid={recorded ? adjusted && grams != null && !repeated ? "timeline-water" : undefined : "step-target"} title={changed && planned != null ? `Planned ${fmtG(planned)} g` : undefined}>
                {grams != null && <StepGrams grams={grams} diff={changed ? diff : 0} repeated={repeated} recorded={!!recorded} />}
              </span>
              {onEdit && <span className="step-btns">
                <button type="button" className="step-btn" aria-label={`Edit step ${i + 1}: ${s.label}`} data-testid={`step-edit-${i}`} onClick={() => onEdit(i)}><Glyph name="edit" size={18} /></button>
                {onRemove && <button type="button" className="step-btn" aria-label={`Remove step ${i + 1}: ${s.label}`} data-testid={`step-remove-${i}`} disabled={removable ? !removable(i) : steps.length <= 1} onClick={() => onRemove(i)}><Glyph name="close" size={18} /></button>}
              </span>}
            </li>
          );
        })}
      </ol>
      {onAdd && <button type="button" className="small-btn step-add" data-testid="step-add" onClick={onAdd}>+ Add step</button>}
    </>
  );
}

function StepGrams({ grams, diff, repeated, recorded }: { grams: number; diff: number; repeated: boolean; recorded: boolean }) {
  const weight = `${fmtG(grams)} g`;
  if (!diff) return repeated ? <span className="sr-only">{weight}</span> : weight;
  const delta = `${diff > 0 ? "+" : "−"}${fmtG(Math.abs(diff))} g`;
  const note = recorded ? delta : ` (${delta})`;
  return repeated
    ? <span className="sr-only">{weight}{note}</span>
    : <>{weight}<span className="diff">{note}</span></>;
}
