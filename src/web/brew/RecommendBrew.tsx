import { inUse } from "../../shared/gear";
import { preGroundWords } from "../../shared/grindsize";
import { useEffect, useRef, useState } from "react";
import { api, type Bag } from "../api";
import { ErrorBox, Field, FullScreen, useData, confirmDiscard } from "../ui";
import type { BrewPlan } from "./ScaleDialog";

type ProposedRecipe = Omit<BrewPlan, "recipeId"> & { notes: string | null };

export function RecommendBrew({ bag, onClose, onBrew }: { bag: Bag; onClose: () => void; onBrew: (plan: BrewPlan) => void }) {
  const { gear } = useData();
  const brewers = gear.filter((g) => g.type === "brewer" && inUse(g)), grinders = gear.filter((g) => g.type === "grinder" && inUse(g));
  const [selectedBrewers, setBrewers] = useState(() => brewers.map((g) => g.id));
  const [selectedGrinders, setGrinders] = useState(() => grinders.map((g) => g.id));
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); }, []);
  const close = () => { if (!pending.current && !confirmDiscard(Boolean(notes.trim()) || selectedBrewers.length !== brewers.length || selectedGrinders.length !== grinders.length)) return; pending.current?.abort(); onClose(); };
  const toggle = (id: string, selected: string[], set: (ids: string[]) => void) => set(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const generate = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    const controller = new AbortController(); pending.current = controller;
    try { const recipe = await api.post<ProposedRecipe>(`/api/inventory/${bag.id}/recommend-brew`, { brewers: selectedBrewers, grinders: bag.preGround ? [] : selectedGrinders, notes }, controller.signal); if (!controller.signal.aborted) onBrew({ ...recipe, recipeId: null }); }
    catch (e: any) { if (!controller.signal.aborted) setError(e.message); }
    finally { if (!controller.signal.aborted) setBusy(false); if (pending.current === controller) pending.current = null; }
  };
  return <FullScreen title="Recommend a brew" onClose={close} footer={<div className="row"><button onClick={close}>Cancel</button><button className="primary grow" onClick={generate} disabled={busy || !selectedBrewers.length || (!bag.preGround && !selectedGrinders.length)}>{busy ? "Creating recommendation…" : "Recommend a brew"}</button></div>}>
    <div className="stack grouped" data-testid="recommend-brew-form">
      <p className="muted small">Choose the gear you want to use for {bag.name}. Your coffee details, roaster link, notes, the coffee filters that fit and your previous brews for this bag will be sent to your AI provider.</p>
      <p className="muted small">Tap gear to include or exclude it. All your gear is selected to start.</p>
      <section className="panel stack-sm" aria-labelledby="recommend-brewers"><h3 id="recommend-brewers">Brewers</h3>{brewers.length ? <><div className="row wrap"><button type="button" className="link small" disabled={selectedBrewers.length === brewers.length} onClick={() => setBrewers(brewers.map((g) => g.id))}>Select all</button><button type="button" className="link small" disabled={!selectedBrewers.length} onClick={() => setBrewers([])}>Deselect all</button></div><div className="chips" role="group" aria-label="Brewers">{brewers.map((g) => <button type="button" key={g.id} className={`chip${selectedBrewers.includes(g.id) ? " on" : ""}`} aria-pressed={selectedBrewers.includes(g.id)} onClick={() => toggle(g.id, selectedBrewers, setBrewers)}>{g.name}</button>)}</div></> : <p className="muted">Add a brewer in Gear first.</p>}</section>
      {bag.preGround ? <p className="small" data-testid="recommend-ground">{preGroundWords(bag)}: no grinder needed.</p> : <section className="panel stack-sm" aria-labelledby="recommend-grinders"><h3 id="recommend-grinders">Grinders</h3>{grinders.length ? <><div className="row wrap"><button type="button" className="link small" disabled={selectedGrinders.length === grinders.length} onClick={() => setGrinders(grinders.map((g) => g.id))}>Select all</button><button type="button" className="link small" disabled={!selectedGrinders.length} onClick={() => setGrinders([])}>Deselect all</button></div><div className="chips" role="group" aria-label="Grinders">{grinders.map((g) => <button type="button" key={g.id} className={`chip${selectedGrinders.includes(g.id) ? " on" : ""}`} aria-pressed={selectedGrinders.includes(g.id)} onClick={() => toggle(g.id, selectedGrinders, setGrinders)}>{g.name}</button>)}</div></> : <p className="muted">Add a grinder in Gear first.</p>}</section>}
      <div className="group"><Field label="Notes for this brew" htmlFor="recommend-notes"><textarea id="recommend-notes" rows={3} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>
      <ErrorBox error={error} />
    </div>
  </FullScreen>;
}
