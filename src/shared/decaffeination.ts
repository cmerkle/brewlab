export const DECAFFEINATION_METHODS = {
  none: "Not decaffeinated",
  decaf: "Decaf (method unknown)",
  "swiss-water": "Swiss Water",
  "mountain-water": "Mountain Water",
  ea: "Sugarcane / EA",
  co2: "CO₂",
  "methylene-chloride": "Methylene chloride",
} as const;

export type Decaffeination = keyof typeof DECAFFEINATION_METHODS;

export function decafWords(method?: Decaffeination | null): string {
  if (!method || method === "none") return "";
  return method === "decaf" ? "Decaf" : `Decaf · ${DECAFFEINATION_METHODS[method]}`;
}

const legacyMethods: Record<string, Decaffeination> = {
  "decaf (swiss water)": "swiss-water",
  "decaf (mountain water)": "mountain-water",
  "decaf (sugarcane / ea)": "ea",
  "decaf (co₂)": "co2",
  "decaf (co2)": "co2",
  "swiss water decaf": "swiss-water",
  "mountain water decaf": "mountain-water",
  "ea decaf": "ea",
  "ea decaffeination": "ea",
  decaf: "decaf",
  decaffeinated: "decaf",
};

/** Keep the original process when a legacy value names both it and a known decaf method. */
export function separateDecaffeination(processMethod?: string | null, decaffeination?: Decaffeination | null) {
  const process = processMethod?.trim() || null;
  if (!process) return { processMethod: null, decaffeination: decaffeination ?? null };
  const parts = Object.hasOwn(legacyMethods, process.toLowerCase()) ? null
    : process.match(/^(.*?)\s*[,;·]\s*(?:then\s+)?([^,;·]+)$/i)
      ?? process.match(/^(.*?)\s+(?:then\s+)?(ea decaf(?:feination)?|(?:swiss|mountain) water decaf|decaf(?:feinated)?)$/i);
  const last = (parts?.[2] ?? process).trim().toLowerCase();
  const legacy = Object.hasOwn(legacyMethods, last) ? legacyMethods[last] : null;
  return { processMethod: legacy ? parts?.[1]?.trim() || null : process, decaffeination: decaffeination ?? legacy };
}

/** An explicit decaffeination field can state a method without the word "decaf". */
export function readDecaffeination(value?: string | null): Decaffeination | null {
  const words = value?.trim().toLowerCase().replace(/₂/g, "2");
  if (!words) return null;
  if (/^(?:no|none|false|regular|caffeinated|not decaffeinated)$/.test(words)) return "none";
  if (/\bswiss water\b/.test(words)) return "swiss-water";
  if (/\bmountain water\b/.test(words)) return "mountain-water";
  if (/\b(?:ea|ethyl acetate|sugar[ -]?cane)\b/.test(words)) return "ea";
  if (/\b(?:co[ -]?2|carbon dioxide)\b/.test(words)) return "co2";
  if (/\b(?:methylene chloride|dichloromethane)\b/.test(words)) return "methylene-chloride";
  return /^(?:yes|true)$|\bdecaf(?:feinated|feination)?\b/.test(words) ? "decaf" : null;
}

/** Short label for places where people choose which coffee to brew. */
export function decafBadge(coffee: { decaffeination?: Decaffeination | null; components?: { decaffeination?: Decaffeination | null; pct?: number | null }[] | null }): string {
  if (coffee.decaffeination && coffee.decaffeination !== "none") return "Decaf";
  const parts = coffee.components?.filter((part) => part.pct !== 0) ?? [];
  const decaf = parts.filter((part) => part.decaffeination && part.decaffeination !== "none").length;
  if (!decaf) return "";
  return decaf === parts.length ? "Decaf" : "Contains decaf";
}
