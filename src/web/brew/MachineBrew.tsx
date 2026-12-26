// "At the machine": what to do at a brewer that brews by itself once started (gear `automatic`, a drip coffee maker), in place of the
// step timer. Its time only counts up, and is optional: a slow or fast brew says something about the grind.
import { useEffect, useRef } from "react";
import { MetricCards } from "../cards";
import { fmtTime, useTemp } from "../ui";
import { fmtG, machineSteps, type Step } from "../../shared/brew";
import { againstTarget, fmtTarget } from "../../shared/target";

/** The running time against the target. It changes every second past it, so a screen reader is told only when it gets there and when it's past. */
export function TargetNow({ target, at, started = true, className, testId }: { target: number; at: ReturnType<typeof againstTarget>; started?: boolean; className: string; testId: string }) {
  const t = fmtTarget(target), state = !started || at.state === "short" ? "before" : at.state === "in" ? "in" : "past";
  const said = state === "in" ? `On target (${t})` : state === "past" ? `Past the target (${t})` : "";
  return <>
    <div className={`${className} ${state}`} data-testid={testId}>{state === "before" ? `Target ${t}` : state === "past" ? `${said} by ${at.diff} s` : said}</div>
    <span className="sr-only" role="status" data-testid={`${testId}-said`}>{said}</span>
  </>;
}

export function MachineBrewScreen({ brewer, dose, water, grind, blade = "", grinderName, grindSecondary, tempC, steps, bag, ground = false, waterName, filter, target, margin, elapsed, stopped, onStart, onStop, onClear, onTimer }: {
  brewer: string; dose: number; water: number; grind: string; /** On a blade grinder: bladeHow, said instead of a setting. */ blade?: string; grinderName: string | null; grindSecondary: string; tempC: number | null; steps: Step[];
  bag: string | null; /** Bought ground: weigh it, don't grind it. */ ground?: boolean; waterName: string | null; /** The coffee filter(s) in words; null = not recorded, "" = none. */ filter: string | null; target: number | null; margin: number;
  /** Seconds since Start timing; null = not timing. */ elapsed: number | null; stopped: boolean;
  onStart: () => void; onStop: () => void; onClear: () => void; onTimer: () => void;
}) {
  const temp = useTemp();
  // Started: its clock and Stop come into view (they can be below the fold on a phone on its side).
  const time = useRef<HTMLElement>(null), timing = elapsed != null;
  useEffect(() => { if (timing) time.current?.scrollIntoView({ block: "nearest" }); }, [timing]);
  const { before, fill, after, pours } = machineSteps(steps, water);
  const at = elapsed != null && target != null ? againstTarget(elapsed, target, margin) : null;
  return (
    <div className="stack" data-testid="machine-brew">
      <MetricCards label={`At ${brewer}`} tiles={[
        { key: "dose", label: "Coffee", value: fmtG(dose), unit: "g" },
        { key: "water", label: "Water", value: fmtG(water), unit: "g" },
      ]} />
      {pours > 0 && <p className="note" data-testid="machine-pours">This recipe has {pours} pours to do by hand. {brewer} pours by itself, so they're left out here. To pour yourself, <button type="button" className="link" onClick={onTimer}>use the step timer</button>.</p>}
      <section className="card">
        <ol className="aiden-do">
          {before.map((s, i) => <li key={`before-${i}`} data-testid="machine-before">{s.label}{s.detail ? <span className="muted"> · {s.detail}</span> : null}</li>)}
          {ground ? <li>Weigh <b>{fmtG(dose)} g</b> of {bag ? `${bag} (already ground)` : "ground coffee"}.</li> : <li>Grind <b>{fmtG(dose)} g</b>{bag ? <> of {bag}</> : null}{grind && !blade ? <> at <b>{grind}</b></> : null}{grindSecondary ? ` (secondary: ${grindSecondary})` : ""}{grinderName ? ` on ${grinderName}` : ""}{blade ? <> <b>{blade}</b></> : null}.</li>}
          <li>Put {filter ? <b>{filter}</b> : filter == null ? "the filter" : null}{filter === "" ? "the coffee" : " and the coffee"} in the basket, and the carafe in place.</li>
          <li>Fill the brewer with <b>{fmtG(water)} g</b> of water{waterName ? ` (${waterName})` : ""}.{fill && <span className="muted"> {fill}</span>}</li>
          {tempC != null && <li>If it lets you choose the temperature, set <b>{temp.fmt(tempC)}</b>.</li>}
          <li>Start the brewer. It does the rest.</li>
          {after.map((s, i) => <li key={i} data-testid="machine-step">{s.label}{s.detail ? <span className="muted"> · {s.detail}</span> : null}{s.atSec ? <span className="muted"> · about {fmtTime(s.atSec)} in</span> : null}</li>)}
        </ol>
      </section>
      <section className="card machine-time" ref={time}>
        {elapsed == null ? <>
          <button type="button" onClick={onStart} data-testid="machine-start">Start timing</button>
          <p className="hint">Optional. Tap it as you start the brewer, and the time goes in the log{target != null ? ` next to the target of ${fmtTarget(target)}` : ""}.</p>
        </> : <>
          <div className="clock" data-testid="machine-clock">{fmtTime(elapsed)}</div>
          {target != null && at && <TargetNow className="small muted" testId="machine-target" target={target} at={at} />}
          {stopped ? <button type="button" className="link" onClick={onClear}>Clear the time</button> : <button type="button" onClick={onStop} data-testid="machine-stop">Stop when it's done</button>}
        </>}
      </section>
      <p className="hint">Tap <b>Log brew</b> when it's done. You can leave the app meanwhile: this screen is kept for three hours.</p>
      <div><button type="button" className="link" onClick={onTimer}>Use the step timer instead</button></div>
    </div>
  );
}
