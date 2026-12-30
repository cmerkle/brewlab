// The basket field: one component in the recipe editor, Brew setup, Save to Brew Log and Log a brew / Edit brew, and a brewer's own list in the
// gear editor. Shown for a brewer that has baskets (src/shared/basket.ts).
import { useRef } from "react";
import { BASKETS, type AidenBasket } from "../../shared/aiden";
import { aNoun, basketFull, basketLabels, basketNoun, basketOn, basketWords, MAX_BASKETS, nouns, startBasket, usedBasket, type Basket, type BasketStart, type BasketUsed } from "../../shared/basket";
import type { FilterFit } from "../../shared/coffeefilter";
import { ItemHead } from "../parts";
import { ChoiceField, Field, focusField, Info, UnitInput, useData } from "../ui";
import { useBrewVocab } from "./Advice";
import { FitFields } from "./Filters";

/** What a brew starts with on this brewer (`startBasket`, over your own brews). `mode`: on an Aiden, only the baskets it runs that way, and always one of them (null: a cold brew, none). */
export function useBasketStart(plan: BasketUsed | undefined, brewerId: string | null, mode?: AidenBasket | null): BasketStart & { ready: boolean } {
  const { gear, brews, loaded } = useData();
  const its = gear.find((g) => g.id === brewerId) ?? null, brewer = mode === undefined || !its ? its : { ...its, baskets: mode ? its.baskets?.filter((b) => b.mode === mode) ?? [] : [] };
  const start = startBasket({ plan, brewer, brews: brews.filter((b) => b.mine !== false) }), first = mode ? brewer?.baskets?.[0] : null;
  return { ready: loaded, ...(first && !start.basket ? { basket: usedBasket(first), why: null } : start) };
}
/** What this brewer calls them: "Basket", or an AeroPress's "Cap". */
export function useBasketNoun(brewerId: string | null): string {
  const { gear } = useData();
  return basketNoun(gear.find((g) => g.id === brewerId), useBrewVocab());
}

/** "Basket or cap": one label for all your brewers' baskets, for filters and charts, and a list of facets with it. */
export function useBasketLabels() {
  const { gear } = useData(), l = basketLabels(gear, useBrewVocab());
  return { ...l, label: <T extends { id: string; label: string }>(list: readonly T[]): T[] => list.map((x) => (x.id === "basket" ? { ...x, label: l.one } : x)) };
}

/** Beside the brewer. Nothing for a brewer without baskets, unless one is recorded. */
export function BasketSelect({ id, value, onChange, brewerId }: { id: string; value: BasketUsed; onChange: (v: BasketUsed) => void; brewerId: string | null }) {
  const { gear } = useData(), noun = useBasketNoun(brewerId);
  const list = gear.find((g) => g.id === brewerId)?.baskets ?? [], own = basketOn(list, value);
  if (!list.length && !value) return null;
  return (
    <Field label={noun} htmlFor={id}>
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

export interface BasketForm { id: string | null; name: string; grams: number | null; fits: string[] | null; mode?: AidenBasket }
const shapes = (l: string[] | null | undefined): FilterFit[] => (l ?? []).map((fit) => ({ fit }));
/** A brewer's filters in the gear editor. Without baskets a plain list; with them a group each, holding its own filters (owner, 2026-12-29: any
 *  brewer, as many baskets as you like). `own`: what the brewer takes, for baskets that never said theirs. `aiden`: each says how it's run. */
export function useBasketFields({ id, noun, called, words, onCalled, values, onChange, own, aiden, brewerId }: { id: string; /** The one being changed, to count the recipes that use a basket. */ brewerId: string | null; noun: string; /** The word as typed so far, the ones offered. */ called: string; words: string[]; onCalled: (v: string) => void; values: BasketForm[]; onChange: (v: BasketForm[], own?: FilterFit[]) => void; own: FilterFit[]; aiden: boolean }) {
  const { recipes } = useData(), add = useRef<HTMLButtonElement>(null), one = noun.toLowerCase(), many = nouns(noun);
  const set = (i: number, patch: Partial<BasketForm>) => onChange(values.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const fitsOfOne = (b: BasketForm) => b.fits ?? own.map((x) => x.fit);
  const more = () => {
    // The first takes over the brewer's filters; another starts with the ones all of them take (an espresso machine's one size).
    const all = values.map((b) => JSON.stringify(fitsOfOne(b))), start = !values.length ? own.map((x) => x.fit) : new Set(all).size === 1 ? fitsOfOne(values[0]) : [];
    onChange([...values, { id: null, name: "", grams: null, fits: start.filter(Boolean), ...(aiden ? { mode: "ss" as const } : {}) }]);
    requestAnimationFrame(() => focusField(document.getElementById(`${id}-${values.length}`)));
  };
  const remove = (i: number) => {
    const b = values[i], n = b.id ? recipes.filter((r) => r.brewerId === brewerId && r.basket && basketOn([{ ...b, id: b.id! } as Basket], r.basket)).length : 0;
    if (n && !confirm(`Remove ${b.name}? ${n === 1 ? "A recipe uses" : `${n} recipes use`} it: choose another ${one} there.`)) return;
    const rest = values.filter((_, j) => j !== i);
    // The last one gives its filters back to the brewer.
    onChange(rest, rest.length ? undefined : shapes(fitsOfOne(values[i])));
    requestAnimationFrame(() => focusField(add.current ?? document.querySelector<HTMLElement>(`[data-testid="${id}-add"]`)));
  };
  const first = <div className="field"><span className="label">{many}</span><button type="button" className="link" data-testid={`${id}-add`} onClick={more}>Add {aNoun(one)}</button></div>;
  const groups = values.length > 0 && <>
    <div className="group-title inline-info" data-testid={id}><h3>{many} and filters</h3><Info about={many.toLowerCase()}>{`Each ${one} and the filters that go in it. Recipes and brews then say which they use, and offer the filters that fit. With a size, Brewlab tells you when a dose is too big for it.`}</Info></div>
    <div className="group"><ChoiceField id={`${id}-called`} label="Called" required maxLength={20} value={called} options={words} onChange={onCalled} /></div>
    {values.map((b, i) => {
      const what = b.name.trim() || `New ${one}`;
      return (
        <div className="group" key={i} role="group" aria-label={what} data-testid={`${id}-group-${i}`}>
          <ItemHead title={what} removeLabel={`Remove ${what}`} onRemove={() => remove(i)} />
          <Field label="Name" htmlFor={`${id}-${i}`}><input id={`${id}-${i}`} maxLength={100} autoComplete="off" value={b.name} onChange={(e) => set(i, { name: e.target.value })} /></Field>
          <Field label="Made for" htmlFor={`${id}-g-${i}`}><UnitInput unit="g" id={`${id}-g-${i}`} value={b.grams} onChange={(grams) => set(i, { grams })} min={1} max={200} decimals={1} placeholder="—" /></Field>
          {aiden && <Field label="Runs as" htmlFor={`${id}-mode-${i}`} info="The Aiden brews as single-serve or batch. This is the one you use with this basket: it decides the water amounts and the grind category."><select id={`${id}-mode-${i}`} value={b.mode ?? "ss"} onChange={(e) => set(i, { mode: e.target.value as AidenBasket })}>{Object.entries(BASKETS).map(([k, word]) => <option key={k} value={k}>{word}</option>)}</select></Field>}
          <FitFields id={`${id}-fits-${i}`} label="Filters" values={shapes(fitsOfOne(b))} onChange={(l) => set(i, { fits: l.map((x) => x.fit) })} />
        </div>
      );
    })}
    <button type="button" ref={add} disabled={values.length >= MAX_BASKETS} data-testid={`${id}-add`} onClick={more}>+ Add another {one}</button>
  </>;
  return { first, groups };
}
