// Small, dependency-free charts for Insights (inline SVG + HTML), following one set of specs:
// one hue (--chart-1, validated on both surfaces), bars ≤ 24px with a 4px rounded data end and a
// square baseline, hairline solid gridlines on round ticks, a hover/focus tooltip on every mark,
// and a table view for every chart (the card's "Table" toggle) so no value is hover-only.
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { niceTicks, pct, ringShares } from "../../shared/insights";

/** Width of an element, kept current (the charts draw in real pixels so text never scales). */
/**
 * An element's width, kept current. A callback ref, so it follows the element even when it mounts later than the
 * component (a chart that waits for data, or a page remounted after a fold): a ref read once on mount never saw it.
 */
export function useWidth<T extends HTMLElement>() {
  const [w, setW] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    setW(Math.floor(el.getBoundingClientRect().width));
    ro.current = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.current.observe(el);
  }, []);
  useEffect(() => () => ro.current?.disconnect(), []);
  return [ref, w] as const;
}

/** A chart's size: `height`, or more when its card is stretched to match a taller one beside it (.chart.fill). */
function useChartSize(height: number) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    const read = (r: { width: number; height: number }) => setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
    read(el.getBoundingClientRect());
    ro.current = new ResizeObserver(([e]) => read(e.contentRect));
    ro.current.observe(el);
  }, []);
  useEffect(() => () => ro.current?.disconnect(), []);
  return [ref, size.w, Math.max(height, size.h)] as const;
}

type OpenMark = () => void;

function markProps(label: string, open?: OpenMark) {
  return {
    tabIndex: 0, role: open ? "button" : "img", "aria-label": open ? `${label}. Open details` : label,
    onClick: open ? (e: { currentTarget: HTMLElement | SVGElement }) => {
      e.currentTarget.focus({ preventScroll: true });
      open();
    } : undefined,
    onKeyDown: open ? (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
    } : undefined,
  };
}

const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 1 }));

/** `from`: the first row that only shows once open (where "Other" was). */
export type ShowAll = { open: boolean; total: number; from: number; onToggle: () => void };

/** "Show all 11" / "Show fewer", right under a chart's rows (owner's choice): you reach "Other", then open it. */
function ShowAllButton({ title, body, open, total, from, onToggle }: ShowAll & { title: string; body: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const was = useRef(open), byKey = useRef(false);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    const button = ref.current;
    if (!button) return;
    if (open) {
      // The new rows push the button down: with a keyboard, go on from the first of them (or the table).
      const rows = document.getElementById(body);
      if (byKey.current) (rows?.querySelectorAll("li")[from]?.querySelector<HTMLElement>("[tabindex]") ?? rows?.querySelector<HTMLElement>(".table-wrap"))?.focus({ preventScroll: true });
      return;
    }
    // Folding a long list moves the button up, maybe off the screen: bring it back with the rows above it.
    const b = button.getBoundingClientRect(), view = button.closest("main")?.getBoundingClientRect();
    if (b.top < Math.max(0, view?.top ?? 0) || b.bottom > Math.min(window.innerHeight, view?.bottom ?? Infinity)) button.scrollIntoView({ block: "center" });
  }, [open, body, from]);
  const words = open ? "Show fewer" : `Show all ${total}`;
  return (
    <button ref={ref} type="button" className="link small show-all" aria-expanded={open} aria-controls={body} aria-label={`${words}: ${title}`}
      onClick={(e) => { byKey.current = e.detail === 0; onToggle(); }}>{words}</button>
  );
}

/** A card: title, a one-line subtitle, the chart — or its table. */
export function ChartCard({ title, sub, table, children, wide, action, controls, showAll, testId }: {
  title: string; sub?: ReactNode; table: { head: string[]; rows: (string | number)[][] }; children: ReactNode; wide?: boolean; action?: ReactNode;
  /** Labelled pickers under the title, shown with the chart and its table alike (the table follows them). */
  controls?: ReactNode;
  /** A chart that leaves rows out: "Show all 11" / "Show fewer" under them. */
  showAll?: ShowAll; testId?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const body = useId();
  return (
    <section className={`card insight-card${wide ? " wide" : ""}`} data-testid={testId}>
      <header className="insight-head">
        <div className="insight-title">
          <h3>{title}</h3>
          {sub && <div className="muted small">{sub}</div>}
        </div>
        <div className="insight-actions">
          {action}
          {/* Nothing charted, nothing to list. */}
          {(asTable || table.rows.length > 0) && <button type="button" className="link small" aria-pressed={asTable} onClick={() => setAsTable((x) => !x)}>{asTable ? "Chart" : "Table"}</button>}
        </div>
      </header>
      {controls && <div className="chart-controls">{controls}</div>}
      <div id={body} className="insight-body">{asTable ? (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={`${title}: table`}>
          <table className="data-table">
            <thead><tr>{table.head.map((h, i) => <th key={i} scope="col" className={i ? "num" : ""}>{h}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? "num" : ""}>{typeof c === "number" ? fmt(c) : c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : children}</div>
      {showAll && <ShowAllButton title={title} body={body} {...showAll} />}
    </section>
  );
}

/** Columns from one baseline, e.g. brews per day. The tallest column is labelled; the rest on hover / focus / in the table. */
/**
 * A rating's colour, 1★ red → 5★ green (`--rate-0…4`, per theme, 3:1 on cards), mixed between stops for
 * averages and half stars. Only for marks that encode a rating: the one exception to the one-hue chart rule.
 */
export function rateColor(r: number): string {
  const t = Math.min(4, Math.max(0, r - 1)), i = Math.min(3, Math.floor(t)), f = t - i;
  return f < 0.01 ? `var(--rate-${i})` : `color-mix(in oklab, var(--rate-${i}) ${Math.round((1 - f) * 100)}%, var(--rate-${i + 1}))`;
}

export function ColumnChart({ data, unit, height: least = 190, ariaLabel, labelGap = 56, top: fixedTop, format = fmt, tickFormat, reference }: {
  /** `color`: this column's fill (rating charts); `none`: shown instead of the value for an empty column ("No rated brews"). */
  data: { label: string; value: number; detail?: string; color?: string; none?: string; open?: OpenMark }[]; unit: [string, string]; height?: number; ariaLabel: string;
  /** Minimum room per x label (px): dates need ~56, "5★" far less. */
  labelGap?: number;
  /** A fixed top for the scale (5 for ratings), with a gridline per whole number. */
  top?: number;
  format?: (n: number) => string;
  /** The scale's numbers (default: whole numbers plain, others like `format`); money passes its own. */
  tickFormat?: (n: number) => string;
  reference?: { value: number; label: string };
}) {
  const fmt = format;
  const [ref, W, height] = useChartSize(least);
  const [hover, setHover] = useState<number | null>(null);
  const n = data.length;
  const max = Math.max(0, ...data.map((d) => d.value));
  const ticks = fixedTop != null ? Array.from({ length: fixedTop + 1 }, (_, i) => i) : niceTicks(Math.max(max, reference?.value ?? 0), 4);
  const top = ticks[ticks.length - 1];
  const tickText = (t: number) => (tickFormat ? tickFormat(t) : Number.isInteger(t) ? t.toLocaleString() : fmt(t));
  // Room on the left for the widest scale label ("$0.50" needs more than "4"): about 6.5 px a character at the tick size.
  const padL = Math.max(30, Math.ceil(Math.max(...ticks.map((t) => tickText(t).length)) * 6.5) + 8), padR = 4, padT = reference ? 34 : 18, padB = 24;
  const plotW = Math.max(0, W - padL - padR), plotH = height - padT - padB;
  const band = n ? plotW / n : 0;
  const barW = Math.max(1, Math.min(24, band - 2)); // 2px surface gap between touching bars
  const xOf = (i: number) => padL + i * band + (band - barW) / 2;
  const yOf = (v: number) => padT + plotH - (top ? (v / top) * plotH : 0);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / labelGap))));
  const peak = data.findIndex((d) => d.value === max && max > 0);
  const word = (v: number) => (v === 1 ? unit[0] : unit[1]);
  const col = (i: number) => {
    const d = data[i];
    const x = xOf(i), y = yOf(d.value), h = padT + plotH - y;
    if (h <= 0) return null;
    const r = Math.min(4, barW / 2, h);
    return <path d={`M${x},${padT + plotH} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${padT + plotH} Z`} className={`col${hover === i ? " hot" : ""}`} style={d.color ? { fill: d.color } : undefined} />;
  };
  return (
    <div className="chart fill" ref={ref} style={{ minHeight: least }}>
      {W > 0 && (
        <svg width={W} height={height} role="group" aria-label={ariaLabel}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={yOf(t)} y2={yOf(t)} className={t === 0 ? "axis" : "grid"} />
              <text x={padL - 6} y={yOf(t)} className="tick" textAnchor="end" dominantBaseline="middle">{tickText(t)}</text>
            </g>
          ))}
          {data.map((_, i) => <g key={i}>{col(i)}</g>)}
          {reference && <g role="img" aria-label={reference.label} data-testid="column-reference">
            {/* Its words sit above the plot, beside a piece of the line, so they're never on the columns; the line has the card's colour under it. */}
            <line x1={padL} x2={W - padR} y1={yOf(reference.value)} y2={yOf(reference.value)} className="column-reference under" />
            <line x1={padL} x2={W - padR} y1={yOf(reference.value)} y2={yOf(reference.value)} className="column-reference" />
            <line x1={padL} x2={padL + 20} y1={8} y2={8} className="column-reference" />
            <text x={padL + 26} y={8} className="tick" dominantBaseline="central">{reference.label}</text>
          </g>}
          {peak >= 0 && hover == null && (!reference || Math.abs(yOf(max) - yOf(reference.value)) > 15) && (
            <text x={xOf(peak) + barW / 2} y={yOf(max) - 5} className="peak" textAnchor="middle">{fmt(max)}</text>
          )}
          {data.map((d, i) => (i % labelEvery === 0 ? <text key={i} x={xOf(i) + barW / 2} y={height - 6} className="tick" textAnchor="middle">{d.label}</text> : null))}
          {data.map((d, i) => (
            <rect key={i} x={padL + i * band} y={padT} width={band} height={plotH} className="hit"
              {...markProps(`${d.label}: ${d.none ?? `${fmt(d.value)} ${word(d.value)}`}${d.detail ? `, ${d.detail}` : ""}`, d.open)}
              onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
          ))}
        </svg>
      )}
      {hover != null && data[hover] && W > 0 && (
        <div className="tip" style={{ left: Math.min(Math.max(xOf(hover) + barW / 2, 60), W - 60), top: Math.min(yOf(data[hover].value), padT + plotH - 4) }} role="status">
          {data[hover].none ?? <><strong>{fmt(data[hover].value)}</strong> {word(data[hover].value)}</>}
          <div className="muted">{data[hover].label}{data[hover].detail ? ` · ${data[hover].detail}` : ""}</div>
        </div>
      )}
    </div>
  );
}

/** Ranked horizontal bars: name and figure on one line, the bar below (works at any width). */
export function BarList({ rows, max, value, note, empty = "Nothing here yet." }: {
  rows: RankRow[]; max?: number; value?: (v: number) => string; note?: ReactNode; empty?: string;
}) {
  const top = max ?? Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="muted small">{empty}</p>;
  return (
    <>
      <ol className="barlist">
        {rows.map((r) => (
          <li key={r.label}>
            <div className="barlist-mark" {...markProps(`${r.label}: ${r.figure}${r.sub ? `, ${r.sub}` : ""}`, r.open)}>
            <div className="barlist-line">
              <span className="barlist-name">{r.label}</span>
              <span className="barlist-fig"><strong>{r.figure}</strong></span>
            </div>
            <div className="barlist-track" aria-hidden="true"><span style={{ width: `${top ? Math.max(1.5, (r.value / top) * 100) : 0}%` }} title={value ? value(r.value) : undefined} /></div>
            {r.sub && <div className="barlist-sub muted">{r.sub}</div>}
            </div>
          </li>
        ))}
      </ol>
      {note && <p className="muted small">{note}</p>}
    </>
  );
}

/** Rows × columns of counts on a one-hue ramp (5 steps; empty cells are the track). */
/** `labelEvery`: label every nth column with its start (e.g. the hour), spanning n columns, so narrow columns stay readable. */
export function Heatmap({ rows, cols, labelEvery = 1, grid, unit, open }: { open?: (row: number, col: number) => OpenMark | undefined; rows: string[]; cols: string[]; labelEvery?: number; grid: number[][]; unit: [string, string] }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(0, ...grid.flat());
  const step = (v: number) => (v <= 0 || !max ? 0 : Math.max(1, Math.ceil((v / max) * 5)));
  return (
    // Every label and cell is a direct grid item with a fixed row height (WebKit mis-sizes
    // aspect-ratio cells inside display:contents rows, so neither is used).
    <div className="heatmap" style={{ gridTemplateColumns: `auto repeat(${cols.length}, minmax(0, 1fr))`, gridTemplateRows: `auto repeat(${rows.length}, var(--hm-cell)) auto` }}
      role="group" aria-label="Brews by weekday and time of day">
      <span />
      {cols.map((c, j) => (j % labelEvery ? null : (
        <span key={c} className={`hm-col${labelEvery > 1 ? " start" : ""}`} aria-hidden="true" style={{ gridColumn: `${j + 2} / span ${Math.min(labelEvery, cols.length - j)}`, gridRow: 1 }}>
          {labelEvery > 1 ? c.split("–")[0] : c}
        </span>
      )))}
      {rows.map((r, i) => (
        <Fragment key={r}>
          <span className="hm-rowlabel">{r}</span>
          {cols.map((c, j) => {
            const v = grid[i][j];
            const id = `${i}-${j}`;
            return (
              <span key={c} className={`hm-cell s${step(v)}${hover === id ? " hot" : ""}`} {...markProps(`${r} ${c}: ${v} ${v === 1 ? unit[0] : unit[1]}`, open?.(i, j))}
                onPointerEnter={() => setHover(id)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(id)} onBlur={() => setHover(null)}>
                {hover === id && <span className="tip hm-tip" role="status"><strong>{v}</strong> {v === 1 ? unit[0] : unit[1]}<span className="muted"> · {r} {c}</span></span>}
              </span>
            );
          })}
        </Fragment>
      ))}
      <span />
      <div className="hm-legend" style={{ gridColumn: `2 / span ${cols.length}` }} aria-hidden="true">
        <span className="muted small">Fewer</span>{[1, 2, 3, 4, 5].map((s) => <span key={s} className={`hm-cell s${s}`} />)}<span className="muted small">More</span>
      </div>
    </div>
  );
}

/** One headline number with an optional comparison to the previous period. */
export function StatTile({ label, value, delta, testId }: { label: string; value: string; delta?: string | null; testId?: string }) {
  return (
    <div className="stat-tile" data-testid={testId}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {delta && <div className="stat-delta muted small">{delta}</div>}
    </div>
  );
}

/**
 * A running total over time: a 2px line with a light area wash, the total labelled at the end,
 * and a crosshair that snaps to the nearest day (pointer, or ←/→ once focused).
 */
export function LineChart({ data, format, tickFormat = format, ariaLabel, height: least = 190, dayWord = "that day" }: {
  data: { label: string; value: number; day: number; open?: OpenMark }[]; format: (n: number) => string; /** The scale's numbers, when they're written another way (money). */ tickFormat?: (n: number) => string; ariaLabel: string; height?: number; dayWord?: string;
}) {
  const [ref, W, height] = useChartSize(least);
  const [hover, setHover] = useState<number | null>(null);
  const n = data.length;
  const max = Math.max(0, ...data.map((d) => d.value));
  const ticks = niceTicks(max, 4);
  const top = ticks[ticks.length - 1];
  const endLabel = n ? format(data[n - 1].value) : "";
  const padL = 44, padT = 12, padB = 24, padR = Math.max(12, endLabel.length * 7 + 14);
  const plotW = Math.max(0, W - padL - padR), plotH = height - padT - padB;
  const xOf = (i: number) => padL + (n > 1 ? (i / (n - 1)) * plotW : plotW / 2);
  const yOf = (v: number) => padT + plotH - (top ? (v / top) * plotH : 0);
  const line = data.map((d, i) => `${i ? "L" : "M"}${xOf(i).toFixed(1)},${yOf(d.value).toFixed(1)}`).join(" ");
  const area = n ? `${line} L${xOf(n - 1).toFixed(1)},${padT + plotH} L${xOf(0).toFixed(1)},${padT + plotH} Z` : "";
  const labels = Math.max(2, Math.min(6, Math.floor(plotW / (data.some((d) => d.label.length > 7) ? 95 : 70))));
  const labelIdx = n > 1 ? [...new Set(Array.from({ length: labels }, (_, k) => Math.round((k / (labels - 1)) * (n - 1))))] : [0];
  const indexAt = (clientX: number, el: Element) => {
    const x = clientX - el.getBoundingClientRect().left;
    return Math.max(0, Math.min(n - 1, Math.round(((x - padL) / Math.max(1, plotW)) * (n - 1))));
  };
  const h = hover != null && hover < n ? hover : null;
  const canOpen = data.some((d) => d.open);
  return (
    <div className="chart fill" ref={ref} style={{ minHeight: least }}>
      {W > 0 && n > 0 && (
        <svg width={W} height={height} role={canOpen ? "button" : "img"} tabIndex={0} aria-label={`${ariaLabel}: ${endLabel} by ${data[n - 1].label}${canOpen ? ". Use arrow keys to choose a day and Enter or Space to open its details" : ""}`}
          onPointerMove={(e) => setHover(indexAt(e.clientX, e.currentTarget))} onPointerDown={(e) => setHover(indexAt(e.clientX, e.currentTarget))} onPointerLeave={() => setHover(null)}
          onClick={canOpen ? (e) => {
            const i = indexAt(e.clientX, e.currentTarget);
            e.currentTarget.focus({ preventScroll: true });
            setHover(i);
            data[i].open?.();
          } : undefined}
          onFocus={() => setHover((i) => i ?? n - 1)} onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            if (canOpen && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); data[h ?? n - 1].open?.(); }
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setHover((i) => Math.max(0, Math.min(n - 1, (i ?? n - 1) + (e.key === "ArrowLeft" ? -1 : 1)))); }
          }}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={padL + plotW} y1={yOf(t)} y2={yOf(t)} className={t === 0 ? "axis" : "grid"} />
              <text x={padL - 6} y={yOf(t)} className="tick" textAnchor="end" dominantBaseline="middle">{tickFormat(t)}</text>
            </g>
          ))}
          <path d={area} className="area" />
          <path d={line} className="line" />
          {labelIdx.map((i) => <text key={i} x={xOf(i)} y={height - 6} className="tick" textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{data[i].label}</text>)}
          {h != null && <line x1={xOf(h)} x2={xOf(h)} y1={padT} y2={padT + plotH} className="crosshair" />}
          <circle cx={xOf(h ?? n - 1)} cy={yOf(data[h ?? n - 1].value)} r={4} className="dot" />
          {h == null && <text x={xOf(n - 1) + 8} y={yOf(data[n - 1].value)} className="peak" dominantBaseline="middle">{endLabel}</text>}
        </svg>
      )}
      {h != null && W > 0 && (
        <div className="tip" style={{ left: Math.min(Math.max(xOf(h), 70), W - 70), top: yOf(data[h].value) }} role="status">
          <strong>{format(data[h].value)}</strong> so far
          <div className="muted">{data[h].label}{data[h].day ? ` · +${format(data[h].day)} ${dayWord}` : ""}</div>
        </div>
      )}
    </div>
  );
}




/**
 * What moves your ratings, one group at a time: each value's average rating, with a bar from a line at your
 * average (right = above, left = below; one hue, the side carries the meaning). Bars scale to the group's widest
 * difference (at least half a star) so small ones stay visible. Under `few` rated cups a row is paler. Every row is
 * focusable with its full reading; the card's table has the signed differences.
 */
export function DriverList({ rows, overall, few = 3, averageLabel = "your average", unit = "★", ends = ["lower", "higher"] }: { rows: { label: string; avg: number; diff: number; n: number; open?: OpenMark }[]; overall: number; few?: number; averageLabel?: string; unit?: string; ends?: [string, string] }) {
  const span = Math.max(0.5, ...rows.map((r) => Math.abs(r.diff)));
  const pct = (d: number) => `${(Math.abs(d) / span) * 50}%`;
  const word = (d: number) => Math.abs(d) < 0.05 ? "the same as your average" : `${Math.abs(d).toFixed(1)}${unit} ${d > 0 ? (unit ? "above" : `toward ${ends[1].toLowerCase()} than`) : (unit ? "below" : `toward ${ends[0].toLowerCase()} than`)} ${averageLabel === "your average" ? "your average" : `the average for ${averageLabel}`}`;
  return (
    <div className="drivers-wrap">
      <div className="drivers-axis muted small" aria-hidden="true"><span>← {ends[0]}</span><span className="drivers-you">{averageLabel} {overall.toFixed(1)}{unit}</span><span>{ends[1]} →</span></div>
      <ol className="drivers">
        {rows.map((r) => (
          <li key={r.label}>
            <div className={`driver-mark${r.n < few ? " few" : ""}`}
              {...markProps(`${r.label}: ${r.avg.toFixed(1)}${unit}, ${word(r.diff)}, ${r.n} rated cup${r.n === 1 ? "" : "s"}`, r.open)}>
            <span className="driver-name">{r.label}<span className="muted small">{r.n} cup{r.n === 1 ? "" : "s"}</span></span>
            <span className="driver-track" aria-hidden="true">
              {Math.abs(r.diff) >= 0.05 && <span className={`driver-bar ${r.diff > 0 ? "up" : "down"}`} style={{ width: pct(r.diff) }} />}
            </span>
            <span className="driver-fig" aria-hidden="true">{r.avg.toFixed(1)}{unit}</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}


/**
 * Average positions on the scales (1–5 between two words): one track per scale with the average as a dot, the target
 * stop marked for dial-in scales. Each row is focusable with its reading.
 */
export function ScaleAverages({ rows }: { rows: { id: string; label: string; low: string; high: string; avg: number; n: number; kind?: string; target?: string }[] }) {
  return (
    <ul className="scale-avgs">
      {rows.map((r) => {
        const pct = ((r.avg - 1) / 4) * 100, target = r.kind === "dialIn" ? (r.target === "high" ? 100 : 50) : null;
        return (
          <li key={r.id} tabIndex={0} aria-label={`${r.label}: ${r.avg.toFixed(1)} of 5, from ${r.low} to ${r.high}, ${r.n} cups`}>
            <div className="scale-avg-head"><span>{r.label}</span><span className="muted small">{r.n} cup{r.n === 1 ? "" : "s"}</span></div>
            <div className="scale-avg-line" aria-hidden="true">
              <span className="muted small">{r.low}</span>
              <span className="scale-avg-track">
                {target != null && <i className="scale-avg-target" style={{ left: `${target}%` }} />}
                <b style={{ left: `${pct}%` }} />
              </span>
              <span className="muted small">{r.high}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** A ranked row as the bar list and the donut both draw it; `other` = the folded rest ("Other (n)"). */
export type RankRow = { label: string; value: number; figure: string; sub?: string; other?: boolean; sliceValue?: number; coverage?: string; open?: OpenMark };

/**
 * Part of the whole as a ring: one categorical colour per slice in fixed order (`--cat-1…8`, validated for colour-blind
 * separation and contrast on every theme), the folded rest in `--cat-other`, a gap of up to 2px between slices.
 * The legend names every slice in the text colours (the swatch carries identity), and hovering or focusing a slice
 * (or focusing its legend row) shows it in the middle; otherwise the middle shows the total. With every row shown
 * ("Show all") each slice still has its own colour, `--cat-9…25` after the first seven (owner's choice 2026-12-24).
 */
export function Donut({ rows, total, note, empty = "Nothing here yet.", ariaLabel, sliceBasis }: {
  rows: RankRow[]; total: string; note?: ReactNode; empty?: string; ariaLabel: string; sliceBasis?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const marks = useRef<(HTMLDivElement | null)[]>([]);
  const ring = useRef<SVGSVGElement>(null);
  const sliceWeight = (r: RankRow) => Math.max(0, r.sliceValue ?? r.value);
  const sum = rows.reduce((a, r) => a + sliceWeight(r), 0);
  if (!rows.length || !sum) return <p className="muted small">{empty}</p>;
  const R = 76, r0 = 50, C = 80;
  // Past eight rows: the first seven keep their colours (as when folded), then the extended set; past 24 that set starts over.
  const colour = (i: number) => rows[i].other ? "var(--cat-other)" : `var(--cat-${rows.length > 8 && i >= 7 ? 9 + ((i - 7) % 17) : i + 1})`;
  const pt = (rad: number, a: number) => [C + rad * Math.sin(a), C - rad * Math.cos(a)].map((n) => n.toFixed(3)).join(" ");
  /** A slice, with a gap of up to 2 units to its neighbours that narrows with it (an outline in the card's colour would cover a sliver). */
  const arc = (a0: number, a1: number) => {
    const gap = Math.min(1, (a1 - a0) * R * 0.2), o = gap / R, n = gap / r0;
    const big = (inset: number) => (a1 - a0 - 2 * inset > Math.PI ? 1 : 0);
    return `M ${pt(R, a0 + o)} A ${R} ${R} 0 ${big(o)} 1 ${pt(R, a1 - o)} L ${pt(r0, a1 - n)} A ${r0} ${r0} 0 ${big(n)} 0 ${pt(r0, a0 + n)} Z`;
  };
  // A sliver still shows: it's drawn up to 2 units wide at the rim; its label has the real share.
  const turn = Math.PI * 2, drawn = ringShares(rows.map(sliceWeight), 2 / (R * turn));
  let at = 0;
  const slices = rows.map((row, i) => {
    const a0 = at * turn;
    at += drawn[i];
    return { row, i, a0, a1: at * turn, percent: pct(sliceWeight(row) / sum) };
  });
  const h = hover != null ? slices[hover] ?? null : null;
  /** A tapped slice opens through its legend row, where focus comes back to; a row out of view would make the next Tab jump there, so then it's the ring. */
  const tap = (i: number) => {
    const mark = marks.current[i], box = mark?.getBoundingClientRect(), view = mark?.closest("main")?.getBoundingClientRect();
    const seen = box && box.bottom > Math.max(0, view?.top ?? 0) && box.top < Math.min(window.innerHeight, view?.bottom ?? Infinity);
    (seen ? mark : ring.current)?.focus({ preventScroll: true });
    rows[i].open?.();
  };
  const legendMark = ({ row, i, percent }: { row: RankRow; i: number; percent: string }) => (
    <div className="donut-legend-mark" ref={(el) => { marks.current[i] = el; }} {...markProps(`${row.label}: ${row.figure}, ${percent}${sliceBasis ? ` of ${sliceBasis}` : ""}${row.coverage ? `, ${row.coverage}` : ""}`, row.open)}
      onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
      <span className="donut-swatch" style={{ background: colour(i) }} aria-hidden="true" />
      <span className="donut-name">{row.label}</span>
      <span className="donut-fig">{row.figure.replace(/^(\d+) (?:brews?|cups?|bags?)$/, "$1")}</span>
      <span className="donut-pct muted">{percent}</span>
    </div>
  );
  return (
    <>
      <div className={`donut-wrap${rows.length > 8 ? " long" : ""}`}>
        {/* The legend has each group's one keyboard stop and name. */}
        <svg ref={ring} tabIndex={-1} viewBox="0 0 160 160" className="donut" role="img" aria-label={ariaLabel}>
          {slices.map(({ row, i, a0, a1 }) => {
            const common = { fill: colour(i), className: `donut-slice${row.open ? " opens" : ""}${hover === i ? " on" : ""}`,
              onMouseEnter: () => setHover(i), onMouseLeave: () => setHover(null),
              onClick: () => tap(i) } as const;
            // One slice is the whole ring: an arc can't start and end at the same point.
            return a1 - a0 >= Math.PI * 2 - 1e-6
              ? <path key={i} {...common} fillRule="evenodd" d={`M ${C - R} ${C} a ${R} ${R} 0 1 0 ${R * 2} 0 a ${R} ${R} 0 1 0 ${-R * 2} 0 M ${C - r0} ${C} a ${r0} ${r0} 0 1 0 ${r0 * 2} 0 a ${r0} ${r0} 0 1 0 ${-r0 * 2} 0 Z`} />
              : <path key={i} {...common} d={arc(a0, a1)} />;
          })}
          <text x={C} y={h ? C - 3 : C + 6} textAnchor="middle" className="donut-mid">{h ? h.percent : total}</text>
          {h && <text x={C} y={C + 14} textAnchor="middle" className="donut-mid-sub">{h.row.figure}</text>}
        </svg>
        <ol className="donut-legend">
          {slices.map((s) => (
            <li key={s.i} className={hover === s.i ? "on" : undefined}>
              {legendMark(s)}
            </li>
          ))}
        </ol>
      </div>
      {/* One line for both, so there's no gap waiting for a hover; the legend rows already say it to a screen reader. */}
      {sliceBasis && <p className="muted small">{h?.row.coverage
        ? <span data-testid="donut-coverage">{`${h.row.label} · ${h.row.figure} · ${h.row.coverage}`}</span>
        : <span data-testid="donut-basis">Slices show shares of {sliceBasis}.</span>}</p>}
      {note && <p className="muted small">{note}</p>}
    </>
  );
}

/** Bars or a donut of the same ranked rows (Insights' Coffee and Setup sections switch between them). `all` = every row, once "Show all" is on. */
export function RankChart({ kind, rows, all, total, whole, note, empty, ariaLabel, sliceBasis }: {
  /** What the bars' shares are of: a full bar is all of it, so bars compare across cards. */
  whole: number;
  kind: "bars" | "donut"; rows: RankRow[]; all?: RankRow[]; total: string; note?: ReactNode; empty?: string; ariaLabel: string; sliceBasis?: string;
}) {
  return kind === "donut" ? <Donut rows={all ?? rows} total={total} note={note} empty={empty} ariaLabel={ariaLabel} sliceBasis={sliceBasis} /> : <BarList max={whole} rows={all ?? rows} note={note} empty={empty} />;
}
