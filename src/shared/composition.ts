// A bag's coffee: one origin (the bag's own origin / process / variety / species / producer / elevation fields), or a
// blend of components, each with those fields and an optional percentage (owner's choices 2026-12-16).
// A blend's own fields hold a summary of its components (`summaryOf`), so code that reads one value (sorting, search,
// Discover's taste matching) keeps working; code that counts values (filters, Insights, metrics) reads the lists here,
// where each component's values count once and percentages never weight anything.

import { fold as foldWord, type Suggestion } from "./filters.js";
import { separateDecaffeination, type Decaffeination } from "./decaffeination.js";
import { readElevation, tidyElevation, elevationMid, elevationBand, type ElevationUnit } from "./elevation.js";
const fold = (s: string) => foldWord(s.trim());
/** A bag's varieties as a list: "Caturra, Castillo & Colombia" → ["Caturra", "Castillo", "Colombia"] (case kept). */
export function varietiesOf(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const t of (text ?? "").split(/,|;|\/|&|\+|\band\b|\n/i)) {
    const v = t.trim().replace(/\.$/, "");
    if (v && v.length <= 60 && !out.some((o) => fold(o) === fold(v))) out.push(v);
  }
  return out.slice(0, 20);
}

export type Component = {
  /** Index in a carried CoffeeJSON origin, when this component came from one. */
  coffeejsonIndex?: number;
  /** The component as the roaster names it ("Cerrado lot"), optional. */
  name?: string | null;
  origin?: string | null;
  processMethod?: string | null;
  decaffeination?: Decaffeination | null;
  /** Free text like the bag's ("Caturra, Castillo"). */
  variety?: string | null;
  species?: string | null;
  producer?: string | null;
  /** Elevation in metres: a low and an optional high (src/shared/elevation.ts). */
  elevationLow?: number | null;
  elevationHigh?: number | null;
  /** Old free text ("1,900 m"), read into the numbers by tidyComponents; never kept. */
  elevation?: string | null;
  /** Share of the blend in %, optional (0 < pct ≤ 100). */
  pct?: number | null;
};

/** What a bag carries for this (the bag's own fields plus its components). */
export type Composed = {
  origin?: string | null;
  processMethod?: string | null;
  decaffeination?: Decaffeination | null;
  variety?: string | null;
  species?: string | null;
  producer?: string | null;
  elevationLow?: number | null;
  elevationHigh?: number | null;
  components?: Component[] | null;
};

export const MAX_COMPONENTS = 10;
const TEXT_FIELDS = ["name", "origin", "processMethod", "variety", "species", "producer"] as const;
const clean = (s: string | null | undefined) => (typeof s === "string" && s.trim() ? s.trim() : null);

/** A blend = two or more components. */
export const isBlend = (b: Composed | null | undefined): boolean => (b?.components?.length ?? 0) >= 2;

/**
 * Components with their text trimmed (empty → null), elevations checked (old text read as metres; what can't be read
 * goes to `unread` with the component's place, for the bag's notes), and empty components dropped.
 */
export function tidyComponents(list: Component[] | null | undefined, unread?: string[]): Component[] {
  return (list ?? []).map((c) => {
    const out: Component = c.coffeejsonIndex == null ? {} : { coffeejsonIndex: c.coffeejsonIndex };
    for (const k of TEXT_FIELDS) out[k] = clean(c[k]);
    const separated = separateDecaffeination(out.processMethod, c.decaffeination);
    out.processMethod = separated.processMethod;
    if (separated.decaffeination) out.decaffeination = separated.decaffeination;
    let e = tidyElevation(c.elevationLow, c.elevationHigh);
    const old = clean(c.elevation);
    if (e.elevationLow == null && old) {
      const r = readElevation(old, out.origin ?? out.name);
      e = { elevationLow: r.elevationLow, elevationHigh: r.elevationHigh };
      if (r.note) unread?.push(r.note);
    }
    out.elevationLow = e.elevationLow; out.elevationHigh = e.elevationHigh;
    out.pct = typeof c.pct === "number" && Number.isFinite(c.pct) ? Math.round(c.pct * 10) / 10 : null;
    return out;
  }).filter((c) => TEXT_FIELDS.some((k) => c[k]) || c.decaffeination || c.pct != null || c.elevationLow != null);
}

/** Percentages: how much is stated and whether every component has one. */
export function pctTotal(list: Component[]): { stated: number; total: number; all: boolean; any: boolean } {
  const withPct = list.filter((c) => c.pct != null);
  const total = Math.round(withPct.reduce((s, c) => s + (c.pct ?? 0), 0) * 10) / 10;
  return { stated: withPct.length, total, all: list.length > 0 && withPct.length === list.length, any: withPct.length > 0 };
}

/** Why a list of components can't be saved, or null. Percentages are optional: all of them must add up to 100, some of them stay under it. */
export function componentsProblem(list: Component[]): string | null {
  if (list.length === 1) return "A blend needs at least two components (one is a single origin).";
  if (list.length > MAX_COMPONENTS) return `A blend can have at most ${MAX_COMPONENTS} components.`;
  const unnamed = list.findIndex((c) => !c.origin && !c.name);
  if (unnamed >= 0) return `Component ${unnamed + 1} needs an origin or a name.`;
  const badPct = list.findIndex((c) => c.pct != null && (c.pct <= 0 || c.pct > 100));
  if (badPct >= 0) return `Component ${badPct + 1}'s share must be more than 0% and at most 100%.`;
  const p = pctTotal(list);
  if (p.all && Math.abs(p.total - 100) > 0.5) return `The shares add up to ${p.total}%; they must add up to 100%.`;
  if (!p.all && p.any && p.total >= 100) return `The stated shares already add up to ${p.total}%, leaving nothing for the components without one.`;
  return null;
}

const uniq = (xs: (string | null | undefined)[]) => {
  const out: string[] = [];
  for (const x of xs) { const v = clean(x); if (v && !out.some((o) => fold(o) === fold(v))) out.push(v); }
  return out;
};

/** A blend's own fields from its components: each value once, in component order ("Brazil, Ethiopia"). */
export function summaryOf(list: Component[]): Required<Pick<Composed, "origin" | "processMethod" | "variety" | "species" | "producer" | "elevationLow" | "elevationHigh">> {
  // Elevation: from the lowest component to the highest (one number when they're all the same).
  const lows = list.map((c) => c.elevationLow).filter((x): x is number => x != null);
  const highs = list.flatMap((c) => (c.elevationLow == null ? [] : [c.elevationHigh ?? c.elevationLow]));
  const lo = lows.length ? Math.min(...lows) : null, hi = highs.length ? Math.max(...highs) : null;
  const join = (xs: string[], sep = ", ", max = 200) => { const s = xs.join(sep); return s ? (s.length > max ? `${s.slice(0, max - 1)}…` : s) : null; };
  return {
    origin: join(uniq(list.map((c) => c.origin))),
    processMethod: join(uniq(list.map((c) => c.processMethod))),
    variety: join(uniq(list.flatMap((c) => varietiesOf(c.variety)))),
    species: join(uniq(list.map((c) => c.species)), ", ", 100),
    producer: join(uniq(list.map((c) => c.producer)), "; "),
    elevationLow: lo,
    elevationHigh: lo != null && hi != null && hi > lo ? hi : null,
  };
}

// The values a bag counts under: a blend's from each component (each once), else the bag's own.
const listOf = (b: Composed | null | undefined, key: "origin" | "processMethod" | "species") =>
  !b ? [] : isBlend(b) ? uniq(b.components!.map((c) => c[key])) : uniq([b[key]]);
export const originsOf = (b: Composed | null | undefined) => listOf(b, "origin");
export const processesOf = (b: Composed | null | undefined) => listOf(b, "processMethod");
export const speciesOf = (b: Composed | null | undefined) => listOf(b, "species");
export const bagVarieties = (b: Composed | null | undefined): string[] =>
  !b ? [] : isBlend(b) ? uniq(b.components!.flatMap((c) => varietiesOf(c.variety))) : varietiesOf(b.variety);

/** An origin that itself says blend ("Blend (several origins)": components not known). */
export const BLEND_ORIGIN = /^blend\b/i;
/** "Blend" or "Single origin" (null when a single-origin bag has no origin to say so). */
export const blendOrSingle = (b: Composed | null | undefined): string | null => {
  const o = clean(b?.origin);
  return !b ? null : isBlend(b) || (o && BLEND_ORIGIN.test(o)) ? "Blend" : o ? "Single origin" : null;
};

const fmtPct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
/** One component in a few words: "Brazil 60%", else its name. */
export const componentWords = (c: Component) => [c.origin ?? c.name ?? "?", c.pct != null ? fmtPct(c.pct) : null].filter(Boolean).join(" ");

/** "Blend · Brazil 60% · Ethiopia 40%" (null for a single origin). */
export function blendWords(b: Composed | null | undefined): string | null {
  if (!isBlend(b)) return null;
  return ["Blend", ...b!.components!.map(componentWords)].join(" · ");
}

/** The part of a blend without a stated share ("20% not stated"), or null. */
export function unstatedWords(list: Component[]): string | null {
  const p = pctTotal(list);
  return p.any && !p.all && p.total < 100 ? `${fmtPct(Math.round((100 - p.total) * 10) / 10)} not stated` : null;
}

/**
 * Varieties to suggest as you type one: the ones in these bags (blend components included) first, the most-used first, each
 * in the spelling used most (ties: the first seen; accents and case don't make a new variety), then the common ones from
 * catalog/coffee-vocab.json not already there. A bag's spelling of a listed variety ("Geisha") stands for it, and every
 * spelling of it finds it.
 */
export function varietySuggestions(bags: Composed[], common: Suggestion[] = []): Suggestion[] {
  const seen = new Map<string, { n: number; spellings: Map<string, number> }>();
  for (const b of bags) for (const v of bagVarieties(b)) {
    const k = foldWord(v);
    const e = seen.get(k) ?? { n: 0, spellings: new Map() };
    e.n++; e.spellings.set(v, (e.spellings.get(v) ?? 0) + 1);
    seen.set(k, e);
  }
  const listed = (k: string) => common.find((c) => [c.name, ...(c.aliases ?? [])].some((w) => foldWord(w) === k));
  const best = (m: Map<string, number>) => [...m].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const own = [...seen].map(([k, e]) => ({ name: best(e.spellings), n: e.n, c: listed(k) }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const used = new Set(own.flatMap((o) => (o.c ? [o.c] : [])));
  return [
    ...own.map((o) => ({ name: o.name, aliases: o.c ? [o.c.name, ...(o.c.aliases ?? [])].filter((w) => w !== o.name) : [] })),
    ...common.filter((c) => !used.has(c) && !seen.has(foldWord(c.name))).map((c) => ({ name: c.name, aliases: c.aliases ?? [] })),
  ];
}

/** The elevations a bag counts under, in metres (the middle of a range): each component's for a blend, else the bag's own. */
export const elevationsOf = (b: Composed | null | undefined): number[] =>
  !b ? [] : isBlend(b) ? b.components!.map(elevationMid).filter((x): x is number => x != null) : [elevationMid(b)].filter((x): x is number => x != null);
/**
 * A bag's elevation bands (each once; a blend under each component's). A bag with `elevationBands` already worked out in the
 * viewer's unit and band (`withElevationBands`) gives those; else metres in the default band (metrics, tests).
 */
export const elevationBandsOf = (b: (Composed & { elevationBands?: string[] }) | null | undefined, unit: ElevationUnit = "m", size?: number | null): string[] =>
  !b ? [] : b.elevationBands ?? [...new Set(elevationsOf(b).map((m) => elevationBand(m, unit, size)))];
/** Bags with their `elevationBands` in the viewer's unit and band size (for the facets and charts that group by elevation). */
export const withElevationBands = <T extends Composed>(bags: T[], unit: ElevationUnit, size?: number | null): (T & { elevationBands: string[] })[] =>
  bags.map((b) => ({ ...b, elevationBands: elevationBandsOf({ ...b, elevationBands: undefined }, unit, size) }));

/**
 * A coffee's own fields with its components (a Discover candidate or pick going on to a bag): two or more that pass
 * `componentsProblem` make a blend whose own origin/process/variety/species/producer/elevation are their summary; one left
 * is a single origin with that component's values; none = the fields as they are. `lenient` (AI research, which must never
 * fail a whole refresh) drops shares that don't add up, then components that still fail, saying so in `dropped`.
 */
export function coffeeWithComponents<T extends Composed>(c: T, lenient = false): T & { components: Component[] | null; dropped?: string } {
  let parts = tidyComponents(c.components ?? null);
  let dropped: string | undefined;
  if (lenient && parts.length >= 2 && componentsProblem(parts)) {
    const noShares = parts.map((p) => ({ ...p, pct: null }));
    if (!componentsProblem(noShares)) { dropped = "the blend's shares (they didn't add up)"; parts = noShares; }
    else { dropped = `the blend's components (${componentsProblem(parts)})`; parts = []; }
  }
  if (parts.length >= 2) return { ...c, ...summaryOf(parts), components: parts, dropped };
  if (parts.length === 1) {
    const one = parts[0];
    const fields = Object.fromEntries(TEXT_FIELDS.filter((k) => k !== "name" && one[k] != null).map((k) => [k, one[k]]));
    const elevation = one.elevationLow == null ? {} : { elevationLow: one.elevationLow, elevationHigh: one.elevationHigh };
    return { ...c, ...fields, ...elevation, components: null, dropped };
  }
  return { ...c, components: null, dropped };
}
