// A filter's ⋯ menu: how many are left, and setting it on brews logged before filters were recorded.
import { useState } from "react";
import { api, type CoffeeFilter } from "../api";
import { ErrorBox, Field, FullScreen, NumInput, useData, useDiscardGuard } from "../ui";
import { filterField, filterFitsBrewer, leftWords } from "../../shared/coffeefilter";
import { localDay } from "../../shared/filters";
import { METHODS, METHOD_LABELS, type Method } from "../../shared/grind";
import { useBrewVocab } from "./Advice";
import { withFilter } from "./Filters";

const brewsWord = (n: number) => `${n} brew${n === 1 ? "" : "s"}`;

/** Start or correct the count, or (`add`) add a pack to it. */
export function FilterCount({ filter: f, add, onClose }: { filter: CoffeeFilter; add: boolean; onClose: () => void }) {
  const { setFilters, reload, toast } = useData();
  const counted = f.left != null;
  const [n, setN] = useState<number | null>(add ? f.packSize : counted ? Math.max(0, f.left!) : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = useDiscardGuard(n, onClose);
  const send = async (body: object, said: (x: CoffeeFilter) => string) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const saved = await api.put<CoffeeFilter>(`/api/filters/${f.id}/stock`, body);
      setFilters((x) => withFilter(x, saved));
      toast(said(saved));
      onClose();
    } catch (e: any) {
      setError(e.message);
      // The count may have moved: show what it is now.
      if (e.status === 409) await reload(["filters"]).catch(() => {});
    } finally { setBusy(false); }
  };
  const save = () => {
    if (n == null) { setError("Enter how many."); document.getElementById("fc-count")?.focus(); return; }
    return add ? send({ add: n, left: f.left }, (x) => `${n} added: ${leftWords(x.left ?? 0).toLowerCase()}`) : send({ count: n }, (x) => `${f.name}: ${leftWords(x.left ?? 0).toLowerCase()}`);
  };
  return (
    <FullScreen title={add ? "Add a pack" : counted ? "Correct the count" : "Count what's left"} onClose={close}
      footer={<div className="row"><button onClick={close}>Cancel</button><button className="primary grow" disabled={busy} onClick={save}>{add ? "Add" : "Save"}</button></div>}>
      <div className="stack form grouped" data-testid="filter-count-form">
        <div className="group">
          <div className="field static-row"><span className="label">Filter</span><span className="muted">{f.name}</span></div>
          {counted && <div className="field static-row"><span className="label">Left now</span><span className="muted" data-testid="fc-left">{leftWords(f.left!)}</span></div>}
          <Field label={add ? "Filters in the pack" : "How many you have"} htmlFor="fc-count"><NumInput id="fc-count" value={n} onChange={(x) => { setN(x); setError(null); }} min={add ? 1 : 0} max={100000} decimals={0} /></Field>
        </div>
        {!add && !counted && f.packSize != null && n !== f.packSize && <button type="button" className="link" data-testid="fc-full" onClick={() => { setN(f.packSize); setError(null); }}>A full pack ({f.packSize})</button>}
        {!add && <p className="hint">Brews you log from now on are taken off this number.</p>}
        {!add && counted && <button type="button" className="link" data-testid="fc-stop" disabled={busy} onClick={() => send({ count: null }, () => `${f.name} isn't counted any more`)}>Stop counting</button>}
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}

/** Set a filter on your own past brews that have none recorded: choose which, see how many, and undo it if it was wrong. */
export function PastBrews({ filter: f, onClose }: { filter: CoffeeFilter; onClose: () => void }) {
  const { brews, gear, reload } = useData();
  const vocab = useBrewVocab();
  const open = brews.filter((b) => b.mine !== false && b.filters == null && b.brewerId && filterField(b.method, null, vocab) !== "hidden");
  const brewers = gear.filter((g) => open.some((b) => b.brewerId === g.id));
  // Starts with the brewer it fits that has the most brews without a filter.
  const best = [...brewers].filter((g) => filterFitsBrewer(f.fits, g) === true).sort((a, b) => open.filter((x) => x.brewerId === b.id).length - open.filter((x) => x.brewerId === a.id).length)[0];
  const [picked, setPicked] = useState<string | null>(null);
  const brewer = gear.find((g) => g.id === (picked ?? best?.id)) ?? null;
  const here = open.filter((b) => b.brewerId === brewer?.id);
  const methods = METHODS.filter((m) => here.some((b) => b.method === m));
  // A machine with two baskets: only the brews in the one it goes in.
  const suits = brewer ? methods.filter((m) => filterFitsBrewer(f.fits, brewer, m) === true) : [];
  const [chosen, setChosen] = useState<Method | "" | null>(null);
  const method = chosen ?? (suits.length === 1 && methods.length > 1 ? suits[0] : "");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const match = here.filter((b) => { const d = localDay(b.brewedAt); return (!method || b.method === method) && (!from || d >= from) && (!to || d <= to); });
  const [done, setDone] = useState<number[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (ids: number[], undo: boolean) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ ids: number[] }>(`/api/filters/${f.id}/past-brews`, { ids, undo });
      setDone(undo ? null : r.ids);
      await reload(["brews"]).catch(() => {});
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const times = match.map((b) => b.brewedAt).sort();
  return (
    <FullScreen title="Set on past brews" onClose={onClose}
      footer={done ? <div className="row"><button disabled={busy} onClick={() => send(done, true)}>Undo</button><button className="primary grow" onClick={onClose}>Done</button></div>
        : <div className="row"><button onClick={onClose}>Cancel</button><button className="primary grow" disabled={busy || !match.length} onClick={() => send(match.map((b) => b.id), false)}>{match.length ? `Set on ${brewsWord(match.length)}` : "No brews to set"}</button></div>}>
      <div className="stack form grouped" data-testid="past-brews">
        {done ? <p role="status" data-testid="past-done">{f.name} is now on {brewsWord(done.length)}.</p>
          : !open.length ? <p className="muted">Every brew of yours already says which filter it used.</p> : <>
            <div className="group">
              <div className="field static-row"><span className="label">Filter</span><span className="muted">{f.name}</span></div>
              <Field label="Brewer" htmlFor="pb-brewer"><select id="pb-brewer" value={brewer?.id ?? ""} onChange={(e) => { setPicked(e.target.value); setChosen(null); }}>
                {!brewer && <option value="">Choose a brewer…</option>}{brewers.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
              {methods.length > 1 && <Field label="Grind category" htmlFor="pb-method"><select id="pb-method" value={method} onChange={(e) => setChosen(e.target.value as Method | "")}>
                <option value="">Any</option>{methods.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}</select></Field>}
              <Field label="From" htmlFor="pb-from"><input id="pb-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To" htmlFor="pb-to"><input id="pb-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
            </div>
            <p className="hint" role="status" data-testid="past-match">{!brewer ? "Choose the brewer you used it on." : match.length
              ? `${brewsWord(match.length)} without a filter, ${times.length > 1 && day(times[0]) !== day(times.at(-1)!) ? `${day(times[0])} to ${day(times.at(-1)!)}` : day(times[0])}.` : "No brews without a filter here."} Brews that already have one aren't changed.</p>
          </>}
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
