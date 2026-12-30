// Use coffee: grams taken from a bag without a brew. The bag's own menu and the Brew Log's + share how it's saved.
import { useRef, useState } from "react";
import { api, opId, type Bag, type CoffeeUse } from "../api";
import { localDateTime, storageTimestamp } from "../when";
import { useDelete } from "./useDelete";
import { Field, FullScreen, UnitInput, ErrorBox, WhenFields, confirmDiscard, useData } from "../ui";

/** Takes grams from a bag. A retry after a lost answer sends the same id, so it's never taken twice. */
export function useTakeCoffee() {
  const { reload, toast } = useData();
  const op = useRef<{ key: string; id: string } | null>(null);
  return async (bag: Pick<Bag, "id" | "name">, grams: number, /** When not now. */ usedAt?: string) => {
    const key = `${bag.id}:${grams}:${usedAt ?? ""}`;
    if (op.current?.key !== key) op.current = { key, id: opId() };
    const after = await api.post<Bag>(`/api/inventory/${bag.id}/use`, { grams, opId: op.current.id, ...(usedAt ? { usedAt } : {}) });
    op.current = null;
    await reload(["bags"]).catch(() => {});
    const left = after.remainingG ?? 0;
    toast(`Used ${grams} g of ${bag.name} · ${left > 0 ? `${left} g left` : "none left — mark it finished when it's empty"}`);
  };
}

/** From the Brew Log's +: which coffee, how much and when. `copy` = another use to start from (Duplicate), dated now. */
export function UseCoffeeDialog({ copy, onClose, onSaved }: { copy?: CoffeeUse; onClose: () => void; onSaved?: () => void }) {
  const { bags, limits } = useData();
  const take = useTakeCoffee();
  // Open bags first; one without a size has nothing to take from.
  const usable = bags.filter((b) => b.status !== "finished" && b.amountG != null).sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || a.name.localeCompare(b.name));
  const open = usable.filter((b) => b.status === "open"), only = open.length === 1 ? open[0].id : usable.length === 1 ? usable[0].id : null;
  const start = copy ? usable.find((b) => b.id === copy.inventoryId)?.id ?? null : only, [now] = useState(() => localDateTime(new Date().toISOString()));
  const [bagId, setBagId] = useState<number | null>(start), [grams, setGrams] = useState<number | null>(copy?.grams ?? null), [when, setWhen] = useState(now);
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const bag = usable.find((b) => b.id === bagId);
  const close = () => { if (!busy && confirmDiscard(bagId !== start || grams !== (copy?.grams ?? null) || when !== now)) onClose(); };
  const save = async () => {
    const usedAt = when === now ? undefined : storageTimestamp(when);
    if (!bag) return setError("Choose a coffee.");
    if (!grams) return setError("Enter how much you used.");
    if (usedAt === "") return setError("Enter a valid date and time.");
    setError(null); setBusy(true);
    try { await take(bag, grams, usedAt); onSaved?.(); onClose(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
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
        <WhenFields label="Date" id="uc-when" value={when} max={now} onChange={setWhen} />
      </div>}
      {usable.length > 0 && <p className="hint">For coffee used without logging a brew.</p>}
      <ErrorBox error={error} />
    </div>
  </FullScreen>;
}

/** One use, from its entry in the Brew Log: how much and when. What's left in the bag follows. */
export function EditUseDialog({ use, name, onClose, onSaved }: { use: CoffeeUse; name: string; onClose: () => void; onSaved: () => void }) {
  const { limits, reload, toast } = useData(), del = useDelete(), was = localDateTime(use.usedAt);
  const [grams, setGrams] = useState<number | null>(use.grams), [when, setWhen] = useState(was);
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const close = () => { if (!busy && confirmDiscard(grams !== use.grams || when !== was)) onClose(); };
  const save = async () => {
    const usedAt = when === was ? use.usedAt : storageTimestamp(when);
    if (!grams) return setError("Enter how much you used.");
    if (!usedAt) return setError("Enter a valid date and time.");
    setError(null); setBusy(true);
    try { await api.put(`/api/coffee-uses/${use.id}`, { grams, usedAt }); await reload(["bags"]).catch(() => {}); toast("Use saved"); onSaved(); onClose(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return <FullScreen title="Edit use" onClose={close}
    footer={<div className="row"><button className="danger" disabled={busy} onClick={() => void del.use(use).then((gone) => { if (gone) { onSaved(); onClose(); } })}>Delete</button><button disabled={busy} onClick={close}>Cancel</button><button className="primary grow" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button></div>}>
    <div className="stack grouped" data-testid="edit-use">
      <div className="group">
        <div className="field static-row"><span className="label">Coffee</span><span className="muted">{name}</span></div>
        <Field label="Amount" htmlFor="eu-grams"><UnitInput unit="g" id="eu-grams" value={grams} onChange={setGrams} min={0.1} max={limits?.amountG.max} decimals={1} /></Field>
        <WhenFields label="Date" id="eu-when" value={when} max={localDateTime(new Date().toISOString())} onChange={setWhen} />
      </div>
      <ErrorBox error={error} />
    </div>
  </FullScreen>;
}
