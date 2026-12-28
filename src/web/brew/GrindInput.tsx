// The grind setting: the number with − / + either side, one step of the grinder a tap (owner's choice 2026-12-27).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { NumInput } from "../ui";
import { fmtGrind, fmtGrindNumber, stepParts, hasDialStep, snapDial, stepDial, type GrinderLike } from "../../shared/grind";

/** A − or + button: once a tap, repeating while held. */
export function HoldButton({ onStep, disabled, label, testId, className = "pour-btn", children }: {
  onStep: () => void; disabled?: boolean; label: string; testId?: string; className?: string; children: ReactNode;
}) {
  const timer = useRef<{ t?: number; i?: number; pointer?: boolean }>({});
  const step = useRef(onStep);
  step.current = onStep; // while held, each step starts from the last one
  const stop = () => { window.clearTimeout(timer.current.t); window.clearInterval(timer.current.i); timer.current.t = timer.current.i = undefined; };
  useEffect(() => stop, []);
  // A button that turns off under the finger never hears it lift.
  useEffect(() => { if (disabled) { stop(); timer.current.pointer = false; } }, [disabled]);
  return (
    <button type="button" className={className} aria-label={label} data-testid={testId} disabled={disabled}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        timer.current.pointer = true;
        step.current();
        stop();
        timer.current.t = window.setTimeout(() => { timer.current.i = window.setInterval(() => step.current(), 90); }, 450);
      }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      // Keyboard (Enter/Space) arrives as a click without a pointer press.
      onClick={() => { if (timer.current.pointer) { timer.current.pointer = false; return; } step.current(); }}>
      {children}
    </button>
  );
}

const show = (v: number | null, g: GrinderLike | null | undefined) => (v == null ? "" : stepParts(g?.grindRanges?.step) ? fmtGrindNumber(v, g) : String(Math.round(v * 1000) / 1000));

/**
 * Typing gives the nearest setting the grinder has (`snapDial`) as you type, so a Save tapped straight away has it too; the box shows it once
 * left. Only what's typed is moved: a saved setting between the steps stays until it's changed. A grinder without a step: a plain number.
 */
export function GrindInput({ id, value, onChange, grinder }: { id: string; value: number | null; onChange: (n: number | null) => void; grinder: GrinderLike | null | undefined }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => { setTyped(null); setSaid(""); }, [grinder?.id]);
  if (!hasDialStep(grinder)) return <NumInput id={id} value={value} onChange={onChange} min={0} max={10000} decimals={2} />;
  const less = stepDial(grinder, value, -1), more = stepDial(grinder, value, 1);
  const step = (to: number | null, aloud = true) => {
    if (to == null) return;
    setTyped(null);
    if (aloud) setSaid(fmtGrind(to, grinder));
    onChange(to);
  };
  return (
    <span className="grind-input">
      <HoldButton className="step-btn" label="Grind setting: one step down" testId={`${id}-less`} disabled={less == null} onStep={() => step(less)}>−</HoldButton>
      <input id={id} className="num" type="text" inputMode="decimal" autoComplete="off" value={typed ?? show(value, grinder)}
        onFocus={(e) => e.target.select()} // "5⅓" is replaced as a whole
        onBlur={() => setTyped(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          step(e.key === "ArrowUp" ? more : less, false);
        }}
        onChange={(e) => {
          const t = e.target.value.replace(",", ".");
          if (!/^\d*\.?\d*$/.test(t)) return;
          setTyped(t);
          const n = parseFloat(t);
          onChange(Number.isNaN(n) ? null : snapDial(grinder, n));
        }} />
      <HoldButton className="step-btn" label="Grind setting: one step up" testId={`${id}-more`} disabled={more == null} onStep={() => step(more)}>+</HoldButton>
      <span className="sr-only" aria-live="polite">{said}</span>
    </span>
  );
}
