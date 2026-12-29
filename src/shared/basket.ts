// A brewer's baskets (an espresso machine's single, double and triple): a list on the brewer, and the one a recipe or brew used.
// The Aiden's Single-serve / Batch switch isn't one of these: it belongs to its brew profile (owner, 2026-12-29).
import type { FilterFit } from "./coffeefilter.js";

/** `grams`: how much coffee it's made for. `fit`: the filter shape it takes, when it isn't every shape the brewer does. */
export interface Basket { id: string; name: string; grams: number | null; fit: string | null }
/** The one a recipe asks for or a brew used. The name and size stay when the basket or its brewer is deleted (`id` null). */
export type BasketUsed = { id: string | null; name: string; grams: number | null } | null;
export const MAX_BASKETS = 12;

const key = (s: string) => s.trim().toLowerCase();
const gramsOf = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const parsed = (raw: unknown) => { if (typeof raw !== "string") return raw; try { return JSON.parse(raw); } catch { return null; } };

/** The stored column (JSON text) or an already parsed one; anything else = not recorded. */
export function readBasket(raw: unknown): BasketUsed {
  const v = parsed(raw) as any;
  return v && typeof v === "object" && typeof v.name === "string" && v.name.trim() ? { id: typeof v.id === "string" && v.id ? v.id : null, name: v.name.trim(), grams: gramsOf(v.grams) } : null;
}
/** A brewer's list; null = never said. */
export function readBaskets(raw: unknown): Basket[] | null {
  const v = parsed(raw);
  return Array.isArray(v) ? v.flatMap((x) => { const b = readBasket(x); return b?.id ? [{ id: b.id, name: b.name, grams: b.grams, fit: typeof x.fit === "string" && x.fit ? x.fit : null }] : []; }) : null;
}
/** As saved: names trimmed, one each, and every one with an id of its own that stays when it's renamed. */
export function tidyBaskets(list: readonly { id?: string | null; name: string; grams?: number | null; fit?: string | null }[]): Basket[] {
  const out: Basket[] = [], ids = new Set(list.map((b) => b.id).filter(Boolean));
  for (const b of list) {
    const name = b.name.trim();
    if (!name || out.some((x) => key(x.name) === key(name))) continue;
    let id = b.id && !out.some((x) => x.id === b.id) ? b.id : null;
    for (let base = key(name).replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "") || "basket", n = 1; !id; n++) { const to = n > 1 ? `${base}-${n}` : base; if (!ids.has(to)) { id = to; ids.add(to); } }
    out.push({ id, name, grams: gramsOf(b.grams), fit: b.fit || null });
  }
  return out.slice(0, MAX_BASKETS);
}
/** Ones to add, or to change the size of, by name; the rest stay as they are. */
export const mergeBaskets = (was: readonly Basket[] | null | undefined, add: readonly { name: string; grams: number | null }[]): { id: string | null; name: string; grams: number | null; fit: string | null }[] => [
  ...(was ?? []).map((b) => { const x = add.find((y) => key(y.name) === key(b.name)); return x?.grams != null ? { ...b, grams: x.grams } : b; }),
  ...add.filter((x) => x.name.trim() && !was?.some((b) => key(b.name) === key(x.name))).map((x) => ({ id: null, name: x.name.trim(), grams: x.grams, fit: null })),
];
const size = (g: number) => `${Math.round(g * 10) / 10} g`;
/** "Double (18 g)"; a name that already says its size isn't repeated. Null when not recorded. */
export const basketWords = (raw: unknown): string | null => {
  const b = readBasket(raw);
  return b && (b.grams == null || new RegExp(`(^|\\D)${String(b.grams).replace(".", "\\.")}\\s*g`, "i").test(b.name) ? b.name : `${b.name} (${size(b.grams)})`);
};
/** Those words read back ("Double (18 g)"), or any other name for one. */
export const readBasketWords = (s: string | null): BasketUsed => {
  const m = s?.trim().match(/^(.+?) \((\d+(?:\.\d+)?) g\)$/);
  return readBasket(m ? { name: m[1], grams: Number(m[2]) } : { name: s ?? "" });
};
export const usedBasket = (b: Basket): NonNullable<BasketUsed> => ({ id: b.id, name: b.name, grams: b.grams });
/** The brewer's own basket a recipe or brew means: by id, else by name (from another install, or CoffeeJSON). */
export const basketOn = (baskets: readonly Basket[] | null | undefined, used: { id?: string | null; name?: string | null } | null | undefined): Basket | null =>
  (used && (baskets?.find((b) => used.id != null && b.id === used.id) ?? baskets?.find((b) => used.name && key(b.name) === key(used.name)))) || null;
/** Equal for the same basket; null when not recorded. By name and size: ids are the brewer's own. */
export const basketKey = (raw: unknown): string | null => { const b = readBasket(raw); return b && `${key(b.name)}|${b.grams ?? ""}`; };
/** The same, whatever size it was recorded at: correcting a basket's size leaves past brews' (names follow a rename). For brews on one brewer. */
export const basketNameKey = (raw: unknown): string | null => { const b = readBasket(raw); return b && key(b.name); };
/** Whether two brews on the same brewer used the same one as far as both say. */
export const sameBasket = (a: unknown, b: unknown) => { const x = basketNameKey(a), y = basketNameKey(b); return x == null || y == null || x === y; };

/** The most coffee that goes in it (`room` over its size), or null when its size isn't known. */
export const basketMost = (raw: unknown, room: number): number | null => { const g = readBasket(raw)?.grams; return g == null ? null : g + room; };
/** What to say when the dose is more than the basket is made for (`room` grams over is fine: catalog/brew-vocab.json), else null. */
export const basketFull = (raw: unknown, doseG: number | null | undefined, room: number): string | null => {
  const b = readBasket(raw);
  return b?.grams != null && doseG != null && doseG > b.grams + room + 1e-6 ? `${size(doseG)} may not fit: ${b.name} is made for ${size(b.grams)}.` : null;
};
/** The brewer as this basket makes it: only the filter shape the basket takes. */
export const withBasket = <G extends { filterFits?: FilterFit[] | null; baskets?: Basket[] | null }>(brewer: G | null, used: BasketUsed | undefined): G | null => {
  const fit = brewer && basketOn(brewer.baskets, used)?.fit;
  return fit ? { ...brewer!, filterFits: [{ fit }] } : brewer;
};

export interface BasketStart { basket: BasketUsed; why: "recipe" | "last" | "only" | null }
/** What a brew starts with: the recipe's, else the last used on this brewer, else its only one. One the brewer doesn't have isn't filled in. */
export function startBasket(o: { plan: BasketUsed | undefined; brewer: { id: string; baskets?: Basket[] | null } | null; brews: readonly { brewerId: string | null; brewedAt: string; basket?: BasketUsed }[] }): BasketStart {
  const has = o.brewer?.baskets ?? [], own = basketOn(has, o.plan);
  if (own) return { basket: usedBasket(own), why: "recipe" };
  if (!o.brewer || !has.length) return { basket: null, why: null };
  const last = o.brews.filter((b) => b.brewerId === o.brewer!.id && b.basket && basketOn(has, b.basket)).reduce<{ brewedAt: string; basket?: BasketUsed } | null>((m, b) => (!m || b.brewedAt > m.brewedAt ? b : m), null);
  if (last) return { basket: usedBasket(basketOn(has, last.basket)!), why: "last" };
  return has.length === 1 ? { basket: usedBasket(has[0]), why: "only" } : { basket: null, why: null };
}
