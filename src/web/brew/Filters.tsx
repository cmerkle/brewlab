// Gear → Filters: your coffee filters, the library's, and their editor. Also the list of shapes a brewer or a filter names.
import { copyName } from "../../shared/copy";
import { OwnedFields, ownedBody, ownedForm, useOwnedRows } from "./GearOwned";
import { exportItem } from "../ItemsTransfer";
import { FoldCard } from "./GearCard";
import { GearPhotoField } from "./GearPhoto";
import { useEffect, useRef, useState } from "react";
import { AI_EDIT_NOTE, AiDraftNote, useReportEdits, type DraftProps } from "./AiDraft";
import { api, type CoffeeFilter, type FilterCatalog, type Gear, type LibraryFilter } from "../api";
import { AutoTextarea, asSuggestions, ErrorBox, Field, FullScreen, ListTextInput, Menu, NumInput, SearchInput, Switch, useAction, useData, useDiscardGuard, useInfo, useShared, useUsedValues, useMoney, fmtDate } from "../ui";
import { httpUrl } from "../../shared/url";
import { AddPack, PastBrews } from "./FilterStock";
import { brewersTaking, countable, isLow, leftWords, COLOR_LABELS, FILTER_COLORS, FILTER_MATERIALS, MATERIAL_LABELS, materialWords, MAX_FITS, type FilterFit } from "../../shared/coffeefilter";
import { AIDEN_PROFILES, BASKET_METHOD, BASKETS, fitBasket, type AidenBasket } from "../../shared/aiden";
import { METHOD_LABELS } from "../../shared/grind";
import { RemoveButton } from "../parts";

export const useFilterCatalog = () => useShared<FilterCatalog>("/api/filters/catalog");

/** The list with a saved filter in it, by name like the server's. The server's answer is enough: a save never waits on loading the list again. */
export const withFilter = (list: CoffeeFilter[], f: CoffeeFilter) =>
  [...list.filter((x) => x.id !== f.id), f].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id - b.id);

/** `openId`: opened by a link to one filter (`onLeft` once its editor closes). */
export function FiltersTab({ openId = null, onLeft }: { openId?: number | null; onLeft?: () => void }) {
  const { filters, gear, loaded, brews, settings } = useData();
  const cat = useFilterCatalog();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CoffeeFilter | "new" | null>(null);
  const [copying, setCopying] = useState<CoffeeFilter | null>(null);
  const [stock, setStock] = useState<{ filter: CoffeeFilter; what: "add" | "past" } | null>(null);
  useEffect(() => { const f = openId == null ? null : filters.find((x) => x.id === openId); if (f) setEditing(f); }, [openId, loaded]);
  const ownedRows = useOwnedRows(), money = useMoney();
  useAction("add-gear", () => setAdding(true));
  useAction("add-custom-gear", () => setEditing("new"));
  const shape = (id: string) => cat?.shapes.find((s) => s.id === id)?.label ?? id;
  return (
    <section>
      <h2 className="sr-only">Filters</h2>
      {loaded && !filters.length && <div className="card" data-testid="filters-empty"><h2>No filters yet</h2>
        <p className="muted small">Add the papers and other filters you brew with.</p>
        <div className="row wrap"><button className="primary" onClick={() => setAdding(true)}>Add from the library</button></div></div>}
      <div className="cards gear-cards">
        {filters.map((f) => {
          const takes = brewersTaking(f.fits, gear), low = isLow(f, settings.filterLow);
          const used = brews.filter((b) => b.mine !== false && b.filters?.some((x) => x.id === f.id)).length;
          return (
            <FoldCard key={f.id} name={f.name} testId={`filter-${f.id}`} onEdit={() => setEditing(f)} picture={{ photo: f.photo, tile: filters.some((x) => x.photo), icon: "filter" }}
              menu={<Menu label={`More actions for ${f.name}`} items={[
                ...(f.left != null || countable(f) ? [{ label: "Add a pack…", onClick: () => setStock({ filter: f, what: "add" }), testId: "filter-add-pack" }] : []),
                { label: "Set on past brews…", onClick: () => setStock({ filter: f, what: "past" }), testId: "filter-past" },
                { label: "Duplicate", onClick: () => setCopying(f), testId: "duplicate" },
                { label: "Export Brewlab JSON…", onClick: () => exportItem("filters", f.id), testId: "export-json" }]} />}
              always={() => low && <p className="note small" data-testid="filter-low">{f.left! > 0 ? `Running low: ${leftWords(f.left!)}` : leftWords(f.left!)}</p>}
              summary={[f.left != null && !low ? leftWords(f.left) : null, f.brand && !f.name.toLowerCase().includes(f.brand.toLowerCase()) ? f.brand : null, materialWords(f), takes.length ? `fits ${takes.map((g) => takerWords(g, f.fits)).join(", ")}` : null].filter(Boolean).join(" · ")}>
              {f.notes && <p className="small muted">{f.notes}</p>}
              <dl className="rows">
                <div><dt>Material</dt><dd>{materialWords(f)}</dd></div>
                {f.size && <div><dt>Size</dt><dd>{f.size}</dd></div>}
                {f.fits.length > 0 && <div><dt>Shape</dt><dd>{f.fits.map(shape).join(", ")}</dd></div>}
                {takes.length > 0 && <div><dt>Fits your</dt><dd>{takes.map((g) => takerWords(g, f.fits)).join(", ")}</dd></div>}
                {used > 0 && <div><dt>Used in</dt><dd>{used} brew{used === 1 ? "" : "s"}</dd></div>}
                {f.packSize != null && <div><dt>Pack</dt><dd>{f.packSize}</dd></div>}
                {ownedRows(f).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                {!!f.packs?.length && <div><dt>Packs since</dt><dd>{f.packs.length} · {money.fmt(f.packs.reduce((a, p) => a + p.price, 0))}</dd></div>}
              </dl>
              {httpUrl(f.source) && <a className="link small" href={httpUrl(f.source)!} target="_blank" rel="noreferrer">Source</a>}
            </FoldCard>
          );
        })}
      </div>
      {adding && <FilterLibrary onClose={() => setAdding(false)} onCustom={() => { setAdding(false); setEditing("new"); }} />}
      {editing && <FilterEditor item={editing === "new" ? null : editing} onClose={() => { setEditing(null); if (openId != null) onLeft?.(); }} />}
      {copying && <FilterEditor item={null} copyOf={copying} onClose={() => setCopying(null)} />}
      {stock && (stock.what === "past" ? <PastBrews filter={stock.filter} onClose={() => setStock(null)} />
        : <AddPack filter={filters.find((f) => f.id === stock.filter.id) ?? stock.filter} onClose={() => setStock(null)} />)}
    </section>
  );
}

/** "Hario V60 02", or the basket it's for where a brewer has two: "Fellow Aiden's single-serve basket". */
const takerWords = (g: Gear, fits: string[]) => {
  const its = g.filterFits?.filter((x) => fits.includes(x.fit)) ?? [], ms = its.some((x) => !x.methods?.length) ? [] : [...new Set(its.flatMap((x) => x.methods!))];
  const where = ms.map((m) => (g.profiles === AIDEN_PROFILES ? `${BASKETS[m === "batch" ? "batch" : "ss"].toLowerCase()} basket` : METHOD_LABELS[m]));
  return where.length ? `${g.name}'s ${where.join(" and ")}` : g.name;
};
type Size = LibraryFilter["sizes"][number];
/** A size's own line: the size, which of your brewers takes it and how many come in a pack. */
function SizeFacts({ size: s }: { size: Size }) {
  const { gear } = useData();
  const fits = brewersTaking(s.fits, gear).map((g) => takerWords(g, s.fits)).join(", ");
  return <span className="small filter-size-facts"><strong>{s.label}</strong><span className="muted">{[fits && `fits your ${fits}`, s.packs?.length && `packs of ${s.packs.join(" or ")}`].filter(Boolean).map((x) => ` · ${x}`).join("")}</span></span>;
}

export function FilterLibrary({ onClose, onCustom, onAdded }: { onClose: () => void; onCustom: () => void; /** Picking one for a brew or recipe: given what was added. */ onAdded?: (f: CoffeeFilter) => void }) {
  return (
    <FullScreen title="Add filters" onClose={onClose} footer={<button className="block" onClick={onCustom}>Add custom filter</button>}>
      <FilterLibraryList onAdded={onAdded} />
    </FullScreen>
  );
}

/** Whether the library has anything for these brewers (first-run setup's Filters step). */
export const libraryFits = (cat: FilterCatalog | null, gear: Gear[]) => Boolean(cat?.filters.some((f) => f.sizes.some((s) => brewersTaking(s.fits, gear).length > 0)));

/**
 * The library: a line per filter, a button per size, under the sizes' shapes. Starts with what fits your brewers; `setup` lists only that
 * (`brewer`: only what fits that one), and a second tap takes one off again.
 */
export function FilterLibraryList({ onAdded, setup = false, brewer }: { onAdded?: (f: CoffeeFilter) => void; setup?: boolean; brewer?: Gear }) {
  const { gear: allGear, filters, setFilters, act } = useData();
  const cat = useFilterCatalog();
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const gear = brewer ? [brewer] : allGear;
  const mine = (s: Size) => brewersTaking(s.fits, gear).length > 0;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // Each size on its own: "v60 03" finds the 03, not the line's other sizes.
  const found = (cat?.filters ?? []).map((f) => ({ f, sizes: f.sizes.filter((s) => {
    const text = `${f.name} ${f.brand} ${materialWords(f)} ${s.label} ${s.fits.map((id) => { const x = cat?.shapes.find((y) => y.id === id); return x ? `${x.label} ${x.group}` : ""; }).join(" ")}`.toLowerCase();
    return words.every((w) => text.includes(w));
  }) })).filter((x) => x.sizes.length);
  const anyMine = Boolean(cat?.filters.some((f) => f.sizes.some(mine)));
  const mineOnly = setup || (anyMine && !all);
  const shown = mineOnly ? found.map((x) => ({ ...x, sizes: x.sizes.filter(mine) })).filter((x) => x.sizes.length) : found;
  const groupOf = (s: Size) => cat?.shapes.find((x) => x.id === s.fits[0])?.group;
  // A brewer's own maker's filters lead their shape: on an Aiden, Fellow's.
  const own = (x: (typeof shown)[number]) => gear.some((g) => g.brand && g.brand === x.f.brand && x.sizes.some((s) => brewersTaking(s.fits, [g]).length > 0));
  const byOwnBrand = [...shown].sort((a, b) => Number(own(b)) - Number(own(a)));
  const groups = [...new Set((cat?.shapes ?? []).map((s) => s.group))]
    .map((g) => [g, byOwnBrand.map((x) => ({ ...x, sizes: x.sizes.filter((s) => groupOf(s) === g) })).filter((x) => x.sizes.length)] as const).filter(([, xs]) => xs.length);
  const owned = (f: LibraryFilter, s: Size) => filters.some((x) => x.catalogId === f.id && x.catalogSize === s.label);
  const add = async (f: LibraryFilter, size: string, again: boolean) => {
    if (busy) return;
    const name = `${f.name}${f.sizes.length > 1 ? ` ${size}` : ""}`;
    if (again && setup) {
      const own = filters.find((x) => x.catalogId === f.id && x.catalogSize === size)!;
      if (!confirm(`Remove ${own.name} from your filters?`)) return;
      setBusy(true);
      await act(async () => { await api.del(`/api/filters/${own.id}`); setFilters((x) => x.filter((y) => y.id !== own.id)); });
      return setBusy(false);
    }
    if (again && !confirm(`${name} is already in your filters. Add another? Name them apart in Edit (with and without a tab, say).`)) return;
    setBusy(true);
    await act(async () => {
      const saved = await api.post<CoffeeFilter>("/api/filters/from-catalog", { catalogId: f.id, size });
      setFilters((x) => withFilter(x, saved));
      onAdded?.(saved);
    }, `Added ${again ? "another " : ""}${name}`);
    setBusy(false);
  };
  return (
    <div className="stack library" data-testid="filter-library">
      <SearchInput placeholder="Search filters…" label="Search the filter library" value={q} onChange={setQ} />
      {anyMine && !setup && <div className="chip-row" role="group" aria-label="Which filters">
        <button type="button" className={`chip${mineOnly ? " on" : ""}`} aria-pressed={mineOnly} onClick={() => setAll(false)}>Fits my brewers</button>
        <button type="button" className={`chip${mineOnly ? "" : " on"}`} aria-pressed={!mineOnly} onClick={() => setAll(true)}>All</button>
      </div>}
      {!cat && <p className="muted">Loading…</p>}
      {cat && !shown.length && <p className="muted" data-testid="filter-lib-empty">{mineOnly && !setup && found.length
        ? <>Nothing for your brewers matches. <button className="link" onClick={() => setAll(true)}>Show all {found.length}</button></>
        : setup ? "Nothing for your brewers matches. You can add your own in Gear later." : "Nothing in the library matches. Add it as a custom filter."}</p>}
      {groups.map(([title, xs]) => (
        <section key={title}>
          <h2 className="group">{title} <span className="muted small">{xs.length}</span></h2>
          <ul className="lib-list">{xs.map(({ f, sizes }) => (
            <FilterRow key={f.id} filter={f} sizes={sizes} button={(s) => { const have = owned(f, s); return (
              // aria-disabled, not disabled: a disabled button would drop the keyboard's place in the list.
              <button className={have && setup ? "small-btn on" : "small-btn"} aria-disabled={busy} onClick={() => add(f, s.label, have)} aria-pressed={setup ? have : undefined} aria-label={`${have && setup ? "Remove" : have ? "Add another" : "Add"} ${f.name} ${s.label}`}>{have ? "✓ Added" : "Add"}</button>
            ); }} />
          ))}</ul>
        </section>
      ))}
    </div>
  );
}

/** A library filter: everything about it on the left, Add on the right. Several sizes: a line each, with its own Add. */
function FilterRow({ filter: f, sizes, button }: { filter: LibraryFilter; sizes: Size[]; button: (s: Size) => React.ReactNode }) {
  const pages = [...new Set(sizes.map((s) => httpUrl(s.source ?? f.source)))];
  const one = sizes.length === 1;
  const page = (s: Size, of: string) => { const url = httpUrl(s.source ?? f.source); return url && <a className="small" href={url} target="_blank" rel="noreferrer" aria-label={`Product page for ${of}`}>Product page</a>; };
  return (
    <li data-lib={f.id} className={one ? undefined : "sizes"}>
      <div className="lib-main"><strong>{f.name}</strong><span className="muted small">{[materialWords(f), f.details].filter(Boolean).join(" · ")}</span>
        {one && <SizeFacts size={sizes[0]} />}
        {pages.length === 1 && page(sizes[0], f.name)}</div>
      {one ? button(sizes[0]) : sizes.map((s) => (
        <div className="filter-size" key={s.label}>
          <div className="lib-main"><SizeFacts size={s} />{pages.length > 1 && page(s, `${f.name} ${s.label}`)}</div>
          {button(s)}
        </div>
      ))}
    </li>
  );
}

function ShapeOptions({ cat, value, none }: { cat: FilterCatalog | null; value: string; none: string }) {
  const groups = [...new Set((cat?.shapes ?? []).map((s) => s.group))];
  return <>
    <option value="">{none}</option>
    {value && !cat?.shapes.some((s) => s.id === value) && <option value={value}>{value}</option>}
    {groups.map((g) => <optgroup key={g} label={g}>{cat!.shapes.filter((s) => s.group === g).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>)}
  </>;
}

/** The filter shapes a brewer takes. `aiden`: each beside the basket it goes in (owner, 2026-12-29); any other brewer has a plain list, and what the library knows
 *  about a shape (`methods`) stays with it until the shape is changed. */
export function FitFields({ id, label, info, values, onChange, aiden = false }: {
  aiden?: boolean; id: string; label: string; info?: React.ReactNode; values: FilterFit[]; onChange: (v: FilterFit[]) => void;
}) {
  const cat = useFilterCatalog();
  const { button, panel } = useInfo(label, info);
  const add = useRef<HTMLButtonElement>(null);
  const inBasket = (fit: string, b: string): FilterFit => (b ? { fit, methods: [BASKET_METHOD[b as AidenBasket]] } : { fit });
  const bare = aiden ? (Object.keys(BASKETS) as AidenBasket[]).find((b) => !values.some((v) => (fitBasket(v) ?? b) === b)) ?? "" : "";
  const what = aiden ? "filter" : "shape";
  return (
    <div className="field list-fields" role="group" aria-labelledby={`${id}-label`} data-testid={id}>
      <div className="label-info"><span className="label" id={`${id}-label`}>{label}</span>{button}</div>
      {panel}
      {values.map((v, i) => (
        <div className={`list-line ${aiden ? "basket-fit" : ""}`} key={i}>
          {aiden && <select id={`${id}-${i}-basket`} aria-label={`Basket for filter ${i + 1}`} value={fitBasket(v) ?? ""} onChange={(e) => onChange(values.map((x, j) => (j === i ? inBasket(x.fit, e.target.value) : x)))}>
            {Object.entries(BASKETS).map(([b, word]) => <option key={b} value={b}>{word}</option>)}<option value="">Both baskets</option>
          </select>}
          <select id={`${id}-${i}`} aria-label={aiden ? `Filter ${i + 1}` : `Shape ${i + 1}`} value={v.fit} onChange={(e) => onChange(values.map((x, j) => (j === i ? (aiden ? { ...x, fit: e.target.value } : { fit: e.target.value }) : x)))}>
            <ShapeOptions cat={cat} value={v.fit} none="Choose a shape…" />
          </select>
          <RemoveButton label={`Remove ${what} ${i + 1}`} onClick={() => { onChange(values.filter((_, j) => j !== i)); add.current?.focus(); }} />
        </div>
      ))}
      <button type="button" className="small-btn" ref={add} disabled={values.length >= MAX_FITS} data-testid={`${id}-add`} onClick={() => onChange([...values, inBasket("", bare)])}>+ Add {values.length ? "another" : "a"} {what}</button>
    </div>
  );
}

/** A new filter from the assistant. `libraryId` + `size`: a library filter, saved from the library with anything edited here. */
export type AssistantFilterDraft = { photo?: string | null; photoPages?: string[]; photoId?: string | null; libraryId?: string | null; name: string | null; brand: string | null; material: CoffeeFilter["material"] | null; color: CoffeeFilter["color"]; size: string | null; shape: string | null; packSize: number | null; price?: number | null; acquiredDate?: string | null; notes: string | null };
export function FilterEditor({ item, copyOf, onClose, onSaved, draft, resume, onEdit, warnings, aiEdit, changes, onDiscard, savedId }: { item: CoffeeFilter | null; /** A new one starting from this one. */ copyOf?: CoffeeFilter; onClose: () => void; onSaved?: (f: CoffeeFilter) => void; draft?: AssistantFilterDraft } & DraftProps) {
  const { filters, setFilters, reload, toast, act } = useData();
  const used = useUsedValues(), money = useMoney();
  const cat = useFilterCatalog();
  const [shownLeft] = useState(item?.left == null ? null : Math.max(0, item.left));
  const src = item ?? copyOf;
  const [f, setF] = useState({
    name: copyOf ? copyName(copyOf.name, filters.map((x) => x.name)) : item?.name ?? draft?.name ?? "", brand: src?.brand ?? draft?.brand ?? "", material: src?.material ?? draft?.material ?? "paper", color: src?.color ?? draft?.color ?? null, size: src?.size ?? draft?.size ?? "",
    shape: src?.fits[0] ?? draft?.shape ?? "", packSize: src?.packSize ?? draft?.packSize ?? null, notes: src?.notes ?? draft?.notes ?? "", source: src?.source ?? "", photo: src?.photo ?? draft?.photo ?? null as string | null,
    counting: src?.left != null, count: copyOf ? copyOf.left != null ? copyOf.packSize : null : shownLeft, ...ownedForm(item ?? draft ?? (copyOf && { price: copyOf.price })), packs: item?.packs ?? [],
    ...((resume?.f ?? {}) as {}),
  });
  useReportEdits(onEdit, { f });
  // Already added from this draft (an earlier save whose edits didn't go through): that one is changed, not a second one added.
  const added = useRef<number | null>(savedId ?? null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const nameBox = useRef<HTMLTextAreaElement>(null);
  const close = useDiscardGuard(f, onClose, onEdit != null);
  const save = async () => {
    if (saving) return;
    setError(null);
    if (!f.name.trim()) { setError("Give the filter a name."); nameBox.current?.focus(); return; }
    const { counting, count, shape, photo, price: _p, acquiredDate: _a, retiredDate: _r, packs, ...rest } = f, counted = counting && countable(f);
    if (counted && count == null) { setError("Enter how many you have."); document.getElementById("fe-count")?.focus(); return; }
    setSaving(true);
    try {
      // The count goes along only when it was changed: brews logged while this was open still come off it.
      const now = counted ? count : null;
      const body = { ...rest, ...ownedBody(f, item), ...(packs !== item?.packs && item ? { packs } : {}), ...(now !== shownLeft ? { count: now } : {}), ...(photo !== (item?.photo ?? null) ? { photo } : {}), brand: f.brand || null, size: f.size || null, fits: shape ? [shape] : [], notes: f.notes || null, source: f.source.trim() || null };
      const fromLibrary = !item && added.current == null && draft?.libraryId ? cat?.filters.find((x) => x.id === draft.libraryId)?.sizes.find((x) => x.label === f.size) : null;
      if (fromLibrary) {
        const copy = await api.post<CoffeeFilter>("/api/filters/from-catalog", { catalogId: draft!.libraryId, size: fromLibrary.label });
        added.current = copy.id;
        setFilters((x) => withFilter(x, copy));
        body.source ??= copy.source;
      }
      const saved = item ?? added.current ? await api.put<CoffeeFilter>(`/api/filters/${item?.id ?? added.current}`, body) : await api.post<CoffeeFilter>("/api/filters", body);
      setFilters((x) => withFilter(x, saved));
      // Its name is on the recipes and brews that use it.
      if (item && saved.name !== item.name) await reload(["recipes", "brews"]);
      toast(`${f.name} saved`);
      if (onSaved) onSaved(saved); else onClose();
    } catch (e: any) {
      setError(e.message);
    } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!item || !confirm(`Delete ${item.name}? Recipes and brews that used it keep its name.`)) return;
    const ok = await act(async () => {
      await api.del(`/api/filters/${item.id}`);
      setFilters((x) => x.filter((y) => y.id !== item.id));
      await reload(["recipes", "brews"]);
    }, `${item.name} deleted`);
    if (ok) onClose();
  };
  return (
    <FullScreen title={item ? `Edit ${item.name}` : "Add a filter"} onClose={close}
      footer={<div className="row">{item && <button className="danger" onClick={remove}>Delete</button>}<button onClick={close}>Cancel</button><button className="primary grow" disabled={saving || uploading} onClick={save}>{uploading ? "Adding photo…" : "Save"}</button></div>}>
      <div className="stack form grouped" data-testid="filter-form">
        {(draft || aiEdit) && <AiDraftNote text={aiEdit ? AI_EDIT_NOTE : draft?.libraryId ? "From Brewlab's filter library. Check it before saving." : "AI-generated draft. Check it before saving."} warnings={warnings} changes={changes} onDiscard={onDiscard} />}
        <div className="group">
          <Field label="Name" htmlFor="fe-name"><AutoTextarea singleLine id="fe-name" boxRef={nameBox} aria-invalid={error != null && !f.name.trim() || undefined} value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Brand" htmlFor="fe-brand"><ListTextInput single id="fe-brand" value={f.brand} suggestions={asSuggestions(used?.brands)} onChange={(v) => set("brand", v)} /></Field>
          <Field label="Material" htmlFor="fe-material">
            <select id="fe-material" value={f.material} onChange={(e) => set("material", e.target.value as typeof f.material)}>
              {FILTER_MATERIALS.map((m) => <option key={m} value={m}>{MATERIAL_LABELS[m]}</option>)}
            </select>
          </Field>
          {f.material === "paper" && <Field label="Color" htmlFor="fe-color">
            <select id="fe-color" value={f.color ?? ""} onChange={(e) => set("color", (e.target.value || null) as typeof f.color)}>
              <option value="">Not set</option>{FILTER_COLORS.map((c) => <option key={c} value={c}>{COLOR_LABELS[c]}</option>)}
            </select>
          </Field>}
          <Field label="Shape" htmlFor="fe-shape" info="Matches the filter to the brewers that take this shape. One shape can fit several brewers.">
            <select id="fe-shape" value={f.shape} onChange={(e) => set("shape", e.target.value)}><ShapeOptions cat={cat} value={f.shape} none="Not set" /></select>
          </Field>
          <Field label="Size" htmlFor="fe-size"><input id="fe-size" value={f.size} placeholder="e.g. 02" onChange={(e) => set("size", e.target.value)} /></Field>
          <Field label="Filters in a pack" htmlFor="fe-pack"><NumInput id="fe-pack" value={f.packSize} onChange={(n) => set("packSize", n)} min={1} max={100000} decimals={0} /></Field>
        </div>
        <GearPhotoField id="fe-photo" name={f.name || "this filter"} photo={f.photo} onChange={(p) => set("photo", p)} disabled={saving || uploading} onProcessing={setUploading} />
        <OwnedFields retire={false} value={f} onChange={(p) => setF((x) => ({ ...x, ...p }))} />
        {f.packs.length > 0 && <div className="group"><div className="field list-fields" role="group" aria-labelledby="fe-packs-label" data-testid="fe-packs">
          <span className="label" id="fe-packs-label">Packs since</span>
          {f.packs.map((p, i) => <div className="list-line" key={i}><span className="grow">{fmtDate(p.date)}</span><span>{money.fmt(p.price)}</span><RemoveButton label={`Remove the pack of ${fmtDate(p.date)}`} onClick={() => set("packs", f.packs.filter((_, j) => j !== i))} /></div>)}
        </div></div>}
        {countable(f) && <div className="group">
          <Field label="Count what's left" htmlFor="fe-counting" info="Every brew with this filter takes off as many as it used. Editing or deleting a brew corrects the number.">
            <Switch id="fe-counting" checked={f.counting} onChange={(on) => setF((x) => ({ ...x, counting: on, count: on ? x.count ?? x.packSize : x.count }))} />
          </Field>
          {f.counting && <Field label="How many you have" htmlFor="fe-count"><NumInput id="fe-count" value={f.count} onChange={(n) => { set("count", n); setError(null); }} min={0} max={100000} decimals={0} /></Field>}
        </div>}
        <div className="group">
          <Field label="Notes" htmlFor="fe-notes"><textarea id="fe-notes" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
          <Field label="Source link" htmlFor="fe-source"><input id="fe-source" type="url" inputMode="url" value={f.source} onChange={(e) => set("source", e.target.value)} placeholder="https://…" /></Field>
        </div>
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
