/**
 * Versions of a gear model ("Gen 1", "MK 4"): free text, in CoffeeJSON's `variant` and in a grinder's `variants` here.
 * Two different stated versions of a grinder are different grinders (their dials differ); a missing one says nothing.
 */

/** A version as compared: case, spacing and punctuation don't count ("MK 4" = "Mk4"). */
export const variantKey = (v: string) => v.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** How two lists of versions compare: "different" only when both state one and none is shared; either one empty is "unknown". */
export function versionMatch(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): "same" | "different" | "unknown" {
  const x = (a ?? []).map(variantKey).filter(Boolean), y = (b ?? []).map(variantKey).filter(Boolean);
  if (!x.length || !y.length) return "unknown";
  return x.some((v) => y.includes(v)) ? "same" : "different";
}
