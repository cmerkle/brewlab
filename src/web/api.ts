import type { Accessories } from "../shared/accessories";
import type { PuckPrep } from "../shared/puckprep";
import type { Basket, BasketUsed } from "../shared/basket";
import type { GrindSize } from "../shared/grindsize";
import type { AidenProfile, RecipeAiden } from "../shared/aiden";
import type { RoasterNoteScore } from "../shared/roaster-notes";
import type { Component } from "../shared/composition";
import type { GearCare } from "../shared/care";
import type { Decaffeination } from "../shared/decaffeination";
import type { Timeline as BrewTimeline } from "../shared/timeline";
import type { GrindRanges, Method } from "../shared/grind";
import type { Step } from "../shared/brew";
import type { FilterColor, FilterFit, FilterMaterial, FilterShape, FiltersUsed } from "../shared/coffeefilter";
import type { Hardness, VolumeUnit, WaterAdditive, WaterBase, WaterLine } from "../shared/water";
import type { Advice, AdviceChange } from "../shared/suggest";

export interface WaterRecipe {
  id: number;
  name: string;
  baseId: string | null;
  baseName: string | null;
  baseGh: number | null;
  baseKh: number | null;
  volume: number;
  volumeUnit: VolumeUnit;
  additives: WaterLine[];
  notes: string | null;
  source: string | null;
  catalogId: string | null;
  /** A stock solution other waters add by the gram (not brewed with directly). */
  concentrate: boolean;
  hardness: Hardness;
  usage: { recipes: number; brews: number; rated: number; avgRating: number | null };
}
export interface WaterTemplate {
  id: string;
  name: string;
  credit?: string | null;
  baseName: string;
  volume: number;
  volumeUnit: VolumeUnit;
  lines: WaterLine[];
  stated?: { gh?: number; kh?: number; tds?: number };
  source: string;
  notes?: string;
  owned: boolean;
  hardness: Hardness;
}
export interface WaterCatalog { bases: WaterBase[]; additives: WaterAdditive[]; recipes: WaterTemplate[]; errors: string[] }

/** A coffee filter in your gear; `fits` are shape ids (catalog/filter-fits.json). */
export interface CoffeeFilter {
  id: number; name: string; brand: string | null; material: FilterMaterial; color: FilterColor | null; size: string | null; fits: string[];
  packSize: number | null; notes: string | null; source: string | null; catalogId: string | null; catalogSize: string | null;
  /** How many are left, worked out from the brews since they were counted; null = not counted. */
  left?: number | null;
  /** What a pack cost, and when it was bought. */
  price?: number | null; acquiredDate?: string | null;
  /** Packs bought since. */
  packs?: { date: string; price: number }[];
  /** /uploads/gear-u<uid>-… */
  photo?: string | null;
}
export interface LibraryFilter {
  id: string; name: string; brand: string; material: FilterMaterial; color?: FilterColor; details?: string; source: string;
  sizes: { label: string; fits: string[]; packs?: number[]; source?: string }[];
}
export interface FilterCatalog { shapes: FilterShape[]; filters: LibraryFilter[]; errors: string[] }

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: any) {
    super(message);
  }
}

async function req<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const init: RequestInit = { method, headers: {}, signal };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  // Signed out (session expired, password reset, removed from the household): back to the sign-in screen.
  if (res.status === 401 && data?.signin) window.dispatchEvent(new Event("brewlab:signed-out"));
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  return data as T;
}

/**
 * POST that reads a streamed reply (application/x-ndjson: one JSON event per line, ending with
 * { type: "done", … } or { type: "error", error, status }); `onEvent` gets the events before that.
 * A server that answers with plain JSON works too.
 */
async function stream<T>(url: string, body: unknown, onEvent: (e: any) => void, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson, application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok || !(res.headers.get("content-type") ?? "").includes("ndjson") || !res.body) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data?.signin) window.dispatchEvent(new Event("brewlab:signed-out"));
    if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
    return data as T;
  }
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    buf += decoder.decode(value ?? new Uint8Array(), { stream: !done });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const text = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!text) continue;
      const e = JSON.parse(text);
      if (e.type === "done") { const { type: _t, ...rest } = e; return rest as T; }
      if (e.type === "error") throw new ApiError(e.error || "Request failed", e.status ?? 500, e);
      onEvent(e);
    }
    if (done) throw new ApiError("The reply ended early. Try again.", 502, null);
  }
}

export const api = {
  stream,
  get: <T>(u: string, signal?: AbortSignal) => req<T>("GET", u, undefined, signal),
  post: <T>(u: string, b?: unknown, signal?: AbortSignal) => req<T>("POST", u, b ?? {}, signal),
  put: <T>(u: string, b: unknown) => req<T>("PUT", u, b),
  patch: <T>(u: string, b: unknown) => req<T>("PATCH", u, b),
  del: <T>(u: string) => req<T>("DELETE", u),
};

export interface Limit { min: number; max: number; step: number }
export type Limits = Record<"doseG" | "waterG" | "tempC" | "rating" | "amountG" | "price" | "totalTimeSec" | "targetWaterG" | "atSec", Limit>;

export interface RangeInfo {
  confidence?: "manufacturer" | "community" | null;
  source?: string | null;
  note?: string | null;
  /** Methods whose range is extrapolated, not from the source. */
  estimated?: Method[];
  estimateNote?: string | null;
}

export interface Gear {
  id: string;
  name: string;
  type: "grinder" | "brewer" | "other";
  /** Brews by itself once started (a drip machine): no pour timer. */
  automatic?: boolean | null;
  /** Brewers that take brew profiles in a known format ("aiden" = Fellow Aiden). */
  profiles?: string | null;
  brand: string | null;
  details: string | null;
  units: string | null;
  burrs: string | null;
  variants: string[] | null;
  grindRanges: GrindRanges | null;
  defaultMethod: Method | null;
  /** The filter shapes a brewer takes (null = follow the library, [] = none said). */
  filterFits?: FilterFit[] | null;
  /** The baskets a brewer has (null = never said). */
  baskets?: Basket[] | null;
  /** What it calls them (null = the usual word for its method). */
  basketName?: string | null;
  /** The same model's id in CoffeeJSON's gear registry ("" = none, null = follow the library). */
  coffeejsonId?: string | null;
  /** This gear's own care: override and added reminders (src/shared/care.ts); null = follows Settings. */
  care?: GearCare | null;
  /** /uploads/gear-u<uid>-… */
  photo?: string | null;
  /** An accessory's type and link (src/shared/gear.ts). */
  kind?: string | null;
  url?: string | null;
  acquiredDate?: string | null;
  price?: number | null;
  /** The day it stopped being used: not offered for new brews and recipes. */
  retiredDate?: string | null;
  builtin: boolean;
  category: string | null;
  catalogId: string | null;
  grindUnitMigrationFactor?: number | null;
  grindUnitMigratedAt?: string | null;
  grindUnitMigrationVersion?: number | null;
  /** Where the grind ranges come from — copied from the library on install, editable. */
  rangeInfo: RangeInfo | null;
  /** Library entry this gear was installed from (catalog/gear), if any. */
  library: {
    id: string; name?: string; missing?: boolean; installedVersion?: number | null; latestVersion?: number;
    confidence?: "manufacturer" | "community" | "drafted" | null; source?: string | null; note?: string | null;
    hasRanges?: boolean; rangesDiffer?: boolean; unitsDiffer?: boolean;
  } | null;
}

export interface Recipe {
  id: number;
  /** Opened from CoffeeJSON (the element it came from is kept for sharing it on). */
  fromCoffeeJson?: boolean;
  name: string;
  brewerId: string | null;
  brewerName: string | null;
  method: Method | null;
  coffee: string | null;
  doseG: number;
  waterG: number;
  tempC: number | null;
  grinderId: string | null;
  grinderName: string | null;
  /** What you set on the grinder, as a plain number (units come from the grinder). */
  grindSetting: number | null;
  grindSecondary?: string | null;
  /** For coffee bought ground (no grinder; `grindSize` is its size); null = as its coffee is (`recipeGround`). */
  preGround?: boolean | null;
  /** On a blade grinder: how coarse, and how long it ran in seconds (src/shared/blade.ts). */
  grindSize?: GrindSize | null;
  grindTimeSec?: number | null;
  /** Espresso / moka: what it was made into and the milk in it (src/shared/drinks.ts). */
  drink?: string | null;
  milkG?: number | null;
  milkType?: string | null;
  steps: Step[];
  notes: string | null;
  favorite: boolean;
  starter: boolean;
  inventoryId: number | null;
  /** Default water recipe (name kept if that water is deleted). */
  waterId: number | null;
  waterName: string | null;
  /** Coffee filters: null = not recorded, [] = none. */
  filters: FiltersUsed;
  /** The brewer's basket (null = not recorded). */
  basket: BasketUsed;
  /** Puck prep (null = not recorded). */
  puckPrep: PuckPrep;
  accessories: Accessories;
  /** The roast it was written for (a roast level label; null = the roast nudge's baseline). */
  roastLevel: string | null;
  /** When the whole brew should finish, in seconds. */
  targetSec?: number | null;
  /** Households: who it belongs to; `mine` false = someone else's, shared with you (read-only). */
  userId?: number;
  mine?: boolean;
  owner?: string | null;
  /** Shared with the household (when the admin allows sharing recipe by recipe). */
  shared?: boolean;
  /** When it was last changed: sent back so a save never writes over someone else's change. */
  updatedAt?: string;
  /** Its Fellow Aiden profile and brew.link, when it has one (src/shared/aiden.ts). */
  aidenProfile?: RecipeAiden | null;
}

export type { CaffeineDrink } from "../shared/caffeine";
/** Grams taken from a bag without a brew (Use coffee). */
export interface CoffeeUse { id: number; userId: number; inventoryId: number | null; /** The coffee's name then. */ coffee: string | null; grams: number; usedAt: string }
export interface Brew {
  /** Estimated caffeine in the full brew. A personal view applies the drinker's share. */
  caffeineMg?: number | null;
  trialFrom?: number;
  id: number;
  photos?: string[];
  /** The person who made the brew, even when viewing another person's log. */
  userId: number;
  recipeId: number | null;
  recipeName: string | null;
  brewerId: string | null;
  brewerName: string | null;
  method: Method | null;
  coffee: string | null;
  doseG: number;
  waterG: number;
  tempC: number | null;
  grinderId: string | null;
  grinderName: string | null;
  /** What you set on the grinder, as a plain number (units come from the grinder). */
  /** Bought ground, and its size (then no grinder or setting), as the coffee was when it was brewed. */
  preGround?: boolean;
  grindSize?: GrindSize | null;
  /** How long a blade grinder ran, in seconds. */
  grindTimeSec?: number | null;
  grindSetting: number | null;
  grindSecondary?: string | null;
  /** Espresso / moka: what it was made into and the milk in it (src/shared/drinks.ts). */
  drink?: string | null;
  milkG?: number | null;
  milkType?: string | null;
  steps: Step[] | null;
  inventoryId: number | null;
  rating: number | null;
  notes: string | null;
  totalTimeSec: number | null;
  /** The target time it was brewed to (its recipe's, scaled with the dose timing). */
  targetSec?: number | null;
  brewedAt: string;
  /** The water recipe this brew used (name kept if that water is deleted). */
  waterId: number | null;
  waterName: string | null;
  /** Coffee filters: null = not recorded, [] = none. */
  filters: FiltersUsed;
  /** The brewer's basket (null = not recorded). */
  basket: BasketUsed;
  /** Puck prep (null = not recorded). */
  puckPrep: PuckPrep;
  accessories: Accessories;
  /** Households: false = someone else's brew you drank (only your rating and notes are yours). */
  mine?: boolean;
  /** Who made it, when it isn't you. */
  brewedBy?: string | null;
  /** Who drank it ("Who drank this?"), the brewer first. */
  drinkers?: { id: number; name: string; rating?: number | null; tasteTags?: string[]; /** false: the brewer (first) made it for the others. */ drank?: boolean; /** What they drank, in ml, when said. */ drankMl?: number | null }[];
  /** Guests who drank it too (they can't rate it), and what they had together in ml, when said. */
  guests?: number;
  guestMl?: number | null;
  /** false: its brewer made it for the others in `drinkers` and didn't drink it. */
  brewerDrank?: boolean;
  /** How much of the brew you said you drank, in ml (null = all of it, or an even share), and what that comes to (0–1). */
  drankMl?: number | null;
  drankShare?: number;
  /** Your cup's share of it (1 ÷ everyone who drank it, guests too; in the household's view all but the guests'). */
  share?: number;
  /** The part of its coffee that counts as yours, with your guests' (Insights' grams). */
  usedShare?: number;
  /** Taste sliders, 1–5 by slider id (yours, like tasteTags). */
  sliders?: Record<string, number>;
  /** Advertised tasting notes captured with the brew and the viewer's own answers. */
  roasterNotes?: string[] | null;
  roasterNoteScores?: RoasterNoteScore[];
  /** Average of answered notes, with drinkers weighted equally in the household view. */
  roasterNoteScore?: number | null;
  /** How it tasted (yours) and how it went (the brewer's). */
  tasteTags: string[];
  processTags: string[];
  /** When each step actually started, from the timer (null for brews logged by hand or before). */
  timeline: BrewTimeline | null;
  /** The settings a Fellow Aiden ran, its ratio included (null: another brewer, or logged without them). */
  aidenProgram?: AidenProfile | null;
}
export type { BrewTimeline };

/** "For next time" (src/server/advice.ts). */
export interface Suggestion { brewId: number; basis: "rules" | "ai"; model: string | null; advice: Advice; status: string; appliedBrewId: number | null; createdAt: string }
export interface FollowUp { fromBrewId: number; before: number | null; after: number | null; better: boolean; recipeId: number | null; changes: AdviceChange[] }

export interface Bag {
  id: number;
  /** Opened from CoffeeJSON (the element it came from is kept for sharing it on). */
  fromCoffeeJson?: boolean;
  name: string;
  roaster: string | null;
  origin: string | null;
  processMethod: string | null;
  /** Bought ground (else whole beans), and how coarsely. */
  preGround?: boolean;
  grindSize?: GrindSize | null;
  decaffeination?: Decaffeination | null;
  /** Free text: variety or cultivar, and the farm or person who grew it. */
  variety: string | null;
  producer: string | null;
  /** Elevation in metres: a low and an optional high (src/shared/elevation.ts). */
  elevationLow: number | null;
  elevationHigh: number | null;
  /** Arabica, Robusta (Canephora) … or your own words; null = not known. */
  species: string | null;
  /** A blend's components (two or more), else null; the fields above are then their summary (src/shared/composition.ts). */
  components: Component[] | null;
  roastLevel: string | null;
  roastDate: string | null;
  frozenPeriods: { from: string; to: string | null }[];
  restWindow: { rest: number; peakEnd: number } | null;
  purchaseDate: string | null;
  openedDate: string | null;
  finishedDate: string | null;
  /** When it was added to Brewlab. */
  createdAt: string;
  amountG: number | null;
  price: number | null;
  url: string | null;
  rating: number | null;
  notes: string | null;
  source: "manual" | "Coffee Recommendations";
  status: "unopened" | "open" | "finished";
  photo: string | null;
  usedG: number;
  /** Tasting-note tags ("strawberry", "milk chocolate"). */
  tastingNotes: string[];
  /** Coffee used without a logged brew (from editing what's left; can be negative). */
  unloggedG: number;
  remainingG: number | null;
  /** Households: the others' ratings of this bag (yours is `rating`). */
  /** The rest of the household's rating and notes on this bag. */
  others?: { name: string; rating: number | null; notes: string | null }[];
}

export interface Pick {
  /** A blend's components (two or more), carried to the bag when it's added. */
  components?: import("../shared/composition").Component[] | null;
  species?: string | null;
  variety?: string | null;
  producer?: string | null;
  elevationLow?: number | null;
  elevationHigh?: number | null;
  id: number;
  editionId: number;
  rank: number;
  kind: "pick" | "wildcard";
  name: string;
  roaster: string | null;
  origin: string | null;
  processMethod: string | null;
  decaffeination?: Decaffeination | null;
  tastingNotes: string | null;
  roastLevel: string | null;
  priceAmount: number | null;
  priceCurrency: string | null;
  priceText: string | null;
  url: string | null;
  whyFit: string | null;
  brewTip: string | null;
  funkRisk: string | null;
  status: "new" | "saved" | "passed" | "tried";
  inventoryState: "not_added" | "adding" | "added";
}

export interface Edition { id: number; weekLabel: string; seasonNote: string | null; createdAt: string; picks: Pick[] }
export interface Tasting { id: number; name: string; roaster: string | null; origin: string | null; processMethod: string | null; verdict: string; notes: string | null; createdAt: string }
export interface Avoid { id: number; name: string; roaster: string | null; origin: string | null; processMethod: string | null; reason: string | null; url: string | null }

/** A random id for a write the server should apply once, even if it is sent again (crypto.randomUUID needs https). */
export function opId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes); else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
