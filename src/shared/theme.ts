/**
 * Colour themes (Settings → App → Appearance): a preset for the surfaces plus an optional accent of your own.
 * Saved per person (`settings.appearance`); light or dark stays a per-device choice. Everything here is pure, so the
 * browser can apply it and the tests can check contrast: text and muted text stay readable on every preset, and a
 * custom accent is darkened (light) or lightened (dark) until its button text, its marks on a card and the chart
 * colour derived from it are readable.
 */

export type Mode = "light" | "dark";
export interface Surfaces {
  bg: string; surface: string; surface2: string; line: string; text: string; muted: string;
  /** The translucent title/tab bar. */
  bar: string;
  chartTrack: string;
}
export interface Preset { id: string; label: string; light: Surfaces; dark: Surfaces }

export const THEME_PRESETS = [
  {
    id: "neutral", label: "Neutral",
    light: { bg: "#f2f2f7", surface: "#ffffff", surface2: "#f2f2f7", line: "#d8d8dc", text: "#111113", muted: "#636366", bar: "rgba(249, 249, 249, .94)", chartTrack: "#e9e9ee" },
    dark: { bg: "#000000", surface: "#1c1c1e", surface2: "#2c2c2e", line: "#38383a", text: "#f5f5f7", muted: "#a5a5ac", bar: "rgba(22, 22, 24, .94)", chartTrack: "#2c2c2e" },
  },
  {
    // Brewlab's colours before the 0.13 refresh, exactly.
    id: "classic", label: "Classic",
    light: { bg: "#f5f0ea", surface: "#ffffff", surface2: "#fbf8f4", line: "#e8dfd5", text: "#241a13", muted: "#6b5e53", bar: "rgba(245, 240, 234, .94)", chartTrack: "#efe7de" },
    dark: { bg: "#12100e", surface: "#1d1916", surface2: "#252019", line: "#2f2822", text: "#f3ece5", muted: "#a99a8c", bar: "rgba(18, 16, 14, .94)", chartTrack: "#2a241e" },
  },
  {
    id: "warm", label: "Warm",
    light: { bg: "#f4efe9", surface: "#fffcf8", surface2: "#efe8e0", line: "#ddd3c7", text: "#1c1713", muted: "#665a50", bar: "rgba(250, 246, 241, .94)", chartTrack: "#ece4da" },
    dark: { bg: "#100d0b", surface: "#1f1a17", surface2: "#2d2622", line: "#40362f", text: "#f7f1ea", muted: "#b3a79c", bar: "rgba(26, 22, 19, .94)", chartTrack: "#2d2622" },
  },
  {
    id: "slate", label: "Slate",
    light: { bg: "#eef1f5", surface: "#ffffff", surface2: "#e7ebf0", line: "#d0d7de", text: "#0f1720", muted: "#56606c", bar: "rgba(246, 248, 250, .94)", chartTrack: "#e3e8ee" },
    dark: { bg: "#0b0f14", surface: "#161b22", surface2: "#212830", line: "#30363d", text: "#eef2f6", muted: "#9aa5b1", bar: "rgba(17, 22, 28, .94)", chartTrack: "#212830" },
  },
  {
    id: "graphite", label: "Graphite",
    light: { bg: "#e5e5ea", surface: "#f7f7f9", surface2: "#e5e5ea", line: "#c7c7cc", text: "#111113", muted: "#5b5b60", bar: "rgba(240, 240, 243, .94)", chartTrack: "#dcdce1" },
    dark: { bg: "#1c1c1e", surface: "#2c2c2e", surface2: "#3a3a3c", line: "#48484a", text: "#f5f5f7", muted: "#aeaeb5", bar: "rgba(36, 36, 38, .94)", chartTrack: "#3a3a3c" },
  },
  {
    id: "espresso", label: "Espresso",
    light: { bg: "#ede4da", surface: "#faf5ef", surface2: "#e6dbcf", line: "#d3c4b4", text: "#20150e", muted: "#5f4e40", bar: "rgba(240, 232, 223, .94)", chartTrack: "#e2d6c8" },
    dark: { bg: "#1a120d", surface: "#2a1e17", surface2: "#36281f", line: "#4a382c", text: "#f8efe6", muted: "#c0ab98", bar: "rgba(34, 24, 18, .94)", chartTrack: "#36281f" },
  },
  {
    id: "sage", label: "Sage",
    light: { bg: "#eef2ec", surface: "#fbfdfa", surface2: "#e5ebe2", line: "#cfd9cb", text: "#121a12", muted: "#55625a", bar: "rgba(244, 247, 242, .94)", chartTrack: "#e1e8dd" },
    dark: { bg: "#0d120f", surface: "#18201b", surface2: "#222c25", line: "#334036", text: "#eef4ef", muted: "#9fb0a4", bar: "rgba(20, 27, 22, .94)", chartTrack: "#222c25" },
  },
  {
    id: "ocean", label: "Ocean",
    light: { bg: "#ebf1f7", surface: "#fafcff", surface2: "#e1e9f2", line: "#c9d6e3", text: "#0d1826", muted: "#506176", bar: "rgba(242, 246, 251, .94)", chartTrack: "#dde6f0" },
    dark: { bg: "#08111c", surface: "#121e2c", surface2: "#1b2a3b", line: "#2a3c51", text: "#eaf2fb", muted: "#97a9be", bar: "rgba(14, 24, 36, .94)", chartTrack: "#1b2a3b" },
  },
  {
    id: "rose", label: "Rosé",
    light: { bg: "#f6eeee", surface: "#fffafa", surface2: "#f0e4e4", line: "#e0cfcf", text: "#1f1314", muted: "#68545a", bar: "rgba(250, 244, 244, .94)", chartTrack: "#eddfdf" },
    dark: { bg: "#150d0f", surface: "#22181b", surface2: "#2e2226", line: "#423238", text: "#f8eef0", muted: "#b9a3aa", bar: "rgba(29, 20, 23, .94)", chartTrack: "#2e2226" },
  },
  {
    id: "midnight", label: "Midnight",
    light: { bg: "#ecebf5", surface: "#fbfbff", surface2: "#e3e2f0", line: "#cdcbe0", text: "#13121f", muted: "#575670", bar: "rgba(243, 242, 250, .94)", chartTrack: "#e0dfee" },
    dark: { bg: "#0b0a16", surface: "#16152a", surface2: "#201f38", line: "#302e4d", text: "#efeefb", muted: "#a3a1c2", bar: "rgba(17, 16, 34, .94)", chartTrack: "#201f38" },
  },
] as const satisfies readonly Preset[];
export type PresetId = (typeof THEME_PRESETS)[number]["id"];
export const PRESET_IDS = THEME_PRESETS.map((p) => p.id) as [PresetId, ...PresetId[]];

/** Ready-made accents offered next to the colour picker (null = Brewlab's copper). */
export const ACCENT_SWATCHES: { label: string; hex: string | null }[] = [
  { label: "Copper", hex: null },
  { label: "Blue", hex: "#0a84ff" },
  { label: "Teal", hex: "#30b0c7" },
  { label: "Green", hex: "#34c759" },
  { label: "Orange", hex: "#ff9f0a" },
  { label: "Red", hex: "#ff453a" },
  { label: "Pink", hex: "#ff375f" },
  { label: "Purple", hex: "#bf5af2" },
  { label: "Indigo", hex: "#5e5ce6" },
  { label: "Mint", hex: "#63e6be" },
  { label: "Yellow", hex: "#ffd60a" },
  { label: "Brown", hex: "#a2845e" },
];

export interface Appearance { preset: PresetId; accent: string | null }
/** New installs and people who never picked colours: Classic (Brewlab's warm browns) with Copper, accent null (owner's choice, 2026-12-15). */
export const DEFAULT_APPEARANCE: Appearance = { preset: "classic", accent: null };

/** Brewlab's own copper, tuned by hand per mode (and its chart colour, validated for Insights). */
const COPPER = {
  light: { accent: "#8a5530", ink: "#ffffff", chart: "#a85a22" },
  dark: { accent: "#dba476", ink: "#1a120c", chart: "#cf7f3e" },
} as const;

/* ------------------------------ colour math ------------------------------ */

type RGB = [number, number, number];
export const HEX = /^#[0-9a-f]{6}$/i;
export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex([r, g, b]: RGB): string {
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}
/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio (1–21). */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** `a` moved `t` (0–1) of the way towards `b`. */
export function mix(a: string, b: string, t: number): string {
  const [p, q] = [hexToRgb(a), hexToRgb(b)];
  return rgbToHex([0, 1, 2].map((i) => p[i] + (q[i] - p[i]) * t) as RGB);
}
/** A translucent fill (`r, g, b, alpha` as in the CSS tokens) laid over a solid colour. */
export function over(fill: [number, number, number, number], base: string): string {
  const b = hexToRgb(base);
  return rgbToHex([0, 1, 2].map((i) => fill[i] * fill[3] + b[i] * (1 - fill[3])) as RGB);
}
/** Move `hex` towards black (or white) in small steps until `ok` holds — the hue stays, only the lightness moves. */
function adjust(hex: string, towards: "#000000" | "#ffffff", ok: (c: string) => boolean): string {
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const c = mix(hex, towards, t);
    if (ok(c)) return c;
  }
  return towards;
}

/* ------------------------------ the theme ------------------------------ */

export const presetOf = (id: string | null | undefined): Preset => THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[0];

/**
 * `accentText`: the accent as text — links, tinted buttons (accent text on `accentSoft`) and chips that are on — moved
 * until it's readable (4.5:1) on the card and on its own wash.
 */
/** `corrPos` / `corrNeg`: the two ends of a correlation (a diverging pair: the chart colour and its opposite hue; a grey accent uses Copper's). */
/**
 * `distInk`: the number colour on each answer-spread shade (`DIST_STEPS`): the text colour or the card colour, whichever reads better
 * on it, else black or white when neither reaches 4.5:1 (a mid shade of some accents). tests/theme.test.mjs holds 4.5:1 everywhere.
 */
export interface Palette extends Surfaces { accent: string; accentInk: string; accentSoft: string; accentText: string; sel: string; selText: string; chart: string; corrPos: string; corrNeg: string; distInk: string[]; adjusted: boolean }
function distInk(chart: string, s: Surfaces): string[] {
  const best = (bg: string, cs: string[]) => cs.reduce((a, c) => (contrast(c, bg) > contrast(a, bg) ? c : a));
  return DIST_STEPS.map((t) => {
    const bg = mixOklab(s.surface, chart, t / 100), ink = best(bg, [s.text, s.surface]);
    return contrast(ink, bg) >= 4.5 ? ink : best(bg, ["#000000", "#ffffff"]);
  });
}
/**
 * What's picked (a segment, tab, chip, tag, quick ratio): `sel` behind `selText`. Dark: the accent's wash. Light: a stronger tint,
 * since the wash is hardly there on the grey track of a segmented control; the text moves until it reads (4.5:1).
 */
function selection(accent: string, soft: string, accentText: string, s: Surfaces, mode: Mode): { sel: string; selText: string } {
  if (mode === "dark") return { sel: soft, selText: accentText };
  const sel = mix(s.surface, accent, 0.28);
  return { sel, selText: adjust(accent, "#000000", (c) => contrast(c, sel) >= 4.5) };
}
const textOn = (accent: string, soft: string, s: Surfaces, mode: Mode) =>
  adjust(accent, mode === "light" ? "#000000" : "#ffffff", (c) => [soft, s.surface, s.surface2, s.bg].every((b) => contrast(c, b) >= 4.5)); // links also sit on --surface-2 panels

/**
 * The colours for one mode. A custom accent must carry its button text (≥ 4.5:1 against white in light mode, against
 * near-black in dark) and read as a mark on a card (≥ 3:1); the chart colour must reach 3:1 on the card. `adjusted`
 * says the accent had to move to get there.
 */
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
/** OKLab of a colour: lightness and the two colour axes. */
export function toOklab(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((v) => lin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q];
}
function fromOklab([L, A, B]: [number, number, number], clamp = false): [number, number, number] | null {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, q = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * q, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * q, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * q];
  return clamp || rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4) ? (rgb.map((v) => Math.round(gam(Math.min(1, Math.max(0, v))) * 255)) as [number, number, number]) : null;
}
/** `a` moved `t` (0–1) of the way towards `b` in OKLab — what CSS `color-mix(in oklab, …)` does. */
export function mixOklab(a: string, b: string, t: number): string {
  const p = toOklab(a), q = toOklab(b);
  return rgbToHex(fromOklab([0, 1, 2].map((i) => p[i] + (q[i] - p[i]) * t) as [number, number, number], true)!);
}
/**
 * Insights' answer-spread bars: the share of the chart colour (%) mixed into the card for stops 1–5. Held apart by
 * tests/theme.test.mjs: neighbouring steps differ visibly on every preset and accent, the strongest is a 3:1 mark.
 */
export const DIST_STEPS = [20, 38, 56, 76, 100] as const;

/** Chart marks need colour: an accent weaker than CHART_CHROMA is given that chroma (same hue and lightness, as far as sRGB allows). Greys stay grey. */
const CHART_CHROMA = 0.1;
export function chartBase(hex: string): string {
  const [L, A, B] = toOklab(hex), c = Math.hypot(A, B);
  if (c >= CHART_CHROMA || c < 0.02) return hex;
  for (let k = CHART_CHROMA; k > c; k -= 0.005) { const rgb = fromOklab([L, (A / c) * k, (B / c) * k]); if (rgb) return rgbToHex(rgb); }
  return hex;
}

/** The opposite hue (OKLab a/b flipped), same lightness, chroma kept as far as sRGB allows. A grey stays itself. */
export function oppositeHue(hex: string): string {
  const [L, A, B] = toOklab(hex), c = Math.hypot(A, B);
  if (c < 0.02) return hex;
  for (let k = c; k > 0.02; k -= 0.005) { const rgb = fromOklab([L, (-A / c) * k, (-B / c) * k]); if (rgb) return rgbToHex(rgb); }
  return hex;
}
/** A correlation's two ends: the chart colour (Copper's when it's grey, which has no opposite) and its opposite hue, each 3:1 on the card. */
function corrPair(chart: string, s: Surfaces, mode: Mode): { corrPos: string; corrNeg: string } {
  const [, A, B] = toOklab(chart);
  const pos = Math.hypot(A, B) < 0.02 ? COPPER[mode].chart : chart;
  const readable = (c: string) => adjust(c, mode === "light" ? "#000000" : "#ffffff", (x) => contrast(x, s.surface) >= 3);
  return { corrPos: readable(pos), corrNeg: readable(oppositeHue(pos)) };
}

/** Limit the card wash when an accent approaches the contrast bounds of a preset. */
function cardWash(s: Surfaces, mode: Mode, accent: string, chart: string) {
  const wash = mix(s.surface, accent, mode === "light" ? 0.12 : 0.2);
  for (let t = 0; t < 1; t += 0.05) {
    const bg = mix(wash, s.surface, t);
    if (contrast(s.muted, bg) >= 4.5 && contrast(accent, bg) >= 3 && contrast(chart, bg) >= 3) return bg;
  }
  return s.surface;
}

export function palette(a: Appearance | null | undefined, mode: Mode): Palette {
  const s = presetOf(a?.preset)[mode];
  const pick = a?.accent && HEX.test(a.accent) ? a.accent.toLowerCase() : null;
  if (!pick) {
    const c = COPPER[mode];
    const soft = cardWash(s, mode, c.accent, c.chart);
    return { ...s, accent: c.accent, accentInk: c.ink, accentSoft: soft, accentText: textOn(c.accent, soft, s, mode), ...selection(c.accent, soft, textOn(c.accent, soft, s, mode), s, mode), chart: c.chart, ...corrPair(c.chart, s, mode), distInk: distInk(c.chart, s), adjusted: false };
  }
  const accent = mode === "light"
    ? adjust(pick, "#000000", (c) => contrast(c, "#ffffff") >= 4.5 && contrast(c, s.surface) >= 3)
    : adjust(pick, "#ffffff", (c) => contrast(c, "#111111") >= 4.5 && contrast(c, s.surface) >= 3);
  const accentInk = mode === "light" ? "#ffffff" : "#111111";
  const base = chartBase(pick);
  const chart = mode === "light"
    ? adjust(base, "#000000", (c) => contrast(c, s.surface) >= 3)
    : adjust(base, "#ffffff", (c) => contrast(c, s.surface) >= 3);
  const soft = cardWash(s, mode, accent, chart);
  return { ...s, accent, accentInk, accentSoft: soft, accentText: textOn(accent, soft, s, mode), ...selection(accent, soft, textOn(accent, soft, s, mode), s, mode), chart, ...corrPair(chart, s, mode), distInk: distInk(chart, s), adjusted: accent !== pick };
}

/** The CSS custom properties for a palette (set on <html>; the stylesheet's own values are DEFAULT_APPEARANCE's, kept equal by tests/theme.test.mjs). */
export function themeVars(p: Palette): Record<string, string> {
  return {
    "--bg": p.bg, "--surface": p.surface, "--surface-2": p.surface2, "--line": p.line, "--text": p.text, "--muted": p.muted,
    "--bar": p.bar, "--chart-track": p.chartTrack, "--accent": p.accent, "--accent-ink": p.accentInk, "--accent-soft": p.accentSoft, "--accent-text": p.accentText, "--sel": p.sel, "--sel-text": p.selText,
    "--chart-1": p.chart, "--corr-pos": p.corrPos, "--corr-neg": p.corrNeg,
    ...Object.fromEntries(p.distInk.map((c, i) => [`--dist-ink-${i + 1}`, c])),
  };
}
