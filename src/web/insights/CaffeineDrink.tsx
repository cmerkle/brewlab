// Caffeine from something you didn't brew (a café's drink, a tea): what it was, how much and when. Counts toward the day's caffeine only.
import { useEffect, useMemo, useState } from "react";
import { MAX_DRINK_MG } from "../../shared/caffeine";
import { api, type CaffeineDrink } from "../api";
import { asSuggestions, confirmDiscard, ErrorBox, Field, FullScreen, ListTextInput, UnitInput, useData, WhenFields } from "../ui";
import { useDelete } from "../brew/useDelete";
import { useKeepForReload, type Keep } from "../reopen";
import { useOp, type Op } from "../useOp";
import { localDateTime, storageTimestamp } from "../when";

/** Added from the Brew Log's +, changed from its entry there or a day's list in Insights. A name used before brings its mg (`past`: your own entries, newest first; read here when not given). */
export function CaffeineDrinkDialog({ drink = null, copy = null, past: given, keep, typed: was, onClose, onSaved }: { drink?: CaffeineDrink | null; /** Another one to start from (Duplicate), dated now. */ copy?: CaffeineDrink | null; past?: CaffeineDrink[]; /** Through a page reload. */ keep?: Keep; typed?: { name: string; mg: number | null; when: string; now: string; typed: boolean; op: Op | null }; onClose: () => void; onSaved?: () => void }) {
  const { toast } = useData(), del = useDelete(), from = drink ?? copy;
  const [read, setRead] = useState<CaffeineDrink[]>([]), past = given ?? read;
  useEffect(() => { if (!given) api.get<CaffeineDrink[]>("/api/caffeine-drinks").then(setRead, () => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [now] = useState(() => was?.now ?? localDateTime(new Date().toISOString())), op = useOp(was?.op);
  const [name, setName] = useState(was?.name ?? from?.name ?? ""), [mg, setMg] = useState<number | null>(was ? was.mg : from?.mg ?? null), [when, setWhen] = useState(was?.when ?? (drink ? localDateTime(drink.drankAt) : now));
  const [typed, setTyped] = useState(was?.typed ?? from != null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useKeepForReload(keep?.kind ?? null, keep?.id ?? null, { ...keep?.state, typed: { name, mg, when, now, typed, op: op.now } });
  const run = async (what: () => Promise<unknown>, done: string) => {
    setError(null); setBusy(true);
    try { await what(); op.done(); toast(done); onSaved?.(); onClose(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const close = () => { if (!busy && confirmDiscard(name !== (from?.name ?? "") || mg !== (from?.mg ?? null) || when !== (drink ? localDateTime(drink.drankAt) : now))) onClose(); };
  const save = () => {
    const drankAt = drink && when === localDateTime(drink.drankAt) ? drink.drankAt : storageTimestamp(when);
    if (!name.trim()) return setError("Say what you had.");
    if (!mg) return setError("Enter how much caffeine it had.");
    if (!drankAt) return setError("Enter a valid date and time.");
    const body = { name, mg, drankAt };
    void run(() => (drink ? api.put(`/api/caffeine-drinks/${drink.id}`, body) : api.post("/api/caffeine-drinks", { ...body, opId: op.idFor(JSON.stringify(body)) })), "Caffeine saved");
  };
  const names = useMemo(() => asSuggestions([...new Map(past.map((x) => [x.name.toLowerCase(), x.name])).values()]), [past]);
  return <FullScreen title={drink ? "Edit caffeine" : "Add caffeine"} onClose={close}
    footer={<div className="row">
      {drink && <button className="danger" disabled={busy} onClick={() => void del.drink(drink).then((gone) => { if (gone) { onSaved?.(); onClose(); } })}>Delete</button>}
      <button disabled={busy} onClick={close}>Cancel</button>
      <button className="primary grow" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
    </div>}>
    <div className="stack grouped" data-testid="caffeine-drink">
      <div className="group">
        <Field label="Drink" htmlFor="cd-name"><ListTextInput single id="cd-name" value={name} suggestions={names} maxLength={100} placeholder="e.g. Café latte"
          onChange={(v) => { setName(v); const same = past.find((x) => x.name.toLowerCase() === v.trim().toLowerCase()); if (!typed) setMg(same?.mg ?? null); }} /></Field>
        <Field label="Caffeine" htmlFor="cd-mg"><UnitInput unit="mg" id="cd-mg" value={mg} onChange={(n) => { setTyped(n != null); setMg(n); }} min={1} max={MAX_DRINK_MG} decimals={0} /></Field>
        <WhenFields label="Date" id="cd-when" value={when} max={now} onChange={setWhen} />
      </div>
      <p className="hint">Counts toward your daily caffeine only, not your brews or coffee used.</p>
      <ErrorBox error={error} />
    </div>
  </FullScreen>;
}
