// The basket field: one component in the recipe editor, Brew setup, Save to Brew Log and Log a brew / Edit brew, and a brewer's own list in the
// gear editor. Shown for a brewer that has baskets (src/shared/basket.ts).
import { useRef } from "react";
import { basketFull, basketOn, basketWords, MAX_BASKETS, startBasket, usedBasket, type Basket, type BasketStart, type BasketUsed } from "../../shared/basket";
import type { FilterFit } from "../../shared/coffeefilter";
import { RemoveButton } from "../parts";
import { Field, UnitInput, useData, useInfo } from "../ui";
import { useBrewVocab } from "./Advice";
import { useFilterCatalog } from "./Filters";

/** What a brew starts with on this brewer (`startBasket`, over your own brews). */
export function useBasketStart(plan: BasketUsed | undefined, brewerId: string | null): BasketStart & { ready: boolean } {
  const { gear, brews, loaded } = useData();
  return { ready: loaded, ...startBasket({ plan, brewer: gear.find((g) => g.id === brewerId) ?? null, brews: brews.filter((b) => b.mine !== false) }) };
}

/** Beside the brewer. Nothing for a brewer without baskets, unless one is recorded. */
export function BasketSelect({ id, value, onChange, brewerId }: { id: string; value: BasketUsed; onChange: (v: BasketUsed) => void; brewerId: string | null }) {
  const { gear } = useData();
  const list = gear.find((g) => g.id === brewerId)?.baskets ?? [], own = basketOn(list, value);
  if (!list.length && !value) return null;
  return (
    <Field label="Basket" htmlFor={id}>
      <select id={id} value={own?.id ?? (value ? "kept" : "")} onChange={(e) => { const b = list.find((x) => x.id === e.target.value); if (b || !e.target.value) onChange(b ? usedBasket(b) : null); }}>
        <option value="">Not set</option>
        {value && !own && <option value="kept">{basketWords(value)} (not on this brewer)</option>}
        {list.map((b) => <option key={b.id} value={b.id}>{basketWords(b)}</option>)}
      </select>
    </Field>
  );
}

/** Under the amounts: more coffee than the basket is made for. */
export function BasketNote({ basket, doseG }: { basket: BasketUsed; doseG: number | null }) {
  const says = basketFull(basket, doseG, useBrewVocab()?.basketRoomG ?? 0);
  return says ? <p className="note" role="status" data-testid="basket-note">{says}</p> : null;
}

export interface BasketForm { id: string | null; name: string; grams: number | null; fit: string | null }
/** The baskets a brewer has. `shapes`: what filters the brewer takes; asked per basket only when there's more than one. */
export function BasketFields({ id, values, onChange, shapes }: { id: string; values: BasketForm[]; onChange: (v: BasketForm[]) => void; shapes: FilterFit[] }) {
  const cat = useFilterCatalog(), add = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  const { button, panel } = useInfo("baskets", "Name each one and how much coffee it's made for. Recipes and brews can then say which they use, and Brewlab tells you when a dose is too big for it.");
  const set = (i: number, patch: Partial<Basket>) => onChange(values.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const word = (fit: string) => cat?.shapes.find((s) => s.id === fit)?.label ?? fit, asks = shapes.filter((x) => x.fit).length > 1;
  return (
    <div className="field list-fields" role="group" aria-labelledby={`${id}-label`} data-testid={id} ref={box}>
      <div className="label-info"><span className="label" id={`${id}-label`}>Baskets</span>{button}</div>
      {panel}
      {values.map((b, i) => {
        const what = b.name.trim() || `basket ${i + 1}`;
        return (
          <div className="list-line basket-line" key={i}>
            <input id={`${id}-${i}`} aria-label={`Basket ${i + 1}`} placeholder="e.g. Double" maxLength={100} autoComplete="off" value={b.name} onChange={(e) => set(i, { name: e.target.value })} />
            <UnitInput unit="g" id={`${id}-g-${i}`} aria-label={`Coffee in ${what}`} value={b.grams} onChange={(grams) => set(i, { grams })} min={1} max={200} decimals={1} />
            <RemoveButton label={`Remove ${what}`} onClick={() => { onChange(values.filter((_, j) => j !== i)); add.current?.focus(); }} />
            {asks && <select className="basket-shape" aria-label={`Filter shape for ${what}`} value={b.fit ?? ""} onChange={(e) => set(i, { fit: e.target.value || null })}>
              <option value="">Any of its filter shapes</option>{[...new Set([...shapes.map((x) => x.fit), b.fit])].filter(Boolean).map((x) => <option key={x!} value={x!}>{word(x!)}</option>)}</select>}
          </div>
        );
      })}
      <button type="button" className="small-btn" ref={add} disabled={values.length >= MAX_BASKETS} data-testid={`${id}-add`}
        onClick={() => { onChange([...values, { id: null, name: "", grams: null, fit: null }]); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`#${id}-${values.length}`)?.focus()); }}>+ Add {values.length ? "another" : "a"} basket</button>
    </div>
  );
}
