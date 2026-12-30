// Dates and times as `WhenFields` takes them ("2026-01-31T08:30", local).
export const localDateTime = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
/** Retain the selected local offset so roast-day comparisons use the date the person entered. */
export function storageTimestamp(value: string): string {
  const d = new Date(value);
  if (!value || !Number.isFinite(d.getTime())) return "";
  const offset = -d.getTimezoneOffset(), sign = offset < 0 ? "-" : "+";
  return `${value}:00${sign}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")}`;
}
