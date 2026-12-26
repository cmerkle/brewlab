// Coffee filters: papers, cloths, metal discs and puck screens. (filters.ts and brewfilter.ts are the search filters.)
// Shapes are data (catalog/filter-fits.json): a filter lists the ones it fits, a brewer the ones it takes. A mismatch is
// never an error (people fold and trim papers): it only decides what's listed first.
import type { Method } from "./grind.js";

export const FILTER_MATERIALS = ["paper", "cloth", "metal", "other"] as const;
export type FilterMaterial = (typeof FILTER_MATERIALS)[number];
export const MATERIAL_LABELS: Record<FilterMaterial, string> = { paper: "Paper", cloth: "Cloth", metal: "Metal", other: "Other" };
export const FILTER_COLORS = ["white", "natural"] as const;
export type FilterColor = (typeof FILTER_COLORS)[number];
export const COLOR_LABELS: Record<FilterColor, string> = { white: "White", natural: "Natural (unbleached)" };

export interface FilterShape { id: string; label: string; group: string }
/** A shape a brewer takes; `methods` when it only does for some grind categories (the Aiden's two baskets). */
export interface FilterFit { fit: string; methods?: Method[] }
export const MAX_FITS = 12;

/** Whether a filter goes in this brewer (for one grind category, when given). Null = the brewer doesn't say what it takes. */
export function filterFitsBrewer(fits: string[], brewer: { filterFits?: FilterFit[] | null }, method?: Method | null): boolean | null {
  if (!brewer.filterFits?.length) return null;
  return brewer.filterFits.some((f) => fits.includes(f.fit) && (!method || !f.methods?.length || f.methods.includes(method)));
}
/** Your brewers a filter goes in. */
export const brewersTaking = <G extends { type: string; filterFits?: FilterFit[] | null }>(fits: string[], gear: G[]) =>
  gear.filter((g) => g.type === "brewer" && filterFitsBrewer(fits, g) === true);

/** "White paper", "Metal". */
export const materialWords = (f: { material: FilterMaterial; color?: FilterColor | null }) =>
  f.color ? `${f.color === "white" ? "White" : "Natural"} ${MATERIAL_LABELS[f.material].toLowerCase()}` : MATERIAL_LABELS[f.material];
