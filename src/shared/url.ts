// Links that came from people, imports or an AI provider are only ever http(s): never javascript:,
// data: or anything else a browser would run or open in place.
/** The link, normalized, if it's an http(s) URL; otherwise null. */
export function httpUrl(u: unknown): string | null {
  if (typeof u !== "string" || !u.trim()) return null;
  try {
    const x = new URL(u.trim());
    return x.protocol === "http:" || x.protocol === "https:" ? x.href : null;
  } catch {
    return null;
  }
}
