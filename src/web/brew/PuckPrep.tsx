// Puck prep: tap the steps you do; each asks which tool when you own one for it. The same in the recipe editor, Brew setup and both log forms.
import { useRef, useState } from "react";
import { offered } from "../../shared/gear";
import { asksPrep, MAX_PREP, prepStepOf, readPrep, startPrep, tidyPrep, toolFor, type PuckPrep } from "../../shared/puckprep";
import { RemoveButton } from "../parts";
import { Field, useData } from "../ui";
import { useBrewVocab } from "./Advice";

/** What a brew on this brewer starts with (`startPrep`, over your own brews); nothing for a method without a puck. */
export function usePrepStart(plan: PuckPrep | undefined, brewerId: string | null, method: string | null | undefined): { prep: PuckPrep; ready: boolean } {
  const { brews, loaded } = useData(), vocab = useBrewVocab();
  return { ready: loaded && vocab != null, prep: asksPrep(method, vocab) ? startPrep({ plan, brewerId, brews: brews.filter((b) => b.mine !== false) }) : null };
}

export function PrepFields({ idPrefix, method, value, onChange }: { idPrefix: string; method: string | null | undefined; value: PuckPrep; onChange: (v: PuckPrep) => void }) {
  const { gear, brews } = useData(), vocab = useBrewVocab(), box = useRef<HTMLDivElement>(null);
  // The step being typed stays a box until it's left, even while it reads like a listed one ("Tamp" on the way to "Tamp twice").
  const [typing, setTyping] = useState<number | null>(null);
  if (!vocab || !asksPrep(method, vocab)) return null;
  const steps = value ?? [], own = steps.map((x, i) => ({ x, i })).filter(({ x, i }) => i === typing || !prepStepOf(x.step, vocab));
  const kinds = (word: string) => prepStepOf(word, vocab)?.tools ?? [];
  const toolsFor = (word: string, picked?: string | null) => offered(gear.filter((g) => g.type === "other" && g.kind && kinds(word).includes(g.kind)), picked);
  const save = (l: NonNullable<PuckPrep>) => onChange(l.length ? l : null);
  const toggle = (word: string) => {
    if (steps.some((x) => x.step === word)) return save(steps.filter((x) => x.step !== word));
    const t = toolFor(word, toolsFor(word), brews.filter((b) => b.mine !== false));
    save([...tidyPrep([...steps.filter((x) => x.step.trim() && prepStepOf(x.step, vocab)), { step: word, id: t?.id ?? null, name: t?.name ?? null }], vocab)!, ...own.map(({ x }) => x)]);
  };
  const set = (i: number, patch: Partial<(typeof steps)[number]>) => save(steps.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="group" data-testid={`${idPrefix}-prep`} ref={box}>
      <div className="field prep-steps">
        <span className="label" id={`${idPrefix}-prep-label`}>Puck prep</span>
        <div className="toggles" role="group" aria-labelledby={`${idPrefix}-prep-label`}>
          {(vocab.prepSteps ?? []).map((d) => { const on = steps.some((x, i) => i !== typing && x.step === d.label); return <button key={d.label} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => toggle(d.label)}>{d.label}</button>; })}
          <button type="button" disabled={steps.length >= MAX_PREP} aria-label="Add a puck prep step of your own" onClick={() => { onChange([...steps, { step: "", id: null, name: null }]); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".prep-own:last-of-type input")?.focus()); }}>+ Other</button>
        </div>
      </div>
      {steps.map((x, i) => {
        if (own.some((o) => o.i === i)) return (
          <div className="field prep-own" key={`own-${own.findIndex((o) => o.i === i)}`}><div className="list-line">
            <input aria-label="Puck prep step" maxLength={60} autoComplete="off" placeholder="e.g. Tap on the counter" value={x.step} onFocus={() => setTyping(i)}
              onBlur={() => { setTyping(null); if (prepStepOf(x.step, vocab)) onChange(tidyPrep(steps, vocab)); }} onChange={(e) => set(i, { step: e.target.value })} />
            <RemoveButton label={`Remove ${x.step.trim() || "this step"}`} onClick={() => save(steps.filter((_, j) => j !== i))} />
          </div></div>
        );
        const tools = toolsFor(x.step, x.id), id = `${idPrefix}-prep-${i}`;
        if (!tools.length && !x.name) return null;
        return (
          <Field key={x.step} label={`${x.step} with`} htmlFor={id}>
            <select id={id} value={x.id != null && tools.some((t) => t.id === x.id) ? x.id : x.name ? "kept" : ""} onChange={(e) => { const t = tools.find((y) => y.id === e.target.value); if (t || !e.target.value) set(i, { id: t?.id ?? null, name: t?.name ?? null }); }}>
              <option value="">Not set</option>
              {x.name && !tools.some((t) => t.id === x.id) && <option value="kept">{x.name}</option>}
              {tools.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        );
      })}
    </div>
  );
}
/** As saved: unnamed rows of your own left out. */
export const prepPayload = (v: PuckPrep): PuckPrep => readPrep(v);
