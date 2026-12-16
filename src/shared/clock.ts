// Time fields in the UI show m:ss (h:mm:ss from an hour) and are typed as digits that fill from the right, like a microwave:
// 3 → 0:03, 315 → 3:15, 12345 → 1:23:45; seconds or minutes past 59 carry over (90 → 1:30). Values stay whole seconds
// (owner's choices 2026-12-16: phones' number pads have no colon).

/** Seconds as "m:ss" ("h:mm:ss" from an hour); "" for none. */
export function fmtClock(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "";
  const t = Math.round(sec), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), ss = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
/** A typed time in seconds: "3:15", "1:02:30", or plain seconds ("195"). Null when empty; NaN when it isn't a time. */
export function parseClock(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  if (/^\d+(\.\d*)?$/.test(t)) return Math.round(parseFloat(t));
  const m = /^(?:(\d+):)?(\d*):(\d{0,2})$/.exec(t);
  if (!m) return NaN;
  const [h, mm, ss] = [Number(m[1] ?? 0), Number(m[2] || 0), Number(m[3] || 0)];
  if (ss > 59 || (m[1] != null && mm > 59)) return NaN;
  return h * 3600 + mm * 60 + ss;
}


/** The digits typed into a time field (at most 6: h mm ss), without leading zeros. */
export const clockDigits = (text: string) => text.replace(/\D/g, "").replace(/^0+/, "").slice(-6);

/** Digits as they read while typing, filled from the right: "3" → "0:03", "315" → "3:15", "12345" → "1:23:45". */
export function fmtDigits(d: string): string {
  if (!d) return "";
  const p = d.padStart(3, "0"), ss = p.slice(-2), rest = p.slice(0, -2);
  if (rest.length <= 2) return `${Number(rest)}:${ss}`;
  return `${Number(rest.slice(0, -2))}:${rest.slice(-2)}:${ss}`;
}

/** The seconds typed digits stand for; past-59 seconds or minutes carry over ("90" → 90 s = 1:30, "175" → 1:75 = 2:15). */
export function digitsToSec(d: string): number | null {
  if (!d) return null;
  const p = d.padStart(6, "0");
  return Number(p.slice(0, 2)) * 3600 + Number(p.slice(2, 4)) * 60 + Number(p.slice(4, 6));
}
