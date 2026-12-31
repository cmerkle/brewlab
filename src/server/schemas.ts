import { MAX_ACCESSORIES } from "../shared/accessories.js";
import { MAX_DRINK_MG, MAX_GUESTS } from "../shared/caffeine.js";
import { MAX_PREP } from "../shared/puckprep.js";
import { MAX_BASKETS } from "../shared/basket.js";
import { BREW_PHOTO_PATH, GEAR_PHOTO_PATH, MAX_BREW_PHOTOS } from "../shared/brew-photos.js";
import { CATEGORIES, GearCareOwnSchema } from "./catalog.js";
import { z } from "zod";
import { httpUrl } from "../shared/url.js";
import { METHODS, toGrindNumber } from "../shared/grind.js";
import { currencyCode } from "../shared/money.js";
import { GRIND_SIZES } from "../shared/grindsize.js";
import { AMOUNT_UNITS, VOLUME_UNITS } from "../shared/water.js";
import { PROFILE_FORMATS } from "../shared/aiden.js";
import { isNoFilter, FILTER_COLORS, FILTER_MATERIALS, MAX_FITS, FILTER_PLACES, MAX_KEPT } from "../shared/coffeefilter.js";
import { COFFEEJSON_ID, CARRIED_MAX_BYTES } from "../shared/coffeejson.js";

/** The CoffeeJSON element a recipe or bag was opened from and what it opened as (src/shared/coffeejson.ts `Carried`). */
const carried = z.object({ raw: z.record(z.string(), z.unknown()), base: z.record(z.string(), z.unknown()) })
  .refine((c) => JSON.stringify(c).length <= CARRIED_MAX_BYTES, "That CoffeeJSON entry is too big to keep with it.").nullable().optional();

import { MAX_COMPONENTS, componentsProblem, tidyComponents } from "../shared/composition.js";
import { DECAFFEINATION_METHODS, type Decaffeination } from "../shared/decaffeination.js";
const decaffeination = z.enum(Object.keys(DECAFFEINATION_METHODS) as Decaffeination[]).nullable().optional();
import { MAX_ELEVATION_M, strictElevation } from "../shared/elevation.js";

/** Numeric limits — the single source for server validation AND form inputs (served at /api/schema). */
export const LIMITS = {
  doseG: { min: 0.1, max: 500, step: 0.1 },
  waterG: { min: 1, max: 5000, step: 1 },
  tempC: { min: 0, max: 100, step: 1 },
  rating: { min: 0.5, max: 5, step: 0.5 },
  amountG: { min: 1, max: 10000, step: 1 },
  price: { min: 0, max: 100_000_000, step: 0.01 },
  totalTimeSec: { min: 0, max: 36000, step: 1 },
  targetWaterG: { min: 0, max: 5000, step: 1 },
  atSec: { min: 0, max: 36000, step: 1 },
} as const;

type LimitKey = keyof typeof LIMITS;
/** Ratings go in half stars: 0.5, 1, 1.5 … 5. */
const ratingSchema = z.number().min(0.5, "Rating must be ½–5 stars").max(5, "Rating must be ½–5 stars").refine((x) => Number.isInteger(x * 2), "Ratings go in half stars (e.g. 3.5)");
const num = (k: LimitKey, label: string) =>
  z.number({ error: `${label} must be a number` })
    .min(LIMITS[k].min, `${label} must be at least ${LIMITS[k].min}`)
    .max(LIMITS[k].max, `${label} must be at most ${LIMITS[k].max}`);
const optNum = (k: LimitKey, label: string) => num(k, label).nullable().optional();
const str = (max = 2000) => z.string().max(max).nullable().optional();
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must be YYYY-MM-DD")
  .nullable()
  .optional()
  .or(z.literal("").transform(() => null));

/** Bought ready ground (0/1 from the database reads as false/true), and its size. */
const preGround = z.union([z.boolean(), z.literal(0).transform(() => false), z.literal(1).transform(() => true)]).optional();
const grindSize = z.enum(GRIND_SIZES).nullable().optional();
/** How long a blade grinder ran, in seconds. */
const grindTimeSec = z.number().min(1, "Grind time must be at least 1 second").max(600, "Grind time must be at most 10 minutes").transform((n) => Math.round(n)).nullable().optional();

/** The currency of a price (ISO 4217); left out = the household's. */
const currency = z.string().refine((c) => currencyCode(c) != null, "Currency must be a three-letter code like USD or GBP").transform((c) => currencyCode(c)).nullable().optional();

const coffeejsonIndex = z.number().int().nonnegative().optional();

export const StepSchema = z.object({
  coffeejsonIndex,
  label: z.string().max(200),
  detail: str(500),
  targetWaterG: optNum("targetWaterG", "Step target"),
  atSec: optNum("atSec", "Step time"),
});

const method = z.enum(METHODS).nullable().optional();

/** A grind setting is a plain number (what you set on the grinder). Older clients may still send
    text like "72 clicks" — its number is used. */
const grind = z.preprocess(
  (x) => (x == null || x === "" ? null : (toGrindNumber(x) ?? x)),
  z.number({ error: "Grind setting must be a number" }).min(0, "Grind setting can't be negative").max(10000, "Grind setting must be at most 10000").nullable(),
).optional();

const usedFilters = z.array(z.object({
  id: z.number().int().nullable().optional(), name: str(200), n: z.number().int().min(1).max(9, "At most 9 of one filter").default(1), place: z.enum(FILTER_PLACES).nullable().optional(),
})).max(MAX_KEPT, `At most ${MAX_KEPT} filters in a brew`).nullable().optional();

/** The basket a recipe asks for or a brew used (one of its brewer's; a name alone for one it doesn't have). Null = not recorded; left out = kept. */
const usedBasket = z.object({ id: str(120), name: z.string().trim().min(1, "Give the basket a name").max(100), grams: z.number().positive().max(200, "A basket holds at most 200 g").nullable().optional() }).nullable().optional();

/** Puck prep steps and the accessory for each. Null = not recorded; left out = kept. */
const usedPrep = z.array(z.object({ step: z.string().trim().min(1, "Name the puck prep step").max(60), id: str(100), name: str(200) })).max(MAX_PREP, `At most ${MAX_PREP} puck prep steps`).nullable().optional();
/** Accessories used, for the record. Null = none recorded; left out = kept. */
const usedAccessories = z.array(z.object({ id: str(100), name: str(200) })).max(MAX_ACCESSORIES, `At most ${MAX_ACCESSORIES} accessories`).nullable().optional();

/** A drink you didn't brew, for the day's caffeine. */
export const CaffeineDrinkSchema = z.object({ name: z.string().trim().min(1, "Say what you had").max(100), mg: z.number({ error: "Enter how much caffeine it had" }).positive("Enter how much caffeine it had").max(MAX_DRINK_MG, `At most ${MAX_DRINK_MG} mg`),
  drankAt: z.string().refine((x) => /^\d{4}-\d{2}-\d{2}T/.test(x) && !Number.isNaN(Date.parse(x)), "Enter a valid date and time") });

export const RecipeSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  brewerId: str(100),
  brewerName: str(200),
  method,
  coffee: str(200),
  doseG: num("doseG", "Coffee dose"),
  waterG: num("waterG", "Water"),
  tempC: optNum("tempC", "Temperature"),
  grinderId: str(100),
  grinderName: str(200),
  grindSetting: grind,
  grindSecondary: str(100),
  /** For coffee bought ground (then no grinder; `grindSize` is its size); null = as its coffee is. */
  preGround: preGround.nullable(),
  grindSize,
  grindTimeSec,
  /** What the shot was made into (espresso / moka: a drink from the list or typed), and the milk in it (grams, kind). */
  drink: str(60),
  milkG: z.number().min(0, "Milk can't be negative").max(2000, "Milk must be at most 2000 g").nullable().optional(),
  milkType: str(60),
  steps: z.array(StepSchema).max(50).default([]),
  notes: str(5000),
  favorite: z.boolean().optional(),
  inventoryId: z.number().int().nullable().optional(),
  /** Coffee filters: null = not recorded, [] = none used. Left out = kept. */
  filters: usedFilters,
  basket: usedBasket,
  puckPrep: usedPrep,
  accessories: usedAccessories,
  waterId: z.number().int().nullable().optional(),
  waterName: str(200),
  /** The roast the recipe was written for (a roast level; null = the roast nudge's baseline). */
  roastLevel: str(100),
  /** Opened from CoffeeJSON: kept so sharing it sends what came in (null clears it; absent keeps it). */
  coffeejson: carried,
  /** When the whole brew should finish, in seconds. */
  targetSec: optNum("totalTimeSec", "Target time"),
});

const tagList = z.array(z.string().max(60, "A tag can be at most 60 characters")).max(30, "At most 30 tags");
/** When each step actually started (seconds from Start timer) next to its plan, and when it finished. */
export const TimelineSchema = z.object({
  // plannedG/pouredG: the step's target and, when − / + changed it on the timer, what was actually poured (grams).
  steps: z.array(z.object({ plannedSec: z.number().min(0).max(36000), startSec: z.number().min(0).max(36000),
    plannedG: z.number().min(0).max(5000).nullable().optional(), pouredG: z.number().min(0).max(5000).nullable().optional() })).max(50),
  finishSec: z.number().min(0).max(36000).nullable(),
  /** Typed in after brewing (a brew logged without the timer), not measured. */
  entered: z.boolean().optional(),
});
/** A web link: http(s) only (empty → null). People, imports and AI answers all go through this. */
const linkUrl = z.string().max(2000).nullable().optional()
  .refine((u) => u == null || u.trim() === "" || httpUrl(u) != null, "Links must start with http:// or https://")
  .transform((u) => (u == null || u.trim() === "" ? null : httpUrl(u)));
export const RoasterNoteScoresSchema = z.array(z.object({
  note: z.string().trim().toLowerCase().min(1).max(60),
  score: z.number().int().min(1).max(5),
})).max(40).refine((scores) => new Set(scores.map(({ note }) => note)).size === scores.length, "Rate each roaster note once.");

const drankMl = z.number({ error: "How much someone drank must be a number" }).min(1, "How much someone drank must be at least 1 ml").max(5000, "How much someone drank must be at most 5000 ml");
export const BrewSchema = z.object({
  photos: z.array(z.string().regex(BREW_PHOTO_PATH)).max(MAX_BREW_PHOTOS).optional(),
  recipeId: z.number().int().nullable().optional(),
  recipeName: str(200),
  brewerId: str(100),
  brewerName: str(200),
  method,
  coffee: str(200),
  doseG: num("doseG", "Coffee dose"),
  waterG: num("waterG", "Water"),
  tempC: optNum("tempC", "Temperature"),
  grinderId: str(100),
  grinderName: str(200),
  grindSetting: grind,
  grindSecondary: str(100),
  /** The coffee was bought ground: no grinder or setting. Left out = the bag's, unless a grinder is given. */
  preGround,
  grindSize,
  grindTimeSec,
  /** What the shot was made into (espresso / moka: a drink from the list or typed), and the milk in it (grams, kind). */
  drink: str(60),
  milkG: z.number().min(0, "Milk can't be negative").max(2000, "Milk must be at most 2000 g").nullable().optional(),
  milkType: str(60),
  steps: z.array(StepSchema).max(50).nullable().optional(),
  inventoryId: z.number().int().nullable().optional(),
  rating: ratingSchema.nullable().optional(),
  notes: str(5000),
  totalTimeSec: optNum("totalTimeSec", "Total time"),
  /** The target time the brew was brewed to (from its recipe, scaled with the dose timing). */
  targetSec: optNum("totalTimeSec", "Target time"),
  /** Kept in UTC, whatever offset it came with; a day alone is noon on that day. Text that isn't a date stays as it is. */
  brewedAt: z.string().transform((s) => {
    const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00` : s);
    return Number.isFinite(t) ? new Date(t).toISOString() : s;
  }).optional(),
  /** Coffee filters: null = not recorded, [] = none used. Left out = kept. */
  filters: usedFilters,
  basket: usedBasket,
  puckPrep: usedPrep,
  accessories: usedAccessories,
  waterId: z.number().int().nullable().optional(),
  waterName: str(200),
  /** How it tasted (your own) and how it went (the brewer's): tags, like a bag's tasting notes. */
  tasteTags: tagList.optional(),
  processTags: tagList.optional(),
  /** Taste sliders, 1–5 by slider id (your own, like tasteTags). */
  sliders: z.record(z.string().regex(/^[a-z0-9-]{1,30}$/), z.number().int().min(1).max(5)).refine((o) => Object.keys(o).length <= 10, "Too many sliders").optional(),
  roasterNoteScores: RoasterNoteScoresSchema.optional(),
  timeline: TimelineSchema.nullable().optional(),
  /** The settings an Aiden ran (checked where it's saved: brewValues). */
  aidenProgram: z.unknown().optional(),
  /** This brew followed the suggestion made for that earlier brew (its id). */
  suggestionFrom: z.number().int().nullable().optional(),
  techniqueTried: z.boolean().optional(),
  /** Guests who drank it too (company, not in the household: they can't rate it), and what they had together in ml (null = an even share). */
  guests: z.number().int().min(0).max(MAX_GUESTS, `guests must be at most ${MAX_GUESTS}`).optional(),
  guestMl: drankMl.nullable().optional(),
  /** false = you made it for the people in `drinkers` (or guests) and didn't drink it yourself (default true). */
  brewerDrank: z.boolean().optional(),
  /** How much of the brew you drank, in ml (null = all of it, or an even share with the others who drank it). */
  drankMl: drankMl.nullable().optional(),
  /** From the brewer, who may have poured: the same for others who drank it, by their id. Each can still change their own. */
  drinkerMl: z.record(z.string().regex(/^\d+$/), drankMl.nullable()).optional(),
});

const ppmIn = (label: string) =>
  z.number({ error: `${label} must be a number` }).min(0, `${label} can't be negative`).max(5000, `${label} must be at most 5000 ppm`).nullable().optional();
export const WaterLineSchema = z.object({
  additiveId: z.string().max(100).nullable().optional(),
  concentrateId: z.number().int().nullable().optional(),
  name: z.string().trim().min(1, "Each additive needs a name").max(200),
  amount: z.number({ error: "Additive amounts must be numbers" }).positive("Additive amounts must be more than 0").max(100000, "Additive amounts must be at most 100000"),
  unit: z.enum(AMOUNT_UNITS, { error: `Additive units are ${AMOUNT_UNITS.join(", ")}` }),
  gh: ppmIn("An additive's hardness"),
  kh: ppmIn("An additive's alkalinity"),
});
export const WaterSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  baseId: str(100),
  baseName: str(200),
  baseGh: ppmIn("The base water's hardness"),
  baseKh: ppmIn("The base water's alkalinity"),
  volume: z.number({ error: "Volume must be a number" }).positive("Volume must be more than 0").max(100000, "Volume must be at most 100000"),
  volumeUnit: z.enum(VOLUME_UNITS, { error: `Volume units are ${VOLUME_UNITS.join(", ")}` }),
  additives: z.array(WaterLineSchema).max(30).default([]),
  /** A stock solution: other water recipes add grams of it. */
  concentrate: z.boolean().optional(),
  notes: str(5000),
  source: z.string().trim().max(2000).refine((u) => u === "" || /^https?:\/\/\S+$/.test(u), "The source must be a link starting with https://").nullable().optional(),
});

const filterCount = (least: number) => z.number({ error: "Enter how many" }).int("Enter a whole number").min(least, `Enter at least ${least}`).max(100000, "Enter at most 100000");
/** A grinder's, brewer's or filter's photo, uploaded with POST /api/gear-photos. Omit to keep it; null removes it. */
const gearPhoto = z.string().regex(GEAR_PHOTO_PATH, "Invalid photo reference").nullable().optional();
const boughtPack = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must be YYYY-MM-DD"), price: num("price", "Price") });
export const FilterSchema = z.object({
  /** How many there are now: starts or corrects the count; null stops it; left out keeps it as it is. */
  count: filterCount(0).nullable().optional(),
  name: z.string().trim().min(1, "Name is required").max(200).refine((n) => !isNoFilter(n), "\"No filter\" is what a brew without one says. Give it another name."),
  brand: str(200),
  material: z.enum(FILTER_MATERIALS, { error: "Choose a material (paper, cloth, metal or other)" }),
  color: z.enum(FILTER_COLORS).nullable().optional(),
  size: str(100),
  /** Its shape (an id in catalog/filter-fits.json). A filter has one; the brewers that take it list it. */
  fits: z.array(z.string().max(60)).max(1, "A filter has one shape").default([]),
  packSize: z.number({ error: "The pack size must be a number" }).int("The pack size must be a whole number").min(1, "The pack size must be at least 1").max(100000, "The pack size must be at most 100000").nullable().optional(),
  notes: str(2000),
  source: linkUrl,
  photo: gearPhoto,
  /** What the first pack cost and when it was bought, and the packs bought since: omit to keep them. */
  price: optNum("price", "Price"),
  acquiredDate: date,
  packs: z.array(boughtPack).max(500).optional(),
});

/** Another pack (routes-filters.ts): added to a counted filter, and what it cost when `price` is given. A filter that isn't counted only takes the cost. */
export const FilterPackSchema = z.object({ add: filterCount(1).optional(), left: z.number({ error: "Say how many were left" }).int().optional(), price: optNum("price", "Price"), date, opId: z.string().regex(/^[\w-]{8,64}$/, "Invalid operation id.").optional() })
  .refine((p) => p.add == null || p.left != null, "Say how many were left").refine((p) => p.add != null || p.price != null, "Enter how many, or what it cost");
export const PastBrewsSchema = z.object({ ids: z.array(z.number().int()).min(1, "Choose some brews").max(20000), undo: z.boolean().default(false) });

/** Elevation in metres (src/shared/elevation.ts). */
const elev = z.number().min(0).max(MAX_ELEVATION_M, `Elevation must be at most ${MAX_ELEVATION_M} m.`).nullable().optional();
/** The coffee itself beyond origin/process, on a Discover candidate and pick (carried into the Stash when added). */
const coffeeExtras = { species: str(100), variety: str(200), producer: str(200), elevationLow: elev, elevationHigh: elev };
/** A range's top below its bottom is refused (it used to be saved as the bottom alone, silently). */
const elevOrder: [(x: { elevationLow?: number | null; elevationHigh?: number | null }) => boolean, { message: string; path: PropertyKey[] }] = [
  (x) => x.elevationLow == null || x.elevationHigh == null || x.elevationHigh >= x.elevationLow,
  { message: "The top of the elevation range is below the bottom.", path: ["elevationHigh"] },
];
/** A top with no bottom is refused too (clearing the bottom of 1,800–2,000 used to save 2,000 as the elevation, silently). */
const elevNeedsLow: typeof elevOrder = [
  (x) => x.elevationHigh == null || x.elevationLow != null,
  { message: "Enter the bottom of the elevation range too (a single elevation goes in the first box).", path: ["elevationLow"] },
];
const ComponentFields = z.object({
  coffeejsonIndex,
  name: str(200), origin: str(200), processMethod: str(200), variety: str(200), species: str(100), producer: str(200),
  decaffeination,
  elevationLow: elev, elevationHigh: elev, elevation: str(100),
  pct: z.number().min(0).max(100).nullable().optional(),
});
const ComponentSchema = ComponentFields.refine(...elevOrder).refine(...elevNeedsLow);

/** Research can omit any malformed component field without losing the candidate. */
export function researchComponents(input: unknown, warn: (what: string) => void): z.infer<typeof ComponentSchema>[] | null {
  if (input == null) return null;
  if (!Array.isArray(input)) { warn("the malformed blend components"); return null; }
  const fields = ComponentFields.pick({ name: true, origin: true, processMethod: true, decaffeination: true, species: true, variety: true, producer: true, pct: true }).shape;
  const parts = input.flatMap((x, i) => {
    const label = `component ${i + 1}`;
    if (!x || typeof x !== "object" || Array.isArray(x)) { warn(label); return []; }
    const p = Object.fromEntries(Object.entries(fields).flatMap(([key, schema]) => {
      const value = typeof x[key] === "string" ? x[key].trim() : x[key];
      const fit = schema.safeParse(value);
      if (!fit.success) { warn(`${label}'s ${key === "pct" ? "share" : key}`); return []; }
      return [[key, fit.data]];
    }));
    if (!p.name && !p.origin) { warn(`${label} (it needs a name or origin)`); return []; }
    const elevation = strictElevation(x.elevationLow, x.elevationHigh);
    if (!elevation) warn(`${label}'s elevation`);
    return [{ ...p, ...elevation }];
  });
  if (parts.length > MAX_COMPONENTS) warn(`components beyond the first ${MAX_COMPONENTS}`);
  return parts.slice(0, MAX_COMPONENTS);
}

export const InventorySchema = z.object({
  name: z.string().trim().min(1, "Coffee name is required").max(200),
  /** Opened from CoffeeJSON: kept so sharing it sends what came in (null clears it; absent keeps it). */
  coffeejson: carried,
  roaster: str(200),
  origin: str(200),
  processMethod: str(200),
  decaffeination,
  /** Variety or cultivar ("Caturra, Castillo") and producer (farm or person): free text. */
  variety: str(200),
  producer: str(200),
  /** Elevation in metres: a low and an optional high. `elevation` = old free text ("1,900 m"), read into them when no low is sent. */
  elevationLow: elev,
  elevationHigh: elev,
  elevation: str(100),
  /** Arabica, Robusta (Canephora) … (catalog/coffee-vocab.json `species`) or your own words. */
  species: str(100),
  /** A blend's components (two or more); null or empty = a single origin. Checked by `componentsProblem`. */
  components: z.array(ComponentSchema).max(MAX_COMPONENTS, `A blend can have at most ${MAX_COMPONENTS} components.`).nullable().optional(),
  roastLevel: str(100),
  roastDate: date,
  frozenPeriods: z.array(z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }).nullable() })).max(500).optional(),
  restWindow: z.object({ rest: z.number().int().min(0).max(365), peakEnd: z.number().int().min(1).max(730) }).refine((w) => w.rest < w.peakEnd, "Best-until day must be after best-from day").nullable().optional(),
  purchaseDate: date,
  openedDate: date,
  finishedDate: date,
  amountG: optNum("amountG", "Bag size"),
  price: optNum("price", "Price"),
  url: linkUrl,
  rating: ratingSchema.nullable().optional(),
  notes: str(5000),
  source: z.enum(["manual", "Coffee Recommendations"]).optional(),
  preGround,
  grindSize,
  photo: z.string().regex(/^\/uploads\/bag-[\w.-]+\.(jpg|png)$/, "Invalid photo reference").nullable().optional(),
  /** Tasting-note tags ("strawberry", "milk chocolate"). */
  tastingNotes: z.array(z.string().trim().min(1).max(60, "A tasting note can be at most 60 characters")).max(40).optional(),
}).refine(...elevOrder).refine(...elevNeedsLow);

/** Exactly a recommendation's fields. */
export const RecommendationSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    roaster: z.string().max(200).nullable().optional(),
    origin: z.string().max(200).nullable().optional(),
    processMethod: z.string().max(200).nullable().optional(),
    decaffeination,
    tastingNotes: z.string().max(1000).nullable().optional(),
    roastLevel: z.string().max(100).nullable().optional(),
    priceAmount: z.number().nullable().optional(),
    /** The currency of priceAmount; left out = the household's. */
    priceCurrency: currency,
    priceText: z.string().max(100).nullable().optional(),
    url: linkUrl,
    ...coffeeExtras,
    components: z.array(ComponentSchema).max(MAX_COMPONENTS, `A blend can have at most ${MAX_COMPONENTS} components.`).nullable().optional(),
  })
  .strict()
  .refine(...elevOrder).refine(...elevNeedsLow).superRefine((x, ctx) => {
    const parts = tidyComponents(x.components);
    const problem = parts.length >= 2 ? componentsProblem(parts) : null;
    if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["components"] });
  });

const rangeVal = z.number().nullable().optional();
export const GrindRangesSchema = z
  .object({
    scale: z.string().max(300).optional(),
    min: z.number().nullable().optional(),
    max: z.number().nullable().optional(),
    contactDial: z.number().nullable().optional(),
    safeMin: z.number().nullable().optional(),
    safeMax: z.number().nullable().optional(),
    step: z.number().positive().nullable().optional(),
    stepless: z.boolean().optional(),
    dialDivisor: z.number().positive().nullable().optional(),
    secondaryLabel: z.string().max(100).optional(),
    adjustmentSpans: z.partialRecord(z.enum(METHODS), z.number().positive()).optional(),
    direction: z.enum(["coarser-up", "finer-up"]).optional(),
    methods: z.partialRecord(z.enum(METHODS), z.object({ low: rangeVal, high: rangeVal })).default({}),
    notes: z.partialRecord(z.enum(METHODS), z.string().max(500)).optional(),
    unsupported: z.array(z.enum(METHODS)).max(METHODS.length).optional(),
  })
  .nullable()
  .optional();

export const GearSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  type: z.enum(["grinder", "brewer", "other"]),
  brand: str(200),
  details: str(2000),
  units: str(50),
  burrs: str(200),
  espressoCapable: z.boolean().nullable().optional(),
  variants: z.array(z.string().max(200)).max(20).nullable().optional(),
  grindRanges: GrindRangesSchema,
  defaultMethod: method,
  /** Brews by itself once started (a drip machine). Omit to keep it; a new brewer then follows its kind. */
  automatic: z.boolean().nullable().optional(),
  /** Brew-profile format a brewer takes ("aiden" = Fellow Aiden), or null. */
  profiles: z.enum(Object.keys(PROFILE_FORMATS) as [string, ...string[]]).nullable().optional(),
  /** The filter shapes a brewer takes ([] = none said). Omit to keep them. */
  /** What it calls its baskets (null = the usual word for its method). Left out = kept. */
  basketName: z.string().trim().max(20).nullable().optional(),
  /** The baskets it has. Left out = kept. */
  baskets: z.array(z.object({ id: str(120), name: z.string().trim().max(100), grams: z.number({ error: "A basket's size must be a number" }).positive("A basket's size must be more than 0 g").max(200, "A basket holds at most 200 g").nullable().optional(), fits: z.array(z.string().min(1).max(60)).max(MAX_FITS).nullable().optional(), mode: z.enum(["ss", "batch"]).nullable().optional() })).max(MAX_BASKETS).nullable().optional(),
  filterFits: z.array(z.object({ fit: z.string().min(1).max(60), methods: z.array(z.enum(METHODS)).max(METHODS.length).optional() })).max(MAX_FITS).nullable().optional(),
  /** The same model's id in CoffeeJSON's gear registry ("hario-v60"), or null. Omit to keep it. */
  coffeejsonId: z.preprocess((x) => (typeof x === "string" ? x.trim().toLowerCase() : x),
    z.union([z.literal(""), z.string().max(100).regex(COFFEEJSON_ID, "The CoffeeJSON id is lowercase words joined by dashes, like hario-v60")]).nullable()).optional(),
  /** Where the grind ranges come from (shown and editable in the gear editor). Omit to keep it. */
  rangeInfo: z
    .object({
      confidence: z.enum(["manufacturer", "community"]).nullable().optional(),
      source: z.string().trim().max(2000).refine((u) => u === "" || /^https?:\/\/\S+$/.test(u), "The source must be a link starting with https://").nullable().optional(),
      note: z.string().max(2000).nullable().optional(),
      estimated: z.array(z.enum(METHODS)).max(20).optional(),
      estimateNote: z.string().max(2000).nullable().optional(),
    })
    .nullable()
    .optional(),
  /** Library category (cone dripper, hand grinder …) — lets recipe templates match custom gear. */
  category: z.enum(CATEGORIES).nullable().optional(),
  /** This gear's own care: its interval for the maintenance set in Settings (left out = follow it, both null = off) and added reminders. Omit to keep. */
  care: GearCareOwnSchema.nullable().optional(),
  photo: gearPhoto,
  /** What an accessory (type "other") is, and its link. These and the next three: omit to keep them. */
  kind: z.string().trim().max(60, "The type must be at most 60 characters").nullable().optional(),
  url: linkUrl,
  acquiredDate: date,
  price: optNum("price", "Price"),
  /** The day it stopped being used; null = still used. */
  retiredDate: date,
});

export const TastingSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  roaster: str(200),
  origin: str(200),
  processMethod: str(200),
  verdict: z.enum(["loved", "liked", "not_for_me", "disliked"], { error: "Choose a verdict (loved, liked, not for me, disliked)" }),
  notes: str(2000),
});

export const AvoidSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  roaster: str(200),
  origin: str(200),
  processMethod: str(200),
  reason: str(2000),
  url: linkUrl,
});

export const CandidateSchema = z.object({
  kind: z.enum(["pick", "wildcard"]).default("pick"),
  name: z.string().trim().min(1, "Name is required").max(200),
  roaster: z.string().trim().min(1, "Roaster is required").max(200),
  origin: str(200),
  processMethod: str(200),
  decaffeination,
  tastingNotes: str(1000),
  roastLevel: str(100),
  ...coffeeExtras,
  priceAmount: z.number().nullable().optional(),
  priceCurrency: currency,
  priceText: str(100),
  url: linkUrl,
  whyFit: str(2000),
  brewTip: str(1000),
  funkRisk: str(500),
  /** A blend's components (two or more), like a bag's; they go on to the pick and the bag. */
  components: z.array(ComponentSchema).max(MAX_COMPONENTS, `A blend can have at most ${MAX_COMPONENTS} components.`).nullable().optional(),
}).refine(...elevOrder).refine(...elevNeedsLow).superRefine((x, ctx) => {
  const parts = tidyComponents(x.components);
  const problem = parts.length >= 2 ? componentsProblem(parts) : null;
  if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["components"] });
});
export type Candidate = z.infer<typeof CandidateSchema>;

export function firstError(e: z.ZodError): string {
  const i = e.issues[0];
  if (!i) return "Invalid input";
  const where = i.path.length ? `${i.path.join(".")}: ` : "";
  // Our messages already name the field; only prefix zod's generic ones.
  return /must|required|Dates|Link|Rating|Choose|needs|can't|units are|elevation range/.test(i.message) ? i.message : `${where}${i.message}`;
}
