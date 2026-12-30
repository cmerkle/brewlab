// A brewer's baskets (an espresso machine's single and double, a drip machine's cone and flat one, an AeroPress's caps): a list on the brewer,
// each with the filters it takes, and the one a recipe or brew used. One model for every brewer (owner, 2026-12-29): the Aiden's two are in the
// list too, each saying which of the machine's modes it runs in.
import { BASKETS, BASKET_METHOD, type AidenBasket } from "./aiden.js";
import type { FilterFit } from "./coffeefilter.js";

/** `grams`: how much coffee it's made for. `fits`: the filter shapes it takes; null = never said, so any the brewer takes. `mode`: how an Aiden runs it. */
export interface Basket { id: string; name: string; grams: number | null; fits: string[] | null; mode?: AidenBasket }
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
const modeOf = (v: unknown) => (v === "ss" || v === "batch" ? { mode: v as AidenBasket } : {});
/** A brewer's list; null = never said. */
export function readBaskets(raw: unknown): Basket[] | null {
  const v = parsed(raw);
  return Array.isArray(v) ? v.flatMap((x) => { const b = readBasket(x); return b?.id ? [{ id: b.id, name: b.name, grams: b.grams, fits: Array.isArray(x.fits) ? x.fits.filter((f: unknown) => typeof f === "string" && f) : typeof x.fit === "string" && x.fit ? [x.fit] : null, ...modeOf(x.mode) }] : []; }) : null;
}
/** As saved: names trimmed, one each, and every one with an id of its own that stays when it's renamed. */
export function tidyBaskets(list: readonly { id?: string | null; name: string; grams?: number | null; fits?: readonly string[] | null; mode?: AidenBasket | null }[]): Basket[] {
  const out: Basket[] = [], ids = new Set(list.map((b) => b.id).filter(Boolean));
  for (const b of list) {
    const name = b.name.trim();
    if (!name || out.some((x) => key(x.name) === key(name))) continue;
    let id = b.id && !out.some((x) => x.id === b.id) ? b.id : null;
    for (let base = key(name).replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "") || "basket", n = 1; !id; n++) { const to = n > 1 ? `${base}-${n}` : base; if (!ids.has(to)) { id = to; ids.add(to); } }
    out.push({ id, name, grams: gramsOf(b.grams), fits: b.fits ? [...new Set(b.fits.filter(Boolean))] : null, ...modeOf(b.mode) });
  }
  return out.slice(0, MAX_BASKETS);
}
/** Ones to add, or to change the size of, by name; the rest stay as they are. */
export const mergeBaskets = (was: readonly Basket[] | null | undefined, add: readonly { name: string; grams: number | null }[]): { id: string | null; name: string; grams: number | null; fits: string[] | null; mode?: AidenBasket }[] => [
  ...(was ?? []).map((b) => { const x = add.find((y) => key(y.name) === key(b.name)); return x?.grams != null ? { ...b, grams: x.grams } : b; }),
  ...add.filter((x) => x.name.trim() && !was?.some((b) => key(b.name) === key(x.name))).map((x) => ({ id: null, name: x.name.trim(), grams: x.grams, fits: null })),
];
/** The filters a brewer takes, from its baskets: every shape one of them does, and on an Aiden the grind category of the only mode it goes in.
 *  `own`: what the brewer says itself, for baskets that never said theirs. */
export function fitsOf(baskets: readonly Basket[] | null | undefined, own: readonly FilterFit[] | null | undefined): FilterFit[] | null {
  if (!baskets?.some((b) => b.fits)) return own ? [...own] : null;
  const all = [...new Set(baskets.flatMap((b) => b.fits ?? (own ?? []).map((x) => x.fit)))];
  return all.map((fit) => {
    const modes = new Set(baskets.filter((b) => (b.fits ? b.fits.includes(fit) : own?.some((x) => x.fit === fit))).map((b) => b.mode));
    const [only] = modes, was = own?.find((x) => x.fit === fit)?.methods;
    return modes.size === 1 && only ? { fit, methods: [BASKET_METHOD[only]] } : !baskets.some((b) => b.mode) && was?.length ? { fit, methods: was } : { fit };
  });
}
/** An Aiden's two baskets, for one that has none listed yet: each with the filters it was said to take. */
export const aidenBaskets = (own: readonly FilterFit[] | null | undefined): Basket[] => (Object.keys(BASKETS) as AidenBasket[]).map((mode) => ({
  id: mode === "ss" ? "single-serve" : "batch", name: BASKETS[mode], grams: null, mode, fits: (own ?? []).filter((x) => !x.methods?.length || x.methods.includes(BASKET_METHOD[mode])).map((x) => x.fit) }));
/** The basket an Aiden brew in this mode uses: the one said when it runs that way, else the first that does. */
export const inMode = (baskets: readonly Basket[] | null | undefined, mode: AidenBasket, used: BasketUsed | undefined): Basket | null => {
  const own = basketOn(baskets, used);
  return own?.mode === mode ? own : baskets?.find((b) => b.mode === mode) ?? null;
};
type BasketVocab = { basketWords?: string[]; basketNames?: Partial<Record<string, string>> } | null | undefined;
type Called = { defaultMethod?: string | null; basketName?: string | null } | null | undefined;
/** What brewers like this one call them until they say otherwise (catalog/brew-vocab.json): an AeroPress has caps. */
export const usualNoun = (brewer: Called, v: BasketVocab): string => v?.basketNames?.[brewer?.defaultMethod ?? ""] ?? v?.basketWords?.[0] ?? "Basket";
/** What this brewer calls them. */
export const basketNoun = (brewer: Called, v: BasketVocab): string => brewer?.basketName?.trim() || usualNoun(brewer, v);
export const nouns = (one: string) => (/(s|x|z|ch|sh)$/i.test(one) ? `${one}es` : `${one}s`);
export const aNoun = (one: string) => `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}`;
/** One label for several brewers' ("Basket or cap", "Baskets and caps"): the words your own use. */
export function basketLabels(gear: readonly (NonNullable<Called> & { baskets?: Basket[] | null })[], v: BasketVocab): { one: string; many: string } {
  const words = [...new Map(gear.filter((g) => g.baskets?.length).map((g) => { const w = basketNoun(g, v); return [key(w), w] as const; })).values()];
  if (!words.length) words.push(usualNoun(null, v));
  const join = (l: string[], by: string) => l.map((w, i) => (i ? w.toLowerCase() : w)).join(l.length > 2 ? `, ` : ` ${by} `);
  return { one: join(words, "or"), many: join(words.map(nouns), "and") };
}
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
/** The brewer as this basket makes it: only the filter shapes the basket takes. */
export const withBasket = <G extends { filterFits?: FilterFit[] | null; baskets?: Basket[] | null }>(brewer: G | null, used: BasketUsed | undefined): G | null => {
  const fits = brewer && basketOn(brewer.baskets, used)?.fits;
  return fits ? { ...brewer!, filterFits: fits.map((fit) => ({ fit })) } : brewer;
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
