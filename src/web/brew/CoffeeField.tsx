import { useState } from "react";
import type { Bag } from "../api";
import { Field } from "../ui";

/**
 * One Coffee selector for recipes and brews: a Stash bag, or Custom… with a typed name (a coffee that isn't in the
 * Stash). Ids: `<prefix>-bag` (the select) and `<prefix>-coffee` (the custom name, shown only for Custom). Switching
 * back to Custom restores the name typed before. `onChange` gets the bag picked (if any) so a form can fill more from it.
 * `keepName` (a brew): "— none —" unlinks any bag but keeps the coffee name (as Custom; empty it to clear), so the
 * brew isn't left without a coffee.
 */
export function CoffeeField({ idPrefix, inventoryId, coffee, bags, onChange, keepName }: {
  idPrefix: string; inventoryId: number | null; coffee: string; bags: Bag[]; keepName?: boolean;
  onChange: (v: { inventoryId: number | null; coffee: string }, bag?: Bag) => void;
}) {
  const [customText, setCustomText] = useState(() => (inventoryId == null ? coffee : ""));
  const [customSelected, setCustomSelected] = useState(() => inventoryId == null && Boolean(coffee));
  const picked = bags.find((b) => b.id === inventoryId);
  return <>
    <Field label="Coffee" htmlFor={`${idPrefix}-bag`}>
      <select id={`${idPrefix}-bag`} value={inventoryId != null ? String(inventoryId) : customSelected ? "custom" : ""} onChange={(e) => {
        const value = e.target.value;
        if (value === "custom") {
          setCustomSelected(true);
          onChange({ inventoryId: null, coffee: customText });
          requestAnimationFrame(() => document.getElementById(`${idPrefix}-coffee`)?.focus());
          return;
        }
        if (!value && keepName && coffee.trim()) {
          setCustomSelected(true); setCustomText(coffee);
          onChange({ inventoryId: null, coffee });
          return;
        }
        setCustomSelected(false);
        const id = value ? Number(value) : null;
        const bag = bags.find((b) => b.id === id);
        onChange({ inventoryId: id, coffee: bag?.name ?? "" }, bag);
      }}>
        <option value="">— none —</option>
        {inventoryId != null && !picked && <option value={inventoryId}>{coffee || "Coffee"} (unavailable)</option>}
        {bags.filter((b) => b.status !== "finished" || b.id === inventoryId).map((b) => <option key={b.id} value={b.id}>{b.name}{b.roaster ? ` — ${b.roaster}` : ""}</option>)}
        <option value="custom">Custom…</option>
      </select>
    </Field>
    {customSelected && inventoryId == null && <Field label="Custom coffee" htmlFor={`${idPrefix}-coffee`}>
      <input id={`${idPrefix}-coffee`} maxLength={200} value={coffee} onChange={(e) => { setCustomText(e.target.value); onChange({ inventoryId: null, coffee: e.target.value }); }} />
    </Field>}
  </>;
}
