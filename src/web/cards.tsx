import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtG, fmtRatio, pourWeights, ratioOf, type Pours, type Step } from "../shared/brew";
import { fmtTarget, marginSec, targetWords } from "../shared/target";
import type { Brew } from "./api";
import { grindLabel } from "./grindui";
import { fmtTime, Glyph, useData, useTemp } from "./ui";

// Small line icons for the number cards (24-unit grid, stroked like the app's glyphs).
const TILE_ICONS = {
  dose: "M9 3.5C5.5 5 4 10 6 14.5s7.5 6.5 10.5 4S20 10 17.5 6.5 12 2 9 3.5ZM10 4.5c2.5 2.5 2.5 5.5.5 8s-2 5 0 7.5",
  water: "M12 3.5s6 6.5 6 10.8a6 6 0 0 1-12 0c0-4.3 6-10.8 6-10.8Z",
  ratio: "M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM19 5 5 19",
  temp: "M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0Z",
  grind: "M12 3v3M12 18v3M3 12h3M18 12h3M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  cost: "M12 3v18M16 7.5c0-2-8-3-8 1 0 3 8 2 8 6 0 4-8 3-8 1",
  recipe: "M5 4h14v16H5zM8 8h8M8 12h8M8 16h5",
  cup: "M4 5h13v6a6.5 6.5 0 0 1-13 0V5ZM17 6h3v3a3 3 0 0 1-3 3M3 20h16",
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
};

export function MetricCards({ tiles, label, testId, className }: { tiles: Metric[]; label: string; testId?: string; className?: string }) {
  const tile = (t: Metric) => (
    <div key={t.label} className={`num-tile tile-${t.key}`} data-testid={t.testId}>
      <span className="tile-head">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={TILE_ICONS[t.key]} /></svg>
        {t.label}
      </span>
      <span className="num" data-testid={t.valueTestId}>{t.value}{t.unit && <small> {t.unit}</small>}</span>
      {t.bar && <RangeBar {...t.bar} />}
      {t.sub && <span className="num-sub">{t.sub}</span>}
    </div>
  );
  return (
    <section className={className ? `metric-cards ${className}` : "metric-cards"} data-testid={testId} aria-label={label}>
      <div className="brew-numbers">
        {tiles.length < 3 ? tiles.map(tile) : <>
          {tiles.slice(0, -2).map(tile)}
          <div className="tile-pair">{tiles.slice(-2).map(tile)}</div>
        </>}
      </div>
    </section>
  );
}

/** Keep the unit small even when the setting has a secondary adjustment to show underneath. */
export function grindMetric(grind: string, grinder?: string | null) {
  const [primary, ...secondary] = grind.split(" · ");
  const setting = /^(\d[\d.,]*)(?: (.+))?$/.exec(primary);
  return { value: setting?.[1] ?? primary, unit: setting?.[2], sub: [grinder, ...secondary].filter(Boolean).join(" · ") };
}

export function BrewNumbers({ b }: { b: Brew }) {
  const { gear, settings } = useData();
  const temp = useTemp();
  const espresso = gear.find((g) => g.id === b.brewerId)?.defaultMethod === "espresso" || b.method === "espresso";
  const grinderGear = gear.find((g) => g.id === b.grinderId);
  const grind = grindLabel(b, gear, false);
  const bt = b.targetSec ?? null;
  const tiles: Metric[] = [
    { key: "dose", label: "Dose", value: fmtG(b.doseG), unit: "g" },
    { key: "water", label: espresso ? "Yield" : "Water", value: fmtG(b.waterG), unit: "g", sub: b.waterName },
    { key: "ratio", label: "Ratio", value: fmtRatio(ratioOf(b.doseG, b.waterG)) },
    ...(b.tempC != null ? [{ key: "temp" as const, label: "Temp", value: temp.fmt(b.tempC).slice(0, -2), unit: `°${temp.unit}` }] : []),
    ...(grind !== "—" ? [{ key: "grind" as const, label: "Grind", ...grindMetric(grind, grinderGear?.name ?? b.grinderName) }] : []),
    ...(b.totalTimeSec != null
      ? [{ key: "time" as const, label: "Time", value: fmtTime(b.totalTimeSec), sub: bt != null ? targetWords(b.totalTimeSec, bt, settings.targetMarginPct) : null,
        bar: bt != null ? targetRange(b.totalTimeSec, bt, marginSec(bt, settings.targetMarginPct)) : undefined }]
      : bt != null ? [{ key: "time" as const, label: "Target", value: fmtTarget(bt) }] : []),
  ];
  return <MetricCards tiles={tiles} label="The numbers" testId="brew-facts" />;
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

export function FreshnessBar({ day, rest, peakEnd, label, testId }: {
  day: number | null; rest: number; peakEnd: number; label: string; testId?: string;
}) {
  const max = Math.max(Math.ceil(peakEnd * 1.35), Math.ceil((day ?? 0) + 3), peakEnd + 7);
  return (
    <div className="fresh-bar" role="img" aria-label={label} data-testid={testId}>
      <RangeBar max={max} dot={day ?? undefined} segments={[
        { from: 0, to: rest, style: "muted" },
        { from: rest, to: peakEnd, style: "band" },
      ]} />
      <div className="fresh-scale muted" aria-hidden="true">
        <span>Roast</span>
        <span>Peak {rest}–{peakEnd} d</span>
        <span>Past {peakEnd} d+</span>
      </div>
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
      {onAdd && <button type="button" className="step-add" data-testid="step-add" onClick={onAdd}><Glyph name="plus" size={18} /> Add step</button>}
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
