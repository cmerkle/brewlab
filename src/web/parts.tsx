// The small pieces every page is built from. A page uses these, never its own copy of the markup: `tests/style.test.mjs` fails on a hand-built one.
import type { ReactNode, Ref } from "react";

type SegValue = string | number | boolean | null;
/** [value, what it says, extras] */
export type SegOption<T extends SegValue> = readonly [T, ReactNode, { testId?: string; title?: string }?];

/**
 * A segmented control: two to five named choices, one picked. `big`: on its own on a page or card; without it, beside a label or in a chart's
 * controls. `tabs`: it switches what's shown under it, so it's a tab list to a screen reader.
 */
export function Seg<T extends SegValue>({ label, labelledBy, value, options, onChange, big, tabs, className, id, testId }: {
  label?: string; labelledBy?: string; value: T; options: readonly SegOption<T>[]; onChange: (v: T) => void;
  big?: boolean; tabs?: boolean; className?: string; id?: string; testId?: string;
}) {
  return (
    <div className={`seg${big ? " big" : ""}${className ? ` ${className}` : ""}`} role={tabs ? "tablist" : "group"} aria-label={label} aria-labelledby={labelledBy} id={id} data-testid={testId}>
      {options.map(([v, words, extra]) => {
        const on = v === value;
        return <button key={String(v)} type="button" className={on ? "on" : ""} {...(tabs ? { role: "tab", "aria-selected": on } : { "aria-pressed": on })}
          title={extra?.title} aria-label={extra?.title} data-testid={extra?.testId} onClick={() => onChange(v)}>{words}</button>;
      })}
    </div>
  );
}

/** The one × that takes something off a list or clears a field. `label` says what: "Remove step 2". */
export function RemoveButton({ label, title = "Remove", onClick, disabled, testId }: { label: string; title?: string; onClick: () => void; disabled?: boolean; testId?: string }) {
  return <button type="button" className="row-x" aria-label={label} title={title} disabled={disabled} data-testid={testId} onClick={onClick}>×</button>;
}

/** The heading of one item in a list being edited (Step 2, Additive 1), with its × at the right. */
export function ItemHead({ title, info, removeLabel, onRemove, testId }: { title: ReactNode; info?: ReactNode; removeLabel: string; onRemove: () => void; testId?: string }) {
  return <div className="step-head">{info ? <span className="inline-info"><strong>{title}</strong>{info}</span> : <strong>{title}</strong>}<RemoveButton label={removeLabel} onClick={onRemove} testId={testId} /></div>;
}

/** A part of a form that few people need, folded under its name. Its fields are one group. */
export function Fold({ title, children, open, onToggle, className, testId, plain, boxRef }: {
  title: ReactNode; children: ReactNode; open?: boolean; onToggle?: (open: boolean) => void; className?: string; testId?: string;
  /** What's inside brings its own blocks, so it isn't wrapped in a group. */ plain?: boolean; boxRef?: Ref<HTMLDetailsElement>;
}) {
  return (
    <details ref={boxRef} className={`fold-group${className ? ` ${className}` : ""}`} open={open} onToggle={onToggle && ((e) => { if (e.currentTarget.open !== open) onToggle(e.currentTarget.open); })}>
      <summary data-testid={testId}>{title}</summary>
      {plain ? children : <div className="group">{children}</div>}
    </details>
  );
}
