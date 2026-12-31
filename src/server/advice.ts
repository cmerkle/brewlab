// Brew improvement suggestions ("For next time"): made for the brewer after a brew, from how it
// tasted (everyone who drank it) and how it went (the brewer), with the rules of thumb in
// catalog/brew-vocab.json or, when the person uses AI, the AI provider. Saved in brew_suggestions.
import { prepWords, readPrep, samePrep } from "../shared/puckprep.js";
import { basketMost, basketWords, readBasket, readBaskets, sameBasket, withBasket } from "../shared/basket.js";
import { filtersWords, readFilters, sameFilters } from "../shared/coffeefilter.js";
import { filterTrial, usedFilter, type TimedBrew } from "../shared/filtertime.js";
import { filterRow } from "./routes-filters.js";
import { visibleRow, visibleRows } from "./sharing.js";
import { preGroundWords } from "../shared/grindsize.js";
import { bladeWords, isBlade } from "../shared/blade.js";
import { fmtRatio, ratioOf } from "../shared/brew.js";
import { targetWords } from "../shared/target.js";
import { drinkWords } from "../shared/drinks.js";
import type { DB } from "./db.js";
import { nowIso } from "./db.js";
import { getSettings } from "./settings.js";
import { loadBrewVocab } from "./catalog.js";
import { parseTags, parseSliders } from "./bags.js";
import { adviseBrew, llmEnabled, llmModel } from "./llm.js";
import { overBasket, adviceTrialScale, adviseFromRules, fitBracketToAiden, leansOf, somethingOff, stepWord, pulsesText, doseChange, LEANS, DEFAULT_BREW_ADVICE, type Advice, type AdviceChange, type AdviceInput, type BrewVocab } from "../shared/suggest.js";
import { bracketAdvice, changedTrialFields, sameTrialPours, sameTrialSetup, type TrialBrew } from "../shared/brew-trial.js";
import { AIDEN_LIMITS, AIDEN_PROFILES, basketOf, pulsesLogged } from "../shared/aiden.js";
import { aidenRatioTrial } from "../shared/aidenfit.js";
import { timelineLines, type Timeline } from "../shared/timeline.js";
import { dialToValue, effectiveRanges, rangeFor, fmtGrind, METHODS, canGrind, moveGrind, trialGrindMove, grindMagnitude, safeRecommendedDial, contactDial, type GrinderLike, type Method } from "../shared/grind.js";

export interface Suggestion { brewId: number; basis: "rules" | "ai"; model: string | null; advice: Advice; status: string; appliedBrewId: number | null; createdAt: string }

const numberOrNull = (v: unknown) => v == null || v === "" ? null : Number(v);
const parse = (v: unknown) => { try { return JSON.parse(String(v)); } catch { return null; } };

/** The grinder a brew used, as the grind maths needs it. */
export function grinderOf(db: DB, id: string | null): GrinderLike | null {
  if (!id) return null;
  const g = db.prepare("SELECT id, name, category, units, grindRanges FROM gear_items WHERE id=?").get(id) as any;
  return g ? { id: g.id, name: g.name, category: g.category, units: g.units, grindRanges: parse(g.grindRanges) } : null;
}

/** The method a brew's grind sits in: the brew's own, else its brewer's default, else its recipe's. */
function methodOf(db: DB, b: any): Method | null {
  const m = b.method ?? (b.brewerId ? (db.prepare("SELECT defaultMethod FROM gear_items WHERE id=?").get(b.brewerId) as any)?.defaultMethod : null)
    ?? (b.recipeId ? (db.prepare("SELECT method FROM recipes WHERE id=?").get(b.recipeId) as any)?.method : null);
  return METHODS.includes(m) ? m : null;
}

/** The filter to try for a brew that ran slow: judged over the brewer's own brews of the recipe up to then, among the filters they can see. */
function filterTrialFor(db: DB, brew: any, method: Method | null, grinder: GrinderLike | null): AdviceChange | null {
  if (brew.recipeId == null || !brew.filters || !brew.brewerId) return null;
  const mine = visibleRows(db, brew.userId, "filters").map((f) => filterRow(db, f));
  if (mine.length < 2) return null;
  const timed = (b: any): TimedBrew => ({ ...b, method: methodOf(db, b), doseG: numberOrNull(b.doseG), grindSetting: numberOrNull(b.grindSetting), filters: readFilters(b.filters), timeline: parse(b.timeline) });
  const brews = (db.prepare("SELECT * FROM brews WHERE userId=? AND recipeId=? AND brewedAt<=?").all(brew.userId, brew.recipeId, brew.brewedAt) as any[]).map(timed);
  const brewer = db.prepare("SELECT filterFits, baskets FROM gear_items WHERE id=?").get(brew.brewerId) as { filterFits: string | null; baskets: string | null } | undefined;
  return filterTrial({ ...timed(brew), method }, brews, mine, withBasket({ filterFits: parse(brewer?.filterFits), baskets: readBaskets(brewer?.baskets) }, readBasket(brew.basket)), grinder);
}

/** Everything a suggestion is made from: the brew, the brewer's process tags, everyone's taste tags and ratings. */
export function adviceInput(db: DB, brew: any): AdviceInput & { brew: any } {
  const others = db.prepare("SELECT rating, tasteTags, sliders FROM brew_drinkers WHERE brewId=?").all(brew.id) as { rating: number | null; tasteTags: string; sliders: string }[];
  const settings = getSettings(db, brew.userId);
  const programmed = !!brew.brewerId && (db.prepare("SELECT profiles FROM gear_items WHERE id=?").get(brew.brewerId) as any)?.profiles === AIDEN_PROFILES;
  const automatic = !programmed && !!brew.brewerId && (db.prepare("SELECT automatic FROM gear_items WHERE id=?").get(brew.brewerId) as any)?.automatic === 1;
  const method = methodOf(db, brew), grinder = grinderOf(db, brew.grinderId);
  return {
    brew, automatic, maxDoseG: basketMost(brew.basket, loadBrewVocab().vocab.basketRoomG ?? 0), filterTrial: filterTrialFor(db, brew, method, grinder),
    ratings: [brew.brewerDrank === 0 ? null : brew.rating, ...others.map((o) => o.rating)].filter((r): r is number => r != null),
    tasteTags: [...(brew.brewerDrank === 0 ? [] : parseTags(brew.tasteTags)), ...others.flatMap((o) => parseTags(o.tasteTags))],
    processTags: parseTags(brew.processTags), steps: parse(brew.steps),
    sliders: [brew.brewerDrank === 0 ? {} : parseSliders(brew.sliders), ...others.map((o) => parseSliders(o.sliders))],
    doseG: numberOrNull(brew.doseG), waterG: numberOrNull(brew.waterG), tempC: numberOrNull(brew.tempC), grindSetting: numberOrNull(brew.grindSetting),
    ground: brew.preGround === 1 || brew.preGround === true, programmed, ...(programmed ? { aidenWater: settings.aidenWater } : {}),
    method, grinder,
    totalTimeSec: numberOrNull(brew.totalTimeSec ?? parse(brew.timeline)?.finishSec), targetSec: numberOrNull(brew.targetSec), targetMarginPct: settings.targetMarginPct,
  };
}

const fmtSec = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

/** The prompt: this brew in full, everyone's notes, and the last few brews of the same recipe or coffee. */
export function advicePrompt(db: DB, input: ReturnType<typeof adviceInput>, vocab = loadBrewVocab().vocab, firstTrial?: AdviceChange, scale = adviceTrialScale(input), belowRating = DEFAULT_BREW_ADVICE.belowRating): string {
  const b = input.brew;
  const g = input.grinder;
  const range = g && input.method ? rangeFor(g, input.method) : null;
  const er = g ? effectiveRanges(g) : null;
  const steps = (parse(b.steps) ?? []) as { label: string; atSec?: number; targetWaterG?: number | null }[];
  const tl = parse(b.timeline) as Timeline | null;
  const bag = b.inventoryId ? (db.prepare("SELECT name, roaster, origin, processMethod, roastLevel, roastDate FROM inventory_items WHERE id=?").get(b.inventoryId) as any) : null;
  const days = bag?.roastDate ? Math.round((Date.parse(b.brewedAt) - Date.parse(bag.roastDate)) / 86_400_000) : null;
  const drinkers = db.prepare("SELECT u.name, d.rating, d.tasteTags, d.sliders, d.notes FROM brew_drinkers d JOIN users u ON u.id=d.userId WHERE d.brewId=?").all(b.id) as any[];
  const scales = (written: unknown) => {
    const answers = parseSliders(written);
    const words = vocab.sliders.filter((d) => !d.retired && answers[d.id] != null).map((d) => `${d.label}: ${stepWord(d, answers[d.id])}`);
    return words.length ? `; scale answers: ${words.join(", ")}` : "";
  };
  const grind = (d: number | null) => (d == null ? "not recorded" : fmtGrind(d, g) || String(d));
  const lines: string[] = [
    "You are an experienced specialty-coffee brewing coach. A home brewer logged the brew below and how it went.",
    "Suggest exactly one change to test next time and keep the other settings fixed. If nothing points to a problem, say so.",
    "Treat strength separately from extraction. Address channeling, dry spots or excess agitation before chasing a time or grinding finer. Use method-appropriate technique, and treat time as supporting evidence.",
    "For espresso strength, adjust yield at a fixed dose. For filter strength, change dose at fixed water or water at fixed dose, never both. Don't suggest hotter water for cold brew.",
    "For a pouring trial, choose either pour count or agitation. Give the new count or exactly which pour, swirl or stir to change. Keep grind, temperature and total amounts fixed unless that numeric setting is the trial. Consider the recorded technique before suggesting more agitation.",
    "Grind numbers are the grinder's own dial units. The method range is a starting point; the physical and operating limits constrain the trial. Temperatures are in °C and amounts in grams.",
    scale === 1 ? "This brew is close enough to fine-tune. Pick a small, measurable move for this grinder and brew." : "Pick a noticeable trial sized to the brew results, grinder and previous attempts. For mild symptoms or espresso, a smaller move may be appropriate.",
    "Treat an earlier brew that changed multiple settings as weak evidence. A higher rating on that brew doesn't isolate the effect of grind.",
    ...(firstTrial ? [`Brewlab's rules point to this direction: ${firstTrial.text}. Choose the amount using the brew results and any comparable attempts below.`] : []),
    ...(g && input.method && grindTrialMinimum(input, g, input.method, vocab, belowRating) > 0
      && firstTrial?.kind === "grind" && firstTrial.to != null && firstTrial.from != null
      ? [`If testing grind on this poorly rated brew, make a move at least as large as the rules trial (${grind(firstTrial.from)} to ${grind(firstTrial.to)}).`] : []),
    ...(input.programmed ? ["The brewer is a Fellow Aiden, which pours by itself: a bloom, then evenly spaced equal pulses. Nobody pours, stirs or swirls, so never suggest a hand technique. A technique trial may only change the number of pulses after the bloom (1 to 10): give the new number in `to`. Its temperature goes to 99 °C at most."] : []),
    ...(isBlade(g) ? ["The grinder is a blade grinder: a grind change has no number (to: null). Longer grinding is finer, shorter is coarser. It grinds unevenly, so pulsing and shaking it between pulses, or sifting out the dust, is a fair technique to suggest."] : []),
    ...(input.ground ? ["The coffee was bought ground, so its grind can't change: never suggest another grind. Test temperature, coffee, water or technique instead."] : []),
    ...(input.automatic ? ["The brewer is a drip machine that brews by itself once started. Nobody pours, blooms or swirls, so never suggest a pouring technique. Suggest a temperature only if one is recorded."] : []),
    ...(filtersWords(b.filters) ? ["Another coffee filter drains differently: an earlier brew with another one is weak evidence about the grind, even when only its time or taste changed."] : []),
    input.filterTrial ? `You may suggest a change of coffee filter (kind filter, to: null) only to this one, which the brewer owns: ${filtersWords(input.filterTrial.filters)}. ${input.filterTrial.why}`
      : "Never suggest another coffee filter: nothing in the brewer's own brews supports one.",
    "Write for the brewer, briefly and concretely.",
    "",
    "## The brew",
    `- Recipe: ${b.recipeName ?? "none"}; grind category: ${input.method ?? "unknown"}; brewer: ${b.brewerName ?? "unknown"}`,
    `- Coffee: ${input.doseG ?? "?"} g; water: ${input.waterG ?? "?"} g${input.doseG && input.waterG ? ` (1:${(input.waterG / input.doseG).toFixed(1)})` : ""}; water temperature: ${input.tempC != null ? `${input.tempC} °C` : "not recorded"}`,
    input.ground ? `- Grind: ${preGroundWords({ preGround: true, grindSize: b.grindSize })}` : `- Grinder: ${g?.name ?? b.grinderName ?? "unknown"}; ${isBlade(g) ? `a blade grinder, no dial; ground: ${bladeWords(b) ?? "not recorded"}` : `setting: ${grind(input.grindSetting)}`}${range ? `; the grinder's range for this category: ${grind(range.low)} to ${grind(range.high)}` : ""}${er?.min != null && er?.max != null ? `; the dial goes from ${grind(er.min)} to ${grind(er.max)}` : ""}${er ? `; ${er.direction === "finer-up" ? "higher numbers are finer" : "higher numbers are coarser"}` : ""}${er?.step ? `; it moves in steps of ${grind(er.step)}` : ""}${er?.safeMin != null || er?.safeMax != null ? `; stay ${[er?.safeMin != null ? `at or above ${grind(er.safeMin)}` : "", er?.safeMax != null ? `at or below ${grind(er.safeMax)}` : ""].filter(Boolean).join(" and ")}` : ""}${g ? `; trials are sized from burr contact, ${contactDial(g) != null ? `at ${grind(contactDial(g)!)}` : "assumed at 0 (not calibrated)"}` : ""}`,
    `- Water recipe: ${b.waterName ?? "not recorded"}; total time: ${b.totalTimeSec != null ? fmtSec(b.totalTimeSec) : "not recorded"}${b.targetSec != null ? `; target time ${fmtSec(b.targetSec)}${b.totalTimeSec != null ? ` (${targetWords(b.totalTimeSec, b.targetSec, input.targetMarginPct)})` : ""}` : ""}`,
    ...(basketWords(b.basket) ? [`- Basket: ${basketWords(b.basket)}${input.maxDoseG != null ? `; it takes at most about ${input.maxDoseG} g of coffee, so never suggest a bigger dose` : ""}`] : []),
    ...(prepWords(b.puckPrep) ? [`- Puck prep: ${prepWords(b.puckPrep)}`] : []),
    ...(filtersWords(b.filters) ? [`- Coffee filter: ${filtersWords(b.filters)}`] : []),
    ...(drinkWords(b) ? [`- Made into: ${drinkWords(b)}. The rating and tasting notes may be of the drink: milk softens bitterness and acidity and hides thinness, so judge the shot (grind, dose, yield, time, temperature) and don't suggest milk changes.`] : []),
    bag ? `- Bag: ${bag.name}${bag.roaster ? ` from ${bag.roaster}` : ""}${bag.origin ? `, ${bag.origin}` : ""}${bag.processMethod ? `, ${bag.processMethod}` : ""}${bag.roastLevel ? `, ${bag.roastLevel} roast` : ""}${days != null ? `, ${days} days off roast` : ""}` : `- Coffee: ${b.coffee ?? "not recorded"}`,
  ];
  if (steps.length) {
    lines.push("", "## Steps (water targets are scale readings, cumulative)");
    if (tl) for (const l of timelineLines(tl, steps)) lines.push(`- ${l}`);
    else steps.forEach((s) => lines.push(`- ${s.label}${s.targetWaterG != null ? ` to ${s.targetWaterG} g` : ""} at ${fmtSec(s.atSec ?? 0)}`));
  }
  lines.push("", "## How it went");
  if (b.brewerDrank === 0) lines.push(`- The brewer made it for the others and didn't drink it; process: ${parseTags(b.processTags).join(", ") || "—"}${b.notes ? `; notes: ${b.notes}` : ""}`);
  else lines.push(`- The brewer: rating ${b.rating ?? "none"}/5; tasted: ${parseTags(b.tasteTags).join(", ") || "—"}; process: ${parseTags(b.processTags).join(", ") || "—"}${scales(b.sliders)}${b.notes ? `; notes: ${b.notes}` : ""}`);
  for (const d of drinkers) lines.push(`- ${d.name} ${b.brewerDrank === 0 ? "drank" : "also drank"} it: rating ${d.rating ?? "none"}/5; tasted: ${parseTags(d.tasteTags).join(", ") || "—"}${scales(d.sliders)}${d.notes ? `; notes: ${d.notes}` : ""}`);
  if (b.guests) lines.push(`- ${b.guests === 1 ? "A guest" : `${b.guests} guests`} drank it too; no rating from them.`);
  // The last few brews of the same recipe (else the same bag), with what was suggested then.
  const key = b.recipeId != null ? ["recipeId", b.recipeId] : b.inventoryId != null ? ["inventoryId", b.inventoryId] : null;
  if (key) {
    const past = db.prepare(`SELECT b.*, s.advice, s.status FROM brews b LEFT JOIN brew_suggestions s ON s.brewId=b.id AND s.userId=b.userId
      WHERE b.userId=? AND b.${key[0]}=? AND b.inventoryId IS ? AND b.grinderId IS ? AND b.brewerId IS ? AND b.id<>? AND b.brewedAt<=?
      ORDER BY b.brewedAt DESC, b.id DESC LIMIT 5`).all(b.userId, key[1], b.inventoryId, b.grinderId, b.brewerId, b.id, b.brewedAt) as any[];
    if (past.length) {
      lines.push("", `## Earlier brews of the same ${key[0] === "recipeId" ? "recipe" : "coffee"} (newest first)`);
      const latest = asTrial(db, b);
      for (const p of past) {
        const a = parse(p.advice) as Advice | null;
        const earlier = asTrial(db, p);
        const changed = changedTrialFields(latest, earlier);
        const comparison = !sameFilters(latest.filters, earlier.filters) ? `another coffee filter (${filtersWords(earlier.filters)}), so its time says little about the grind` : !sameBasket(latest.basket, earlier.basket) ? `another basket (${basketWords(earlier.basket)}), so its grind and time say little here` : !samePrep(latest.puckPrep, earlier.puckPrep) ? `other puck prep (${prepWords(earlier.puckPrep)}), which changes how evenly and fast the shot runs` : !sameTrialSetup(latest, earlier) ? "a different setup"
          : !sameTrialPours(latest, earlier, changed.length === 1 && changed[0] === "water", changed.length === 1 && changed[0] === "temp", changed.length === 1 && changed[0] === "dose") ? "the pours differed"
          : changed.length > 1 ? `several variables differed: ${changed.join(", ")}`
          : changed.length === 1 ? `only the recorded ${changed[0]} differed` : "the recorded setup matched";
        lines.push(`- ${p.brewedAt.slice(0, 10)}: ${p.doseG} g / ${p.waterG} g, ${p.tempC ?? "?"} °C, grind ${p.preGround ? preGroundWords({ preGround: true, grindSize: p.grindSize }) : bladeWords(p) ?? grind(p.grindSetting == null ? null : Number(p.grindSetting))}, ${p.totalTimeSec != null ? fmtSec(p.totalTimeSec) : "time ?"}; rating ${p.rating ?? "none"}; tasted ${parseTags(p.tasteTags).join(", ") || "—"}; process ${parseTags(p.processTags).join(", ") || "—"}${scales(p.sliders)}; compared with this brew, ${comparison}${a?.changes?.length ? `; suggested then: ${a.changes.map((c) => c.text).join("; ")} (${p.status})` : ""}`);
      }
    }
  }
  lines.push("", `Diagnosis must be one of: ${[...LEANS, "good", "unclear"].join(", ")}.`);
  return lines.join("\n");
}

function grindTrialMinimum(input: AdviceInput, grinder: GrinderLike, method: Method, vocab: BrewVocab, belowRating: number): number {
  if (method === "espresso" || input.grindSetting == null || !input.ratings.length) return 0;
  const rating = input.ratings.reduce((sum, value) => sum + value, 0) / input.ratings.length;
  return rating < belowRating ? trialGrindMove(grinder, method, input.grindSetting, vocab.limits.grindTrialMinPct ?? 5) ?? 0 : 0;
}

/** Check the target against dial limits and keep the trial in the neighborhood of the last brew. */
function validGrindTrial(g: GrinderLike, m: Method, to: number): boolean {
  if (!canGrind(g, m)) return false;
  const ranges = effectiveRanges(g);
  const target = dialToValue(g, to);
  const min = Math.max(ranges?.min ?? -Infinity, ranges?.safeMin ?? -Infinity);
  const max = Math.min(ranges?.max ?? Infinity, ranges?.safeMax ?? Infinity);
  if (!(Number.isFinite(target) && target >= min && target <= max && !(ranges?.min === 0 && target <= 0))) return false;
  // A setting the dial can make as it is now (the step may have changed since the trial was suggested).
  const onDial = safeRecommendedDial(g, target);
  return onDial != null && Math.abs(dialToValue(g, onDial) - target) < 1e-6;
}

function credibleGrindTrial(g: GrinderLike, m: Method, from: number, to: number, vocab: BrewVocab): boolean {
  if (!validGrindTrial(g, m, to)) return false;
  const ranges = effectiveRanges(g);
  const current = dialToValue(g, from), target = dialToValue(g, to);
  const step = ranges?.step ?? 0.01;
  const maxPct = m === "espresso" ? vocab.limits.grindTrialMaxPct?.espresso ?? 10 : vocab.limits.grindTrialMaxPct?.other ?? 20;
  // Sized from burr contact like every other grind move (a dial that doesn't count from contact isn't capped by its numbering).
  return Math.abs(target - current) <= Math.max(step, grindMagnitude(g, from) * maxPct / 100) + 1e-9;
}

/** The model's answer made safe: numbers inside the grinder's dial and sensible limits, `from` filled in. */
export function checkAiAdvice(out: { diagnosis: string; headline: string; changes: { kind: AdviceChange["kind"]; to: number | null; text: string; why: string }[]; note: string | null },
  input: AdviceInput, vocab: BrewVocab, scale = adviceTrialScale(input), reference?: AdviceChange, belowRating = DEFAULT_BREW_ADVICE.belowRating): Advice {
  const changes: AdviceChange[] = [];
  const evidence = new Set(leansOf(input, vocab, belowRating).map(({ lean }) => lean));
  const needsMoreExtraction = evidence.has("under") || evidence.has("fast");
  const needsLessExtraction = evidence.has("over") || evidence.has("slow");
  const extractionDirection = needsMoreExtraction === needsLessExtraction ? 0 : needsMoreExtraction ? 1 : -1;
  const pairedRatio = (evidence.has("weak") && evidence.has("over")) || (evidence.has("strong") && evidence.has("under"));
  const diagnosis = [...LEANS, "good", "unclear"].includes(out.diagnosis as any) ? out.diagnosis : "unclear";
  const rule = (LEANS as readonly string[]).includes(diagnosis) ? vocab.leans[diagnosis as (typeof LEANS)[number]] : null;
  for (const given of out.changes) {
    const c = { ...given };
    if (changes.length >= vocab.limits.maxChanges || diagnosis === "good") break;
    if (reference?.kind === "technique" && c.kind !== "technique") continue;
    if (reference?.kind === "water" && input.method === "espresso" && c.kind !== "water") continue;
    // If one ratio change addresses both complaints, avoid trading one off against the other.
    if (pairedRatio && reference?.kind === "water" && c.kind !== "water") continue;
    let to = c.to;
    let from: number | null = null;
    if (c.kind === "filter") {
      // Only the one their own brews support, and only when this brew ran slow.
      if (input.filterTrial && evidence.has("slow")) changes.push({ ...input.filterTrial, why: input.filterTrial.why });
      continue;
    }
    if (c.kind === "grind") {
      if (input.ground) continue;
      // No dial to give a number for: longer or shorter, in the direction the brew's own answers call for.
      if (isBlade(input.grinder)) {
        const rule = reference?.kind === "grind" ? reference : null;
        if (rule) changes.push({ ...rule, why: c.why || rule.why });
        continue;
      }
      from = input.grindSetting;
      const g = input.grinder, m = input.method;
      if (to == null && from != null && g && m) continue;
      if (to != null && from != null && g && m && canGrind(g, m)) {
        const delta = dialToValue(g, to) - dialToValue(g, from);
        const direction = Math.sign(delta) * (effectiveRanges(g)?.direction === "finer-up" ? -1 : 1);
        const grindRule = rule?.changes.find((change) => change.kind === "grind");
        if (!direction || (grindRule && direction !== Math.sign(grindRule.percent))
          || (extractionDirection && direction === extractionDirection)) continue;
        if (!credibleGrindTrial(g, m, from, to, vocab)) continue;
        to = moveGrind(g, from, direction * Math.abs(delta))?.dial ?? null;
        if (to == null || Math.abs(dialToValue(g, to) - dialToValue(g, from)) + 1e-9 < grindTrialMinimum(input, g, m, vocab, belowRating)) continue;
      } else if (to != null) {
        continue;
      }
    } else if (c.kind === "temp") {
      if (input.method === "coldbrew") continue;
      from = input.tempC;
      if (to != null && from != null) {
        const direction = Math.sign(to - from);
        const tempRule = rule?.changes.find((change) => change.kind === "temp");
        if (!direction || (tempRule && direction !== Math.sign(tempRule.deltaC))
          || (extractionDirection && direction !== extractionDirection)) continue;
        const max = Math.abs(tempRule?.deltaC ?? 2) * scale;
        to = Math.round(Math.min(input.programmed ? 99 : vocab.limits.tempMaxC, Math.max(vocab.limits.tempMinC, from + direction * Math.min(max, Math.abs(to - from)))));
        if ((to - from) * direction <= 0) continue;
      } else if (to != null) continue;
    } else if (c.kind === "dose" || c.kind === "water") {
      if (c.kind === "dose" && input.method === "espresso" && (diagnosis === "weak" || diagnosis === "strong")) continue;
      from = c.kind === "dose" ? input.doseG : input.waterG;
      if (to != null && from != null && from > 0) {
        const direction = Math.sign(to - from);
        const ratioRule = c.kind === "dose" ? rule?.changes.find((change) => change.kind === "dose") : rule?.changes.find((change) => change.kind === "water");
        const strength = evidence.has("weak") ? "weak" : evidence.has("strong") ? "strong" : diagnosis;
        const required = strength === "weak" ? (c.kind === "dose" ? 1 : -1) : strength === "strong" ? (c.kind === "dose" ? -1 : 1) : 0;
        if (!direction || (required && direction !== required)) continue;
        if (extractionDirection && !evidence.has("weak") && !evidence.has("strong")
          && (input.method !== "espresso" || c.kind !== "water" || direction !== extractionDirection)) continue;
        const max = from * Math.abs(ratioRule?.percent ?? 6) * scale / 100;
        to = Math.round((from + direction * Math.min(max, Math.abs(to - from))) * 10) / 10;
        if (c.kind === "dose" && overBasket(input, to)) continue;
        if (input.aidenWater && input.doseG && input.waterG) {
          // One of its half-step ratios, by the coffee (its water has only so many amounts).
          const fits = aidenRatioTrial({ kind: c.kind, to }, input.doseG, input.waterG, basketOf(input.waterG, input.method), input.method === "coldbrew");
          if (!fits) continue;
          if (reference?.kind === c.kind && reference.from != null && reference.to != null && (to - from) * (reference.to - reference.from) <= 0) continue;
          changes.push({ kind: "dose", from: input.doseG, to: fits.to, text: doseChange(input, fits.to, c.why).text, why: c.why });
          continue;
        }
      } else if (to != null) continue;
    } else if (input.programmed) {
      // Only a number of pulses can be set in its program; anything done by hand is left out.
      const now = pulsesLogged(input.steps);
      if (to == null || now == null || !Number.isInteger(to) || to === now || to < 1 || to > AIDEN_LIMITS.pulses.max) continue;
      changes.push({ kind: "technique", from: null, to: null, pulses: to, text: pulsesText(now, to), why: c.why });
      continue;
    } else to = null;
    if (reference?.kind === c.kind && reference.from != null && reference.to != null && to != null && from != null
      && (to - from) * (reference.to - reference.from) <= 0) continue;
    if (to != null && from != null && Math.abs(to - from) < 1e-9) continue; // no change after all
    const ratio = to == null ? null
      : c.kind === "dose" && input.waterG != null ? ratioOf(to, input.waterG)
      : c.kind === "water" && input.doseG != null ? ratioOf(input.doseG, to) : null;
    const ratioText = ratio == null ? "" : ` for ${fmtRatio(ratio)}`;
    const text = to == null || from == null ? c.text
      : c.kind === "grind" ? `Grind ${(to > from) !== (effectiveRanges(input.grinder!)?.direction === "finer-up") ? "coarser" : "finer"}`
      : c.kind === "temp" ? `Use ${to > from ? "hotter" : "cooler"} water`
      : c.kind === "dose" ? `Use ${to > from ? "more" : "less"} coffee${ratioText} (same water)`
      : `Use ${to > from ? "more" : "less"} ${input.method === "espresso" ? "yield" : "water"}${ratioText} (same dose)`;
    changes.push({ kind: c.kind, from: to == null ? null : from, to, grinderId: c.kind === "grind" ? input.grinder?.id ?? null : undefined, text, why: c.why });
  }
  return { basis: "ai", diagnosis, headline: out.headline || "For next time", changes, note: out.note };
}

export const asTrial = (db: DB, b: any): TrialBrew => ({
  ...b, method: methodOf(db, b), brewerDrank: b.brewerDrank !== 0,
  grindSetting: numberOrNull(b.grindSetting), filters: readFilters(b.filters), basket: readBasket(b.basket), puckPrep: readPrep(b.puckPrep), steps: parse(b.steps), timeline: parse(b.timeline), sliders: parseSliders(b.sliders), processTags: parseTags(b.processTags),
});

export function bracketForBrew(db: DB, input: ReturnType<typeof adviceInput>, vocab: BrewVocab): Advice | null {
  const current = input.brew;
  const past = current.inventoryId == null ? [] : db.prepare(`SELECT * FROM brews
    WHERE userId=? AND inventoryId=? AND brewedAt<=? AND id<>?
    ORDER BY brewedAt DESC, id DESC LIMIT 12`).all(current.userId, current.inventoryId, current.brewedAt, current.id);
  return fitBracketToAiden(bracketAdvice(asTrial(db, current), past.map((b) => asTrial(db, b)), input.grinder, vocab), input);
}

export function suggestionRow(r: any): Suggestion | null {
  if (!r) return null;
  return { brewId: r.brewId, basis: r.basis, model: r.model ?? null, advice: parse(r.advice), status: r.status, appliedBrewId: r.appliedBrewId ?? null, createdAt: r.createdAt };
}
export const suggestionFor = (db: DB, brewId: number, uid: number) =>
  suggestionRow(db.prepare("SELECT * FROM brew_suggestions WHERE brewId=? AND userId=?").get(brewId, uid));

/** Recheck pending trials when the saved brew or grinder has changed. */
export function visibleSuggestionFor(db: DB, brewId: number, uid: number): Suggestion | null {
  const s = suggestionFor(db, brewId, uid);
  if (!s || s.appliedBrewId != null || !["new", "next"].includes(s.status)) return s;
  const brew = db.prepare("SELECT * FROM brews WHERE id=? AND userId=?").get(brewId, uid) as any;
  if (!brew) return null;
  const input = adviceInput(db, brew);
  const { grinder, method, grindSetting } = input;
  const { vocab } = loadBrewVocab();
  const { brewAdvice } = getSettings(db, uid);
  // Temperature, dose and water: only while the brew still has the value the trial starts from (an edit to it voids the trial).
  const startOf = { temp: brew.tempC, dose: brew.doseG, water: brew.waterG } as Record<string, number | null>;
  // A filter trial: while the brew still says the filter it started from, and the suggested one is still theirs (by its name now).
  const used = readFilters(brew.filters);
  const named = (c: AdviceChange): AdviceChange => c.kind !== "filter" || !c.filters ? c : { ...c, fromFilters: used, filters: c.filters.map((f) => ({ ...f, name: (f.id != null && visibleRow(db, uid, "filters", f.id)?.name) || f.name })) };
  const advice = { ...s.advice, changes: s.advice.changes.map(named) };
  const changes = advice.changes.filter((c, i) => c.kind === "filter" ? usedFilter(used, s.advice.changes[i].fromFilters) && (c.filters ?? []).every((f) => f.id != null && !!visibleRow(db, uid, "filters", f.id))
    : c.kind === "technique" || c.to == null || (c.kind !== "grind"
    ? c.from == null || (startOf[c.kind] != null && Math.abs(Number(startOf[c.kind]) - c.from) < 0.05) :
    (grinder && method && grindSetting != null && c.grinderId === grinder.id && c.from === grindSetting && validGrindTrial(grinder, method, c.to)
      && (s.basis !== "ai" || (credibleGrindTrial(grinder, method, grindSetting, c.to, vocab)
        && Math.abs(dialToValue(grinder, c.to) - dialToValue(grinder, grindSetting)) + 1e-9 >= grindTrialMinimum(input, grinder, method, vocab, brewAdvice.belowRating))))));
  return changes.length === advice.changes.length ? { ...s, advice } : {
    ...s, advice: { ...advice, changes, note: "This trial no longer fits the saved brew or grinder. Request a fresh suggestion." },
  };
}

/**
 * Make (or remake) the suggestion for one of your brews. `auto`: after logging — only when the
 * setting is on and, under "only when something's off", when something is. Runs inside `runAs`
 * (the request's), so the AI key is the person's own or the household's.
 */
export async function makeSuggestion(db: DB, brewId: number, uid: number, auto: boolean): Promise<Suggestion | null> {
  const brew = db.prepare("SELECT * FROM brews WHERE id=? AND userId=?").get(brewId, uid) as any;
  if (!brew) return null;
  const existing = suggestionFor(db, brewId, uid);
  if (existing?.appliedBrewId != null) return existing;
  const settings = getSettings(db, uid);
  const s = settings.brewAdvice;
  const { vocab } = loadBrewVocab();
  const input = adviceInput(db, brew);
  if (auto && (!s.enabled || (s.when === "off" && !somethingOff(input, vocab, s)))) return null;
  const bracket = bracketForBrew(db, input, vocab);
  const scale = adviceTrialScale(input, s.belowRating);
  const rules = bracket ?? adviseFromRules(input, vocab, s.belowRating, scale);
  let advice = rules;
  let model: string | null = null;
  if (!bracket && rules.diagnosis !== "good" && s.useAi && llmEnabled() && process.env.DEMO !== "1") {
    try {
      const result = checkAiAdvice(await adviseBrew(advicePrompt(db, input, vocab, rules.changes[0], scale, s.belowRating)), input, vocab, scale, rules.changes[0], s.belowRating);
      if (result.changes.length || !rules.changes.length) { advice = result; model = llmModel(); }
    } catch (e: any) {
      advice = { ...rules, note: `The AI couldn't answer (${String(e?.message ?? e).slice(0, 160)}), so these are rules of thumb.` };
    }
  }
  db.prepare(`INSERT INTO brew_suggestions (brewId, userId, basis, model, advice, status, createdAt) VALUES (?, ?, ?, ?, ?, 'new', ?)
    ON CONFLICT(brewId, userId) DO UPDATE SET basis=excluded.basis, model=excluded.model, advice=excluded.advice, status='new', appliedBrewId=NULL, createdAt=excluded.createdAt
      WHERE brew_suggestions.appliedBrewId IS NULL`)
    .run(brewId, uid, advice.basis, model, JSON.stringify(advice), nowIso());
  return suggestionFor(db, brewId, uid);
}

/**
 * The suggestion waiting for your next brew of this recipe: from your latest brew of it, still
 * new or marked "use next time" (once you brew it again, it's been used or passed over).
 */
export function pendingFor(db: DB, uid: number, recipeId: number): (Suggestion & { brew: { brewedAt: string; inventoryId: number | null; coffee: string | null; grinderId: string | null } }) | null {
  const last = db.prepare("SELECT id, brewedAt, inventoryId, coffee, grinderId FROM brews WHERE userId=? AND recipeId=? ORDER BY brewedAt DESC, id DESC LIMIT 1").get(uid, recipeId) as any;
  if (!last) return null;
  const s = visibleSuggestionFor(db, last.id, uid);
  if (!s || !["new", "next"].includes(s.status) || !s.advice?.changes?.length) return null;
  return { ...s, brew: { brewedAt: last.brewedAt, inventoryId: last.inventoryId, coffee: last.coffee, grinderId: last.grinderId } };
}
