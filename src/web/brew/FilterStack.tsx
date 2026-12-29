// The filter stack (owner's choice 2026-12-27): where a filter can go over or under the coffee, the filters and the coffee as they sit in
// the brewer, drawn from the side. Drag one by its picture; tap it to move it to the other side of the coffee; arrow keys move it a place.
import { useId, useState, type ReactNode } from "react";
import { Grip, useDragRows } from "../dragRows";
import { useData } from "../ui";
import type { CoffeeFilter } from "../api";
import { asksPlace, type FiltersUsed, type UsedFilter } from "../../shared/coffeefilter";
import type { Method } from "../../shared/grind";
import { methodOf } from "../grindui";
import { useBrewVocab } from "./Advice";
import { RemoveButton } from "../parts";

type Look = Pick<CoffeeFilter, "material" | "color">;
/** The filter's own look; one that's gone (or isn't shared with you) is drawn as white paper. */
const lookOf = (f: UsedFilter, all: CoffeeFilter[]): Look => all.find((x) => (f.id != null ? x.id === f.id : x.name === f.name)) ?? { material: "paper", color: "white" };

/** A disc from the side: paper thin with a crimped rim, metal thicker with its holes, cloth woven. */
function FilterArt({ look }: { look: Look }) {
  const id = useId().replace(/[^\w-]/g, ""), kind = look.material === "paper" && look.color === "natural" ? "natural" : look.material, h = look.material === "metal" ? 6 : look.material === "cloth" ? 4 : 2.5;
  return (
    <svg className={`stack-art is-${kind}`} viewBox="0 0 76 40" width="76" height="40" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-s`} x1="0" x2="1"><stop offset="0" className="art-shade" /><stop offset=".35" className="art-face" /><stop offset="1" className="art-shade" /></linearGradient>
        <pattern id={`${id}-m`} width="5" height="3" patternUnits="userSpaceOnUse"><ellipse cx="1.3" cy=".8" rx=".95" ry=".55" className="art-mark" /><ellipse cx="3.8" cy="2.3" rx=".95" ry=".55" className="art-mark" /></pattern>
        <pattern id={`${id}-w`} width="4" height="2.4" patternUnits="userSpaceOnUse"><path d="M0 0L4 2.4M4 0L0 2.4" className="art-weave" /></pattern>
      </defs>
      <path d={`M6 18v${h}a32 9.5 0 0 0 64 0v-${h}z`} fill={`url(#${id}-s)`} />
      <ellipse cx="38" cy="18" rx="32" ry="9.5" className="art-top" />
      {look.material === "metal" ? <ellipse cx="38" cy="18" rx="27" ry="7.4" fill={`url(#${id}-m)`} />
        : look.material === "cloth" ? <ellipse cx="38" cy="18" rx="31" ry="9" fill={`url(#${id}-w)`} />
        : <ellipse cx="38" cy="18" rx="28.5" ry="8" className="art-crimp" />}
      <path d="M9 14.6a32 9.5 0 0 1 58 0" className="art-light" />
    </svg>
  );
}

/** Grounds on the bed: fixed, so it's the same bed every time it's drawn. [x, y, size, light?] */
const TOP_GROUNDS = [[17, 14, 1.2, 1], [24, 18, 1.5, 0], [30, 11, 1.1, 1], [35, 16, 1.4, 0], [40, 20, 1.2, 1], [46, 12, 1.5, 0], [51, 17, 1.1, 1], [57, 14, 1.4, 0], [27, 21, 1, 0], [61, 18, 1, 1], [44, 16, .9, 1], [20, 17, .8, 0]];
const SIDE_GROUNDS = [[11, 25, 1.3, 1], [16, 33, 1.5, 0], [21, 28, 1, 1], [26, 38, 1.4, 1], [31, 31, 1.2, 0], [36, 41, 1.2, 1], [41, 33, 1.5, 0], [46, 38, 1, 1], [52, 30, 1.3, 1], [57, 36, 1.4, 0], [62, 28, 1.1, 1], [66, 33, 1.2, 0], [34, 27, .9, 1], [49, 43, 1.1, 0], [24, 44, 1, 0], [13, 39, .9, 1], [61, 41, .9, 1]];
function CoffeeArt() {
  const id = useId().replace(/[^\w-]/g, "");
  const dots = (l: number[][]) => l.map(([x, y, r, light], i) => <circle key={i} cx={x} cy={y} r={r} className={light ? "bed-light" : "bed-dark"} />);
  return (
    <svg className="stack-art is-coffee" viewBox="0 0 76 60" width="76" height="60" aria-hidden="true">
      <defs><linearGradient id={`${id}-b`} x1="0" x2="1"><stop offset="0" className="bed-shade" /><stop offset=".35" className="bed-face" /><stop offset="1" className="bed-shade" /></linearGradient></defs>
      <path d="M6 16v26a32 9.5 0 0 0 64 0V16z" fill={`url(#${id}-b)`} />{dots(SIDE_GROUNDS)}
      <ellipse cx="38" cy="16" rx="32" ry="9.5" className="bed-top" />{dots(TOP_GROUNDS)}
    </svg>
  );
}

/** Always drawn where a filter can go over or under the coffee, one filter too (owner's choice 2026-12-27); null elsewhere (its name says it). */
export function useStack(x: { filters?: FiltersUsed; method: Method | null; brewerId: string | null }): UsedFilter[] | null {
  const { gear } = useData(), vocab = useBrewVocab();
  return x.filters?.length && asksPlace(methodOf(x, gear), vocab) ? x.filters : null;
}
/** A brew's or recipe's stack, to look at. */
export function FilterStackView({ filters }: { filters: UsedFilter[] }) {
  const { filters: all } = useData();
  const rows = filters.flatMap((f) => Array.from({ length: f.n }, () => f)).reverse(), top = rows.filter((f) => f.place === "top"), under = rows.filter((f) => f.place !== "top");
  const row = (f: UsedFilter, i: number) => <li key={i} className="stack-row"><FilterArt look={lookOf(f, all)} /><span className="stack-name">{f.name}</span></li>;
  return <ol className="filter-stack is-still" aria-label="From the top down" data-testid="filter-stack-view">{top.map(row)}<li className="stack-row is-bed"><CoffeeArt /><span className="stack-name muted">Coffee</span></li>{under.map((f, i) => row(f, i + top.length))}</ol>;
}

const COFFEE = "coffee";
/**
 * `lines`: one per filter, from the bottom of the brewer up (as saved). `name(i)`: that line's name, which is its picker. The coffee stays put; everything
 * dragged past it changes `place`.
 */
export function FilterStack({ id, lines, onChange, onRemove, name }: { id: string; lines: UsedFilter[]; onChange: (l: UsedFilter[]) => void; onRemove: (i: number) => void; name: (i: number) => ReactNode }) {
  const { filters: all } = useData();
  const [said, setSaid] = useState("");
  // Two of the same are told apart by their turn, so a row keeps its element (and its focus) as it moves.
  const seen = new Map<string, number>();
  const keyed = lines.map((f, i) => { const k = `${f.id ?? f.name}`, n = (seen.get(k) ?? 0) + 1; seen.set(k, n); return { f, i, key: `${k}#${n}` }; });
  // From the top down, as it's looked at.
  const under = keyed.filter((x) => x.f.place !== "top").reverse(), over = keyed.filter((x) => x.f.place === "top").reverse();
  const order = [...over.map((x) => x.key), COFFEE, ...under.map((x) => x.key)];
  const rows = useDragRows<HTMLOListElement>(order, (next, key) => {
    const bed = next.indexOf(COFFEE), to = next.indexOf(key), by = (k: string) => keyed.find((x) => x.key === k)!.f;
    onChange(next.flatMap((k, i) => (k === COFFEE ? [] : [{ ...by(k), place: i < bed ? "top" as const : "bottom" as const }])).reverse());
    setSaid(`${by(key).name}: ${to < bed ? "on top of the coffee" : "under the coffee"}, ${to + 1 - (to > bed ? 1 : 0)} of ${lines.length} from the top`);
  });
  const row = (x: (typeof keyed)[number], i: number) => (
    <li key={x.key} data-row={x.key} data-place={x.f.place ?? "bottom"} className={`stack-row${rows.lifted(x.key) ? " is-lifted" : ""}`} style={{ transform: rows.shift(i) }}>
      <button type="button" className="stack-handle" data-testid={`${id}-move`} aria-label={`Move ${x.f.name}, ${x.f.place === "top" ? "on top of" : "under"} the coffee`} aria-describedby={`${id}-how`} {...rows.handle(x.key, () => rows.step(x.key, order.indexOf(COFFEE)))}>
        <Grip /><FilterArt look={lookOf(x.f, all)} />
      </button>
      <div className="stack-name">{name(x.i)}</div>
      <RemoveButton label={`Remove ${x.f.name}`} onClick={() => onRemove(x.i)} />
    </li>
  );
  return (
    <>
      <ol ref={rows.box} className={`filter-stack${rows.dragging ? " is-dragging" : ""}`} aria-label="From the top down" data-testid={`${id}-stack`}>
        {over.map((x, i) => row(x, i))}
        <li key={COFFEE} data-row={COFFEE} className="stack-row is-bed" style={{ transform: rows.shift(over.length) }}><span className="stack-handle"><CoffeeArt /></span><span className="stack-name muted">Coffee</span></li>
        {under.map((x, i) => row(x, over.length + 1 + i))}
      </ol>
      <span className="sr-only" id={`${id}-how`}>Drag it, or use the up and down arrow keys. Tap to move it to the other side of the coffee.</span>
      <span className="sr-only" aria-live="polite">{said}</span>
    </>
  );
}
