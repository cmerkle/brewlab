// Puck prep: a list of steps in your order, each a step beside its gear (owner's design 2026-12-29). The same in the recipe editor, Brew setup and both log forms.
import { useRef, useState } from "react";
import { offered } from "../../shared/gear";
import { asksPrep, MAX_PREP, prepStepOf, prepTools, readPrep, startPrep, type PuckPrep } from "../../shared/puckprep";
import { RemoveButton } from "../parts";
import { Grip, useDragRows } from "../dragRows";
import { useData } from "../ui";
import { useBrewVocab } from "./Advice";

/** What a brew on this brewer starts with (`startPrep`, over your own brews); nothing for a method without a puck. */
export function usePrepStart(plan: PuckPrep | undefined, brewerId: string | null, method: string | null | undefined): { prep: PuckPrep; ready: boolean } {
  const { brews, loaded } = useData(), vocab = useBrewVocab();
  return { ready: loaded && vocab != null, prep: asksPrep(method, vocab) ? startPrep({ plan, brewerId, brews: brews.filter((b) => b.mine !== false) }) : null };
}

const CUSTOM = "__custom";
/** A row as edited: `own` = you're naming it yourself, whatever the name reads like so far. */
type Row = NonNullable<PuckPrep>[number] & { own?: boolean };

export function PrepFields({ idPrefix, method, value, onChange }: { idPrefix: string; method: string | null | undefined; value: PuckPrep; onChange: (v: PuckPrep) => void }) {
  const { gear } = useData(), vocab = useBrewVocab(), add = useRef<HTMLButtonElement>(null);
  const steps: Row[] = value ?? [];
  // A row keeps its element (and its focus) while it's named and moved.
  const keys = useRef<{ next: number; list: string[] }>({ next: 0, list: [] }), k = keys.current;
  while (k.list.length < steps.length) k.list.push(String(k.next++));
  k.list.length = steps.length;
  const [said, setSaid] = useState("");
  const save = (l: Row[], list: string[]) => { k.list = list; onChange(l.length ? l : null); };
  const named = (x: Row, i: number) => x.step.trim() || `step ${i + 1}`;
  const rows = useDragRows<HTMLOListElement>([...k.list], (next, key) => {
    const l = next.map((x) => steps[k.list.indexOf(x)]), at = next.indexOf(key);
    save(l, next);
    setSaid(`${named(l[at], at)}: ${at + 1} of ${l.length}`);
  });
  if (!vocab || !asksPrep(method, vocab)) return null;
  const focus = (key: string) => requestAnimationFrame(() => rows.box.current?.querySelector<HTMLElement>(`[data-row="${key}"] .prep-what`)?.focus());
  const set = (i: number, patch: Partial<Row>) => save(steps.map((x, j) => (j === i ? { ...x, ...patch } : x)), k.list);
  const pick = (i: number, word: string) => {
    if (word === CUSTOM) { set(i, { step: "", own: true }); return focus(k.list[i]); }
    // Gear for another step doesn't follow (a tamper isn't for WDT).
    const kind = gear.find((g) => g.id === steps[i].id)?.kind, listed = kind != null && vocab.prepSteps?.some((d) => d.tools?.includes(kind));
    set(i, { step: word, ...(listed && !prepStepOf(word, vocab)?.tools?.includes(kind) ? { id: null, name: null } : {}) });
  };
  return (
    <div className="group" data-testid={`${idPrefix}-prep`}>
      <div className="field list-fields" role="group" aria-labelledby={`${idPrefix}-prep-label`}>
        <span className="label" id={`${idPrefix}-prep-label`}>Puck prep</span>
        {steps.length > 0 && <ol ref={rows.box} className={`prep-list${rows.dragging ? " is-dragging" : ""}`}>
          {steps.map((x, i) => {
            const key = k.list[i], what = named(x, i), own = x.own || (x.step !== "" && !prepStepOf(x.step, vocab));
            const tools = prepTools(x.step, offered(gear.filter((g) => g.type === "other"), x.id), vocab), kept = x.name != null && !tools.some((t) => t.id === x.id);
            return (
              <li key={key} data-row={key} className={`list-line prep-line${rows.lifted(key) ? " is-lifted" : ""}`} style={{ transform: rows.shift(i) }}>
                <button type="button" className="prep-grip" aria-label={`Move ${what}`} aria-describedby={`${idPrefix}-prep-how`} {...rows.handle(key)}><Grip /></button>
                {own ? <input className="prep-what" aria-label={`Puck prep step ${i + 1}`} placeholder="Name the step" maxLength={60} autoComplete="off" value={x.step} onChange={(e) => set(i, { step: e.target.value, own: true })} />
                  : <select className="prep-what" aria-label={`Puck prep step ${i + 1}`} value={x.step} onChange={(e) => pick(i, e.target.value)}>
                    {!x.step && <option value="">Step</option>}
                    {vocab.prepSteps?.map((d) => <option key={d.label} value={d.label}>{d.label}</option>)}
                    <option value={CUSTOM}>Custom…</option>
                  </select>}
                <select aria-label={`Gear for ${what}`} value={kept ? "kept" : x.id ?? ""} onChange={(e) => { const t = tools.find((y) => y.id === e.target.value); if (t || !e.target.value) set(i, { id: t?.id ?? null, name: t?.name ?? null }); }}>
                  <option value="">None</option>
                  {kept && <option value="kept">{x.name}</option>}
                  {tools.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <RemoveButton label={`Remove ${what}`} onClick={() => { save(steps.filter((_, j) => j !== i), k.list.filter((_, j) => j !== i)); add.current?.focus(); }} />
              </li>
            );
          })}
        </ol>}
        <button type="button" className="small-btn" ref={add} disabled={steps.length >= MAX_PREP} data-testid={`${idPrefix}-prep-add`}
          onClick={() => { const key = String(k.next++); save([...steps, { step: "", id: null, name: null }], [...k.list, key]); focus(key); }}>+ Add {steps.length ? "another" : "a"} step</button>
        <span className="sr-only" id={`${idPrefix}-prep-how`}>Drag it, or use the up and down arrow keys.</span>
        <span className="sr-only" aria-live="polite">{said}</span>
      </div>
    </div>
  );
}
/** One step a line, its tool quieter. */
export const PrepLines = ({ prep }: { prep: PuckPrep }) => (
  <span className="prep-lines">{readPrep(prep)?.map((x, i) => <span key={i}>{x.step}{x.name && <span className="muted"> · {x.name}</span>}</span>)}</span>
);
/** As saved: unnamed rows of your own left out. */
export const prepPayload = (v: PuckPrep): PuckPrep => readPrep(v);
