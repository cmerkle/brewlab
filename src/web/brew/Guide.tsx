import { inUse } from "../../shared/gear";
import { useEffect, useRef, useState } from "react";
import { useData, usePref, CardHead } from "../ui";
import { GrindInput } from "./GrindInput";
import { useDialGrinders, useGrinders } from "../grindui";
import { isBlade } from "../../shared/blade";
import { sizeLabel, sizeRange } from "../../shared/grindsize";
import { useBrewVocab } from "./Advice";
import { METHODS, METHOD_LABELS, recommend, convertSetting, conversionSourceError, fmtDialReference, fmtGrindNumber, valueToDial, effectiveRanges, rangeFor, missingRange, canGrind, NO_DATA_MESSAGE, DRAFT_NOTE, type Method } from "../../shared/grind";

/** "20–35 clicks": the unit once when both ends have the same one. */
const rangeWords = (low: string, high: string) => {
  const unit = /^[\d.,]+( .+)$/.exec(low)?.[1];
  return `${unit && high.endsWith(unit) ? low.slice(0, -unit.length) : low}–${high}`;
};

export function Guide({ onEditGrinder }: { onEditGrinder: (id: string) => void }) {
  const all = useGrinders(), grinders = useDialGrinders().filter(inUse), blades = all.filter(isBlade);
  const words = useBrewVocab();
  const [view, setView] = usePref<"grinders" | "compare">("guide.view", "grinders");
  return (
    <div className="stack">
      {grinders.length > 0 ? <Converter onEditGrinder={onEditGrinder} /> : !blades.length && <section className="card" data-testid="converter-start">
        <h2>Grind-size converter</h2><p>Add a grinder to convert settings and see where to start.</p>
        <div className="row"><a className="button primary soft" href="#/brew/gear/grinders">Add a grinder</a></div>
      </section>}
      {all.length > 0 && <><CardHead title="Grind guide" info={<>{DRAFT_NOTE} — means the grinder can't do that method.</>} />
      <div><div className="seg big" role="group" aria-label="Grind guide view">
        <button type="button" className={view !== "compare" ? "on" : ""} aria-pressed={view !== "compare"} onClick={() => setView("grinders")}>By grinder</button>
        <button type="button" className={view === "compare" ? "on" : ""} aria-pressed={view === "compare"} onClick={() => setView("compare")}>Compare grinders</button>
      </div></div></>}
      {view === "compare" ? (grinders.length ? <section className="card" data-testid="guide-comparison">
        <CardHead title="Compare grind ranges" level={3} info={<>Starting ranges in each grinder’s own units; estimated ranges are marked “est.” Scroll sideways to see more grinders. — means the grinder can’t do that method; “No range” means no data yet.</>} />
        <div className="guide-comparison-wrap" role="region" aria-label="Grind range comparison, scroll horizontally" tabIndex={0}>
          <table className="guide-comparison">
            <thead><tr><th scope="col">Method</th>{grinders.map((g) => <th scope="col" key={g.id}>{g.name}<br /><span className="muted">{g.units || "settings"}</span></th>)}</tr></thead>
            <tbody>{METHODS.map((m) => <tr key={m}><th scope="row">{METHOD_LABELS[m]}</th>{grinders.map((g) => {
              const range = rangeFor(g, m);
              const estimated = Boolean(g.rangeInfo?.estimated?.includes(m));
              return <td key={g.id} data-grinder={g.id} data-method={m}>{range ? <>{fmtGrindNumber(valueToDial(g, range.low), g)}{range.low !== range.high ? `–${fmtGrindNumber(valueToDial(g, range.high), g)}` : " (starting point)"}{estimated && <span className="muted"> · est.</span>}</> : !canGrind(g, m) ? <span aria-label={`${g.name} can’t do ${METHOD_LABELS[m]}`} title={missingRange(g, m).message}>—</span> : <span className="muted">No range</span>}</td>;
            })}</tr>)}</tbody>
          </table>
        </div>
      </section> : <p className="hint">Add a grinder with a dial in Gear to compare ranges.</p>) : grinders.map((g) => {
        const r = effectiveRanges(g);
        const custom = Boolean(g.grindRanges && Object.keys(g.grindRanges.methods ?? {}).length);
        return (
          <section key={g.id} className="card" data-testid={`guide-${g.id}`}>
            <header>
              <h3>{g.name}</h3>
              <span className="tag">{!custom ? "no ranges" : g.library?.confidence ? `library · ${g.library.confidence}` : "your ranges"}</span>
            </header>
            {r?.scale && <div className="muted small">{r.scale}</div>}
            <table className="guide">
              <thead><tr><th>Method</th><th>Start</th><th>Range</th></tr></thead>
              <tbody>
                {METHODS.map((m) => {
                  const rec = recommend(g, m);
                  return (
                    <tr key={m}>
                      <td>{METHOD_LABELS[m]}</td>
                      {rec.ok ? (
                        <>
                          <td><strong>{rec.start}</strong></td>
                          <td>{rec.low === rec.high ? "Single starting point" : rangeWords(rec.low, rec.high)}</td>
                        </>
                      ) : !canGrind(g, m) ? (
                        <td colSpan={2} className="muted" title={rec.message}><span aria-label={`can't do ${METHOD_LABELS[m]}`}>—</span></td>
                      ) : (
                        <td colSpan={2} className="muted">
                          {rec.message} <button className="link" onClick={() => onEditGrinder(g.id)}>Edit grinder</button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}
      {view !== "compare" && blades.map((g) => (
        <section key={g.id} className="card" data-testid={`guide-${g.id}`}>
          <header><h3>{g.name}</h3><span className="tag">no dial</span></header>
          <p className="muted small">Go by how it looks. Grind in short pulses and shake it between them; longer is finer.</p>
          <table className="guide">
            <thead><tr><th>Method</th><th>Start</th><th>Range</th></tr></thead>
            <tbody>{METHODS.map((m) => {
              const sizes = words?.sizesFor?.[m] ?? [];
              return <tr key={m}><td>{METHOD_LABELS[m]}</td><td><strong>{sizeLabel(sizes[0]) ?? "—"}</strong></td><td>{sizes.length > 1 ? sizeRange(sizes).replace(/^./, (c) => c.toUpperCase()) : "Single starting point"}</td></tr>;
            })}</tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

function Converter({ onEditGrinder }: { onEditGrinder: (id: string) => void }) {
  const grinders = useDialGrinders();
  const { gear } = useData();
  void gear;
  const [method, setMethod] = useState<Method>("pourover");
  // Start from the last grinder used here, else the first of yours with a pour-over range.
  const [savedFrom, setSavedFrom] = usePref<string>("converter.from", "");
  const fallback = grinders.find((g) => rangeFor(g, "pourover")) ?? grinders[0];
  const from = grinders.find((g) => g.id === savedFrom) ?? fallback;
  const startValue = (() => {
    const r = from ? rangeFor(from, "pourover") : null;
    return r && from ? valueToDial(from, (r.low + r.high) / 2) : null;
  })();
  const [value, setValue] = useState<number | null>(startValue);
  // Opened before the gear has loaded (e.g. straight from a link): fill the start value once it arrives.
  const touched = useRef(false);
  useEffect(() => {
    if (!touched.current && value == null && startValue != null) setValue(startValue);
  }, [startValue]); // eslint-disable-line react-hooks/exhaustive-deps
  const onValue = (v: number | null) => {
    touched.current = true;
    setValue(v);
  };
  /** Another grinder: the same grind on it, else the middle of its range. Never the number as it was. */
  const setFromId = (id: string) => {
    const to = grinders.find((g) => g.id === id);
    setSavedFrom(id);
    if (!to || to.id === from?.id) return;
    const r = from && value != null ? convertSetting(value, from, to, method) : null, range = rangeFor(to, method);
    onValue(r?.ok ? r.value : range ? valueToDial(to, (range.low + range.high) / 2) : null);
  };
  const fromRange = from ? rangeFor(from, method) : null;
  const sourceError = from && value != null ? conversionSourceError(value, from, method) : null;
  return (
    <div className="group converter" role="region" aria-label="Grind-size converter">
      <CardHead title="Grind-size converter" info={<>Estimated from each grinder’s recommended range for the selected method. Use as a starting point and dial in to taste.</>} />
      <div className="tabs small" role="tablist" aria-label="Grind category">
        {METHODS.map((m) => (
          <button key={m} role="tab" aria-selected={method === m} className={method === m ? "on" : ""} onClick={() => setMethod(m)}>{METHOD_LABELS[m].split(" (")[0]}</button>
        ))}
      </div>
        <div className="field">
          <label htmlFor="cv-from">From grinder</label>
          <select id="cv-from" value={from?.id ?? ""} onChange={(e) => setFromId(e.target.value)}>
            {grinders.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="cv-value">Setting{from?.units ? ` (${from.units})` : ""}</label>
          <GrindInput id="cv-value" grinder={from} value={value} onChange={onValue} />
        </div>
      {from && !fromRange && (
        <div className="muted">
          {missingRange(from, method).message}{" "}
          {missingRange(from, method).reason === "no-data" && <button className="link" onClick={() => onEditGrinder(from.id)}>Edit grinder</button>}
        </div>
      )}
      {from && fromRange && sourceError && <p className="note" role="status">{sourceError.message}</p>}
      {from && fromRange && value != null && (!sourceError || sourceError.reason === "out-of-range") && (
        <ul className="conv" data-testid="converter-results">
          {grinders.filter((g) => g.id !== from.id).map((g) => {
            const r = convertSetting(value, from, g, method);
            return (
              <li key={g.id} data-grinder={g.id}>
                <span>{g.name}</span>
                {r.ok ? (
                  <strong>{r.display}{fmtDialReference(r.value, g) ? <span className="muted"> · {fmtDialReference(r.value, g)}</span> : null}{r.clamped ? <span className="muted"> (at a grinder limit)</span> : null}</strong>
                ) : !canGrind(g, method) ? (
                  <span className="muted" title={r.message} aria-label={`${g.name} can't do ${METHOD_LABELS[method]}`}>—</span>
                ) : (
                  <span className="muted">
                    {r.message}{r.reason === "no-data" && <> <button className="link" onClick={() => onEditGrinder(g.id)}>Edit grinder</button></>}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
