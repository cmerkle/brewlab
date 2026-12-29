// A filter's ⋯ menu: adding a pack to one you count, and setting it on brews logged before filters were recorded.
import { useRef, useState } from "react";
import { api, opId, type CoffeeFilter, type Gear } from "../api";
import { ErrorBox, Field, FullScreen, NumInput, useData, useDiscardGuard, DateInput, PriceInput, useMoney } from "../ui";
import { filterField, filterFitsBrewer, leftWords } from "../../shared/coffeefilter";
import { localDay } from "../../shared/filters";
import { METHODS, METHOD_LABELS, type Method } from "../../shared/grind";
import { useBrewVocab } from "./Advice";
import { withFilter } from "./Filters";

const brewsWord = (n: number) => `${n} brew${n === 1 ? "" : "s"}`;

/** Another pack: what it cost counts as spending on its day, and a counted filter gets that many more (the count itself is in the filter's editor). */
export function AddPack({ filter: f, onClose }: { filter: CoffeeFilter; onClose: () => void }) {
  const { setFilters, reload, toast, limits } = useData();
  const money = useMoney(), today = localDay(new Date().toISOString()), counted = f.left != null;
  const [n, setN] = useState<number | null>(f.packSize);
  const [price, setPrice] = useState<number | null>(f.packs?.at(-1)?.price ?? f.price ?? null);
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = useDiscardGuard({ n, price, date }, onClose);
  // The same pack sent again (the reply was lost) is added once.
  const op = useRef<{ what: string; id: string } | null>(null);
  const save = async () => {
    if (busy) return;
    if (!counted && price == null) { setError("Enter what it cost."); document.getElementById("fc-price")?.focus(); return; }
    if (counted && n == null) { setError("Enter how many."); document.getElementById("fc-count")?.focus(); return; }
    setBusy(true); setError(null);
    const what = JSON.stringify([n, price, date]);
    if (op.current?.what !== what) op.current = { what, id: opId() };
    try {
      const saved = await api.put<CoffeeFilter>(`/api/filters/${f.id}/stock`, { ...(counted ? { add: n, left: f.left } : {}), price, date, opId: op.current.id });
      setFilters((x) => withFilter(x, saved));
      toast(counted ? `${n} added: ${leftWords(saved.left ?? 0).toLowerCase()}` : "Pack added");
      onClose();
    } catch (e: any) {
      setError(e.message);
      // The count may have moved: show what it is now.
      if (e.status === 409) await reload(["filters"]).catch(() => {});
    } finally { setBusy(false); }
  };
  return (
    <FullScreen title="Add a pack" onClose={close}
      footer={<div className="row"><button onClick={close}>Cancel</button><button className="primary grow" disabled={busy} onClick={save}>Add</button></div>}>
      <div className="stack form grouped" data-testid="filter-pack-form">
        <div className="group">
          <div className="field static-row"><span className="label">Filter</span><span className="muted">{f.name}</span></div>
          {counted && <><div className="field static-row"><span className="label">Left now</span><span className="muted" data-testid="fc-left">{leftWords(f.left ?? 0)}</span></div>
          <Field label="Filters in the pack" htmlFor="fc-count"><NumInput id="fc-count" value={n} onChange={(x) => { setN(x); setError(null); }} min={1} max={100000} decimals={0} /></Field></>}
        </div>
        <div className="group">
          <Field label="Date acquired" htmlFor="fc-date"><DateInput always id="fc-date" max={today} value={date} onChange={(v) => v && setDate(v)} /></Field>
          <Field label="Price" htmlFor="fc-price"><PriceInput currency={money.code} id="fc-price" value={price} onChange={(x) => { setPrice(x); setError(null); }} min={limits?.price.min} max={limits?.price.max} /></Field>
        </div>
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}

/** How many of the brews are listed before "and N more". */
const PAST_SHOWN = 5;
/** Set a filter on your own past brews that have none recorded: choose which, see how many, and undo it if it was wrong. */
export function PastBrews({ filter: f, onClose }: { filter: CoffeeFilter; onClose: () => void }) {
  const { brews, gear, reload } = useData();
  const vocab = useBrewVocab();
  const open = brews.filter((b) => b.mine !== false && b.filters == null && b.brewerId && filterField(b.method, null, vocab) !== "hidden");
  const brewers = gear.filter((g) => open.some((b) => b.brewerId === g.id));
  // Starts with the brewer it fits that has the most brews it could have made.
  const could = (g: Gear) => open.filter((x) => x.brewerId === g.id && filterFitsBrewer(f.fits, g, x.method as Method | null) !== false).length;
  const best = [...brewers].filter((g) => filterFitsBrewer(f.fits, g) === true).sort((a, b) => could(b) - could(a))[0];
  const [picked, setPicked] = useState<string | null>(null);
  const brewer = gear.find((g) => g.id === (picked ?? best?.id)) ?? null;
  const here = open.filter((b) => b.brewerId === brewer?.id);
  // A machine with two baskets: only the brews in the one it goes in, also when there are none.
  const its = brewer?.filterFits?.find((x) => f.fits.includes(x.fit) && x.methods?.length)?.methods ?? [];
  const methods = METHODS.filter((m) => here.some((b) => b.method === m) || its.includes(m));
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
              <Field label="From" htmlFor="pb-from"><DateInput id="pb-from" label="the first day" value={from} max={to || undefined} onChange={setFrom} /></Field>
              <Field label="To" htmlFor="pb-to"><DateInput id="pb-to" label="the last day" value={to} min={from || undefined} onChange={setTo} /></Field>
            </div>
            <p className="hint" role="status" data-testid="past-match">{!brewer ? "Choose the brewer you used it on." : match.length
              ? `${brewsWord(match.length)} without a filter, ${times.length > 1 && day(times[0]) !== day(times.at(-1)!) ? `${day(times[0])} to ${day(times.at(-1)!)}` : day(times[0])}.` : "No brews without a filter here."} Brews that already have one aren't changed.</p>
            {match.length > 0 && <div className="group" data-testid="past-list">
              {[...match].sort((a, b) => b.brewedAt.localeCompare(a.brewedAt)).slice(0, PAST_SHOWN).map((b) => <div className="item-row" key={b.id}>
                <span>{b.recipeName ?? b.coffee ?? "Brew"}<span className="muted small block">{[b.recipeName && b.coffee, methods.length > 1 && b.method ? METHOD_LABELS[b.method as Method] : null, `${b.waterG} g water`].filter(Boolean).join(" · ")}</span></span>
                <span className="muted small">{day(b.brewedAt)}</span>
              </div>)}
              {match.length > PAST_SHOWN && <p className="muted small">and {match.length - PAST_SHOWN} more</p>}
            </div>}
          </>}
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
