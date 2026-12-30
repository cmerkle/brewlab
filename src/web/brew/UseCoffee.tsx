// Use coffee: grams taken from a bag without a brew. One form, from the Brew Log's + and a bag alike.
import { useEffect, useState } from "react";
import { api, type Bag, type CoffeeUse } from "../api";
import { useKeepForReload, type Keep } from "../reopen";
import { useOp, type Op } from "../useOp";
import { localDateTime, storageTimestamp } from "../when";
import { useDelete } from "./useDelete";
import { Field, FullScreen, UnitInput, ErrorBox, WhenFields, confirmDiscard, useData } from "../ui";

type Typed = { bagId?: number | null; grams: number | null; when: string; now: string; op?: Op | null };
/** `only` = from this bag's own menu. `copy` = another use to start from (Duplicate), dated now. `keep` + `typed`: through a page reload. */
export function UseCoffeeDialog({ only, copy, keep, typed, onClose, onSaved }: { only?: Bag; copy?: CoffeeUse; keep?: Keep; typed?: Typed; onClose: () => void; onSaved?: () => void }) {
  const { bags, limits, reload, toast } = useData();
  const op = useOp(typed?.op);
  // Open bags first; one without a size has nothing to take from.
  const usable = only ? [only] : bags.filter((b) => b.status !== "finished" && b.amountG != null).sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || a.name.localeCompare(b.name));
  const open = usable.filter((b) => b.status === "open"), sole = open.length === 1 ? open[0].id : usable.length === 1 ? usable[0].id : null;
  const start = only?.id ?? (copy ? usable.find((b) => b.id === copy.inventoryId)?.id ?? null : sole), [now] = useState(() => typed?.now ?? localDateTime(new Date().toISOString()));
  const [bagId, setBagId] = useState<number | null>(typed?.bagId !== undefined ? typed.bagId : start), [grams, setGrams] = useState<number | null>(typed ? typed.grams : copy?.grams ?? null), [when, setWhen] = useState(typed?.when ?? now);
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const bag = usable.find((b) => b.id === bagId), left = bag?.remainingG;
  useKeepForReload(keep?.kind ?? null, keep?.id ?? null, { ...keep?.state, typed: { bagId, grams, when, now, op: op.now } });
  // From a bag there's only the amount to say.
  useEffect(() => { if (only) requestAnimationFrame(() => document.getElementById("uc-grams")?.focus()); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A copy of a use whose bag is finished or gone starts without one: say why.
  const gone = copy && start == null && !bag ? bags.find((b) => b.id === copy.inventoryId) : undefined;
  const why = copy && start == null && !bag ? `${gone?.name ?? copy.coffee ?? "Its coffee"} is ${gone ? "finished" : "no longer in your Stash"}.` : undefined;
  // Above the card, so its rows stay even (owner, 2026-12-30); always there, so nothing jumps when a coffee is picked.
  const note = why ?? (left == null ? "Choose a coffee to see what's left." : left <= 0 ? "None left in the bag" : `${left} g left in the bag`);
  const close = () => { if (!busy && confirmDiscard(bagId !== start || grams !== (copy?.grams ?? null) || when !== now)) onClose(); };
  const save = async () => {
    const usedAt = when === now ? undefined : storageTimestamp(when);
    if (!bag) return setError("Choose a coffee.");
    if (!grams) return setError("Enter how much you used.");
    if (usedAt === "") return setError("Enter a valid date and time.");
    setError(null); setBusy(true);
    try {
      const after = await api.post<Bag>(`/api/inventory/${bag.id}/use`, { grams, opId: op.idFor(`${bag.id}:${grams}:${usedAt ?? ""}`), ...(usedAt ? { usedAt } : {}) });
      op.done();
      await reload(["bags"]).catch(() => {});
      toast(`Used ${grams} g of ${bag.name} · ${(after.remainingG ?? 0) > 0 ? `${after.remainingG} g left` : "none left"}`);
      onSaved?.(); onClose();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return <FullScreen title="Use coffee" onClose={close}
    footer={<div className="row"><button disabled={busy} onClick={close}>Cancel</button>{usable.length > 0 && <button className="primary grow" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>}</div>}>
    <form className="stack grouped" data-testid="use-coffee" onSubmit={(e) => { e.preventDefault(); if (!busy) void save(); }}>
      {!usable.length ? <p className="muted">No coffee in your Stash with a bag size to take it from.</p> : <><p className="muted" role="status" data-testid="uc-left">{note}</p><div className="group">
        {only ? <div className="field static-row"><span className="label">Coffee</span><span className="muted">{only.name}</span></div>
          : <Field label="Coffee" htmlFor="uc-bag"><select id="uc-bag" value={bagId ?? ""} onChange={(e) => setBagId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Choose…</option>
            {usable.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select></Field>}
        <Field label="Amount" htmlFor="uc-grams"><UnitInput unit="g" id="uc-grams" value={grams} onChange={setGrams} min={0.1} max={limits?.amountG.max} decimals={1} /></Field>
        <WhenFields label="Date" id="uc-when" value={when} max={now} onChange={setWhen} />
      </div></>}
      {usable.length > 0 && <p className="hint" role="status">{bag?.roastDate && when && when.slice(0, 10) < bag.roastDate ? "That's before this coffee was roasted." : "For coffee used without logging a brew."}</p>}
      <ErrorBox error={error} />
      <button type="submit" hidden />
    </form>
  </FullScreen>;
}

/** One use, from its entry in the Brew Log or its bag's usage history: how much and when. What's left in the bag follows. */
export function EditUseDialog({ use, name, keep, typed, onClose, onSaved }: { use: CoffeeUse; name: string; keep?: Keep; typed?: Typed; onClose: () => void; onSaved: () => void }) {
  const { limits, reload, toast } = useData(), del = useDelete(), was = localDateTime(use.usedAt);
  const [grams, setGrams] = useState<number | null>(typed ? typed.grams : use.grams), [when, setWhen] = useState(typed?.when ?? was);
  useKeepForReload(keep?.kind ?? null, keep?.id ?? null, { ...keep?.state, typed: { grams, when, now: was } });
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
