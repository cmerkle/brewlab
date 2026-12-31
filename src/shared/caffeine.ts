import { varietiesOf, type Component } from "./composition.js";

export const DEFAULT_CAFFEINE_LIMIT_MG = 400;
/** The most one drink you didn't brew can be entered with. */
export const MAX_DRINK_MG = 2000;
export interface CaffeineDrink { id: number; userId: number; name: string; mg: number; drankAt: string }
/** Drinks you didn't brew, as the caffeine totals take a cup: all of it yours. */
export const drinkCups = <T extends Pick<CaffeineDrink, "mg" | "drankAt"> & { userId?: number }>(l: readonly T[]) =>
  l.map((x) => ({ notBrewed: x, brewedAt: x.drankAt, caffeineMg: x.mg, userId: x.userId }));
/** From this much water (g) a brew asks how much of it you drank (`settings.largeBrewG`). */
export const DEFAULT_LARGE_BREW_G = 600;

type Beans = Pick<Component, "name" | "species" | "processMethod" | "decaffeination"> & { variety?: string | null };
export type CaffeineCoffee = Beans & { decaf?: boolean; components?: Component[] | null };
type CaffeineBrew = { coffee?: string | null; method?: string | null; doseG?: number | null; waterG?: number | null };

const HALF_CAFF = /\bhalf[\s-]*caf(?:f(?:eine)?)?\b/i;
const DECAF = /\b(?:decaf(?:feinated)?|sugar[\s-]*cane decaffeination)\b/i;

/** The caffeine model is data: `caffeine` in catalog/coffee-vocab.json (sources there and in README.md). */
export interface CaffeineModel {
  species: { label: string; words: string[]; mgPerGram: number; source?: string }[];
  /** Varieties measured apart from their species (Laurina has about half Arabica's caffeine); each with its source. */
  varieties?: { label: string; words: string[]; mgPerGram: number; source: string }[];
  unknownMgPerGram: number;
  decafMgPerGram: number;
  /** Grams of water each gram of grounds keeps (left out: none). */
  keptWaterPerGram?: number;
  extraction: { other: number; espresso: { baseRatio: number; base: number; perRatio: number; min: number; max: number } };
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function caffeinePerGram(brew: CaffeineBrew, bag: CaffeineCoffee | undefined, model: CaffeineModel): number {
  const DECAF_MG_G = model.decafMgPerGram;
  const describe = ({ name, species, processMethod }: Beans) => [name, species, processMethod].filter(Boolean).join(" ");
  const bagText = bag ? describe(bag) : brew.coffee ?? "";
  const says = (text: string, words: string[]) => words.some((w) => new RegExp(`\\b${escape(w)}\\b`, "i").test(text));
  const ofSpecies = (text: string) => {
    const found = model.species.filter((s) => says(text, s.words));
    return found.length ? found.reduce((sum, s) => sum + s.mgPerGram, 0) / found.length : model.unknownMgPerGram;
  };
  // A variety the model knows replaces its species' value; several varieties listed are averaged, the others at the species value.
  const amount = (text: string, variety?: string | null) => {
    const species = ofSpecies(text);
    const listed = varietiesOf(variety);
    if (!listed.length || !model.varieties?.length) return species;
    return listed.reduce((sum, v) => sum + (model.varieties!.find((k) => says(v, k.words))?.mgPerGram ?? species), 0) / listed.length;
  };

  const marked = (mg: number, text: string, method?: Beans["decaffeination"]) => method
    ? method === "none" ? mg : DECAF_MG_G
    : HALF_CAFF.test(text) ? (mg + DECAF_MG_G) / 2 : DECAF.test(text) ? DECAF_MG_G : mg;
  const regular = amount(bagText, bag?.variety);
  const parts = bag?.components;
  if (bag?.decaffeination ? bag.decaffeination !== "none" : bag?.decaf) return DECAF_MG_G;
  if (parts?.length) {
    const knownPct = parts.reduce((sum, part) => sum + (part.pct ?? 0), 0);
    const unknown = parts.filter((part) => part.pct == null).length;
    const unspecifiedPct = unknown ? Math.max(0, 100 - knownPct) / unknown : 0;
    const weight = knownPct + unknown * unspecifiedPct;
    if (weight > 0) {
      // Only components that make up some of the bag count (a declared 0% share doesn't). Each uses its own decaf status or
      // words; one with neither follows the bag's (its decaffeination, else words in its name, not its process summary, such as "Half Caff").
      // Owner's choice 2026-12-21.
      const blend = parts.reduce((sum, part) => {
        const share = part.pct ?? unspecifiedPct;
        if (!(share > 0)) return sum;
        const text = describe(part);
        const own = part.decaffeination || DECAF.test(text) || HALF_CAFF.test(text);
        return sum + (own ? marked(amount(text, part.variety), text, part.decaffeination) : marked(amount(text, part.variety), bag?.name ?? brew.coffee ?? "", bag?.decaffeination)) * share;
      }, 0) / weight;
      return blend;
    }
  }
  return marked(regular, bagText, bag?.decaffeination);
}

/** Estimate the caffeine in the entire brew in mg. Espresso's recorded water is its yield. */
export function estimateCaffeineMg(brew: CaffeineBrew, bag: CaffeineCoffee | undefined, model: CaffeineModel | undefined): number | null {
  const dose = brew.doseG;
  if (!model || dose == null || !Number.isFinite(dose) || dose <= 0) return null;
  const { espresso, other } = model.extraction;
  const ratio = brew.waterG != null && brew.waterG > 0 ? brew.waterG / dose : espresso.baseRatio;
  const extracted = brew.method === "espresso" ? Math.min(espresso.max, Math.max(espresso.min, espresso.base + (ratio - espresso.baseRatio) * espresso.perRatio)) : other;
  return dose * caffeinePerGram(brew, bag, model) * extracted;
}

/** The coffee in the cup or pot, in ml: the water less what the grounds keep (espresso's recorded water is already its yield). */
export function beverageMl(brew: CaffeineBrew, model: CaffeineModel | undefined): number | null {
  if (brew.waterG == null || !(brew.waterG > 0)) return null;
  if (brew.method === "espresso") return brew.waterG;
  return Math.max(brew.waterG / 2, brew.waterG - (brew.doseG ?? 0) * (model?.keptWaterPerGram ?? 0));
}

/** The most guests one brew can have. */
export const MAX_GUESTS = 20;

/**
 * How much of a brew each of its drinkers had (0–1, in the order given), from the ml they said and what the brew came to. The others
 * share evenly, but never more than what's left. Answers adding up to more than the brew are scaled down to it. This is only what was
 * drunk (caffeine): the coffee used and what it cost stay whole, whoever drank it.
 */
export function drankShares(ml: readonly (number | null | undefined)[], totalMl: number | null): number[] {
  const parts = ml.map((x) => (x == null || !totalMl ? null : x / totalMl));
  const said = parts.reduce<number>((a, p) => a + (p ?? 0), 0), open = parts.filter((p) => p == null).length;
  const each = open ? Math.min(1 / parts.length, Math.max(0, 1 - said) / open) : 0;
  return parts.map((p) => (p == null ? each : p / Math.max(1, said)));
}

/** `drankShare`: how much of it you drank, when that isn't simply your share of the coffee. */
export const caffeineShareMg = (brew: { caffeineMg?: number | null; share?: number; drankShare?: number }): number =>
  (brew.caffeineMg ?? 0) * (brew.drankShare ?? brew.share ?? 1);
