// Blade grinders: no dial and no ranges. What makes a grind is how long you ran it, and how coarse it came out, judged by eye. So a
// recipe or brew on one has a grind size (src/shared/grindsize.ts) and a grind time (seconds) in place of a setting. Neither is ever
// worked out from a dial: a time depends on the grinder, the amount in it and how it's shaken.
import { sizeLabel } from "./grindsize.js";

export const BLADE_GRINDER = "blade-grinder";
export const isBlade = (g: { category?: string | null } | null | undefined): boolean => g?.category === BLADE_GRINDER;

export interface BladeGrind { preGround?: boolean | number | null; grindSize?: string | null; grindTimeSec?: number | null }
/** "12 s", "1 min 5 s": how long it ran, never as a clock ("0:12" next to a brew reads as its brew time). */
export const runTime = (sec: number): string => [sec >= 60 ? `${Math.floor(sec / 60)} min` : null, sec % 60 || sec < 60 ? `${sec % 60} s` : null].filter(Boolean).join(" ");
/** "Medium, 12 s", "Medium" or "12 s": how a blade grinder was used; null when neither is recorded (or the coffee was bought ground). */
export const bladeWords = (b: BladeGrind | null | undefined): string | null =>
  !b || b.preGround ? null : [sizeLabel(b.grindSize), b.grindTimeSec != null ? runTime(b.grindTimeSec) : null].filter(Boolean).join(", ") || null;

/** The same as something to do: "for 14 seconds, to a medium grind"; "" when neither is recorded. */
export function bladeHow(b: BladeGrind | null | undefined): string {
  if (!bladeWords(b)) return "";
  const t = b!.grindTimeSec ?? 0, m = Math.floor(t / 60), sec = t % 60, size = sizeLabel(b!.grindSize)?.toLowerCase(), n = (x: number, w: string) => (x ? `${x} ${w}${x === 1 ? "" : "s"}` : "");
  const time = [n(m, "minute"), n(sec, "second")].filter(Boolean).join(" ");
  return [time && `for ${time}`, size && `to ${/^[aeiou]/.test(size) ? "an" : "a"} ${size} grind`].filter(Boolean).join(", ");
}

/**
 * The size and time to save with a brew or recipe. They stand in for a dial number, so a setting on a grinder that has one wins; on a
 * blade grinder they win. An old number on a grinder since changed to a blade one stays until a size or time replaces it.
 * `blade`: false = a grinder known to have a dial (it has neither); null = no grinder linked (one that's since been removed keeps them).
 */
export function bladeValues(d: BladeGrind & { grindSetting?: number | null }, blade: boolean | null): { grindSetting: number | null; grindSize: string | null; grindTimeSec: number | null } {
  const setting = d.grindSetting ?? null, size = d.grindSize ?? null, time = d.grindTimeSec ?? null;
  const words = (size != null || time != null) && (blade || (blade == null && setting == null));
  return words ? { grindSetting: null, grindSize: size, grindTimeSec: time } : { grindSetting: setting, grindSize: null, grindTimeSec: null };
}

export interface BladeUse { grinderId: string | null; grindTimeSec?: number | null; grindSize?: string | null; method?: string | null; doseG: number; rating?: number | null; brewedAt: string; mine?: boolean }
/** The last time this grinder was timed: for this method when there is one, else any. */
export function lastBladeUse<T extends BladeUse>(brews: readonly T[], grinderId: string | null | undefined, method: string | null): T | null {
  const timed = brews.filter((b) => b.mine !== false && grinderId != null && b.grinderId === grinderId && b.grindTimeSec != null);
  const latest = (list: T[]) => list.reduce<T | null>((m, b) => (!m || b.brewedAt > m.brewedAt ? b : m), null);
  return latest(timed.filter((b) => b.method === method)) ?? latest(timed);
}

/** Whether an item's grind is entered as a size and time: on a blade grinder, or saved that way on one that's since been removed. */
export const byBlade = (grinder: { category?: string | null } | null | undefined, x: BladeGrind & { grindSetting?: number | null }): boolean =>
  grinder ? isBlade(grinder) : x.grindSetting == null && bladeWords(x) != null;
