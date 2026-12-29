// CoffeeJSON (https://coffeejson.org, CC0): an open JSON format for coffees and brew recipes. Brewlab opens what
// someone sends (a file or a share link): recipes as drafts in the recipe editor, coffees as bags for the Stash; and
// shares a recipe or a bag (with its recipes) as one. Pure functions only: the server finds gear and bags, and turns
// links into bytes (src/server/routes-coffeejson.ts). docs/COFFEEJSON.md says how it maps.
//
// What the format asks and Brewlab keeps to:
// - Decoding: the format's twelve failure kinds, each kept apart (CoffeeJsonError.kind); the version gate reads
//   MAJOR.MINOR and accepts any 1.x; a document needs beans or recipes; generator never changes anything.
// - A grind `setting` is the sender's own dial, as text, shown as written. For the same grinder Brewlab reads its
//   number; for another grinder it converts with its own ranges (positional interpolation, as everywhere: the format
//   defines no conversion, and Brewlab labels the result as its own). `microns_approx` is never applied to a dial.
// - Values Brewlab works out (a window's middle, water from a ratio) are said to be worked out.
// - Step order is kept; a step pours when it has a time and a water target, whatever its kind (the data guard).
// - Unknown units, roast levels and enums count as absent; unknown members ride along: an opened recipe or coffee
//   keeps the element it came from, and sharing it again sends that element with only what was changed replaced.
// - Shares carry no personal state: no bag size, price, purchase/opened dates, ratings or notes of your own.
import { prepNote, readPrepNote, type PuckPrep } from "./puckprep.js";
import { basketWords, readBasketWords, type BasketUsed } from "./basket.js";
import { filtersWords, MAX_KEPT, tidyFilters, type FiltersUsed, type UsedFilter } from "./coffeefilter.js";
import { versionMatch } from "./variants.js";
import { componentsProblem, tidyComponents, varietiesOf, type Component } from "./composition.js";
import { DECAFFEINATION_METHODS, separateDecaffeination, type Decaffeination } from "./decaffeination.js";
import { GRIND_SIZE_LABELS, isGrindSize, type GrindSize } from "./grindsize.js";
import { isBlade } from "./blade.js";
import { M_PER_FT, MAX_ELEVATION_M, tidyElevation } from "./elevation.js";
import { pruneToSchema, realDate } from "./jsonschema.js";
import { METHODS, METHOD_LABELS, convertSetting, fmtGrind, rangeFor, toGrindNumber, type GrinderLike, type Method } from "./grind.js";
import type { Step } from "./brew.js";
import { roastLevelOf, type RoastLevelDef } from "./stash.js";
import { httpUrl } from "./url.js";
import { fmtClock } from "./clock.js";

/** A CoffeeJSON gear registry id: lowercase words joined by dashes (a brand and model). */
export const COFFEEJSON_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** The version Brewlab writes (readers gate on the major; minors only add). */
export const COFFEEJSON_VERSION = "1.4";
/** Where share links point: CoffeeJSON's own page shows what's inside and hands it to apps. */
export const COFFEEJSON_SHARE = "https://coffeejson.org/r";
/** A share link's document may be at most this many bytes (the format's rule). */
export const LINK_MAX_BYTES = 8192;
/** Brewlab's own cap on a file. */
export const FILE_MAX_BYTES = 512 * 1024;
export const MAX_DOCUMENT_RECIPES = 50;
/** The most of the original element Brewlab keeps with a saved recipe or bag, to send it on again. */
export const CARRIED_MAX_BYTES = 64 * 1024;

export const CJ_ROAST_LEVELS = ["light", "light_medium", "medium", "medium_dark", "dark", "extra_dark"] as const;
export const CJ_PROCESSES = ["washed", "natural", "pulped_natural", "honey", "anaerobic", "carbonic_maceration", "wet_hulled", "other"] as const;

/** The format's decode failures (docs/integration-guide.md). */
export type CoffeeJsonFailure =
  | "no_payload" | "malformed_base64" | "unrecognized_encoding" | "damaged_compression" | "too_large" | "not_utf8" | "not_json"
  | "not_a_document" | "unsupported_version" | "empty_document" | "not_a_url" | "not_http";

const FAILURES: Record<CoffeeJsonFailure, string> = {
  no_payload: "That link has nothing in it (CoffeeJSON links carry the coffee or recipe after ?d=).",
  malformed_base64: "That link is garbled: it has characters a CoffeeJSON link can't have. Copy it again, whole.",
  unrecognized_encoding: "That link isn't in a form CoffeeJSON uses (it's neither JSON nor zlib-compressed JSON).",
  damaged_compression: "That link was damaged on the way (it doesn't decompress). Copy it again, whole.",
  too_large: `That's bigger than a CoffeeJSON link may carry (${LINK_MAX_BYTES} bytes). Ask for the file instead.`,
  not_utf8: "That link doesn't decode to text. If it came through a chat or email, copy it again: a '+' may have turned into a space.",
  not_json: "That isn't valid JSON, so it can't be CoffeeJSON.",
  not_a_document: "That's JSON, but not a CoffeeJSON document (it doesn't say \"coffeejson\" and a version).",
  unsupported_version: "That uses a CoffeeJSON version Brewlab doesn't read (Brewlab reads 1.x).",
  empty_document: "That CoffeeJSON has no coffees or recipes in it.",
  not_a_url: "That isn't a link or a CoffeeJSON file. Links look like https://coffeejson.org/r?d=…",
  not_http: "Only http(s) links can be opened.",
};

export class CoffeeJsonError extends Error {
  constructor(public kind: CoffeeJsonFailure, message?: string) { super(message ?? FAILURES[kind]); }
}

const G_PER_OZ = 28.349523125;

/** CoffeeJSON's methods → Brewlab's grind categories (null: Brewlab has none; the brewer's own is used). */
const FROM_METHOD: Record<string, Method | null> = {
  pour_over: "pourover", immersion: "immersion", aeropress: "aeropress", french_press: "immersion", moka: "moka",
  cold_brew: "coldbrew", cezve: "turkish", drip: "batch", espresso: "espresso", siphon: null, capsule: null, other: null,
};
const TO_METHOD: Record<Method, string> = {
  turkish: "cezve", espresso: "espresso", moka: "moka", aeropress: "aeropress", rapid: "other", pourover: "pour_over",
  batch: "drip", immersion: "immersion", coldbrew: "cold_brew",
};
const METHOD_WORDS: Record<string, string> = {
  pour_over: "pour-over", immersion: "immersion", aeropress: "AeroPress", french_press: "French press", moka: "moka pot", cold_brew: "cold brew",
  siphon: "siphon", cezve: "cezve", drip: "drip machine", capsule: "capsule", espresso: "espresso", other: "other",
};
/** A step's name by kind (CoffeeJSON leaves default names out, so each app names them). */
const KIND_LABELS: Record<string, string> = {
  bloom: "Bloom", pour: "Pour", prep: "Prep", wait: "Wait", stir: "Stir", flip: "Flip", valve_open: "Open the valve",
  valve_close: "Close the valve", press: "Press", drawdown: "Drawdown", distribute: "Distribute", tamp: "Tamp", pull: "Pull the shot", other: "Step",
};
const SIZE_WORDS: Record<string, string> = {
  extra_fine: "extra fine", fine: "fine", medium_fine: "medium-fine", medium: "medium", medium_coarse: "medium-coarse", coarse: "coarse", extra_coarse: "extra coarse",
};
const EXTRACTION_WORDS: Record<string, string> = { espresso: "espresso", filter: "filter", omni: "both espresso and filter (omni)" };
const FORM_WORDS: Record<string, string> = { bean: "whole bean", ground: "ground", pod: "pods", drip_bag: "drip bags", instant: "instant", other: "other" };

/* ------------------------------ helpers ------------------------------ */

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
/** A table's own entry for a key from a document or a bag (never an inherited name like "constructor"). */
const own = <T,>(o: Record<string, T> | null | undefined, k: unknown): T | undefined => (o && typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const text = (x: unknown, max = 2000) => (typeof x === "string" && x.trim() ? x.trim().slice(0, max) : null);
/** The Stash's species a varietal name stands for ("Robusta", "canephora" → "Robusta (Canephora)"), else null. */
export function speciesWord(v: string, species: string[]): string | null {
  const f = v.trim().toLowerCase();
  return species.find((sp) => sp.toLowerCase() === f || sp.toLowerCase().split(/[()\s]+/).filter(Boolean).includes(f)) ?? null;
}
const texts = (x: unknown, max = 200) => (Array.isArray(x) ? x.map((s) => text(s, max)).filter((s): s is string => !!s) : []);
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const webUrl = (x: unknown): string | null => (typeof x === "string" && /^https?:\/\/\S+$/i.test(x.trim()) ? x.trim().slice(0, 500) : null);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A mass, brew water or pressure at 0 or below (a window with such a bound too) states nothing: it reads as absent. */
const nothing = (m: Obj) => ["gram", "ounce", "milliliter", "bar"].includes(m.unit as string)
  && (isNum(m.value) ? m.value <= 0 : [m.min, m.max].some((x) => isNum(x) && x <= 0));
/** A number as plain decimal text (22 → "22", never "1e+21"). */
const plain = (n: number) => (/e/.test(String(n)) ? n.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 }) : String(n));
/** The number a measurement states: its value, else the middle of its window (worked out), else its one bound (worked out). */
function point(m: unknown): { n: number; unit: string; derived: string | null } | null {
  if (!isObj(m) || nothing(m)) return null;
  const { value, min, max, unit } = m;
  if (typeof unit !== "string") return null;
  if (isNum(value)) return { n: value, unit, derived: null };
  if (isNum(min) && isNum(max)) return { n: (min + max) / 2, unit, derived: `the middle of ${min}–${max}` };
  if (isNum(min)) return { n: min, unit, derived: `at least ${min}` };
  if (isNum(max)) return { n: max, unit, derived: `at most ${max}` };
  return null;
}
const UNIT_WORDS: Record<string, string> = { gram: "g", ounce: "oz", milliliter: "mL", celsius: "°C", fahrenheit: "°F", bar: "bar", meter: "m", foot: "ft" };
/** A measurement as the sender wrote it ("92 °C", "300–320 g"). */
function stated(m: unknown): string | null {
  if (!isObj(m) || typeof m.unit !== "string" || nothing(m)) return null;
  const u = own(UNIT_WORDS, m.unit) ?? m.unit;
  if (isNum(m.value)) return `${m.value} ${u}`;
  if (isNum(m.min) && isNum(m.max)) return `${m.min}–${m.max} ${u}`;
  if (isNum(m.min)) return `at least ${m.min} ${u}`;
  if (isNum(m.max)) return `at most ${m.max} ${u}`;
  return null;
}

/**
 * Which of a document's translations to show, by BCP-47 lookup (RFC 4647 §3.4): for each language the person reads, in
 * order, the tag and then its shorter forms ("en-US" → "en"). The document's own language matching first means its own
 * text. Null = the document's own text.
 */
export function pickLocale(available: string[], base: string | null, wanted: string[]): string | null {
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  for (const w of wanted) {
    let parts = w.split("-").filter(Boolean);
    while (parts.length) {
      const t = parts.join("-");
      if (base && eq(base, t)) return null;
      const k = available.find((a) => eq(a, t));
      if (k) return k;
      parts = parts.slice(0, -1);
      while (parts.length > 1 && parts[parts.length - 1].length === 1) parts = parts.slice(0, -1); // "de-x" → "de"
    }
  }
  return null;
}

/** Every string made NFC (the format asks producers for NFC: ids and references compare byte for byte). */
export function nfc<T>(x: T): T {
  if (typeof x === "string") return x.normalize("NFC") as T;
  if (Array.isArray(x)) return x.map(nfc) as T;
  if (isObj(x)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k.normalize("NFC"), nfc(v)])) as T;
  return x;
}

/* ------------------------------ the document ------------------------------ */

/** MAJOR.MINOR, no leading zeros, no patch (the format's version marker). */
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The parsed JSON as a CoffeeJSON document: its collections, or a CoffeeJsonError with the format's failure kind. */
export function checkDocument(doc: unknown): { beans: Obj[]; recipes: Obj[]; tastings: Obj[]; skipped: string[] } {
  if (!isObj(doc) || typeof doc.coffeejson !== "string") throw new CoffeeJsonError("not_a_document");
  const v = doc.coffeejson;
  const m = VERSION.exec(v);
  if (!m || Number(m[1]) !== 1) throw new CoffeeJsonError("unsupported_version", m && Number(m[1]) > 1
    ? `That uses CoffeeJSON ${v}, a newer version than Brewlab reads (1.x). Update Brewlab, or ask for a 1.x file.`
    : `That says it's CoffeeJSON "${v.slice(0, 20)}", which isn't a version Brewlab reads (1.x).`);
  // A collection that isn't a list, or an entry that isn't an object, is skipped and doesn't count; the rest is read.
  const skipped: string[] = [];
  const list = (k: "beans" | "recipes" | "tastings"): Obj[] => {
    const a = doc[k];
    if (a == null) return [];
    if (!Array.isArray(a)) { skipped.push(`its ${k === "beans" ? "coffees" : k} (not a list)`); return []; }
    const read = a.filter(isObj), n = a.length - read.length;
    const word = { beans: "coffee", recipes: "recipe", tastings: "tasting" }[k];
    if (n) skipped.push(`${n} damaged ${word}${n === 1 ? "" : "s"}`);
    return read;
  };
  const beans = list("beans"), recipes = list("recipes"), tastings = list("tastings");
  if (!beans.length && !recipes.length) throw new CoffeeJsonError("empty_document");
  return { beans, recipes, tastings, skipped };
}

/* ------------------------------ reading ------------------------------ */

export interface GearRef { id: string; name: string; type: string; coffeejsonId?: string | null; defaultMethod?: Method | null; category?: string | null; variants?: string[] | null; brand?: string | null }
/** A grinder Brewlab can convert with (the person's own gear or a library model). */
export type Grinder = GrinderLike & GearRef;

export interface GrindOption {
  grinderId: string;
  name: string;
  /** The setting for this grinder, or null when it can't be worked out. */
  setting: number | null;
  /** "same": the sender's grinder, read from their setting; "converted": Brewlab's conversion from their grinder's range. */
  how: "same" | "converted" | null;
  /** Why there's no setting, or a caveat (outside the sender's range, clamped). */
  note: string | null;
}

/** The fields a recipe share compares to tell what was changed after opening (carried raw: what changed is replaced). */
export interface RecipeBase {
  name: string; method: string | null; doseG: number | null; waterG: number | null; tempC: number | null; brewer: string | null;
  grinder: string | null; grindSetting: number | null; steps: string; notes: string;
  /** Absent in bases kept before the target time existed (= none). */
  targetSec?: number | null;
  /** The drink and milk (milkKey); absent in bases kept before milk drinks (= none). */
  milk?: string;
  /** A blade grinder's size and time; absent in bases kept before there were any (= none). */
  grindSize?: string | null; grindTimeSec?: number | null;
  /** The filters (filterBase); absent when none is recorded, and in bases kept before filters. */
  filter?: string;
  /** The basket's name; absent when none is recorded, and in bases kept before baskets. */
  basket?: string;
  /** Puck prep, as its paragraph of the notes. */
  prep?: string;
  /** Source steps read into the notes instead of into the timer. */
  prepSteps?: number[];
}
export function recipeBase(r: {
  name?: string | null; method?: string | null; doseG?: number | null; waterG?: number | null; tempC?: number | null; brewerId?: string | null; brewerName?: string | null;
  grinderId?: string | null; grinderName?: string | null; grindSetting?: number | null; grindSize?: string | null; grindTimeSec?: number | null; steps?: Step[] | null; notes?: string | null; targetSec?: number | null;
  drink?: string | null; milkG?: number | null; milkType?: string | null; filters?: FiltersUsed; basket?: BasketUsed; puckPrep?: PuckPrep;
}): RecipeBase {
  return {
    name: (r.name ?? "").trim(), method: r.method ?? null, doseG: r.doseG ?? null, waterG: r.waterG ?? null, tempC: r.tempC ?? null,
    brewer: r.brewerId || (r.brewerName ? `name:${r.brewerName.trim()}` : null), grinder: r.grinderId || (r.grinderName ? `name:${r.grinderName.trim()}` : null),
    grindSetting: r.grindSetting ?? null,
    steps: JSON.stringify((r.steps ?? []).map((s) => [s.label.trim(), s.detail?.trim() || null, s.targetWaterG ?? null, s.atSec ?? null, ...(s.coffeejsonIndex == null ? [] : [s.coffeejsonIndex])])),
    notes: (r.notes ?? "").trim(), targetSec: r.targetSec ?? null, milk: milkKey(r),
    ...(r.grindSize ? { grindSize: r.grindSize } : {}), ...(r.grindTimeSec != null ? { grindTimeSec: r.grindTimeSec } : {}),
    ...(r.filters?.length ? { filter: filterBase(r.filters) } : {}),
    ...(r.basket ? { basket: r.basket.name } : {}),
    ...(prepNote(r.puckPrep) ? { prep: prepNote(r.puckPrep)! } : {}),
  };
}
/** What a recipe's filters are compared by: names, counts and places, never ids. */
const filterBase = (l: FiltersUsed) => JSON.stringify((l ?? []).map((f) => [f.name, f.n, f.place === "top" ? "top" : null]));
/** A RecipeBase milk value back as fields. */
const milkOf = (key: string) => { const [drink, milkG, milkType] = JSON.parse(key) as [string | null, number | null, string | null]; return { drink, milkG, milkType }; };
/** The drink and milk as a RecipeBase value ("" when none, which a base kept before milk drinks also reads as). */
const milkKey = (r: { drink?: string | null; milkG?: number | null; milkType?: string | null }) =>
  r.drink || r.milkG != null || r.milkType ? JSON.stringify([r.drink || null, r.milkG ?? null, r.milkType || null]) : "";
/** What a saved recipe or bag keeps of the element it was opened from. */
export interface Carried<B> { raw: Obj; base: B }

export interface ImportedRecipe {
  /** The recipe editor's starting values. */
  draft: {
    name: string; method: Method | null; brewerId: string | null; brewerName: string | null; doseG: number | null; waterG: number | null;
    tempC: number | null; grinderId: string | null; grinderName: string | null; grindSetting: number | null; steps: Step[]; notes: string | null;
    coffee: string | null; inventoryId: number | null;
    /** The recipe's finish_s (or the end of its finish_window_s): when the brew should finish (the recipe's target time). */
    targetSec: number | null;
    /** A `milk` addition: its mass and, when its note names a milk Brewlab knows, the milk. */
    milkG?: number | null; milkType?: string | null; drink?: string | null;
    /** The filter the recipe names: yours by that exact name, else its name only. */
    filters?: FiltersUsed;
    /** The basket it names; the server links your brewer's own by that name. */
    basket?: BasketUsed;
    puckPrep?: PuckPrep;
    /** On your blade grinder: the recipe's size, and its time when it was written for one. */
    grindSize?: GrindSize | null; grindTimeSec?: number | null;
  };
  /** The sender's grind in words ("Comandante C40, 22 clicks"), if any. */
  statedGrind: string | null;
  /** A setting for each of the person's grinders (the first usable one is in the draft). */
  grind: GrindOption[];
  /** What Brewlab worked out or left out, to show beside the draft. */
  warnings: string[];
  /** The producer's recommended brew (for its coffee). */
  recommended: boolean;
  /** The coffee it's for: an index into the document's beans (by bean_ref, or the only bean), else null. */
  bean: number | null;
  /** Saved with the recipe, so sharing it again sends what came in. */
  /** null when the element is too big to keep (CARRIED_MAX_BYTES): a share then writes it fresh. */
  carried: Carried<RecipeBase> | null;
}

export interface BagDraft {
  name: string; roaster: string | null; origin: string | null; processMethod: string | null; roastLevel: string | null; roastDate: string | null;
  /** Sold ground (`form`). */
  preGround?: boolean;
  decaffeination?: Decaffeination | null;
  tastingNotes: string[]; url: string | null; notes: string | null; restWindow: { rest: number; peakEnd: number } | null;
  variety: string | null; producer: string | null; elevationLow: number | null; elevationHigh: number | null; species: string | null;
  /** A blend's origin items as components (src/shared/composition.ts), else null. */
  components: Component[] | null;
}
/** The fields a bag share compares to tell what was changed after opening. */
export interface BagBase { name: string; roaster: string; origin: string; processMethod: string; roastLevel: string; roastDate: string; url: string; tastingNotes: string; decaffeination?: Decaffeination | null;
  /** Added with blends (2026-12-16): a base kept before then lacks them, and a missing key compares as "". */
  species?: string; variety?: string; producer?: string; elevation?: string; components?: string; restWindow?: string; ground?: string }
/** Metres as a BagBase value ("1800-2000"; "" when none), so a bag saved unchanged compares equal. */
const elevKey = (b: { elevationLow?: number | null; elevationHigh?: number | null }) => (b.elevationLow == null ? "" : `${Math.round(b.elevationLow)}-${b.elevationHigh == null ? "" : Math.round(b.elevationHigh)}`);
const restKey = (window: BagDraft["restWindow"] | undefined) => window ? `${window.rest}-${window.peakEnd}` : "";
export function bagBase(b: { name?: string | null; roaster?: string | null; origin?: string | null; processMethod?: string | null; roastLevel?: string | null; roastDate?: string | null; url?: string | null; tastingNotes?: string[] | null; decaffeination?: Decaffeination | null;
  species?: string | null; variety?: string | null; producer?: string | null; elevationLow?: number | null; elevationHigh?: number | null; components?: Component[] | null; restWindow?: BagDraft["restWindow"]; preGround?: boolean | null }): BagBase {
  const s = (x: string | null | undefined) => (x ?? "").trim();
  // Tidied the way a saved bag is (links through httpUrl, tags trimmed, lowercased and de-duplicated: cleanTags in
  // src/server/bags.ts), so a bag saved unchanged compares equal to what it opened as.
  const tags = [...new Set((b.tastingNotes ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 40);
  // A blend's own origin/process/variety/species/producer/elevation are its components' summary: its components are compared instead.
  const parts = tidyComponents(b.components);
  const blend = parts.length >= 2;
  const flat = (x: string | null | undefined) => (blend ? "" : s(x));
  return { name: s(b.name), roaster: s(b.roaster), origin: flat(b.origin), processMethod: flat(b.processMethod), roastLevel: s(b.roastLevel), roastDate: s(b.roastDate), url: httpUrl(b.url) ?? s(b.url), tastingNotes: JSON.stringify(tags),
    ...(b.decaffeination ? { decaffeination: b.decaffeination } : {}),
    species: flat(b.species), variety: flat(b.variety), producer: flat(b.producer), elevation: blend ? "" : elevKey(b), components: blend ? JSON.stringify(parts) : "", restWindow: restKey(b.restWindow), ground: b.preGround ? "1" : "" };
}

/** What came in, kept with a saved recipe or bag, unless it's too big to keep (it's then written fresh when shared). */
function keep<B>(raw: Obj, base: B): Carried<B> | null {
  const c = { raw, base };
  return new TextEncoder().encode(JSON.stringify(c)).length <= CARRIED_MAX_BYTES ? c : null; // bytes, not UTF-16 units
}

export interface ImportedBean {
  /** The bag editor's starting values. */
  draft: BagDraft;
  warnings: string[];
  /** A bag of yours with the same name and roaster (filled in by the server). */
  existing: { id: number; name: string } | null;
  carried: Carried<BagBase> | null;
}

/** How Brewlab's coffee words map to CoffeeJSON's (catalog/coffee-vocab.json `coffeejson`). */
export interface CjVocab {
  roastLevels: RoastLevelDef[];
  /** Brewlab's species (coffee-vocab.json): CoffeeJSON has no species field, so they travel as varietals (owner's choice 2026-12-16). */
  species?: string[];
  map?: {
    roastTo: Record<string, string>; roastFrom: Record<string, string>; processes: Record<string, string[]>;
    origins: Record<string, { blend?: true; country?: string; region?: string }>;
  };
}

export interface ReadContext {
  /** The person's gear (visible to them). */
  gear: Grinder[];
  /** A library grinder for a CoffeeJSON id the person doesn't own, to convert from. */
  libraryGrinder: (coffeejsonId: string, variant: string | null) => Grinder | null;
  /** CoffeeJSON's gear registry: an id's current id (aliases resolved) and label; null = not in the registry. */
  registry?: (id: string) => { id: string; label: string } | null;
  /** The languages the person reads, most preferred first. */
  langs?: string[];
  /** The person's own today (their device's local day), to tell a future roast date; else the latest day anywhere (UTC+14). */
  today?: string | null;
  vocab?: CjVocab;
  /** The person's coffee filters, to link one named exactly the same. */
  filters?: { id: number; name: string }[];
  /** The milks Brewlab knows (catalog/brew-vocab.json milkTypes), to read a milk addition's note. */
  milkTypes?: string[];
  drinks?: string[];
  drinkMethods?: Method[];
  /** A country's name from its ISO code. */
  countryName?: (code: string) => string | null;
}

export interface ImportedDocument {
  recipes: ImportedRecipe[];
  beans: ImportedBean[];
  /** Tastings aren't opened (they're someone's own cups); how many the document had. */
  tastings: number;
  /** What the document says made it ("ExampleApp 2.3"), shown only. */
  generator: string | null;
  /** About the document as a whole (things left out). */
  warnings: string[];
}

/**
 * The coffees and recipes in a CoffeeJSON document, ready for the bag and recipe editors with the person's gear.
 * Throws a CoffeeJsonError when the document isn't one Brewlab can read.
 */
export function readCoffeeJson(doc: unknown, ctx: ReadContext): ImportedDocument {
  const { beans: rawBeans, recipes: rawRecipes, tastings, skipped } = checkDocument(doc);
  const d = doc as Obj;
  const warnings: string[] = [];
  if (skipped.length) warnings.push(`Part of it is damaged, so Brewlab left out ${skipped.join(" and ")}.`);
  if (rawBeans.length > 50) warnings.push(`Only the first 50 of its ${rawBeans.length} coffees are shown.`);
  if (rawRecipes.length > MAX_DOCUMENT_RECIPES) warnings.push(`Only the first ${MAX_DOCUMENT_RECIPES} of its ${rawRecipes.length} recipes are shown.`);
  const beans = rawBeans.slice(0, 50).map((b) => readBean(b, ctx));
  // A recipe's coffee: its bean_ref, matched exactly (an id more than one bean has matches none, and a broken reference
  // never falls back); else the only bean.
  const counts = new Map<string, number>();
  for (const b of rawBeans) if (typeof b.id === "string") counts.set(b.id, (counts.get(b.id) ?? 0) + 1);
  const beanFor = (r: Obj): number | null => {
    if (typeof r.bean_ref === "string") {
      if (counts.get(r.bean_ref) !== 1) return null;
      const i = rawBeans.findIndex((b) => b.id === r.bean_ref);
      return i < 50 ? i : null;
    }
    return rawBeans.length === 1 ? 0 : null;
  };
  const recipes = rawRecipes.slice(0, MAX_DOCUMENT_RECIPES).map((r) => {
    const x = readRecipe(r, ctx);
    x.bean = beanFor(r);
    if (x.bean != null) x.draft.coffee = beans[x.bean].draft.name;
    else if (typeof r.bean_ref === "string") x.warnings.push("The recipe names a coffee the file doesn't have (or has twice), so it isn't linked to one.");
    return x;
  });
  const g = isObj(d.generator) ? [text(d.generator.name, 80), text(d.generator.version, 40)].filter(Boolean).join(" ") || null : null;
  if (tastings.length) warnings.push(`It also has ${tastings.length === 1 ? "a tasting" : `${tastings.length} tastings`} (someone's own notes on a cup); Brewlab doesn't open those.`);
  return { recipes, beans, tastings: tastings.length, generator: g, warnings };
}

/** The translation of an element's wording to show, if any, and a note saying so. */
function localized(el: Obj, ctx: ReadContext): { loc: Obj | null; note: string | null } {
  if (!isObj(el.localizations) || !ctx.langs?.length) return { loc: null, note: null };
  const base = text(el.lang, 35);
  const key = pickLocale(Object.keys(el.localizations), base, ctx.langs);
  const loc = key ? el.localizations[key] : null;
  if (!key || !isObj(loc)) return { loc: null, note: null };
  return { loc, note: `Shown in the publisher's own ${key} translation${base ? ` (the original is ${base})` : ""}.` };
}

function readRecipe(r: Obj, ctx: ReadContext): ImportedRecipe {
  const warnings: string[] = [];
  const notes: string[] = [];
  const { loc, note: locNote } = localized(r, ctx);
  if (locNote) warnings.push(locNote);
  const name = text(loc?.title, 200) ?? text(r.title, 200) ?? "CoffeeJSON recipe";

  let tempC: number | null = null;
  const t = point(r.water_temp);
  if (t) {
    if (t.unit === "celsius") tempC = t.n;
    else if (t.unit === "fahrenheit") tempC = ((t.n - 32) * 5) / 9;
    else warnings.push("The temperature was left out (a unit Brewlab doesn't know).");
    if (tempC != null) {
      tempC = round(tempC);
      if (t.derived) warnings.push(`Temperature: ${tempC} °C is ${t.derived} ${own(UNIT_WORDS, t.unit) ?? ""}, the range the recipe gives. Brewlab worked it out; it isn't the recipe's own number.`);
    }
  }
  const grams = (m: unknown, what: string, water = false): number | null => {
    const p = point(m);
    if (!p) return null;
    let g: number | null = null;
    if (p.unit === "gram") g = p.n;
    else if (p.unit === "ounce") g = p.n * G_PER_OZ;
    else if (p.unit === "milliliter" && water) g = p.n; // the format counts 1 mL of brew water as 1 g
    else { warnings.push(`${what} was left out (a unit Brewlab doesn't know).`); return null; }
    g = round(g);
    if (p.derived) warnings.push(`${what}: ${g} g is ${p.derived} ${own(UNIT_WORDS, p.unit) ?? ""}, the range the recipe gives. Brewlab worked it out; it isn't the recipe's own number.`);
    return g;
  };

  const doseG = grams(r.coffee, "Coffee");
  // basis: water (the default) or yield; anything else is read from what's there.
  const basis = r.basis === "water" || r.basis === "yield" ? r.basis : isObj(r.water) || isNum(r.ratio) ? "water" : isObj(r.yield) ? "yield" : "water";
  let waterG: number | null = null;
  if (basis === "yield") waterG = grams(r.yield, "Yield"); // Brewlab keeps a shot's yield as its water
  else {
    waterG = grams(r.water, "Water", true);
    const ratio = isNum(r.ratio) && r.ratio > 0 ? r.ratio : null;
    if (waterG == null && ratio && doseG != null) {
      waterG = round(doseG * ratio);
      warnings.push(`Water: ${waterG} g worked out from the recipe's 1:${ratio} ratio.`);
    } else if (waterG != null && ratio && doseG && Math.abs(waterG / doseG - ratio) / ratio > 0.02)
      warnings.push(`The recipe's ratio (1:${ratio}) doesn't match its amounts (1:${round(waterG / doseG)}); Brewlab used the amounts.`);
  }

  // Gear: the person's own by CoffeeJSON id (aliases resolved); else the name only.
  const brewerRef = gearRef(r.brewer, ctx);
  // Brewers by family (one CoffeeJSON id per brewer family); the sender's size (`variant`) picks among yours when it can.
  const family = brewerRef?.id ? ctx.gear.filter((g) => g.type === "brewer" && g.coffeejsonId && canon(g.coffeejsonId, ctx) === brewerRef.id) : [];
  const sized = brewerRef?.variant ? family.filter((g) => (g.variants ?? []).some((v) => v.toLowerCase() === brewerRef.variant!.toLowerCase())) : [];
  const brewer = sized.length === 1 ? sized[0] : family.length === 1 ? family[0] : (sized[0] ?? family[0] ?? null);
  if (brewerRef && !brewer) warnings.push(`Brewer: ${brewerRef.label} isn't in your gear, so the recipe keeps its name only.`);
  else if (brewer && sized.length !== 1 && family.length > 1)
    warnings.push(`Brewer: you have ${family.length} of these (${family.map((g) => g.name).join(", ")}); Brewlab picked ${brewer.name}${brewerRef!.variant ? ` (the recipe says size ${text(brewerRef!.variant, 40)})` : ""}. Check it in the editor.`);

  const cjMethod = typeof r.method === "string" ? (own(FROM_METHOD, r.method) !== undefined ? r.method : "other") : null;
  let method: Method | null = cjMethod ? FROM_METHOD[cjMethod] : null;
  if (basis === "yield" && !method) method = "espresso";
  if (!method && brewer?.defaultMethod) method = brewer.defaultMethod;
  if (cjMethod && !FROM_METHOD[cjMethod]) warnings.push(`Method: Brewlab has no ${METHOD_WORDS[cjMethod]} grind category${method ? `, so it uses ${brewer?.name ?? "the brewer"}'s (${METHOD_LABELS[method]})` : "; choose one in the editor"}.`);

  // Grind: the sender's words are kept as written; a number is read for the same grinder or converted by Brewlab.
  const g = isObj(r.grind) ? r.grind : {};
  const grinderRef = gearRef(g.grinder, ctx);
  const setting = text(isNum(g.setting) ? plain(g.setting) : g.setting, 100); // a bare number reads as its text
  const size = own(SIZE_WORDS, g.size) ?? null;
  const microns = isNum(g.microns_approx) && g.microns_approx > 0 ? Math.round(g.microns_approx) : null;
  const statedGrind = [grinderRef?.label, setting].filter(Boolean).join(", ") || null;
  if (statedGrind) notes.push(`Grind in the recipe: ${statedGrind}.`);
  if (size || microns) notes.push(`Grind size in the recipe: ${[size, microns ? `about ${microns} µm` : null].filter(Boolean).join(", ")}.`);
  const grind = grindOptions(ctx, grinderRef, setting, method, warnings);
  const pick = grind.find((o) => o.how === "same") ?? grind.find((o) => o.setting != null) ?? null;
  // A blade grinder has no dial to convert to, but it can go by the recipe's size. Its setting, when the sender had one too, is a time.
  const blades = ctx.gear.filter((x) => x.type === "grinder" && isBlade(x));
  const time = /^(\d{1,3}) ?(?:s|secs?|seconds?)$/i.exec(setting ?? ""), bladeTime = time && Number(time[1]) >= 1 && Number(time[1]) <= 600 ? Number(time[1]) : null;
  const blade = pick ? null : blades.find((x) => bladeTime != null && x.name.toLowerCase() === grinderRef?.label.toLowerCase()) ?? (isGrindSize(g.size) ? blades[0] ?? null : null);
  const bladeGrind = blade ? { grindSize: isGrindSize(g.size) ? g.size : null, grindTimeSec: blade.name.toLowerCase() === grinderRef?.label.toLowerCase() ? bladeTime : null } : null;
  if (!pick && !blade && (setting || size || microns)) warnings.push(`Grind: no setting was filled in${setting ? " (Brewlab couldn't work one out for your grinders)" : ""}. Choose one in the editor${size ? ` (the recipe says ${size})` : ""}.`);

  // Steps, in order. A step pours when it has a time and a water target, whatever its kind. Prep before anything is
  // timed or poured goes to the notes (Brewlab's timer starts at the first step).
  const steps: Step[] = [];
  const before: string[] = [], prepSteps: number[] = [];
  let pours = 0, untimed = 0;
  const raw = Array.isArray(r.steps) ? r.steps : [];
  const locSteps = loc && Array.isArray(loc.steps) && loc.steps.length === raw.length ? (loc.steps as unknown[]) : null;
  if (loc && Array.isArray(loc.steps) && !locSteps) warnings.push("The translation's steps don't line up with the recipe's, so the steps are in the original language.");
  const parsed = raw.flatMap((s, i) => {
    if (!isObj(s)) return [];
    const l = locSteps && isObj(locSteps[i]) ? (locSteps[i] as Obj) : {};
    const kind = typeof s.kind === "string" ? (own(KIND_LABELS, s.kind) !== undefined ? s.kind : "other") : "pour";
    const at = isNum(s.at_s) && s.at_s >= 0 ? Math.round(s.at_s) : null;
    const to = s.to_water ? grams(s.to_water, `Step ${i + 1} water`, true) : null;
    return [{ i, kind, at, to, pours: at != null && to != null, label: text(l.label, 200) ?? text(s.label, 200), instruction: text(l.instruction, 400) ?? text(s.instruction, 400), dur: s.action_duration_s }];
  });
  // A step that pours is still what it says it is (the format: a stir to 100 g is a stir with a water target, not a pour).
  // Only a pour, or a kind Brewlab doesn't know (it may be a newer sort of pour), is named as one.
  const pourLike = (s: { kind: string; pours: boolean }) => s.pours && (s.kind === "pour" || s.kind === "other");
  const pourCount = parsed.filter(pourLike).length;
  for (const s of parsed) {
    if (!steps.length && s.at == null && s.to == null) {
      const what = s.label ?? KIND_LABELS[s.kind as keyof typeof KIND_LABELS];
      prepSteps.push(s.i);
      before.push(s.instruction ? `${what}: ${s.instruction}` : what);
      continue;
    }
    if (pourLike(s)) pours++;
    const named = s.label ?? (pourLike(s) ? (pourCount > 1 ? `Pour ${pours}` : "Pour") : KIND_LABELS[s.kind as keyof typeof KIND_LABELS]);
    const label = !s.label && (pourLike(s) || (s.pours && s.kind === "bloom")) ? `${named} to ${s.to}g` : named;
    const dur = isNum(s.dur) && s.dur > 0 ? `over ${Math.round(s.dur)} s` : null;
    // A water target without a time isn't a pour Brewlab can time: it stays in the words.
    const loose = !s.pours && s.to != null ? `to ${s.to} g` : null;
    const detail = [s.instruction, loose, dur].filter(Boolean).join(", ") || null;
    if (s.at == null) untimed++;
    steps.push({ coffeejsonIndex: s.i, label, detail, targetWaterG: s.pours ? s.to : null, atSec: s.at });
  }
  // finish_s ("seconds from brew start to the drawdown / brewer-removal cue — for espresso, the target shot time") is the
  // recipe's target time (owner's choice 2026-12-16; before, Brewlab added a Finish step at it).
  // A window (finish_window_s) is shown as the recipe gives it; without a finish_s the target is its end, which is said (the
  // format's rule: max, else min, never a midpoint).
  const secs = (x: unknown) => (isNum(x) && x > 0 && x <= 36000 ? Math.round(x) : null);
  const win = isObj(r.finish_window_s) ? r.finish_window_s : {};
  const wMin = isNum(win.min) && win.min >= 0 ? win.min : null, wMax = isNum(win.max) && win.max >= 0 ? win.max : null;
  const windowSaid = wMin != null && wMax != null ? `${fmtClock(wMin)}–${fmtClock(wMax)}` : wMax != null ? `up to ${fmtClock(wMax)}` : wMin != null ? `at least ${fmtClock(wMin)}` : null;
  const finish = secs(r.finish_s) ?? secs(wMax ?? wMin);
  if (windowSaid && secs(r.finish_s) == null && finish != null) warnings.push(`Target time: the recipe says ${windowSaid}; Brewlab aims for ${fmtClock(finish)}, the ${wMax != null ? "end" : "start"} of that.`);
  const long = isNum(r.finish_s) && r.finish_s > 36000 ? fmtClock(r.finish_s) : finish == null && (wMax ?? wMin ?? 0) > 36000 ? windowSaid : null;
  if (long && finish == null) warnings.push(`Target time: the recipe says ${long}, longer than the 10 hours Brewlab's target time goes up to, so there's no target.`);
  // Steps are optional in CoffeeJSON, but a Brewlab recipe needs one to save or time: start from one, said to be Brewlab's.
  // (A share of the unchanged recipe still sends none: the kept element's steps ride as they came.)
  if (!steps.length && !untimed) {
    const shot = basis === "yield";
    steps.push({ label: shot ? "Pull the shot" : waterG != null ? `Pour to ${waterG}g` : "Brew", detail: null, targetWaterG: shot ? null : waterG, atSec: 0 });
    warnings.push(`The recipe has no timed steps, so Brewlab started one: ${shot ? "the shot" : "all the water"} at 0:00. That's Brewlab's, not the recipe's; change it as you like.`);
  }
  if (steps.length > 50) { warnings.push(`Only the first 50 of the recipe's ${steps.length} steps were kept.`); steps.length = 50; }
  if (untimed) warnings.push(`${untimed === 1 ? "One step has" : `${untimed} steps have`} no start time in the recipe; add ${untimed === 1 ? "it" : "them"} before saving.`);
  if (before.length) notes.unshift(`Before you start:\n${before.map((b) => `- ${b}`).join("\n")}`);

  // The rest of the recipe, as text.
  const desc = text(loc?.description, 600) ?? text(r.description, 600);
  let more = text(loc?.notes, 3000) ?? text(r.notes, 3000);
  let milkG: number | null = null, milkType: string | null = null, drink: string | null = null;
  // A drink without milk goes in the notes as its own "Drink: Americano." paragraph (how Brewlab writes it): back into the field.
  const asks = method != null && (ctx.drinkMethods ?? ["espresso", "moka"]).includes(method);
  const said = asks && more ? DRINK_LINE.exec(more) : null;
  if (said && more) {
    drink = (ctx.drinks ?? []).find((d) => d.toLowerCase() === said[1].trim().toLowerCase()) ?? said[1].trim().slice(0, 60);
    more = withoutDrinkLine(more) || null;
  }
  // More than one filter, or where one sits, is a "Filters: …" paragraph Brewlab wrote: back into the field, so it follows the filters when shared again.
  const listed = more && isObj(r.filter) ? readFiltersNote(more, text(r.filter.label, 100)) : null;
  if (listed) more = withoutBlock(more!, listed.block) || null;
  const prepared = more ? readPrepNote(more) : null;
  if (prepared) more = withoutBlock(more!, prepared.block) || null;
  if (more) notes.unshift(more);
  if (desc) notes.unshift(desc);
  const basket = readBasketWords(gearRef(r.basket, ctx)?.label ?? null);
  const shot = [stated(r.pressure) ? `pressure ${stated(r.pressure)}` : null, isNum(r.preinfusion_s) && r.preinfusion_s > 0 ? `pre-infusion ${r.preinfusion_s} s` : null].filter(Boolean);
  if (shot.length) notes.push(`Shot: ${shot.join(", ")}.`);
  if (windowSaid) notes.push(`Brew time in the recipe: ${windowSaid}.`);
  let filters: FiltersUsed = null;
  if (isObj(r.filter) && text(r.filter.label, 100)) {
    const label = text(r.filter.label, 100)!;
    filters = tidyFilters((listed?.filters ?? [{ id: null, name: label, n: 1, place: null }]).map((f) => {
      const own = ctx.filters?.find((x) => x.name.trim().toLowerCase() === f.name.toLowerCase());
      return { ...f, id: own?.id ?? null, name: own?.name ?? f.name };
    }));
  } else if (isObj(r.filter)) {
    const f = r.filter;
    const what = [text(f.label, 100), typeof f.material === "string" ? `${f.material} filter` : null].filter(Boolean).join(", ");
    if (what) notes.push(`Filter: ${what}.`);
  }
  if (Array.isArray(r.additions)) {
    // The first milk addition fills the milk fields. Only where Brewlab asks for the drink (espresso, moka): elsewhere the
    // milk fields aren't shown or kept.
    const m = asks ? r.additions.find((a): a is Obj => isObj(a) && a.type === "milk") : undefined;
    let inFields = false;
    if (m) {
      milkG = m.amount != null ? grams(m.amount, "Milk") : null;
      // Its note may name the drink and the milk ("Latte, Oat milk", how Brewlab writes it): parts that are one of Brewlab's.
      const raw = (text(m.note, 200) ?? "").split(/[,;]/).map((x) => x.trim()).filter(Boolean);
      const parts = raw.map((x) => x.replace(/\bmilk\b/gi, "").trim().toLowerCase()).filter(Boolean);
      milkType = (ctx.milkTypes ?? []).find((t) => parts.includes(t.toLowerCase())) ?? null;
      drink = (ctx.drinks ?? []).find((t) => parts.includes(t.toLowerCase())) ?? drink;
      // Words of your own, as Brewlab writes them: "<drink>, <milk> milk" (two parts, the second ending in "milk").
      const own = raw.length === 2 && /\S\s+milk$/i.test(raw[1]) && !/\bmilk$/i.test(raw[0]) ? raw : raw.length === 1 && /\S\s+milk$/i.test(raw[0]) ? [null, raw[0]] : null;
      if (own) {
        if (!milkType) milkType = own[1]!.replace(/\s+milk$/i, "").trim().slice(0, 60) || null;
        if (own[0] && !drink) drink = own[0].slice(0, 60);
      }
      // Said in full by the fields (its amount read, every part of its note known, no temperature): not repeated in the notes.
      inFields = (m.amount == null || milkG != null) && stated(m.temperature) == null
        && parts.every((x) => x === milkType?.toLowerCase() || x === drink?.toLowerCase());
    }
    let iced = false;
    const adds = r.additions.filter(isObj).filter((a) => !(inFields && a === m)).map((a) => {
      if (a.type === "ice") iced = true;
      return [text(a.type, 40), stated(a.amount), stated(a.temperature) ? `at ${stated(a.temperature)}` : null, text(a.note, 200) ? `(${text(a.note, 200)})` : null].filter(Boolean).join(" ");
    }).filter(Boolean);
    if (adds.length) notes.push(`${iced ? "Iced. " : ""}Add: ${adds.join("; ")}.`);
  }
  const author = isObj(r.author) ? text(r.author.name, 120) : null;
  const authorUrl = isObj(r.author) ? webUrl(r.author.url) : null;
  const basedOn = webUrl(r.based_on);
  if (author) notes.push(`Recipe by ${author}${authorUrl ? ` (${authorUrl})` : ""}.`);
  if (basedOn) notes.push(`Based on ${basedOn}`);

  const draft: ImportedRecipe["draft"] = {
    name, method, brewerId: brewer?.id ?? null, brewerName: brewer?.name ?? brewerRef?.label ?? null, doseG, waterG, tempC,
    grinderId: pick?.grinderId ?? blade?.id ?? null, grinderName: pick?.name ?? blade?.name ?? null, grindSetting: pick?.setting ?? null, ...(bladeGrind ?? {}), steps,
    notes: notes.join("\n\n").slice(0, 5000) || null, coffee: null, inventoryId: null, targetSec: finish,
    ...(milkG != null || milkType || drink ? { milkG, milkType, drink } : {}), ...(filters ? { filters } : {}), ...(basket ? { basket } : {}), ...(prepared ? { puckPrep: prepared.prep } : {}),
  };
  return { draft, statedGrind, grind, warnings, recommended: r.recommended === true, bean: null, carried: keep(r, { ...recipeBase(draft), prepSteps }) };
}

const canon = (id: string, ctx: ReadContext) => ctx.registry?.(id)?.id ?? id;

/**
 * A gear object's id (aliases resolved; null for "custom") and the name to show: the registry's label for an id it
 * knows, else the sender's label. An id the registry doesn't know still matches gear you gave that id yourself.
 */
function gearRef(x: unknown, ctx: ReadContext): { id: string | null; label: string; variant: string | null } | null {
  if (!isObj(x)) return null;
  const raw = typeof x.id === "string" && x.id !== "custom" && COFFEEJSON_ID.test(x.id) ? x.id : null;
  const known = raw ? ctx.registry?.(raw) ?? null : null;
  const named = known?.label ?? text(x.label, 200) ?? ([text(x.brand, 80), text(x.model, 120)].filter(Boolean).join(" ") || null);
  const label = [named ?? (raw ? raw.replace(/-/g, " ") : null), text(x.variant, 40)].filter(Boolean).join(" ");
  // The whole version is compared (two can share a long beginning); only what's shown is shortened.
  return label ? { id: known?.id ?? raw, label, variant: text(x.variant, Infinity) } : null;
}

/** How the sender's variant and a grinder's compare: "different" only when both are stated; either one missing is "unknown". */
const variantMatch = (stated: string | null, g: GearRef) => versionMatch(stated ? [stated] : [], g.variants);

/** A setting for each of the person's grinders, from the sender's grinder and setting. */
function grindOptions(ctx: ReadContext, ref: { id: string | null; label: string; variant: string | null } | null, setting: string | null, method: Method | null, warnings: string[]): GrindOption[] {
  const mine = ctx.gear.filter((g) => g.type === "grinder" && !isBlade(g));
  const cjId = ref?.id ?? null, variant = ref?.variant ?? null, shown = text(variant, 40);
  // The same grinder: its id, unless both sides name a variant and they differ (an Ode Gen 2 setting means nothing on a Gen 1).
  const byId = cjId ? mine.filter((g) => g.coffeejsonId && canon(g.coffeejsonId, ctx) === cjId) : [];
  const own = byId.find((g) => variantMatch(variant, g) === "same") ?? byId.find((g) => variantMatch(variant, g) === "unknown") ?? null;
  const library = !own && cjId ? ctx.libraryGrinder(cjId, variant) : null;
  const source: Grinder | null = own ?? (library && variantMatch(variant, library) !== "different" ? library : null);
  const otherVersion = !source && variant ? byId[0] ?? library : null;
  if (setting && otherVersion) warnings.push(`Grind: the recipe's grinder is the ${shown} version, not the same as ${otherVersion.name}${otherVersion.variants?.length ? ` (${otherVersion.variants.join(", ")})` : ""}, so its setting wasn't used.`);
  else if (setting && source && variantMatch(variant, source) === "unknown") {
    if (variant) warnings.push(`Grind: the recipe's grinder is the ${shown} version and ${source.name} doesn't say which version it is. Check that they're the same.`);
    else if (source.variants?.length === 1) warnings.push(`Grind: the recipe doesn't say which version of the grinder it means; Brewlab took it as ${source.name} (${source.variants[0]}).`);
  }
  // The sender's number, read on their grinder's scale (a window → its middle, said so).
  const dial = setting && source ? toGrindNumber(setting, source) : setting && /^\s*\d+(\.\d+)?\s*$/.test(setting) ? Number(setting) : null;
  if (dial != null && setting && /\d\s*[-–]\s*\d/.test(setting)) warnings.push(`Grind: ${setting} is a range; Brewlab used its middle.`);
  return mine.map((g): GrindOption => {
    if (!setting || dial == null) return { grinderId: g.id, name: g.name, setting: null, how: null, note: setting ? `Brewlab couldn't read a number from "${setting}".` : null };
    if (own && g.id === own.id) return { grinderId: g.id, name: g.name, setting: dial, how: "same", note: null };
    if (!source) return { grinderId: g.id, name: g.name, setting: null, how: null, note: otherVersion ? `Brewlab has no ranges for the ${shown} version of the recipe's grinder to convert from.` : "The recipe's grinder isn't one Brewlab knows, so there's nothing to convert from." };
    if (!method) return { grinderId: g.id, name: g.name, setting: null, how: null, note: "Choose a method first: conversion works within a method's range." };
    if (!rangeFor(source, method)) return { grinderId: g.id, name: g.name, setting: null, how: null, note: `Brewlab has no ${METHOD_LABELS[method]} range for ${source.name} to convert from.` };
    const c = convertSetting(dial, source, g, method);
    if (!c.ok) return { grinderId: g.id, name: g.name, setting: null, how: null, note: c.message };
    return { grinderId: g.id, name: g.name, setting: c.value, how: "converted", note: c.warning ?? (c.clamped ? `Limited to ${g.name}'s dial.` : null) };
  });
}

function readRestWindow(raw: unknown): BagDraft["restWindow"] {
  if (!isObj(raw)) return null;
  const { min, max } = raw;
  return isNum(min) && isNum(max) && Number.isInteger(min) && Number.isInteger(max) && min >= 0 && min < max && min <= 365 && max <= 730
    ? { rest: min, peakEnd: max } : null;
}

function readBean(b: Obj, ctx: ReadContext): ImportedBean {
  const warnings: string[] = [];
  const lines: string[] = [];
  const { loc, note: locNote } = localized(b, ctx);
  if (locNote) warnings.push(locNote);
  const map = ctx.vocab?.map;
  const roaster = isObj(b.roaster) ? text(b.roaster.name, 200) : null;
  const country = (c: unknown) => (typeof c === "string" && /^[A-Z]{2}$/.test(c) ? ctx.countryName?.(c) ?? c : null);

  // Origin: one place → the Stash's word for it (country, region) and that item's producers, altitude and varietals in
  // the bag's own fields; several → a blend whose items become its components (src/shared/composition.ts), each with
  // its own share when the shares pass Brewlab's check (else they're only in the notes).
  const rawItems = isObj(b.origin) && Array.isArray(b.origin.items) ? b.origin.items : [];
  const items = rawItems.filter(isObj);
  // A stated type stands whatever the item count (the format's rule); else several items are a blend.
  const statedType = isObj(b.origin) ? b.origin.type : null;
  const blend = statedType === "blend" || (statedType !== "single" && items.length > 1);
  let origin: string | null = null;
  const placeOf = (it: Obj) => [text(it.region, 100), country(it.country)].filter(Boolean).join(", ") || null;
  /** An item's place in the Stash's words: its country's origin (by region when one matches), else the country's name; the region left over, if any. */
  const placeWord = (it: Obj): { origin: string | null; region: string | null } => {
    const code = typeof it.country === "string" ? it.country : null;
    const region = text(it.region, 100);
    const known = map && code ? Object.entries(map.origins).filter(([, o]) => o.country === code) : [];
    const byRegion = region ? known.find(([, o]) => o.region && o.region.toLowerCase().split(/,\s*/).includes(region.toLowerCase())) : undefined;
    const word = byRegion?.[0] ?? known.find(([, o]) => !o.region)?.[0] ?? country(code);
    return word ? { origin: word, region: region && !byRegion ? region : null } : { origin: region, region: null };
  };
  // Process: a list matching one of the Stash's processes uses it; else the words.
  const procWord = (raw: unknown): string | null => {
    const list = texts(raw, 40).filter((p) => (CJ_PROCESSES as readonly string[]).includes(p));
    const set = [...new Set(list.filter((p) => p !== "other"))].sort().join(",");
    if (!set) return null;
    const hit = map ? Object.entries(map.processes).find(([name, ps]) => ps.length && [...ps].sort().join(",") === set) : undefined;
    return hit?.[0] ?? set.split(",").map((p) => p.replace(/_/g, " ")).join(", ").replace(/^./, (c) => c.toUpperCase());
  };
  const producersOf = (it: Obj) => (Array.isArray(it.producers) ? it.producers.filter(isObj).map((p) => [text(p.name, 100), text(p.role, 40) ? `(${text(p.role, 40)})` : null].filter(Boolean).join(" ")).filter(Boolean) : []);
  // Varietals: a species name among them (CoffeeJSON's registry lists species as varietals) is the species; the rest the variety.
  const splitVarietals = (raw: unknown) => {
    const all = texts(raw, 60), species: string[] = [], variety: string[] = [];
    for (const v of all) { const sp = speciesWord(v, ctx.vocab?.species ?? []); if (sp) { if (!species.includes(sp)) species.push(sp); } else variety.push(v); }
    return { species: species.join(", ").slice(0, 100) || null, variety: variety.join(", ").slice(0, 200) || null };
  };
  // Altitude in metres (feet converted); one end only ("up to 2,000 m") or an unknown unit can't be numbers: said in the notes.
  const altitudeOf = (a: unknown, who: string): { elevationLow: number | null; elevationHigh: number | null } => {
    const none = { elevationLow: null, elevationHigh: null };
    if (!isObj(a)) return none;
    const k = a.unit === "meter" ? 1 : a.unit === "foot" ? M_PER_FT : null;
    const said = stated(a);
    const low = k != null ? (isNum(a.value) ? a.value * k : isNum(a.min) ? a.min * k : null) : null;
    const high = k != null && !isNum(a.value) && isNum(a.min) && isNum(a.max) ? a.max * k : null;
    if (low != null) {
      const t = tidyElevation(low, high);
      // A value Brewlab can't take (below 0, above the highest farm, a top below the bottom) isn't made into another one.
      const fits = t.elevationLow === low && (high == null || t.elevationHigh === high || Math.abs(high - low) < 1e-9);
      if (fits) return t;
      if (said) lines.push(`Altitude${who}: ${said}.`);
      warnings.push(`The altitude${who} (${said ?? "as given"}) isn't one Brewlab can take as numbers (${high != null && high < low ? "its top is below its bottom" : "outside 0–" + MAX_ELEVATION_M.toLocaleString("en-US") + " m"}), so it's in the notes.`);
      return none;
    }
    if (said) lines.push(`Altitude${who}: ${said}.`);
    return none;
  };
  let own1: { variety: string | null; species: string | null; producer: string | null; elevationLow: number | null; elevationHigh: number | null } = { variety: null, species: null, producer: null, elevationLow: null, elevationHigh: null };
  let components: Component[] | null = null;
  if (blend) {
    origin = (map && Object.entries(map.origins).find(([, o]) => o.blend)?.[0]) ?? "Blend";
    const parts = items.map((it) => [isNum(it.percentage) ? `${it.percentage}%` : null, text(it.name, 100), placeOf(it) ? `(${placeOf(it)})` : null].filter(Boolean).join(" ")).filter(Boolean);
    const elevated = new Set<Obj>();
    let list = tidyComponents(items.map((it) => {
      const place = placeWord(it), v = splitVarietals(it.varietals);
      const alt = altitudeOf(it.altitude, ` (${place.origin ?? text(it.name, 100) ?? "a component"})`);
      if (alt.elevationLow != null) elevated.add(it);
      return { coffeejsonIndex: rawItems.indexOf(it), name: text(it.name, 200) ?? place.region, origin: place.origin, processMethod: procWord(it.process), ...v,
        producer: producersOf(it).join(", ").slice(0, 200) || null, ...alt, pct: isNum(it.percentage) ? it.percentage : null };
    }));
    let sharesOff = false;
    if (list.length >= 2 && componentsProblem(list) && !componentsProblem(list.map((c) => ({ ...c, pct: null })))) {
      warnings.push(`The blend's shares (${parts.join("; ")}) don't pass Brewlab's check (${componentsProblem(list)}), so they're in the notes only.`);
      list = list.map((c) => ({ ...c, pct: null }));
      sharesOff = true;
    }
    if (list.length >= 2 && !componentsProblem(list)) components = list;
    // Without components (one part stated, or parts with neither a place nor a name) what's said of each part is only here.
    const said = components ? parts : items.map((it, i) => [[isNum(it.percentage) ? `${it.percentage}%` : null, text(it.name, 100), placeOf(it) ? `(${placeOf(it)})` : null].filter(Boolean).join(" "),
      procWord(it.process), texts(it.varietals, 60).join(" and "), producersOf(it).join(" and "), elevated.has(it) ? stated(it.altitude) : null].filter(Boolean).join(", ")).filter(Boolean);
    if (said.length && (!components || sharesOff)) lines.push(`Blend: ${said.join("; ")}.`);
    for (const it of items) if (text(it.harvest_time, 60)) lines.push(`Harvest${text(it.name, 100) ? ` (${text(it.name, 100)})` : ""}: ${text(it.harvest_time, 60)}.`);
  } else if (items.length === 1) {
    const it = items[0];
    const place = placeWord(it);
    origin = place.origin;
    if (place.region) lines.push(`Region: ${place.region}.`);
    if (text(it.name, 100)) lines.push(`Lot: ${text(it.name, 100)}.`);
    const v = splitVarietals([...texts(b.varietals, 60), ...texts(it.varietals, 60)]);
    own1 = { ...v, producer: producersOf(it).join(", ").slice(0, 200) || null, ...altitudeOf(it.altitude, "") };
    if (text(it.harvest_time, 60)) lines.push(`Harvest: ${text(it.harvest_time, 60)}.`);
  } else if (items.length) {
    // One coffee from several places: their values together in the bag's own fields, each place's own details in the notes.
    const uniq = (xs: (string | null)[]) => [...new Map(xs.filter((x): x is string => !!x).map((x) => [x.toLowerCase(), x])).values()].join(", ").slice(0, 200) || null;
    origin = uniq(items.map((it) => placeWord(it).origin));
    const v = splitVarietals([...new Set([...texts(b.varietals, 60), ...items.flatMap((it) => texts(it.varietals, 60))])]);
    const alts = items.map((it) => altitudeOf(it.altitude, ` (${text(it.name, 100) ?? placeOf(it) ?? "one of its places"})`)).filter((a) => a.elevationLow != null);
    const low = alts.length ? Math.min(...alts.map((a) => a.elevationLow!)) : null, high = alts.length ? Math.max(...alts.map((a) => a.elevationHigh ?? a.elevationLow!)) : null;
    own1 = { ...v, producer: uniq(items.flatMap(producersOf)), elevationLow: low, elevationHigh: high === low ? null : high };
    lines.push(`From: ${items.map((it) => [text(it.name, 100), placeOf(it) ? (text(it.name, 100) ? `(${placeOf(it)})` : placeOf(it)) : null, isNum(it.percentage) ? `${it.percentage}%` : null,
      procWord(it.process), stated(it.altitude), text(it.harvest_time, 60) ? `harvest ${text(it.harvest_time, 60)}` : null].filter(Boolean).join(", ")).filter(Boolean).join("; ")}.`);
  }
  if (!blend && !items.length) own1 = { ...own1, ...splitVarietals(b.varietals) };

  // Process: the bean's, else its one origin's.
  const processMethod = procWord(Array.isArray(b.process) ? b.process : !blend && items.length === 1 ? items[0].process : [])
    ?? (!blend && items.length > 1 ? [...new Set(items.map((it) => procWord(it.process)).filter(Boolean))].join(", ") || null : null);
  if (b.decaf === true) lines.push("Decaf.");
  if (text(b.drying_method, 60)) lines.push(`Dried: ${text(b.drying_method, 60)!.replace(/_/g, " ")}.`);
  const varietals = texts(b.varietals, 60);
  if (blend && varietals.length) lines.push(`Varietals: ${varietals.join(", ")}.`);

  // Roast: one of the format's six levels → the Stash's (an unknown one is left out). Agtron as stated.
  const roastLevelId = typeof b.roast_level === "string" ? own(map?.roastFrom, b.roast_level) ?? null : null;
  const roastLevel = roastLevelId ? ctx.vocab!.roastLevels.find((l) => l.id === roastLevelId)?.label ?? null : null;
  if (isNum(b.roast_agtron)) lines.push(`Agtron: ${b.roast_agtron} (the roaster's).`);
  let roastDate: string | null = typeof b.roast_date === "string" && realDate(b.roast_date) ? b.roast_date : null;
  if (typeof b.roast_date === "string" && b.roast_date.trim() && !roastDate) warnings.push(`The roast date ("${text(b.roast_date, 40)}") isn't a date, so it was left out.`);
  const today = ctx.today && realDate(ctx.today) ? ctx.today : new Date(Date.now() + 36e5 * 14).toISOString().slice(0, 10);
  if (roastDate && roastDate > today) { warnings.push(`The roast date (${roastDate}) is in the future, so it was left out.`); roastDate = null; }
  if (text(b.production_roaster, 80)) lines.push(`Roasted on: ${text(b.production_roaster, 80)}.`);

  // Rest: both ends → the bag's own window; one end only → the notes (nothing is assumed about the other end).
  const restWindow = readRestWindow(b.rest_days);
  if (isObj(b.rest_days)) {
    const lo = isNum(b.rest_days.min) && b.rest_days.min >= 0 ? b.rest_days.min : null, hi = isNum(b.rest_days.max) && b.rest_days.max >= 0 ? b.rest_days.max : null;
    const said = lo != null && hi != null ? `${lo}–${hi} days after roasting` : lo != null ? `from ${lo} days after roasting` : hi != null ? `within ${hi} days of roasting` : null;
    if (said) lines.push(`Rest: the roaster says brew it ${said}.`);
  }
  if (own(FORM_WORDS, b.form) && b.form !== "bean" && b.form !== "ground") lines.push(`Form: ${own(FORM_WORDS, b.form)}.`);
  if (own(EXTRACTION_WORDS, b.preferred_extraction)) lines.push(`Roasted for ${own(EXTRACTION_WORDS, b.preferred_extraction)} (the roaster's intent; any brew works).`);
  const certs = texts(b.certifications, 60);
  if (certs.length) lines.push(`Certifications the roaster states (not checked): ${certs.map((c) => c.replace(/_/g, " ")).join(", ")}.`);

  // The roaster's words: tasting notes become the bag's tags; their description is quoted, never read for facts.
  const roasterNotes = (loc && Array.isArray(loc.roaster_notes) ? texts(loc.roaster_notes, 60) : texts(b.roaster_notes, 60)).slice(0, 40);
  if (roasterNotes.length) lines.unshift(`Tasting notes are ${roaster ? `${roaster}'s` : "the roaster's"}.`);
  const desc = text(loc?.description, 2500) ?? text(b.description, 2500);
  if (desc) lines.unshift(`${roaster ? `${roaster} says` : "The roaster says"}: “${desc}”`);

  let name = text(loc?.name, 200) ?? text(b.name, 200);
  if (!name) {
    name = [roaster, origin].filter(Boolean).join(" ") || "CoffeeJSON coffee";
    warnings.push(`The file doesn't name the coffee, so Brewlab called it "${name}".`);
  }
  const draft: BagDraft = {
    name, roaster, origin, processMethod, roastLevel, roastDate, tastingNotes: roasterNotes, url: webUrl(b.url), restWindow, ...own1, components,
    ...(typeof b.decaf === "boolean" ? { decaffeination: b.decaf ? "decaf" : "none" } : {}),
    ...(b.form === "ground" ? { preGround: true } : {}),
    notes: lines.length ? `From a CoffeeJSON file:\n${lines.join("\n")}`.slice(0, 5000) : null,
  };
  return { draft, warnings, existing: null, carried: keep(b, bagBase(draft)) };
}

/* ------------------------------ writing ------------------------------ */

export interface RecipeOut {
  name: string; method: Method | null; doseG: number; waterG: number; tempC: number | null; grindSetting: number | null;
  steps: Step[]; notes: string | null; brewerId?: string | null; brewerName?: string | null; grinderId?: string | null; grinderName?: string | null;
  targetSec?: number | null;
  drink?: string | null; milkG?: number | null; milkType?: string | null;
  /** The filters; the first goes out as the format's `filter`, `material` from your gear (unknown = other). */
  filters?: (UsedFilter & { material?: string | null })[] | null;
  /** The brewer's basket, by its name and size. */
  basket?: BasketUsed;
  /** Said in the notes: the format has no puck prep. */
  puckPrep?: PuckPrep;
  /** On a blade grinder: how coarse (the format's `grind.size`) and how long (its `setting`, in words). */
  grindSize?: string | null; grindTimeSec?: number | null;
}
export interface WriteContext {
  /** CoffeeJSON's gear registry, as for reading. */
  registry?: (id: string) => { id: string; label: string } | null;
}

/** A default step name Brewlab writes ("Bloom", "Pour 2", "Pour to 300g"), left out of the file so each app names it. */
const DERIVED_LABEL = /^(bloom|pour|pulse|pull)( \d+)?( to \d+(\.\d+)? ?g)?$|^(wait|stir|swirl|press|drawdown|finish|step \d+)$/i;
const KIND_OF: [RegExp, string][] = [[/^bloom/i, "bloom"], [/^(stir|swirl)/i, "stir"], [/^press|^plunge/i, "press"], [/^wait|^steep/i, "wait"], [/^drawdown/i, "drawdown"], [/^pull/i, "pull"], [/^flip|^invert/i, "flip"]];
/** Brewlab's own line on recipes opened by an earlier build; never sent on. */
const OPENED_LINE = /\n*Opened from a CoffeeJSON recipe\.\s*$/;

type GearIn = { brewer: GearRef | null; brewerName: string | null; grinder: (GrinderLike & GearRef) | null; grinderName: string | null };

/** A gear object: a registry id with the registry's label (and the size as its variant); anything else as custom with its name. */
function gearObj(g: GearRef | null, name: string | null, ctx: WriteContext) {
  if (!g && !name) return undefined;
  const known = g?.coffeejsonId ? (ctx.registry ? ctx.registry(g.coffeejsonId) : { id: g.coffeejsonId, label: g.name }) : null;
  if (known) return { id: known.id, label: known.label, ...(g?.variants?.length === 1 ? { variant: g.variants[0] } : {}) };
  return { id: "custom", label: g?.name ?? name!, ...(g?.brand ? { brand: g.brand } : {}) };
}

/** Older imports put finish_s into a final waterless Finish cue. */
const finishCue = (label: unknown, water: unknown, at: unknown) => typeof label === "string" && /^finish$/i.test(label.trim()) && water == null && at != null;
/** A step's kind from its name. With water it's a pour, unless it carries another kind's own name ("Stir" to 225 g is a stir). */
const stepKind = (label: string, water: number | null) => {
  const named = Object.keys(KIND_LABELS).find((k) => k !== "pour" && k !== "other" && KIND_LABELS[k].toLowerCase() === label.trim().toLowerCase());
  if (water != null && water > 0) return named ?? (/^bloom/i.test(label) ? "bloom" : "pour");
  return named ?? KIND_OF.find(([re]) => re.test(label))?.[1] ?? "other";
};

/** A Brewlab recipe as a CoffeeJSON recipe element, written fresh from its fields. */
function authorRecipe(r: RecipeOut, gear: GearIn, ctx: WriteContext): Obj {
  // "Brewer default" goes out as the brewer's method, so a reader knows a shot (yield) and a milk drink.
  const method = r.method ?? gear.brewer?.defaultMethod ?? null;
  const espresso = method === "espresso";
  // A Finish step without water (how Brewlab read finish_s before the target time) still goes out as finish_s when there's no target.
  const last = r.steps.at(-1);
  const lastFinish = r.steps.length > 1 && last && finishCue(last.label, last.targetWaterG, last.atSec);
  const steps = (lastFinish ? r.steps.slice(0, -1) : r.steps).map((s) => {
    const label = s.label.trim();
    // A step "to 0 g" (a timed prep before the first pour) has no water to reach: it goes out as a cue (to_water must be above 0).
    const water = s.targetWaterG != null && s.targetWaterG > 0 ? s.targetWaterG : null;
    const kind = stepKind(label, espresso ? null : water); // a shot's steps carry no water, so they always say their kind
    return {
      ...(kind !== "pour" ? { kind } : {}),
      ...(s.atSec != null ? { at_s: s.atSec } : {}),
      ...(water != null && !espresso ? { to_water: { value: water, unit: "gram" } } : {}),
      ...(s.detail?.trim() ? { instruction: s.detail.trim() } : {}),
      ...(label && !DERIVED_LABEL.test(label) && label !== KIND_LABELS[kind] ? { label } : {}),
    };
  });
  const grinder = gearObj(gear.grinder, gear.grinderName, ctx);
  const brewer = gearObj(gear.brewer, gear.brewerName, ctx);
  const setting = r.grindSetting != null ? fmtGrind(r.grindSetting, gear.grinder) : r.grindTimeSec != null ? `${r.grindTimeSec} s` : null;
  const grindSize = r.grindSetting == null && isGrindSize(r.grindSize) ? r.grindSize : null;
  const french = gear.brewer?.category === "french-press";
  // The drink's paragraph once (a copy already in the notes isn't repeated); a note of the person's own stays as written.
  const dn = drinkNote(r);
  const own = r.notes?.replace(OPENED_LINE, "").trim() ?? "";
  const fn = filtersNote(r.filters), pn = prepNote(r.puckPrep);
  const notes = [own.split("\n\n").filter((p) => p.trim() !== dn && p.trim() !== fn && p.trim() !== pn).join("\n\n").trim(), dn, fn, pn].filter(Boolean).join("\n\n");
  return {
    title: r.name,
    ...(method ? { method: french && method === "immersion" ? "french_press" : TO_METHOD[method] } : {}),
    ...(espresso ? { basis: "yield" } : {}),
    ...(brewer ? { brewer } : {}),
    ...(r.basket ? { basket: { id: "custom", label: basketWords(r.basket)! } } : {}),
    coffee: { value: r.doseG, unit: "gram" },
    ...(espresso ? { yield: { value: r.waterG, unit: "gram" } } : { water: { value: r.waterG, unit: "gram" } }),
    ...(r.tempC != null ? { water_temp: { value: r.tempC, unit: "celsius" } } : {}),
    ...(grinder || setting || grindSize ? { grind: { ...(grinder ? { grinder } : {}), ...(setting ? { setting } : {}), ...(grindSize ? { size: grindSize } : {}) } } : {}),
    ...(steps.length ? { steps } : {}),
    ...(r.targetSec != null ? { finish_s: r.targetSec } : lastFinish ? { finish_s: r.steps.at(-1)!.atSec } : {}),
    ...(milkAddition(r) ? { additions: [milkAddition(r)] } : {}),
    ...(r.filters?.length ? { filter: { material: r.filters[0].material ?? "other", label: r.filters[0].name } } : {}),
    ...(notes ? { notes } : {}),
  };
}
/** More than one filter, or where one sits: a paragraph of the notes, as the format has a single `filter`. */
const filtersNote = (l: readonly UsedFilter[] | null | undefined) => {
  if (!l?.length || filtersWords(l) === l[0].name) return null;
  // A name with the list's own punctuation in it goes in quotes.
  return `Filters: ${filtersWords(l.map((f) => (/, |\((?:top|bottom)\)$|^\d × /.test(f.name) ? { ...f, name: `“${f.name}”` } : f)))}.`;
};
/** That paragraph read back, only when it says exactly what Brewlab would write for these filters and starts with the element's own. */
function readFiltersNote(notes: string, label: string | null): { block: string; filters: UsedFilter[] } | null {
  for (const block of notes.split("\n\n").map((p) => p.trim())) {
    const said = /^Filters: ([^\n]+)\.$/.exec(block)?.[1];
    if (!said) continue;
    const filters = said.split(/, (?=(?:[^“”]|“[^“”]*”)*$)/).map((part): UsedFilter => {
      const m = /^(?:([2-9]) × )?(.+?)(?: \((bottom|top)\))?$/.exec(part)!;
      return { id: null, name: /^“.*”$/.test(m[2]) ? m[2].slice(1, -1) : m[2], n: Number(m[1] ?? 1), place: (m[3] as UsedFilter["place"]) ?? null };
    });
    if (filters.length <= MAX_KEPT && filters[0].name === label && filtersNote(filters) === block) return { block, filters };
  }
  return null;
}
const filterOf = (key: string | undefined): UsedFilter[] => (key ? (JSON.parse(key) as [string, number, UsedFilter["place"]][]).map(([name, n, place]) => ({ id: null, name, n, place })) : []);
/** Paragraphs reading writes from an element's structured members (see readRecipe). */
const GENERATED_BLOCK = /^(?:(?:Iced\. )?Add: .+\.|Shot: .+\.|Brew time in the recipe: .+\.|Filter: .+\.|Recipe by .+\.|Based on \S+)$/s;
/** A drink without milk, which no addition carries: its own paragraph of the notes (the format has no drink). */
const drinkNote = (r: { drink?: string | null; milkG?: number | null; milkType?: string | null }) =>
  r.drink && !milkAddition(r) ? `Drink: ${r.drink}.` : null;
const DRINK_LINE = /(?:^|\n\n)Drink: ([^\n]{1,60}?)\.(?=\n\n|$)/;
const withoutDrinkLine = (notes: string) => notes.replace(DRINK_LINE, "").trim();
/** Notes without one paragraph (the drink's as Brewlab wrote it). */
const withoutBlock = (notes: string, block: string | null) => block ? notes.split("\n\n").filter((p) => p.trim() !== block).join("\n\n").trim() : notes.trim();
/** The milk as a CoffeeJSON addition (the format has no drink: the drink and the milk go in its note). */
function milkAddition(r: { drink?: string | null; milkG?: number | null; milkType?: string | null }): Obj | null {
  if (r.milkG == null && !r.milkType) return null;
  const note = [r.drink, r.milkType ? `${r.milkType} milk` : null].filter(Boolean).join(", ");
  return { type: "milk", ...(r.milkG != null && r.milkG > 0 ? { amount: { value: r.milkG, unit: "gram" } } : {}), ...(note ? { note } : {}) };
}

/** Replace `keys` of `out` with `fresh`'s (present wins, absent strips). */
/**
 * A kept element goes out as 1.4, so values outside 1.4's vocabularies (a newer minor's, or a sender's mistake) are passed on
 * the way the spec says to read them (06-vocabularies "Unknown-value handling"): categorical sets → "other", ordered scales
 * and claims dropped, derivable switches (basis, origin type) worked out from the data, a measurement in a unit the format
 * doesn't define dropped (it reads as absent). Members Brewlab doesn't know are kept (Overview "Preservation on re-share").
 */
const VOCAB = {
  method: ["pour_over", "immersion", "aeropress", "french_press", "moka", "cold_brew", "siphon", "cezve", "drip", "capsule", "espresso", "other"],
  kind: ["pour", "bloom", "prep", "wait", "stir", "flip", "valve_open", "valve_close", "press", "drawdown", "distribute", "tamp", "pull", "other"],
  size: ["extra_fine", "fine", "medium_fine", "medium", "medium_coarse", "coarse", "extra_coarse"],
  material: ["paper", "metal", "cloth", "other"],
  party: ["person", "organization"],
  process: ["washed", "natural", "pulped_natural", "honey", "anaerobic", "carbonic_maceration", "wet_hulled", "other"],
  roast: ["light", "light_medium", "medium", "medium_dark", "dark", "extra_dark"],
  form: ["bean", "ground", "pod", "drip_bag", "instant", "other"],
  extraction: ["espresso", "filter", "omni"],
  mass: ["gram", "ounce"], water: ["gram", "ounce", "milliliter"], temp: ["celsius", "fahrenheit"], pressure: ["bar"], altitude: ["meter", "foot"],
};
const inV = (list: string[], x: unknown) => typeof x === "string" && list.includes(x);
function conformParty(o: unknown) { if (isObj(o) && "type" in o && !inV(VOCAB.party, o.type)) delete o.type; }
// A mass, water or pressure of 0 or below reads as absent (`nothing`, as when it was opened). A good value beside a bad or
// needless bound stays: the schema check takes the bound out and says so.
function conformUnits(o: Obj, keys: string[], units: string[]) {
  for (const k of keys) if (isObj(o[k]) && (!inV(units, (o[k] as Obj).unit) || nothing(o[k] as Obj))) delete o[k];
}
function conformProcess(o: Obj) { if (Array.isArray(o.process)) o.process = o.process.map((p) => (inV(VOCAB.process, p) ? p : "other")); }
function conformRecipe(out: Obj) {
  if ("method" in out && !inV(VOCAB.method, out.method)) out.method = "other";
  conformUnits(out, ["coffee", "yield"], VOCAB.mass); conformUnits(out, ["water"], VOCAB.water); conformUnits(out, ["water_temp"], VOCAB.temp); conformUnits(out, ["pressure"], VOCAB.pressure);
  if ("basis" in out && !inV(["water", "yield"], out.basis)) { if (out.water != null || out.ratio != null) delete out.basis; else if (out.yield != null) out.basis = "yield"; else delete out.basis; }
  if (isObj(out.grind) && isNum(out.grind.setting)) out.grind = { ...out.grind, setting: plain(out.grind.setting) };
  if (isObj(out.grind) && "size" in out.grind && !inV(VOCAB.size, out.grind.size)) delete out.grind.size;
  if (isObj(out.filter) && "material" in out.filter && !inV(VOCAB.material, out.filter.material)) out.filter.material = "other";
  if (Array.isArray(out.steps)) for (const st of out.steps) if (isObj(st)) { if ("kind" in st && !inV(VOCAB.kind, st.kind)) st.kind = "other"; conformUnits(st, ["to_water"], VOCAB.water); }
  if (Array.isArray(out.additions)) for (const a of out.additions) if (isObj(a)) { conformUnits(a, ["amount"], VOCAB.mass); conformUnits(a, ["temperature"], VOCAB.temp); }
  conformParty(out.author);
  // Custom gear needs a name: its brand and model stand in for a blank label; without either it's left out.
  const named = (o: Obj, k: string) => {
    const g = o[k];
    if (!isObj(g) || g.id !== "custom" || text(g.label)) return;
    const label = [text(g.brand, 80), text(g.model, 120)].filter(Boolean).join(" ");
    if (label) o[k] = { ...g, label }; else delete o[k];
  };
  named(out, "brewer"); named(out, "basket");
  if (isObj(out.grind)) { out.grind = { ...out.grind }; named(out.grind as Obj, "grinder"); }
}
function conformBean(out: Obj) {
  conformParty(out.roaster);
  if ("roast_level" in out && !inV(VOCAB.roast, out.roast_level)) delete out.roast_level;
  if ("form" in out && !inV(VOCAB.form, out.form)) out.form = "other";
  if ("preferred_extraction" in out && !inV(VOCAB.extraction, out.preferred_extraction)) delete out.preferred_extraction;
  conformProcess(out);
  if (isObj(out.origin)) {
    const items = Array.isArray(out.origin.items) ? out.origin.items : null;
    if ("type" in out.origin && !inV(["single", "blend"], out.origin.type)) { if (items) out.origin.type = items.filter(isObj).length > 1 ? "blend" : "single"; else delete out.origin.type; }
    for (const it of items ?? []) if (isObj(it)) { conformProcess(it); conformUnits(it, ["altitude"], VOCAB.altitude); if (Array.isArray(it.producers)) it.producers.forEach(conformParty); }
  }
}

function overlay(out: Obj, fresh: Obj, keys: string[]) {
  for (const k of keys) { if (k in fresh) out[k] = fresh[k]; else delete out[k]; }
}
/** Keep a source member only when the match is unique on both sides. */
function sourceMatch<T>(was: T[], now: T[], current: T, same: (a: T, b: T) => boolean): number {
  const index = was.findIndex((w) => same(w, current));
  return index >= 0 && was.filter((w) => same(w, current)).length === 1 && now.filter((n) => same(was[index], n)).length === 1 ? index : -1;
}

const STEP_FIELD_KEYS = ["label", "instruction", "to_water", "at_s"];

/** An element's water (or a step's) in the sender's millilitres instead of grams: 1 mL of brew water is 1 g, so the number stays. */
function inVolume(o: Obj, volume: boolean): Obj {
  for (const k of ["water", "to_water"]) if (volume && isObj(o[k])) o[k] = { ...o[k], unit: "milliliter" };
  return o;
}

/** Match by source index on new imports. Older carries can safely reuse only unique unchanged steps. */
function mergeSteps(theirs: unknown[], ours: Obj[], was: unknown[][], now: unknown[][], prep: number[] | undefined, volume: boolean): { steps: Obj[]; from: (number | null)[] } {
  // Older carries have no source indexes. The leading prep was read into notes and finish_s into a synthetic cue.
  const prepFromImport = prep != null;
  const rawIndexes = theirs.flatMap((s, i) => isObj(s) ? [i] : []);
  if (!prep) {
    prep = [];
    while (rawIndexes.length) {
      const step = theirs[rawIndexes[0]] as Obj;
      if (step.at_s != null || step.to_water != null) break;
      prep.push(rawIndexes.shift()!);
    }
    const last = was.at(-1);
    if (rawIndexes.length === was.length - 1 && last && finishCue(last[0], last[2], last[3])) was = was.slice(0, -1);
  }
  const same = (a: unknown[], b: unknown[]) => prepFromImport
    ? a[4] != null && a[4] === b[4]
    : JSON.stringify(a.slice(0, 4)) === JSON.stringify(b.slice(0, 4));
  const from: (number | null)[] = [];
  const merged = ours.map((fresh, j) => {
    const i = sourceMatch(was, now, now[j], same);
    from[j] = null;
    if (i < 0) return inVolume(fresh, volume);
    const at = prepFromImport ? was[i][4] as number : rawIndexes.length === was.length ? rawIndexes[i] : -1;
    const source = theirs[at];
    if (!isObj(source)) return inVolume(fresh, volume);
    from[j] = at;
    const step = structuredClone(source);
    inVolume(fresh, isObj(step.to_water) ? step.to_water.unit === "milliliter" : volume);
    STEP_FIELD_KEYS.forEach((key, f) => {
      if (was[i][f] !== now[j][f]) overlay(step, fresh, [key]);
    });
    if (stepKind(was[i][0] as string, was[i][2] as number | null) !== stepKind(now[j][0] as string, now[j][2] as number | null)) overlay(step, fresh, ["kind"]);
    return step;
  });
  const kept = prep.filter((i) => isObj(theirs[i]));
  return { steps: [...kept.map((i) => theirs[i] as Obj), ...merged], from: [...kept, ...from] };
}

/**
 * The sender's translations after an edit (the format's Overview § Preservation on re-share): each loses only the wording whose
 * own text changed, and its steps follow the recipe's (`from`: each step's place in the sender's list, null = a new one; left
 * out when the steps weren't touched), `{}` where nothing is left. `lang` stays. A translation with nothing left goes.
 */
function keepTranslations(out: Obj, raw: Obj, members: string[], from?: (number | null)[]) {
  if (!isObj(out.localizations)) return;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const theirs = Array.isArray(raw.steps) ? raw.steps : [], ours = Array.isArray(out.steps) ? out.steps : [];
  const gone = members.filter((k) => !same(raw[k], out[k]));
  for (const [tag, loc] of Object.entries(out.localizations)) {
    if (!isObj(loc)) continue;
    let touched = false;
    for (const k of gone) if (k in loc) { delete loc[k]; touched = true; }
    if (from && "steps" in loc) {
      touched = true;
      // A list that never lined up says nothing (and mustn't start to line up by accident).
      const words = loc.steps;
      if (!Array.isArray(words) || words.length !== theirs.length || !ours.length) delete loc.steps;
      else loc.steps = from.map((i, j) => {
        const w = i == null ? null : words[i];
        if (i == null || !isObj(w)) return {};
        const src = theirs[i] as Obj, now = ours[j] as Obj;
        return Object.fromEntries(Object.entries(w).filter(([k]) => !["label", "instruction"].includes(k) || same(src[k], now[k])));
      });
    }
    if (touched && !Object.entries(loc).some(([k, v]) => k !== "steps" || (Array.isArray(v) && v.some((s) => isObj(s) && Object.keys(s).length)))) delete out.localizations[tag];
  }
  if (!Object.keys(out.localizations).length) delete out.localizations;
}
/** Which members of a blend's origin item each component field is written to. */
const COMPONENT_KEYS: [(keyof Component)[], string[]][] = [
  [["name"], ["name"]], [["origin"], ["country", "region"]], [["pct"], ["percentage"]], [["processMethod"], ["process"]],
  [["variety", "species"], ["varietals"]], [["producer"], ["producers"]], [["elevationLow", "elevationHigh"], ["altitude"]],
];

/**
 * A recipe as a CoffeeJSON recipe element. One opened from CoffeeJSON (`carried`) goes back as it came, with only what was
 * changed since replaced: everything else the sender wrote (windows, millilitres, author, links, additions, members
 * Brewlab doesn't know) rides along. Changed wording drops its own translations (keepTranslations); changed numbers drop none.
 */
export function recipeElement(r: RecipeOut, gear: GearIn, ctx: WriteContext, carried?: Carried<RecipeBase> | null): Obj {
  const fresh = authorRecipe(r, gear, ctx);
  if (!carried || !isObj(carried.raw) || !isObj(carried.base)) return fresh;
  const was = carried.base, now = recipeBase(r);
  const out: Obj = structuredClone(carried.raw);
  const volume = isObj(out.water) && out.water.unit === "milliliter";
  inVolume(fresh, volume); // a changed amount keeps the unit the recipe states its water in
  delete out.bean_ref; // it named a coffee in the file it came in (a bag share puts the coffee in the same file)
  if (now.name !== was.name) overlay(out, fresh, ["title"]);
  if (now.method !== was.method) overlay(out, fresh, ["method"]);
  if (now.doseG !== was.doseG) overlay(out, fresh, ["coffee"]);
  if (now.waterG !== was.waterG || now.method !== was.method) overlay(out, fresh, ["basis", "water", "yield", "ratio"]);
  // A new dose with the sender's old ratio would make readers work out the wrong water: their water (or yield) stays and the
  // ratio goes; a recipe stated by ratio alone gets Brewlab's amounts.
  else if (now.doseG !== was.doseG) overlay(out, fresh, out.water != null || out.yield != null ? ["ratio"] : ["basis", "water", "yield", "ratio"]);
  if (now.tempC !== was.tempC) overlay(out, fresh, ["water_temp"]);
  if (now.brewer !== was.brewer) overlay(out, fresh, ["brewer"]);
  const sizeChanged = (now.grindSize ?? null) !== (was.grindSize ?? null);
  if (now.grinder !== was.grinder || now.grindSetting !== was.grindSetting || sizeChanged || (now.grindTimeSec ?? null) !== (was.grindTimeSec ?? null)) {
    // Brewlab owns the grinder and setting; the sender's microns stay, and their size unless a blade grinder's was changed.
    const g: Obj = isObj(out.grind) ? { ...out.grind } : {};
    overlay(g, isObj(fresh.grind) ? fresh.grind : {}, ["grinder", "setting", ...(sizeChanged ? ["size"] : [])]);
    if (Object.keys(g).length) out.grind = g; else delete out.grind;
  }
  const stepsChanged = now.steps !== was.steps, notesChanged = now.notes !== was.notes;
  let stepsFrom: (number | null)[] | undefined;
  const targetChanged = (now.targetSec ?? null) !== (was.targetSec ?? null);
  if (stepsChanged) {
    const wasSteps = JSON.parse(was.steps) as unknown[][], nowSteps = JSON.parse(now.steps) as unknown[][];
    const theirs = Array.isArray(out.steps) ? out.steps : [], ours = Array.isArray(fresh.steps) ? fresh.steps as Obj[] : [];
    const { steps: merged, from } = mergeSteps(theirs, ours, wasSteps, nowSteps.slice(0, ours.length), was.prepSteps, volume);
    if (merged.length) out.steps = merged; else delete out.steps;
    stepsFrom = from;
  }
  if (targetChanged) delete out.finish_window_s; // the sender's window was for their time
  if (targetChanged || (stepsChanged && now.targetSec == null)) overlay(out, fresh, ["finish_s"]);
  if ((now.milk ?? "") !== (was.milk ?? "")) {
    // The milk is Brewlab's to change, on the addition it was read from (the first milk one), in place: only what changed is
    // replaced (amount, or the note naming drink and milk); its temperature, the other milk additions and the sender's other
    // additions (ice, syrup …) stay.
    const wasM = was.milk ? milkOf(was.milk) : { drink: null, milkG: null, milkType: null };
    const nowM = now.milk ? milkOf(now.milk) : { drink: null, milkG: null, milkType: null };
    const adds = Array.isArray(out.additions) ? [...out.additions] : [];
    const at = adds.findIndex((a) => isObj(a) && a.type === "milk");
    const ours = milkAddition(nowM);
    if (!ours) { if (at >= 0) adds.splice(at, 1); }
    else if (at < 0) adds.push(ours);
    else {
      const theirs: Obj = { ...(adds[at] as Obj) };
      if (nowM.milkG !== wasM.milkG) overlay(theirs, ours, ["amount"]);
      if (nowM.drink !== wasM.drink || nowM.milkType !== wasM.milkType) overlay(theirs, ours, ["note"]);
      adds[at] = theirs;
    }
    if (adds.length) out.additions = adds; else delete out.additions;
    // A drink without milk rides in the notes: its paragraph follows the drink, the rest of the sender's notes stay.
    if (!notesChanged) {
      const kept = [withoutBlock(typeof out.notes === "string" ? out.notes : "", drinkNote(wasM)), drinkNote(nowM)].filter(Boolean).join("\n\n");
      if (kept) out.notes = kept; else delete out.notes;
    }
  }
  if (now.basket !== was.basket) overlay(out, fresh, ["basket"]);
  if (now.prep !== was.prep && !notesChanged) {
    const kept = [withoutBlock(typeof out.notes === "string" ? out.notes : "", was.prep ?? null), now.prep].filter(Boolean).join("\n\n");
    if (kept) out.notes = kept; else delete out.notes;
  }
  if ((now.filter ?? "") !== (was.filter ?? "")) {
    overlay(out, fresh, ["filter"]);
    if (!notesChanged) {
      const kept = [withoutBlock(typeof out.notes === "string" ? out.notes : "", filtersNote(filterOf(was.filter))), filtersNote(r.filters)].filter(Boolean).join("\n\n");
      if (kept) out.notes = kept; else delete out.notes;
    }
  }
  if (notesChanged) {
    // The editor includes a copy of the prep steps. Keep the structured steps and omit their unchanged copy.
    // So are the other paragraphs reading wrote from structured members the element still carries (additions, the shot,
    // the filter, the author, based on): an unchanged copy would read back twice.
    // The sender's own paragraph that only sounds like one ("Brew time in the recipe: aim for …") isn't one: it's in their text.
    const theirs = [carried.raw, ...(isObj(carried.raw.localizations) ? Object.values(carried.raw.localizations).filter(isObj) : [])]
      .flatMap((o) => [o.notes, o.description]).flatMap((x) => (typeof x === "string" ? x.trim().split("\n\n") : []));
    const generated = was.notes.split("\n\n").filter((block) => (block.startsWith("Before you start:\n- ") || GENERATED_BLOCK.test(block)) && !theirs.includes(block));
    if (generated.length && typeof fresh.notes === "string") {
      const notes = fresh.notes.split("\n\n").filter((block) => !generated.includes(block)).join("\n\n").trim();
      if (notes) fresh.notes = notes; else delete fresh.notes;
    }
    overlay(out, fresh, ["notes", "description"]); // the opened notes held the description
  }
  keepTranslations(out, carried.raw, ["title", "description", "notes"], stepsFrom);
  conformRecipe(out);
  if (out.coffee == null && fresh.coffee != null) out.coffee = fresh.coffee; // required: the sender's was in a unit the format lacks
  return out;
}

/** A recipe as a CoffeeJSON document. */
export function toCoffeeJson(r: RecipeOut, gear: GearIn, generator: { name: string; version: string }, ctx: WriteContext = {}, carried?: Carried<RecipeBase> | null) {
  return nfc({ coffeejson: COFFEEJSON_VERSION, generator, recipes: [recipeElement(r, gear, ctx, carried)] });
}

export interface BagOut {
  name: string; roaster: string | null; origin: string | null; processMethod: string | null; roastLevel: string | null; roastDate: string | null;
  preGround?: boolean;
  grindSize?: string | null;
  decaffeination?: Decaffeination | null;
  url: string | null; tastingNotes: string[];
  variety?: string | null; producer?: string | null; elevationLow?: number | null; elevationHigh?: number | null; species?: string | null; components?: Component[] | null;
  restWindow?: BagDraft["restWindow"];
}

/** Elevation in metres as CoffeeJSON's altitude (`value`, or `min`/`max` for a range), in metres; null without a low. */
export function altitudeOf(e: { elevationLow?: number | null; elevationHigh?: number | null }): Obj | null {
  if (e.elevationLow == null) return null;
  const r = (x: number) => Math.round(x * 10) / 10;
  return e.elevationHigh != null && e.elevationHigh > e.elevationLow ? { min: r(e.elevationLow), max: r(e.elevationHigh), unit: "meter" } : { value: r(e.elevationLow), unit: "meter" };
}

/**
 * A bag as a CoffeeJSON bean: the coffee only, never the bag's state (size, price, dates bought/opened, ratings, notes).
 * `roasterNotes`: the bag's tasting notes are the roaster's (a share asks; they might be the person's own). Also returns
 * what couldn't be said in CoffeeJSON's words, to tell the person.
 */
export function beanElement(b: BagOut, vocab: CjVocab, opts: { roasterNotes: boolean }, carried?: Carried<BagBase> | null): { bean: Obj; leftOut: string[] } {
  const left: [keyof BagBase, string][] = [];
  const componentProcesses = new Map<number, string>();
  const map = vocab.map;
  const fresh: Obj = { name: b.name };
  if (b.roaster?.trim()) fresh.roaster = { name: b.roaster.trim() }; // a roaster reads as an organization
  if (b.url) fresh.url = b.url;
  const origin = b.origin?.trim(), proc = b.processMethod?.trim();
  // Species travel as varietals (CoffeeJSON's varietal registry lists species; owner's choice 2026-12-16).
  const varietalsOf = (variety: string | null | undefined, species: string | null | undefined) => [...varietiesOf(variety), ...(species ?? "").split(/,\s*/).map((x) => x.trim()).filter(Boolean)];
  const extras = (c: { producer?: string | null; elevationLow?: number | null; elevationHigh?: number | null }, who: string): Obj => {
    const o: Obj = {};
    if (c.producer?.trim()) o.producers = [{ name: c.producer.trim() }];
    const a = altitudeOf(c);
    if (a) o.altitude = a;
    return o;
  };
  const parts = tidyComponents(b.components);
  if (parts.length >= 2) {
    // A blend: each component as an origin item (country and region from the Stash's origin, else the origin as its region; its own process, varietals, producer, altitude and share).
    fresh.origin = { type: "blend", items: parts.map((c, i) => {
      const o = c.origin ? own(map?.origins, c.origin) : undefined;
      const it: Obj = {};
      if (c.name) it.name = c.name;
      if (o?.country) { it.country = o.country; if (o.region) it.region = o.region; }
      else if (c.origin && !o?.blend) it.region = c.origin;
      if (c.pct != null) it.percentage = c.pct;
      const p = c.processMethod ? own(map?.processes, c.processMethod) : undefined;
      if (p?.length) it.process = p; else if (c.processMethod) componentProcesses.set(i, `component ${i + 1}'s process "${c.processMethod}" (not one of CoffeeJSON's processes)`);
      const vs = varietalsOf(c.variety, c.species);
      if (vs.length) it.varietals = vs;
      return { ...it, ...extras(c, `component ${i + 1}'s `) };
    }) };
  } else if (origin) {
    const o = own(map?.origins, origin);
    if (o?.blend) fresh.origin = { type: "blend" };
    else if (o?.country) fresh.origin = { type: "single", items: [{ country: o.country, ...(o.region ? { region: o.region } : {}), ...extras(b, "the ") }] };
    // Not a country CoffeeJSON knows: said as the item's region (the format allows a region without a country), like a blend's component.
    else fresh.origin = { type: "single", items: [{ region: origin, ...extras(b, "the ") }] };
  } else if (parts.length < 2) {
    // No origin, but a producer or elevation: an origin item can say just those (the format records what's stated).
    const it = extras(b, "the ");
    if (Object.keys(it).length) fresh.origin = { type: "single", items: [it] };
  }
  if (parts.length < 2) { const vs = varietalsOf(b.variety, b.species); if (vs.length) fresh.varietals = vs; }
  if (proc && parts.length < 2) {
    const p = own(map?.processes, proc);
    const decaf = separateDecaffeination(proc).decaffeination != null;
    if (p?.length) fresh.process = p;
    else if (!decaf) left.push(["processMethod", `the process "${proc}" (not one of CoffeeJSON's processes)`]);
    if (decaf) fresh.decaf = true;
  }
  if (b.decaffeination) {
    fresh.decaf = b.decaffeination !== "none";
    if (b.decaffeination !== "none" && b.decaffeination !== "decaf")
      left.push(["decaffeination", `the decaffeination method (${DECAFFEINATION_METHODS[b.decaffeination]})`]);
  } else if (parts.length >= 2 && parts.every((part) => part.decaffeination && part.decaffeination !== "none")) {
    fresh.decaf = true;
  }
  if (parts.some((part) => part.decaffeination)) left.push(["decaffeination", "individual blend components’ decaffeination details"]);
  if (b.roastLevel?.trim()) {
    const lvl = roastLevelOf(b.roastLevel, vocab.roastLevels);
    const cj = lvl ? map?.roastTo[lvl.id] : null;
    if (cj) fresh.roast_level = cj; else left.push(["roastLevel", `the roast "${b.roastLevel.trim()}" (not one of CoffeeJSON's roast levels)`]);
  }
  if (b.roastDate && DATE.test(b.roastDate)) fresh.roast_date = b.roastDate;
  if (b.preGround) fresh.form = "ground";
  if (b.preGround && isGrindSize(b.grindSize)) left.push(["ground", `how coarsely it's ground (${GRIND_SIZE_LABELS[b.grindSize].toLowerCase()}; CoffeeJSON gives a coffee no grind size)`]);
  if (b.restWindow) fresh.rest_days = { min: b.restWindow.rest, max: b.restWindow.peakEnd };
  if (b.tastingNotes.length && opts.roasterNotes) fresh.roaster_notes = b.tastingNotes;
  else if (b.tastingNotes.length) left.push(["tastingNotes", "the tasting notes (you said they aren't the roaster's)"]);

  if (!carried || !isObj(carried.raw) || !isObj(carried.base)) return { bean: fresh, leftOut: [...left.map(([, l]) => l), ...componentProcesses.values()] };
  // Opened from CoffeeJSON: it goes back as it came, with what was changed replaced.
  const was = carried.base, now = bagBase(b);
  const changed = (k: keyof BagBase) => (now[k] ?? "") !== (was[k] ?? "");
  const out: Obj = structuredClone(carried.raw);
  delete out.id; // a share holds one coffee: its recipes find it by being in the same file
  if (changed("name")) overlay(out, fresh, ["name"]);
  if (changed("roaster")) overlay(out, fresh, ["roaster"]);
  if (changed("url")) overlay(out, fresh, ["url"]);
  // Only the same component can keep a source lot, harvest and fields Brewlab doesn't read.
  const wasParts: Component[] = was.components ? JSON.parse(was.components) : [];
  const theirOrigin = isObj(out.origin) ? out.origin : null, ourOrigin = isObj(fresh.origin) ? fresh.origin : null;
  const theirItems = theirOrigin && Array.isArray(theirOrigin.items) ? theirOrigin.items : null;
  const ourItems = ourOrigin && Array.isArray(ourOrigin.items) ? ourOrigin.items as Obj[] : null;
  const single = !wasParts.length && parts.length < 2 && theirItems?.length === 1 && isObj(theirItems[0]) && ourItems?.length === 1 ? theirItems[0] as Obj : null;
  /** One coffee whose origin lists several places (type "single"). */
  let lostProcess = false; // an unchanged process that can't be said once its places are gone
  const places = !wasParts.length && parts.length < 2 && theirOrigin?.type === "single" && (theirItems?.length ?? 0) > 1 ? theirItems!.filter(isObj) : null;
  if (wasParts.length >= 2 && parts.length >= 2 && theirItems && theirOrigin && ourItems) {
    if (changed("components")) {
      const indexed = wasParts.some((c) => c.coffeejsonIndex != null);
      const same = (a: Component, b: Component) => indexed
        ? a.coffeejsonIndex != null && a.coffeejsonIndex === b.coffeejsonIndex
        : theirItems.length === wasParts.length && JSON.stringify(a) === JSON.stringify(b);
      theirOrigin.items = parts.map((c, i) => {
        const from = sourceMatch(wasParts, parts, c, same);
        const w = wasParts[from], item = theirItems[w?.coffeejsonIndex ?? from];
        if (!w || !isObj(item)) return ourItems[i];
        if (c.processMethod === w.processMethod) componentProcesses.delete(i);
        const it = structuredClone(item);
        for (const [fields, keys] of COMPONENT_KEYS) if (fields.some((f) => c[f] !== w[f])) overlay(it, ourItems[i], keys);
        return it;
      });
    } else componentProcesses.clear();
  } else if (single && (changed("origin") || changed("producer") || changed("elevation"))) {
    const ours1 = ourItems![0];
    if (changed("origin")) overlay(single, ours1, ["country", "region"]);
    if (changed("producer")) overlay(single, ours1, ["producers"]);
    if (changed("elevation")) overlay(single, ours1, ["altitude"]);
  } else if (places && !changed("origin") && (changed("producer") || changed("elevation"))) {
    // The places stay; the new value goes on the first and the old ones go, so they can't come back on reading.
    for (const [k, key] of [["producer", "producers"], ["elevation", "altitude"]] as const) if (changed(k)) places.forEach((it, i) => overlay(it, i ? {} : ourItems?.[0] ?? {}, [key]));
  } else if (changed("origin") || changed("components") || changed("producer") || changed("elevation")) {
    // The old places go, and with them the varieties and process only they stated: unchanged on the bag, they're said on the bean.
    if (parts.length < 2) {
      if (theirItems?.some((it) => isObj(it) && Array.isArray(it.varietals)) && "varietals" in fresh) out.varietals = fresh.varietals;
      if (!Array.isArray(out.process) && theirItems?.some((it) => isObj(it) && Array.isArray(it.process))) {
        overlay(out, fresh, ["process"]);
        lostProcess = !("process" in fresh);
      }
    }
    overlay(out, fresh, ["origin"]);
  }
  // A single origin's variety and process are read from the bean and its origin item together: an edit is written at the bean
  // and taken out of the item, so the old value can't come back on reading.
  const own1 = places ?? (theirItems?.length === 1 && isObj(theirItems[0]) && parts.length < 2 ? [theirItems[0] as Obj] : []);
  if (changed("variety") || changed("species") || (wasParts.length >= 2) !== (parts.length >= 2)) { overlay(out, fresh, ["varietals"]); if (isObj(out.origin) && out.origin.items === theirItems) for (const it of own1) delete it.varietals; }
  if (changed("processMethod")) { overlay(out, fresh, ["process"]); if (isObj(out.origin) && out.origin.items === theirItems) for (const it of own1) delete it.process; }
  if (changed("decaffeination") || changed("components") || (changed("processMethod") && !b.decaffeination)) overlay(out, fresh, ["decaf"]);
  if (changed("roastLevel")) overlay(out, fresh, ["roast_level", "roast_agtron"]);
  if (changed("roastDate")) overlay(out, fresh, ["roast_date"]);
  if (changed("ground")) overlay(out, fresh, ["form"]);
  if (now.restWindow !== (was.restWindow ?? restKey(readRestWindow(out.rest_days)))) {
    if (isObj(out.rest_days) && isObj(fresh.rest_days)) overlay(out.rest_days, fresh.rest_days, ["min", "max"]);
    else overlay(out, fresh, ["rest_days"]);
  }
  if (changed("tastingNotes") || !opts.roasterNotes) overlay(out, fresh, ["roaster_notes"]);
  keepTranslations(out, carried.raw, ["name"]);
  if ((changed("tastingNotes") || !opts.roasterNotes) && isObj(out.localizations)) {
    // Notes edited or left out: only the translated tasting notes go (they'd no longer match); the translated name and description still do.
    for (const [tag, l] of Object.entries(out.localizations)) if (isObj(l) && "roaster_notes" in l) { delete l.roaster_notes; if (!Object.keys(l).length) delete out.localizations[tag]; }
    if (!Object.keys(out.localizations).length) delete out.localizations;
  }
  conformBean(out);
  return { bean: out, leftOut: [...left.filter(([k]) => changed(k) || k === "ground" || k === "tastingNotes" || (k === "processMethod" && lostProcess)).map(([, l]) => l), ...componentProcesses.values()] };
}

/** A bag (and recipes for it) as a CoffeeJSON document: the one coffee, its recipes linked by being in the same file. */
export function bagToCoffeeJson(bean: Obj, recipes: Obj[], generator: { name: string; version: string }) {
  return nfc({ coffeejson: COFFEEJSON_VERSION, generator, beans: [bean], ...(recipes.length ? { recipes } : {}) });
}

/**
 * One recipe or coffee checked against CoffeeJSON's runtime schema before it goes out (`schema` = catalog/coffeejson-schema.json):
 * a value the sender's file got wrong and Brewlab carried along (a negative duration, Feb 30) is left out and said; if the
 * element still doesn't pass, it's written fresh from Brewlab's own fields (`fresh`), which is said too.
 */
export function shareable(schema: object | null, kind: "recipes" | "beans", el: Obj, fresh: () => Obj): { el: Obj; notes: string[]; rewritten: boolean } | null {
  if (!schema) return null;
  const wrap = (x: Obj) => nfc({ coffeejson: COFFEEJSON_VERSION, [kind]: [x] });
  const where = (p: string) => p.split(".").slice(2).map((k) => (/^\d+$/.test(k) ? `[${Number(k) + 1}]` : `.${k}`)).join("").replace(/^\./, "");
  const name = (x: Obj) => String(x.title ?? x.name ?? (kind === "recipes" ? "a recipe" : "the coffee"));
  let p = pruneToSchema(schema, wrap(el));
  const notes: string[] = [], rewritten = !p.ok;
  if (rewritten) {
    p = pruneToSchema(schema, wrap(fresh()));
    notes.push(`what came in the file ${name(el)} was opened from (it doesn't pass CoffeeJSON's rules, so it's written fresh from your ${kind === "recipes" ? "recipe" : "bag"})`);
  }
  if (!p.ok) return null;
  if (p.removed.length) notes.push(`${p.removed.map(where).join(", ")} of ${name(el)} (not a value CoffeeJSON allows)`);
  return { el: (p.value as any)[kind][0], notes, rewritten };
}

/** A file name ("everyday-v60.json": plain .json is the format's canonical extension). */
export const coffeeJsonFileName = (name: string) => `${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "coffee"}.json`;

export const isMethod = (m: unknown): m is Method => typeof m === "string" && (METHODS as readonly string[]).includes(m);
