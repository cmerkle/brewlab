// The accessories a recipe or brew used: a row per piece, for the record. The same in the recipe editor, Brew setup and both log forms.
import { useRef } from "react";
import { accessoryGroups, offered } from "../../shared/gear";
import { accessoryNames, MAX_ACCESSORIES, readAccessories, startAccessories, usableAccessories, type Accessories } from "../../shared/accessories";
import { RemoveButton } from "../parts";
import { useData } from "../ui";
import { useBrewVocab } from "./Advice";

/** What a brew on this brewer starts with (`startAccessories`, over your own brews). */
export function useAccessoryStart(plan: Accessories | undefined, brewerId: string | null): { used: Accessories; ready: boolean } {
  const { brews, gear, loaded } = useData();
  return { ready: loaded, used: startAccessories({ plan, brewerId, gear, brews: brews.filter((b) => b.mine !== false) }) };
}

/** Nothing until you have an accessory to pick (or one is already recorded). */
export function AccessoryFields({ idPrefix, value, onChange }: { idPrefix: string; value: Accessories; onChange: (v: Accessories) => void }) {
  const { gear } = useData(), vocab = useBrewVocab(), box = useRef<HTMLDivElement>(null), add = useRef<HTMLButtonElement>(null);
  const rows = value ?? [], all = usableAccessories(gear, vocab), left = offered(all).filter((g) => !rows.some((x) => x.id === g.id));
  if (!vocab || (!rows.length && !left.length)) return null;
  const save = (l: NonNullable<Accessories>) => onChange(l.length ? l : null);
  return (
    <div className="group" data-testid={`${idPrefix}-accessories`}>
      <div className="field list-fields" role="group" aria-labelledby={`${idPrefix}-accessories-label`} ref={box}>
        <span className="label" id={`${idPrefix}-accessories-label`}>Accessories</span>
        {rows.map((x, i) => {
          // Its own, and what no other row has; a deleted piece (or a puck prep tool someone's assistant put here) keeps its name.
          const options = offered(all, x.id).filter((g) => g.id === x.id || !rows.some((y) => y.id === g.id)), kept = x.name !== "" && !options.some((g) => g.id === x.id);
          return (
            <div key={x.id ?? `${i}-${x.name}`} className="list-line fit-line">
              <select aria-label={`Accessory ${i + 1}`} value={kept ? "kept" : x.id ?? ""} onChange={(e) => { const g = options.find((o) => o.id === e.target.value); if (g) save(rows.map((y, j) => (j === i ? { id: g.id, name: g.name } : y))); }}>
                {!x.name && <option value="">Choose…</option>}
                {kept && <option value="kept">{x.name}</option>}
                {accessoryGroups(options, vocab.accessories ?? []).map((g) => <optgroup key={g.title} label={g.title}>{g.items.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</optgroup>)}
              </select>
              <RemoveButton label={`Remove ${x.name || `accessory ${i + 1}`}`} onClick={() => { save(rows.filter((_, j) => j !== i)); requestAnimationFrame(() => add.current?.focus()); }} />
            </div>
          );
        })}
        {left.length > 0 && rows.length < MAX_ACCESSORIES && rows.every((x) => x.name) && <button type="button" className="small-btn" ref={add} data-testid={`${idPrefix}-accessories-add`}
          onClick={() => { save([...rows, { id: null, name: "" }]); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".list-line:last-of-type select")?.focus()); }}>+ Add {rows.length ? "another" : "an accessory"}</button>}
      </div>
    </div>
  );
}
/** One a line, so a long name isn't split from its own. */
export const AccessoryLines = ({ used }: { used: Accessories }) => <span className="prep-lines">{accessoryNames(used).map((name) => <span key={name}>{name}</span>)}</span>;
/** As saved: rows not picked left out. */
export const accessoriesPayload = (v: Accessories): Accessories => readAccessories(v);
