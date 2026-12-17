// A coffee's elevation (owner's choices 2026-12-16): numbers in metres, a low and an optional high (a range, like
// CoffeeJSON's altitude `value` or `min`/`max`), shown and typed in each person's unit (settings.elevationUnit, m or ft).
// Old free-text values ("1,900 m", "1800-2000 masl", "5,000 ft") are read by parseElevation; a bare number is metres.

export type ElevationUnit = "m" | "ft";
export const M_PER_FT = 0.3048;
/** Highest elevation accepted, in metres (coffee grows below about 3,000 m; this leaves room for odd claims, not typos). */
export const MAX_ELEVATION_M = 5000;

export type Elevation = { elevationLow: number | null; elevationHigh: number | null };

// A number: plain digits, or digits grouped in threes by "," "." or a space ("1,900", "1.900", "1 900"), optionally with a
// short decimal part ("1900.5"). "1,8" (a European decimal of km, say) isn't a number here: it's left for the notes.
const NUM = String.raw`(\d{1,3}(?:[,.\s]\d{3})+|\d+)(?:\.(\d{1,2}))?`;
const UNIT = String.raw`(m|meters?|metres?|masl|m\.?\s?a\.?\s?s\.?\s?l\.?|msnm|ft|feet|foot)`;
const SEP = String.raw`(?:–|—|-|to|a|y|and|al)`;
// The whole text must be one number or a range, units on either end or both (the same unit); a few words of "about" may come first.
const WHOLE = new RegExp(String.raw`^(about|approx(?:imately|\.)?|around|ca\.?|c\.|circa|~|±)?\s*${NUM}\s*${UNIT}?\.?(?:\s*${SEP}\s*${NUM}\s*${UNIT}?\.?)?$`, "i");
const toNum = (int: string, dec?: string) => Number(int.replace(/[,.\s]/g, "") + (dec ? `.${dec}` : ""));
const isFt = (u?: string) => !!u && /^f/i.test(u);

/**
 * Elevation text as metres: "1,900 m", "1800-2000 masl", "1.800–2.000 msnm", "5,000 ft–6,000 ft", "1900" (no unit = metres).
 * `exact` is false when the text hedged ("about 1,900 m"): the number is read, and the text is worth keeping as written.
 * null when the text is anything else ("up to 1900 m", "1,8 km", "2 lots at 1900 m", "-120 m", "high"), above MAX_ELEVATION_M,
 * a range written top first ("2000–1800 m"), or a range whose ends name different units: such text is never guessed at (callers put it in the notes).
 */
export function parseElevation(text: string | null | undefined): { low: number; high: number | null; exact: boolean } | null {
  const t = (text ?? "").trim().replace(/\s+/g, " ");
  if (!t) return null;
  const m = WHOLE.exec(t);
  if (!m) return null;
  const [, hedge, i1, d1, u1, i2, d2, u2] = m;
  if (u1 && u2 && isFt(u1) !== isFt(u2)) return null;
  const ft = isFt(u2 ?? u1);
  const conv = (x: number) => (ft ? x * M_PER_FT : x);
  const low = conv(toNum(i1, d1));
  let high = i2 ? conv(toNum(i2, d2)) : null;
  if (!Number.isFinite(low) || (high != null && !Number.isFinite(high))) return null;
  // A range written top first ("2000–1800 m") isn't guessed at, as numbers in that order are refused.
  if (high != null && high < low) return null;
  if (high != null && high === low) high = null;
  if ((high ?? low) > MAX_ELEVATION_M) return null;
  return { low, high, exact: !hedge };
}

/**
 * Old elevation text as numbers, plus what to keep in the notes: the text itself when it couldn't be read, or was read
 * from a hedge ("about 1,900 m"). `where` names a blend's component ("Elevation (Kenya): …").
 */
export function readElevation(text: string | null | undefined, where?: string | null): Elevation & { note: string | null } {
  const t = (text ?? "").trim();
  const p = parseElevation(t);
  const e = p ? tidyElevation(p.low, p.high) : { elevationLow: null, elevationHigh: null };
  const label = `Elevation${where ? ` (${where})` : ""}`;
  const note = !t ? null : !p || e.elevationLow == null ? `${label}: ${t}` : !p.exact ? `${label} as written: ${t}` : null;
  return { ...e, note };
}

/** Metres in the person's unit (feet to the nearest foot, metres to the nearest metre). */
export const inUnit = (m: number, unit: ElevationUnit) => Math.round(unit === "ft" ? m / M_PER_FT : m);
/** A value typed in the person's unit, as metres (kept unrounded, so 6,000 ft shows as 6,000 ft again). */
export const fromUnit = (v: number, unit: ElevationUnit) => (unit === "ft" ? v * M_PER_FT : v);

/** "1,800–2,000 m" / "6,234 ft"; null when there's no low. */
export function fmtElevation(e: Partial<Elevation> | null | undefined, unit: ElevationUnit = "m"): string | null {
  if (e?.elevationLow == null) return null;
  const n = (m: number) => inUnit(m, unit).toLocaleString("en-US");
  const high = e.elevationHigh != null && e.elevationHigh > e.elevationLow ? e.elevationHigh : null;
  // Ends that round to the same figure show once ("1,900 m", not "1,900–1,900 m"); the stored numbers keep their precision.
  return `${n(e.elevationLow)}${high != null && n(high) !== n(e.elevationLow) ? `–${n(high)}` : ""} ${unit}`;
}

/** The middle of a range, or the one number: what charts plot. */
export const elevationMid = (e: Partial<Elevation> | null | undefined): number | null =>
  e?.elevationLow == null ? null : e.elevationHigh != null && e.elevationHigh > e.elevationLow ? (e.elevationLow + e.elevationHigh) / 2 : e.elevationLow;

/** A numeric pair that can be saved as given. Equal endpoints count as a single elevation. */
export function strictElevation(low: unknown, high: unknown): Elevation | null {
  const e = tidyElevation(low, high);
  return e.elevationLow === (low ?? null) && (e.elevationHigh === (high ?? null) || high === low) ? e : null;
}

/** Low and high checked: numbers within 0–MAX_ELEVATION_M, the high above the low (else dropped); a high without a low becomes the low. */
export function tidyElevation(low: unknown, high: unknown): Elevation {
  const ok = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= MAX_ELEVATION_M ? x : null);
  let l = ok(low), h = ok(high);
  if (l == null && h != null) { l = h; h = null; }
  if (l != null && h != null && h <= l) h = null;
  return { elevationLow: l, elevationHigh: h };
}

/**
 * Elevation groups for filters, group-by and Your coffee (owner's choice 2026-12-16): fixed bands in the person's unit, every
 * `settings.elevationBand` (null = DEFAULT_BAND for the unit). Labels read "1,500–1,749 m"; `bandStart` orders them.
 */
export const DEFAULT_BAND: Record<ElevationUnit, number> = { m: 250, ft: 1000 };
export const bandSize = (unit: ElevationUnit = "m", size?: number | null) => (size != null && size > 0 ? size : DEFAULT_BAND[unit]);
export function elevationBand(m: number, unit: ElevationUnit = "m", size?: number | null): string {
  const step = bandSize(unit, size), lo = Math.floor(inUnit(m, unit) / step) * step;
  return `${lo.toLocaleString("en-US")}–${(lo + step - 1).toLocaleString("en-US")} ${unit}`;
}
/** A band label's first number (commas dropped), for ordering; NaN for anything else. */
export const bandStart = (label: string) => Number((/^[\d,]+/.exec(label)?.[0] ?? "").replace(/,/g, "") || NaN);
/** For sorting bands low to high: the 0 band first, anything that isn't a band last. */
export const bandOrder = (label: string) => { const n = bandStart(label); return Number.isFinite(n) ? n : Infinity; };
