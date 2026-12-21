import type { Component } from "./composition.js";

export const DEFAULT_CAFFEINE_LIMIT_MG = 400;

type Beans = Pick<Component, "name" | "species" | "processMethod" | "decaffeination">;
export type CaffeineCoffee = Beans & { decaf?: boolean; components?: Component[] | null };
type CaffeineBrew = { coffee?: string | null; method?: string | null; doseG?: number | null; waterG?: number | null };

const HALF_CAFF = /\bhalf[\s-]*caf(?:f(?:eine)?)?\b/i;
const DECAF = /\b(?:decaf(?:feinated)?|sugar[\s-]*cane decaffeination)\b/i;
const ROBUSTA = /\b(?:robusta|canephora)\b/i;
const ARABICA = /\barabica\b/i;

// Representative dry-coffee concentrations. See the caffeine model and sources in README.md.
export const CAFFEINE_MG_PER_GRAM = { arabica: 12, robusta: 22, decaf: 0.6 } as const;
export const CAFFEINE_EXTRACTION = {
  other: 0.9,
  espresso: { baseRatio: 2, base: 0.8, perRatio: 0.08, min: 0.6, max: 0.9 },
} as const;
const { arabica: ARABICA_MG_G, robusta: ROBUSTA_MG_G, decaf: DECAF_MG_G } = CAFFEINE_MG_PER_GRAM;

function caffeinePerGram(brew: CaffeineBrew, bag?: CaffeineCoffee): number {
  const describe = ({ name, species, processMethod }: Beans) => [name, species, processMethod].filter(Boolean).join(" ");
  const bagText = bag ? describe(bag) : brew.coffee ?? "";
  const amount = (text: string) => ROBUSTA.test(text)
    ? ARABICA.test(text) ? (ARABICA_MG_G + ROBUSTA_MG_G) / 2 : ROBUSTA_MG_G
    : ARABICA_MG_G;
  const marked = (mg: number, text: string, method?: Beans["decaffeination"]) => method
    ? method === "none" ? mg : DECAF_MG_G
    : HALF_CAFF.test(text) ? (mg + DECAF_MG_G) / 2 : DECAF.test(text) ? DECAF_MG_G : mg;
  let regular = amount(bagText);
  const parts = bag?.components;
  if (bag?.decaffeination ? bag.decaffeination !== "none" : bag?.decaf) return DECAF_MG_G;
  if (parts?.length) {
    const knownPct = parts.reduce((sum, part) => sum + (part.pct ?? 0), 0);
    const unknown = parts.filter((part) => part.pct == null).length;
    const unspecifiedPct = unknown ? Math.max(0, 100 - knownPct) / unknown : 0;
    const weight = knownPct + unknown * unspecifiedPct;
    if (weight > 0) {
      const blend = parts.reduce((sum, part) => {
        const text = describe(part);
        return sum + marked(amount(text), text, part.decaffeination) * (part.pct ?? unspecifiedPct);
      }, 0) / weight;
      // Bag process text can be a summary such as "Washed, Decaf (Swiss Water)".
      if (parts.some((part) => part.decaffeination || DECAF.test(describe(part)) || HALF_CAFF.test(describe(part)))) return blend;
      regular = blend;
    }
  }
  return marked(regular, bagText, bag?.decaffeination);
}

/** Estimate the caffeine in the entire brew in mg. Espresso's recorded water is its yield. */
export function estimateCaffeineMg(brew: CaffeineBrew, bag?: CaffeineCoffee): number | null {
  const dose = brew.doseG;
  if (dose == null || !Number.isFinite(dose) || dose <= 0) return null;
  const { espresso, other } = CAFFEINE_EXTRACTION;
  const ratio = brew.waterG != null && brew.waterG > 0 ? brew.waterG / dose : espresso.baseRatio;
  const extracted = brew.method === "espresso" ? Math.min(espresso.max, Math.max(espresso.min, espresso.base + (ratio - espresso.baseRatio) * espresso.perRatio)) : other;
  return dose * caffeinePerGram(brew, bag) * extracted;
}

export const caffeineShareMg = (brew: { caffeineMg?: number | null; share?: number }): number =>
  (brew.caffeineMg ?? 0) * (brew.share ?? 1);
