// Insights → Brewing: how long brews take with each coffee filter (src/shared/filtertime.ts). Within one grind category, and one recipe
// unless you ask for every one: filters are used for different recipes, so mixed times say more about those.
import type { ReactNode } from "react";
import type { Brew, Gear } from "../api";
import type { BrewItem } from "../../shared/brewfilter";
import { brewSec, drawdownSec, filterFindings, filterTimeRows, roundTime, timeTicks } from "../../shared/filtertime";
import { METHODS, METHOD_LABELS, type Method } from "../../shared/grind";
import { Switch, usePref } from "../ui";
import { fmtClock as mmss } from "../../shared/clock";
import { ChartCard } from "./charts";
import type { Drill } from "./Drill";
import { Panel, Pick } from "./Taste";

type Item = BrewItem<Brew>;
const FEW = 3;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Options, the most cups first. */
const most = <K,>(cups: Item[], key: (b: Item) => K | null | undefined): { key: K; n: number }[] => {
  const m = new Map<K, number>();
  for (const c of cups) { const k = key(c); if (k != null) m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
};

export function FilterTimes({ cups, onDrill }: { cups: Item[]; onDrill: (d: Drill) => void }) {
  const [methodPick, setMethod] = usePref<string>("insights.filterTimeMethod", "");
  const [same, setSame] = usePref<boolean>("insights.filterTimeSame", true);
  const [recipePick, setRecipe] = usePref<string>("insights.filterTimeRecipe", "");
  const timed = cups.filter((b) => brewSec(b) != null || drawdownSec(b) != null);
  const known = timed.filter((b) => b.filters != null && b.method);
  if (!known.length) return null;
  const methods = most(known, (b) => b.method as Method);
  const method = methods.find((m) => m.key === methodPick)?.key ?? methods[0].key;
  const inMethod = known.filter((b) => b.method === method);
  // The recipe with the most filters to compare first, then the most cups.
  const recipes = most(inMethod, (b) => b.recipeId).map((r) => ({ ...r, filters: filterTimeRows(inMethod.filter((b) => b.recipeId === r.key), (b) => brewSec(b) ?? drawdownSec(b)).length }))
    .sort((a, b) => b.filters - a.filters || b.n - a.n);
  const recipe = recipes.find((r) => String(r.key) === recipePick)?.key ?? recipes[0]?.key ?? null;
  const pool = same ? inMethod.filter((b) => recipe != null && b.recipeId === recipe) : inMethod;
  const total = filterTimeRows(pool, brewSec), last = filterTimeRows(pool, drawdownSec);
  const unrecorded = timed.filter((b) => b.filters == null && b.method === method && (!same || b.recipeId === recipe)).length;
  const name = (id: number) => inMethod.find((b) => b.recipeId === id)?.recipeName ?? "Recipe";
  const rows = [...new Map([...total, ...last].map((r) => [r.key, r.label]))].map(([key, label]) => ({ label, t: total.find((r) => r.key === key), l: last.find((r) => r.key === key) }));
  const half = (r?: { q1: number; q3: number }) => (r ? `${mmss(Math.round(r.q1))}–${mmss(Math.round(r.q3))}` : "—");
  return (
    <ChartCard wide testId="filter-times" title="Filters and brew time" sub="The middle time (dot) and the middle half of cups (bar) with each filter"
      controls={<>
        {methods.length > 1 && <Pick label="Grind category" value={method} onChange={setMethod} testId="filter-times-method"
          options={METHODS.filter((m) => methods.some((x) => x.key === m)).map((m) => ({ id: m, label: METHOD_LABELS[m] }))} />}
        {same && recipes.length > 1 && <Pick label="Recipe" value={String(recipe)} onChange={setRecipe} testId="filter-times-recipe"
          options={recipes.map((r) => ({ id: String(r.key), label: `${name(r.key)} (${r.n})` }))} />}
        <label className="check small taste-centred"><Switch small checked={!!same} onChange={(v) => setSame(v)} data-testid="filter-times-same" /> Same recipe only</label>
      </>}
      table={{ head: ["Filter", "Brew time", "Middle half", "Cups", "Last pour to finish", "Middle half", "Cups"],
        rows: rows.map(({ label, t, l }) => [label, t ? mmss(Math.round(t.median)) : "—", half(t), t?.cups.length ?? 0, l ? mmss(Math.round(l.median)) : "—", half(l), l?.cups.length ?? 0]) }}>
      <p className="muted small" data-testid="filter-times-about">{same ? (recipe != null ? `${name(recipe)} · ${METHOD_LABELS[method]}.` : "None of these cups has a recipe. Turn off Same recipe only to see them.")
        : `${METHOD_LABELS[method]}, every recipe together, so a difference can come from the recipe.`}{unrecorded ? ` ${plural(unrecorded, "cup")} without a filter recorded left out.` : ""}</p>
      {rows.length > 0 && <div className="taste-panels taste-panels-even">
        {total.length > 0 && <Times title="Brew time" rows={total} onDrill={onDrill} />}
        {last.length > 0 && <Times title="Last pour to finish" rows={last} onDrill={onDrill} />}
      </div>}
      <p className="muted small insight-foot">Paler: fewer than {FEW} cups. Tap a row for its cups. {last.length ? "Last pour to finish" : "The time from the last pour to the end"} needs the brew timer. Grind and dose move these times too.</p>
    </ChartCard>
  );
}

function Times({ title, rows, onDrill }: { title: string; rows: ReturnType<typeof filterTimeRows<Item>>; onDrill: (d: Drill) => void }) {
  const ticks = timeTicks(Math.min(...rows.map((r) => r.q1)), Math.max(...rows.map((r) => r.q3))), lo = ticks[0], hi = ticks[ticks.length - 1];
  const pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  return (
    <Panel title={title} testId="filter-times-panel">
      <div className="bd bd-stacked" role="list">
        {rows.map((r) => {
          const mid = mmss(Math.round(r.median));
          return (
            <button key={r.key} type="button" role="listitem" className={`bd-row${r.cups.length < FEW ? " few" : ""}`} onClick={() => onDrill({ title: `${r.label} · ${title.toLowerCase()}`, cups: r.cups })}
              aria-label={`${r.label}: ${mid}; middle half ${mmss(Math.round(r.q1))} to ${mmss(Math.round(r.q3))}; ${plural(r.cups.length, "cup")}. Show these cups`}>
              <span className="bd-name">{r.label}</span>
              <span className="bd-track" aria-hidden="true">
                {ticks.map((t) => <i key={t} className="bd-grid" style={{ left: pos(t) }} />)}
                {r.cups.length > 1 && <span className="bd-band" style={{ left: pos(r.q1), width: `calc(${pos(r.q3)} - ${pos(r.q1)})` }} />}
                <b style={{ left: pos(r.median) }} />
              </span>
              <span className="bd-fig">{mid} <span className="muted">({r.cups.length})</span></span>
            </button>
          );
        })}
        <div className="bd-axis" aria-hidden="true"><span /><span className="bd-track">{ticks.map((t) => <span key={t} className="bd-tick" style={{ left: pos(t) }}>{mmss(t)}</span>)}</span><span /></div>
      </div>
    </Panel>
  );
}

/** What stands out's sentences about filters, from matched cups only. */
export function filterFindingLines(cups: Item[], gear: Gear[]): ReactNode[] {
  return filterFindings(cups, gear).map((f) => {
    const stars = f.rating == null ? null : `${Math.abs(f.rating).toFixed(1)}★ ${f.rating > 0 ? "lower" : "higher"}`; // the faster one's, against the other
    return <span data-testid="filter-finding">{f.recipe ? `For ${f.recipe}, brews` : "Brews"} with <b>{f.a}</b> {f.sec != null ? <>finished about <b>{roundTime(f.sec)} sooner</b>{stars ? ` and rated ${stars}` : ""}</> : <>rated <b>{stars}</b></>} than
      with {f.b}, at about the same grind and dose ({f.aCups.length} and {f.bCups.length} cups).</span>;
  });
}
