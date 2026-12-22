import { useRef } from "react";
import { ChoiceField, WaterInput } from "../ui";
import { useBrewVocab } from "./Advice";
import { asksDrink, drinkWord, drinkWords, hasMilk } from "../../shared/drinks";

export type DrinkValue = { drink: string; milkG: number | null; milkType: string };
export const drinkValue = (x?: { drink?: string | null; milkG?: number | null; milkType?: string | null } | null): DrinkValue =>
  ({ drink: x?.drink ?? "", milkG: x?.milkG ?? null, milkType: x?.milkType ?? "" });
/** What a form sends: blanks as null. */
export const drinkPayload = (d: DrinkValue) => ({ drink: d.drink.trim() || null, milkG: d.milkG, milkType: d.milkType.trim() || null });

/**
 * Drink, milk and milk type, for an espresso or moka brew or recipe (catalog/brew-vocab.json `drinkMethods`); nothing for
 * other methods. Milk shows for a milk drink, a drink of your own, or when milk is already recorded. A milk drink's typical
 * amount is only a hint.
 */
export function DrinkFields({ idPrefix, method, shown, value, onChange }: { idPrefix: string; method: string | null | undefined; shown?: boolean; value: DrinkValue; onChange: (d: DrinkValue) => void }) {
  const vocab = useBrewVocab();
  // Milk set aside when a drink without milk was picked, to put back if a milk drink is picked again.
  const parked = useRef<{ milkG: number | null; milkType: string } | null>(null);
  // `shown` overrides the method (a brew whose method can't be worked out any more keeps its recorded drink showing).
  if (!vocab) return null;
  if (!(shown ?? asksDrink(method, vocab))) {
    // A drink left over from before the method or brewer changed: say it goes, rather than dropping it unseen.
    const left = drinkWords(drinkPayload(value));
    return left ? <p className="hint" data-testid={`${idPrefix}-drink-cleared`}>{left} is kept only for espresso and moka, so saving clears it.</p> : null;
  }
  const word = drinkWord(value.drink, vocab);
  const milk = hasMilk(value, vocab);
  return (
    <div className="group" data-testid={`${idPrefix}-drink-fields`}>
      <ChoiceField id={`${idPrefix}-drink`} label="Drink" value={value.drink} options={(vocab.drinks ?? []).map((d) => d.label)}
        onChange={(drink) => {
          // A listed drink without milk (an espresso) clears the milk and hides it; back to a milk drink before saving, the
          // milk typed comes back. A drink of your own keeps the milk fields (an americano with a splash).
          const next = drinkWord(drink, vocab);
          if (next && !next.milk && (value.milkG != null || value.milkType)) {
            parked.current = { milkG: value.milkG, milkType: value.milkType };
            onChange({ drink, milkG: null, milkType: "" });
          } else if (parked.current && (next ? next.milk : drink.trim()) && value.milkG == null && !value.milkType) {
            onChange({ drink, ...parked.current });
            parked.current = null;
          } else onChange({ ...value, drink });
        }} />
      {milk && <WaterInput id={`${idPrefix}-milk`} label="Milk" grams={value.milkG} onChange={(milkG) => onChange({ ...value, milkG })} />}
      {milk && word?.milkG != null && value.milkG == null && <p className="hint">{/^[aeiou]/i.test(word.label) ? "An" : "A"} {word.label.toLowerCase()} usually takes about {word.milkG} g of milk.</p>}
      {milk && <ChoiceField id={`${idPrefix}-milk-type`} label="Milk type" value={value.milkType} options={(vocab.milkTypes ?? []).map((m) => m.label)}
        onChange={(milkType) => onChange({ ...value, milkType })} />}
    </div>
  );
}
