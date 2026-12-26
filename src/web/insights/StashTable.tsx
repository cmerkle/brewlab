// Insights → Coffee: the bags in your stash as a table, with the columns you pick (a per-device pref) and sorting by
// any column. Everything comes from the loaded bags and your brews — the same numbers as each
// bag's coffee page (bagStats) and the Stash's freshness (effectiveWindow + restState).
import { preGroundWords } from "../../shared/grindsize";
import { elevationMid, fmtElevation, inUnit, type ElevationUnit } from "../../shared/elevation";
import { blendOrSingle, blendWords } from "../../shared/composition";
import { useMemo, useState, type ReactNode } from "react";
import type { Bag, Brew } from "../api";
import { fmtDate, useData, usePref, useVocab, useMoney } from "../ui";
import { bagStats, effectiveWindow } from "../../shared/coffee";
import { freshnessAge, restState, REST_STATE_LABELS } from "../../shared/stash";
import { groupText, textKey } from "../../shared/filters";
import { MiniFreshness, freshness } from "../brew/Stash";

type Sortable = string | number | null;
/** `date`: v is an ISO date or time, filtered by day; `num`: a number, filtered by min/max; else text, filtered by values. */
/** `sort`: what the column sorts by when that isn't `v` (Freshness sorts along the bar, filters by its words). */
type Col = { id: string; label: string; num?: boolean; date?: boolean; get: (r: Row) => { v: Sortable; show?: ReactNode; sort?: Sortable } };
/** A column's filter: picked values (text), a min/max (numbers) or a from/to day (dates). */
export type ColFilter = { values?: string[]; min?: number | null; max?: number | null; from?: string; to?: string };
const NONE = "(none)";
const day = (v: Sortable) => (v == null ? null : String(v).slice(0, 10));
/** Whether a row passes a column's filter (a filter with nothing set passes everything). */
export function passes(col: Col, f: ColFilter | undefined, r: Row): boolean {
  if (!f) return true;
  const v = col.get(r).v;
  if (col.num) {
    if (f.min == null && f.max == null) return true;
    return typeof v === "number" && (f.min == null || v >= f.min) && (f.max == null || v <= f.max);
  }
  if (col.date) {
    if (!f.from && !f.to) return true;
    const d = day(v);
    return d != null && (!f.from || d >= f.from) && (!f.to || d <= f.to);
  }
  return !f.values?.length || f.values.some((k) => textKey(k) === textKey(v == null ? NONE : String(v)));
}
const active = (col: Col, f: ColFilter | undefined) => !!f && (col.num ? f.min != null || f.max != null : col.date ? !!(f.from || f.to) : !!f.values?.length);
/** `fresh`: the Stash card's freshness bar (a bag not finished or frozen, with a roast date and a window). */
type Row = { bag: Bag; stats: ReturnType<typeof bagStats>; rest: string | null; restKey: number | null; age: number | null; frozen: boolean;
  fresh: { day: number; rest: number; peakEnd: number; text: string } | null;
  /** The person's elevation unit: the Elevation column sorts and filters in it. */
  elevUnit: ElevationUnit;
  /** An amount in the household's currency. */
  money: (n: number) => string };

const text = (v: string | null | undefined) => ({ v: v?.trim() || null });

/** Every column the table can show, in the order they appear. Coffee is always shown. */
export const STASH_COLUMNS: Col[] = [
  { id: "coffee", label: "Coffee", get: ({ bag }) => ({ v: bag.name, show: <a href={`#/brew/stash/bag-${bag.id}`}>{bag.name}</a> }) },
  { id: "roaster", label: "Roaster", get: ({ bag }) => text(bag.roaster) },
  { id: "origin", label: "Origin", get: ({ bag }) => text(bag.origin) },
  { id: "process", label: "Process", get: ({ bag }) => text(bag.processMethod) },
  { id: "variety", label: "Variety", get: ({ bag }) => text(bag.variety) },
  { id: "species", label: "Species", get: ({ bag }) => text(bag.species) },
  { id: "ground", label: "Beans or ground", get: ({ bag }) => text(preGroundWords(bag) ?? "Whole bean") },
  // A blend: "Blend · Brazil 60% · Ethiopia 40%" on screen; sorts and filters as Blend / Single origin.
  // Elevation in the person's unit; a range sorts and filters by its middle.
  { id: "elevation", label: "Elevation", num: true, get: ({ bag, elevUnit }) => { const m = elevationMid(bag); return { v: m == null ? null : inUnit(m, elevUnit), show: fmtElevation(bag, elevUnit) }; } },
  { id: "blend", label: "Blend", get: ({ bag }) => ({ v: blendOrSingle(bag), show: blendWords(bag) ?? blendOrSingle(bag) }) },
  { id: "roast", label: "Roast", get: ({ bag }) => text(bag.roastLevel) },
  { id: "status", label: "Status", get: ({ bag, frozen }) => ({ v: `${bag.status === "finished" ? "Finished" : bag.status === "open" ? "Open" : "Unopened"}${frozen ? " · frozen" : ""}` }) },
  { id: "rest", label: "Freshness", get: ({ rest, restKey, fresh, frozen }) => ({ v: rest, sort: restKey, show: fresh ? <MiniFreshness {...fresh} /> : frozen ? "Frozen (clock paused)" : rest }) },
  { id: "finished", date: true, label: "Finished", get: ({ bag }) => ({ v: bag.finishedDate, show: bag.finishedDate ? fmtDate(bag.finishedDate) : null }) },
  { id: "roasted", date: true, label: "Roasted", get: ({ bag }) => ({ v: bag.roastDate, show: bag.roastDate ? fmtDate(bag.roastDate) : null }) },
  { id: "age", label: "Days off roast", num: true, get: ({ age }) => ({ v: age }) },
  { id: "opened", date: true, label: "Opened", get: ({ bag }) => ({ v: bag.openedDate, show: bag.openedDate ? fmtDate(bag.openedDate) : null }) },
  { id: "left", label: "Left (g)", num: true, get: ({ bag }) => ({ v: bag.remainingG, show: bag.remainingG == null ? null : <LeftBar left={bag.remainingG} size={bag.amountG} /> }) },
  { id: "size", label: "Size (g)", num: true, get: ({ bag }) => ({ v: bag.amountG }) },
  { id: "price", label: "Price", num: true, get: ({ bag, money }) => ({ v: bag.price, show: bag.price != null ? money(bag.price) : null }) },
  { id: "cupCost", label: "Cost per cup", num: true, get: ({ stats, money }) => ({ v: stats.costPerCup, show: stats.costPerCup != null ? money(stats.costPerCup) : null }) },
  { id: "cupsLeft", label: "Cups left", num: true, get: ({ stats }) => ({ v: stats.cupsLeft }) },
  { id: "brews", label: "Brews", num: true, get: ({ stats }) => ({ v: stats.cups }) },
  { id: "lastBrewed", date: true, label: "Last brewed", get: ({ stats }) => ({ v: stats.lastBrewed, show: stats.lastBrewed ? fmtDate(stats.lastBrewed) : null }) },
  { id: "rating", label: "Your rating", num: true, get: ({ bag }) => ({ v: bag.rating, show: bag.rating != null ? `${bag.rating}★` : null }) },
];
export const DEFAULT_STASH_COLUMNS = ["coffee", "roaster", "roast", "status", "left"];

/** What's left as a bar of the bag's size (no size: the number alone). */
function LeftBar({ left, size }: { left: number; size: number | null }) {
  const share = size && size > 0 ? Math.max(0, Math.min(1, left / size)) : null;
  return (
    <span className="left-bar">
      {share != null && <span className="left-track" aria-hidden="true"><span style={{ width: `${share * 100}%` }} /></span>}
      <span className="left-n">{Math.round(left)}</span>
    </span>
  );
}

export function StashTable({ bags, brews, shared }: { bags: Bag[]; brews: Brew[]; shared: boolean }) {
  const { settings } = useData();
  const vocab = useVocab();
  const [picked, setPicked] = usePref<string[]>("insights.stashColumns", DEFAULT_STASH_COLUMNS);
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 } | null>(null);
  // Filters per column, remembered on this device; only the shown columns' filters apply.
  const money = useMoney();
  const [filters, setFilters] = usePref<Record<string, ColFilter>>("insights.stashFilters", {});
  const [editing, setEditing] = useState<string | null>(null);
  // Finished bags (the Stash's Archive) too, remembered on this device.
  const [archived, setArchived] = usePref<boolean>("insights.stashArchived", false);
  const shown = STASH_COLUMNS.filter((c) => c.id === "coffee" || picked.includes(c.id));
  const today = new Date().toLocaleDateString("en-CA");

  const rows: Row[] = useMemo(() => bags.filter((b) => archived || b.status !== "finished").map((bag) => {
    const mine = brews.filter((x) => x.inventoryId === bag.id);
    const stats = bagStats(bag, mine, []);
    const win = effectiveWindow(bag, brews, vocab.roastLevels, settings.restWindows, settings.freshness);
    const st = restState(bag.roastDate, bag.roastLevel, today, vocab.roastLevels, settings.restWindows, bag.frozenPeriods, win);
    const fa = freshnessAge(bag.roastDate, bag.frozenPeriods);
    // Freshness is about drinking it now: a finished bag has none (its row says Finished).
    const done = bag.status === "finished";
    const note = !done && win && !fa.frozen && fa.effective != null ? freshness({ ...bag, restWindow: win }, vocab.roastLevels, settings.restWindows) : null;
    // Along the bar: resting, then the peak window, then past peak; by day within each.
    const restKey = !done && st && fa.effective != null ? ["resting", "peak", "past"].indexOf(st) * 100000 + fa.effective : null;
    return { bag, stats, rest: !done && st ? REST_STATE_LABELS[st] : null, restKey, age: fa.effective == null ? null : Math.floor(fa.effective), frozen: !!fa.frozen && !done,
      fresh: note && win ? { day: fa.effective!, rest: win.rest, peakEnd: win.peakEnd, text: note.text } : null, elevUnit: settings.elevationUnit ?? "m", money: money.fmt };
  }), [bags, brews, vocab, settings.restWindows, settings.freshness, settings.elevationUnit, money, today, archived]);

  const applied = shown.filter((c) => active(c, filters[c.id]));
  const sorted = useMemo(() => {
    const out = rows.filter((r) => applied.every((c) => passes(c, filters[c.id], r)));
    const col = sort && STASH_COLUMNS.find((c) => c.id === sort.id);
    out.sort((a, b) => {
      if (col) {
        const key = (r: Row) => { const g = col.get(r); return g.sort !== undefined ? g.sort : g.v; };
        const [x, y] = [key(a), key(b)];
        if (x == null || y == null) { if (x !== y) return x == null ? 1 : -1; } // missing values last, either way
        else if (x !== y) return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort!.dir;
      }
      return a.bag.name.localeCompare(b.bag.name);
    });
    return out;
  }, [rows, sort, filters, picked]); // eslint-disable-line react-hooks/exhaustive-deps

  const setFilter = (id: string, f: ColFilter | null) => { const next = { ...filters }; if (f) next[id] = f; else delete next[id]; setFilters(next); };
  const editCol = editing ? shown.find((c) => c.id === editing) ?? null : null;
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const sortBy = (id: string) => setSort((s) => (s?.id === id ? (s.dir === 1 ? { id, dir: -1 } : null) : { id, dir: STASH_COLUMNS.find((c) => c.id === id)?.num ? -1 : 1 }));

  return (
    <section className="card insight-card wide" data-testid="stash-table">
      <header className="insight-head">
        <div className="insight-title">
          <h3>{shared ? "Bags in the shared stash" : "Bags in your stash"}</h3>
          <div className="muted small" data-testid="stash-count">
            {applied.length ? `${sorted.length} of ${rows.length} bags` : `${rows.length} bag${rows.length === 1 ? "" : "s"} ${archived ? "including archived" : "open or unopened"}`} · tap a heading to sort, its funnel to filter
            {applied.length > 0 && <> · <button type="button" className="link small" onClick={() => { setFilters({}); setEditing(null); }}>Clear filters</button></>}
          </div>
          {shared && <div className="muted small">Freshness, brew history and ratings use your settings and log.</div>}
        </div>
        <div className="row stash-table-picks">
        <label className="toggle-row small"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} data-testid="stash-archived" /><span>Archived</span></label>
        <details className="col-picker" data-testid="stash-columns">
          <summary className="link small">Columns</summary>
          <div className="col-picker-pop" role="group" aria-label="Columns to show">
            {STASH_COLUMNS.filter((c) => c.id !== "coffee").map((c) => (
              <label key={c.id} className="toggle-row small"><input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} /><span>{c.label}</span></label>
            ))}
            <button type="button" className="link small" onClick={() => setPicked(DEFAULT_STASH_COLUMNS)}>Reset columns</button>
          </div>
        </details>
        </div>
      </header>
      {editCol && <FilterPanel col={editCol} rows={rows} value={filters[editCol.id]} onChange={(f) => setFilter(editCol.id, f)} onClose={() => setEditing(null)} />}
      {rows.length ? (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Bags in your stash">
          <table className="data-table stash-table">
            <thead>
              <tr>{shown.map((c) => (
                <th key={c.id} className={c.num ? "num" : ""} aria-sort={sort?.id === c.id ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                  <span className="th-cell">
                    <button type="button" className="th-sort" onClick={() => sortBy(c.id)}>{c.label}{sort?.id === c.id ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</button>
                    <button type="button" className={`th-filter${active(c, filters[c.id]) ? " on" : ""}`} aria-label={`Filter ${c.label}`} aria-pressed={editing === c.id} onClick={() => setEditing(editing === c.id ? null : c.id)}>
                      <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" fill={active(c, filters[c.id]) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
                    </button>
                  </span>
                </th>
              ))}</tr>
            </thead>
            <tbody>
              {!sorted.length && <tr><td colSpan={shown.length} className="muted">No bags match the filters.</td></tr>}
              {sorted.map((r) => (
                <tr key={r.bag.id}>{shown.map((c) => {
                  const cell = c.get(r);
                  return <td key={c.id} className={c.num ? "num" : ""}>{cell.show !== undefined ? cell.show ?? "—" : cell.v ?? "—"}</td>;
                })}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted small">No open or unopened bags.</p>}
    </section>
  );
}

/** One column's filter, shown above the table: values with counts (text), a min/max (numbers) or a from/to day (dates). */
function FilterPanel({ col, rows, value, onChange, onClose }: { col: Col; rows: Row[]; value: ColFilter | undefined; onChange: (f: ColFilter | null) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const num = (t: string) => (t.trim() === "" || !Number.isFinite(Number(t)) ? null : Number(t));
  let body: ReactNode;
  if (col.num) {
    const vals = rows.map((r) => col.get(r).v).filter((v): v is number => typeof v === "number");
    const [lo, hi] = vals.length ? [Math.min(...vals), Math.max(...vals)] : [null, null];
    const set = (k: "min" | "max", t: string) => { const f = { ...value, [k]: num(t) }; onChange(f.min == null && f.max == null ? null : f); };
    body = (
      <div className="row wrap filter-range">
        <label className="small">At least <input type="number" inputMode="decimal" value={value?.min ?? ""} placeholder={lo != null ? String(Math.floor(lo)) : ""} onChange={(e) => set("min", e.target.value)} aria-label={`${col.label}: at least`} /></label>
        <label className="small">At most <input type="number" inputMode="decimal" value={value?.max ?? ""} placeholder={hi != null ? String(Math.ceil(hi)) : ""} onChange={(e) => set("max", e.target.value)} aria-label={`${col.label}: at most`} /></label>
      </div>
    );
  } else if (col.date) {
    const set = (k: "from" | "to", t: string) => { const f = { ...value, [k]: t || undefined }; onChange(!f.from && !f.to ? null : f); };
    body = (
      <div className="row wrap filter-range">
        <label className="small">From <input type="date" value={value?.from ?? ""} onChange={(e) => set("from", e.target.value)} aria-label={`${col.label}: from`} /></label>
        <label className="small">To <input type="date" value={value?.to ?? ""} onChange={(e) => set("to", e.target.value)} aria-label={`${col.label}: to`} /></label>
      </div>
    );
  } else {
    const groups = groupText(rows, (r) => String(col.get(r).v ?? NONE));
    const picked = value?.values ?? [];
    const has = (key: string) => picked.some((x) => textKey(x) === key);
    const opts = groups.sort((a, b) => (a.label === NONE ? 1 : b.label === NONE ? -1 : a.label.localeCompare(b.label)))
      .filter((g) => !q || g.key.includes(textKey(q)));
    const flip = (key: string, label: string) => {
      const next = has(key) ? picked.filter((x) => textKey(x) !== key) : [...picked, label];
      onChange(next.length ? { values: next } : null);
    };
    body = (
      <>
        {groups.length > 8 && <input type="search" className="filter-search" placeholder={`Search ${col.label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Search ${col.label}`} />}
        <div className="filter-values" role="group" aria-label={`${col.label} values`}>
          {opts.map(({ key, label, items }) => (
            <label key={key} className="toggle-row small"><input type="checkbox" checked={has(key)} onChange={() => flip(key, label)} /><span>{label} <span className="muted">{items.length}</span></span></label>
          ))}
        </div>
      </>
    );
  }
  return (
    <div className="filter-panel" data-testid="stash-filter" role="group" aria-label={`Filter ${col.label}`}>
      <div className="row filter-head">
        <strong className="small">Filter: {col.label}</strong>
        <span className="row">
          <button type="button" className="link small" onClick={() => onChange(null)} disabled={!value}>Clear</button>
          <button type="button" className="link small" onClick={onClose}>Done</button>
        </span>
      </div>
      {body}
    </div>
  );
}
