// Brew improvement suggestions ("For next time"): made for the brewer after a brew, from how it
// tasted (everyone who drank it) and how it went (the brewer), with the rules of thumb in
// catalog/brew-vocab.json or, when the person uses AI, the AI provider. Saved in brew_suggestions.
import { targetWords } from "../shared/target.js";
import type { DB } from "./db.js";
import { nowIso } from "./db.js";
import { getSettings } from "./settings.js";
import { loadBrewVocab } from "./catalog.js";
import { parseTags, parseSliders } from "./bags.js";
import { adviseBrew, llmEnabled, llmModel } from "./llm.js";
import { adviseFromRules, somethingOff, LEANS, type Advice, type AdviceChange, type AdviceInput } from "../shared/suggest.js";
import { timelineLines, type Timeline } from "../shared/timeline.js";
import { dialToValue, safeRecommendedDial, effectiveRanges, rangeFor, fmtGrind, METHODS, type GrinderLike, type Method } from "../shared/grind.js";

export interface Suggestion { brewId: number; basis: "rules" | "ai"; model: string | null; advice: Advice; status: string; appliedBrewId: number | null; createdAt: string }

const parse = (v: unknown) => { try { return JSON.parse(String(v)); } catch { return null; } };

/** The grinder a brew used, as the grind maths needs it. */
function grinderOf(db: DB, id: string | null): GrinderLike | null {
  if (!id) return null;
  const g = db.prepare("SELECT id, name, units, grindRanges FROM gear_items WHERE id=?").get(id) as any;
  return g ? { id: g.id, name: g.name, units: g.units, grindRanges: parse(g.grindRanges) } : null;
}

/** The method a brew's grind sits in: the brew's own, else its brewer's default, else its recipe's. */
function methodOf(db: DB, b: any): Method | null {
  const m = b.method ?? (b.brewerId ? (db.prepare("SELECT defaultMethod FROM gear_items WHERE id=?").get(b.brewerId) as any)?.defaultMethod : null)
    ?? (b.recipeId ? (db.prepare("SELECT method FROM recipes WHERE id=?").get(b.recipeId) as any)?.method : null);
  return METHODS.includes(m) ? m : null;
}

/** Everything a suggestion is made from: the brew, the brewer's process tags, everyone's taste tags and ratings. */
export function adviceInput(db: DB, brew: any): AdviceInput & { brew: any } {
  const others = db.prepare("SELECT rating, tasteTags, sliders FROM brew_drinkers WHERE brewId=?").all(brew.id) as { rating: number | null; tasteTags: string; sliders: string }[];
  const n = (x: unknown) => (x == null || x === "" ? null : Number(x));
  return {
    brew,
    ratings: [brew.rating, ...others.map((o) => o.rating)].filter((r): r is number => r != null),
    tasteTags: [...parseTags(brew.tasteTags), ...others.flatMap((o) => parseTags(o.tasteTags))],
    processTags: parseTags(brew.processTags),
    sliders: [parseSliders(brew.sliders), ...others.map((o) => parseSliders(o.sliders))],
    doseG: n(brew.doseG), waterG: n(brew.waterG), tempC: n(brew.tempC), grindSetting: n(brew.grindSetting),
    method: methodOf(db, brew), grinder: grinderOf(db, brew.grinderId),
    totalTimeSec: n(brew.totalTimeSec), targetSec: n(brew.targetSec), targetMarginPct: getSettings(db, brew.userId).targetMarginPct,
  };
}

const fmtSec = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

/** The prompt: this brew in full, everyone's notes, and the last few brews of the same recipe or coffee. */
export function advicePrompt(db: DB, input: ReturnType<typeof adviceInput>): string {
  const b = input.brew;
  const g = input.grinder;
  const range = g && input.method ? rangeFor(g, input.method) : null;
  const er = g ? effectiveRanges(g) : null;
  const steps = (parse(b.steps) ?? []) as { label: string; atSec?: number; targetWaterG?: number | null }[];
  const tl = parse(b.timeline) as Timeline | null;
  const bag = b.inventoryId ? (db.prepare("SELECT name, roaster, origin, processMethod, roastLevel, roastDate FROM inventory_items WHERE id=?").get(b.inventoryId) as any) : null;
  const days = bag?.roastDate ? Math.round((Date.parse(b.brewedAt) - Date.parse(bag.roastDate)) / 86_400_000) : null;
  const drinkers = db.prepare("SELECT u.name, d.rating, d.tasteTags, d.notes FROM brew_drinkers d JOIN users u ON u.id=d.userId WHERE d.brewId=?").all(b.id) as any[];
  const grind = (d: number | null) => (d == null ? "not recorded" : fmtGrind(d, g) || String(d));
  const lines: string[] = [
    "You are an experienced specialty-coffee brewing coach. A home brewer logged the brew below and how it went.",
    "Suggest what to change NEXT time to make it taste better. Change one or two things at most (one at a time is best);",
    "prefer the change most likely to fix what they noted. If nothing points to a problem, say so (diagnosis \"good\", no changes).",
    "Grind numbers are the grinder's own dial units; stay inside its range and move in small steps. Temperatures in °C, amounts in grams.",
    "Write for the brewer, briefly and concretely.",
    "",
    "## The brew",
    `- Recipe: ${b.recipeName ?? "none"}; grind category: ${input.method ?? "unknown"}; brewer: ${b.brewerName ?? "unknown"}`,
    `- Coffee: ${input.doseG ?? "?"} g; water: ${input.waterG ?? "?"} g${input.doseG && input.waterG ? ` (1:${(input.waterG / input.doseG).toFixed(1)})` : ""}; water temperature: ${input.tempC != null ? `${input.tempC} °C` : "not recorded"}`,
    `- Grinder: ${g?.name ?? b.grinderName ?? "unknown"}; setting: ${grind(input.grindSetting)}${range ? `; the grinder's range for this category: ${grind(range.low)} to ${grind(range.high)}` : ""}${er?.min != null && er?.max != null ? `; the dial goes from ${grind(er.min)} to ${grind(er.max)}` : ""}`,
    `- Water recipe: ${b.waterName ?? "not recorded"}; total time: ${b.totalTimeSec != null ? fmtSec(b.totalTimeSec) : "not recorded"}${b.targetSec != null ? `; target time ${fmtSec(b.targetSec)}${b.totalTimeSec != null ? ` (${targetWords(b.totalTimeSec, b.targetSec, input.targetMarginPct)})` : ""}` : ""}`,
    bag ? `- Bag: ${bag.name}${bag.roaster ? ` from ${bag.roaster}` : ""}${bag.origin ? `, ${bag.origin}` : ""}${bag.processMethod ? `, ${bag.processMethod}` : ""}${bag.roastLevel ? `, ${bag.roastLevel} roast` : ""}${days != null ? `, ${days} days off roast` : ""}` : `- Coffee: ${b.coffee ?? "not recorded"}`,
  ];
  if (steps.length) {
    lines.push("", "## Steps (water targets are scale readings, cumulative)");
    if (tl) for (const l of timelineLines(tl, steps)) lines.push(`- ${l}`);
    else steps.forEach((s) => lines.push(`- ${s.label}${s.targetWaterG != null ? ` to ${s.targetWaterG} g` : ""} at ${fmtSec(s.atSec ?? 0)}`));
  }
  lines.push("", "## How it went");
  if (b.brewerDrank === 0) lines.push(`- The brewer made it for the others and didn't drink it; process: ${parseTags(b.processTags).join(", ") || "—"}${b.notes ? `; notes: ${b.notes}` : ""}`);
  else lines.push(`- The brewer: rating ${b.rating ?? "none"}/5; tasted: ${parseTags(b.tasteTags).join(", ") || "—"}; process: ${parseTags(b.processTags).join(", ") || "—"}${b.notes ? `; notes: ${b.notes}` : ""}`);
  for (const d of drinkers) lines.push(`- ${d.name} ${b.brewerDrank === 0 ? "drank" : "also drank"} it: rating ${d.rating ?? "none"}/5; tasted: ${parseTags(d.tasteTags).join(", ") || "—"}${d.notes ? `; notes: ${d.notes}` : ""}`);
  // The last few brews of the same recipe (else the same bag), with what was suggested then.
  const key = b.recipeId != null ? ["recipeId", b.recipeId] : b.inventoryId != null ? ["inventoryId", b.inventoryId] : null;
  if (key) {
    const past = db.prepare(`SELECT b.*, s.advice, s.status FROM brews b LEFT JOIN brew_suggestions s ON s.brewId=b.id AND s.userId=b.userId
      WHERE b.userId=? AND b.${key[0]}=? AND b.id<>? AND b.brewedAt<=? ORDER BY b.brewedAt DESC LIMIT 5`).all(b.userId, key[1], b.id, b.brewedAt) as any[];
    if (past.length) {
      lines.push("", `## Earlier brews of the same ${key[0] === "recipeId" ? "recipe" : "coffee"} (newest first)`);
      for (const p of past) {
        const a = parse(p.advice) as Advice | null;
        lines.push(`- ${p.brewedAt.slice(0, 10)}: ${p.doseG} g / ${p.waterG} g, ${p.tempC ?? "?"} °C, grind ${grind(p.grindSetting == null ? null : Number(p.grindSetting))}, ${p.totalTimeSec != null ? fmtSec(p.totalTimeSec) : "time ?"}; rating ${p.rating ?? "none"}; tasted ${parseTags(p.tasteTags).join(", ") || "—"}; process ${parseTags(p.processTags).join(", ") || "—"}${a?.changes?.length ? `; suggested then: ${a.changes.map((c) => c.text).join("; ")} (${p.status})` : ""}`);
      }
    }
  }
  lines.push("", `Diagnosis must be one of: ${[...LEANS, "good", "unclear"].join(", ")}.`);
  return lines.join("\n");
}

/** The model's answer made safe: numbers inside the grinder's range and sensible limits, `from` filled in. */
export function checkAiAdvice(out: { diagnosis: string; headline: string; changes: { kind: AdviceChange["kind"]; to: number | null; text: string; why: string }[]; note: string | null }, input: AdviceInput, maxChanges: number): Advice {
  const changes: AdviceChange[] = [];
  for (const c of out.changes.slice(0, maxChanges + 1)) {
    let to = c.to;
    let from: number | null = null;
    if (c.kind === "grind") {
      from = input.grindSetting;
      if (to != null && input.grinder) {
        to = safeRecommendedDial(input.grinder, dialToValue(input.grinder, to));
      }
      if (from == null || !input.grinder) to = null;
    } else if (c.kind === "temp") {
      from = input.tempC;
      if (to != null) to = Math.min(100, Math.max(70, Math.round(to)));
      if (from == null) to = null;
    } else if (c.kind === "dose" || c.kind === "water") {
      from = c.kind === "dose" ? input.doseG : input.waterG;
      if (to != null && from != null && (to < from / 2 || to > from * 2)) to = null; // not a small change: keep the words only
      if (to != null) to = Math.round(to * 10) / 10;
      if (from == null) to = null;
    } else to = null;
    if (to != null && from != null && Math.abs(to - from) < 1e-9) continue; // no change after all
    changes.push({ kind: c.kind, from: to == null ? null : from, to, grinderId: c.kind === "grind" ? input.grinder?.id ?? null : undefined, text: c.text, why: c.why });
  }
  const diagnosis = [...LEANS, "good", "unclear"].includes(out.diagnosis as any) ? out.diagnosis : "unclear";
  return { basis: "ai", diagnosis, headline: out.headline || "For next time", changes, note: out.note };
}

export function suggestionRow(r: any): Suggestion | null {
  if (!r) return null;
  return { brewId: r.brewId, basis: r.basis, model: r.model ?? null, advice: parse(r.advice), status: r.status, appliedBrewId: r.appliedBrewId ?? null, createdAt: r.createdAt };
}
export const suggestionFor = (db: DB, brewId: number, uid: number) =>
  suggestionRow(db.prepare("SELECT * FROM brew_suggestions WHERE brewId=? AND userId=?").get(brewId, uid));

/**
 * Make (or remake) the suggestion for one of your brews. `auto`: after logging — only when the
 * setting is on and, under "only when something's off", when something is. Runs inside `runAs`
 * (the request's), so the AI key is the person's own or the household's.
 */
export async function makeSuggestion(db: DB, brewId: number, uid: number, auto: boolean): Promise<Suggestion | null> {
  const brew = db.prepare("SELECT * FROM brews WHERE id=? AND userId=?").get(brewId, uid) as any;
  if (!brew) return null;
  const s = getSettings(db, uid).brewAdvice;
  const { vocab } = loadBrewVocab();
  const input = adviceInput(db, brew);
  if (auto && (!s.enabled || (s.when === "off" && !somethingOff(input, vocab, s)))) return null;
  let advice: Advice;
  let model: string | null = null;
  if (s.useAi && llmEnabled() && process.env.DEMO !== "1") {
    try {
      advice = checkAiAdvice(await adviseBrew(advicePrompt(db, input)), input, vocab.limits.maxChanges);
      model = llmModel();
    } catch (e: any) {
      advice = { ...adviseFromRules(input, vocab, s.belowRating), note: `The AI couldn't answer (${String(e?.message ?? e).slice(0, 160)}), so these are rules of thumb.` };
    }
  } else advice = adviseFromRules(input, vocab, s.belowRating);
  db.prepare(`INSERT INTO brew_suggestions (brewId, userId, basis, model, advice, status, createdAt) VALUES (?, ?, ?, ?, ?, 'new', ?)
    ON CONFLICT(brewId, userId) DO UPDATE SET basis=excluded.basis, model=excluded.model, advice=excluded.advice, status='new', appliedBrewId=NULL, createdAt=excluded.createdAt`)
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
  const s = suggestionFor(db, last.id, uid);
  if (!s || !["new", "next"].includes(s.status) || !s.advice?.changes?.length) return null;
  return { ...s, brew: { brewedAt: last.brewedAt, inventoryId: last.inventoryId, coffee: last.coffee, grinderId: last.grinderId } };
}
