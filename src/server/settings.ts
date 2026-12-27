// Per-instance preferences and first-run ("onboarding") state.
import { aidenWaterProblem, DEFAULT_AIDEN_WATER, validRange } from "../shared/aidenwater.js";
import fs from "node:fs";
import { PRESET_IDS, HEX, DEFAULT_APPEARANCE } from "../shared/theme.js";
import path from "node:path";
import { z } from "zod";
import { type DB, HOUSEHOLD_SETTING_KEYS } from "./db.js";
import { DEFAULT_BREW_ADVICE } from "../shared/suggest.js";
import { DEFAULT_CAFFEINE_LIMIT_MG, DEFAULT_LARGE_BREW_G } from "../shared/caffeine.js";

import { METHODS, DEFAULT_DOSE_NUDGE, DEFAULT_ROAST_NUDGE } from "../shared/grind.js";
import { DEFAULT_TIME_NUDGE, DEFAULT_POUR_STEP_G } from "../shared/brew.js";
import { DEFAULT_FILTER_LOW } from "../shared/coffeefilter.js";
import { DEFAULT_TARGET_MARGIN_PCT } from "../shared/target.js";
import { DEFAULT_FRESHNESS } from "../shared/coffee.js";
import { PREF_SECTIONS, PREF_LISTS, newTag, type Prefs, type PrefSection, type PrefTag } from "../shared/prefs.js";
import { CareIntervalSchema, CareTaskId, loadTasteDefaults } from "./catalog.js";
import { currencyCode, DEFAULT_CURRENCY } from "../shared/money.js";
import { DEFAULT_GEAR_CARE } from "../shared/care.js";
import { DEFAULT_BREW_NEXT } from "../shared/brewnext.js";

const restWindow = z
  .object({ rest: z.number().int().min(0).max(365), peakEnd: z.number().int().min(1).max(730) })
  .refine((w) => w.rest < w.peakEnd, "The peak window has to end after the rest");

const PrefTagSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  label: z.string().trim().min(1, "A tag needs a name").max(80, "A tag can be at most 80 characters"),
  on: z.boolean(),
  words: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
});
const PrefListSchema = z.array(PrefTagSchema).max(150).refine((l) => new Set(l.map((t) => t.id)).size === l.length, "Two tags in one list have the same id");
const SectionSchema = z.object({ prefer: PrefListSchema, avoid: PrefListSchema, exclude: PrefListSchema });
const GrindPercentagesSchema = z.record(z.string().min(1).max(100), z.partialRecord(z.enum(METHODS), z.number().min(-100).max(100)));
const AmountRanges = z.array(z.object({ from: z.number(), to: z.number(), step: z.number() }).refine(validRange, "Each range needs a start, an end and a step.")).min(1).max(10).nullable();
export const SettingsSchema = z.object({
  dailyCaffeineLimitMg: z.number().int().positive(),
  /** Brews with at least this much water (g) ask how much of it you drank, as does any brew several people drank; null = never asked. */
  largeBrewG: z.number().min(1).max(5000).nullable(),
  /** The household's currency (ISO 4217): what bag prices are in. Changing it never changes an amount. */
  currency: z.string().refine((c) => currencyCode(c) === c, "isn't a currency code Brewlab knows"),
  tempUnit: z.enum(["C", "F"]),
  /** A coffee's elevation, shown and typed in metres or feet (stored in metres). */
  elevationUnit: z.enum(["m", "ft"]),
  /** Elevation groups (filters, group-by, Your coffee) every this many of the person's unit; null = 250 m / 1,000 ft. */
  elevationBand: z.number().int().min(10).max(10000).nullable(),
  waterUnit: z.enum(["g", "oz"]),
  defaultRatio: z.number().min(1).max(30),
  discoverEnabled: z.boolean(),
  assistantEnabled: z.boolean(),
  /** The assistant may use the AI provider's web search (providers that have one) for things not in your records. */
  assistantWebSearch: z.boolean(),
  /** Days the assistant's last conversation is kept on the device and continued (0 = only while open). */
  assistantKeepDays: z.number().int().min(0).max(30),
  /** Settings → App → Appearance colours (per person): a surface preset and an optional accent (#rrggbb). Light/dark is per device. */
  appearance: z.object({ preset: z.enum(PRESET_IDS), accent: z.string().regex(HEX).nullable() }),
  /**
   * Discover → Your taste: tags per section (roasters, processes, roasts, origins, notes) in three
   * lists — prefer / avoid (soft) and exclude ("Do not include", hard). Starts as
   * catalog/taste-defaults.json, all off.
   */
  prefs: z.object(Object.fromEntries(PREF_SECTIONS.map((s) => [s, SectionSchema])) as Record<PrefSection, typeof SectionSchema>),
  /** The drinker's own words about their taste — goes into the research prompt as written. */
  palateNotes: z.string().max(5000),
  /** Brew setup: move the grind when the dose differs from the recipe's. */
  doseNudge: z.object({
    enabled: z.boolean(),
    /** Legacy coefficient used to calibrate automatic movements. */
    percent: z.number().min(0).max(100),
    methods: z.array(z.enum(METHODS)).max(METHODS.length),
    coefficients: z.partialRecord(z.enum(METHODS), z.number().min(0).max(100)).optional(),
    percentages: GrindPercentagesSchema.optional(),
  }),
  /** Brew setup: stretch or shorten the step times when the dose differs from the recipe's (Brew setup's field starts here). */
  timeNudge: z.object({
    enabled: z.boolean(),
    /** % longer per doubling of the dose (shorter by the same factor per halving). */
    percent: z.number().min(0).max(100),
  }),
  /** Brew timer: grams per tap of a step's − / + (what you actually poured). */
  pourStepG: z.number().min(0.1).max(50),
  /** Coffee filters you count: say so when this many or fewer are left (0 = only when they're gone). */
  filterLow: z.number().int().min(0).max(1000),
  /** The water amounts a Fellow Aiden can be set to, and whether its screen is in ml or cups (src/shared/aidenwater.ts; null = the defaults). */
  aidenWater: z.object({ units: z.enum(["ml", "cups"]), ml: AmountRanges, cups: AmountRanges, mlPerCup: z.number().min(50).max(500).nullable(), mlBatch: AmountRanges.optional(), cupsBatch: AmountRanges.optional() })
    .superRefine((w, ctx) => { const problem = aidenWaterProblem(w); if (problem) ctx.addIssue({ code: "custom", message: problem }); }),
  /** % of a recipe's target time, either side, that still counts as on target (`againstTarget`). */
  targetMarginPct: z.number().min(0).max(50),
  /**
   * Brew setup: move the grind for the bag's roast level, relative to the roast the recipe was
   * written for (its own, else `baseline`). `shifts` = your own % per roast level id; the rest
   * follow catalog/coffee-vocab.json's grindShift.
   */
  roastNudge: z.object({
    enabled: z.boolean(),
    baseline: z.string().regex(/^[a-z0-9-]{1,40}$/),
    shifts: z.record(z.string().regex(/^[a-z0-9-]{1,40}$/), z.number().min(-50).max(50)),
    methods: z.array(z.enum(METHODS)).max(METHODS.length),
    percentages: GrindPercentagesSchema.optional(),
  }),
  /**
   * Brew improvement suggestions (off by default): after a brew, what to change next time, from how
   * it tasted and went. "off" = only when it's rated below `belowRating` or a tag points to a
   * problem. Rules of thumb (catalog/brew-vocab.json), or the AI provider when `useAi` and there is one.
   */
  brewAdvice: z.object({
    enabled: z.boolean(),
    when: z.enum(["off", "always"]),
    belowRating: z.number().min(0.5).max(5),
    useAi: z.boolean(),
  }),
  /** Stash: the "What should I brew?" card, and when a bag (cups left) or the whole stash (days at your pace) counts as low. */
  brewNext: z.object({
    enabled: z.boolean(),
    lowCups: z.number().int().min(0).max(100),
    lowDays: z.number().int().min(0).max(365),
  }),
  /** Gear care reminders (off by default); `intervals` = the global tasks of catalog/gear-care.json (grinders, brewing machines) you changed. */
  /** Reminders sent to you (src/server/notify.ts): by email, and the hour of the day (server time) of the daily check, for email and push. Push is per device.
   * `when`: a task due by brews or grams is told after the brew that got there ("due"), or waits for the daily check ("daily"). */
  notifications: z.object({ email: z.boolean(), hour: z.number().int().min(0).max(23), when: z.enum(["due", "daily"]).default("due") }),
  gearCare: z.object({
    enabled: z.boolean(),
    since: z.string().datetime().nullable().default(null),
    intervals: z.record(CareTaskId, CareIntervalSchema).default({}),
  }),
  /** Check GitHub once a day for a newer release (off by default: it's a request to github.com). */
  updateCheck: z.boolean(),
  /** Prometheus metrics at GET /metrics (off by default). */
  metrics: z.boolean(),
  /** Stash: your own rest / peak window per roast level id (catalog/coffee-vocab.json has the defaults). */
  restWindows: z.record(z.string().regex(/^[a-z0-9-]{1,40}$/), restWindow),
  /** The coffee page's freshness extras: finish within `openDays` of opening (null = off; a rule of thumb) and
   *  stretch a bag's window to its brews rated `goodRating` or more. */
  freshness: z.object({
    openDays: z.number().int().min(1).max(365).nullable(),
    fromRatings: z.boolean(),
    goodRating: z.number().min(0.5).max(5).multipleOf(0.5),
  }),
  /** Backups: how many snapshots to keep (newest first). null = the BACKUP_KEEP default. */
  backupKeep: z.number().int().min(1).max(365).nullable(),
  /** Household: keep a copy of the uploads (photos) in the backup folder with each snapshot (backup.ts `mirrorUploads`). */
  backupPhotos: z.boolean(),
  /**
   * What the household shares (the admin's choice): gear, stash and water on/off (off = each
   * person's own); recipes off / recipe by recipe / all; Insights (see the household's or one
   * person's brews) on/off.
   */
  sharing: z.object({
    gear: z.boolean(), stash: z.boolean(), water: z.boolean(),
    recipes: z.enum(["off", "per-recipe", "all"]),
    insights: z.boolean(),
    /** Members without their own AI key may use the household's (the admin's). */
    ai: z.boolean().default(false),
  }),
  /**
   * Sign-in sessions (the admin's choice): a device is signed out after `minutes` without use (from
   * its last use; the open app too, never during a brew). API tokens aren't sessions and keep their
   * own expiry. An older two-part value ({ days, idleMinutes }) becomes the shorter of the two.
   */
  sessions: z.preprocess(
    (v: any) => (v && typeof v === "object" && !("minutes" in v) && "days" in v
      ? { minutes: Math.min(Number(v.days) * 1440, v.idleMinutes == null ? Infinity : Number(v.idleMinutes)) }
      : v),
    z.object({ minutes: z.number().int().min(5).max(366 * 1440) }),
  ),
  /** "Do not include" suggestions the user said no to ("<section>:<tag id>"). */
  dismissedSuggestions: z.array(z.string().max(90)),
});
export type Settings = z.infer<typeof SettingsSchema>;
/** Sessions: signed out after 180 days without use (as before this was a setting). */
export const DEFAULT_SESSIONS = { minutes: 180 * 1440 } as const satisfies Settings["sessions"];
export const DEFAULT_SHARING = { gear: true, stash: true, water: true, recipes: "per-recipe", insights: false, ai: false } as const satisfies Settings["sharing"];
export const DEFAULT_SETTINGS: Settings = {
  dailyCaffeineLimitMg: DEFAULT_CAFFEINE_LIMIT_MG,
  largeBrewG: DEFAULT_LARGE_BREW_G,
  currency: DEFAULT_CURRENCY, tempUnit: "C", elevationUnit: "m", elevationBand: null, waterUnit: "g", defaultRatio: 16, discoverEnabled: true, assistantEnabled: true, assistantWebSearch: true, assistantKeepDays: 7,
  appearance: { ...DEFAULT_APPEARANCE },
  prefs: loadTasteDefaults().prefs, palateNotes: "", dismissedSuggestions: [], updateCheck: false, metrics: false, backupKeep: null, backupPhotos: false,
  restWindows: {},
  freshness: { ...DEFAULT_FRESHNESS },
  sharing: { ...DEFAULT_SHARING },
  doseNudge: { ...DEFAULT_DOSE_NUDGE, methods: [...DEFAULT_DOSE_NUDGE.methods] },
  roastNudge: { ...DEFAULT_ROAST_NUDGE, shifts: {}, methods: [...DEFAULT_ROAST_NUDGE.methods] },
  timeNudge: { ...DEFAULT_TIME_NUDGE },
  pourStepG: DEFAULT_POUR_STEP_G,
  filterLow: DEFAULT_FILTER_LOW,
  targetMarginPct: DEFAULT_TARGET_MARGIN_PCT,
  aidenWater: { ...DEFAULT_AIDEN_WATER },
  brewAdvice: { ...DEFAULT_BREW_ADVICE },
  brewNext: { ...DEFAULT_BREW_NEXT },
  notifications: { email: false, hour: 9, when: "due" },
  gearCare: { ...DEFAULT_GEAR_CARE, intervals: {} },
  sessions: { ...DEFAULT_SESSIONS },
};

/**
 * One person's settings: their own preferences (user_settings) plus the household's (settings:
 * HOUSEHOLD_SETTING_KEYS — update check, metrics, backups).
 */
export function getSettings(db: DB, userId: number): Settings {
  const rows = [
    ...(db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[]).filter((r) => HOUSEHOLD_SETTING_KEYS.includes(r.key)),
    ...(db.prepare("SELECT key, value FROM user_settings WHERE userId=?").all(userId) as { key: string; value: string }[]).filter((r) => !HOUSEHOLD_SETTING_KEYS.includes(r.key)),
  ];
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    try {
      out[r.key] = JSON.parse(r.value);
    } catch {
      /* ignore a corrupt value — the default stands */
    }
  }
  const parsed = SettingsSchema.safeParse(out);
  if (parsed.success) return parsed.data;
  // One bad key shouldn't reset the rest: fall back key by key.
  const shape = SettingsSchema.shape as Record<string, z.ZodType>;
  const fixed: Record<string, unknown> = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    const r = shape[k].safeParse(out[k]);
    fixed[k] = r.success ? r.data : (DEFAULT_SETTINGS as any)[k];
  }
  return fixed as Settings;
}

/** The household-wide settings alone (no one person's). */
export const householdSettings = (db: DB) => getSettings(db, 0);
/** The household's settings the data can't be read right without: what prices are in, and what each person's things are shared with. */
export const portableHousehold = (db: DB) => { const { currency, sharing } = householdSettings(db); return { currency, sharing }; };
/** They come back with a restore, each only if it's valid (an export from before 0.26 has none). */
export function restoreHousehold(db: DB, x: unknown): void {
  const h = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const currency = SettingsSchema.shape.currency.safeParse(h.currency), sharing = SettingsSchema.shape.sharing.safeParse(h.sharing);
  setSettings(db, 1, { ...(currency.success ? { currency: currency.data } : {}), ...(sharing.success ? { sharing: sharing.data } : {}) });
}

/** Household keys in a patch (only the admin may change them). */
export const householdKeysIn = (patch: unknown) =>
  patch && typeof patch === "object" ? Object.keys(patch).filter((k) => HOUSEHOLD_SETTING_KEYS.includes(k)) : [];

export function setSettings(db: DB, userId: number, patch: unknown): Settings {
  const before = getSettings(db, userId);
  const merged = { ...before, ...(patch as object) };
  const s = SettingsSchema.parse(merged);
  // Reminders count from when they were switched on, by the server's clock (gear never marked done).
  s.gearCare.since = !s.gearCare.enabled ? before.gearCare.since : before.gearCare.enabled && before.gearCare.since ? before.gearCare.since : new Date().toISOString();
  const house = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  const mine = db.prepare("INSERT INTO user_settings (userId, key, value) VALUES (?, ?, ?) ON CONFLICT(userId, key) DO UPDATE SET value=excluded.value");
  const keys = new Set(Object.keys((patch as object) ?? {}));
  db.transaction(() => {
    for (const [k, v] of Object.entries(s)) {
      if (HOUSEHOLD_SETTING_KEYS.includes(k)) {
        if (keys.has(k)) house.run(k, JSON.stringify(v));
      } else mine.run(userId, k, JSON.stringify(v));
    }
  })();
  return s;
}

export const isOnboarded = (db: DB) => (db.prepare("SELECT value FROM meta WHERE key='onboarded'").get() as { value: string } | undefined)?.value === "1";
export function setOnboarded(db: DB, on: boolean) {
  db.prepare("INSERT INTO meta (key, value) VALUES ('onboarded', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(on ? "1" : "0");
}

/** Installs that already have gear or data never see the first-run setup. */
export function markExistingInstallOnboarded(db: DB) {
  const has = db.prepare("SELECT value FROM meta WHERE key='onboarded'").get();
  if (has) return false;
  const n = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n;
  if (n("gear_items") + n("recipes") + n("inventory_items") + n("brews") + n("coffee_filters") > 0) {
    setOnboarded(db, true);
    return true;
  }
  return false;
}

/**
 * One-time: an install's starting taste settings from its seed data (seed-data/taste.json:
 * palate notes and avoid rules), if it has any. Later edits in the app stick.
 */
export function applySeedTaste(db: DB, seedDir: string) {
  if (db.prepare("SELECT 1 FROM meta WHERE key='tasteSeeded'").get()) return false;
  let applied = false;
  const file = path.join(seedDir, "taste.json");
  if (fs.existsSync(file)) {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    const patch: Partial<Settings> = {};
    if (typeof j.palateNotes === "string") patch.palateNotes = j.palateNotes;
    // "avoidRules": ids of "Do not include" tags to switch on (the starter ids: cinnamon, decaf …).
    if (Array.isArray(j.avoidRules)) patch.prefs = switchOnExcludes(getSettings(db, 1).prefs, j.avoidRules);
    setSettings(db, 1, patch); // the seed is the admin's (user 1)
    applied = true;
  }
  db.prepare("INSERT INTO meta (key, value) VALUES ('tasteSeeded', ?)").run(new Date().toISOString());
  return applied;
}

/**
 * The old "always leave out" starter rules (also the ids seed taste.json uses) → the short
 * "Do not include" tags that now cover them. The first id is the rule's own.
 */
const OLD_RULES: Record<string, { section: PrefSection; tags: string[] }> = {
  cinnamon: { section: "notes", tags: ["cinnamon"] },
  coferment: { section: "processes", tags: ["coferment", "infused", "flavoured"] },
  funk: { section: "notes", tags: ["funk", "boozy", "winey", "barrel-aged", "solvent"] },
  decaf: { section: "processes", tags: ["decaf"] },
  "dark-roast": { section: "roasts", tags: ["dark-roast"] },
  blends: { section: "origins", tags: ["blends"] },
  robusta: { section: "origins", tags: ["robusta"] },
  smoky: { section: "notes", tags: ["smoky", "burnt"] },
};

/** Switch on "Do not include" tags by id (an old rule id switches on all of its tags). */
export function switchOnExcludes(prefs: Prefs, ids: string[]): Prefs {
  const p = structuredClone(prefs);
  const all = new Set(ids.flatMap((id) => OLD_RULES[id]?.tags ?? [id]));
  for (const s of PREF_SECTIONS) for (const t of p[s].exclude) if (all.has(t.id)) t.on = true;
  return p;
}

/**
 * One-time move from the old taste settings (always-leave-out rules, the quick quiz, roaster /
 * origin likes) to tag-based preferences. What was on stays on; rules you edited keep their words,
 * starter rules you deleted stay gone, your own rules become "Do not include" tags. Old keys are
 * left in the table (ignored) so an older version still finds them.
 */
export function migrateTastePrefs(db: DB): boolean {
  const rows = new Map((db.prepare("SELECT key, value FROM user_settings WHERE userId=1").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  if (rows.has("prefs") || !["ruleDefs", "avoidRules", "tasteQuiz", "tastePrefs"].some((k) => rows.has(k))) return false;
  const read = (k: string): any => {
    try {
      return rows.has(k) ? JSON.parse(rows.get(k)!) : undefined;
    } catch {
      return undefined;
    }
  };
  let p = structuredClone(loadTasteDefaults().prefs);
  const on = new Set<string>(Array.isArray(read("avoidRules")) ? read("avoidRules") : []);
  const defs: { id: string; label: string; keywords: string[] }[] | undefined = read("ruleDefs");
  if (Array.isArray(defs)) {
    for (const [id, g] of Object.entries(OLD_RULES)) {
      const d = defs.find((x) => x.id === id);
      if (!d) p[g.section].exclude = p[g.section].exclude.filter((t) => !g.tags.includes(t.id)); // deleted → gone
      else {
        // Words the user added to a starter rule join its first tag.
        const first = p[g.section].exclude.find((t) => t.id === g.tags[0]);
        const known = new Set(p[g.section].exclude.filter((t) => g.tags.includes(t.id)).flatMap((t) => t.words ?? [t.label]).map((w) => w.toLowerCase()));
        const extra = d.keywords.filter((w) => !known.has(w.toLowerCase()));
        if (first && extra.length) first.words = [...(first.words ?? [first.label]), ...extra];
      }
    }
    for (const d of defs)
      if (!(d.id in OLD_RULES) && !p.notes.exclude.some((t) => t.id === d.id)) p.notes.exclude.push({ id: d.id, label: d.label, on: false, words: d.keywords });
  }
  p = switchOnExcludes(p, [...on]);
  // Quiz answers and roaster / origin likes → matching tags switched on (or your own tags).
  const turnOn = (list: PrefTag[], labels: unknown) => {
    for (const l of Array.isArray(labels) ? labels : []) {
      if (typeof l !== "string" || !l.trim() || l === "Not sure") continue;
      const hit = list.find((t) => t.label.toLowerCase() === l.trim().toLowerCase());
      if (hit) hit.on = true;
      else list.push(newTag(l, list));
    }
  };
  const quiz = read("tasteQuiz") ?? {};
  turnOn(p.notes.prefer, quiz.loves);
  turnOn(p.notes.avoid, quiz.dislikes);
  turnOn(p.processes.prefer, quiz.processes);
  turnOn(p.roasts.prefer, quiz.roasts);
  const tp = read("tastePrefs") ?? {};
  turnOn(p.roasters.prefer, tp.roasters?.prefer);
  turnOn(p.roasters.avoid, tp.roasters?.avoid);
  turnOn(p.origins.prefer, tp.origins?.prefer);
  turnOn(p.origins.avoid, tp.origins?.avoid);
  const dismissed = (read("dismissedSuggestions") ?? []).map((id: string) => (OLD_RULES[id] ? `${OLD_RULES[id].section}:${id}` : id));
  setSettings(db, 1, { prefs: p, dismissedSuggestions: dismissed });
  return true;
}

export { PREF_LISTS };
