import type { Component } from "./composition.js";

export const DEFAULT_CAFFEINE_LIMIT_MG = 400;

type Beans = Pick<Component, "name" | "species" | "processMethod">;
export type CaffeineCoffee = Beans & { decaf?: boolean; components?: Component[] | null };
type CaffeineBrew = { coffee?: string | null; method?: string | null; doseG?: number | null; waterG?: number | null };

const HALF_CAFF = /\bhalf[\s-]*caf(?:f(?:eine)?)?\b/i;
const DECAF = /\b(?:decaf(?:feinated)?|sugar[\s-]*cane decaffeination)\b/i;
const ROBUSTA = /\b(?:robusta|canephora)\b/i;
const ARABICA = /\barabica\b/i;

// Representative dry-coffee concentrations. See the caffeine model and sources in README.md.
const ARABICA_MG_G = 12;
const ROBUSTA_MG_G = 22;
const DECAF_MG_G = 0.6;

function caffeinePerGram(brew: CaffeineBrew, bag?: CaffeineCoffee): number {
  const describe = ({ name, species, processMethod }: Beans) => [name, species, processMethod].filter(Boolean).join(" ");
  const bagText = `${brew.coffee ?? ""} ${describe(bag ?? {})}`;
  const amount = (text: string) => ROBUSTA.test(text)
    ? ARABICA.test(text) ? (ARABICA_MG_G + ROBUSTA_MG_G) / 2 : ROBUSTA_MG_G
    : ARABICA_MG_G;
  const marked = (mg: number, text: string) => HALF_CAFF.test(text) ? (mg + DECAF_MG_G) / 2 : DECAF.test(text) ? DECAF_MG_G : mg;
  let regular = amount(bagText);
  const parts = bag?.components;
  if (bag?.decaf) return DECAF_MG_G;
  if (parts?.length) {
    const knownPct = parts.reduce((sum, part) => sum + (part.pct ?? 0), 0);
    const unknown = parts.filter((part) => part.pct == null).length;
    const unspecifiedPct = unknown ? Math.max(0, 100 - knownPct) / unknown : 0;
    const weight = knownPct + unknown * unspecifiedPct;
    if (weight > 0) {
      const blend = parts.reduce((sum, part) => {
        const text = describe(part);
        return sum + marked(amount(text), text) * (part.pct ?? unspecifiedPct);
      }, 0) / weight;
      // Bag process text can be a summary such as "Washed, Decaf (Swiss Water)".
      if (parts.some((part) => DECAF.test(describe(part)) || HALF_CAFF.test(describe(part)))) return blend;
      regular = blend;
    }
  }
  return marked(regular, bagText);
}

/** Estimate the caffeine in the entire brew in mg. Espresso's recorded water is its yield. */
export function estimateCaffeineMg(brew: CaffeineBrew, bag?: CaffeineCoffee): number | null {
  const dose = brew.doseG;
  if (dose == null || !Number.isFinite(dose) || dose <= 0) return null;
  const ratio = brew.waterG != null && brew.waterG > 0 ? brew.waterG / dose : 2;
  const extracted = brew.method === "espresso" ? Math.min(0.9, Math.max(0.6, 0.8 + (ratio - 2) * 0.08)) : 0.9;
  return dose * caffeinePerGram(brew, bag) * extracted;
}

export const caffeineShareMg = (brew: { caffeineMg?: number | null; share?: number }): number =>
  (brew.caffeineMg ?? 0) * (brew.share ?? 1);
