// Coffee without a dial setting: whether it was bought ground, how coarsely, and whether that suits the method (src/shared/grindsize.ts).
import { Field } from "../ui";
import type { Method } from "../../shared/grind";
import { GRIND_SIZES, isGrindSize, preGroundWords, sizeOption, sizeWarning, type GrindSize } from "../../shared/grindsize";
import { useBrewVocab } from "./Advice";

export type GroundValue = { preGround: boolean; grindSize: GrindSize | null };
export const groundValue = (x: { preGround?: boolean | null; grindSize?: string | null } | null | undefined): GroundValue =>
  ({ preGround: Boolean(x?.preGround), grindSize: isGrindSize(x?.grindSize) ? x.grindSize : null });

export function GrindSizeSelect({ id, value, onChange, label = "Grind size", info }: { id: string; value: GrindSize | null; onChange: (s: GrindSize | null) => void; label?: string; info?: string }) {
  const vocab = useBrewVocab();
  return <Field label={label} htmlFor={id} info={info}>
    <select id={id} value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as GrindSize | null)}>
      <option value="">—</option>
      {GRIND_SIZES.map((s) => <option key={s} value={s}>{sizeOption(s, vocab)}</option>)}
    </select>
  </Field>;
}

/** Whole bean or pre-ground, and its size: a bag's, or a brew's without a bag. */
export function GroundFields({ idPrefix, value, onChange }: { idPrefix: string; value: GroundValue; onChange: (v: GroundValue) => void }) {
  return <>
    <Field label="Beans" htmlFor={`${idPrefix}-ground`}>
      <div className="seg big" role="group" aria-label="Beans" id={`${idPrefix}-ground`}>
        {([false, true] as const).map((v) => <button key={String(v)} type="button" className={value.preGround === v ? "on" : ""} aria-pressed={value.preGround === v}
          data-testid={`${idPrefix}-${v ? "pre-ground" : "whole-bean"}`} onClick={() => onChange({ ...value, preGround: v })}>{v ? "Pre-ground" : "Whole bean"}</button>)}
      </div>
    </Field>
    {value.preGround && <GrindSizeSelect id={`${idPrefix}-grind-size`} value={value.grindSize} onChange={(grindSize) => onChange({ ...value, grindSize })}
      info="As the bag says, or the closest by eye. Brewlab tells you when it doesn't suit how you're brewing." />}
  </>;
}

/** In place of the grinder and its setting for pre-ground coffee: how it's ground, and a warning when that doesn't suit the method. */
export function PreGroundNote({ size, method, testId, children }: { size: string | null | undefined; method: Method | null; testId: string; children?: React.ReactNode }) {
  const warning = sizeWarning(size, method, useBrewVocab());
  return <>
    <dl className="card rows"><div data-testid={testId}><dt>Grind</dt><dd>{preGroundWords({ preGround: true, grindSize: size })}</dd></div></dl>
    {children}
    {warning && <div className="note" role="status" data-testid={`${testId}-warning`}>{warning}</div>}
  </>;
}
