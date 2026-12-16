// Time fields in the UI show and take m:ss (h:mm:ss from an hour); values stay whole seconds (owner's choice 2026-12-16).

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

