// Sync with your Aiden: the profiles on it that aren't in Brewlab yet (your own, Fellow's Drops and its built-in ones), to add as recipes, and
// recipes that changed on one side or the other. The rules are in src/shared/aidensync.ts; the server reads the Aiden and saves.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type Recipe } from "../api";
import { CardHead, Field, FullScreen, Switch, useData } from "../ui";
import { Seg } from "../parts";
import { basketOf, basketTemps, BASKETS, usualProfile, type AidenBasket, type AidenProfile } from "../../shared/aiden";
import { aidenAmounts } from "../../shared/aidenwater";
import { useKeepForReload } from "../reopen";
import { aidenChanges, bagForProfile, fellowsOwn, waterMoves, type MachineGroup, type MachineProfile, type SyncState } from "../../shared/aidensync";
import { AidenSendSheet, ConnectFellow, UNREACHED, takesAidenProfile, useAidenBrewers, useFellowAccount, useProfileWords } from "./AidenProfile";

type OnAiden = MachineProfile & { deviceId: string; deviceName: string; recipe: { id: number; name: string; updatedAt: string } | null; /** The same as a recipe that isn't linked to it yet. */ twin: boolean; state: SyncState | null; /** The recipe's settings now. */ was: AidenProfile | null };
export interface AidenList { profiles: OnAiden[]; gone: { id: number; name: string }[] }
const GROUPS: [MachineGroup, string][] = [["yours", "Yours"], ["drops", "Drops"], ["fellow", "Fellow's"]];

/** What differs, "Ratio: 1:16 → 1:17". `takes`: the recipe that would take over `to`; its water is listed when the new ratio doesn't suit it. */
export function AidenChanges({ from, to, takes = null }: { from: AidenProfile; to: AidenProfile; takes?: Recipe | null }) {
  const { settings } = useData(), words = useProfileWords(), list = aidenChanges(from, to), moves = takes && waterMoves(takes, to, settings.aidenWater);
  if (moves) {
    const amounts = aidenAmounts(settings.aidenWater, basketOf(takes.waterG, takes.method)), ml = (g: number) => amounts.find((a) => a.g === g)?.label ?? `${g} ml`;
    list.push({ label: "The recipe's water", from: ml(moves.from), to: ml(moves.to) });
  }
  return list.length ? <ul className="assistant-changes" data-testid="aiden-changes">{list.map((c) => <li key={c.label}>{c.label}: {words(c.from)} → {words(c.to)}</li>)}</ul> : null;
}

/** Take over what's on the Aiden: the updated recipe, or why it couldn't be. */
export function usePull() {
  const { reload, toast } = useData();
  const [busy, setBusy] = useState(false);
  const pull = async (recipe: { id: number; updatedAt?: string }, there: AidenProfile): Promise<Recipe | string> => {
    setBusy(true);
    try {
      const r = await api.post<Recipe>(`/api/aiden/recipes/${recipe.id}/pull`, { expect: there, ifUpdatedAt: recipe.updatedAt });
      await reload(["recipes"]);
      toast(`Updated “${r.name}” from your Aiden`);
      return r;
    } catch (e: any) {
      if (e instanceof ApiError && e.body?.changed) await reload(["recipes"]).catch(() => {});
      return e instanceof ApiError ? e.message : UNREACHED;
    }
    finally { setBusy(false); }
  };
  return { pull, busy };
}

/**
 * Brew setup's quiet look at the Aiden: whether a recipe that's on it was changed or removed there (one of Fellow's Drops too). Nothing
 * when it can't be reached. `on` null: not known yet whether there's an account to ask. `checking`: no answer yet.
 */
export function useOnAidenNow(recipe: Recipe | null, on: boolean | null): { state: SyncState | "gone" | null; there: AidenProfile | null; checking: boolean } {
  const [got, setGot] = useState<{ key: string; list: AidenList | null } | null>(null);
  const id = recipe?.id ?? null, at = recipe?.aidenProfile?.deviceProfileId ?? null;
  const key = `${id}|${at}|${recipe?.updatedAt}`;
  useEffect(() => {
    if (!on || id == null || !at) return;
    let live = true;
    api.get<AidenList>("/api/aiden/profiles").then((list) => { if (live) setGot({ key, list }); }, () => { if (live) setGot({ key, list: null }); });
    return () => { live = false; };
  }, [on, id, at, key]);
  const list = on && got?.key === key ? got.list : null;
  if (!list || id == null || !at) return { state: null, there: null, checking: id != null && !!at && on !== false && got?.key !== key };
  const m = list.profiles.find((p) => p.id === at && p.deviceId === recipe!.aidenProfile!.deviceId);
  return { ...(m ? { state: m.state, there: m.profile } : { state: "gone" as const, there: null }), checking: false };
}

const DIFFERS = { aiden: "Changed on your Aiden.", brewlab: "Changed in Brewlab.", both: "Changed in both places." };
/**
 * A recipe opened (its editor, Brew setup, a log) that isn't what's on the Aiden: asks at once which one to keep, and makes the other the same
 * (owner's choice 2026-12-31). Once per opening; Back leaves both. Never for Fellow's own, which don't change. `now`: looked at already.
 */
export function AidenKeep({ recipe, now, onTake }: { recipe: Recipe; now: ReturnType<typeof useOnAidenNow>; /** The recipe took what's on the Aiden. */ onTake?: (r: Recipe) => void }) {
  const [ask, setAsk] = useState<{ recipe: Recipe; was: AidenProfile; there: AidenProfile; state: keyof typeof DIFFERS } | null>(null);
  const looked = useRef<number | null>(null);
  const [sending, setSending] = useState(false), [error, setError] = useState<string | null>(null);
  const { pull, busy } = usePull();
  useEffect(() => {
    if (now.checking || now.state == null || looked.current === recipe.id) return;
    looked.current = recipe.id;
    const a = recipe.aidenProfile;
    if (a && now.there && now.state !== "same" && now.state !== "gone" && !fellowsOwn(a) && !a.createPending) { setError(null); setAsk({ recipe, was: usualProfile(a), there: now.there, state: now.state }); }
  }, [recipe, now.checking, now.state, now.there]);
  if (!ask) return null;
  const close = () => { setSending(false); setAsk(null); };
  const take = async () => {
    const r = await pull(ask.recipe, ask.there);
    if (typeof r === "string") return setError(r);
    onTake?.(r); close();
  };
  const toMachine = ask.state !== "aiden";
  return (
    <FullScreen title="Which one to keep?" onClose={close}
      footer={<div className="row">
        <button className={`grow${toMachine ? "" : " primary"}`} disabled={busy} data-testid="aiden-keep-take" onClick={take}>{busy ? "Updating…" : "Update recipe"}</button>
        <button className={`grow${toMachine ? " primary" : ""}`} disabled={busy} data-testid="aiden-keep-send" onClick={() => setSending(true)}>Update Aiden</button>
      </div>}>
      <div className="stack form grouped" data-testid="aiden-keep">
        {error && <p className="error" role="alert">{error}</p>}
        <section className="card stack">
          <h3>{ask.recipe.name}</h3>
          <p>{DIFFERS[ask.state]}</p>
          <p className="muted small">In Brewlab → on your Aiden</p>
          <AidenChanges from={ask.was} to={ask.there} takes={ask.recipe} />
        </section>
      </div>
      {sending && <AidenSendSheet recipe={ask.recipe} seen={ask.there} auto onClose={close} onSent={close} />}
    </FullScreen>
  );
}
/** The same, looking at the Aiden itself. */
export function AidenKeepCheck({ recipe, onTake }: { recipe: Recipe; onTake?: (r: Recipe) => void }) {
  const { account, demo, unreached } = useFellowAccount();
  return <AidenKeep recipe={recipe} now={useOnAidenNow(recipe, demo || unreached ? false : account?.connected ?? null)} onTake={onTake} />;
}
/** A recipe of yours that's on the Aiden, to look at when it's opened. */
export const looksAtAiden = (r: Recipe | null | undefined, brewers: ReturnType<typeof useAidenBrewers>): r is Recipe => !!r && !r.owner && !!r.aidenProfile?.deviceProfileId && takesAidenProfile(r, brewers) && r.method !== "coldbrew";

/** Deleting a recipe that's on the Aiden: there too, when asked. The Aiden goes first, so when it can't be reached both stay. */
export function AidenDeleteSheet({ recipe, onClose }: { recipe: Recipe; onClose: () => void }) {
  const { reload, toast } = useData();
  const { account } = useFellowAccount();
  const [there, setThere] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState<AidenProfile | null>(null);
  const a = recipe.aidenProfile!, name = a.deviceName ?? "your Aiden";
  const del = async () => {
    setBusy(true); setError(null);
    try {
      if (there) await api.post(`/api/aiden/recipes/${recipe.id}/delete`, seen ? { seen } : {});
      else await api.del(`/api/recipes/${recipe.id}`);
    } catch (e: any) {
      setSeen(e instanceof ApiError ? e.body?.onAiden ?? null : null);
      setError(!(e instanceof ApiError) ? UNREACHED : e.body?.onAiden ? null : e.body?.goneThere ? e.message : `Nothing was deleted. ${e.message}`);
      if (e instanceof ApiError && e.body?.changed) await reload(["recipes"]).catch(() => {});
      return setBusy(false);
    }
    toast(there ? `Deleted, also from ${name}` : "Recipe deleted");
    onClose();
    await reload(["recipes", "brews"]);
  };
  return (
    <FullScreen title="Delete recipe" onClose={onClose}
      footer={<div className="row"><button disabled={busy} onClick={onClose}>Cancel</button><button className="danger grow" disabled={busy} data-testid="aiden-delete" onClick={del}>{busy ? "Deleting…" : there ? "Delete both" : "Delete"}</button></div>}>
      <div className="stack form grouped" data-testid="aiden-delete-sheet">
        {error && <p className="error" role="alert">{error}</p>}
        {seen && <section className="card stack" role="alert" data-testid="aiden-delete-changed"><h3>Changed on your Aiden since</h3><AidenChanges from={a.onMachine ?? a.profile} to={seen} /><p className="muted small">Nothing was deleted yet.</p></section>}
        <section className="card stack">
          <h3>{recipe.name}</h3>
          <p className="muted small">Brews made with it keep their recipe name.</p>
        </section>
        {account?.connected ? <div className="group">
          <Field label={`Also delete from ${name}`} htmlFor="ad-there"><Switch id="ad-there" checked={there} disabled={busy} onChange={(v) => { setThere(v); setSeen(null); setError(null); }} /></Field>
        </div> : account && <p className="muted small">It stays on {name}. Connect your Fellow account to delete it there too.</p>}
      </div>
    </FullScreen>
  );
}

export function AidenSyncSheet({ onClose, resume }: { onClose: () => void; /** As it was when the page reloaded (a phone folding). */ resume?: Record<string, any> }) {
  const { recipes, bags, reload, toast } = useData();
  const brewers = useAidenBrewers(), words = useProfileWords();
  const { account, setAccount, demo, unreached, retry } = useFellowAccount();
  const [list, setList] = useState<AidenList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set(resume?.picked));
  const [basket, setBasket] = useState<AidenBasket>(resume?.basket ?? "ss");
  const [brewerId, setBrewerId] = useState<string>(resume?.brewerId ?? "");
  const [linked, setLinked] = useState<Set<string>>(new Set(resume?.linked));
  useKeepForReload("aiden-sync", null, { picked: [...picked], linked: [...linked], basket, brewerId });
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
  const n = fresh.filter((p) => picked.has(key(p))).length, hot = fresh.some((p) => picked.has(key(p)) && p.profile && !p.twin);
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
  const take = async (recipe: { id: number; updatedAt?: string }, there: AidenProfile) => { const r = await pull(recipe, there); await load(); if (typeof r === "string") setError(r); };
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
                {p.was && p.profile && (p.state === "brewlab" ? <AidenChanges from={p.profile} to={p.was} /> : <AidenChanges from={p.was} to={p.profile} takes={recipes.find((r) => r.id === p.recipe!.id)} />)}
                <div className="row wrap">
                  {p.state !== "brewlab" && <button type="button" disabled={busy} data-testid="aiden-take" onClick={() => void take(p.recipe!, p.profile!)}>Update recipe</button>}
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
