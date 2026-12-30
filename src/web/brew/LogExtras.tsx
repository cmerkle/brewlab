// What the Brew Log shows between the brews: caffeine you didn't brew and coffee used without a brew. Never counted as brews.
import { useEffect, useState } from "react";
import { api, type Bag, type CaffeineDrink, type CoffeeUse } from "../api";
import { fmtDate, Menu, useData } from "../ui";
import { BREW_FACETS, type BrewItem } from "../../shared/brewfilter";
import { fold, type DateDef, type FacetDef } from "../../shared/filters";
import { CaffeineDrinkDialog } from "../insights/CaffeineDrink";
import { reopenFor } from "../reopen";
import { useDelete } from "./useDelete";
import { EditUseDialog, UseCoffeeDialog } from "./UseCoffee";

export type LogExtra = { key: string; brewedAt: string; name: string } & ({ drink: CaffeineDrink; use?: undefined } | { use: CoffeeUse; drink?: undefined });
export type LogItem = { brewedAt: string; brew?: BrewItem; extra?: LogExtra };
/** The Brew Log's filters: the brews' own, which the other entries have none of, and what kind of entry it is. */
export const LOG_FACETS: readonly FacetDef<LogItem>[] = [
  { id: "entry", label: "Entry", get: (x) => (x.brew ? "Brew" : x.extra?.drink ? "Caffeine" : "Use coffee") },
  ...BREW_FACETS.map((f): FacetDef<LogItem> => ({ ...f, get: (x) => (x.brew ? f.get(x.brew) : null) })),
];
export const LOG_DATES: readonly DateDef<LogItem>[] = [{ id: "brewed", label: "Date", get: (x) => x.brewedAt }];

/** Kept for the session, so coming back to the page finds its place. */
const kept = new Map<string, { drinks: CaffeineDrink[]; uses: CoffeeUse[] }>();

/** `bags` = the loaded bags: read again when they change. `who` = "me" or a person's id; `mine` = the signed-in person's id. Newest first. */
export function useLogExtras(who: string, mine: number | undefined, bags: Bag[]): { list: LogExtra[]; reload: () => Promise<void> } {
  const key = `${mine}:${who}`;
  const [got, setGot] = useState<{ key: string; drinks: CaffeineDrink[]; uses: CoffeeUse[] } | null>(null);
  const load = async () => {
    const q = who === "me" ? "" : `?who=${who}`;
    const [drinks, uses] = await Promise.all([api.get<CaffeineDrink[]>(`/api/caffeine-drinks${q}`), api.get<CoffeeUse[]>(`/api/coffee-uses${q}`)]);
    kept.set(key, { drinks, uses });
    return { key, drinks, uses };
  };
  useEffect(() => {
    let live = true;
    load().then((x) => { if (live) setGot(x); }, () => {});
    return () => { live = false; };
  }, [key, bags]); // a use, or one the assistant added, changes the bags
  // eslint-disable-line react-hooks/exhaustive-deps
  const now = got?.key === key ? got : kept.get(key);
  const list: LogExtra[] = now ? [
    ...now.drinks.map((drink) => ({ key: `drink-${drink.id}`, brewedAt: drink.drankAt, name: drink.name, drink })),
    ...now.uses.map((use) => ({ key: `use-${use.id}`, brewedAt: use.usedAt, name: bags.find((b) => b.id === use.inventoryId)?.name ?? use.coffee ?? "Coffee", use })),
  ].sort((a, b) => Date.parse(b.brewedAt) - Date.parse(a.brewedAt)) : [];
  return { list, reload: () => load().then(setGot, () => {}) };
}

export const extraWords = (x: LogExtra) => (x.drink ? `Caffeine · ${Math.round(x.drink.mg).toLocaleString()} mg` : `Used without a brew · ${x.use.grams} g`);
/** Their total, to the tenth of a gram each is kept at. */
export const usedTotal = (list: readonly LogExtra[]) => (Math.round(list.reduce((a, x) => a + (x.use?.grams ?? 0), 0) * 10) / 10).toLocaleString();
export const extraMatches = (x: LogExtra, query: string) => {
  const hay = fold(`${x.name} ${extraWords(x)} ${fmtDate(x.brewedAt)}`);
  return fold(query).split(/\s+/).every((w) => hay.includes(w));
};

/** The form open for one: a new one, a copy, or a change. */
export type ExtraForm = { kind: "use"; copy?: CoffeeUse } | { kind: "caffeine"; copy?: CaffeineDrink; drink?: CaffeineDrink } | { kind: "edit-use"; use: CoffeeUse; name: string };
const KEPT = "log-entry";
export const reopenedExtra = () => (reopenFor([KEPT])?.state ?? null) as (ExtraForm & { typed?: any }) | null;
export function ExtraDialog({ form, onClose, onSaved }: { form: ExtraForm & { typed?: any }; onClose: () => void; onSaved: () => void }) {
  const { typed, ...state } = form, all = { keep: { kind: KEPT, id: null, state }, typed, onClose, onSaved };
  return form.kind === "use" ? <UseCoffeeDialog copy={form.copy} {...all} /> : form.kind === "caffeine" ? <CaffeineDrinkDialog drink={form.drink} copy={form.copy} {...all} /> : <EditUseDialog use={form.use} name={form.name} {...all} />;
}

/** One of them as a short entry: a tap changes it. */
export function ExtraEntry({ x, when, readOnly, onEdit, onDuplicate, onGone }: { x: LogExtra; when: { day: number; month: string; weekday: string; time: string }; readOnly: boolean; onEdit: () => void; onDuplicate: () => void; onGone: () => void }) {
  const del = useDelete();
  const remove = async () => { if (await (x.drink ? del.drink(x.drink) : del.use(x.use))) onGone(); };
  const body = <>{readOnly && <span className="sr-only">{`${fmtDate(x.brewedAt)} ${when.time}: `}</span>}<span className="brew-title">{x.name}</span><span className="small muted">{extraWords(x)}</span></>;
  return (
    <li className="card entry entry-extra" data-testid={x.key}>
      <div className="entry-date" aria-hidden="true"><span className="entry-day">{when.day}</span><span>{when.month}</span><span className="muted">{when.weekday}</span><span className="entry-time muted">{when.time}</span></div>
      <div className="entry-main">
        <div className="entry-top">
          {readOnly ? <div className="brew-open">{body}</div> : <button type="button" className="brew-open" onClick={onEdit} aria-label={`Edit ${x.name}, ${extraWords(x)}, ${fmtDate(x.brewedAt)} ${when.time}`}>{body}</button>}
          {!readOnly && <Menu label={`More actions for ${x.name}, ${fmtDate(x.brewedAt)} ${when.time}`} items={[{ label: "Edit", onClick: onEdit }, { label: "Duplicate", onClick: onDuplicate, testId: "duplicate" }, { label: "Delete", danger: true, onClick: () => void remove(), testId: "delete" }]} />}
        </div>
      </div>
    </li>
  );
}
