// Recipes and what's on a Fellow Aiden, both ways: reading the profiles on the machine (your own, Fellow's and its Drops), and telling
// which side changed since the two were last the same. Nothing here decides: a change is only taken over when the person says so.
import { type Step } from "./brew.js";
import { fmtClock } from "./clock.js";
import { AIDEN_LIMITS, AIDEN_START, aidenProblems, aidenTitle, basketOf, basketTemp, basketTemps, BASKET_METHOD, pulseCount, readAidenProfile, usualProfile, type AidenBasket, type AidenProfile, type RecipeAiden } from "./aiden.js";
import { asAidenRecipe, aidenRatios, withProgram } from "./aidenfit.js";
import { aidenAmounts, coffeeFor, type AidenWater } from "./aidenwater.js";

/** Whose a profile on the Aiden is: made by you, one of Fellow's Drops, or built in. */
export type MachineGroup = "yours" | "drops" | "fellow";
export interface MachineProfile {
  id: string; name: string; group: MachineGroup;
  /** Its settings, as Brewlab keeps them (title made plain). Null for cold brew, or one Brewlab can't take (`problem`). */
  profile: AidenProfile | null;
  /** The Aiden's own Cold Brew: it has a ratio, and nothing to set. */
  cold: { ratio: number } | null;
  problem: string | null;
}

/** A profile as Fellow lists it on an Aiden; null when it isn't one, or was deleted. */
export function readMachineProfile(x: unknown): MachineProfile | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id || o.deletedAt) return null;
  const name = typeof o.title === "string" && o.title.trim() ? o.title.replace(/\s+/g, " ").trim().slice(0, 200) : "Untitled";
  const folder = String(o.folder ?? "").toLowerCase();
  const its = { id: o.id, name, group: (o.isDefaultProfile === true || folder === "fellow" ? "fellow" : folder === "drops" ? "drops" : "yours") as MachineGroup };
  if (o.profileType === 1) {
    return typeof o.ratio === "number" && o.ratio > 0 ? { ...its, profile: null, cold: { ratio: o.ratio }, problem: null } : { ...its, profile: null, cold: null, problem: "Its ratio is missing." };
  }
  // One pulse has no time between pulses, and Fellow's own leave it empty.
  const filled: Record<string, unknown> = { ...o, title: aidenTitle(name) };
  for (const k of ["ss", "batch"] as const) if (o[`${k}PulsesInterval`] === null && (o[`${k}PulsesNumber`] === 1 || o[`${k}PulsesEnabled`] === false)) filled[`${k}PulsesInterval`] = AIDEN_START[`${k}PulsesInterval`];
  const read = readAidenProfile(filled), problem = read.problem ?? aidenProblems(read.profile!)[0] ?? null;
  return { ...its, profile: problem ? null : read.profile, cold: null, problem };
}

const phase = (p: AidenProfile, k: AidenBasket) => { const n = pulseCount(p, k); return [n, n > 1 ? p[`${k}PulsesInterval`] : null, n > 1 ? p[`${k}PulseTemperatures`] : [basketTemp(p, k)]]; };
/** The same name and the same brew: what a switched-off bloom or a single pulse leaves unused doesn't count. */
export const sameOnAiden = (a: AidenProfile, b: AidenProfile) => {
  const key = (p: AidenProfile) => JSON.stringify([aidenTitle(p.title), p.ratio, p.bloomEnabled ? [p.bloomRatio, p.bloomDuration, p.bloomTemperature] : null, phase(p, "ss"), phase(p, "batch")]);
  return key(a) === key(b);
};

/** The recipe's profile on the Aiden is Fellow's (built in, or a Drop): it's brewed as it is, and a changed one is sent as your own. */
export const fellowsOwn = (a: Pick<RecipeAiden, "source" | "deviceProfileId"> | null | undefined) => !!a?.source && a.source.group !== "yours" && a.source.profileId === a.deviceProfileId;

/** A recipe with this profile is what its Aiden has already (as last known): there's nothing to send. */
export const nothingToSend = (a: RecipeAiden | null | undefined, now: AidenProfile | null | undefined): boolean => {
  const there = a?.deviceProfileId && !a.createPending ? a.onMachine ?? (a.stale ? null : a.profile) : null;
  return !!there && !!now && sameOnAiden(now, there);
};

/** The name a changed one of Fellow's goes on the Aiden with, so there aren't two alike; null when it isn't Fellow's, or was renamed already. */
export function ownName(r: { name: string; aidenProfile?: RecipeAiden | null }, taken: readonly string[] = []): string | null {
  const a = r.aidenProfile;
  if (!fellowsOwn(a) || aidenTitle(r.name) !== a!.onMachine?.title) return null;
  return mineName(r.name, taken);
}
/** "Light Roast (mine)", short enough for the Aiden; "(mine 2)" when that's taken. */
export function mineName(name: string, taken: readonly string[] = []): string {
  const used = new Set(taken.map((x) => x.toLowerCase()));
  for (let n = 1; ; n++) {
    const tail = n > 1 ? ` (mine ${n})` : " (mine)", to = name.slice(0, AIDEN_LIMITS.titleMax - tail.length).trim() + tail;
    if (!used.has(to.toLowerCase()) && !used.has(aidenTitle(to).toLowerCase())) return to;
  }
}
/** The name for a copy when `next` would change a recipe that is one of Fellow's (their own are kept as they are); null when it can be saved as it is. */
export function copyForChange(r: { name: string; aidenProfile?: RecipeAiden | null } | null | undefined, next: AidenProfile | null, name: string, taken: readonly string[]): string | null {
  const a = r?.aidenProfile;
  if (!a || !fellowsOwn(a) || (next && sameOnAiden(next, usualProfile(a))) || nothingToSend(a, next)) return null;
  return name.trim() && name.trim() !== r!.name ? name.trim() : mineName(r!.name, taken);
}

/** Which side changed since they were the same. `both` also when that isn't known (sent before Brewlab kept it). */
export type SyncState = "same" | "aiden" | "brewlab" | "both";
export function syncState(a: RecipeAiden, there: AidenProfile, /** The recipe's settings now. */ now: AidenProfile = usualProfile(a)): SyncState {
  const base = a.onMachine ?? (a.stale ? null : a.profile);
  if (!a.stale) return sameOnAiden(there, base!) ? "same" : "aiden";
  return sameOnAiden(there, now) ? "same" : base && sameOnAiden(there, base) ? "brewlab" : "both";
}
/** The one bag a profile on the Aiden is named after ("Roaster, Coffee"): offered, never linked by itself. */
export function bagForProfile<B extends { name: string; roaster?: string | null; finishedDate?: string | null }>(name: string, bags: readonly B[]): B | null {
  const fold = (s: string) => ` ${s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, title = fold(name);
  const has = (s: string) => fold(s).trim() !== "" && title.includes(fold(s));
  const fit = bags.filter((b) => !b.finishedDate && b.roaster && has(b.name) && has(b.roaster));
  return fit.length === 1 ? fit[0] : null;
}
/** What to keep when a recipe's settings move on from what's on the Aiden: `before` is how they were. */
export const movedOn = (before: RecipeAiden): Pick<RecipeAiden, "stale" | "onMachine"> => ({ stale: true, onMachine: before.onMachine ?? (before.stale ? null : before.profile) });

/** What differs between two profiles, in words ("Ratio", "1:16", "1:17"); temperatures in °C. */
export function aidenChanges(from: AidenProfile, to: AidenProfile): { label: string; from: string; to: string }[] {
  const temps = (l: number[]) => [...new Set(l)].map((t) => `${t}°C`).join(", ");
  const bloom = (p: AidenProfile) => (p.bloomEnabled ? `${p.bloomRatio}× for ${fmtClock(p.bloomDuration)}` : "off");
  const pulses = (p: AidenProfile, k: AidenBasket) => (pulseCount(p, k) === 1 ? "one pour" : `${pulseCount(p, k)}, ${fmtClock(p[`${k}PulsesInterval`])} apart`);
  const all: [string, string, string][] = [
    ["Name", from.title, to.title], ["Ratio", `1:${from.ratio}`, `1:${to.ratio}`], ["Bloom", bloom(from), bloom(to)],
    ["Single-serve pulses", pulses(from, "ss"), pulses(to, "ss")], ["Batch pulses", pulses(from, "batch"), pulses(to, "batch")],
  ];
  // The temperatures each basket brews at; pour by pour when those are the same ones at other pours (93, 93, 95 → 93, 95, 95).
  const [ss, batch] = (["ss", "batch"] as const).map((k) => {
    const a = basketTemps(from, k), b = basketTemps(to, k), byPour = temps(a) === temps(b) && new Set(a).size > 1 && a.join() !== b.join();
    return byPour ? [a, b].map((l) => l.map((x) => `${x}°C`).join(", ")) : [temps(a), temps(b)];
  });
  // Both baskets usually brew at the same temperatures: then it's said once.
  if (ss[0] === batch[0] && ss[1] === batch[1]) all.push(["Temperature", ss[0], ss[1]]);
  else all.push(["Single-serve temperature", ss[0], ss[1]], ["Batch temperature", batch[0], batch[1]]);
  return all.filter(([, a, b]) => a !== b).map(([label, a, b]) => ({ label, from: a, to: b }));
}

/** The water on this basket's dial nearest to `want` that a ratio can be brewed with; null when there's none. */
export function waterAtRatio(ratio: number, basket: AidenBasket, w: AidenWater, want = basket === "ss" ? 300 : 900): number | null {
  return aidenAmounts(w, basket).filter((a) => aidenRatios(a.g, basket).includes(ratio)).reduce<number | null>((b, a) => (b == null || Math.abs(a.g - want) < Math.abs(b - want) ? a.g : b), null);
}

/** The water a recipe changes to when it takes over a profile whose ratio its own amount doesn't suit; null when it stays (or none suits). */
export function waterMoves(r: { waterG: number; method?: string | null }, there: Pick<AidenProfile, "ratio">, w: AidenWater): { from: number; to: number } | null {
  const to = waterAtRatio(there.ratio, basketOf(r.waterG, r.method), w, r.waterG);
  return to == null || to === r.waterG ? null : { from: r.waterG, to };
}

export interface FromMachine { name: string; doseG: number; waterG: number; tempC: number | null; method: "pourover" | "batch" | "coldbrew"; steps: Step[] }
/**
 * The recipe a profile on the Aiden is. It holds no water, coffee or basket, so those are asked (`basket`) or kept from the recipe it
 * updates (`was`, whose first steps, a rinse say, stay too). Null when its ratio fits no amount on the dial.
 */
export function recipeFromMachine(m: Pick<MachineProfile, "name" | "profile" | "cold">, basket: AidenBasket, w: AidenWater, was?: { doseG: number; waterG: number; steps: Step[] }): FromMachine | null {
  if (m.cold) {
    const water = 1000, r = asAidenRecipe({ name: m.name, waterG: water, doseG: coffeeFor(water, m.cold.ratio), tempC: null, steps: [], method: "coldbrew" }, null, w);
    return { name: m.name, doseG: r.doseG, waterG: r.waterG, tempC: null, method: "coldbrew", steps: r.steps };
  }
  if (!m.profile) return null;
  const waterG = waterAtRatio(m.profile.ratio, basket, w, was?.waterG);
  if (waterG == null) return null;
  // The coffee as it was while the ratio and water are (18.2 g at 1:16.5 stays 18.2 g).
  const doseG = was && waterG === was.waterG && Math.abs(was.waterG / was.doseG - m.profile.ratio) < 0.1 ? was.doseG : coffeeFor(waterG, m.profile.ratio);
  const { tempC, steps } = withProgram({ name: m.name, doseG, waterG, tempC: null, steps: was?.steps ?? [], method: BASKET_METHOD[basket] }, m.profile, basket);
  return { name: m.name, doseG, waterG, tempC, method: BASKET_METHOD[basket], steps };
}

/** How a recipe of yours goes with a profile on the Aiden: `linked` (one is the other), or `twin` (the same, but Brewlab doesn't know it's there). */
export function recipeOnMachine<R extends { name: string; method?: string | null; aidenProfile?: RecipeAiden | null }>(m: MachineProfile & { deviceId: string }, recipes: readonly R[]): { recipe: R; how: "linked" | "twin" } | null {
  const at = (x: { deviceId?: string | null; profileId?: string | null } | null | undefined) => x?.deviceId === m.deviceId && x.profileId === m.id;
  // Changed for one brew, a recipe made from one of Fellow's is still that one. Changed for good, it's your own, and Fellow's can be added again.
  const still = (a: RecipeAiden | null | undefined) => at(a?.source) && !!m.profile && sameOnAiden(usualProfile(a!), m.profile);
  const linked = recipes.find((r) => at({ deviceId: r.aidenProfile?.deviceId, profileId: r.aidenProfile?.deviceProfileId })) ?? recipes.find((r) => still(r.aidenProfile));
  if (linked) return { recipe: linked, how: "linked" };
  // Not known to be on it, or a send whose answer was lost: then this may be what it made.
  const maybeThere = (a: RecipeAiden) => (a.createPending ? a.createPending.deviceId === m.deviceId : !a.deviceProfileId);
  const twin = m.cold ? recipes.find((r) => r.method === "coldbrew" && aidenTitle(r.name) === aidenTitle(m.name))
    : m.profile ? recipes.find((r) => r.aidenProfile?.profile && maybeThere(r.aidenProfile) && sameOnAiden(usualProfile(r.aidenProfile), m.profile!)) : undefined;
  return twin ? { recipe: twin, how: m.cold ? "linked" : "twin" } : null;
}
