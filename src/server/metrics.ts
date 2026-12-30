// Prometheus metrics (GET /metrics, text exposition format 0.0.4) for Grafana and friends.
// Off by default: Settings → Your data → Prometheus metrics (settings.metrics). Computed from the
// database on every scrape — a personal instance is small, so there's no caching or registry.
//
// Brew totals are counters (they only drop if you delete brews). Per-dimension metrics reuse the
// brew log's facets (src/shared/brewfilter.ts), so "roaster", "origin" … mean the same everywhere.
// Per-bag gauges cover bags not finished yet, so label sets stay bounded. Nothing here leaves the
// instance unless you point a scraper at it.
import { ROASTER_NOTE_INTENSITY, roasterNoteAverage, type RoasterNoteScore } from "../shared/roaster-notes.js";
import { bagVarieties, blendOrSingle, elevationBandsOf, originsOf, processesOf, speciesOf } from "../shared/composition.js";
import fs from "node:fs";
import type express from "express";
import { type DB, DB_PATH, deriveStatus } from "./db.js";
import { getSettings, householdSettings } from "./settings.js";
import { listBackups } from "./backup.js";
import { loadVocab, loadBrewVocab } from "./catalog.js";
import { llmConfig } from "./llm.js";
import { decorateBrews, inventoryRow } from "./routes-brew.js";
import { filterRow } from "./routes-filters.js";
import { VERSION } from "./about.js";
import { BREW_FACETS, withBags, type FilterBag, type FilterBrew } from "../shared/brewfilter.js";
import { restState } from "../shared/stash.js";
import { bagStats, effectiveWindow } from "../shared/coffee.js";
import { stepWord } from "../shared/suggest.js";
import { brewDate, filterSpendEvents, gearSpendEvents, spendEvents } from "../shared/insights.js";
import { againstTarget } from "../shared/target.js";
import { prepToolNames } from "../shared/puckprep.js";
import { careItems } from "./routes-care.js";
import { caffeineShareMg } from "../shared/caffeine.js";

type Labels = Record<string, string | number | null | undefined>;
interface Family { name: string; help: string; type: "gauge" | "counter"; samples: { labels: Labels; value: number }[] }

const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
const fmtNum = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : n > 0 ? "+Inf" : n < 0 ? "-Inf" : "NaN");
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
const NONE = "none";

/** Prometheus text format: HELP and TYPE per family, then one line per sample. */
export function render(families: Family[]): string {
  const out: string[] = [];
  for (const f of families) {
    out.push(`# HELP ${f.name} ${f.help.replace(/\\/g, "\\\\").replace(/\n/g, "\\n")}`, `# TYPE ${f.name} ${f.type}`);
    for (const s of f.samples) {
      const ls = Object.entries(s.labels).map(([k, v]) => `${k}="${esc(v == null || v === "" ? NONE : String(v))}"`);
      out.push(`${f.name}${ls.length ? `{${ls.join(",")}}` : ""} ${fmtNum(s.value)}`);
    }
  }
  return out.join("\n") + "\n";
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + "T12:00:00") - Date.parse(from + "T12:00:00")) / 86_400_000);
const ts = (iso: string | null | undefined) => (iso ? Date.parse(iso) / 1000 : NaN);

export function collect(db: DB, now = new Date()): Family[] {
  const fams: Family[] = [];
  const add = (name: string, help: string, type: Family["type"], samples: Family["samples"]) => fams.push({ name: `brewlab_${name}`, help, type, samples });
  const one = (name: string, help: string, value: number, type: Family["type"] = "gauge") => add(name, help, type, [{ labels: {}, value }]);
  const settings = getSettings(db, 1); // the admin's (e.g. rest windows)
  const today = localDay(now);

  add("info", "Brewlab is running; the version is a label.", "gauge", [{ labels: { version: VERSION }, value: 1 }]);

  /* ---------------- brews ---------------- */
  const brews = db.prepare("SELECT * FROM brews ORDER BY brewedAt").all() as (FilterBrew & { id: number; totalTimeSec: number | null; tempC: number | null })[];
  // A brew shared with others carries the household's rating: the average of everyone who rated
  // it (the brewer and the others who drank it), to the half star — like a bag's rating.
  const theirs = new Map<number, number[]>();
  for (const d of db.prepare("SELECT brewId, rating FROM brew_drinkers WHERE rating IS NOT NULL").all() as { brewId: number; rating: number }[])
    theirs.set(d.brewId, [...(theirs.get(d.brewId) ?? []), d.rating]);
  for (const b of brews) {
    const rs = [...(b.rating != null ? [b.rating] : []), ...(theirs.get(b.id) ?? [])];
    b.rating = rs.length ? Math.round((rs.reduce((a, x) => a + x, 0) / rs.length) * 2) / 2 : null;
  }
  const bagRows = (db.prepare("SELECT * FROM inventory_items").all() as any[]).map((r) => inventoryRow(db, r));
  const bagMap = new Map<number, FilterBag>(bagRows.map((b) => [b.id, b]));
  const brewerMethod = new Map((db.prepare("SELECT id, defaultMethod FROM gear_items").all() as { id: string; defaultMethod: string | null }[]).map((g) => [g.id, g.defaultMethod]));
  const items = withBags(brews, bagMap, (b) => b.method ?? brewerMethod.get((b as { brewerId?: string | null }).brewerId ?? "") ?? null);
  const grams = (list: FilterBrew[]) => list.reduce((a, b) => a + (b.doseG ?? 0), 0);
  const rated = brews.filter((b) => b.rating != null);

  one("brews_total", "Brews logged.", brews.length, "counter");
  one("coffee_used_grams_total", "Coffee brewed, in grams (sum of doses).", grams(brews), "counter");
  one("water_used_grams_total", "Water brewed with, in grams.", brews.reduce((a, b) => a + (b.waterG ?? 0), 0), "counter");
  one("brews_rated_total", "Brews with a rating.", rated.length, "counter");
  one("brew_rating_average", "Average brew rating (1–5) over every rated brew.", rated.length ? rated.reduce((a, b) => a + b.rating!, 0) / rated.length : NaN);
  const ratios = brews.filter((b) => b.doseG && b.waterG).map((b) => b.waterG! / b.doseG!);
  one("brew_ratio_average", "Average water-to-coffee ratio (16 means 1:16).", ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : NaN);
  add("brews_by_rating_total", "Brews by rating in half stars (\"none\" = not rated).", "counter",
    ["0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4", "4.5", "5", NONE].map((r) => ({ labels: { rating: r }, value: brews.filter((b) => (b.rating == null ? NONE : String(b.rating)) === r).length })));

  // Windows by local day (TZ), so a dashboard has today / this week without needing history.
  const windows: [string, number][] = [["today", 1], ["7d", 7], ["30d", 30], ["90d", 90], ["365d", 365]];
  const since = (days: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1 - days); return d; };
  const inWindow = (days: number) => brews.filter((b) => new Date(b.brewedAt) >= since(days));
  add("brews_window", "Brews in the last N local days (today = since midnight).", "gauge", windows.map(([w, d]) => ({ labels: { window: w }, value: inWindow(d).length })));
  add("coffee_used_window_grams", "Coffee brewed in the last N local days, in grams.", "gauge", windows.map(([w, d]) => ({ labels: { window: w }, value: grams(inWindow(d)) })));

  // Account IDs give scrapers a stable dimension without exporting names. The household counts each full brew once.
  const caffeine = new Map<string, Map<string, number>>([["household", new Map()]]);
  for (const { id } of db.prepare("SELECT id FROM users ORDER BY id").all() as { id: number }[]) caffeine.set(String(id), new Map());
  const addCaffeine = (person: string, day: string, mg: number) => {
    const intake = caffeine.get(person);
    if (intake) intake.set(day, (intake.get(day) ?? 0) + mg);
  };
  for (const b of decorateBrews(db, brews, 1, true)) {
    const date = brewDate(b.brewedAt);
    if (b.caffeineMg == null || !Number.isFinite(date.getTime()) || localDay(date) > today) continue;
    const day = localDay(date);
    addCaffeine("household", day, caffeineShareMg(b));
    const drinkers = (b.drinkers as { id: number; drank?: boolean; drankShare: number }[]).filter((d) => d.drank !== false);
    for (const drinker of drinkers) addCaffeine(String(drinker.id), day, b.caffeineMg * drinker.drankShare);
  }
  // Drinks nobody brewed here: in the totals, and on their own (never their names: free text).
  const notBrewed = new Map([...caffeine.keys()].map((id) => [id, new Map<string, number>()] as const));
  for (const c of db.prepare("SELECT userId, mg, drankAt FROM caffeine_drinks").all() as { userId: number; mg: number; drankAt: string }[]) {
    const day = localDay(new Date(c.drankAt));
    if (day > today) continue;
    for (const person of ["household", String(c.userId)]) {
      addCaffeine(person, day, c.mg);
      const own = notBrewed.get(person);
      own?.set(day, (own.get(day) ?? 0) + c.mg);
    }
  }
  const oldestCaffeineDay = localDay(since(400));
  const dailyCaffeine: Family["samples"] = [], caffeineWindows: Family["samples"] = [], caffeineAverages: Family["samples"] = [];
  for (const [person_id, intake] of caffeine) {
    // Averages start at the first cup ever logged, as in Insights.
    const began = [...intake].filter(([, mg]) => mg > 0).map(([day]) => day).sort()[0];
    const loggedDays = began ? Math.round((Date.parse(today) - Date.parse(began)) / 86_400_000) + 1 : Infinity;
    // Include today's point even before the first cup.
    if (!intake.has(today)) intake.set(today, 0);
    for (const [day, value] of [...intake].sort(([a], [b]) => a.localeCompare(b))) {
      if (day >= oldestCaffeineDay) dailyCaffeine.push({ labels: { person_id, day }, value });
    }
    for (const [window, days] of windows) {
      const first = localDay(since(days));
      const value = [...intake].reduce((sum, [day, mg]) => sum + (day >= first ? mg : 0), 0);
      caffeineWindows.push({ labels: { person_id, window }, value });
      caffeineAverages.push({ labels: { person_id, window }, value: value / Math.max(1, Math.min(days, loggedDays)) });
    }
  }
  add("caffeine_estimated_by_day_milligrams", "Estimated caffeine on logged days in the last 400 local days, by account ID or household.", "gauge", dailyCaffeine);
  add("caffeine_estimated_window_milligrams", "Estimated caffeine from logged coffee and drinks entered by hand in the selected local-day window, by how much each person drank (an even share unless they said).", "gauge", caffeineWindows);
  add("caffeine_not_brewed_by_day_milligrams", "The part of a day's caffeine from drinks not brewed here (entered by hand), last 400 local days, by account ID or household.", "gauge",
    [...notBrewed].flatMap(([person_id, own]) => [...own].filter(([day]) => day >= oldestCaffeineDay).sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ labels: { person_id, day }, value }))));
  add("caffeine_not_brewed_window_milligrams", "Caffeine from drinks not brewed here in the selected local-day window.", "gauge",
    [...notBrewed].flatMap(([person_id, own]) => windows.map(([window, days]) => ({ labels: { person_id, window }, value: [...own].reduce((sum, [day, mg]) => sum + (day >= localDay(since(days)) ? mg : 0), 0) }))));
  add("caffeine_daily_average_window_milligrams", "Estimated caffeine per calendar day in the selected window, including days without a cup, from the first cup logged.", "gauge", caffeineAverages);
  add("caffeine_daily_limit_milligrams", "Configured personal daily caffeine limit by account ID.", "gauge", [...caffeine.keys()]
    .filter((id) => id !== "household").map((person_id) => ({ labels: { person_id }, value: (person_id === "1" ? settings : getSettings(db, Number(person_id))).dailyCaffeineLimitMg })));

  const days = new Set(brews.map((b) => localDay(new Date(b.brewedAt))));
  let streak = 0;
  for (const d = new Date(now); ; d.setDate(d.getDate() - 1)) {
    const k = localDay(d);
    if (days.has(k)) streak++;
    else if (k !== today) break; // nothing yet today: the streak runs to yesterday
  }
  one("brewing_streak_days", "Consecutive days with a brew, up to today (or yesterday, if nothing yet today).", streak);

  const last = brews.at(-1);
  one("first_brew_timestamp_seconds", "When the first brew was logged (Unix time).", ts(brews[0]?.brewedAt));
  one("last_brew_timestamp_seconds", "When the latest brew was logged (Unix time).", ts(last?.brewedAt));
  one("last_brew_dose_grams", "Dose of the latest brew.", last?.doseG ?? NaN);
  one("last_brew_water_grams", "Water of the latest brew.", last?.waterG ?? NaN);
  one("last_brew_rating", "Rating of the latest brew (NaN if not rated).", last?.rating ?? NaN);
  one("last_brew_temperature_celsius", "Water temperature of the latest brew.", last?.tempC ?? NaN);
  one("last_brew_duration_seconds", "Total time of the latest brew.", last?.totalTimeSec ?? NaN);

  // Coffee used without a brew (Use coffee): Insights' "Coffee used" is brews plus these.
  const uses = db.prepare("SELECT inventoryId, grams, usedAt FROM coffee_uses ORDER BY usedAt").all() as { inventoryId: number | null; grams: number; usedAt: string }[];
  const useGrams = uses.reduce((a, u) => a + u.grams, 0);
  one("coffee_uses_total", "Times coffee was used without logging a brew (Use coffee).", uses.length, "counter");
  one("coffee_used_without_brew_grams_total", "Coffee used without logging a brew (Use coffee), in grams.", useGrams, "counter");
  one("coffee_used_all_grams_total", "Coffee used: brews plus Use coffee, in grams (Insights' Coffee used).", grams(brews) + useGrams, "counter");
  const useMonths = new Map<string, number>();
  for (const u of uses) { const k = localDay(new Date(u.usedAt)).slice(0, 7); useMonths.set(k, (useMonths.get(k) ?? 0) + u.grams); }
  add("coffee_used_without_brew_by_month_grams_total", "Coffee used without a brew per calendar month (local time), in grams.", "counter",
    [...useMonths].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ labels: { month: k }, value: v })));

  const parseScores = (j: unknown): RoasterNoteScore[] => { try { const o = typeof j === "string" ? JSON.parse(j) : j; return Array.isArray(o) ? o.filter((x) => x && typeof x.score === "number") : []; } catch { return []; } };
  // Scales (How it brewed / Flavour): every answer, the brewer's and each other drinker's. Bounded: scales × 5 stops.
  const scaleDefs = loadBrewVocab().vocab.sliders;
  const parse = (j: unknown): Record<string, number> => { try { const o = typeof j === "string" ? JSON.parse(j) : j; return o && typeof o === "object" ? o as Record<string, number> : {}; } catch { return {}; } };
  const answers: { sliders: Record<string, number>; rating: number | null }[] = brews.map((b: any) => ({ sliders: parse(b.sliders), rating: b.rating }));
  for (const d of db.prepare("SELECT d.sliders, b.rating FROM brew_drinkers d JOIN brews b ON b.id=d.brewId WHERE d.sliders IS NOT NULL").all() as { sliders: string; rating: number | null }[])
    answers.push({ sliders: parse(d.sliders), rating: d.rating });
  const stopRows: Family["samples"] = [], avgRows: Family["samples"] = [], rateRows: Family["samples"] = [];
  for (const def of scaleDefs) {
    const got = answers.filter((x) => typeof x.sliders[def.id] === "number");
    if (!got.length) continue;
    const labels = { scale: def.id, scale_label: def.label, ...(def.retired ? { retired: "1" } : {}) };
    avgRows.push({ labels, value: got.reduce((a, x) => a + x.sliders[def.id], 0) / got.length });
    for (const stop of [1, 2, 3, 4, 5]) {
      const at = got.filter((x) => x.sliders[def.id] === stop), ratedAt = at.filter((x) => x.rating != null);
      stopRows.push({ labels: { ...labels, stop: String(stop), word: stepWord(def, stop) }, value: at.length });
      if (ratedAt.length) rateRows.push({ labels: { ...labels, stop: String(stop), word: stepWord(def, stop) }, value: ratedAt.reduce((a, x) => a + x.rating!, 0) / ratedAt.length });
    }
  }
  one("brews_with_scales_total", "Brews with at least one scale answered (How it brewed / Flavour).", brews.filter((b: any) => Object.keys(parse(b.sliders)).length).length, "counter");
  add("brew_scale_answers_total", "Scale answers by scale and stop (1–5, 3 = the middle), the brewer's and other drinkers'.", "counter", stopRows);
  add("brew_scale_average", "Average stop on each scale (1–5, 3 = the middle).", "gauge", avgRows);
  add("brew_rating_average_by_scale_stop", "Average brew rating of the cups at each stop of each scale (rated cups).", "gauge", rateRows);

  // Roaster's tasting notes as tasted: one combined scale like Insights' (each drinker's mean over the notes they scored), and
  // answers per stop. Bounded: no note text in labels.
  const noteLists: RoasterNoteScore[][] = [
    ...brews.map((b: any) => parseScores(b.roasterNoteScores)),
    ...(db.prepare("SELECT roasterNoteScores FROM brew_drinkers WHERE roasterNoteScores IS NOT NULL").all() as { roasterNoteScores: string }[]).map((d) => parseScores(d.roasterNoteScores)),
  ].filter((list) => list.length);
  const noteMeans = noteLists.map((list) => roasterNoteAverage(list)!);
  const scoredBrews = new Set([
    ...brews.filter((b: any) => parseScores(b.roasterNoteScores).length).map((b) => b.id),
    ...(db.prepare("SELECT brewId, roasterNoteScores FROM brew_drinkers WHERE roasterNoteScores IS NOT NULL").all() as { brewId: number; roasterNoteScores: string }[])
      .filter((d) => parseScores(d.roasterNoteScores).length).map((d) => d.brewId),
  ]);
  one("brews_with_roaster_note_scores_total", "Brews where the roaster's tasting notes were scored (by the brewer or another drinker).", scoredBrews.size, "counter");
  one("brew_roaster_note_score_average", "Roaster notes tasted: average of each drinker's mean score per cup (1 = not detected … 5 = dominant).", noteMeans.length ? noteMeans.reduce((a, x) => a + x, 0) / noteMeans.length : NaN, "gauge");
  add("brew_roaster_note_answers_total", "Roaster note scores by stop (1 = not detected … 5 = dominant), every note and drinker.", "counter",
    [1, 2, 3, 4, 5].map((stop) => ({ labels: { stop: String(stop), word: ROASTER_NOTE_INTENSITY[stop - 1] }, value: noteLists.reduce((a, list) => a + list.filter((x) => x.score === stop).length, 0) })));

  // One family per dimension: brews, grams and average rating. "none" = not recorded.
  for (const f of BREW_FACETS) {
    // Rating has its own families; free-typed tags (how it tasted / went) would make unbounded labels.
    if (f.id === "rating" || f.id === "tasted" || f.id === "went") continue;
    const dim = snake(f.id);
    const g = new Map<string, { n: number; grams: number; rSum: number; rN: number }>();
    for (const b of items) {
      // A list (variety: "Bourbon, Caturra") counts the brew under each of its values, as Insights does.
      const got = f.get(b), vals = Array.isArray(got) ? (got.length ? [...new Set(got)] : [NONE]) : [got || NONE];
      for (const v of vals) {
        const e = g.get(v) ?? { n: 0, grams: 0, rSum: 0, rN: 0 };
        e.n++; e.grams += b.doseG ?? 0;
        if (b.rating != null) { e.rSum += b.rating; e.rN++; }
        g.set(v, e);
      }
    }
    const rows = [...g.entries()];
    const word = f.label.toLowerCase();
    // Sums over a list facet's values can exceed the brew count (a brew with two varieties counts under both).
    add(`brews_by_${dim}_total`, `Brews by ${word}${["variety", "origin", "process", "species", "elevation"].includes(f.id) ? " (a blend counts under each)" : ""}.`, "counter", rows.map(([v, e]) => ({ labels: { [dim]: v }, value: e.n })));
    add(`coffee_used_by_${dim}_grams_total`, `Coffee brewed by ${word}, in grams.`, "counter", rows.map(([v, e]) => ({ labels: { [dim]: v }, value: e.grams })));
    add(`brew_rating_average_by_${dim}`, `Average brew rating by ${word} (rated brews only).`, "gauge", rows.filter(([, e]) => e.rN).map(([v, e]) => ({ labels: { [dim]: v }, value: e.rSum / e.rN })));
  }

  one("milk_used_grams_total", "Milk in the drinks made, in grams (brews with an amount).", brews.reduce((a, b: any) => a + (b.milkG ?? 0), 0), "counter");
  // Against the target time, as the app says it (within the margin in Settings counts as on target).
  const tookSec = (b: any): number | null => b.totalTimeSec ?? (b.timeline ? JSON.parse(b.timeline)?.finishSec : null) ?? null; // the timer's own finish, like the brew's page
  const onTime = brews.filter((b: any) => b.targetSec != null && tookSec(b) != null).map((b: any) => againstTarget(tookSec(b)!, b.targetSec, settings.targetMarginPct).state);
  add("brews_by_target_time_total", "Brews with a target time and a time: on target, short of it or over it.", "counter", ([["in", "on target"], ["short", "short"], ["long", "over"]] as const).map(([state, result]) => ({ labels: { result }, value: onTime.filter((x) => x === state).length })));

  // The tools puck prep was done with, each once per brew (the steps are the "prep" facet). Brews without one aren't here.
  const tools = new Map<string, { label: string; n: number; rSum: number; rN: number }>();
  for (const b of brews) for (const name of prepToolNames(b.puckPrep)) {
    const k = name.toLowerCase(), e = tools.get(k) ?? { label: name, n: 0, rSum: 0, rN: 0 };
    e.n++; if (b.rating != null) { e.rSum += b.rating; e.rN++; } tools.set(k, e);
  }
  add("brews_by_prep_tool_total", "Brews by puck prep tool (each tool a brew was prepared with counts it).", "counter", [...tools.values()].map((e) => ({ labels: { tool: e.label }, value: e.n })));
  add("brew_rating_average_by_prep_tool", "Average brew rating by puck prep tool (rated brews only).", "gauge", [...tools.values()].filter((e) => e.rN).map((e) => ({ labels: { tool: e.label }, value: e.rSum / e.rN })));

  /* ---------------- brew history (labels, so a dashboard has the whole history from the first scrape) ---------------- */
  const month = (iso: string) => localDay(new Date(iso)).slice(0, 7);
  const tally = <K extends string>(list: FilterBrew[], key: (b: FilterBrew) => K | null, w: (b: FilterBrew) => number = () => 1) => {
    const m = new Map<K, number>();
    for (const b of list) { const k = key(b); if (k != null) m.set(k, (m.get(k) ?? 0) + w(b)); }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  };
  add("brews_by_month_total", "Brews per calendar month (local time), YYYY-MM.", "counter", tally(brews, (b) => month(b.brewedAt)).map(([k, v]) => ({ labels: { month: k }, value: v })));
  add("coffee_used_by_month_grams_total", "Coffee brewed per calendar month, in grams.", "counter", tally(brews, (b) => month(b.brewedAt), (b) => b.doseG ?? 0).map(([k, v]) => ({ labels: { month: k }, value: v })));
  add("brews_by_day_total", "Brews per local day over the last 400 days, YYYY-MM-DD.", "counter",
    tally(brews.filter((b) => new Date(b.brewedAt) >= since(400)), (b) => localDay(new Date(b.brewedAt))).map(([k, v]) => ({ labels: { day: k }, value: v })));
  const WD = ["1-Mon", "2-Tue", "3-Wed", "4-Thu", "5-Fri", "6-Sat", "7-Sun"];
  // A plain date (no time) can't be placed in an hour, so those brews are left out here.
  const timed = brews.filter((b) => b.brewedAt.length > 10);
  const wdh = new Map<string, number>();
  for (const b of timed) { const d = new Date(b.brewedAt); const k = `${WD[(d.getDay() + 6) % 7]}|${String(d.getHours()).padStart(2, "0")}`; wdh.set(k, (wdh.get(k) ?? 0) + 1); }
  add("brews_by_weekday_hour_total", "Brews by local weekday (1-Mon … 7-Sun) and hour (00–23).", "counter",
    WD.flatMap((w) => Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0")).map((h) => ({ labels: { weekday: w, hour: h }, value: wdh.get(`${w}|${h}`) ?? 0 }))));
  const RATIO_BINS: [string, number, number][] = [["< 1:4", 0, 4], ["1:4–1:12", 4, 12.5], ["1:13", 12.5, 13.5], ["1:14", 13.5, 14.5], ["1:15", 14.5, 15.5], ["1:16", 15.5, 16.5], ["1:17", 16.5, 17.5], ["1:18", 17.5, 18.5], ["≥ 1:19", 18.5, Infinity]];
  add("brews_by_ratio_total", "Brews by water-to-coffee ratio, binned (espresso-like under 1:4).", "counter",
    RATIO_BINS.map(([label, lo, hi], i) => ({ labels: { ratio: label, order: String(i + 1) }, value: ratios.filter((r) => r >= lo && r < hi).length })));
  // Averages per brew method: dose, ratio, time, temperature.
  const byMethod = new Map<string, typeof brews>();
  for (const b of items) { const k = (BREW_FACETS.find((f) => f.id === "method")!.get(b) as string) || NONE; byMethod.set(k, [...(byMethod.get(k) ?? []), b]); }
  const avgBy = (name: string, help: string, pick: (b: (typeof brews)[number]) => number | null | undefined) =>
    add(name, help, "gauge", [...byMethod].flatMap(([m, list]) => { const v = list.map(pick).filter((x): x is number => x != null && Number.isFinite(x)); return v.length ? [{ labels: { method: m }, value: v.reduce((a, c) => a + c, 0) / v.length }] : []; }));
  avgBy("brew_dose_grams_average_by_method", "Average dose per brew method.", (b) => b.doseG);
  avgBy("brew_ratio_average_by_method", "Average water-to-coffee ratio per brew method.", (b) => (b.doseG && b.waterG ? b.waterG / b.doseG : null));
  avgBy("brew_duration_seconds_average_by_method", "Average total brew time per brew method (timed brews).", (b) => b.totalTimeSec);
  avgBy("brew_temperature_celsius_average_by_method", "Average water temperature per brew method.", (b) => b.tempC);
  // Days with at least one brew, and the longest run of consecutive days.
  const sortedDays = [...days].sort();
  let longest = 0, run = 0, prev = "";
  for (const d of sortedDays) { run = prev && daysBetween(prev, d) === 1 ? run + 1 : 1; longest = Math.max(longest, run); prev = d; }
  one("brewing_days_total", "Days with at least one brew.", days.size, "counter");
  one("brewing_streak_longest_days", "Longest run of consecutive days with a brew.", longest);

  /* ---------------- stash ---------------- */
  const status = (b: any) => deriveStatus(b);
  add("bags", "Bags by status.", "gauge", ["unopened", "open", "finished"].map((s) => ({ labels: { status: s }, value: bagRows.filter((b) => status(b) === s).length })));
  const active = bagRows.filter((b) => status(b) !== "finished");
  one("stash_remaining_grams", "Coffee left in open and unopened bags (bags with a size).", active.reduce((a, b) => a + Math.max(0, b.remainingG ?? 0), 0));
  add("currency_info", "The household's currency, which every price and cost here is in (always 1).", "gauge", [{ labels: { currency: householdSettings(db).currency }, value: 1 }]);
  one("spent_total", "Money spent on bags (sum of prices, in the household's currency: brewlab_currency_info).", bagRows.reduce((a, b) => a + (b.price ?? 0), 0), "counter");
  const spentBy = new Map<string, number>();
  for (const b of bagRows) if (b.price != null) spentBy.set(b.roaster || NONE, (spentBy.get(b.roaster || NONE) ?? 0) + b.price);
  add("spent_by_roaster_total", "Money spent on bags by roaster.", "counter", [...spentBy].map(([r, v]) => ({ labels: { roaster: r }, value: v })));
  const year = today.slice(0, 4);
  one("spent_this_year", "Money spent on bags bought this calendar year.", bagRows.filter((b) => b.purchaseDate?.startsWith(year)).reduce((a, b) => a + (b.price ?? 0), 0));
  // Purchase history: by month of the purchase date, and every bag ever (finished ones too) by what it was.
  const bMonth = new Map<string, { n: number; spent: number; grams: number }>();
  for (const b of bagRows) if (b.purchaseDate) { const k = b.purchaseDate.slice(0, 7); const e = bMonth.get(k) ?? { n: 0, spent: 0, grams: 0 }; e.n++; e.spent += b.price ?? 0; e.grams += b.amountG ?? 0; bMonth.set(k, e); }
  const bm = [...bMonth].sort((a, b) => a[0].localeCompare(b[0]));
  add("bags_bought_by_month_total", "Bags bought per month (purchase date), YYYY-MM.", "counter", bm.map(([k, e]) => ({ labels: { month: k }, value: e.n })));
  add("spent_by_month_total", "Money spent on bags per month (purchase date).", "counter", bm.map(([k, e]) => ({ labels: { month: k }, value: e.spent })));
  add("coffee_bought_by_month_grams_total", "Coffee bought per month (bag sizes), in grams.", "counter", bm.map(([k, e]) => ({ labels: { month: k }, value: e.grams })));
  // Every bag by what it was. A blend counts under each of its components' origins, processes, varieties and species
  // (src/shared/composition.ts), so those families can add up to more than the number of bags.
  const just = (v: string | null | undefined) => (v ? [v] : []);
  const bagDims: [string, string, (b: any) => string[]][] = [
    ["roaster", "roaster", (b) => just(b.roaster)], ["origin", "origin (a blend counts under each)", originsOf],
    ["roast_level", "roast level", (b) => just(b.roastLevel)], ["process", "process (a blend counts under each)", processesOf],
    ["species", "species (a blend counts under each)", speciesOf], ["blend", "blend or single origin", (b) => just(blendOrSingle(b))],
    ["variety", "variety (a blend counts under each)", bagVarieties],
    ["elevation", "elevation band, metres (a blend counts under each)", (b) => elevationBandsOf(b)],
  ];
  for (const [dim, word, values] of bagDims) {
    const m = new Map<string, { label: string; n: number; rSum: number; rN: number }>();
    for (const b of bagRows) for (const v of values(b).length ? values(b) : [NONE]) {
      const k = v.toLowerCase(), e = m.get(k) ?? { label: v, n: 0, rSum: 0, rN: 0 }; e.n++; if (b.rating != null) { e.rSum += b.rating; e.rN++; } m.set(k, e);
    }
    add(`bags_by_${dim}_total`, `Every bag you've had, by ${word}.`, "counter", [...m.values()].map((e) => ({ labels: { [dim]: e.label }, value: e.n })));
    add(`bag_rating_average_by_${dim}`, `Average bag rating by ${word.replace(/ \(.*\)$/, "")} (rated bags).`, "gauge", [...m.values()].filter((e) => e.rN).map((e) => ({ labels: { [dim]: e.label }, value: e.rSum / e.rN })));
  }
  const noteCount = new Map<string, { label: string; n: number }>();
  for (const b of bagRows) for (const t of new Set<string>((b.tastingNotes ?? []).map((x: string) => x.trim()).filter(Boolean))) {
    const k = t.toLowerCase(); const e = noteCount.get(k) ?? { label: t, n: 0 }; e.n++; noteCount.set(k, e);
  }
  add("bags_by_tasting_note_total", "Bags with each tasting-note tag (every bag you've had).", "counter", [...noteCount.values()].map((e) => ({ labels: { note: e.label }, value: e.n })));
  // Prices and costs: per kg of bags with a price and a size; brewed coffee at its bag's price per gram.
  const priced = bagRows.filter((b) => b.price != null && b.amountG);
  one("coffee_price_per_kg_average", "Average price per kg over bags with a price and a size.", priced.length ? priced.reduce((a, b) => a + (b.price / b.amountG) * 1000, 0) / priced.length : NaN);
  const perGram = new Map<number, number>(priced.map((b) => [b.id, b.price / b.amountG]));
  const costed = brews.filter((b) => b.inventoryId != null && perGram.has(b.inventoryId) && b.doseG);
  const costOf = (b: FilterBrew) => perGram.get(b.inventoryId!)! * b.doseG!;
  one("coffee_brewed_cost_total", "Cost of the coffee brewed (dose × its bag's price per gram; brews from priced bags only).", costed.reduce((a, b) => a + costOf(b), 0), "counter");
  one("brew_cost_average", "Average coffee cost per brew (brews from priced bags).", costed.length ? costed.reduce((a, b) => a + costOf(b), 0) / costed.length : NaN);
  add("coffee_brewed_cost_by_month_total", "Cost of the coffee brewed per month.", "counter", tally(costed, (b) => month(b.brewedAt), costOf).map(([k, v]) => ({ labels: { month: k }, value: v })));
  // Finished bags: how long they lasted.
  const done = bagRows.filter((b) => b.finishedDate);
  const avgDays = (from: (b: any) => string | null) => { const v = done.map((b) => (from(b) ? daysBetween(from(b)!, b.finishedDate) : null)).filter((x): x is number => x != null && x >= 0); return v.length ? v.reduce((a, c) => a + c, 0) / v.length : NaN; };
  one("bag_days_open_to_finish_average", "Average days from opening a bag to finishing it.", avgDays((b) => b.openedDate));
  one("bag_days_roast_to_finish_average", "Average days from roast date to finishing a bag.", avgDays((b) => b.roastDate));
  one("bag_days_bought_to_finish_average", "Average days from buying a bag to finishing it.", avgDays((b) => b.purchaseDate));

  const levels = loadVocab().vocab.roastLevels;
  const bagLabels = (b: any) => ({ id: b.id, name: b.name, roaster: b.roaster, origin: b.origin, roast_level: b.roastLevel, process: b.processMethod, status: status(b) });
  const per = (name: string, help: string, get: (b: any) => number | null | undefined) =>
    add(name, help, "gauge", active.filter((b) => get(b) != null).map((b) => ({ labels: bagLabels(b), value: get(b)! })));
  per("bag_remaining_grams", "Coffee left in a bag not finished yet.", (b) => b.remainingG);
  per("bag_size_grams", "A bag's size.", (b) => b.amountG);
  per("bag_used_grams", "Coffee brewed from a bag (logged brews).", (b) => b.usedG);
  per("bag_brews_total", "Brews from a bag.", (b) => brews.filter((x) => x.inventoryId === b.id).length);
  per("bag_price", "A bag's price (the household's currency).", (b) => b.price);
  per("bag_rating", "A bag's own rating (1–5).", (b) => b.rating);
  per("bag_days_off_roast", "Days since a bag's roast date.", (b) => (b.roastDate ? daysBetween(b.roastDate, today) : null));
  per("bag_days_open", "Days since a bag was opened.", (b) => (b.openedDate ? daysBetween(b.openedDate, today) : null));
  // The coffee page's numbers: cups left at the usual dose, cost per cup, and its cups' ratings.
  const brewsOf = (id: number) => brews.filter((x) => x.inventoryId === id);
  const statsOf = (b: any) => bagStats(b, brewsOf(b.id).map((x: any) => ({ doseG: x.doseG ?? 0, brewedAt: x.brewedAt, recipeName: x.recipeName ?? null })), uses.filter((u) => u.inventoryId === b.id));
  per("bag_used_without_brew_grams", "Coffee used from a bag without logging a brew (Use coffee).", (b) => uses.filter((u) => u.inventoryId === b.id).reduce((a, u) => a + u.grams, 0));
  per("bag_cups_left", "About how many cups are left in a bag, at its usual (median) dose.", (b) => statsOf(b).cupsLeft);
  per("bag_cost_per_cup", "Cost of a cup from a bag at its usual dose (the household's currency).", (b) => statsOf(b).costPerCup);
  const ratedOf = (id: number) => brewsOf(id).filter((x) => x.rating != null);
  per("bag_brews_rated_total", "Rated brews from a bag.", (b) => ratedOf(b.id).length);
  per("bag_brew_rating_average", "Average rating of a bag's brews.", (b) => { const r = ratedOf(b.id); return r.length ? r.reduce((a, x) => a + x.rating!, 0) / r.length : null; });
  per("bag_brew_rating_best", "Best rating among a bag's brews.", (b) => { const r = ratedOf(b.id); return r.length ? Math.max(...r.map((x) => x.rating!)) : null; });
  per("bag_brew_rating_latest", "Rating of a bag's latest rated brew.", (b) => ratedOf(b.id).at(-1)?.rating ?? null);
  // Where a bag is in its rest window (More → Settings → Rest and peak window): 1 for its state.
  // The same window as the Stash and the coffee page: the bag's own, else its roast level's widened to well-rated brews.
  add("bag_freshness", "1 for a bag's state in its rest window (as the Stash shows it): resting, peak or past.", "gauge",
    active.flatMap((b) => {
      const w = effectiveWindow(b, brews as any, levels, settings.restWindows, settings.freshness);
      const state = restState(b.roastDate, b.roastLevel, today, levels, settings.restWindows, b.frozenPeriods, w ? { rest: w.rest, peakEnd: w.peakEnd } : b.restWindow);
      return state ? [{ labels: { ...bagLabels(b), state }, value: 1 }] : [];
    }));

  /* ---------------- gear, recipes, water ---------------- */
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  add("gear_items", "Gear by type.", "gauge", ["grinder", "brewer", "other"].map((t) => ({ labels: { type: t }, value: count(`SELECT COUNT(*) n FROM gear_items WHERE type='${t}'`) })));
  add("gear_cost", "What the gear still in use cost (its prices, in the household's currency), by type.", "gauge", ["grinder", "brewer", "other"].map((t) => ({ labels: { type: t }, value: (db.prepare("SELECT COALESCE(SUM(price), 0) n FROM gear_items WHERE type=? AND retiredDate IS NULL").get(t) as { n: number }).n })));
  // Accessories by type, in Brewlab's words or your own.
  add("accessories", "Accessories by type, the ones still in use.", "gauge",
    (db.prepare("SELECT COALESCE(NULLIF(TRIM(kind), ''), 'none') kind, COUNT(*) n FROM gear_items WHERE type='other' AND retiredDate IS NULL GROUP BY 1 ORDER BY 1").all() as { kind: string | null; n: number }[]).map((x) => ({ labels: { kind: x.kind }, value: x.n })));
  one("gear_care_due", "Gear care reminders due now (0 while reminders are off).", careItems(db, 1, now).filter((x) => x.due).length);
  // Everything bought: coffee, gear (put away too: it was paid for) and filters (every pack), like Insights' spending chart.
  const gearRows = db.prepare("SELECT price, acquiredDate FROM gear_items").all() as { price: number | null; acquiredDate: string | null }[];
  const filterRows = (db.prepare("SELECT * FROM coffee_filters").all() as any[]).map((f) => filterRow(db, f));
  const sum = (l: (number | null | undefined)[]) => l.reduce((a: number, x) => a + (x ?? 0), 0);
  add("spending_total", "Money spent, by what on: coffee, gear or filters.", "counter", ([["coffee", sum(bagRows.map((b) => b.price))], ["gear", sum(gearRows.map((g) => g.price))],
    ["filters", sum(filterRows.flatMap((f) => [f.price, ...f.packs.map((p: { price: number }) => p.price)]))]] as const).map(([kind, value]) => ({ labels: { kind }, value })));
  add("spending_by_month_total", "Money spent per month by what on, for what has a date.", "counter", ([["coffee", spendEvents(bagRows)], ["gear", gearSpendEvents(gearRows)], ["filters", filterSpendEvents(filterRows)]] as const).flatMap(([kind, { events }]) => {
    const by = new Map<string, number>();
    for (const e of events) { const k = localDay(e.date).slice(0, 7); by.set(k, (by.get(k) ?? 0) + e.value); }
    return [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([k, value]) => ({ labels: { month: k, kind }, value }));
  }));
  one("coffee_filters", "Coffee filters in Gear (how many kinds, not how many are left).", count("SELECT COUNT(*) n FROM coffee_filters"));
  const papers = (db.prepare("SELECT * FROM coffee_filters ORDER BY name COLLATE NOCASE, id").all() as any[]).map((f) => filterRow(db, f)).filter((f) => f.left != null);
  add("filter_left", "How many of a coffee filter are left, for the ones being counted (Count what's left).", "gauge", papers.map((f) => ({ labels: { id: f.id, name: f.name, brand: f.brand }, value: f.left })));
  one("filters_running_low", "Counted coffee filters at or below the low mark in Settings.", papers.filter((f) => f.left <= settings.filterLow).length);
  add("recipes", "Recipes: your own and starter ones.", "gauge", [
    { labels: { kind: "own" }, value: count("SELECT COUNT(*) n FROM recipes WHERE starter=0") },
    { labels: { kind: "starter" }, value: count("SELECT COUNT(*) n FROM recipes WHERE starter=1") },
  ]);
  one("recipes_favorite", "Recipes starred as favourites.", count("SELECT COUNT(*) n FROM recipes WHERE favorite=1"));
  add("brew_suggestions", "For next time suggestions by status (new, applied, dismissed, kept, declined).", "gauge",
    (db.prepare("SELECT status, COUNT(*) n FROM brew_suggestions GROUP BY status ORDER BY status").all() as { status: string; n: number }[]).map((x) => ({ labels: { status: x.status }, value: x.n })));
  one("household_people", "People in the household (1 while sign-in is off).", count("SELECT COUNT(*) n FROM users"));
  add("water_recipes", "Water recipes (concentrate = a stock other waters add).", "gauge", [
    { labels: { concentrate: "false" }, value: count("SELECT COUNT(*) n FROM water_recipes WHERE concentrate=0") },
    { labels: { concentrate: "true" }, value: count("SELECT COUNT(*) n FROM water_recipes WHERE concentrate=1") },
  ]);

  /* ---------------- discover ---------------- */
  one("discover_enabled", "1 if Discover is switched on.", settings.discoverEnabled ? 1 : 0);
  one("discover_editions", "Weekly board editions.", count("SELECT COUNT(*) n FROM board_editions"));
  add("discover_picks", "Board picks by status.", "gauge",
    (db.prepare("SELECT status, COUNT(*) n FROM picks GROUP BY status").all() as { status: string; n: number }[]).map((r) => ({ labels: { status: r.status }, value: r.n })));
  add("tastings", "Tasting log entries by verdict.", "gauge",
    (db.prepare("SELECT verdict, COUNT(*) n FROM tastings GROUP BY verdict").all() as { verdict: string; n: number }[]).map((r) => ({ labels: { verdict: r.verdict }, value: r.n })));
  one("avoids", "Coffees on the avoid list.", count("SELECT COUNT(*) n FROM avoids"));
  const rs = db.prepare("SELECT lastRunAt, lastStatus FROM discover_state WHERE userId=1").get() as { lastRunAt: string | null; lastStatus: string | null } | undefined;
  one("discover_last_refresh_timestamp_seconds", "When the board was last refreshed (Unix time).", ts(rs?.lastRunAt));
  add("discover_last_refresh_info", "1, with the last refresh's status as a label.", "gauge", rs?.lastStatus ? [{ labels: { status: rs.lastStatus }, value: 1 }] : []);

  /* ---------------- instance ---------------- */
  const backups = listBackups();
  one("backups", "Backup snapshots on disk.", backups.length);
  one("backups_bytes", "Size of all backup snapshots.", backups.reduce((a, b) => a + b.bytes, 0));
  one("last_backup_timestamp_seconds", "When the newest backup was made (Unix time).", ts(backups[0]?.createdAt));
  let dbBytes = NaN;
  try { dbBytes = fs.statSync(DB_PATH).size; } catch { /* in-memory test database */ }
  one("database_bytes", "Size of the SQLite database file.", dbBytes);
  one("ai_configured", "1 if an AI provider is set up.", llmConfig().enabled ? 1 : 0);
  return fams;
}

/** GET /metrics — only when switched on in Settings; 404 otherwise, like any unknown path. */
export function metricsHandler(db: DB): express.RequestHandler {
  return (_req, res) => {
    if (!householdSettings(db).metrics) return res.status(404).type("text/plain").send("Metrics are off. Turn them on in Brewlab: More → Settings → Prometheus metrics.\n");
    res.type("text/plain; version=0.0.4; charset=utf-8").send(render(collect(db)));
  };
}
