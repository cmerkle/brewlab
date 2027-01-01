import { gearEditArg } from "../brew/Gear";
import type React from "react";
import type { ReactNode } from "react";
import type { Brew, Gear } from "../api";
import { fmtDate, fmtRating, FullScreen, useMoney } from "../ui";
import { SliderDots } from "../brew/Advice";
import type { SliderDef } from "../../shared/suggest";
import { ROASTER_NOTE_SCALE } from "../../shared/roaster-notes";
import { caffeineShareMg, type CaffeineDrink } from "../../shared/caffeine";
import { CaffeineInfo } from "../CaffeineInfo";
import { gramsOf, type InsightBag, type InsightUse } from "../../shared/insights";
import * as T from "../../shared/taste";
import { blendWords } from "../../shared/composition";

/** Gear, or a coffee filter (its `id` is then its address on the Gear page, `filter_12`). */
export type Owned = Pick<Gear, "name" | "kind" | "price" | "acquiredDate" | "retiredDate"> & { id: string; type: Gear["type"] | "filter" };
type Cup = Brew & { bag?: Pick<InsightBag, "name"> | null };
export type Drill = {
  title: string; sub?: string; period?: string; noun?: "brew" | "cup"; testId?: string;
  cups?: Cup[]; bags?: InsightBag[]; uses?: InsightUse[]; coverage?: string; coffeeGrams?: boolean;
  caffeine?: boolean;
  /** All on one day, which the heading names: rows say the time instead. */
  oneDay?: boolean;
  /** Caffeine from drinks nobody brewed here. */
  drinks?: CaffeineDrink[];
  /** Gear and filters bought, with what they cost. */
  gear?: Owned[];
  /** The cups in parts, each under its own heading (a filter's: by what it was used with); together they are `cups`. */
  groups?: { label: string; cups: Cup[] }[];
  chart?: ReactNode; scales?: SliderDef[];
};

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Let FullScreen remove the drill's history entry before opening the selected item. */
export function afterDrill(close: () => void, open: () => void) {
  const go = () => {
    window.clearTimeout(fallback);
    window.removeEventListener("popstate", go);
    open();
  };
  window.addEventListener("popstate", go);
  const fallback = window.setTimeout(go, 400);
  close();
}

/** The list a brew or bag was opened from, so Back brings it back: its number is on the page's history entry (a tab tapped again starts clean). */
let left: { id: number; d: Drill } | null = null, lists = 0;
export const drillLeft = (): Drill | null => (left && history.state?.brewlabDrill === left.id ? left.d : null);
const leave = (d: Drill, open: () => void) => () => {
  left = { id: ++lists, d };
  history.replaceState({ ...history.state, brewlabDrill: left.id }, "");
  open();
};

/** The cups behind a mark, newest first; each opens its brew. */
export function DrillSheet({ d, onClose, onOpen, onDrink }: { d: Drill; onClose: () => void; onOpen: (b: Brew) => void; /** Edits one of your `drinks`. */ onDrink?: (x: CaffeineDrink) => void }) {
  const newest = (l: Cup[]) => [...l].sort((a, b) => b.brewedAt.localeCompare(a.brewedAt));
  const list = newest(d.cups ?? []);
  const money = useMoney(), bought = d.bags || d.gear;
  const link = (hash: string) => ({ href: hash, onClick: (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    afterDrill(onClose, leave(d, () => { location.hash = hash; }));
  } });
  const when = (at: string) => (d.caffeine ? new Date(at).toLocaleString(undefined, { ...(d.oneDay ? {} : { dateStyle: "medium" }), timeStyle: "short" }) : fmtDate(at));
  const rows = (cups: Cup[]) => (
    <ul className="taste-cups">
      {cups.map((b) => (
        <li key={b.id}>
          <button type="button" className="taste-cup" onClick={() => afterDrill(onClose, leave(d, () => onOpen(b)))}>
            <span>{b.bag?.name ?? b.coffee ?? "A coffee"}<span className="muted small">{when(b.brewedAt)}{b.recipeName ? ` · ${b.recipeName}` : ""}{d.coffeeGrams ? ` · ${gramsOf(b).toLocaleString(undefined, { maximumFractionDigits: 2 })} g of coffee` : ""}{d.caffeine ? ` · ${Math.round(caffeineShareMg(b))} mg estimated` : ""}</span>
              {d.scales?.length ? (
                <span className="taste-cup-scale" data-testid="drill-scale">
                  <SliderDots values={b.sliders ?? undefined} defs={d.scales.filter((def) => def.id !== ROASTER_NOTE_SCALE.id)} />
                  {d.scales.some((def) => def.id === ROASTER_NOTE_SCALE.id) && b.roasterNoteScore != null &&
                    <span className="muted small">{ROASTER_NOTE_SCALE.label}: {Number(b.roasterNoteScore.toFixed(2))}/5</span>}
                  {d.scales.filter((def) => T.answerOf(b, def.id) == null).map((def) => <span key={def.id} className="muted small">{def.label}: not answered</span>)}
                </span>
              ) : null}
            </span>
            <span className="taste-cup-rating">{b.rating != null ? `${fmtRating(b.rating)}★` : b.share === 0 ? null : <span className="muted small">not rated</span>}</span>
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <FullScreen title={d.title} onClose={onClose}>
      <div className="stack" data-testid={d.testId ?? "taste-drill"}>
        {d.sub && <p className="muted small">{d.sub}</p>}
        <p className={d.caffeine ? "row muted small" : "muted small"}>{[d.period, bought ? [d.bags?.length ? plural(d.bags.length, "bag") : null, ...["gear", "filter"].map((t) => { const n = d.gear?.filter((g) => (g.type === "filter") === (t === "filter")).length; return n ? (t === "gear" ? `${plural(n, "piece")} of gear` : plural(n, "filter pack")) : null; })].filter(Boolean).join(" and ") : d.drinks?.length && !list.length ? null : plural(list.length, d.noun ?? "cup"), d.drinks?.length ? `${plural(d.drinks.length, "drink")} you didn't brew` : null,
          !d.period && !bought ? plural(T.coffeesIn(list), "coffee") : null].filter(Boolean).join(" · ")}{d.caffeine && <CaffeineInfo />}</p>
        {d.scales?.length ? (
          <p className="small" data-testid="drill-scale-avg">
            {d.scales.map((def, i) => {
              const v = list.map((b) => T.answerOf(b, def.id)).filter((x): x is number => x != null);
              const m = v.length ? v.reduce((a, x) => a + x, 0) / v.length : null;
              return <span key={def.id}>{i ? " · " : ""}{def.label}: <strong>{m != null ? m.toFixed(1) : "—"}</strong>{m != null ? ` across these cups (${T.scaleWord(def, Math.round(m))})` : ""}</span>;
            })}
          </p>
        ) : null}
        {d.coverage && <p className="muted small">{d.coverage}</p>}
        {d.uses?.length ? <p className="muted small">{plural(d.uses.length, "Use coffee tap")} · {d.uses.reduce((sum, u) => sum + u.grams, 0).toLocaleString(undefined, { maximumFractionDigits: 1 })} g</p> : null}
        {d.chart}
        {d.bags && <ul className="taste-cups">
          {d.bags.map((b) => <li key={b.id}>
            <a className="taste-cup" {...link(`#/brew/stash/bag-${b.id}`)}>
              <span>{b.name}
                {b.roaster && <span className="muted small">{b.roaster}</span>}
                {bagLine(b) && <span className="muted small">{bagLine(b)}</span>}
              </span>
              <span className="taste-cup-rating muted small">{bagState(b)}</span>
            </a>
          </li>)}
        </ul>}
        {d.drinks && d.drinks.length > 0 && <ul className="taste-cups" data-testid="drill-drinks">
          {d.drinks.map((x) => {
            const body = <span>{x.name}<span className="muted small">{when(x.drankAt)} · {Math.round(x.mg).toLocaleString()} mg</span></span>;
            return <li key={x.id}>{onDrink ? <button type="button" className="taste-cup" aria-label={`Edit ${x.name}, ${Math.round(x.mg)} mg`} onClick={() => afterDrill(onClose, () => onDrink(x))}>{body}<span className="taste-cup-edit small">Edit</span></button> : <div className="taste-cup">{body}</div>}</li>;
          })}
        </ul>}
        {d.gear && d.gear.length > 0 && <ul className="taste-cups">
          {d.gear.map((g, i) => <li key={`${g.id}-${i}`}>
            <a className="taste-cup" {...link(`#/brew/gear/${g.type === "filter" ? g.id : gearEditArg(g.id)}`)}>
              <span>{g.name}<span className="muted small">{[g.kind, g.acquiredDate && fmtDate(g.acquiredDate)].filter(Boolean).join(" · ")}</span></span>
              <span className="taste-cup-rating muted small">{g.price != null ? money.fmt(g.price) : ""}</span>
            </a>
          </li>)}
        </ul>}
        {d.groups ? d.groups.map((g) => (
          <section key={g.label} className="drill-group" data-testid="drill-group">
            <h3>{g.label} <span className="muted">· {plural(g.cups.length, d.noun ?? "cup")}{averageOf(g.cups)}</span></h3>
            {rows(newest(g.cups))}
          </section>
        )) : rows(list)}
      </div>
    </FullScreen>
  );
}

/** " · 4.2★ average" over a group's rated cups; nothing when none is. */
const averageOf = (cups: Cup[]) => {
  const rated = cups.filter((c) => c.rating != null);
  return rated.length ? ` · ${(rated.reduce((a, c) => a + c.rating!, 0) / rated.length).toFixed(1)}★ average` : "";
};

/** A bag row's coffee line: a blend's components, else its origin, then process and roast. */
const bagLine = (b: InsightBag) => [blendWords(b) ?? b.origin, b.processMethod, b.roastLevel].filter(Boolean).join(" · ");
/** Where the bag is, from its dates (the Stash's unopened → open → finished). */
const bagState = (b: InsightBag) => (b.finishedDate ? "Finished" : b.openedDate ? "Open" : "Unopened");
