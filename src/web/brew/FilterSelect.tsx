// The coffee filter field: one component in the recipe editor, Brew setup, Save to Brew Log and Log a brew / Edit brew.
import { useState } from "react";
import type { CoffeeFilter } from "../api";
import { isLow, leftWords, asksPlace, filterField, filterFitsBrewer, filtersKey, filtersWords, MAX_USED, startFilters, tidyFilters, type FiltersUsed, type FilterPlace, type FilterStart, type UsedFilter } from "../../shared/coffeefilter";
import type { Method } from "../../shared/grind";
import { Field, useData } from "../ui";
import { useBrewVocab } from "./Advice";
import { FilterEditor, FilterLibrary } from "./Filters";

const NEW = "new", NONE = "none", KEPT = "kept";
const ORDER = ["First filter", "Second filter", "Third filter"];
const PLACES: [FilterPlace, string][] = [["bottom", "Under the coffee"], ["top", "On top"]];

/** What a brew starts with (`startFilters`, over your own brews), for a brewer and grind category; `ready` once everything it goes by has loaded. */
export function useFilterStart(plan: FiltersUsed | undefined, brewerId: string | null, method: Method | null, planMethod?: Method | null): FilterStart & { ready: boolean } {
  const { filters, brews, gear, loaded } = useData();
  const vocab = useBrewVocab();
  return { ready: loaded && vocab != null, ...startFilters({ plan, planMethod, brews: brews.filter((b) => b.mine !== false), mine: filters, brewer: gear.find((g) => g.id === brewerId) ?? null, method, vocab }) };
}
/** Under the field in Brew setup: where the filter came from, that it isn't the recipe's, and when it's running out (`low`). */
export function filterNote(value: FiltersUsed, start: FilterStart, recipe: FiltersUsed | undefined, low?: { filters: CoffeeFilter[]; at: number }): string | null {
  const asked = recipe != null && filtersKey(recipe) !== filtersKey(value) ? `The recipe uses ${recipe.length ? filtersWords(recipe) : "no filter"}.` : null;
  const from = start.filters != null && filtersKey(start.filters) === filtersKey(value) ? (start.why === "last" ? "Same as last time." : start.why === "only" ? "The only one of yours that fits." : null) : null;
  const out = (low && value ? low.filters.filter((f) => value.some((x) => x.id === f.id) && isLow(f, low.at)) : []).map((f) => `${value!.length > 1 ? `${f.name}: ` : ""}${leftWords(f.left!)}.`);
  return [from, asked, ...out].filter(Boolean).join(" ") || null;
}

/**
 * A card of its own, under the recipe and brewer (owner, 2026-12-27). Not set, No filter, or up to three of yours (what fits the brewer first; the rest still selectable). Nothing for a method brewed
 * without one; behind "Add a filter" where the brewer usually has its own (catalog/brew-vocab.json). `whenNone`: also offered while you
 * have no filters yet.
 */
export function FilterSelect({ id, value, onChange, brewerId, method, note, whenNone = false }: {
  id: string; value: FiltersUsed; onChange: (v: FiltersUsed) => void; brewerId: string | null; method: Method | null; note?: string | null; whenNone?: boolean;
}) {
  const { filters, gear } = useData();
  const vocab = useBrewVocab();
  const [opened, setOpened] = useState(false);
  const [adding, setAdding] = useState<{ line: number; own: boolean } | null>(null);
  // A line added but not chosen yet: it's in the form only, never saved.
  const [extra, setExtra] = useState(false);
  const brewer = gear.find((g) => g.id === brewerId) ?? null;
  const field = filterField(method, brewer, vocab);
  if (!vocab || (value == null && (field === "hidden" || (!filters.length && !whenNone && !opened)))) return null;
  const add = adding && (adding.own
    ? <FilterEditor item={null} onClose={() => setAdding(null)} onSaved={(f) => { picked(adding.line, f); setAdding(null); }} />
    : <FilterLibrary onClose={() => setAdding(null)} onCustom={() => setAdding({ ...adding, own: true })} onAdded={(f) => { picked(adding.line, f); setAdding(null); }} />);
  if (value == null && !opened && (field === "quiet" || !filters.length))
    return <>
      <div className="group"><div className="field"><span className="label">Filter</span><button type="button" className="link" data-testid={`${id}-add`} onClick={() => { setOpened(true); if (!filters.length) setAdding({ line: 0, own: false }); }}>Add a filter</button></div></div>
      {add}
    </>;

  const place = asksPlace(method, vocab);
  // Two of the same filter are one saved line with a count, and two lines here.
  const lines: UsedFilter[] = (value ?? []).flatMap((f) => Array.from({ length: f.n }, () => ({ ...f, n: 1 }))).slice(0, MAX_USED);
  const save = (l: UsedFilter[]) => onChange(l.length ? tidyFilters(l) : null);
  // The row turns into a block (or back), so what had the focus may be gone.
  const refocus = (box: string) => requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) document.getElementById(box)?.focus(); });
  const put = (i: number, f: UsedFilter) => { setExtra(false); save(i < lines.length ? lines.map((x, j) => (j === i ? f : x)) : [...lines, f]); };
  function picked(i: number, f: CoffeeFilter) { put(i, { id: f.id, name: f.name, n: 1, place: place ? lines[i]?.place ?? null : null }); }
  const drop = (i: number) => { if (i >= lines.length) setExtra(false); else save(lines.filter((_, j) => j !== i)); refocus(id); };
  const fits = filters.filter((f) => brewer && filterFitsBrewer(f.fits, brewer, method) === true), rest = filters.filter((f) => !fits.includes(f));
  const options = (l: CoffeeFilter[]) => l.map((f) => <option key={f.id} value={f.id}>{f.name}</option>);
  const rows = Math.max(1, lines.length + (extra ? 1 : 0));
  const more = lines.length > 0 && !extra && lines.length < MAX_USED;
  // One filter with nothing to say about where it goes is a plain row; else each filter is a block: its name, × and where it goes under it.
  const list = rows > 1 || (place && lines.length > 0);
  const hint = note ? <span data-testid={`${id}-note`}>{note}</span> : null;
  const addMore = more && <button type="button" className="small-btn" aria-label="Add another filter" data-testid={`${id}-more`} onClick={() => setExtra(true)}>+ Add another</button>;
  const picker = (i: number) => {
    const line = lines[i], linked = line?.id != null && filters.some((f) => f.id === line.id), first = i === 0;
    return (
      <select id={first ? id : `${id}-${i + 1}`} aria-label={list ? (rows > 1 ? ORDER[i] : "Filter") : undefined} value={linked ? line!.id! : line ? KEPT : first && value != null ? NONE : ""} onChange={(e) => {
        const v = e.target.value;
        if (v === NEW) return setAdding({ line: i, own: false });
        if (v === "") return first ? (setExtra(false), setOpened(true), onChange(null)) : undefined;
        if (v === NONE) { setExtra(false); return onChange([]); }
        const f = filters.find((x) => x.id === Number(v));
        if (f) { picked(i, f); refocus(first ? id : `${id}-${i + 1}`); }
      }}>
        <option value="">{first ? "Not set" : "Choose a filter…"}</option>
        {first && <option value={NONE}>No filter</option>}
        {line && !linked && <option value={KEPT}>{line.name} (not in your filters)</option>}
        {fits.length > 0 && rest.length > 0 ? <><optgroup label={`Fits ${brewer!.name}`}>{options(fits)}</optgroup><optgroup label="Other filters">{options(rest)}</optgroup></> : options(filters)}
        <option value={NEW}>Add a filter…</option>
      </select>
    );
  };
  return (
    <>
      <div className="group">
        {!list ? <Field label="Filter" htmlFor={id} hint={hint ?? undefined}>
          {picker(0)}
        </Field> : <div className="field list-fields filter-list" role="group" aria-labelledby={`${id}-label`}>
          <span className="label" id={`${id}-label`}>{rows > 1 ? "Filters" : "Filter"}</span>
          {Array.from({ length: rows }, (_, i) => {
            const line = lines[i];
            return (
              <div className="list-line fit-line" key={i}>
                {picker(i)}
                <button type="button" className="row-x" aria-label={`Remove ${rows > 1 ? ORDER[i].toLowerCase() : "filter"}`} onClick={() => drop(i)}>×</button>
                {place && line && <div className="seg big" role="group" aria-label={`Where ${line.name} is`} id={`${id}-${i + 1}-place`}>
                  {/* Tapping the chosen one again clears it: where it goes doesn't have to be recorded. */}
                  {PLACES.map(([p, label]) => <button key={p} type="button" className={line.place === p ? "on" : ""} aria-pressed={line.place === p} onClick={() => put(i, { ...line, place: line.place === p ? null : p })}>{label}</button>)}
                </div>}
              </div>
            );
          })}
          {hint && <div className="hint">{hint}</div>}
          {addMore}
        </div>}
        {/* A row of its own, so the filter's name has the whole line. */}
        {!list && addMore && <div className="field filter-more">{addMore}</div>}
      </div>
      {add}
    </>
  );
}
