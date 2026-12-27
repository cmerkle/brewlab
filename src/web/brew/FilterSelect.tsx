// The coffee filter field: one component in the recipe editor, Brew setup, Save to Brew Log and Log a brew / Edit brew.
import { Fragment, useState } from "react";
import type { CoffeeFilter } from "../api";
import { isLow, leftWords, asksPlace, filterField, filterFitsBrewer, filtersKey, filtersWords, MAX_USED, startFilters, tidyFilters, type FiltersUsed, type FilterPlace, type FilterStart, type UsedFilter } from "../../shared/coffeefilter";
import type { Method } from "../../shared/grind";
import { Field, useData } from "../ui";
import { useBrewVocab } from "./Advice";
import { FilterEditor, FilterLibrary } from "./Filters";

const NEW = "new", NONE = "none", KEPT = "kept";

/** What a brew starts with (`startFilters`, over your own brews), for a brewer and grind category. */
export function useFilterStart(plan: FiltersUsed | undefined, brewerId: string | null, method: Method | null): FilterStart {
  const { filters, brews, gear } = useData();
  const vocab = useBrewVocab();
  return startFilters({ plan, brews: brews.filter((b) => b.mine !== false), mine: filters, brewer: gear.find((g) => g.id === brewerId) ?? null, method, vocab });
}
/** Under the field in Brew setup: where the filter came from, that it isn't the recipe's, and when it's running out (`low`). */
export function filterNote(value: FiltersUsed, start: FilterStart, recipe: FiltersUsed | undefined, low?: { filters: CoffeeFilter[]; at: number }): string | null {
  const asked = recipe != null && filtersKey(recipe) !== filtersKey(value) ? `The recipe uses ${recipe.length ? filtersWords(recipe) : "no filter"}.` : null;
  const from = start.filters != null && filtersKey(start.filters) === filtersKey(value) ? (start.why === "last" ? "Same as last time." : start.why === "only" ? "The only one of yours that fits." : null) : null;
  const out = (low && value ? low.filters.filter((f) => value.some((x) => x.id === f.id) && isLow(f, low.at)) : []).map((f) => `${value!.length > 1 ? `${f.name}: ` : ""}${leftWords(f.left!)}.`);
  return [from, asked, ...out].filter(Boolean).join(" ") || null;
}

/**
 * Not set, No filter, or up to three of yours (what fits the brewer first; the rest still selectable). Nothing for a method brewed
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
      <div className="field"><span className="label">Filter</span><button type="button" className="link" data-testid={`${id}-add`} onClick={() => { setOpened(true); if (!filters.length) setAdding({ line: 0, own: false }); }}>Add a filter</button></div>
      {add}
    </>;

  const place = asksPlace(method, vocab);
  // Two of the same filter are one saved line with a count, and two lines here.
  const lines: UsedFilter[] = (value ?? []).flatMap((f) => Array.from({ length: f.n }, () => ({ ...f, n: 1 }))).slice(0, MAX_USED);
  const save = (l: UsedFilter[]) => onChange(l.length ? tidyFilters(l) : null);
  const put = (i: number, f: UsedFilter) => { setExtra(false); save(i < lines.length ? lines.map((x, j) => (j === i ? f : x)) : [...lines, f]); };
  function picked(i: number, f: CoffeeFilter) { put(i, { id: f.id, name: f.name, n: 1, place: place ? lines[i]?.place ?? null : null }); }
  const drop = (i: number) => { if (i >= lines.length) setExtra(false); else save(lines.filter((_, j) => j !== i)); document.getElementById(id)?.focus(); };
  const fits = filters.filter((f) => brewer && filterFitsBrewer(f.fits, brewer, method) === true), rest = filters.filter((f) => !fits.includes(f));
  const options = (l: CoffeeFilter[]) => l.map((f) => <option key={f.id} value={f.id}>{f.name}</option>);
  const rows = Math.max(1, lines.length + (extra ? 1 : 0));
  const more = lines.length > 0 && !extra && lines.length < MAX_USED
    ? <button type="button" className="link small filter-more" data-testid={`${id}-more`} onClick={() => setExtra(true)}>Use a {lines.length === 1 ? "second" : "third"} filter</button> : null;
  return (
    <>
      {Array.from({ length: rows }, (_, i) => {
        const line = lines[i], linked = line?.id != null && filters.some((f) => f.id === line.id), first = i === 0, boxId = first ? id : `${id}-${i + 1}`;
        const label = first ? "Filter" : i === 1 ? "Second filter" : "Third filter";
        return (
          <Fragment key={i}>
            <Field label={label} htmlFor={boxId} hint={i === rows - 1 && note ? <span data-testid={`${id}-note`}>{note}</span> : undefined}>
                <select id={boxId} value={linked ? line!.id! : line ? KEPT : first && value != null ? NONE : ""} onChange={(e) => {
                  const v = e.target.value;
                  if (v === NEW) return setAdding({ line: i, own: false });
                  if (v === "") return first ? (setExtra(false), setOpened(true), onChange(null)) : undefined;
                  if (v === NONE) { setExtra(false); return onChange([]); }
                  const f = filters.find((x) => x.id === Number(v));
                  if (f) picked(i, f);
                }}>
                  <option value="">{first ? "Not set" : "Choose a filter…"}</option>
                  {first && <option value={NONE}>No filter</option>}
                  {line && !linked && <option value={KEPT}>{line.name} (not in your filters)</option>}
                  {fits.length > 0 && rest.length > 0 ? <><optgroup label={`Fits ${brewer!.name}`}>{options(fits)}</optgroup><optgroup label="Other filters">{options(rest)}</optgroup></> : options(filters)}
                  <option value={NEW}>Add a filter…</option>
                </select>
                {!first && <button type="button" className="row-x" aria-label={`Remove ${label.toLowerCase()}`} onClick={() => drop(i)}>×</button>}
                {i === rows - 1 && !(place && line) && more}
            </Field>
            {place && line && <Field label="Where" htmlFor={`${boxId}-place`}>
              <select id={`${boxId}-place`} value={line.place ?? ""} aria-label={`Where ${line.name} is`} onChange={(e) => put(i, { ...line, place: (e.target.value || null) as FilterPlace | null })}>
                <option value="">Not set</option><option value="bottom">Under the coffee</option><option value="top">On top</option>
              </select>
              {i === rows - 1 && more}
            </Field>}
          </Fragment>
        );
      })}
      {add}
    </>
  );
}
