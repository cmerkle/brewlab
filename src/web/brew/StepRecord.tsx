import type { Step } from "../../shared/brew";
import { actualG, lastPourGroup, type Timeline } from "../../shared/timeline";
import { Field, UnitInput, useData, useInfo, TimeInput, fmtTime } from "../ui";

/**
 * "Steps as brewed": each step's start (seconds) and what it was poured to (grams, cumulative), against the plan, for Save to Brew
 * Log and Edit brew. `timeline` is the record as shown (the last pour already following the water, `withWater`); the last pour's
 * grams are the water's (`lastPourGroup`), so they're read-only while the water is (`waterLocked`).
 */
export function StepRecordFields({ idPrefix, steps, timeline, onStart, onGrams, waterLocked = false, entered = false }: {
  idPrefix: string; steps: Step[]; timeline: Timeline; onStart: (i: number, sec: number | null) => void; onGrams: (i: number, g: number | null) => void;
  waterLocked?: boolean; entered?: boolean;
}) {
  const { limits } = useData();
  const last = lastPourGroup(timeline);
  const help = useInfo("steps as brewed", <p data-testid={`${idPrefix}-steps-note`}>
    {entered ? "The recipe's steps: change any you did differently." : "From the timer: correct anything it didn't catch."} The last pour's grams are the brew's water.
  </p>);
  return (
    <>
      <div className="group-title inline-info">
        <h3 id={`${idPrefix}-steps-title`}>Steps as brewed</h3>
        {help.button}
        {help.panel}
      </div>
      {timeline.steps.map((s, i) => {
        const g = actualG(s);
        const off = s.plannedG != null && s.pouredG != null ? s.pouredG - s.plannedG : 0;
        const label = steps[i]?.label?.trim() || `Step ${i + 1}`;
        return (
          <div key={i} className="group step-edit" data-testid={`${idPrefix}-step-${i}`}>
            <div className="step-head step-record-head">
              <strong>{label}</strong>
              <span className="muted small" data-testid={`${idPrefix}-step-planned-${i}`}>planned {fmtTime(s.plannedSec)}{s.plannedG != null ? ` · ${s.plannedG} g` : ""}{Math.abs(off) >= 0.05 ? ` · ${off > 0 ? "+" : "−"}${Math.round(Math.abs(off) * 10) / 10} g` : ""}</span>
            </div>
            {s.plannedG != null ? (
              <div className="cols cols-2">
                <Field label="Poured to" htmlFor={`${idPrefix}-sg${i}`}>
                  <UnitInput unit="g" id={`${idPrefix}-sg${i}`} value={g} onChange={(n) => onGrams(i, n)} min={0} max={limits?.targetWaterG.max} decimals={1} readOnly={waterLocked && last.includes(i)} />
                </Field>
                <Field label="Started" htmlFor={`${idPrefix}-ss${i}`}>
                  <TimeInput id={`${idPrefix}-ss${i}`} value={s.startSec} onChange={(n) => onStart(i, n)} min={0} max={limits?.atSec.max} />
                </Field>
              </div>
            ) : (
              <Field label="Started" htmlFor={`${idPrefix}-ss${i}`}>
                <TimeInput id={`${idPrefix}-ss${i}`} value={s.startSec} onChange={(n) => onStart(i, n)} min={0} max={limits?.atSec.max} />
              </Field>
            )}
          </div>
        );
      })}
    </>
  );
}
