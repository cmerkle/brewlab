// Grind guide + positional grind converter.
//
// Conversion is POSITIONAL INTERPOLATION inside per-method ranges: a setting
// keeps its fractional position inside the source grinder's range for a brew
// method and maps to the same position in the target grinder's range for that
// method. Microns-per-click is never used for conversion.

// Order = finest to coarsest, as grind charts list them. "batch" is a drip coffee maker,
// "immersion" a French press (or Switch/Clever full immersion). Rapid Brewer last (OXO).
// Finest → coarsest (the order every table, list and picker uses).
export const METHODS = ["turkish", "espresso", "moka", "aeropress", "rapid", "pourover", "batch", "immersion", "coldbrew"] as const;
export type Method = (typeof METHODS)[number];

export const METHOD_LABELS: Record<Method, string> = {
  turkish: "Turkish",
  espresso: "Espresso",
  moka: "Moka pot",
  aeropress: "AeroPress",
  rapid: "Rapid Brewer",
  pourover: "Pour-over (V60)",
  batch: "Drip coffee maker",
  immersion: "French press / immersion",
  coldbrew: "Cold brew",
};

/** Kinds of brewer that brew by themselves once started (gear `automatic`): what a new one starts with. */
export const AUTOMATIC_KINDS: readonly string[] = ["batch-brewer"];

/** The grind category a kind of brewer uses by default (a brewer's own defaultMethod wins). */
export const CATEGORY_METHOD: Record<string, Method> = {
  "cone-dripper": "pourover",
  "flat-bottom-dripper": "pourover",
  "hybrid-dripper": "pourover",
  "immersion-dripper": "immersion",
  "aeropress": "aeropress",
  "rapid-brewer": "rapid",
  "french-press": "immersion",
  "moka-pot": "moka",
  "espresso-machine": "espresso",
  "batch-brewer": "batch",
  "cezve": "turkish",
  "cold-brew-maker": "coldbrew",
  "siphon": "pourover",
};

export interface GrindRange {
  low: number;
  high: number;
}

/** Stored on gear_items.grindRanges (JSON). All fields optional except methods. */
export interface GrindRanges {
  /** Human description of the scale, e.g. "rotations, 0.1 steps". */
  scale?: string;
  /** Physical min/max of the adjustment, used for clamping. */
  min?: number | null;
  max?: number | null;
  /**
   * The dial reading where the burrs touch (zero grind), on the dial as written. Grind moves for dose, roast and trials are a
   * percentage of the distance from here. Null or missing = not known: moves are sized from the method's range instead.
   */
  contactDial?: number | null;
  /** Operating limits for automatic recommendations, separate from the physical zero. */
  safeMin?: number | null;
  safeMax?: number | null;
  /** Rounding step in the grinder's own units (e.g. 1 click, 0.1 rotation, 1/3 setting). */
  step?: number | null;
  /** "thirds" = Fellow Ode style notation (5.1 = 5 + 1/3, 5.2 = 5 + 2/3). */
  notation?: "decimal" | "thirds";
  /** Optional secondary readout, e.g. K-Ultra dial = clicks ÷ 10. */
  dialDivisor?: number | null;
  /** Optional name of a separate adjustment that is recorded, but not converted. */
  secondaryLabel?: string;
  /** Native linear units, per category, for dose and roast adjustments. */
  adjustmentSpans?: Partial<Record<Method, number>>;
  direction?: "coarser-up" | "finer-up";
  methods: Partial<Record<Method, GrindRange>>;
  /** Per-method notes, e.g. why a combination doesn't work. */
  notes?: Partial<Record<Method, string>>;
  /** Brew methods this grinder can't do (unticked "can do" in the gear editor). Never have a range. */
  unsupported?: Method[];
}

/** Approximate particle size per method (µm), interpolated by the same position. */
export const METHOD_MICRONS: Record<Method, GrindRange> = {
  turkish: { low: 100, high: 200 },
  espresso: { low: 200, high: 300 },
  moka: { low: 350, high: 500 },
  aeropress: { low: 400, high: 550 },
  pourover: { low: 600, high: 750 },
  batch: { low: 550, high: 750 },
  immersion: { low: 700, high: 900 },
  coldbrew: { low: 850, high: 1100 },
  rapid: { low: 500, high: 650 },
};

export const DRAFT_NOTE =
  "Starting points from each grinder's ranges in Gear (where they come from is noted there) — dial in from here.";

export interface GrinderLike {
  id: string;
  name: string;
  category?: string | null;
  units?: string | null;
  grindRanges?: GrindRanges | null;
  grindUnitMigrationFactor?: number | null;
  grindUnitMigratedAt?: string | null;
  grindUnitMigrationVersion?: number | null;
}

/** Adapt a pre-migration active brew snapshot once its migrated grinder is loaded. */
export function activeGrindInCurrentUnits(value: number | null, grinder: GrinderLike | undefined, snapshotVersion?: number, migrationMarker?: string | null): number | null {
  if (value == null || grinder?.units !== "clicks" || !grinder.grindUnitMigrationFactor || !grinder.grindUnitMigratedAt) return value;
  const alreadyCurrent = migrationMarker !== undefined ? migrationMarker === grinder.grindUnitMigratedAt : (snapshotVersion ?? 0) >= (grinder.grindUnitMigrationVersion ?? 1);
  if (alreadyCurrent) return value;
  return Number((value * grinder.grindUnitMigrationFactor).toPrecision(15));
}

/** A grinder's ranges are whatever is saved on it — copied from the gear library when it was
    added (catalog/gear/*.json), or entered by the user. Nothing is hardcoded per model. */
export function effectiveRanges(g: GrinderLike): GrindRanges | null {
  return g.grindRanges ?? null;
}

/** Whether the grinder can be used for this brew method (all can, unless marked otherwise). */
export function canGrind(g: GrinderLike, m: Method): boolean {
  return !effectiveRanges(g)?.unsupported?.includes(m);
}

export function rangeFor(g: GrinderLike, m: Method): GrindRange | null {
  return canGrind(g, m) ? effectiveRanges(g)?.methods?.[m] ?? null : null;
}

/** Why a grinder has no range for a method: it can't do it, a note, or no data yet. */
export function missingRange(g: GrinderLike, m: Method): { reason: "unsupported" | "no-data"; message: string } {
  const note = noteFor(g, m);
  if (!canGrind(g, m)) return { reason: "unsupported", message: `${g.name} can't grind for ${METHOD_LABELS[m]}.${note ? ` ${note}` : ""}` };
  if (note) return { reason: "no-data", message: `${g.name}: ${note}` };
  return { reason: "no-data", message: `${g.name}: ${NO_DATA_MESSAGE}` };
}

export function noteFor(g: GrinderLike, m: Method): string | null {
  return effectiveRanges(g)?.notes?.[m] ?? null;
}

function roundTo(v: number, step: number | null | undefined): number {
  if (!step || step <= 0) return Math.round(v * 100) / 100;
  const r = Math.round(v / step) * step;
  return Math.round(r * 1000) / 1000;
}

/* Grind settings are plain numbers: exactly what you set on the grinder (88 clicks on a K-Ultra,
   50 clicks on a ZP6, 5.1 on a Fellow Ode). The math below works on the
   grinder's linear scale ("value"); the stored/typed number is the "dial" reading. They only
   differ for "thirds" notation (Ode: dial 5.1 = value 5⅓). */

/** Dial reading → linear value (Ode thirds: 5.1 → 5⅓). */
export function dialToValue(g: GrinderLike, dial: number): number {
  if (effectiveRanges(g)?.notation !== "thirds") return dial;
  const whole = Math.floor(dial + 1e-9);
  const sub = Math.min(Math.round((dial - whole) * 10), 2);
  return whole + sub / 3;
}

/** Linear value → dial reading, rounded to the grinder's step. */
export function valueToDial(g: GrinderLike, value: number): number {
  const r = effectiveRanges(g);
  if (r?.notation === "thirds") {
    let whole = Math.floor(value + 1e-6);
    let thirds = Math.round((value - whole) * 3);
    if (thirds === 3) { whole += 1; thirds = 0; }
    return whole + thirds / 10;
  }
  return roundTo(value, r?.step);
}

/** Round an automatic recommendation to a usable setting inside known operating limits. */
export function safeRecommendedDial(g: GrinderLike, value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const r = effectiveRanges(g);
  const min = Math.max(r?.min ?? -Infinity, r?.safeMin ?? -Infinity);
  const max = Math.min(r?.max ?? Infinity, r?.safeMax ?? Infinity);
  const step = r?.notation === "thirds" ? 1 / 3 : r?.step || 0.01;
  const minTick = Math.ceil((min - 1e-9) / step);
  const maxTick = Math.floor((max + 1e-9) / step);
  if (minTick > maxTick) return null;
  return valueToDial(g, Math.max(minTick, Math.min(maxTick, Math.round(value / step))) * step);
}

function stepDecimals(g: GrinderLike | null | undefined): number | null {
  const r = g ? effectiveRanges(g) : null;
  if (r?.notation === "thirds") return null;
  const step = r?.step;
  if (!step || step >= 1) return step ? 0 : null;
  return Math.min(Math.max(1, (String(step).split(".")[1] ?? "").length), 2);
}

/** The number alone, as the grinder shows it ("88", "5.0", "5.1", "15"). */
export function fmtGrindNumber(dial: number, g?: GrinderLike | null): string {
  const d = stepDecimals(g);
  if (d != null) return dial.toFixed(d);
  return String(Math.round(dial * 100) / 100);
}

/** Number plus the grinder's unit word, if it has one ("88 clicks", "5.0 rotations", "5.1"). */
export function fmtGrind(dial: number | null | undefined, g?: GrinderLike | null): string {
  if (dial == null || Number.isNaN(dial)) return "";
  const n = fmtGrindNumber(dial, g);
  return g?.units ? `${n} ${g.units}` : n;
}

/**
 * A grind movement in the grinder's own units ("4 clicks coarser", "0.3 rotations finer", "2/3 setting coarser"). `move` is on the
 * linear scale with positive = coarser (as dose and roast moves are), rounded to the grinder's step; "" when it rounds to nothing.
 */
export function fmtGrindMove(move: number, g?: GrinderLike | null): string {
  if (!Number.isFinite(move) || !move) return "";
  const r = g ? effectiveRanges(g) : null;
  const word = move > 0 ? "coarser" : "finer";
  const unit = g?.units ? ` ${g.units}` : "";
  if (r?.notation === "thirds") {
    const thirds = Math.round(Math.abs(move) * 3);
    if (!thirds) return "";
    const whole = Math.floor(thirds / 3), rest = thirds % 3;
    return `${whole ? whole : ""}${rest ? `${whole ? " " : ""}${rest}/3` : ""}${unit} ${word}`;
  }
  const step = r?.step || 0.01;
  const amount = Math.round(Math.abs(move) / step) * step;
  if (!amount) return "";
  const d = stepDecimals(g);
  return `${d == null ? String(Math.round(amount * 100) / 100) : amount.toFixed(d)}${unit} ${word}`;
}

/** Optional continuous numbered-dial reading for grinders whose clicks map to dial numbers. */
export function fmtDialReference(dial: number | null | undefined, g?: GrinderLike | null): string | null {
  const divisor = g?.units === "clicks" ? effectiveRanges(g)?.dialDivisor : null;
  if (dial == null || !Number.isFinite(dial) || !divisor || divisor <= 0) return null;
  return `${Math.round(dial / divisor * 100) / 100} dial units from zero`;
}

/** Kept for callers that think in linear values: value → "88 clicks". */
export function formatSetting(g: GrinderLike, value: number): string {
  return fmtGrind(valueToDial(g, value), g);
}

/**
 * Parse a recorded grind-setting string into a number in the grinder's units.
 * Handles "5.0 rotations", "ZP6: 4.5-5" (range → midpoint), "72 clicks (dial 7.2)",
 * and Ode thirds notation ("setting 5.1" → 5⅓).
 */
export function parseSetting(text: string | null | undefined, g?: GrinderLike | null): number | null {
  if (!text) return null;
  let s = String(text);
  // Drop a leading "Grinder name:" prefix and any parenthetical readouts.
  if (g?.name && s.toLowerCase().startsWith(g.name.toLowerCase())) s = s.slice(g.name.length);
  s = s.replace(/^[^:]*:/, "").replace(/\([^)]*\)/g, " ");
  const range = s.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/);
  const fix = (n: number) => {
    if (g && effectiveRanges(g)?.notation === "thirds") {
      const whole = Math.floor(n);
      const frac = Math.round((n - whole) * 10);
      return whole + Math.min(frac, 2) / 3;
    }
    return n;
  };
  if (range) return (fix(parseFloat(range[1])) + fix(parseFloat(range[2]))) / 2;
  const one = s.match(/\d+(?:\.\d+)?/);
  return one ? fix(parseFloat(one[0])) : null;
}

/** Legacy text ("72 clicks (dial 7.2)", "ZP6: 4.5-5", "setting 5.1") or a number → dial number. */
export function toGrindNumber(x: unknown, g?: GrinderLike | null): number | null {
  if (x == null || x === "") return null;
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  const s = String(x).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  const v = parseSetting(s, g);
  if (v == null) return null;
  return g ? valueToDial(g, v) : Math.round(v * 1000) / 1000;
}

export type ConvertResult =
  | {
      ok: true;
      /** Dial number on the target grinder. */
      value: number;
      display: string;
      position: number;
      clamped: boolean;
      warning?: string;
    }
  | { ok: false; reason: "no-data" | "unsupported" | "no-source" | "out-of-range" | "invalid"; message: string; grinderId: string };

export const NO_DATA_MESSAGE = "No conversion data yet — add starting ranges for this grinder";

/** Check the source once, including when there are no target grinders. */
export function conversionSourceError(dial: number, from: GrinderLike, m: Method): Extract<ConvertResult, { ok: false }> | null {
  const src = rangeFor(from, m);
  if (!src) {
    const why = missingRange(from, m);
    return { ok: false, reason: why.reason === "no-data" ? "no-source" : "unsupported", message: why.message, grinderId: from.id };
  }
  const value = dialToValue(from, dial);
  if (!Number.isFinite(value)) return { ok: false, reason: "invalid", message: "Enter a valid grind setting.", grinderId: from.id };
  if (src.low === src.high) return { ok: false, reason: "no-source", message: `${from.name} has only one starting setting for ${METHOD_LABELS[m]}; a range is needed for conversion.`, grinderId: from.id };
  if (value < Math.min(src.low, src.high) - 1e-9 || value > Math.max(src.low, src.high) + 1e-9) {
    return { ok: false, reason: "out-of-range", grinderId: from.id,
      message: `${fmtGrind(dial, from)} is outside ${from.name}'s configured ${METHOD_LABELS[m]} range (${formatSetting(from, src.low)}–${formatSetting(from, src.high)}). Results are extrapolated and may be less reliable.` };
  }
  return null;
}

/** Convert a dial number on `from` for brew method `m` to a dial number on `to`. */
export function convertSetting(dial: number, from: GrinderLike, to: GrinderLike, m: Method): ConvertResult {
  const error = conversionSourceError(dial, from, m);
  if (error && error.reason !== "out-of-range") return error;
  const value = dialToValue(from, dial);
  const src = rangeFor(from, m)!;
  const dst = rangeFor(to, m);
  if (!dst) {
    const why = missingRange(to, m);
    return { ok: false, reason: why.reason, message: why.reason === "no-data" ? NO_DATA_MESSAGE : why.message, grinderId: to.id };
  }
  if (dst.low === dst.high) return { ok: false, reason: "no-data", message: `${to.name} has only one starting setting for ${METHOD_LABELS[m]}; a range is needed for conversion.`, grinderId: to.id };
  const span = src.high - src.low;
  const position = (value - src.low) / span;
  const reversed = (effectiveRanges(from)?.direction === "finer-up") !== (effectiveRanges(to)?.direction === "finer-up");
  let out = dst.low + (reversed ? 1 - position : position) * (dst.high - dst.low);
  const r = effectiveRanges(to);
  const min = Math.max(r?.min ?? -Infinity, r?.safeMin ?? -Infinity);
  const max = Math.min(r?.max ?? Infinity, r?.safeMax ?? Infinity);
  let clamped = false;
  if (out < min) { out = min; clamped = true; }
  if (out > max) { out = max; clamped = true; }
  const outDial = safeRecommendedDial(to, out);
  if (outDial == null) return { ok: false, reason: "invalid", message: `${to.name} has no valid setting within its configured limits.`, grinderId: to.id };
  return { ok: true, value: outDial, display: fmtGrind(outDial, to), position, clamped, ...(error ? { warning: error.message } : {}) };
}

/** Starting recommendation for a grinder & method: midpoint of the range. */
export function recommend(g: GrinderLike, m: Method):
  | { ok: true; low: string; high: string; start: string; microns: GrindRange; startValue: number }
  | { ok: false; message: string; reason: "unsupported" | "no-data" } {
  const r = rangeFor(g, m);
  if (!r) {
    const why = missingRange(g, m);
    return { ok: false, reason: why.reason, message: why.reason === "no-data" ? NO_DATA_MESSAGE : why.message };
  }
  if (r.low === 0 && r.high === 0) return { ok: false, reason: "no-data", message: `${g.name} has no verified starting range for ${METHOD_LABELS[m]}.` };
  const mid = safeRecommendedDial(g, (r.low + r.high) / 2);
  if (mid == null) return { ok: false, reason: "no-data", message: `${g.name} has no valid setting within its configured limits.` };
  return {
    ok: true,
    low: formatSetting(g, r.low),
    high: formatSetting(g, r.high),
    start: fmtGrind(mid, g),
    startValue: mid,
    microns: METHOD_MICRONS[m],
  };
}

/** Validate user-entered ranges. Returns an error message naming the method, or null. */
export function validateRanges(methods: Partial<Record<Method, { low?: number | null; high?: number | null }>>): string | null {
  for (const m of METHODS) {
    const r = methods[m];
    if (!r) continue;
    const hasLow = r.low != null && !Number.isNaN(r.low);
    const hasHigh = r.high != null && !Number.isNaN(r.high);
    if (hasLow !== hasHigh) return `${METHOD_LABELS[m]}: enter both a low and a high value, or leave both empty.`;
    if (hasLow && hasHigh && (r.low as number) > (r.high as number))
      return `${METHOD_LABELS[m]}: the low value (${r.low}) is above the high value (${r.high}).`;
  }
  return null;
}

/* ------------------------------ dose → grind nudge ------------------------------ */

/** Percentages of the starting grind position, stored by grinder and method. */
export type GrindPercentages = Record<string, Partial<Record<Method, number>>>;
export const savedGrindPercentage = (percentages: GrindPercentages | undefined, id: string, method: Method): number | undefined =>
  Object.hasOwn(percentages ?? {}, id) ? percentages?.[id]?.[method] : undefined;

export interface DoseNudge {
  enabled: boolean;
  percent: number;
  methods: Method[];
  coefficients?: Partial<Record<Method, number>>;
  /** Percentage of the starting dial position per doubling, by grinder and method. */
  percentages?: GrindPercentages;
}
/** Defaults: drip methods, where a bigger bed drains slower and wants a coarser grind. */
export const DEFAULT_DOSE_NUDGE: DoseNudge = { enabled: true, percent: 20, methods: ["rapid", "pourover", "batch"], coefficients: { rapid: 20, pourover: 40, batch: 40, espresso: 0, aeropress: 0, moka: 0, immersion: 0, coldbrew: 0, turkish: 0 } };

/** How far the dose nudge moves the grind, in % of the adjustment span (0 = not at all). */
export function dosePercent(m: Method, recipeDoseG: number, doseG: number, cfg: DoseNudge = DEFAULT_DOSE_NUDGE): number {
  const coefficient = cfg.coefficients?.[m] ?? cfg.percent;
  if (!cfg.enabled || !(coefficient > 0) || !cfg.methods.includes(m)) return 0;
  return coefficient * doseDoublings(recipeDoseG, doseG);
}

const doseDoublings = (from: number, to: number) =>
  Number.isFinite(from) && Number.isFinite(to) && from > 0 && to > 0 ? Math.log2(to / from) : 0;

export function adjustmentSpan(g: GrinderLike, m: Method): number | null {
  if (!canGrind(g, m)) return null;
  const span = effectiveRanges(g)?.adjustmentSpans?.[m];
  if (span != null && Number.isFinite(span) && span > 0) return span;
  const range = rangeFor(g, m);
  return range && range.high > range.low ? range.high - range.low : null;
}

/** Translate the older automatic coefficients into percentages of the actual setting. */
export function dosePercentagePerDoubling(g: GrinderLike, m: Method, cfg: DoseNudge): number {
  return savedGrindPercentage(cfg.percentages, g.id, m)
    ?? (cfg.coefficients?.[m] ?? cfg.percent) / 4;
}

export function doseGrindMove(g: GrinderLike, m: Method, dial: number, from: number, to: number, cfg: DoseNudge): number {
  if (!cfg.enabled || !cfg.methods.includes(m) || !canGrind(g, m)) return 0;
  return grindMagnitude(g, dial) * dosePercentagePerDoubling(g, m, cfg) * doseDoublings(from, to) / 100;
}

/** The burr-contact reading, if known (null = not set: 0 is assumed, see `grindMagnitude`). */
export function contactDial(g: GrinderLike): number | null {
  const c = effectiveRanges(g)?.contactDial;
  return c != null && Number.isFinite(c) ? c : null;
}

/** True when grind moves for this grinder rest on the assumed contact point of 0 (Brew setup and Settings say so). */
export const contactAssumed = (g: GrinderLike | null | undefined): boolean => !!g && contactDial(g) == null;

/**
 * The size of a setting that percentages are taken of: the distance from burr contact on the linear scale. Owner's choice
 * 2026-12-21: when the contact point isn't known, the burrs are assumed to touch at 0 (the person is told to calibrate it).
 */
export function grindMagnitude(g: GrinderLike, dial: number): number {
  return Math.abs(dialToValue(g, dial) - dialToValue(g, contactDial(g) ?? 0));
}

/** Size a trial from the actual setting, rounding to a move the grinder can make. */
export function trialGrindMove(g: GrinderLike, m: Method, dial: number, percent: number): number | null {
  if (!canGrind(g, m) || !Number.isFinite(dial) || !percent) return null;
  const r = effectiveRanges(g);
  const step = r?.notation === "thirds" ? 1 / 3 : r?.step ?? 0.01;
  const ticks = grindMagnitude(g, dial) * Math.abs(percent) / 100 / step;
  return Math.max(1, Math.round(ticks + 1e-9)) * step;
}

/**
 * Move by `percent` of the adjustment span (positive is coarser). Method ranges are starting points.
 * Only the physical and operating limits constrain the result. Return null if no step is possible
 * in the requested direction, including for an imported setting outside today's operating limits.
 */
export function shiftGrind(g: GrinderLike, m: Method, dial: number, percent: number, minSteps = 0): { dial: number; delta: number } | null {
  if (!percent || !Number.isFinite(percent)) return null;
  const span = adjustmentSpan(g, m);
  if (!span) return null;
  const er = effectiveRanges(g);
  const step = er?.notation === "thirds" ? 1 / 3 : er?.step ?? 0;
  return moveGrind(g, dial, Math.sign(percent) * Math.max(Math.abs(percent) * span / 100, minSteps * step));
}

/** Round once after adding the desired movements in linear units. Positive moves coarser. */
export function moveGrind(g: GrinderLike, dial: number, move: number): { dial: number; delta: number } | null {
  if (!move) return null;
  const signed = effectiveRanges(g)?.direction === "finer-up" ? -move : move;
  const from = dialToValue(g, dial);
  const out = safeRecommendedDial(g, from + signed);
  if (out == null) return null;
  const delta = Math.round((dialToValue(g, out) - from) * 1000) / 1000;
  if (Math.sign(delta) !== Math.sign(signed)) return null;
  return { dial: out, delta };
}

/**
 * Grind for a different dose than the recipe's: the chosen methods move coarser (bigger dose) or
 * finer (smaller dose) by `cfg.percent` of the method range per doubling. Returns null when
 * nothing changes (turned off, other methods, no range, same dose, or the step rounds it away).
 */
export function doseAdjustedGrind(
  g: GrinderLike, m: Method, dial: number, recipeDoseG: number, doseG: number, cfg: DoseNudge = DEFAULT_DOSE_NUDGE,
): { dial: number; delta: number } | null {
  return shiftGrind(g, m, dial, dosePercent(m, recipeDoseG, doseG, cfg));
}

/* ------------------------------ roast level → grind nudge ------------------------------ */

/**
 * How Brew setup adjusts the grind for the bag's roast (a setting: More → Settings). Each roast
 * level has a legacy offset (negative = finer): the data's `grindShift`
 * (catalog/coffee-vocab.json) unless `shifts` has your own. The grind moves by the bag's shift minus
 * the shift of the roast the recipe was written for — the recipe's own roast, else `baseline`.
 */
export interface RoastNudge { enabled: boolean; baseline: string; shifts: Record<string, number>; methods: Method[]; percentages?: GrindPercentages }
/** Off by default: the data's shifts are a rule of thumb, not published numbers. */
export const DEFAULT_ROAST_NUDGE: RoastNudge = { enabled: false, baseline: "medium-light", shifts: {}, methods: [...METHODS] };
export interface RoastShiftLevel { id: string; label: string; grindShift?: number }

/** A roast level's shift: yours if set, else the data's. */
export const roastShift = (level: RoastShiftLevel, cfg: RoastNudge = DEFAULT_ROAST_NUDGE): number => cfg.shifts[level.id] ?? level.grindShift ?? 0;

/**
 * The roast part of the grind adjustment: % of the method range for a bag of roast `bag` brewed with
 * a recipe written for `recipe` (null = the baseline). Null when off, not this method, the bag has
 * no known roast level, or the two shifts are the same.
 */
export function roastPercent<L extends RoastShiftLevel>(
  m: Method, bag: L | null, recipe: L | null, levels: L[], cfg: RoastNudge = DEFAULT_ROAST_NUDGE,
): { percent: number; from: L; assumed: boolean } | null {
  if (!cfg.enabled || !cfg.methods.includes(m) || !bag) return null;
  const from = recipe ?? levels.find((l) => l.id === cfg.baseline) ?? null;
  if (!from) return null;
  const percent = roastShift(bag, cfg) - roastShift(from, cfg);
  return percent ? { percent, from, assumed: !recipe } : null;
}

/** Convert a legacy roast offset to a percentage of the starting dial position. */
export const roastOffsetPercentage = (offset: number) => offset / 2;

export function roastNudgePercentage<L extends RoastShiftLevel>(
  g: GrinderLike, m: Method, bag: L | null, recipe: L | null, levels: L[], cfg: RoastNudge,
): { percent: number; from: L; assumed: boolean } | null {
  if (!cfg.enabled || !cfg.methods.includes(m) || !bag || !canGrind(g, m)) return null;
  const from = recipe ?? levels.find((l) => l.id === cfg.baseline);
  if (!from) return null;
  const entered = savedGrindPercentage(cfg.percentages, g.id, m);
  const percent = entered != null
    ? entered * (levels.findIndex((l) => l.id === bag.id) - levels.findIndex((l) => l.id === from.id))
    : roastOffsetPercentage(roastShift(bag, cfg) - roastShift(from, cfg));
  return percent ? { percent, from, assumed: !recipe } : null;
}

/** Movement from the recipe's roast to the bag's roast, positive toward coarser. */
export function roastGrindMove<L extends RoastShiftLevel>(
  g: GrinderLike, m: Method, dial: number, bag: L | null, recipe: L | null, levels: L[], cfg: RoastNudge,
): { move: number; from: L; assumed: boolean } | null {
  const nudge = roastNudgePercentage(g, m, bag, recipe, levels, cfg);
  return nudge ? { move: grindMagnitude(g, dial) * nudge.percent / 100, from: nudge.from, assumed: nudge.assumed } : null;
}

/** A setting moved to the same place in the same grinder's range for another method; null when either range is missing. */
export function settingForMethod(dial: number, g: GrinderLike, from: Method, to: Method): number | null {
  const range = rangeFor(g, to);
  if (!range || !rangeFor(g, from)) return null;
  const r = convertSetting(dial, g, { ...g, grindRanges: { ...g.grindRanges!, methods: { ...g.grindRanges!.methods, [from]: range } } }, from);
  return r.ok ? r.value : null;
}
