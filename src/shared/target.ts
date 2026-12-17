// A recipe's target time: when the whole brew should finish, in seconds (an espresso shot 0:30, a V60 3:15; owner's choice
// 2026-12-16: one number, not a range). Recipes carry it, Brew setup scales it with the dose timing, a brew keeps the target it
// was brewed to, and the time it took is compared with it: within `settings.targetMarginPct` of the target (default 10%: ±3 s on
// a 0:30 shot, ±20 s on a 3:15 pour-over; owner's choice 2026-12-16) either side is on target.

export const DEFAULT_TARGET_MARGIN_PCT = 10;

/** "0:30", "3:15". */
export function fmtTarget(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The target with the dose timing applied (`factor` from timeFactor); whole seconds. */
export function scaleTarget(t: number | null | undefined, factor: number): number | null {
  if (t == null || t < 0) return null;
  return factor === 1 ? t : Math.round(t * factor);
}

export type TargetState = "short" | "in" | "long";
/** Seconds either side of the target that count as on target: `pct` % of it, to the nearest whole second (times are whole seconds; 10% of 3:15 is ±20 s, as Settings says). */
export const marginSec = (target: number, pct = DEFAULT_TARGET_MARGIN_PCT) => Math.round((Math.max(0, target) * Math.max(0, pct)) / 100);

/** Where a time fell against the target: `diff` = seconds after it (negative = before); within `pct` % of it either side is "in". */
export function againstTarget(sec: number, target: number, pct = DEFAULT_TARGET_MARGIN_PCT): { state: TargetState; diff: number } {
  const diff = Math.round(sec) - Math.round(target);
  return { state: Math.abs(diff) <= marginSec(target, pct) + 1e-9 ? "in" : diff < 0 ? "short" : "long", diff };
}

const amount = (s: number) => (s < 60 ? `${s} s` : fmtTarget(s));
/** "on target (0:30)", "on target (2 s over 0:30)", "8 s short of 0:30", "1:05 over 3:15". */
export function targetWords(sec: number, target: number, pct = DEFAULT_TARGET_MARGIN_PCT): string {
  const { state, diff } = againstTarget(sec, target, pct);
  const t = fmtTarget(target), by = amount(Math.abs(diff));
  if (state === "in") return diff === 0 ? `on target (${t})` : `on target (${by} ${diff < 0 ? "under" : "over"} ${t})`;
  return state === "short" ? `${by} short of ${t}` : `${by} over ${t}`;
}
