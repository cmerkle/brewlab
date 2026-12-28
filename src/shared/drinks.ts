/**
 * Milk drinks: what an espresso or moka brew was made into, and the milk in it. The words are data
 * (catalog/brew-vocab.json `drinks`, `milkTypes`, `drinkMethods`); a drink or milk not in the lists is kept as typed.
 * The shot is still the brew: dose, yield, grind and the scales describe the espresso, the drink says what it went into.
 */
import type { Method } from "./grind.js";

export interface DrinkWord { label: string; aliases?: string[]; milk?: boolean; milkG?: number }
export interface MilkWord { label: string; aliases?: string[] }
export interface DrinkVocab { drinkMethods?: Method[]; methodDrinks?: Partial<Record<Method, string>>; drinks?: DrinkWord[]; milkTypes?: MilkWord[] }

const fold = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");

function match<T extends { label: string; aliases?: string[] }>(list: T[] | undefined, text: string | null | undefined): T | null {
  if (!text?.trim()) return null;
  const k = fold(text);
  return (list ?? []).find((w) => fold(w.label) === k || (w.aliases ?? []).some((a) => fold(a) === k)) ?? null;
}

/** The list's own spelling when the text names one of its drinks (label or alias), else the text as typed; blank = null. */
export function normalizeDrink(text: string | null | undefined, v: DrinkVocab): string | null {
  const t = text?.trim();
  return t ? match(v.drinks, t)?.label ?? t.slice(0, 60) : null;
}
export function normalizeMilk(text: string | null | undefined, v: DrinkVocab): string | null {
  const t = text?.trim();
  // "Oat milk" is Oat.
  return t ? (match(v.milkTypes, t) ?? match(v.milkTypes, t.replace(/\s*\bmilk$/i, "")))?.label ?? t.slice(0, 60) : null;
}
export const drinkWord = (text: string | null | undefined, v: DrinkVocab) => match(v.drinks, text);

/** Whether a brew or recipe of this method asks what drink it made (espresso and moka by default). */
export function asksDrink(method: string | null | undefined, v: DrinkVocab): boolean {
  return method != null && (v.drinkMethods ?? ["espresso", "moka"]).includes(method as Method);
}
/** What a brew was, for Insights: its drink, else what its method makes ("Filter coffee"). An espresso with no drink recorded is an
 * Espresso (owner's choice 2026-12-27); milk with no drink named stays unknown. */
export const drinkKind = (d: { drink?: string | null; milkG?: number | null; milkType?: string | null }, method: string | null | undefined, v: DrinkVocab): string | null =>
  d.drink || (method != null && d.milkG == null && !d.milkType ? v.methodDrinks?.[method as Method] : null) || null;
/** The drink for filters and search: the recorded one, and a plain espresso says so. Other methods only have what was recorded. */
export const drinkOrEspresso = (d: { drink?: string | null; milkG?: number | null; milkType?: string | null }, method: string | null | undefined): string | null =>
  d.drink || (method === "espresso" && d.milkG == null && !d.milkType ? "Espresso" : null);
/** Whether the milk fields apply: a milk drink, a drink not in the list, or milk already recorded. */
export function hasMilk(d: { drink?: string | null; milkG?: number | null; milkType?: string | null }, v: DrinkVocab): boolean {
  if (d.milkG != null || d.milkType) return true;
  if (!d.drink) return false;
  const w = drinkWord(d.drink, v);
  return w ? Boolean(w.milk) : true;
}

/** "Latte · 200 g oat milk", "Espresso", "Flat white · oat milk", or "" with no drink and no milk. */
export function drinkWords(d: { drink?: string | null; milkG?: number | null; milkType?: string | null }, grams: (g: number) => string = (g) => `${Math.round(g)} g`): string {
  const milk = d.milkG != null || d.milkType
    ? [d.milkG != null ? grams(d.milkG) : null, d.milkType ? `${d.milkType.toLowerCase()} milk` : "milk"].filter(Boolean).join(" ")
    : null;
  return [d.drink, milk].filter(Boolean).join(" · ");
}
