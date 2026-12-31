// Sync with your Aiden: the profiles on it that aren't in Brewlab yet (your own, Fellow's Drops and its built-in ones), to add as recipes, and
// recipes that changed on one side or the other. The rules are in src/shared/aidensync.ts; the server reads the Aiden and saves.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type Recipe } from "../api";
import { CardHead, Field, FullScreen, Switch, useData } from "../ui";
import { Seg } from "../parts";
import { basketTemps, BASKETS, type AidenBasket, type AidenProfile } from "../../shared/aiden";
import { aidenChanges, bagForProfile, fellowsOwn, type MachineGroup, type MachineProfile, type SyncState } from "../../shared/aidensync";
import { AidenSendSheet, ConnectFellow, UNREACHED, useAidenBrewers, useFellowAccount, useProfileWords } from "./AidenProfile";

type OnAiden = MachineProfile & { deviceId: string; deviceName: string; recipe: { id: number; name: string } | null; /** The same as a recipe that isn't linked to it yet. */ twin: boolean; state: SyncState | null; /** The recipe's settings now. */ was: AidenProfile | null };
export interface AidenList { profiles: OnAiden[]; gone: { id: number; name: string }[] }
const GROUPS: [MachineGroup, string][] = [["yours", "Yours"], ["drops", "Drops"], ["fellow", "Fellow's"]];

/** What differs, "Ratio: 1:16 → 1:17". */
export function AidenChanges({ from, to }: { from: AidenProfile; to: AidenProfile }) {
  const words = useProfileWords(), list = aidenChanges(from, to);
  return list.length ? <ul className="assistant-changes" data-testid="aiden-changes">{list.map((c) => <li key={c.label}>{c.label}: {words(c.from)} → {words(c.to)}</li>)}</ul> : null;
}

/** Take over what's on the Aiden: the updated recipe, or why it couldn't be. */
export function usePull() {
  const { reload, toast } = useData();
  const [busy, setBusy] = useState(false);
  const pull = async (recipeId: number, there: AidenProfile): Promise<Recipe | string> => {
    setBusy(true);
    try {
      const r = await api.post<Recipe>(`/api/aiden/recipes/${recipeId}/pull`, { expect: there });
      await reload(["recipes"]);
      toast(`Updated “${r.name}” from your Aiden`);
      return r;
    } catch (e: any) { return e instanceof ApiError ? e.message : UNREACHED; }
    finally { setBusy(false); }
  };
  return { pull, busy };
}

/** Brew setup's quiet look at the Aiden: whether a recipe that's on it was changed or removed there. Nothing when it can't be reached. */
export function useOnAidenNow(recipe: Recipe | null, on: boolean): { state: SyncState | "gone" | null; there: AidenProfile | null } {
  const [list, setList] = useState<AidenList | null>(null);
  const id = recipe?.id ?? null, at = recipe?.aidenProfile?.deviceProfileId ?? null;
  useEffect(() => {
    setList(null);
    if (!on || id == null || !at) return;
    let live = true;
    api.get<AidenList>("/api/aiden/profiles").then((l) => { if (live) setList(l); }, () => {});
    return () => { live = false; };
  }, [on, id, at, recipe?.updatedAt]);
  if (!list || id == null || !at) return { state: null, there: null };
  const m = list.profiles.find((p) => p.id === at && p.deviceId === recipe!.aidenProfile!.deviceId);
  return m ? { state: m.state, there: m.profile } : list.gone.some((g) => g.id === id) ? { state: "gone", there: null } : { state: null, there: null };
}

export function AidenSyncSheet({ onClose }: { onClose: () => void }) {
  const { recipes, bags, reload, toast } = useData();
  const brewers = useAidenBrewers(), words = useProfileWords();
  const { account, setAccount, demo, unreached, retry } = useFellowAccount();
  const [list, setList] = useState<AidenList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [basket, setBasket] = useState<AidenBasket>("ss");
  const [brewerId, setBrewerId] = useState("");
  const [linked, setLinked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false), [signingIn, setSigningIn] = useState(false);
  const [sending, setSending] = useState<{ id: number; seen: AidenProfile | null } | null>(null);
  const { pull, busy } = usePull();
  const asked = useRef(0);
  const load = useCallback(async () => {
    const n = ++asked.current;
    setError(null);
    try { const l = await api.get<AidenList>("/api/aiden/profiles?fresh=1"); if (n === asked.current) setList(l); }
    catch (e: any) { if (n === asked.current) setError(e instanceof ApiError ? e.message : UNREACHED); }
  }, []);
  const connected = !!account?.connected;
  useEffect(() => { if (connected) void load(); }, [connected, load]);

  const key = (p: OnAiden) => `${p.deviceId}|${p.id}`;
  const fresh = useMemo(() => (list?.profiles ?? []).filter((p) => !p.recipe || p.twin), [list]);
  const changed = (list?.profiles ?? []).filter((p) => p.state && p.state !== "same"), same = (list?.profiles.length ?? 0) - fresh.length - changed.length;
  const several = new Set(list?.profiles.map((p) => p.deviceId)).size > 1;
  const n = picked.size, hot = fresh.some((p) => picked.has(key(p)) && p.profile && !p.twin);
  const add = async () => {
    setAdding(true); setError(null);
    try {
      const items = fresh.filter((p) => picked.has(key(p))).map((p) => ({ deviceId: p.deviceId, id: p.id, ...(linked.has(key(p)) ? { inventoryId: bagForProfile(p.name, bags)?.id } : {}) }));
      const r = await api.post<{ recipes: Recipe[]; skipped: { name: string; why: string }[] }>("/api/aiden/import", { items, basket, brewerId: brewerId || brewers[0]?.id });
      await reload(["recipes"]);
      if (r.recipes.length) toast(`Added ${r.recipes.length} recipe${r.recipes.length === 1 ? "" : "s"}`);
      if (!r.skipped.length) return onClose();
      setPicked(new Set()); await load();
      setError(r.skipped.map((s) => `${s.name}: ${s.why}`).join(" "));
    } catch (e: any) { setError(e instanceof ApiError ? e.message : UNREACHED); }
    finally { setAdding(false); }
  };
  const take = async (id: number, there: AidenProfile) => { const r = await pull(id, there); await load(); if (typeof r === "string") setError(r); };
  const detail = (p: OnAiden) => p.problem ? `Brewlab can't add it. ${p.problem}`
    : [p.cold ? `1:${p.cold.ratio} · cold brew` : `1:${p.profile!.ratio} · ${words([...new Set(basketTemps(p.profile!, basket))].map((t) => `${t}°C`).join(", "))}`, several ? p.deviceName : null, p.twin ? "links your recipe to it" : null].filter(Boolean).join(" · ");
  // Named after a coffee in the Stash: offered, off until switched on.
  const named = fresh.filter((p) => picked.has(key(p)) && !p.twin).map((p) => ({ p, bag: bagForProfile(p.name, bags) })).filter((x) => x.bag);
  const send = sending == null ? null : recipes.find((r) => r.id === sending.id);

  return (
    <FullScreen title="Sync with Aiden" onClose={onClose}
      footer={demo ? <button className="primary block" onClick={onClose}>Done</button>
        : unreached ? <button className="primary block" onClick={retry}>Try again</button>
        : account && !connected ? <button type="submit" form="as-connect" className="primary block" disabled={signingIn}>{signingIn ? "Connecting…" : "Connect"}</button>
        : error && !list ? <button className="primary block" onClick={() => void load()}>Try again</button>
        : n ? <button className="primary block" data-testid="aiden-sync-add" disabled={adding} onClick={add}>{adding ? "Adding…" : `Add ${n} recipe${n === 1 ? "" : "s"}`}</button>
        : <button className="primary block" onClick={onClose}>Done</button>}>
      <div className="stack form grouped" data-testid="aiden-sync">
        {demo && <p className="note">The demo can't reach Fellow, so there's no Aiden to look at.</p>}
        {unreached && <p className="error" role="alert">{UNREACHED}</p>}
        {account && !connected && <ConnectFellow idPrefix="as" formId="as-connect" onBusy={setSigningIn} onConnected={setAccount} />}
        {error && <p className="error" role="alert" data-testid="aiden-sync-error">{error}</p>}
        {connected && !list && !error && <p className="muted" role="status">Looking at your Aiden…</p>}
        {list && (changed.length > 0 || list.gone.length > 0) && (
          <section className="stack" data-testid="aiden-sync-changed">
            <h2 className="group">Changed</h2>
            {changed.map((p) => (
              <article key={key(p)} className="card stack" data-testid={`aiden-changed-${p.recipe!.id}`}>
                <CardHead level={3} title={p.recipe!.name} sub={p.state === "aiden" ? "Changed on your Aiden" : p.state === "brewlab" ? "Changed in Brewlab" : "Changed on both: in Brewlab → on your Aiden"} />
                {p.was && p.profile && (p.state === "brewlab" ? <AidenChanges from={p.profile} to={p.was} /> : <AidenChanges from={p.was} to={p.profile} />)}
                <div className="row wrap">
                  {p.state !== "brewlab" && <button type="button" disabled={busy} data-testid="aiden-take" onClick={() => void take(p.recipe!.id, p.profile!)}>Update recipe</button>}
                  {p.state !== "aiden" && <button type="button" disabled={busy} data-testid="aiden-give" onClick={() => setSending({ id: p.recipe!.id, seen: p.profile })}>{fellowsOwn(recipes.find((r) => r.id === p.recipe!.id)?.aidenProfile) ? "Add as your own" : "Update Aiden"}</button>}
                </div>
              </article>
            ))}
            {list.gone.map((g) => (
              <article key={g.id} className="card stack" data-testid={`aiden-gone-${g.id}`}>
                <CardHead level={3} title={g.name} sub="Not on your Aiden any more" />
                <div className="row wrap"><button type="button" onClick={() => setSending({ id: g.id, seen: null })}>Send to Aiden</button></div>
              </article>
            ))}
          </section>
        )}
        {GROUPS.map(([g, title]) => {
          const its = fresh.filter((p) => p.group === g);
          return its.length ? (
            <section key={g} className="stack" data-testid={`aiden-group-${g}`}>
              <h2 className="group">{title}</h2>
              <ul className="lib-list">
                {its.map((p) => (
                  <li key={key(p)}>
                    <label className="tpl">
                      <input type="checkbox" checked={picked.has(key(p))} disabled={!!p.problem || adding}
                        onChange={(e) => setPicked((s) => { const x = new Set(s); e.target.checked ? x.add(key(p)) : x.delete(key(p)); return x; })} />
                      <span className="lib-main"><strong>{p.name}</strong><span className="muted small">{detail(p)}</span></span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ) : null;
        })}
        {named.length > 0 && (
          <div className="group" data-testid="aiden-sync-bags">
            {named.map(({ p, bag }) => (
              <Field key={key(p)} label={`Link to ${bag!.name} in your Stash`} htmlFor={`as-bag-${key(p)}`}>
                <Switch id={`as-bag-${key(p)}`} checked={linked.has(key(p))} onChange={(on) => setLinked((s) => { const x = new Set(s); on ? x.add(key(p)) : x.delete(key(p)); return x; })} />
              </Field>
            ))}
          </div>
        )}
        {hot && (
          <div className="group">
            {brewers.length > 1 && (
              <Field label="Brewer" htmlFor="as-brewer">
                <select id="as-brewer" value={brewerId || brewers[0].id} onChange={(e) => setBrewerId(e.target.value)}>{brewers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
              </Field>
            )}
            <Field label="Basket" htmlFor="as-basket" hint="You can change it in each recipe.">
              <Seg label="Basket" id="as-basket" value={basket} onChange={setBasket} options={(Object.keys(BASKETS) as AidenBasket[]).map((k) => [k, BASKETS[k], { testId: `as-basket-${k}` }] as const)} />
            </Field>
          </div>
        )}
        {list && <p className="muted small" data-testid="aiden-sync-same">{!list.profiles.length ? "There's nothing on your Aiden yet." : !fresh.length && !changed.length && !list.gone.length ? "Everything on your Aiden is in your recipes." : same ? `${same} already in your recipes.` : null}</p>}
      </div>
      {send && <AidenSendSheet recipe={send} seen={sending!.seen} onClose={() => { setSending(null); void load(); }} onSent={() => { setSending(null); void load(); }} auto />}
    </FullScreen>
  );
}
