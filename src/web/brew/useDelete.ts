// Deleting something, for its ⋯ menu and its editor alike: the same question, the same reload. Each gives whether it was deleted.
import { api, type Brew, type CaffeineDrink, type CoffeeFilter, type CoffeeUse, type Gear, type WaterRecipe } from "../api";
import { useData } from "../ui";
import { nameList } from "./BrewLog";

export function useDelete() {
  const { act, reload, recipes, setFilters } = useData();
  const gone = async (ask: string, run: () => Promise<unknown>, done: string): Promise<boolean> => confirm(ask) && Boolean(await act(run, done));
  return {
    gear: (g: Pick<Gear, "id" | "name" | "type">) => {
      const n = recipes.filter((r) => r.brewerId === g.id || r.grinderId === g.id).length;
      return gone(`Delete ${g.name}?${n ? ` ${n} recipe${n === 1 ? " keeps" : "s keep"} its name.` : ""} To keep a record of it, switch on No longer used instead.`,
        async () => { await api.del(`/api/gear/${g.id}`); await reload(["gear", "recipes", "brews"]); }, `${g.name} deleted`);
    },
    filter: (f: Pick<CoffeeFilter, "id" | "name">) => gone(`Delete ${f.name}? Recipes and brews that used it keep its name.`,
      async () => { await api.del(`/api/filters/${f.id}`); setFilters((x) => x.filter((y) => y.id !== f.id)); await reload(["recipes", "brews"]); }, `${f.name} deleted`),
    water: (w: Pick<WaterRecipe, "id" | "name">) => gone(`Delete ${w.name}? Recipes and brews that used it keep its name.`,
      async () => { await api.del(`/api/water/${w.id}`); await reload(["water", "recipes", "brews"]); }, "Water deleted"),
    brew: (b: Pick<Brew, "id" | "drinkers">) => gone((b.drinkers?.length ?? 0) > 1 ? `Delete this brew? It's also gone from ${nameList(b.drinkers!.slice(1).map((d) => d.name))}'s log.` : "Delete this brew?",
      async () => { await api.del(`/api/brews/${b.id}`); await reload(["brews", "bags", "water"]); }, "Brew deleted"),
    /** Whoever lists them reads them again. */
    drink: (d: Pick<CaffeineDrink, "id" | "name">) => gone(`Delete ${d.name}?`, () => api.del(`/api/caffeine-drinks/${d.id}`), "Caffeine deleted"),
    use: (u: Pick<CoffeeUse, "id" | "inventoryId" | "grams">) => gone(`Remove this use of ${u.grams} g?${u.inventoryId != null ? " It goes back to what's left in the bag." : ""}`,
      async () => { await api.del(`/api/coffee-uses/${u.id}`); await reload(["bags"]); }, "Use removed"),
  };
}
