// When a grinder, brewer, accessory or filter was bought, for how much, and (not filters) whether it's still used: the same fields in every editor,
// the same lines on every card, and the folded list of what's no longer used (src/shared/gear.ts).
import type { Gear } from "../api";
import { Field, fmtDate, PriceInput, Switch, useData, useMoney, DateInput } from "../ui";
import { inUse } from "../../shared/gear";
import { dayKey } from "../../shared/insights";

export interface Owned { acquiredDate: string; price: number | null; retiredDate: string }
type Source = { acquiredDate?: string | null; price?: number | null; retiredDate?: string | null } | null | undefined;
export const ownedForm = (src: Source): Owned => ({ acquiredDate: src?.acquiredDate ?? "", price: src?.price ?? null, retiredDate: src?.retiredDate ?? "" });
/** What an editor saves of them: only what changed. */
export const ownedBody = (f: Owned, src: Source): Record<string, string | number | null> => {
  const was = ownedForm(src);
  return Object.fromEntries((["acquiredDate", "price", "retiredDate"] as const).filter((k) => f[k] !== was[k]).map((k) => [k, f[k] === "" ? null : f[k]]));
};

export function OwnedFields({ value, onChange, retire = true }: { /** False: no "No longer used" (filters). */ retire?: boolean; value: Owned; onChange: (patch: Partial<Owned>) => void }) {
  const money = useMoney(), { limits } = useData();
  const today = dayKey(new Date());
  return (
    <div className="group" data-testid="gear-owned">
      <Field label="Date acquired" htmlFor="go-acquired"><DateInput id="go-acquired" label="date acquired" max={today} value={value.acquiredDate} onChange={(acquiredDate) => onChange({ acquiredDate })} /></Field>
      <Field label="Price" htmlFor="go-price"><PriceInput currency={money.code} id="go-price" value={value.price} onChange={(price) => onChange({ price })} min={limits?.price.min} max={limits?.price.max} /></Field>
      {retire && <><Field label="No longer used" htmlFor="go-retired" info="Keeps it on your past recipes and brews, but it isn't offered for new ones and has no care reminders.">
        <Switch id="go-retired" checked={Boolean(value.retiredDate)} onChange={(on) => onChange({ retiredDate: on ? today : "" })} />
      </Field>
      {value.retiredDate && <Field label="Since" htmlFor="go-retired-on"><DateInput always id="go-retired-on" max={today} value={value.retiredDate} onChange={(v) => v && onChange({ retiredDate: v })} /></Field>}</>}
    </div>
  );
}

/** A card's lines about it, as label and value. */
export function useOwnedRows() {
  const money = useMoney();
  return (g: Source & object): [string, string][] => [
    ...(g.acquiredDate ? [["Acquired", fmtDate(g.acquiredDate)] as [string, string]] : []),
    ...(g.price != null ? [["Price", money.fmt(g.price)] as [string, string]] : []),
    ...(g.retiredDate ? [["No longer used", `since ${fmtDate(g.retiredDate)}`] as [string, string]] : []),
  ];
}

/** The cards of what's still used, then the rest folded away. */
export function UsedThenRetired({ items, children }: { items: Gear[]; children: (used: Gear[]) => React.ReactNode }) {
  const used = items.filter(inUse), retired = items.filter((g) => !inUse(g));
  return <>
    {children(used)}
    {retired.length > 0 && <details className="retired-gear" data-testid="gear-retired" open={!used.length || undefined}><summary>No longer used <span className="muted">{retired.length}</span></summary>{children(retired)}</details>}
  </>;
}
