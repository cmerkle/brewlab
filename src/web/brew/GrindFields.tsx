// Coffee without a dial setting: whether it was bought ground, how coarsely, and whether that suits the method (src/shared/grindsize.ts).
import { Field, TimeInput, fmtRating, useData } from "../ui";
import { fmtG } from "../../shared/brew";
import { lastBladeUse, runTime } from "../../shared/blade";
import type { Method } from "../../shared/grind";
import { GRIND_SIZES, isGrindSize, preGroundWords, sizeLabel, sizeOption, sizeRange, sizeWarning, type GrindSize, type GrindSizeWords } from "../../shared/grindsize";
import { useBrewVocab } from "./Advice";

export type GroundValue = { preGround: boolean; grindSize: GrindSize | null };
export const groundValue = (x: { preGround?: boolean | null; grindSize?: string | null } | null | undefined): GroundValue =>
  ({ preGround: Boolean(x?.preGround), grindSize: isGrindSize(x?.grindSize) ? x.grindSize : null });

export function GrindSizeSelect({ id, value, onChange, label = "Grind size", info }: { id: string; value: GrindSize | null; onChange: (s: GrindSize | null) => void; label?: string; info?: string }) {
  const vocab = useBrewVocab();
  return <Field label={label} htmlFor={id} info={info}>
    <select id={id} value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as GrindSize | null)}>
      <option value="">Not set</option>
      {GRIND_SIZES.map((s) => <option key={s} value={s}>{sizeOption(s, vocab)}</option>)}
    </select>
  </Field>;
}

/** A change to Beans: switched back to how the coffee comes (`its`), it takes that coffee's size again. */
export const beansChange = (v: GroundValue, now: GroundValue, its: GroundValue): GroundValue => (v.preGround !== now.preGround && v.preGround === its.preGround ? its : v);

/**
 * "Beans", under the coffee in every brew form and on a bag: whole bean or pre-ground, and its size. It belongs to the coffee: with one from
 * the Stash (`bag`) the row only says it, unless this brew or recipe says otherwise (then it can be put right). `method` (a brew's or
 * recipe's) warns when the size doesn't suit it. Pre-ground coffee leaves out the grinder and its setting.
 */
export function GroundFields({ idPrefix, value, onChange, method, bag }: { idPrefix: string; value: GroundValue; onChange: (v: GroundValue) => void; method?: Method | null; bag?: { preGround?: boolean | null; grindSize?: string | null } | null }) {
  const vocab = useBrewVocab(), warning = value.preGround && method ? sizeWarning(value.grindSize, method, vocab) : null;
  const its = groundValue(bag), said = bag != null && its.preGround === value.preGround && (!value.preGround || its.grindSize === value.grindSize);
  return <>
    {said ? <div className="field static-row" data-testid={`${idPrefix}-beans`}><span className="label">Beans</span><span className="muted">{preGroundWords(value) ?? "Whole bean"}</span></div> : <><Field label="Beans" htmlFor={`${idPrefix}-ground`}>
      <div className="seg big" role="group" aria-label="Beans" id={`${idPrefix}-ground`}>
        {([false, true] as const).map((v) => <button key={String(v)} type="button" className={value.preGround === v ? "on" : ""} aria-pressed={value.preGround === v}
          data-testid={`${idPrefix}-${v ? "pre-ground" : "whole-bean"}`} onClick={() => { if (value.preGround !== v) onChange({ preGround: v, grindSize: null }); }}>{v ? "Pre-ground" : "Whole bean"}</button>)}
      </div>
    </Field>
    {value.preGround && <GrindSizeSelect id={`${idPrefix}-grind-size`} value={value.grindSize} onChange={(grindSize) => onChange({ ...value, grindSize })}
      info="As the bag says, or the closest by eye. Brewlab tells you when it doesn't suit how you're brewing." />}</>}
    {warning && <div className="note" role="status" data-testid={`${idPrefix}-ground-warning`}>{warning}</div>}
  </>;
}

export type BladeValue = { grindSize: GrindSize | null; grindTimeSec: number | null };
export const bladeValue = (x: { grindSize?: string | null; grindTimeSec?: number | null } | null | undefined): BladeValue =>
  ({ grindSize: isGrindSize(x?.grindSize) ? x.grindSize : null, grindTimeSec: x?.grindTimeSec ?? null });
/** The size a method is usually ground to (the first in catalog/brew-vocab.json `sizesFor`), or null. */
export const usualSize = (words: GrindSizeWords | null | undefined, method: Method | null | undefined): GrindSize | null => (method ? words?.sizesFor?.[method]?.[0] ?? null : null);

/**
 * In place of a grind setting on a blade grinder: how coarse it should look and how long to run it, both optional. The last time it was timed
 * is there to go by; a time is never worked out from a dial or a dose. `from`: the recipe's own time and the dose it was for.
 */
export function BladeFields({ idPrefix, value, onChange, grinderId, method, doseG, from }: {
  idPrefix: string; value: BladeValue; onChange: (v: BladeValue) => void; grinderId: string | null; method: Method | null; doseG: number | null; from?: { grindTimeSec?: number | null; doseG: number } | null;
}) {
  const { brews } = useData();
  const vocab = useBrewVocab();
  const last = lastBladeUse(brews, grinderId, method);
  const sizes = method ? vocab?.sizesFor?.[method] : undefined;
  const warning = sizeWarning(value.grindSize, method, vocab);
  const otherDose = from?.grindTimeSec != null && value.grindTimeSec === from.grindTimeSec && doseG != null && Math.abs(doseG - from.doseG) >= 1;
  return <>
    <GrindSizeSelect id={`${idPrefix}-grind-size`} value={value.grindSize} onChange={(grindSize) => onChange({ ...value, grindSize })} info="How coarse the grounds should look. Judge by eye: a blade grinder has no dial." />
    <Field label="Grind time" htmlFor={`${idPrefix}-grind-time`} info="How long to run the grinder in all, if you time it. Grind in short pulses and shake it between them, so the coffee comes out more even. Longer is finer.">
      <TimeInput id={`${idPrefix}-grind-time`} value={value.grindTimeSec} onChange={(grindTimeSec) => onChange({ ...value, grindTimeSec })} min={1} max={600} />
    </Field>
    {value.grindSize == null && sizes && sizes.length > 0 && <div className="hint">Usually {sizeRange(sizes)} for this brew.</div>}
    {warning && <div className="note" role="status" data-testid={`${idPrefix}-blade-warning`}>{warning}</div>}
    {otherDose && <div className="hint" role="status" data-testid={`${idPrefix}-blade-dose`}>{runTime(value.grindTimeSec!)} was for {fmtG(from!.doseG)} g. With {fmtG(doseG!)} g, go by how it looks.</div>}
    {last && <div className="hint" data-testid={`${idPrefix}-blade-last`}>Last time: {runTime(last.grindTimeSec!)} for {fmtG(last.doseG)} g{sizeLabel(last.grindSize) ? `, ${sizeLabel(last.grindSize)!.toLowerCase()}` : ""}{last.rating != null ? `, ${fmtRating(last.rating)}★` : ""}.
      {last.grindTimeSec !== value.grindTimeSec && <> <button type="button" className="link" onClick={() => onChange({ ...value, grindTimeSec: last.grindTimeSec ?? null })}>Use {runTime(last.grindTimeSec!)}</button></>}</div>}
  </>;
}
