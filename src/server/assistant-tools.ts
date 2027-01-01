import { accessoryNames, accessoryWords, startAccessories, type Accessories } from "../shared/accessories.js";
import { asksPrep, prepToolNames, prepWords, startPrep, type PuckPrep } from "../shared/puckprep.js";
import { basketFull, basketOn, inMode, basketWords as espressoBasket, readBasketWords, startBasket, usedBasket, withBasket, type BasketUsed } from "../shared/basket.js";
import { bladeWords, isBlade, lastBladeUse, runTime } from "../shared/blade.js";
// The assistant's read-only lookups: the model asks for what it needs instead of getting every record
// in its prompt. Every tool runs as the person asking (visibleRows / recipeScope / brewLog), returns
// plain JSON and never writes. A small snapshot (gear, the Stash, recipe names, the latest brews) still
// goes in the prompt so the model knows what exists; the tools give the details and everything older.
import { groundWith, preGroundWords, recipeGround, sizeWarning } from "../shared/grindsize.js";
import { basketAt, coffeeFor, fitAidenWater } from "../shared/aidenwater.js";
import { fmtElevation } from "../shared/elevation.js";
import { fmtTarget, scaleTarget, targetWords } from "../shared/target.js";
import { z } from "zod";
import type { DB } from "./db.js";
import { localDayOf, todayLocal } from "./db.js";
import fs from "node:fs";
import path from "node:path";
import { UPLOAD_DIR } from "./db.js";
import { imageKind } from "./auth.js";
import type { AssistantImage, AssistantTool } from "./llm.js";
import type { Settings } from "./settings.js";
import { visibleRow, visibleRows, recipeScope } from "./sharing.js";
import { caffeineDrinks, brewCount, brewLog, gearRow, inventoryRow, recipeRow } from "./routes-brew.js";
import { waterRow, concentrateMap } from "./routes-water.js";
import { filterRow } from "./routes-filters.js";
import { countable, filterFitsBrewer, filterNames, filtersKey, filtersWords, startFilters, type FiltersUsed } from "../shared/coffeefilter.js";
import { drawdownSec, filterFindings, filterTimeLine, filterTimeRows, brewSec } from "../shared/filtertime.js";
import { loadCatalog, loadVocab, loadBrewVocab, loadFilterCatalog, loadWaterCatalog } from "./catalog.js";
import { adviceInput, visibleSuggestionFor } from "./advice.js";
import { adviseFromRules, findWord, stepWord } from "../shared/suggest.js";
import { agesAt, bagStats, effectiveWindow, openDaysLeft } from "../shared/coffee.js";
import { applyFilter, bestCup, changesBetween, comparableTo, comparePair, compassPoints, dialSteps, outcomeOf, ratioOf, nextCup, onDial } from "../shared/dialin.js";
import { ratingDrivers } from "../shared/insights.js";
import { dialToValue, valueToDial } from "../shared/grind.js";
import { roastLevelOf } from "../shared/stash.js";
import { doseGrindMove, roastGrindMove, moveGrind, rangeFor, effectiveRanges, settingForMethod } from "../shared/grind.js";
import { heldAmounts, scaleSteps, scaleStepTimes, timeFactor, type Step } from "../shared/brew.js";
import { unitsFor } from "../shared/water.js";
import { tasteSummary, describe } from "./taste.js";
import { freshnessAge } from "../shared/stash.js";
import { fold } from "../shared/filters.js";
import { METHODS, METHOD_LABELS, contactDial, convertSetting, fmtGrind, type Method } from "../shared/grind.js";
import { ROASTER_NOTE_INTENSITY } from "../shared/roaster-notes.js";
import { PERIODS, periodRange, inRange, gearSpendEvents, filterSpendEvents, spentIn, kpis, rankBy, bestRated, brewBag, brewDate, dayKey, gramsOf, brewsMade, cupsDrank, coffeeBrews, byValue, usesInRange, type InsightUse, type Period } from "../shared/insights.js";
import { caffeineShareMg, drinkCups } from "../shared/caffeine.js";
import { decafWords } from "../shared/decaffeination.js";
import { timelineDiffs, timelineLines } from "../shared/timeline.js";
import { drinkOrEspresso, normalizeDrink, normalizeMilk } from "../shared/drinks.js";
/** The drink words (catalog/brew-vocab.json), and a drink or milk compared in the list's spelling, case folded. */
const sameWord = (a: string | null | undefined, b: string | null) => b != null && a != null && fold(a) === fold(b);
import { httpUrl } from "../shared/url.js";
import { AIDEN_PROFILES, BASKETS, BASKET_METHOD, aidenPours, basketTemp, basketWords, bothBaskets, eitherBasket, maxDose, programFor, sameProfile, type AidenBasket } from "../shared/aiden.js";
import { aidenRatios, asAidenRecipe } from "../shared/aidenfit.js";
import { blendWords } from "../shared/composition.js";
const parseJson = (x: unknown) => { try { return typeof x === "string" ? JSON.parse(x) : null; } catch { return null; } };

/** Brew photos the assistant looks at in one lookup, and the largest file sent (providers take about 5 MB, encoded). */
const MAX_VIEWED = 6, MAX_VIEWED_BYTES = 3_500_000;

/** Stash order: open, then unopened, then finished; newest first. */
export const STASH_ORDER = `CASE WHEN finishedDate IS NOT NULL THEN 2 WHEN openedDate IS NOT NULL THEN 0 ELSE 1 END, COALESCE(openedDate, purchaseDate, createdAt) DESC`;
const RECIPE_SELECT = "SELECT r.*, u.name ownerName FROM recipes r LEFT JOIN users u ON u.id=r.userId";

const clip = (s: string | null | undefined, n = 400) => (s == null ? null : s.length > n ? `${s.slice(0, n)}…` : s);
/** Every word of the query must appear in the text (accents and case ignored), like the app's own search. */
const matches = (query: string | undefined, ...fields: unknown[]) => {
  if (!query?.trim()) return true;
  const text = fold(fields.flat().filter((x) => x != null).join(" "));
  return fold(query).split(/\s+/).filter(Boolean).every((w) => text.includes(w));
};
const page = <T,>(items: T[], offset: number, limit: number) => ({ total: items.length, offset, items: items.slice(offset, offset + limit), more: offset + limit < items.length });

/** A visible recipe by id (with owner), or undefined. */
export function visibleRecipe(db: DB, uid: number, id: unknown) {
  const sc = recipeScope(db, uid);
  const r = db.prepare(`${RECIPE_SELECT} WHERE ${sc.sql} AND r.id=?`).get(...sc.args, id) as any;
  return r ? { ...recipeRow(r), owner: r.userId === uid ? null : r.ownerName ?? null } : undefined;
}
function visibleRecipes(db: DB, uid: number, limit?: number) {
  const sc = recipeScope(db, uid);
  const lim = limit != null ? ` LIMIT ${Math.max(0, Math.floor(limit))}` : "";
  return (db.prepare(`${RECIPE_SELECT} WHERE ${sc.sql} ORDER BY r.userId<>?, r.name COLLATE NOCASE${lim}`).all(...sc.args, uid) as any[])
    .map((r) => ({ ...recipeRow(r), owner: r.userId === uid ? null : r.ownerName ?? null }));
}
function recipeCount(db: DB, uid: number): number {
  const sc = recipeScope(db, uid);
  return (db.prepare(`SELECT COUNT(*) n FROM recipes r WHERE ${sc.sql}`).get(...sc.args) as { n: number }).n;
}
/** A list loaded once per request (lookups often ask for the same one several times). */
const once = <T,>(load: () => T) => { let v: T | undefined; return () => (v ??= load()); };

/** Where the assistant was opened from: a bag, recipe or brew, or Brew setup with what's on screen. */
export interface Focus {
  kind: "bag" | "recipe" | "brew" | "setup";
  id?: number | string | null;
  setup?: { recipeId?: number | null; bagId?: number | null; grinderId?: string | null; doseG?: number | null; waterG?: number | null; tempC?: number | null; grindSetting?: number | null; aidenBasket?: AidenBasket | null; basket?: BasketUsed; puckPrep?: PuckPrep; accessories?: Accessories; aidenRatio?: number | null; aidenPulses?: number | null; grindSize?: string | null; grindTimeSec?: number | null; drink?: string | null; milkG?: number | null; milkType?: string | null; filters?: FiltersUsed } | null;
}

/** Local midnight after a YYYY-MM-DD day: the next calendar day, not +24 h (a daylight-saving day is 23 or 25 hours). */
function nextLocalMidnight(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d + 1);
}

export function assistantContext(db: DB, uid: number, settings: Settings) {
  const now = new Date(), levels = loadVocab().vocab.roastLevels;
  const scaleDefs = loadBrewVocab().vocab.sliders;
  /** A brew's scale answers in words ({ "Sour or bitter": "a bit sour" }), or undefined without any. */
  const scaleWords = (sl: Record<string, number> | null | undefined) => {
    const out = Object.fromEntries(scaleDefs.filter((d) => sl?.[d.id] != null).map((d) => [d.label, stepWord(d, sl![d.id])]));
    return Object.keys(out).length ? out : undefined;
  };
  // Freshness as the coffee page shows it: the bag's own window, else its roast level's widened to brews you rated
  // well (Settings → Brewing), today's place in it (frozen time left out), and the open-bag rule of thumb.
  const freshness = (b: any, rated: any[]) => {
    const at = b.finishedDate ? new Date(`${b.finishedDate}T23:59:00`) : now;
    const age = agesAt(b, at), frozen = freshnessAge(b.roastDate, b.frozenPeriods, now).frozen;
    const w = effectiveWindow(b, rated, levels, settings.restWindows, settings.freshness);
    const day = age.day == null ? null : Math.floor(age.day);
    const left = b.status === "open" ? openDaysLeft(settings.freshness.openDays, age.open == null ? null : Math.floor(age.open)) : null;
    return { restDays: day, frozen,
      window: w ? { restUntilDay: w.rest, peakUntilDay: w.peakEnd, ...(w.own ? { own: true } : {}), ...(w.earlier || w.later ? { widenedFromRatings: true, roastLevelWindow: w.base } : {}) } : null,
      freshness: w && day != null ? (day < w.rest ? "resting" : day <= w.peakEnd ? "in its peak window" : "past its peak window") : null,
      ...(left != null ? { openDays: Math.floor(age.open!), openRule: left >= 1 ? `finish within ${left} days` : `past the ${settings.freshness.openDays}-day rule of thumb for an open bag` } : {}) };
  };
  /** Rated brews of these bags, for their freshness windows (one query). */
  const ratedOf = (ids: number[]) => ids.length ? brewLog(db, uid, ` AND b.rating IS NOT NULL AND b.inventoryId IN (${ids.map(() => "?").join(",")})`, ids) : [];
  const bagBrief = (b: any, rated: any[] = []) => ({ id: b.id, name: b.name, ...(b.photo ? { hasPhoto: true } : {}), roaster: b.roaster, roastLevel: b.roastLevel, origin: b.origin, processMethod: b.processMethod, decaffeination: b.decaffeination ?? undefined, variety: b.variety, producer: b.producer, elevation: fmtElevation(b, settings.elevationUnit ?? "m"), species: b.species, components: b.components ?? undefined, tastingNotes: b.tastingNotes, ...(b.preGround ? { preGround: true, grindSize: b.grindSize ?? null } : {}),
    status: b.status, roastDate: b.roastDate, openedDate: b.openedDate, amountG: b.amountG, remainingG: b.remainingG, rating: b.rating, ...freshness(b, rated) });
  const bags = once(() => visibleRows(db, uid, "stash", { order: STASH_ORDER }).map((r: any) => inventoryRow(db, r, uid)));
  const allBrews = once(() => brewLog(db, uid));
  const allRecipes = once(() => visibleRecipes(db, uid));
  const gearRows = visibleRows(db, uid, "gear", { order: "type, name" }).map(gearRow);
  const filters = once(() => visibleRows(db, uid, "filters", { order: "name COLLATE NOCASE, id" }).map((r: any) => filterRow(db, r)) as any[]);
  /** The person's own brews with a method each (theirs, else their brewer's), as Brew setup compares them. */
  const ownBrews = once(() => allBrews().filter((b: any) => b.userId === uid).map((b: any) => ({ ...b, method: b.method ?? gearRows.find((g: any) => g.id === b.brewerId)?.defaultMethod ?? null })) as any[]);
  const shapeLabel = (id: string) => loadFilterCatalog().shapes.find((s) => s.id === id)?.label ?? id;
  const filterBrief = (f: any) => ({ id: f.id, name: f.name, ...(f.photo ? { hasPhoto: true } : {}), brand: f.brand, material: f.material, color: f.color, size: f.size, shape: f.fits[0] ? shapeLabel(f.fits[0]) : null,
    fitsBrewers: gearRows.filter((g: any) => g.type === "brewer" && filterFitsBrewer(f.fits, g) === true).map((g: any) => g.name), ...(countable(f) && f.left != null ? { left: f.left, ...(f.left <= settings.filterLow ? { runningLow: true } : {}) } : {}) });
  /** What a brew or recipe says about its filter: left out when it isn't recorded. */
  const usedFilters = (x: any) => ({ ...(x.basket ? { basket: espressoBasket(x.basket) } : {}), ...(x.puckPrep ? { puckPrep: prepWords(x.puckPrep) } : {}), ...(x.accessories ? { accessories: accessoryWords(x.accessories) } : {}), ...(x.filters == null ? {} : { filter: filtersWords(x.filters) }) });
  const grinder = (id: string) => gearRows.find((g: any) => g.id === id && g.type === "grinder");
  /** A recipe set up on a Fellow Aiden, as Brew setup does it: what the dial takes, this brew's program, and the coffee it will ask for. */
  function aidenSetup(r: any, was: string | null, a: { doseG?: number; waterG?: number; aidenBasket?: AidenBasket; aidenRatio?: number; aidenTempC?: number; aidenPulses?: number }, why: string[]) {
    const w = settings.aidenWater, cold = was === "coldbrew", at = asAidenRecipe({ ...r, method: was }, r.aidenProfile, w);
    why.push(...at.notes);
    const asked = a.waterG ?? (a.doseG != null ? a.doseG * at.ratio : at.waterG), pick = a.aidenBasket ?? at.basket;
    const dial = (!cold && a.aidenBasket && fitAidenWater(asked, w, a.aidenBasket)) || fitAidenWater(asked, w), waterG = dial?.nearest.g ?? asked, label = dial?.nearest.label ?? `${waterG} ml`;
    if (Math.abs(waterG - asked) >= 0.05) why.push(`The nearest water amount the Aiden can be set to is ${label}.`);
    const basket = basketAt(waterG, pick, w), can = aidenRatios(waterG, basket), max = maxDose(basket, cold);
    if (cold) {
      const doseG = a.doseG ?? coffeeFor(waterG, at.ratio);
      return { written: "coldbrew", method: "coldbrew", doseG, waterG, tempC: null, steps: at.steps, aiden: { water: label, maxCoffeeG: max, tooMuchCoffee: max != null && doseG > max, note: "Cold brew uses the Aiden's own Cold Brew profile: nothing is sent." } };
    }
    const want = a.aidenRatio ?? at.ratio, ratio = can.reduce((b, x) => (Math.abs(x - want) < Math.abs(b - want) ? x : b), can[0]);
    if (ratio !== want) why.push(`Set to 1:${ratio}: the closest ratio the Aiden takes with this much water.`);
    const asks = coffeeFor(waterG, ratio), doseG = a.doseG ?? asks;
    const tempC = a.aidenTempC != null ? Math.round(Math.min(99, Math.max(50, a.aidenTempC)) * 2) / 2 : null;
    const p = programFor(at.profile!, basket, { ratio, tempC, pulses: a.aidenPulses ?? null }), program = eitherBasket(waterG, basket) ? bothBaskets(p, basket) : p;
    const saved = r.aidenProfile, there = !!saved?.deviceProfileId && !saved.stale && !saved.createPending && sameProfile(saved.profile, program);
    return { written: at.method, method: BASKET_METHOD[basket], doseG, waterG, tempC: basketTemp(program, basket), steps: aidenPours(program, waterG, basket), aiden: {
      basket: BASKETS[basket], water: label, setRatio: `1:${ratio}`, coffeeItAsksForG: asks, pours: basketWords(program, basket), maxCoffeeG: max, tooMuchCoffee: max != null && doseG > max,
      ...(Math.abs(doseG - asks) >= 0.05 ? { note: `The Aiden asks for ${asks} g; with ${doseG} g it brews at 1:${(waterG / doseG).toFixed(1)}. Its bloom is still the one for ${asks} g.` } : {}),
      ...(r.owner ? {} : { onTheAiden: there ? "as last sent, ready for this brew" : "not set for this brew: Brew setup's main button sends it" }) } };
  }
  const caffeineBrief = (b: { caffeineMg?: number | null; share?: number; drankShare?: number }) => b.caffeineMg == null ? {} : {
    estimatedCaffeineMg: Math.round(caffeineShareMg(b)),
    estimatedCaffeineFullBrewMg: Math.round(b.caffeineMg),
  };
  const bladeFields = (x: any) => ({ ...(x.grindSize ? { grindSize: x.grindSize } : {}), ...(x.grindTimeSec != null ? { grindTimeSec: x.grindTimeSec } : {}) });
  const gearBrief = (g: any) => ({ id: g.id, name: g.name, ...(g.photo ? { hasPhoto: true } : {}), brand: g.brand, type: g.type, units: g.units, defaultMethod: g.defaultMethod, ...(g.variants?.length ? { variants: g.variants } : {}), ...(g.type === "other" ? { accessory: g.kind ?? true } : {}), ...(g.acquiredDate ? { acquiredOn: g.acquiredDate } : {}), ...(g.price != null ? { pricePaid: g.price } : {}), ...(g.retiredDate ? { noLongerUsedSince: g.retiredDate } : {}),
    ...(g.type === "brewer" && g.profiles === AIDEN_PROFILES ? { takesAidenProfiles: true } : g.type === "brewer" && g.automatic ? { brewsByItself: true } : {}),
    ...(g.type === "brewer" && g.filterFits?.length ? { takesFilters: g.filterFits.map((x: any) => shapeLabel(x.fit)) } : {}),
    ...(g.baskets?.length ? { baskets: g.baskets.map((b: any) => espressoBasket(b)) } : {}),
    ...(isBlade(g) ? { bladeGrinder: true } : g.type === "grinder" ? { dial: { min: g.grindRanges?.min ?? null, max: g.grindRanges?.max ?? null },
      // Grind moves (dose, roast, trials) are a percentage of the distance from here; null = not calibrated, 0 assumed.
      burrContact: g.grindRanges?.contactDial ?? null, step: g.grindRanges?.step ?? null, ...(g.grindRanges?.stepless ? { stepless: true } : {}), methodRanges: g.grindRanges?.methods ?? {}, cannotGrind: g.grindRanges?.unsupported ?? [] } : {}) });
  // brewedOn is the local day, the one the log shows and from/to filter on.
  const brewBrief = (b: any) => ({ id: b.id, brewedAt: b.brewedAt, brewedOn: localDayOf(b.brewedAt), coffee: b.coffee, bagId: b.inventoryId, recipeId: b.recipeId, recipeName: b.recipeName, brewerName: b.brewerName,
    grinderName: b.grinderName, method: b.method, doseG: b.doseG, waterG: b.waterG, tempC: b.tempC, grindSetting: b.grindSetting, ...(b.preGround ? { preGround: true, grindSize: b.grindSize ?? null } : bladeFields(b)), rating: b.rating, tasteTags: b.tasteTags,
    ...(scaleWords(b.sliders) ? { scales: scaleWords(b.sliders) } : {}), processTags: b.processTags, notes: clip(b.notes, 300), totalTimeSec: b.totalTimeSec,
    ...(b.targetSec != null ? { targetSec: b.targetSec, ...(b.totalTimeSec != null ? { againstTarget: targetWords(b.totalTimeSec, b.targetSec, settings.targetMarginPct) } : {}) } : {}), waterName: b.waterName ?? null, ...usedFilters(b), ...(b.brewedBy ? { brewedBy: b.brewedBy } : {}),
    ...(b.mine && b.brewerDrank === false ? { youDidntDrinkIt: true } : {}), ...(b.photos?.length ? { photoCount: b.photos.length } : {}), ...(b.drink || b.milkG != null || b.milkType ? { drink: b.drink ?? null, milkG: b.milkG ?? null, milkType: b.milkType ?? null } : {}), ...(b.drankMl != null ? { drankMl: b.drankMl } : {}), ...(b.guests ? { guests: b.guests, ...(b.guestMl != null ? { guestsDrankMl: b.guestMl } : {}) } : {}),
    // Steps that went differently from the plan (over/under-poured, started late/early); get_brew has every step.
    ...(timelineDiffs(b.timeline, b.steps).length ? { offPlan: timelineDiffs(b.timeline, b.steps) } : {}) });
  const recipeBrief = (r: any) => ({ id: r.id, name: r.name, brewerName: r.brewerName, grinderName: r.grinderName, method: r.method, coffee: r.coffee, bagId: r.inventoryId,
    doseG: r.doseG, waterG: r.waterG, tempC: r.tempC, grindSetting: r.grindSetting, ...(r.preGround ? { preGround: true, grindSize: r.grindSize ?? null } : bladeFields(r)), waterName: r.waterName ?? null, ...usedFilters(r), favorite: r.favorite,
    ...(r.drink || r.milkG != null || r.milkType ? { drink: r.drink ?? null, milkG: r.milkG ?? null, milkType: r.milkType ?? null } : {}),
    ...(r.targetSec != null ? { targetSec: r.targetSec } : {}), ...(r.owner ? { owner: r.owner, editable: false } : {}) });

  /** Always in the prompt: enough to know what exists and to link drafts by id. */
  function snapshot() {
    // Limited in SQL: a long history isn't loaded to send a few rows. Counts are counted, not loaded.
    const stash = visibleRows(db, uid, "stash", { where: "finishedDate IS NULL", order: STASH_ORDER, limit: 60 }).map((r: any) => inventoryRow(db, r, uid));
    const bagCounts = visibleRows(db, uid, "stash", { cols: "SUM(finishedDate IS NULL) open, SUM(finishedDate IS NOT NULL) done" })[0] ?? {};
    return {
      gear: [...gearRows].sort((a: any, b: any) => Number(a.type === "other") - Number(b.type === "other")).slice(0, 300).map(gearBrief), accessoryKinds: (loadBrewVocab().vocab.accessories ?? []).map((k) => k.label),
      filters: filters().slice(0, 60).map(filterBrief),
      stash: (() => { const rated = ratedOf(stash.map((b: any) => b.id)); return stash.map((b: any) => bagBrief(b, rated)); })(),
      recipes: visibleRecipes(db, uid, 100).map((r: any) => ({ id: r.id, name: r.name, brewerName: r.brewerName, method: r.method, ...(r.aidenProfile ? { aidenProfile: true } : {}) })),
      latestBrews: brewLog(db, uid, "", [], 5).map(brewBrief),
      settings: { currency: settings.currency, defaultRatio: settings.defaultRatio, doseNudge: settings.doseNudge.enabled ? settings.doseNudge : { enabled: false },
        roastNudge: settings.roastNudge.enabled ? { enabled: true, baseline: settings.roastNudge.baseline } : { enabled: false }, timeNudge: settings.timeNudge,
        freshness: { openBagDays: settings.freshness.openDays, ratedWellFrom: settings.freshness.goodRating, widenWindowFromRatings: settings.freshness.fromRatings } },
      counts: { bagsInStash: bagCounts.open ?? 0, finishedBags: bagCounts.done ?? 0, recipes: recipeCount(db, uid), brews: brewCount(db, uid), gear: gearRows.length, filters: filters().length },
    };
  }

  const limit = (d: number) => z.number().int().min(1).max(50).default(d);
  const offset = z.number().int().min(0).default(0);
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

  const tools: AssistantTool[] = [
    {
      name: "search_bags",
      description: "Search the coffee bags (Stash and finished ones in the Archive). Every word of query must match the name, roaster, origin, process, variety, producer, roast level or tasting notes. Returns short records; use get_bag for one bag's full details and brews.",
      input: z.object({ query: z.string().max(200).optional(), status: z.enum(["stash", "open", "unopened", "finished", "all"]).default("all").describe("stash = open and unopened"),
        sort: z.enum(["stash", "added", "roastDate", "rating"]).default("stash").describe("stash = open, unopened, finished; newest first"), limit: limit(20), offset }),
      preload: { status: "finished", sort: "added", limit: 10 },
      preloadWhen: /\b(bags?|coffees?|beans?|roast(s|ed|er|ers)?|stash|archive|finished|bought|origins?|process(es|ed)?|tasting notes?)\b/i,
      run: (a) => {
        let list = bags().filter((b: any) => (a.status === "all" ? true : a.status === "stash" ? b.status !== "finished" : b.status === a.status))
          .filter((b: any) => matches(a.query, b.name, b.roaster, b.origin, b.processMethod, decafWords(b.decaffeination), preGroundWords(b), b.variety, b.producer, b.species, b.roastLevel, b.tastingNotes, ...(b.components ?? []).map((c: any) => [c.name, c.origin, c.processMethod, c.variety, c.species, decafWords(c.decaffeination)].filter(Boolean).join(" "))));
        const by = (k: string) => (x: any, y: any) => String(y[k] ?? "").localeCompare(String(x[k] ?? ""));
        if (a.sort === "added") list = [...list].sort(by("createdAt"));
        if (a.sort === "roastDate") list = [...list].sort(by("roastDate"));
        if (a.sort === "rating") list = [...list].sort((x: any, y: any) => (y.rating ?? -1) - (x.rating ?? -1));
        const p = page(list, a.offset, a.limit);
        const rated = ratedOf(p.items.map((b: any) => b.id));
        return { label: a.query ? `bags matching "${a.query}"` : "your bags", result: { ...p, items: p.items.map((b: any) => bagBrief(b, rated)) } };
      },
    },
    {
      name: "get_bag",
      description: "One bag's full record: dates, size and what's left, price, link, your notes and rating, the household's ratings and notes, freshness, the coffee page's stats (coffee used, cups, cups left at the usual dose, cost per cup, last brewed, usual recipe), coffee used without a brew (Use coffee), recipes for it and its brews.",
      input: z.object({ id: z.number().int() }),
      run: (a) => {
        const row = visibleRow(db, uid, "stash", a.id);
        if (!row) return { label: "a bag", result: { error: "No bag with that id is visible to this person." } };
        const b = inventoryRow(db, row, uid);
        const brews = brewLog(db, uid, " AND b.inventoryId=?", [a.id]);
        // What the bag's details show (GET /inventory/:id, "The household on this bag"): the others' ratings and notes.
        const household = db.prepare("SELECT u.name, n.rating, n.notes FROM bag_notes n JOIN users u ON u.id=n.userId WHERE n.bagId=? AND n.userId<>? ORDER BY u.name").all(a.id, uid);
        // The coffee page's stat cards, from this person's brews of the bag and their Use coffee taps.
        const uses = db.prepare("SELECT grams, usedAt FROM coffee_uses WHERE userId=? AND inventoryId=? ORDER BY usedAt DESC").all(uid, a.id) as { grams: number; usedAt: string }[];
        const st = bagStats(b, brews, uses);
        return { label: `bag: ${b.name}`, result: {
          ...bagBrief(b, brews), purchaseDate: b.purchaseDate, finishedDate: b.finishedDate, addedOn: localDayOf(b.createdAt), usedG: b.usedG, usedWithoutBrewG: b.unloggedG,
          price: b.price, ...(b.price != null ? { priceCurrency: settings.currency } : {}), url: httpUrl(b.url), notes: clip(b.notes, 2000), frozenPeriods: b.frozenPeriods, restWindow: b.restWindow, household,
          recipes: allRecipes().filter((r: any) => r.inventoryId === a.id).map((r: any) => ({ id: r.id, name: r.name })),
          stats: { coffeeUsedG: Math.round(st.usedG), cups: st.cups, usualDoseG: st.usualDose, cupsLeft: st.cupsLeft, costPerCup: st.costPerCup == null ? null : Math.round(st.costPerCup * 100) / 100,
            lastBrewedOn: st.lastBrewed ? localDayOf(st.lastBrewed) : null, usualRecipe: st.usualRecipe },
          usedWithoutBrew: uses.slice(0, 20).map((u) => ({ usedOn: localDayOf(u.usedAt), grams: u.grams })),
          brewCount: brews.length, brews: brews.slice(0, 30).map(brewBrief),
        } };
      },
    },
    {
      name: "search_brews",
      description: "Search the person's brew log (newest first by default). Filter by bag, recipe, gear, water recipe, coffee filter (filterId), method, drink (e.g. Latte), milk (e.g. Oat), dates (YYYY-MM-DD, inclusive), rating, or words in the coffee, recipe, gear, coffee filter (No filter for brews made without one), drink, notes, taste tags and scale answers (e.g. a bit sour). Returns short records with totals; use get_brew for steps and timing.",
      input: z.object({ query: z.string().max(200).optional(), bagId: z.number().int().optional(), recipeId: z.number().int().optional(), brewerId: z.string().max(100).optional(),
        grinderId: z.string().max(100).optional(), waterId: z.number().int().optional(), filterId: z.number().int().optional(), method: z.enum(METHODS).optional(), drink: z.string().max(60).optional(), milk: z.string().max(60).optional(), from: day.optional(), to: day.optional(), minRating: z.number().min(0).max(5).optional(),
        maxRating: z.number().min(0).max(5).optional(), sort: z.enum(["newest", "oldest", "rating"]).default("newest"), limit: limit(20), offset }),
      preload: { limit: 15 },
      preloadWhen: /\b(brew(s|ed|ing)?|log(s|ged)?|cups?|rat(ing|ed|e)|tast(e|ed|es|y)|sour|bitter|weak|strong|thin|harsh|sweet|last|yesterday|today|week|month|best|worst|usual(ly)?|often|lately)\b/i,
      run: (a) => {
        const bv = loadBrewVocab().vocab;
        let list = allBrews().filter((b: any) => (a.bagId == null || b.inventoryId === a.bagId) && (a.recipeId == null || b.recipeId === a.recipeId)
          && (a.brewerId == null || b.brewerId === a.brewerId) && (a.grinderId == null || b.grinderId === a.grinderId) && (a.waterId == null || b.waterId === a.waterId) && (a.filterId == null || (b.filters ?? []).some((f: any) => f.id === a.filterId)) && (a.method == null || b.method === a.method)
          && (a.drink == null || sameWord(drinkOrEspresso(b, b.method), normalizeDrink(a.drink, bv))) && (a.milk == null || sameWord(b.milkType, normalizeMilk(a.milk, bv)))
          && (a.from == null || localDayOf(b.brewedAt) >= a.from) && (a.to == null || localDayOf(b.brewedAt) <= a.to)
          && (a.minRating == null || (b.rating != null && b.rating >= a.minRating)) && (a.maxRating == null || (b.rating != null && b.rating <= a.maxRating))
          && matches(a.query, b.coffee, b.recipeName, b.brewerName, b.grinderName, b.waterName, filterNames(b.filters), b.method, drinkOrEspresso(b, b.method), b.milkType, b.notes, b.tasteTags, b.processTags, Object.values(scaleWords(b.sliders) ?? {})));
        if (a.sort === "oldest") list = [...list].reverse();
        if (a.sort === "rating") list = [...list].sort((x: any, y: any) => (y.rating ?? -1) - (x.rating ?? -1));
        const rated = list.filter((b: any) => b.rating != null);
        const p = page(list, a.offset, a.limit);
        return { label: "your brews", result: { ...p, items: p.items.map((b) => ({ ...brewBrief(b), ...caffeineBrief(b) })), avgRating: rated.length ? Math.round((rated.reduce((s: number, b: any) => s + b.rating, 0) / rated.length) * 10) / 10 : null } };
      },
    },
    {
      name: "get_brew",
      description: "One brew's full record: steps, water, coffee filter, estimated caffeine for this drinker and the full brew, and everyone's ratings and notes.",
      input: z.object({ id: z.number().int() }),
      run: (a) => {
        const b = brewLog(db, uid, " AND b.id=?", [a.id])[0];
        if (!b) return { label: "a brew", result: { error: "No brew with that id in this person's log." } };
        return { label: `brew of ${localDayOf(b.brewedAt)}`, result: { ...brewBrief(b), ...caffeineBrief(b), notes: clip(b.notes, 2000), brewerId: b.brewerId, grinderId: b.grinderId,
          grindSecondary: b.grindSecondary, waterName: b.waterName ?? null, filters: b.filters ?? null, ...(drawdownSec(b) != null ? { lastPourToFinishSec: drawdownSec(b) } : {}), steps: b.steps,
          // Each step as brewed in words: planned vs actual start and grams poured (the timer's − / +, or corrected after brewing).
          ...(b.timeline ? { stepsAsBrewed: timelineLines(b.timeline, b.steps) } : {}),
          // How clearly the roaster's notes came through (this person's answers, 1 = not detected … 5 = dominant) and their mean.
          ...(b.roasterNoteScores?.length ? { roasterNotesTasted: b.roasterNoteScores.map((x: { note: string; score: number }) => ({ note: x.note, score: x.score, word: ROASTER_NOTE_INTENSITY[x.score - 1].toLowerCase() })),
            roasterNotesMean: b.roasterNoteScore == null ? null : Math.round(b.roasterNoteScore * 10) / 10 } : {}),
          drinkers: b.drinkers, editable: Boolean(b.mine) } };
      },
    },
    {
      name: "view_brew_photos",
      description: `Look at the photos on brews this person made, such as their latte art (search_brews and get_brew say how many photos a brew has). Without brewIds: their latest milk drinks with a photo. At most ${MAX_VIEWED} photos at once, given oldest first. Only call it when the question is about how a cup or brew looked.`,
      input: z.object({ brewIds: z.array(z.number().int()).max(MAX_VIEWED).optional(), limit: z.number().int().min(1).max(MAX_VIEWED).default(1).describe("without brewIds: how many brews; more than 1 only to compare them over time") }),
      run: (a) => {
        const milky = new Set((loadBrewVocab().vocab.drinks ?? []).filter((d: any) => d.milk).map((d) => d.label));
        const withPhotos = ownBrews().filter((b: any) => b.photos?.length && (a.brewIds?.length ? a.brewIds.includes(b.id) : b.milkG > 0 || b.milkType || milky.has(b.drink)))
          .slice(0, a.brewIds?.length ? MAX_VIEWED : a.limit).reverse();
        const each = Math.max(1, Math.floor(MAX_VIEWED / Math.max(1, withPhotos.length)));
        const images: AssistantImage[] = [], shown: { photo: string; brewId: number }[] = [], items: unknown[] = [];
        for (const b of withPhotos) {
          const numbers: number[] = [];
          for (const photo of b.photos.slice(0, each)) {
            let data: Buffer;
            try { const file = path.join(UPLOAD_DIR, path.basename(photo)); if (fs.statSync(file).size > MAX_VIEWED_BYTES) continue; data = fs.readFileSync(file); } catch { continue; }
            const kind = imageKind(data);
            if (!kind) continue;
            images.push({ data, type: kind === "jpg" ? "image/jpeg" : `image/${kind}`, caption: `Brew photo ${images.length + 1}: brew ${b.id} of ${localDayOf(b.brewedAt)}` });
            numbers.push(images.length); shown.push({ photo, brewId: b.id });
          }
          items.push({ ...brewBrief(b), brewPhotos: numbers, ...(numbers.length < b.photos.length ? { photosLeftOut: b.photos.length - numbers.length } : {}) });
        }
        return { label: images.length === 1 ? "a brew photo" : images.length ? `${images.length} brew photos` : "your brew photos", images, shown,
          result: images.length ? { items } : { items, note: a.brewIds?.length ? "No photo to look at on those brews (only brews this person made can be looked at)." : "None of the milk drinks this person made has a photo yet. One can be added to a brew in the Brew Log." } };
      },
    },
    {
      name: "search_recipes",
      description: "Search the recipes this person can see (their own and any the household shares). Every word of query must match the name, coffee, brewer, grinder, coffee filter, method, drink, milk or notes.",
      input: z.object({ query: z.string().max(200).optional(), method: z.enum(METHODS).optional(), brewerId: z.string().max(100).optional(), bagId: z.number().int().optional(), limit: limit(20), offset }),
      preload: { limit: 20 },
      preloadWhen: /\b(recipes?|ratio|grind|dose|method|pours?|steps?|bloom|temp(erature)?)\b/i,
      run: (a) => {
        const list = allRecipes().filter((r: any) => (a.method == null || r.method === a.method) && (a.brewerId == null || r.brewerId === a.brewerId)
          && (a.bagId == null || r.inventoryId === a.bagId) && matches(a.query, r.name, r.coffee, r.brewerName, r.grinderName, filterNames(r.filters), r.method, drinkOrEspresso(r, r.method), r.milkType, r.notes));
        const p = page(list, a.offset, a.limit);
        return { label: "recipes", result: { ...p, items: p.items.map(recipeBrief) } };
      },
    },
    {
      name: "get_recipe",
      description: "One recipe in full: steps (start seconds and cumulative water), notes, gear, water, coffee filter, linked bag and its Fellow Aiden profile (if any).",
      input: z.object({ id: z.number().int() }),
      run: (a) => {
        const r = visibleRecipe(db, uid, a.id);
        if (!r) return { label: "a recipe", result: { error: "No recipe with that id is visible to this person." } };
        return { label: `recipe: ${r.name}`, result: { ...recipeBrief(r), brewerId: r.brewerId, grinderId: r.grinderId, grindSecondary: r.grindSecondary, roastLevel: r.roastLevel ?? null,
          waterName: r.waterName ?? null, filters: r.filters ?? null, notes: clip(r.notes, 3000), steps: r.steps,
          // Its Aiden profile without the device ids: the settings, and whether its brew.link exists and is up to date.
          aidenProfile: r.aidenProfile ? { profile: r.aidenProfile.oneOff ?? r.aidenProfile.profile, hasBrewLink: !!r.aidenProfile.link, brewLinkOutOfDate: !!r.aidenProfile.stale } : null } };
      },
    },
    {
      name: "get_gear",
      description: "One piece of gear in full: details, burrs, grind ranges per method with where they came from, per-method notes, dial limits; for a brewer, the filter shapes it takes and which of the person's coffee filters fit.",
      input: z.object({ id: z.string().max(100) }),
      run: (a) => {
        const g: any = gearRows.find((x: any) => x.id === a.id);
        if (!g) return { label: "gear", result: { error: "No gear with that id is visible to this person." } };
        const { ownerId, createdAt, updatedAt, builtin, catalogVersion, espressoCapable, photo, ...rest } = g;
        if (g.type === "other") return { label: `gear: ${g.name}`, result: { ...gearBrief(g), notes: g.details, url: g.url, care: g.care } };
        return { label: `gear: ${g.name}`, result: { ...rest, ...(g.baskets?.some((b: any) => b.fits) ? { baskets: g.baskets.map((b: any) => ({ name: espressoBasket(b), takesFilters: b.fits?.map(shapeLabel) ?? null, ...(b.mode ? { aidenRunsItAs: BASKETS[b.mode as AidenBasket] } : {}) })) } : {}), ...(g.type === "brewer" ? { takesFilters: g.filterFits?.map((x: any) => ({ shape: shapeLabel(x.fit), ...(x.methods?.length ? { onlyFor: x.methods } : {}) })) ?? null,
          yourFiltersThatFit: filters().filter((f) => filterFitsBrewer(f.fits, g) === true).map((f) => ({ id: f.id, name: f.name })) } : {}) } };
      },
    },
    {
      name: "convert_grind",
      description: "Convert a grind setting from one of the person's grinders to another for a method, using Brewlab's own conversion (position inside each grinder's range for that method). Always use this instead of converting yourself.",
      input: z.object({ fromGrinderId: z.string().max(100), toGrinderId: z.string().max(100), method: z.enum(METHODS), setting: z.number() }),
      run: (a) => {
        const from = grinder(a.fromGrinderId), to = grinder(a.toGrinderId);
        if (!from || !to) return { label: "grind conversion", result: { error: "Both ids must be grinders in this person's gear." } };
        if (isBlade(from) || isBlade(to)) return { label: "grind conversion", result: { error: `${isBlade(from) ? from.name : to.name} is a blade grinder: it has no dial, so nothing converts to or from it. Go by grind size.`, ...(loadBrewVocab().vocab.sizesFor?.[a.method as Method]?.length ? { usualSizes: loadBrewVocab().vocab.sizesFor![a.method as Method] } : {}) } };
        const c = convertSetting(a.setting, from, to, a.method as Method);
        return { label: "grind conversion", result: { method: METHOD_LABELS[a.method as Method], from: `${from.name} ${fmtGrind(a.setting, from)}`, ...(c.ok ? { to: c.display, setting: c.value, clamped: c.clamped, ...(c.warning ? { warning: c.warning } : {}) } : { error: c.message }) } };
      },
    },
    {
      name: "brew_stats",
      description: "Insights over a period: brews made, coffee drunk (the person’s share), Use coffee taps, average rating for cups drunk, average ratio for brews made, bags finished and what was spent on bags (spent) and on gear (gearSpent) and coffee filters, every pack (filtersSpent), by the day acquired ( gear without a price or date is left out). Coffee groups give counts of brews made, grams drunk or taken with Use coffee, and ratings of cups drunk. Gear, recipe and filter groups use brews made and their full doses. Best-rated groups use cups drunk.",
      input: z.object({ period: z.enum(Object.keys(PERIODS) as [Period, ...Period[]]).default("30d"), from: day.optional().describe("overrides period"), to: day.optional().describe("inclusive; alone: the period ending that day"),
        groupBy: z.enum(["coffee", "roaster", "origin", "processMethod", "roastLevel", "brewer", "grinder", "recipe", "method", "basket", "filter", "prepTool", "accessory"]).default("coffee").describe("basket = the brewer's basket or cap; prepTool = puck prep tool, accessory = kettle, scale, server…: a brew counts under each one used; filter = coffee filter: a brew with two counts under each, and brews that don't say theirs are left out") }),
      run: (a) => {
        const brews = allBrews(), all = bags(), byId = new Map(all.map((b: any) => [b.id, b]));
        const uses = db.prepare("SELECT inventoryId, grams, usedAt FROM coffee_uses WHERE userId=?").all(uid) as InsightUse[];
        const gearSpend = gearSpendEvents(gearRows as any[]).events, filterSpend = filterSpendEvents(filters()).events;
        const first = [...brews.map((b) => brewDate(b.brewedAt)), ...uses.map((u) => new Date(u.usedAt))]
          .reduce<Date | null>((min, date) => min == null || date < min ? date : min, null);
        // from (+ to, else through today); to alone: the period ending that day; neither: the period ending today.
        const r = a.from ? { from: new Date(`${a.from}T00:00:00`), to: a.to ? nextLocalMidnight(a.to) : periodRange("7d", new Date()).to }
          : periodRange(a.period, a.to ? new Date(`${a.to}T12:00:00`) : new Date(), first);
        // All time starts at the first brew, but gear is often older than that (as in Insights).
        const gearFrom = !a.from && a.period === "all" ? [...gearSpend, ...filterSpend].reduce((min, e) => (e.date < min ? e.date : min), r.from) : r.from;
        const made = brewsMade(brews, uid), drank = cupsDrank(brews, uid), used = coffeeBrews(brews, uid);
        const drankSet = new Set(drank), usedSet = new Set(used);
        const by = a.groupBy;
        const gearGroup = by === "brewer" || by === "grinder" || by === "recipe" || by === "method" || by === "basket" || by === "filter" || by === "prepTool" || by === "accessory";
        const several = by === "filter" || by === "prepTool" || by === "accessory", severalOf = (b: any) => by === "prepTool" ? prepToolNames(b.puckPrep) : by === "accessory" ? accessoryNames(b.accessories) : filterNames(b.filters);
        const keyOf = (b: any) => by === "method" ? b.method : by === "basket" ? espressoBasket(b.basket) : by === "coffee" ? b.coffee : b[`${by}Name`];
        const rows = inRange(gearGroup ? made : brews, r).map((b) => ({
          bag: brewBag(b, byId as any),
          key: keyOf(b) as string | null, filters: severalOf(b),
          count: b.userId === uid ? 1 : 0,
          grams: gearGroup ? b.doseG ?? 0 : usedSet.has(b) ? gramsOf(b) : 0,
          rating: drankSet.has(b) ? b.rating as number | null : null,
        }));
        const taps = gearGroup ? [] : usesInRange(uses, r).map((u) => {
          const bag = u.inventoryId == null ? null : byId.get(u.inventoryId) ?? null;
          return { bag, key: bag?.name ?? null, filters: null as string[] | null, count: 0, grams: u.grams, rating: null };
        });
        const sources = [...rows, ...taps];
        // Two filters (or prep tools) in one brew count under each, like the Brew Log's filter.
        const perFilter = <T extends { filters: string[] | null }>(l: T[]) => l.flatMap((x) => (x.filters ?? []).map((value) => ({ ...x, value, src: x })));
        const items: any[] = several ? perFilter(sources) : gearGroup || by === "coffee" ? sources.map((x) => ({ ...x, value: x.key, src: x })) : byValue(sources, by);
        const rated = inRange(drank, r).filter((b) => b.rating != null).map((b) => ({ bag: brewBag(b, byId as any), key: keyOf(b) as string | null, filters: severalOf(b), rating: b.rating as number }));
        const ratedItems: any[] = several ? perFilter(rated) : gearGroup || by === "coffee" ? rated.map((x) => ({ ...x, value: x.key })) : byValue(rated, by);
        const day = (d: Date) => localDayOf(d.toISOString());
        return { label: "brew stats", result: { from: day(r.from), toExclusive: day(r.to), totals: { ...kpis(made, all as any, r, uses, drank, used), gearSpent: spentIn(gearSpend, { ...r, from: gearFrom }), filtersSpent: spentIn(filterSpend, { ...r, from: gearFrom }) },
          groupedBy: by, groups: rankBy(items, (x) => x.value, (x) => x.rating, 15, (x) => x.grams, (x) => x.count, (x) => x.src)
            .rows.map(({ label, count, value, avgRating, rated, other }) => ({ label, count, grams: Math.round(value * 10) / 10, avgRating, rated, other })),
          bestRated: bestRated(ratedItems, (x) => x.value, (x) => x.rating, 2, 5).map((x) => ({ label: x.label, avgRating: x.avgRating, rated: x.rated })) } };
      },
    },
    {
      name: "caffeine_intake",
      description: "The signed-in person's estimated caffeine from logged brews and drinks they entered themselves (notBrewed), with today's total, daily limit, period total, calendar-day average, and up to 30 recent days with intake. Shared brews count only their share. Defaults to today. Supply dates for a specific day or range.",
      input: z.object({ period: z.enum(["today", "7d", "30d", "90d", "12m", "all"]).default("today"),
        from: day.optional(), to: day.optional().describe("Inclusive last day") }),
      preload: { period: "30d" },
      preloadWhen: /\b(caffeine|caffeinated|decaf|half[ -]?caff?)\b/i,
      run: (a) => {
        const others = caffeineDrinks(db, uid), cups: { brewedAt: string; caffeineMg?: number | null }[] = [...cupsDrank(allBrews(), uid), ...drinkCups(others)];
        const end = a.to ? brewDate(a.to) : now;
        if (!Number.isFinite(+end)) return { label: "your caffeine intake", result: { error: "Choose a valid end date." } };
        const first = cups.reduce<Date>((d, b) => brewDate(b.brewedAt) < d ? brewDate(b.brewedAt) : d, end);
        const from = a.from ? new Date(`${a.from}T00:00:00`)
          : a.period === "today" ? new Date(end.getFullYear(), end.getMonth(), end.getDate()) : periodRange(a.period, end, first).from;
        const to = nextLocalMidnight(dayKey(end));
        if (!Number.isFinite(+from) || from >= to) return { label: "your caffeine intake", result: { error: "Choose a valid date range." } };

        const days = new Map<string, number>();
        const today = dayKey(now);
        let todayMg = 0;
        for (const cup of cups) {
          const date = brewDate(cup.brewedAt), mg = caffeineShareMg(cup);
          if (mg <= 0) continue;
          const day = dayKey(date);
          if (day === today) todayMg += mg;
          if (date >= from && date < to) days.set(day, (days.get(day) ?? 0) + mg);
        }
        // The average starts at the first cup ever logged, as in Insights.
        const began = cups.filter((cup) => caffeineShareMg(cup) > 0).map((cup) => dayKey(brewDate(cup.brewedAt))).sort()[0];
        const since = began && began > dayKey(from) && began <= dayKey(end) ? Date.parse(began) : Date.parse(dayKey(from));
        const calendarDays = Math.max(1, Math.round((Date.parse(dayKey(end)) - since) / 86_400_000) + 1);
        const total = [...days.values()].reduce((sum, mg) => sum + mg, 0);
        const perDay = [...days].sort(([a], [b]) => b.localeCompare(a)).slice(0, 30)
          .map(([date, mg]) => ({ date, estimatedCaffeineMg: Math.round(mg) }));
        return { label: "your caffeine intake", result: {
          from: dayKey(from), through: dayKey(end), calendarDays, estimatedTotalMg: Math.round(total),
          estimatedDailyAverageMg: Math.round(total / calendarDays), today, estimatedTodayMg: Math.round(todayMg),
          dailyLimitMg: settings.dailyCaffeineLimitMg, daysWithLoggedCaffeine: days.size, perDay,
          notBrewed: others.filter((x) => { const at = brewDate(x.drankAt); return at >= from && at < to; }).slice(0, 20).map((x) => ({ name: x.name, mg: x.mg, date: dayKey(brewDate(x.drankAt)) })),
        } };
      },
    },
    {
      name: "discover",
      description: "Discover: this week's board of suggested coffees (with why each fits and its status), the person's taste summary from their ratings, and coffees they've marked tried.",
      input: z.object({}),
      run: () => {
        const e = db.prepare("SELECT * FROM board_editions WHERE userId=? ORDER BY createdAt DESC, id DESC LIMIT 1").get(uid) as any;
        const picks = e ? (db.prepare("SELECT * FROM picks WHERE editionId=? ORDER BY rank, id").all(e.id) as any[]).map((p) => ({ kind: p.kind, name: p.name, roaster: p.roaster, origin: p.origin,
          processMethod: p.processMethod, decaffeination: p.decaffeination ?? undefined, roastLevel: p.roastLevel, tastingNotes: p.tastingNotes, price: p.priceAmount ?? p.priceText, ...(p.priceAmount != null ? { priceCurrency: p.priceCurrency } : {}), url: httpUrl(p.url), whyFit: clip(p.whyFit, 600), brewTip: clip(p.brewTip, 300), status: p.status,
          ...(blendWords({ components: parseJson(p.components) }) ? { blend: blendWords({ components: parseJson(p.components) }) } : {}) })) : [];
        const t = tasteSummary(db, uid);
        const tried = db.prepare("SELECT name, roaster, origin, processMethod, verdict, notes FROM tastings WHERE userId=? ORDER BY createdAt DESC LIMIT 30").all(uid);
        return { label: "Discover", result: { board: e ? { week: e.weekLabel, seasonNote: e.seasonNote, picks } : null, taste: { stage: t.stage, rated: t.rated, likes: t.likes.map(describe), dislikes: t.dislikes.map(describe) }, tried } };
      },
    },
    {
      name: "water_recipes",
      description: "The person's water recipes: base, additives, computed GH/KH (ppm as CaCO3; null = unknown) and how often each was used and rated. With library: true, also the base waters and additives Brewlab knows (ids for a water draft, each additive's units).",
      input: z.object({ library: z.boolean().default(false) }),
      run: (a) => {
        const conc = concentrateMap(db), cat = loadWaterCatalog();
        const library = a.library ? { bases: cat.bases.map((b) => ({ id: b.id, name: b.name, gh: b.gh ?? null, kh: b.kh ?? null })),
          additives: cat.additives.map((x) => ({ id: x.id, name: x.name, kind: x.kind, units: unitsFor(x) })) } : undefined;
        return { label: "water recipes", result: { library, items: visibleRows(db, uid, "water", { order: "concentrate, name COLLATE NOCASE" }).map((x) => waterRow(db, x, uid, conc))
          .map((w: any) => ({ id: w.id, name: w.name, concentrate: w.concentrate, base: w.baseName, volume: `${w.volume} ${w.volumeUnit}`, additives: w.additives, hardness: w.hardness, usage: w.usage, notes: clip(w.notes, 500) })) } };
      },
    },
    {
      name: "coffee_filters",
      description: "The person's coffee filters (papers, cloths, metal filters, puck screens): shape, the brewers each fits, how many are left when counted, notes, how often each was used and rated, usual brew time with each for one recipe, and which ran faster over their own cups that were alike in everything else. With library: true, also Brewlab's filter library (libraryId and size for a filter draft; narrow it with query) and the shapes it knows.",
      input: z.object({ library: z.boolean().default(false), query: z.string().max(200).optional().describe("words in the name or brand"), recipeId: z.number().int().optional().describe("brew times with each filter for this recipe") }),
      preload: {},
      preloadWhen: /\b(filters?|papers?|puck screens?|drawdown|stall(ed|s)?)\b/i,
      run: (a) => {
        const made = ownBrews(), drank = cupsDrank(allBrews(), uid).filter((b) => b.rating != null);
        const has = (b: any, id: number) => (b.filters ?? []).some((x: any) => x.id === id);
        const cat = loadFilterCatalog();
        const items = filters().filter((f) => matches(a.query, f.name, f.brand)).slice(0, 60).map((f) => {
          const rated = drank.filter((b) => has(b, f.id)), uses = made.filter((b: any) => has(b, f.id));
          return { ...filterBrief(f), packSize: f.packSize, ...(f.price != null ? { pricePaid: f.price } : {}), ...(f.acquiredDate ? { acquiredOn: f.acquiredDate } : {}), ...(f.packs?.length ? { packsSince: f.packs } : {}), notes: clip(f.notes, 500), brews: uses.length, ...(uses.length ? { lastUsedOn: localDayOf(uses[0].brewedAt) } : {}),
            ratedCups: rated.length, avgRating: rated.length ? Math.round((rated.reduce((t, b) => t + b.rating!, 0) / rated.length) * 10) / 10 : null };
        });
        const clock = (v: number) => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, "0")}`;
        return { label: a.library ? "filters and the filter library" : "your filters", result: { items,
          ...(a.recipeId != null ? { brewTimes: filterTimeRows(made.filter((b) => b.recipeId === a.recipeId), brewSec).map((x) => ({ filter: x.label, usualTime: clock(x.median), cups: x.cups.length })) } : {}),
          // Only over cups with the same recipe, grind and dose: anything else would be the setting, not the filter.
          compared: filterFindings<any>(made, gearRows as any).map((x) => ({ recipe: x.recipe, filter: x.a, against: x.b, cups: [x.aCups.length, x.bCups.length],
            ...(x.sec != null ? { finishedSoonerBy: clock(x.sec) } : {}), ...(x.rating != null ? { ratingComparedWithOther: `${x.rating < 0 ? "+" : "-"}${Math.abs(Math.round(x.rating * 10) / 10)}` } : {}) })),
          ...(a.library ? { library: cat.filters.filter((f) => matches(a.query, f.name, f.brand)).slice(0, 40).map((f) => ({ libraryId: f.id, name: f.name, brand: f.brand, material: f.material, color: f.color ?? null, sizes: f.sizes.map((x) => ({ size: x.label, shape: x.fits[0] ?? null })) })),
            shapes: cat.shapes.map((x) => ({ id: x.id, label: x.label })) } : {}) } };
      },
    },
    {
      name: "dial_in",
      description: "Dialing in one coffee (a bag), as its page shows it: what to do with the next cup (repeat, go back to the best, or change one thing), the best cup so far and its settings, how each setting went (grind per grinder, water temperature, ratio, dose, days off roast, brew time, last pour to finish; a value needs 2+ cups to be called best) against the rating or one scale (outcome), recipe/water/coffee filter/brewer/grinder against the coffee's average, the latest cup compared with the previous and the best cup like it, what changed before each recent cup and how the rating moved, and where recent cups landed on the scales. Like the page, settings weigh the cups with the latest cup's brewer, grinder and coffee filter (Same setup; a cup that doesn't say its filter counts as the same) when there are 4 or more, else all cups; cups without an answer for the outcome are left out and counted, never treated as the middle.",
      input: z.object({ bagId: z.number().int(),
        cups: z.enum(["auto", "sameSetup", "all"]).default("auto").describe("which cups the settings weigh: sameSetup = the latest cup's brewer, grinder and coffee filter; auto = sameSetup with 4+ rated cups, else all"),
        outcome: z.string().max(40).default("rating").describe(`rating, or a scale id: ${scaleDefs.filter((d) => !d.retired).map((d) => `${d.id} (${d.low} ↔ ${d.high})`).join(", ")}`) }),
      run: (a) => {
        const row = visibleRow(db, uid, "stash", a.bagId);
        if (!row) return { label: "dialing in", result: { error: "No bag with that id is visible to this person." } };
        const bag = inventoryRow(db, row, uid);
        const brews = brewLog(db, uid, " AND b.inventoryId=?", [a.bagId]);
        const rated = brews.filter((b: any) => b.rating != null);
        if (!rated.length) return { label: `dialing in: ${bag.name}`, result: { bag: bag.name, brews: brews.length, ratedCups: 0, note: "No rated cups of this coffee yet." } };
        const g = (id: string | null) => gearRows.find((x: any) => x.id === id) ?? null;
        const fmt = { grind: (b: any, n: number) => fmtGrind(n, g(b.grinderId) as any), temp: (c: number) => `${c}°C` };
        const best = bestCup(brews)!;
        const day = (b: any) => { const d = agesAt(bag, new Date(b.brewedAt)).day; return d == null ? null : Math.floor(d); };
        const scale = a.outcome === "rating" ? null : scaleDefs.find((d) => d.id === a.outcome && !d.retired);
        if (a.outcome !== "rating" && !scale) return { label: "dialing in", result: { error: `Unknown outcome. Use rating or one of: ${scaleDefs.filter((d) => !d.retired).map((d) => d.id).join(", ")}.` } };
        const out = (b: any) => outcomeOf(b, a.outcome);
        // Which cups the settings weigh, as the page's Same setup / All cups.
        const latest = rated.reduce((m: any, x: any) => (x.brewedAt > m.brewedAt ? x : m));
        const like = applyFilter(brews, comparableTo(latest)), likeRated = like.filter((x: any) => x.rating != null).length;
        const useLike = a.cups === "sameSetup" || (a.cups === "auto" && likeRated >= 4);
        const pool = useLike ? like : brews;
        const answered = pool.filter((x: any) => out(x) != null);
        const round1 = (n: number) => Math.round(n * 10) / 10;
        const strip = (label: string, list: any[], value: (b: any) => number | null, show: (v: number) => string) => {
          const by = new Map<number, number[]>();
          for (const x of list) { const v = value(x), y = out(x); if (v != null && y != null) by.set(v, [...(by.get(v) ?? []), y]); }
          if (by.size < 2) return null;
          const values = [...by].sort((p, q) => p[0] - q[0]).map(([v, ys]) => ({ value: show(v), cups: ys.length, [scale ? "avgScale" : "avgRating"]: round1(ys.reduce((t, c) => t + c, 0) / ys.length) }));
          const two = [...by].filter(([, ys]) => ys.length >= 2).map(([v, ys]) => ({ v, avg: ys.reduce((t, c) => t + c, 0) / ys.length }));
          const best = scale ? undefined : two.length ? show(two.reduce((m, g) => (g.avg > m.avg ? g : m)).v) : "too few cups to tell";
          return { setting: label, ...(best !== undefined ? { best } : {}), values };
        };
        const grinders = [...new Set(answered.filter((b: any) => b.grindSetting != null).map((b: any) => b.grinderId ?? b.grinderName))];
        const settingsOut = [
          ...grinders.map((id) => {
            const mine = pool.filter((b: any) => (b.grinderId ?? b.grinderName) === id), gr: any = g(mine[0].grinderId);
            // Settings that can't exist on this grinder's dial are left out (and counted), never reinterpreted.
            const off = mine.filter((b: any) => b.grindSetting != null && !onDial(b.grindSetting, gr)).length;
            const st = strip(`grind on ${mine[0].grinderName ?? "an unnamed grinder"}`, mine, (b) => (b.grindSetting == null || !onDial(b.grindSetting, gr) ? null : gr ? dialToValue(gr, b.grindSetting) : b.grindSetting), (v) => fmtGrind(gr ? valueToDial(gr, v) : v, gr));
            return st && off ? { ...st, leftOut: `${off} cup${off === 1 ? "" : "s"} with a setting that isn't on this grinder's dial` } : st;
          }),
          // A blade grinder's cups by how long it ran, one per grinder.
          ...[...new Set(answered.filter((b: any) => !b.preGround && b.grindTimeSec != null).map((b: any) => b.grinderId ?? b.grinderName))].map((id) => {
            const mine = pool.filter((b: any) => (b.grinderId ?? b.grinderName) === id);
            return strip(`grind time on ${mine[0].grinderName ?? "a blade grinder"}`, mine, (b) => b.grindTimeSec, (v) => runTime(v));
          }),
          strip("water temperature", pool, (b) => b.tempC, (v) => `${v}°C`),
          strip("ratio", pool, ratioOf, (v) => `1:${v}`),
          strip("dose", pool, (b) => b.doseG, (v) => `${v} g`),
          strip("days off roast", pool, day, (v) => `day ${v}`),
          strip("brew time", pool, (b) => b.totalTimeSec ?? null, (v) => `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`),
          strip("last pour to finish", pool, drawdownSec, (v) => `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`),
        ].filter(Boolean);
        const mixed = new Set(pool.map((b: any) => filtersKey(b.filters)).filter((k: string | null) => k != null)).size > 1;
        const choices = ratingDrivers(pool, out, [
          { id: "recipe", label: "recipe", get: (b: any) => b.recipeName ?? "No recipe" }, { id: "water", label: "water", get: (b: any) => b.waterName ?? "No water recipe" },
          { id: "basket", label: "basket", get: (b: any) => espressoBasket(b.basket) }, { id: "prep", label: "puck prep", get: (b: any) => prepWords(b.puckPrep) }, { id: "filter", label: "coffee filter", get: (b: any) => filtersWords(b.filters) }, { id: "brewer", label: "brewer", get: (b: any) => b.brewerName }, { id: "grinder", label: "grinder", get: groundWith },
        ], 8);
        const steps = dialSteps(brews, fmt);
        const cups = compassPoints(brews).slice(-8);
        const next = nextCup(brews, fmt, settings.freshness.goodRating);
        const b = best.brew;
        return { label: `dialing in: ${bag.name}`, result: {
          bag: bag.name, brews: brews.length, ratedCups: rated.length, averageRating: round1(rated.reduce((t: number, x: any) => t + x.rating, 0) / rated.length),
          latestRating: latest.rating, bestRating: Math.max(...rated.map((x: any) => x.rating)),
          bestCup: { brewId: b.id, rating: b.rating, brewedOn: localDayOf(b.brewedAt), sameSettingsCups: best.same, sameSettingsAvg: Math.round(best.avg * 10) / 10,
            grinder: groundWith(b), ...(b.preGround ? { preGround: true, grindSize: b.grindSize ?? null } : {}), grind: b.grindSetting != null ? fmt.grind(b, b.grindSetting) : bladeWords(b), tempC: b.tempC, ratio: ratioOf(b) != null ? `1:${ratioOf(b)}` : null,
            doseG: b.doseG, daysOffRoast: day(b), recipe: b.recipeName, water: b.waterName ?? null, ...usedFilters(b), brewer: b.brewerName, ...(scaleWords(b.sliders) ? { scales: scaleWords(b.sliders) } : {}) },
          outcome: scale ? { scale: scale.label, id: scale.id, from1: scale.low, to5: scale.high, middle3: scale.middle ?? null } : "rating (stars)",
          cupsWeighed: { which: useLike ? `same setup as the latest (${latest.brewerName ?? "no brewer"}, ${groundWith(latest) ?? "no grinder"}${latest.filters ? `, ${filtersWords(latest.filters)}` : ""})` : "all cups", withAnAnswer: answered.length, withoutAnAnswer: pool.length - answered.length },
          settings: settingsOut, ...(mixed ? { filtersNote: "These cups used different coffee filters, which drain differently, so grind and brew time say less here." } : {}),
          choices: choices.dims.map((d) => ({ by: d.label, coffeeAverage: choices.overall, values: d.rows.map((r) => ({ value: r.label, [scale ? "avgScale" : "avgRating"]: round1(r.avg), cups: r.n })) })),
          compare: (() => {
            const pair = (mode: "previous" | "best") => { const c = comparePair(brews, mode); if (!c) return null;
              return { brewId: c.other.id, brewedOn: localDayOf(c.other.brewedAt), rating: c.other.rating, sameBrewerGrinderAndFilter: c.comparable,
                latestChanged: changesBetween(c.other, c.latest, fmt).map((x) => x.text), ...(scaleWords(c.other.sliders) ? { scales: scaleWords(c.other.sliders) } : {}) }; };
            const prev = pair("previous"), bst = pair("best");
            return prev ? { latest: { brewId: latest.id, rating: latest.rating, ...(scaleWords(latest.sliders) ? { scales: scaleWords(latest.sliders) } : {}) }, previous: prev, best: bst, ...(prev.brewId === bst?.brewId ? { previousIsAlsoBest: true } : {}) } : null;
          })(),
          recentCups: steps.slice(-8).map((s) => ({ cup: s.n, brewId: s.brew.id, brewedOn: localDayOf(s.brew.brewedAt), rating: s.brew.rating, changedBefore: s.n === 1 ? "first cup" : s.changes.map((c) => c.text), ratingChange: s.delta })),
          scalesOfRecentCups: cups.map((p) => ({ cup: p.n, brewId: p.brew.id, scales: scaleWords(p.brew.sliders) })),
          nextCup: next && { verdict: { repeat: "brew the latest cup the same way", back: "go back to the best cup like the latest", same: "the latest used exactly the settings of a better cup, so the settings weren't the difference (technique, the coffee's age or something not logged): brew it the same way again before changing anything", adjust: "keep dialing in: change one thing (brew_troubleshoot on the latest brew says what), keep the rest" }[next.kind],
            latestBrewId: next.latest.id, ...(next.target ? { brewToRepeat: next.target.id, cupsMadeThatWay: next.support } : {}), ...(next.back.length ? { toGetBack: next.back.map((c) => c.text) } : {}),
            ...(next.multi.length ? { warning: `the latest cup changed ${next.multi.length} things at once: ${next.multi.map((c) => c.text).join("; ")}` } : {}),
            weighed: next.comparable ? `${next.pool} cups with the same brewer, grinder and filter as the latest` : `all ${next.pool} rated cups` },
        } };
      },
    },
    {
      name: "brew_troubleshoot",
      description: "What to change next time, from Brewlab's rules of thumb (the same ones as \"For next time\"): for one of the person's brews (its tags, scale answers, rating, grind and gear) and/or taste and process words (e.g. sour, bitter, fast drawdown) and scale answers (scale id and stop 1-5). Also returns any stored suggestion for that brew and the taste and process words Brewlab knows.",
      input: z.object({ brewId: z.number().int().optional(), tasteTags: z.array(z.string().max(60)).max(20).default([]), processTags: z.array(z.string().max(60)).max(20).default([]),
        scales: z.array(z.object({ id: z.string().max(40), stop: z.number().int().min(1).max(5) })).max(10).default([]).describe("scale answers to add, e.g. extraction 2 = a bit sour") }),
      run: (a) => {
        const vocab = loadBrewVocab().vocab;
        const mine = a.brewId == null ? null : brewLog(db, uid, " AND b.id=?", [a.brewId])[0];
        if (a.brewId != null && !mine) return { label: "brew troubleshooting", result: { error: "No brew with that id in this person's log." } };
        const raw = mine ? db.prepare("SELECT * FROM brews WHERE id=?").get(mine.id) as any : null;
        const base = raw ? adviceInput(db, raw) : { ratings: [], tasteTags: [], processTags: [], doseG: null, waterG: null, tempC: null, grindSetting: null, method: null, grinder: null };
        const told = Object.fromEntries(a.scales.filter((x: any) => scaleDefs.some((d) => d.id === x.id && !d.retired)).map((x: any) => [x.id, x.stop]));
        const input = { ...base, tasteTags: [...base.tasteTags, ...a.tasteTags], processTags: [...base.processTags, ...a.processTags],
          sliders: [...((base as any).sliders ?? []), ...(Object.keys(told).length ? [told] : [])] };
        const word = (list: typeof vocab.taste, t: string) => { const w = findWord(list, t); return w ? { tag: t, word: w.label, leans: w.leans ?? [], ...(w.tip ? { tip: w.tip } : {}) } : { tag: t, word: null }; };
        const stored = mine ? visibleSuggestionFor(db, mine.id, uid) : null;
        return { label: "brew troubleshooting", result: {
          rulesOfThumb: adviseFromRules(input as any, vocab, settings.brewAdvice.belowRating), matched: [...input.tasteTags.map((t) => word(vocab.taste, t)), ...input.processTags.map((t) => word(vocab.process, t))],
          storedSuggestion: stored ? { advice: stored.advice, status: stored.status } : null,
          leans: Object.fromEntries(Object.entries(vocab.leans).map(([k, v]) => [k, { label: v.label, why: v.why }])),
          words: { taste: vocab.taste.map((w) => w.label), process: vocab.process.map((w) => w.label) },
        } };
      },
    },
    {
      name: "brew_setup",
      description: "What Brew setup would show for a recipe with another dose, water, bag or grinder, using the person's own settings (ratio held, steps scaled to the water, grind converted between grinders and moved for dose and roast, step times stretched for the dose when that setting is on), the coffee filter it starts with and why, and how long the person's own brews took with it when it isn't the recipe's. For a Fellow Aiden: the basket, a water amount on its dial, the ratio it's set to, the coffee it will ask for, what it pours, and whether it has to be sent. Use its numbers for drafts based on a recipe.",
      input: z.object({ recipeId: z.number().int(), doseG: z.number().min(0.1).max(500).optional(), waterG: z.number().min(1).max(5000).optional(), bagId: z.number().int().optional(), grinderId: z.string().max(100).optional(),
        filterId: z.number().int().optional().describe("another of the person's coffee filters for this brew"),
        basket: z.string().max(120).optional().describe("another of the brewer's baskets for this brew, by its name"),
        aidenBasket: z.enum(["ss", "batch"]).optional().describe("Fellow Aiden only: ss = single-serve, batch"), aidenRatio: z.number().min(1).max(30).optional().describe("Fellow Aiden only: the ratio to set (water per 1 of coffee)"),
        aidenTempC: z.number().min(0).max(100).optional().describe("Fellow Aiden only: another temperature for this brew"), aidenPulses: z.number().int().min(1).max(10).optional().describe("Fellow Aiden only: another number of pulses for this brew") }),
      run: (a) => {
        const r = visibleRecipe(db, uid, a.recipeId);
        if (!r) return { label: "Brew setup", result: { error: "No recipe with that id is visible to this person." } };
        const levels = loadVocab().vocab.roastLevels;
        const target = a.grinderId != null ? grinder(a.grinderId) : grinder(r.grinderId);
        if (a.grinderId != null && !target) return { label: "Brew setup", result: { error: "That grinder isn't in this person's gear." } };
        const brewer: any = gearRows.find((g: any) => g.id === r.brewerId);
        const why: string[] = [];
        const inBasket = a.basket == null ? null : basketOn(brewer?.baskets, readBasketWords(a.basket));
        const onAiden = brewer?.profiles === AIDEN_PROFILES ? aidenSetup(r, r.method ?? brewer.defaultMethod ?? null, { ...a, aidenBasket: inBasket?.mode ?? a.aidenBasket }, why) : null;
        const written = (onAiden?.written ?? r.method ?? brewer?.defaultMethod ?? null) as Method | null, method = (onAiden?.method ?? written) as Method | null;
        let setting: number | null = isBlade(target) ? null : r.grindSetting;
        const source = grinder(r.grinderId);
        // No grinder of this person's to read it on (a shared recipe's grinder they can't see): a bare dial number
        // would be someone else's grinder's, so there's no grind.
        if (!target && setting != null) { setting = null; why.push(r.grinderId ? "The recipe's grinder isn't one of yours, so its grind setting doesn't carry over: name a grinder." : "The recipe has no grinder, so its grind setting isn't given."); }
        // Another grinder: the recipe's dial number means nothing on it unless it converts.
        if (target && target.id !== source?.id && setting != null) {
          if (!source) { setting = null; why.push(r.grinderId ? "The recipe's grinder isn't one of yours, so its setting can't be converted." : "The recipe has no grinder to convert from."); }
          else if (!method) { setting = null; why.push("The recipe has no method, so its grind can't be converted."); }
          else {
            const c = convertSetting(setting, source, target, written!);
            setting = c.ok ? c.value : null;
            why.push(c.ok ? `Converted from ${source.name} ${fmtGrind(r.grindSetting, source)}.` : c.message);
          }
        }
        // A blade grinder: the recipe's own size and time on it, else the size the method usually takes. Never a time from a dial.
        const sameBlade = isBlade(target) && target.id === source?.id;
        const bladeSize = !isBlade(target) ? null : sameBlade ? r.grindSize ?? null : loadBrewVocab().vocab.sizesFor?.[method as Method]?.[0] ?? null;
        const last = isBlade(target) ? lastBladeUse(brewLog(db, uid) as any[], target.id, method) : null;
        if (isBlade(target)) {
          if (!sameBlade) why.push(`${target.name} is a blade grinder with no dial: ${bladeSize ? "the size is what this method usually takes" : "judge the size by eye"}.`);
        } else if (isBlade(source) && target && setting == null) {
          const range = method ? rangeFor(target, method) : null;
          why.push(`The recipe was ground on a blade grinder (${bladeWords(r) ?? "not recorded"}), so there's no setting to convert.${range ? ` ${target.name}'s range for ${METHOD_LABELS[method as Method]}: ${fmtGrind(valueToDial(target, range.low), target)} to ${fmtGrind(valueToDial(target, range.high), target)}.` : ""}`);
        }
        // The Aiden's other basket has its own grind range: the same place in it, which already allows for the size.
        if (method !== written && target && written && method && setting != null) { setting = settingForMethod(setting, target, written, method); why.push(setting == null ? "No grind for the other basket: this grinder has no range for it." : "Grind moved to the same place in the other basket's range: a starting point."); }
        const { doseG: dose, waterG: water } = onAiden ?? heldAmounts(r.doseG, r.waterG, a.doseG, a.waterG);
        if (!onAiden && a.waterG != null && a.doseG == null && dose !== r.doseG) why.push(`Coffee ${dose} g to hold the recipe's ratio.`);
        const bagRow = a.bagId != null ? visibleRow(db, uid, "stash", a.bagId) : r.inventoryId != null ? visibleRow(db, uid, "stash", r.inventoryId) : null;
        if (a.bagId != null && !bagRow) return { label: "Brew setup", result: { error: "No bag with that id is visible to this person." } };
        // A pre-ground bag has no grinder or setting; its size is checked against what the method usually takes.
        const itsGround = recipeGround(r, bagRow as any), ground = Boolean(itsGround.preGround);
        if (ground) {
          setting = null;
          why.length = 0;
          if (onAiden) why.push(...asAidenRecipe({ ...r, method: r.method ?? brewer?.defaultMethod ?? null }, r.aidenProfile, settings.aidenWater).notes);
          why.push("This coffee was bought ground, so there's no grinder or grind setting.");
          const w = sizeWarning(itsGround.grindSize, method, loadBrewVocab().vocab);
          if (w) why.push(w);
        }
        if (!ground && r.preGround) why.push("The recipe is for ground coffee, so it has no grind setting to start from.");
        if (target && method && setting != null) {
          const roast = roastGrindMove(target, method, setting, roastLevelOf(bagRow?.roastLevel, levels), roastLevelOf(r.roastLevel, levels), levels, settings.roastNudge);
          const doseMove = method !== written ? 0 : doseGrindMove(target, method, setting, r.doseG, dose, settings.doseNudge);
          const moved = moveGrind(target, setting, doseMove + (roast?.move ?? 0));
          const finerUp = effectiveRanges(target)?.direction === "finer-up";
          if (moved) { why.push(`Grind moved ${(moved.delta > 0) !== finerUp ? "coarser" : "finer"} for ${[doseMove ? "the dose" : null, roast?.move ? "the roast" : null].filter(Boolean).join(" and ")} (your Brew setup settings)${contactDial(target) == null ? `, sized assuming ${target.name}'s burrs touch at 0 (not calibrated)` : ""}.`); setting = moved.dial; }
        }
        // The filter as Brew setup fills it: the one asked for, else the recipe's, the last used here, or the only one that fits.
        const asked = a.filterId == null ? null : filters().find((f) => f.id === a.filterId);
        if (a.filterId != null && !asked) return { label: "Brew setup", result: { error: "No coffee filter with that id is visible to this person." } };
        if (a.basket != null && !inBasket) why.push(`${brewer?.name ?? "This brewer"} has no basket called ${a.basket}.`);
        const ran = onAiden && (method === "coldbrew" ? null : inMode(brewer.baskets, method === "batch" ? "batch" : "ss", inBasket ?? r.basket));
        const basket = onAiden ? ran && usedBasket(ran) : inBasket ? usedBasket(inBasket) : startBasket({ plan: r.basket, brewer: brewer ?? null, brews: ownBrews() }).basket;
        const prep = asksPrep(method, loadBrewVocab().vocab) ? startPrep({ plan: r.puckPrep, brewerId: brewer?.id ?? null, brews: ownBrews() }) : null;
        const extras = accessoryWords(startAccessories({ plan: r.accessories, brewerId: brewer?.id ?? null, brews: ownBrews(), gear: gearRows as any[] }));
        const full = basketFull(basket, dose, loadBrewVocab().vocab.basketRoomG ?? 0);
        if (full) why.push(full);
        const start = asked ? { filters: [{ id: asked.id, name: asked.name, n: 1, place: null }] as FiltersUsed, why: null }
          : startFilters({ plan: r.filters, brews: ownBrews(), mine: filters(), brewer: brewer ?? null, basket, planBasket: r.basket, method, planMethod: written, vocab: loadBrewVocab().vocab });
        if (start.filters?.length) why.push(asked ? (brewer && filterFitsBrewer(asked.fits, withBasket(brewer, basket)!, method) === false ? `${asked.name} isn't a shape ${brewer.name}${basket ? `'s ${basket.name}` : ""} takes.` : `With ${asked.name}.`)
          : start.why === "last" ? `Filter: ${filtersWords(start.filters)}, the same as last time.` : start.why === "only" ? `Filter: ${filtersWords(start.filters)}, the only one that fits.` : `Filter: ${filtersWords(start.filters)}, the recipe's.`);
        const time = r.filters == null || start.filters == null ? null : filterTimeLine(ownBrews(), { recipeId: r.id, brewerId: r.brewerId, grinderId: ground ? null : target?.id ?? null, method, doseG: dose, grindSetting: setting,
          preGround: ground, grindSize: ground ? itsGround.grindSize ?? null : bladeSize, grindTimeSec: isBlade(target) && sameBlade ? r.grindTimeSec ?? null : null, filters: start.filters }, r.filters, target ?? null);
        if (time) why.push(time);
        const factor = onAiden ? 1 : timeFactor(r.doseG, dose, settings.timeNudge.enabled ? settings.timeNudge.percent : null);
        if (factor !== 1) why.push(`Step times × ${factor.toFixed(2)} for the dose (your timing setting).`);
        const steps = onAiden?.steps ?? scaleStepTimes(water !== r.waterG ? scaleSteps(r.steps as Step[], r.waterG, water) : r.steps, factor);
        const targetSec = scaleTarget(r.targetSec, factor); // the target moves with the steps, like Brew setup's
        return { label: `Brew setup for ${r.name}`, result: { recipe: { id: r.id, name: r.name }, method, doseG: dose, waterG: water, ratio: `1:${(water / dose).toFixed(1)}`, tempC: onAiden ? onAiden.tempC : r.tempC, ...(onAiden ? { aiden: onAiden.aiden } : {}),
          grinder: target && !ground ? { id: target.id, name: target.name } : null, ...(ground ? { preGround: true, grindSize: itsGround.grindSize ?? null } : isBlade(target) ? { grindSize: bladeSize, grindTimeSec: sameBlade ? r.grindTimeSec ?? null : null, ...(last ? { lastTimed: { grindTimeSec: last.grindTimeSec, grindSize: last.grindSize ?? null, doseG: last.doseG, method: last.method, rating: last.rating ?? null } } : {}) } : {}), grindSetting: setting, grind: target && setting != null ? fmtGrind(setting, target) : null,
          hasRange: Boolean(!ground && target && method && rangeFor(target, method)), bag: bagRow ? { id: bagRow.id, name: bagRow.name, roastLevel: bagRow.roastLevel } : null, ...(basket ? { basket: espressoBasket(basket) } : {}), ...(prep ? { puckPrep: prepWords(prep) } : {}), ...(extras ? { accessories: extras } : {}), filters: start.filters, ...(r.filters != null && filtersKey(r.filters) !== filtersKey(start.filters) ? { recipeFilter: filtersWords(r.filters) } : {}), why, steps,
          ...(targetSec != null ? { targetSec, target: fmtTarget(targetSec) } : {}),
          // The drink it makes, as the recipe has it: Brew setup scales the shot, not the milk.
          ...(r.drink || r.milkG != null || r.milkType ? { drink: r.drink ?? null, milkG: r.milkG ?? null, milkType: r.milkType ?? null, milkNote: "The recipe's drink and milk as saved; scaling the shot doesn't scale the milk." } : {}) } };
      },
    },
    {
      name: "gear_library",
      description: "Search Brewlab's gear library (brewers and grinders it knows, with cited grind ranges). Use it to identify gear the person mentions; whether they own it is included.",
      input: z.object({ query: z.string().min(1).max(200), type: z.enum(["grinder", "brewer"]).optional() }),
      run: (a) => {
        const owned = new Set(gearRows.map((g: any) => g.catalogId).filter(Boolean));
        const items = loadCatalog().gear.filter((g) => (!a.type || g.type === a.type) && matches(a.query, g.name, g.brand, g.category)).slice(0, 15)
          .map((g) => ({ libraryId: g.id, name: g.name, brand: g.brand, type: g.type, category: g.category, units: g.units ?? null, defaultMethod: g.defaultMethod ?? null, ...(g.profiles === AIDEN_PROFILES ? { takesAidenProfiles: true } : g.automatic ? { brewsByItself: true } : {}), ...(g.variants?.length ? { variants: g.variants } : {}),
            ...(g.grindRanges ? { dial: { min: g.grindRanges.min ?? null, max: g.grindRanges.max ?? null }, methodRanges: g.grindRanges.methods, cannotGrind: g.grindRanges.unsupported ?? [] } : {}),
            rangeSource: g.rangeInfo?.source ?? null, owned: owned.has(g.id) }));
        return { label: "gear library", result: { items } };
      },
    },
  ];
  const runTool = (name: string, args: unknown) => { const t = tools.find((x) => x.name === name)!; const p = t.input.safeParse(args); return p.success ? t.run(p.data).result as any : null; };
  /** What the person opened the assistant from, in full (null when they can't see it). */
  function focusDetails(f: Focus): unknown {
    // An id that doesn't parse or isn't visible gives null: the prompt then says nothing about an item.
    if (f.kind === "bag") { const r = runTool("get_bag", { id: Number(f.id) }); return !r || r.error ? null : { bag: r }; }
    if (f.kind === "recipe") { const r = runTool("get_recipe", { id: Number(f.id) }); return !r || r.error ? null : { recipe: r }; }
    if (f.kind === "brew") { const r = runTool("get_brew", { id: Number(f.id) }); return !r || r.error ? null : { brew: r }; }
    if (f.kind === "setup" && f.setup) {
      const s = f.setup;
      const setup = s.recipeId != null ? runTool("brew_setup", { recipeId: s.recipeId, ...(s.doseG != null ? { doseG: s.doseG } : {}), ...(s.waterG != null ? { waterG: s.waterG } : {}), ...(s.bagId != null ? { bagId: s.bagId } : {}), ...(s.grinderId != null ? { grinderId: s.grinderId } : {}), ...(s.filters?.length === 1 && filters().some((f) => f.id === s.filters![0].id) ? { filterId: s.filters[0].id } : {}), ...(s.basket ? { basket: s.basket.name } : {}),
        ...(s.aidenBasket ? { aidenBasket: s.aidenBasket } : {}), ...(s.aidenRatio != null ? { aidenRatio: s.aidenRatio } : {}), ...(s.aidenPulses != null ? { aidenPulses: s.aidenPulses } : {}), ...(s.aidenRatio != null && s.tempC != null ? { aidenTempC: s.tempC } : {}) }) : null;
      const bag = s.bagId != null ? runTool("get_bag", { id: s.bagId }) : null;
      return { brewSetup: { onScreen: { doseG: s.doseG ?? null, waterG: s.waterG ?? null, tempC: s.tempC ?? null, grindSetting: s.grindSetting ?? null, ...bladeFields(s), grinderId: s.grinderId != null && grinder(s.grinderId) ? s.grinderId : null, ...usedFilters(s),
        ...(s.drink || s.milkG != null || s.milkType ? { drink: s.drink ?? null, milkG: s.milkG ?? null, milkType: s.milkType ?? null } : {}) },
        recipeAsSetUp: setup?.error ? null : setup, bag: bag?.error ? null : bag } };
    }
    return null;
  }
  return { snapshot, tools, gearRows, focusDetails, today: todayLocal() };
}
