// Use coffee: grams taken from a bag without a brew. The bag's own menu and the Brew Log's + share how it's saved.
import { useRef, useState } from "react";
import { api, opId, type Bag } from "../api";
import { Field, FullScreen, UnitInput, ErrorBox, confirmDiscard, useData } from "../ui";

/** Takes grams from a bag. A retry after a lost answer sends the same id, so it's never taken twice. */
export function useTakeCoffee() {
  const { reload, toast } = useData();
  const op = useRef<{ key: string; id: string } | null>(null);
  return async (bag: Pick<Bag, "id" | "name">, grams: number) => {
    const key = `${bag.id}:${grams}`;
    if (op.current?.key !== key) op.current = { key, id: opId() };
    const after = await api.post<Bag>(`/api/inventory/${bag.id}/use`, { grams, opId: op.current.id });
    op.current = null;
    await reload(["bags"]).catch(() => {});
    const left = after.remainingG ?? 0;
    toast(`Used ${grams} g of ${bag.name} · ${left > 0 ? `${left} g left` : "none left — mark it finished when it's empty"}`);
  };
}

/** From the Brew Log's +: which coffee, then how much. */
export function UseCoffeeDialog({ onClose }: { onClose: () => void }) {
  const { bags, limits } = useData();
  const take = useTakeCoffee();
  // Open bags first; one without a size has nothing to take from.
  const usable = bags.filter((b) => b.status !== "finished" && b.amountG != null).sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || a.name.localeCompare(b.name));
  const open = usable.filter((b) => b.status === "open"), only = open.length === 1 ? open[0].id : usable.length === 1 ? usable[0].id : null;
  const [bagId, setBagId] = useState<number | null>(only), [grams, setGrams] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const bag = usable.find((b) => b.id === bagId);
  const close = () => { if (!busy && confirmDiscard(bagId !== only || grams != null)) onClose(); };
  const save = async () => {
    if (!bag) return setError("Choose a coffee.");
    if (!grams) return setError("Enter how much you used.");
    setError(null); setBusy(true);
    try { await take(bag, grams); onClose(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return <FullScreen title="Use coffee" onClose={close}
    footer={<div className="row"><button disabled={busy} onClick={close}>Cancel</button>{usable.length > 0 && <button className="primary grow" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>}</div>}>
    <div className="stack grouped" data-testid="use-coffee">
      {!usable.length ? <p className="muted">No coffee in your Stash with a bag size to take it from.</p> : <div className="group">
        <Field label="Coffee" htmlFor="uc-bag"><select id="uc-bag" value={bagId ?? ""} onChange={(e) => setBagId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Choose…</option>
          {usable.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select></Field>
        <Field label="Amount" htmlFor="uc-grams" hint={bag?.remainingG != null ? `${bag.remainingG} g left` : undefined}><UnitInput unit="g" id="uc-grams" value={grams} onChange={setGrams} min={0.1} max={limits?.amountG.max} decimals={1} /></Field>
      </div>}
      {usable.length > 0 && <p className="hint">For coffee used without logging a brew.</p>}
      <ErrorBox error={error} />
    </div>
  </FullScreen>;
}
