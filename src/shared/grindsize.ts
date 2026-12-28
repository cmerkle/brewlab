// Grind sizes in words, for coffee that has no dial setting: a pre-ground bag, or beans from a blade grinder. The seven sizes are
// CoffeeJSON's `grind.size`; what each suits and which sizes a method takes are data (catalog/brew-vocab.json `grindSizes`, `sizesFor`).
import { METHOD_LABELS, type Method } from "./grind.js";

/** Finest to coarsest. */
export const GRIND_SIZES = ["extra_fine", "fine", "medium_fine", "medium", "medium_coarse", "coarse", "extra_coarse"] as const;
export type GrindSize = (typeof GRIND_SIZES)[number];
export const GRIND_SIZE_LABELS: Record<GrindSize, string> = {
  extra_fine: "Extra fine", fine: "Fine", medium_fine: "Medium-fine", medium: "Medium", medium_coarse: "Medium-coarse", coarse: "Coarse", extra_coarse: "Extra coarse",
};
export const isGrindSize = (x: unknown): x is GrindSize => (GRIND_SIZES as readonly unknown[]).includes(x);
export const sizeLabel = (s: unknown): string | null => (isGrindSize(s) ? GRIND_SIZE_LABELS[s] : null);

/** The data's part: what a size suits ("espresso") and looks like ("table salt"), and each method's sizes, the usual one first. */
export interface GrindSizeWords { grindSizes?: { id: GrindSize; suits: string; looks: string }[]; sizesFor?: Partial<Record<Method, GrindSize[]>> }

/** "Fine (espresso)": a size as a picker shows it. */
export function sizeOption(id: GrindSize, words: GrindSizeWords | null | undefined): string {
  const suits = words?.grindSizes?.find((s) => s.id === id)?.suits;
  return `${GRIND_SIZE_LABELS[id]}${suits ? ` (${suits})` : ""}`;
}
/** "medium-fine to medium": a method's sizes, finest first. */
export function sizeRange(sizes: readonly GrindSize[]): string {
  const at = sizes.map((s) => GRIND_SIZES.indexOf(s)).sort((a, b) => a - b), word = (i: number) => GRIND_SIZE_LABELS[GRIND_SIZES[i]].toLowerCase();
  return at.length === 0 ? "" : at[0] === at.at(-1) ? word(at[0]) : `${word(at[0])} to ${word(at.at(-1)!)}`;
}
/** Whether a method is usually brewed with this size: null without a size, a method or data (nothing is guessed). */
export function sizeFits(size: unknown, method: Method | null | undefined, words: GrindSizeWords | null | undefined): boolean | null {
  const sizes = method ? words?.sizesFor?.[method] : undefined;
  return isGrindSize(size) && sizes?.length ? sizes.includes(size) : null;
}
/** The method's name inside a sentence ("Pour-over", "French press"). */
const methodName = (m: Method) => METHOD_LABELS[m].replace(/ \([^)]*\)$/, "");
/** "This coffee is ground fine (espresso). Pour-over usually needs medium-fine to medium." when it doesn't suit the method, else null. */
export function sizeWarning(size: unknown, method: Method | null | undefined, words: GrindSizeWords | null | undefined): string | null {
  if (sizeFits(size, method, words) !== false || !isGrindSize(size)) return null;
  const suits = words?.grindSizes?.find((s) => s.id === size)?.suits, sizes = words!.sizesFor![method!]!;
  return `This coffee is ground ${GRIND_SIZE_LABELS[size].toLowerCase()}${suits ? ` (${suits})` : ""}. ${methodName(method!)} usually needs ${sizeRange(sizes)}.`;
}

export const PRE_GROUND = "Pre-ground";
export interface Ground { preGround?: boolean | null; grindSize?: string | null }
/** "Pre-ground, medium", "Pre-ground", or null for coffee you grind. */
export const preGroundWords = (b: Ground | null | undefined): string | null =>
  !b?.preGround ? null : [PRE_GROUND, sizeLabel(b.grindSize)?.toLowerCase()].filter(Boolean).join(", ");
/**
 * How a recipe's coffee comes: what the recipe itself says (`preGround` true or false), else as its coffee is. With another bag than the
 * recipe's own, that bag says it.
 */
export const recipeGround = (r: Ground & { inventoryId?: number | null }, bag: { id: number; preGround?: boolean | number | null; grindSize?: string | null } | null | undefined): Ground => {
  const x = r.preGround != null && (!bag || bag.id === r.inventoryId) ? r : bag;
  return x?.preGround ? { preGround: true, grindSize: x.grindSize ?? null } : { preGround: false, grindSize: null };
};
/** What a brew's coffee was ground with, for grouping and filters: its grinder, or "Pre-ground". */
export const groundWith = (b: Ground & { grinderName?: string | null }): string | null => (b.preGround ? PRE_GROUND : b.grinderName ?? null);

/** The size a shop's or label's words name ("ground for filter", "espresso grind", "medium-coarse grind"), or null. */
const SIZE_WORDS: [RegExp, GrindSize][] = [
  [/\b(turkish|ibrik|cezve|extra[- ]fine)\b/i, "extra_fine"], [/\bmedium[- ]fine\b/i, "medium_fine"], [/\bmedium[- ]coarse\b/i, "medium_coarse"], [/\bextra[- ]coarse\b|\bcold[- ]brew\b/i, "extra_coarse"],
  [/\bespresso\b/i, "fine"], [/\b(cafeti[eè]re|french[- ]press|plunger)\b/i, "coarse"], [/\b(moka|stove ?top|aeropress|pour[- ]?over|v60)\b/i, "medium_fine"], [/\b(filter|drip)\b/i, "medium"],
  [/\bfine\b/i, "fine"], [/\bcoarse\b/i, "coarse"], [/\bmedium\b/i, "medium"],
];
const GROUND = /\b(pre-?\s?ground|ready[- ]ground|ground (?:coffee|for|to))\b/i, WHOLE = /\bwhole[- ]?beans?\b/i;
/**
 * Whether what's being added is sold ready ground, from its name, options or label. Only when it says so and doesn't also come as whole beans
 * (a page offering both can't tell which one you bought).
 */
export function groundFrom(...parts: (string | null | undefined)[]): { preGround: true; grindSize?: GrindSize } | null {
  const text = parts.filter(Boolean).join(" | ");
  if (!GROUND.test(text) || WHOLE.test(text)) return null;
  // The size is read only next to the word "ground" or "grind": "medium roast" says nothing about it.
  const near = [...text.matchAll(/(?:[\w-]+\s+){0,2}\b(?:ground|grind)\b(?:\s+(?:for|to|size:?)\s+[\w -]{1,20}|\s*[,:(-]\s*[\w -]{1,20})?/gi)].map((m) => m[0].replace(/\b[\w-]+\s+roast\w*\b/gi, "")).join(" ");
  const size = SIZE_WORDS.find(([re]) => re.test(near))?.[1];
  return { preGround: true, ...(size ? { grindSize: size } : {}) };
}
