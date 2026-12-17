// A coffee's elevation (owner's choices 2026-12-16): numbers in metres, a low and an optional high (a range, like
// CoffeeJSON's altitude `value` or `min`/`max`), shown and typed in each person's unit (settings.elevationUnit, m or ft).
// Old free-text values ("1,900 m", "1800-2000 masl", "5,000 ft") are read by parseElevation; a bare number is metres.

export type ElevationUnit = "m" | "ft";
export const M_PER_FT = 0.3048;
/** Highest elevation accepted, in metres (coffee grows below about 3,000 m; this leaves room for odd claims, not typos). */
export const MAX_ELEVATION_M = 5000;

export type Elevation = { elevationLow: number | null; elevationHigh: number | null };

const toNum = (s: string) => Number(s.replace(/[,\s]/g, "").replace(/\.(?=\d{3}\b)/g, ""));

/**
 * Elevation text as metres: "1,900 m", "1800-2000 masl", "1.800–2.000 msnm", "5,000 ft", "about 1900" (no unit = metres).
 * null when there's no number or it isn't a sensible elevation (above MAX_ELEVATION_M, or a high below the low).
 */
export function parseElevation(text: string | null | undefined): { low: number; high: number | null } | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const m = /(\d[\d,.\s]*\d|\d)\s*(?:(?:–|—|-|to|a|y)\s*(\d[\d,.\s]*\d|\d))?\s*(m\b|meters?|metres?|masl|m\.?\s?a\.?\s?s\.?\s?l\.?|msnm|ft\b|feet|foot)?/i.exec(t);
  if (!m) return null;
  const ft = !!m[3] && /^f/i.test(m[3]);
  const conv = (x: number) => (ft ? x * M_PER_FT : x);
  let low = conv(toNum(m[1]));
  let high = m[2] ? conv(toNum(m[2])) : null;
  if (!Number.isFinite(low) || (high != null && !Number.isFinite(high))) return null;
  if (high != null && high < low) [low, high] = [high, low];
  if (high != null && high === low) high = null;
  if (low < 0 || (high ?? low) > MAX_ELEVATION_M) return null;
  return { low, high };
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
  return `${n(e.elevationLow)}${high != null ? `–${n(high)}` : ""} ${unit}`;
}

/** The middle of a range, or the one number: what charts plot. */
export const elevationMid = (e: Partial<Elevation> | null | undefined): number | null =>
  e?.elevationLow == null ? null : e.elevationHigh != null && e.elevationHigh > e.elevationLow ? (e.elevationLow + e.elevationHigh) / 2 : e.elevationLow;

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
