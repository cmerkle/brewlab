// Dialing in (the coffee page's card): the best cup and its settings, what changed from one cup to the next, and the
// cups on the compass (the dial-in scales). Pure functions over a coffee's brews; the card is src/web/brew/DialIn.tsx.

export interface DialBrew {
  id: number;
  brewedAt: string;
  rating: number | null;
  doseG: number;
  waterG: number;
  tempC: number | null;
  grinderId: string | null;
  grinderName: string | null;
  grindSetting: number | null;
  brewerName: string | null;
  recipeName: string | null;
  waterName?: string | null;
  sliders?: Record<string, number>;
}

/** The ratio as written (1:16, 1:15.5), to a tenth. */
export const ratioOf = (b: Pick<DialBrew, "doseG" | "waterG">): number | null => (b.doseG > 0 ? Math.round((b.waterG / b.doseG) * 10) / 10 : null);

/** What makes two cups "made the same way" (gear, grind, temperature, ratio, dose, recipe, water). */
export function settingsKey(b: DialBrew): string {
  return [b.grinderId ?? b.grinderName ?? "", b.grindSetting ?? "", b.tempC ?? "", ratioOf(b) ?? "", b.doseG, b.recipeName ?? "", b.brewerName ?? "", b.waterName ?? ""].join("|");
}

/**
 * The best cup so far: the highest rating (the latest of equals), with how many rated cups were made the same way and
 * their average. Null without a rated cup.
 */
export function bestCup<T extends DialBrew>(brews: T[]): { brew: T; same: number; avg: number } | null {
  const rated = brews.filter((b) => b.rating != null);
  if (!rated.length) return null;
  const brew = rated.reduce((m, b) => (b.rating! > m.rating! || (b.rating === m.rating && b.brewedAt > m.brewedAt) ? b : m));
  const twins = rated.filter((b) => settingsKey(b) === settingsKey(brew));
  return { brew, same: twins.length, avg: twins.reduce((a, b) => a + b.rating!, 0) / twins.length };
}

export interface Change { field: "grinder" | "grind" | "temp" | "ratio" | "dose" | "recipe" | "brewer" | "water"; text: string }
/**
 * What changed from one cup to the next, in words ("Grind 24 → 25 clicks"). `grind` formats a setting on the cup's
 * grinder and `temp` a temperature (the person's units). A different grinder is one change (its setting isn't comparable).
 */
export function changesBetween(prev: DialBrew, cur: DialBrew, fmt: { grind: (b: DialBrew, n: number) => string; temp: (c: number) => string }): Change[] {
  const out: Change[] = [];
  const sameGrinder = (prev.grinderId ?? prev.grinderName) === (cur.grinderId ?? cur.grinderName);
  if (!sameGrinder) out.push({ field: "grinder", text: `Grinder → ${cur.grinderName ?? "none"}${cur.grindSetting != null ? ` at ${fmt.grind(cur, cur.grindSetting)}` : ""}` });
  // Grind and temperature count as changed only when they read differently (a dial or °F can show two values alike).
  else if (cur.grindSetting != null && prev.grindSetting != null && fmt.grind(prev, prev.grindSetting) !== fmt.grind(cur, cur.grindSetting))
    out.push({ field: "grind", text: `Grind ${fmt.grind(prev, prev.grindSetting).replace(/\s+[A-Za-z][A-Za-z ]*$/, "")} → ${fmt.grind(cur, cur.grindSetting)}` });
  if (cur.tempC != null && prev.tempC != null && fmt.temp(prev.tempC) !== fmt.temp(cur.tempC)) out.push({ field: "temp", text: `Water ${fmt.temp(prev.tempC).replace(/\s*°[CF]$/, "")} → ${fmt.temp(cur.tempC)}` });
  const ra = ratioOf(prev), rb = ratioOf(cur);
  if (ra != null && rb != null && Math.abs(ra - rb) >= 0.25) out.push({ field: "ratio", text: `Ratio 1:${ra} → 1:${rb}` });
  if (Math.abs(prev.doseG - cur.doseG) >= 0.5) out.push({ field: "dose", text: `Dose ${round1(prev.doseG)} → ${round1(cur.doseG)} g` });
  if ((prev.recipeName ?? "") !== (cur.recipeName ?? "")) out.push({ field: "recipe", text: `Recipe → ${cur.recipeName ?? "none"}` });
  if ((prev.brewerName ?? "") !== (cur.brewerName ?? "")) out.push({ field: "brewer", text: `Brewer → ${cur.brewerName ?? "none"}` });
  if ((prev.waterName ?? "") !== (cur.waterName ?? "")) out.push({ field: "water", text: `Water recipe → ${cur.waterName ?? "none"}` });
  return out;
}
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The rated cups in brewing order, numbered from 1, each with what changed since the cup before and how its rating
 * moved (null for the first).
 */
export function dialSteps<T extends DialBrew>(brews: T[], fmt: Parameters<typeof changesBetween>[2]): { n: number; brew: T; changes: Change[]; delta: number | null }[] {
  const rated = brews.filter((b) => b.rating != null).sort((a, b) => a.brewedAt.localeCompare(b.brewedAt));
  return rated.map((b, i) => ({ n: i + 1, brew: b, changes: i ? changesBetween(rated[i - 1], b, fmt) : [], delta: i ? b.rating! - rated[i - 1].rating! : null }));
}

/**
 * Cups on the compass: x = the extraction scale, y = the strength scale (both −2…2, 0 = on target), clarity as given
 * (1–5) when answered. Only cups with both axes; numbered in brewing order among them.
 */
export function compassPoints<T extends DialBrew>(brews: T[], ids = { x: "extraction", y: "strength", ring: "clarity" }): { n: number; brew: T; x: number; y: number; ring: number | null }[] {
  // Rated cups only, numbered like dialSteps (the nth rated cup is n on the compass and in Progress).
  return brews.filter((b) => b.rating != null).sort((a, b) => a.brewedAt.localeCompare(b.brewedAt))
    .map((b, i) => ({ n: i + 1, brew: b }))
    .filter(({ brew: b }) => b.sliders?.[ids.x] != null && b.sliders?.[ids.y] != null)
    .map(({ n, brew: b }) => ({ n, brew: b, x: b.sliders![ids.x] - 3, y: b.sliders![ids.y] - 3, ring: b.sliders![ids.ring] ?? null }));
}

/**
 * One number setting across the rated cups (grind on one grinder, temperature, ratio, dose, days off roast): each cup's
 * value and rating, and the best value (highest average rating; with two or more cups there when any value has them).
 */
export function settingStrip<T extends DialBrew>(brews: T[], value: (b: T) => number | null | undefined): { points: { v: number; rating: number; brew: T }[]; best: number | null } {
  const points = brews.flatMap((b) => { const v = value(b); return b.rating != null && v != null && Number.isFinite(v) ? [{ v, rating: b.rating, brew: b }] : []; });
  const by = new Map<number, number[]>();
  for (const p of points) by.set(p.v, [...(by.get(p.v) ?? []), p.rating]);
  const groups = [...by].map(([v, r]) => ({ v, n: r.length, avg: r.reduce((a, c) => a + c, 0) / r.length }));
  // Only values with 2+ cups can be "best": one cup at a value says too little.
  const pool = groups.filter((g) => g.n >= 2);
  const best = pool.length && groups.length >= 2 ? pool.reduce((m, g) => (g.avg > m.avg || (g.avg === m.avg && g.n > m.n) ? g : m)).v : null;
  return { points, best };
}
