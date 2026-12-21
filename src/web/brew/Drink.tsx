import { ChoiceField, WaterInput } from "../ui";
import { useBrewVocab } from "./Advice";
import { asksDrink, drinkWord, hasMilk } from "../../shared/drinks";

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
export function DrinkFields({ idPrefix, method, value, onChange }: { idPrefix: string; method: string | null | undefined; value: DrinkValue; onChange: (d: DrinkValue) => void }) {
  const vocab = useBrewVocab();
  if (!vocab || !asksDrink(method, vocab)) return null;
  const word = drinkWord(value.drink, vocab);
  const milk = hasMilk(value, vocab);
  return (
    <div className="group" data-testid={`${idPrefix}-drink-fields`}>
      <ChoiceField id={`${idPrefix}-drink`} label="Drink" value={value.drink} options={(vocab.drinks ?? []).map((d) => d.label)}
        onChange={(drink) => onChange({ ...value, drink })} />
      {milk && <WaterInput id={`${idPrefix}-milk`} label="Milk" grams={value.milkG} onChange={(milkG) => onChange({ ...value, milkG })} />}
      {milk && word?.milkG != null && value.milkG == null && <p className="hint">{/^[aeiou]/i.test(word.label) ? "An" : "A"} {word.label.toLowerCase()} usually takes about {word.milkG} g of milk.</p>}
      {milk && <ChoiceField id={`${idPrefix}-milk-type`} label="Milk type" value={value.milkType} options={(vocab.milkTypes ?? []).map((m) => m.label)}
        onChange={(milkType) => onChange({ ...value, milkType })} />}
    </div>
  );
}
