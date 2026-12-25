import { useState } from "react";
import { MetricCards } from "../cards";
import { FullScreen, NumInput, WaterInput, Field, useData } from "../ui";
import { ratioOf, ratioEdit, RATIO_TOGGLES, fmtRatio, type LastEdited, type RatioLock, type RatioState } from "../../shared/brew";


/**
 * Coffee, water and ratio fields (Brew setup, the recipe editor, Log a brew / Edit brew, the ratio calculator). By default the
 * ratio is locked: typing coffee moves the water, typing water moves the coffee, and the quick ratios hold whichever was edited
 * last. Another lock (`lock`, not remembered) keeps coffee or water fixed instead: see `ratioEdit`.
 */
export function useHeldRatio(initDose: number | null, initWater: number | null, fallbackRatio: number | null = null) {
  const [s, setS] = useState<RatioState>(() => ({ dose: initDose, water: initWater, ratio: initDose && initWater ? ratioOf(initDose, initWater) : fallbackRatio }));
  const [last, setLast] = useState<LastEdited>(null);
  const [lock, setLock] = useState<RatioLock>("ratio");
  const edit = (field: "dose" | "water" | "ratio", n: number | null) => {
    if (field === lock && field !== "ratio") return;
    if (field !== "ratio") setLast(field);
    setS((cur) => ratioEdit(cur, field, n, lock, last));
  };
  /** Both at once (e.g. a suggestion's new dose with the same water); the ratio follows. */
  const setBoth = (d: number | null, w: number | null, ratio?: number | null) => setS((cur) => ({ dose: d, water: w, ratio: ratio === undefined ? (d && w ? ratioOf(d, w) : cur.ratio) : ratio }));
  return {
    dose: s.dose, water: s.water, ratio: s.ratio, last, lock, setLock,
    setDoseTyped: (n: number | null) => edit("dose", n),
    setWaterTyped: (n: number | null) => edit("water", n),
    setRatio: (r: number | null) => edit("ratio", r),
    setBoth,
  };
}
export type HeldRatio = ReturnType<typeof useHeldRatio>;

function LockIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d={on ? "M8 11V7a4 4 0 0 1 8 0v4" : "M8 11V7a4 4 0 0 1 7.5-1.9"} />
    </svg>
  );
}

/** The lock inside a field's box, at its right: tap to keep that field fixed instead (one is always locked). */
export function RatioLockButton({ held, field, name }: { held: HeldRatio; field: "dose" | "water" | "ratio"; name: string }) {
  const on = held.lock === field;
  return (
    <button type="button" className={`ratio-lock${on ? " on" : ""}`} aria-pressed={on} data-testid={`lock-${field}`}
      aria-label={`Keep ${name} fixed`} title={on ? `${cap(name)} is fixed: tap another lock to change` : `Keep ${name} fixed`}
      onClick={() => held.setLock(field)}>
      <LockIcon on={on} />
    </button>
  );
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * The ratio card's three fields and quick toggles, one look everywhere. `idPrefix` names the inputs (`<p>-dose`, `-water`,
 * `-ratio`); `waterLabel` is "Water" or "Yield"; `note` adds to the ratio's info; `children` go after the toggles.
 */
export function RatioFields({ held, idPrefix, waterLabel = "Water", note, quick = RATIO_TOGGLES, children }: { held: HeldRatio; idPrefix: string; waterLabel?: string; note?: React.ReactNode; /** The quick ratios, when the brewer only takes some. */ quick?: readonly number[]; children?: React.ReactNode }) {
  const { limits } = useData();
  const w = waterLabel.toLowerCase();
  const info = (
    <>One of coffee, {w} and the ratio is always locked (the ratio to start with): tap another lock to keep that one fixed instead. Changing one of
      the other two then moves the third. With the ratio locked, change the coffee and the {w} follows, and the other way round; a quick ratio keeps
      {held.last === "water" ? ` the ${w}` : " the coffee dose"} fixed (whichever you edited last).{note ? <> {note}</> : null}</>
  );
  return (
    <>
      <div className="cols cols-3 ratio-fields" data-lock={held.lock ?? "none"}>
        <Field label="Coffee (g)" htmlFor={`${idPrefix}-dose`}>
          <div className="with-suffix has-lock">
            <NumInput id={`${idPrefix}-dose`} value={held.dose} onChange={held.setDoseTyped} min={limits?.doseG.min} max={limits?.doseG.max} decimals={1} readOnly={held.lock === "dose"} />
            <RatioLockButton held={held} field="dose" name="the coffee" />
          </div>
        </Field>
        <WaterInput id={`${idPrefix}-water`} label={waterLabel} grams={held.water} onChange={held.setWaterTyped} readOnly={held.lock === "water"}
          extra={<RatioLockButton held={held} field="water" name={`the ${w}`} />} />
        <Field label="Ratio 1:" htmlFor={`${idPrefix}-ratio`} info={info}>
          <div className="with-suffix has-lock">
            <NumInput id={`${idPrefix}-ratio`} value={held.ratio} onChange={held.setRatio} decimals={1} min={1} max={30} readOnly={held.lock === "ratio"} />
            <RatioLockButton held={held} field="ratio" name="the ratio" />
          </div>
        </Field>
      </div>
      <div className="toggles" role="group" aria-label="Ratio quick toggles">
        {quick.map((r) => (
          <button key={r} type="button" className={held.dose && held.water && Math.abs(held.water / held.dose - r) < 0.05 ? "on" : ""} onClick={() => held.setRatio(r)}>1:{r}</button>
        ))}
        {children}
      </div>
    </>
  );
}

export function RatioCalculator({ onClose, initial }: { onClose: () => void; initial?: { doseG: number | null; waterG: number | null } }) {
  return (
    <FullScreen title="Ratio calculator" onClose={onClose}>
      <RatioCalculatorBody initial={initial} />
    </FullScreen>
  );
}

/** The Ratio Calculator tab (#/brew/ratio): the same calculator as a page. */
export function RatioCalculatorPage() {
  return <RatioCalculatorBody />;
}

function RatioCalculatorBody({ initial }: { initial?: { doseG: number | null; waterG: number | null } }) {
  const { settings } = useData();
  const held = useHeldRatio(initial ? initial.doseG : 20, initial ? initial.waterG : 320, settings.defaultRatio);
  const { dose, water } = held;
  return (
      <div className="stack grouped ratio-calculator">
        <div className="group">
          <RatioFields held={held} idPrefix="rc" />
        </div>
        <MetricCards label="Calculated amounts" tiles={[
          { key: "dose", label: "Coffee", value: String(dose ?? "—"), unit: dose != null ? "g" : undefined },
          { key: "water", label: "Water", value: water != null ? String(Math.round(water * 10) / 10) : "—", unit: water != null ? "g" : undefined },
          { key: "ratio", label: "Ratio", value: fmtRatio(dose && water ? water / dose : null) },
        ]} />
      </div>
  );
}
