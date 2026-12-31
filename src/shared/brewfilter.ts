// Brew Log search and filters, on the shared facet engine (filters.ts). A brew is filtered together
// with its Stash bag (`bag`), so roaster, origin, roast level and process come from the bag.
import { accessoryNames, type Accessories } from "./accessories.js";
import { prepSteps, type PuckPrep } from "./puckprep.js";
import { basketWords, type BasketUsed } from "./basket.js";
import { filterNames, type FiltersUsed } from "./coffeefilter.js";
import { drinkOrEspresso } from "./drinks.js";
import { bladeWords } from "./blade.js";
import { groundWith, preGroundWords, sizeLabel } from "./grindsize.js";
import { METHOD_LABELS, type Method } from "./grind.js";
import { bagVarieties, blendOrSingle, elevationBandsOf, originsOf, processesOf, speciesOf, type Component } from "./composition.js";
import { fold, localDay, matchesFilters, ratingValue, type DateDef, type FacetDef, type Filters } from "./filters.js";
import { decafWords, type Decaffeination } from "./decaffeination.js";

export interface FilterBrew {
  brewedAt: string;
  recipeName: string | null;
  brewerName: string | null;
  /** Bought ground, and its size (then there's no grinder). */
  preGround?: boolean;
  grindSize?: string | null;
  grindTimeSec?: number | null;
  grinderName: string | null;
  grindSetting?: number | string | null;
  method: string | null;
  coffee: string | null;
  waterName?: string | null;
  /** Coffee filters used (src/shared/coffeefilter.ts). */
  filters?: FiltersUsed;
  /** The brewer's basket (src/shared/basket.ts). */
  basket?: BasketUsed;
  puckPrep?: PuckPrep;
  accessories?: Accessories;
  rating: number | null;
  notes: string | null;
  doseG: number | null;
  waterG: number | null;
  tempC?: number | null;
  inventoryId: number | null;
  tasteTags?: string[];
  processTags?: string[];
  /** Espresso / moka: what it was made into, and the milk (src/shared/drinks.ts). */
  drink?: string | null;
  milkType?: string | null;
}
export interface FilterBag {
  id: number;
  name: string;
  roaster: string | null;
  origin: string | null;
  processMethod: string | null;
  decaffeination?: Decaffeination | null;
  roastLevel: string | null;
  variety?: string | null;
  species?: string | null;
  elevationLow?: number | null;
  elevationHigh?: number | null;
  /** Worked out in the viewer's unit and band (`withElevationBands`); else metres in the default band. */
  elevationBands?: string[];
  components?: Component[] | null;
  tastingNotes?: string[];
}
export type BrewItem<T extends FilterBrew = FilterBrew> = T & { bag: FilterBag | null; itsMethod?: string | null };

/** Pair each brew with its Stash bag (null if none, or the bag was deleted). */
/** `methodFor`: the brew's method, or its brewer's when none was saved. */
export function withBags<T extends FilterBrew>(brews: T[], bags: Map<number, FilterBag>, methodFor?: (b: T) => string | null): BrewItem<T>[] {
  return brews.map((b) => ({ ...b, itsMethod: methodFor?.(b) ?? b.method, bag: b.inventoryId != null ? bags.get(b.inventoryId) ?? null : null }));
}

const methodLabel = (m: string | null) => (m ? METHOD_LABELS[m as Method] ?? m : null);

/** The facets, in the order the filter sheet shows them. */
export const BREW_FACETS: readonly FacetDef<BrewItem>[] = [
  { id: "coffee", label: "Coffee", get: (b) => b.bag?.name ?? b.coffee },
  { id: "roaster", label: "Roaster", get: (b) => b.bag?.roaster },
  // A blend counts under each of its components' values (src/shared/composition.ts).
  { id: "origin", label: "Origin", get: (b) => originsOf(b.bag) },
  { id: "blend", label: "Blend", get: (b) => blendOrSingle(b.bag) },
  { id: "roastLevel", label: "Roast level", get: (b) => b.bag?.roastLevel },
  { id: "process", label: "Process", get: (b) => processesOf(b.bag) },
  { id: "species", label: "Species", get: (b) => speciesOf(b.bag) },
  { id: "variety", label: "Variety", get: (b) => bagVarieties(b.bag) },
  { id: "elevation", label: "Elevation", get: (b) => elevationBandsOf(b.bag), order: "band" },
  { id: "recipe", label: "Recipe", get: (b) => b.recipeName },
  { id: "method", label: "Grind category", get: (b) => methodLabel(b.method) },
  { id: "brewer", label: "Brewer", get: (b) => b.brewerName },
  { id: "grinder", label: "Grinder", get: groundWith },
  // In words: pre-ground coffee, and what came out of a blade grinder.
  { id: "grindSize", label: "Grind size", get: (b) => sizeLabel(b.grindSize) },
  { id: "water", label: "Water", get: (b) => b.waterName },
  { id: "basket", label: "Basket", get: (b) => basketWords(b.basket) },
  { id: "prep", label: "Puck prep", get: (b) => prepSteps(b.puckPrep) },
  { id: "filter", label: "Coffee filter", get: (b) => filterNames(b.filters) },
  { id: "accessory", label: "Accessories", get: (b) => accessoryNames(b.accessories) },
  { id: "drink", label: "Drink", get: (b) => drinkOrEspresso(b, b.itsMethod ?? b.method) },
  { id: "milk", label: "Milk", get: (b) => b.milkType },
  { id: "rating", label: "Rating", get: (b) => ratingValue(b.rating), order: "number" },
  { id: "tasted", label: "How it tasted", get: (b) => b.tasteTags ?? [] },
  { id: "went", label: "How it went", get: (b) => b.processTags ?? [] },
];
export const BREW_DATES: readonly DateDef<BrewItem>[] = [{ id: "brewed", label: "Brewed", get: (b) => b.brewedAt }];

/** Every search word must appear in the brew: names, coffee and its bag, notes, grind, numbers, date. */
export function brewMatchesQuery(b: BrewItem, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const day = localDay(b.brewedAt);
  const month = new Date(day + "T12:00:00").toLocaleDateString("en-US", { month: "long" });
  const hay = fold([
    ...BREW_FACETS.map((f) => f.get(b)).flat(), b.coffee, b.notes, ...(b.bag?.tastingNotes ?? []),
    decafWords(b.bag?.decaffeination), ...(b.bag?.components ?? []).map((part) => decafWords(part.decaffeination)),
    preGroundWords(b), bladeWords(b), b.grindSetting != null ? String(b.grindSetting) : "", b.doseG != null ? `${b.doseG}g` : "", b.waterG != null ? `${b.waterG}g` : "",
    day, month,
  ].filter(Boolean).join(" \u0000 "));
  return words.every((w) => hay.includes(w));
}

export function filterBrews<T extends BrewItem>(items: T[], f: Filters, query: string): T[] {
  return items.filter((b) => matchesFilters<BrewItem>(b, BREW_FACETS, BREW_DATES, f) && brewMatchesQuery(b, query));
}
