// Five months of fictional brewing on top of the demo data (bags bought every ~12 days, one or two
// brews a day), for the README screenshots and the online demo. All names are made up.
// Deterministic (seeded), and relative to today, so the history always ends now.
// `api(method, url, body)` calls a Brewlab API and resolves to the JSON reply.

/** The drawn cup photos in demo/photos, oldest (a blob) to newest (a tulip). */
export const PHOTOS = [1, 2, 3, 4, 5, 6].map((i) => ({
  1: "brew-u1-bebe55f91a4df3cb6238b8a9c66b6732.jpg", 2: "brew-u1-29597a58d866cface3f821cfb5c5e42e.jpg", 3: "brew-u1-489fcf749ce49c9093e8d0427ad1b2e5.jpg",
  4: "brew-u1-e96bf1689b9531aa28845066954f2af9.jpg", 5: "brew-u1-3ed63f24d2d06cef7d64ca79f218155c.jpg", 6: "brew-u1-65c1f7c1014023f1d7f7dd3d2dc16cf6.jpg",
})[i]);

export async function addHistory(api) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const day = (offset) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - offset); return d; };
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  // Bags bought every ~12 days; each lasts a couple of weeks.
  const BAGS = [
    ["Hillside Washed", "Example Roasters", "Ethiopia", "Washed", "Light", 24, ["jasmine", "lemon", "peach"]],
    ["Red Ridge AA", "Placeholder Beans", "Kenya", "Washed", "Light", 26, ["blackcurrant", "grapefruit"]],
    ["Valley Natural", "Sample Coffee Co.", "Ethiopia", "Natural", "Light", 22, ["strawberry", "cacao"]],
    ["Finca Demo", "Demo Coffee Lab", "Colombia", "Honey", "Medium-light", 20, ["caramel", "red apple"]],
    ["Morning Lot", "Example Roasters", "Rwanda", "Washed", "Light", 21, ["black tea", "orange"]],
    ["Cerrado Sample", "Sample Coffee Co.", "Brazil", "Natural", "Medium", 16, ["milk chocolate", "hazelnut"]],
    ["Highland Lot 4", "Placeholder Beans", "Guatemala", "Washed", "Medium", 19, ["brown sugar", "plum"]],
    ["Anaerobic Test", "Demo Coffee Lab", "Colombia", "Anaerobic", "Light", 28, ["tropical fruit", "rum"]],
  ];
  // Variety, producer and elevation (metres: one number, or a range) per bag (made up, like the rest).
  const ORIGIN = [
    ["Heirloom", "Example Hill washing station", [1950, 2100]], ["SL28, SL34", "Placeholder Farmers Co-op", [1750]], ["Heirloom", "Sample Valley farmers", [1800, 2000]],
    ["Castillo, Caturra", "Finca Demo", [1650]], ["Red Bourbon", "Morning Hill station", [1700, 1900]], ["Yellow Catuaí", "Fazenda Exemplo", [1100]],
    ["Bourbon, Caturra", "Highland Example farm", [1600]], ["Pink Bourbon", "Demo Lab partners", [1850]],
  ];
  const bags = [];
  for (let i = 0; i < BAGS.length; i++) {
    const [name, roaster, origin, processMethod, roastLevel, price, tastingNotes] = BAGS[i];
    const bought = 150 - i * 19;
    const finished = i < BAGS.length - 2 ? bought - 18 : null;
    const bag = await api("POST", "/api/inventory", {
      name, roaster, origin, processMethod, roastLevel, price, tastingNotes, amountG: 340,
      variety: ORIGIN[i][0], producer: ORIGIN[i][1], elevationLow: ORIGIN[i][2][0], elevationHigh: ORIGIN[i][2][1] ?? null, species: "Arabica",
      // One blend with a robusta part (Insights' Species and Blend charts have something to show).
      ...(name === "Cerrado Sample" ? { components: [
        { origin: "Brazil", processMethod: "Natural", species: "Arabica", variety: "Yellow Catuaí", producer: "Fazenda Exemplo", elevationLow: 1100, pct: 80 },
        { origin: "Vietnam", processMethod: "Natural", species: "Robusta (Canephora)", producer: "Example Highlands growers", elevationLow: 600, elevationHigh: 800, pct: 20 },
      ] } : {}),
      roastDate: ymd(day(bought + 4)), purchaseDate: ymd(day(bought)), openedDate: ymd(day(bought - 1)),
      finishedDate: finished != null ? ymd(day(finished)) : null, rating: [4, 4.5, 3.5, 4, 5, 3, 4, null][i],
    });
    bags.push({ ...bag, from: bought - 1, to: finished ?? 0 });
  }

  const RECIPES = [
    { recipeId: 1001, recipeName: "Hoffmann V60", brewerId: "hario-v60-02", brewerName: "Hario V60 02", method: "pourover", doseG: 15, waterG: 250, w: 5 },
    { recipeId: 1002, recipeName: "Kasuya 4:6", brewerId: "hario-v60-02", brewerName: "Hario V60 02", method: "pourover", doseG: 20, waterG: 300, w: 2 },
    { recipeId: 1015, recipeName: "AeroPress Default", brewerId: "aeropress", brewerName: "AeroPress", method: "aeropress", doseG: 15, waterG: 230, w: 3 },
    { recipeId: 1018, recipeName: "French Press Default", brewerId: "french-press", brewerName: "French press", method: "immersion", doseG: 30, waterG: 500, w: 1 },
  ];
  // An espresso machine and a flat white recipe: milk drinks in the log (drink, milk), some with a cup photo.
  const machine = await api("POST", "/api/gear/from-catalog", { catalogId: "breville-bambino" });
  // Its baskets (made up, like the rest): the double it came with and a precision one, every other shot each.
  const { baskets } = await api("PUT", `/api/gear/${machine.id}`, { ...machine, baskets: [{ name: "Single", grams: 9 }, { name: "Double", grams: 18 }, { name: "Precision", grams: 18 }] });
  // What the puck is prepared with, and how.
  const tool = async (kind, name) => (await api("POST", "/api/gear", { type: "other", kind, name })).id;
  const wdt = await tool("WDT tool", "Needle WDT tool"), tamper = await tool("Tamper", "Flat tamper");
  const puckPrep = [{ step: "WDT", id: wdt }, { step: "Tamp", id: tamper }];
  // …and what else is on the counter.
  const accessory = async (kind, name) => { const g = await api("POST", "/api/gear", { type: "other", kind, name }); return { id: g.id, name: g.name }; };
  const kettle = await accessory("Kettle", "Gooseneck kettle"), scale = await accessory("Scale", "Coffee scale"), server = await accessory("Server", "Glass server"), pitcher = await accessory("Milk pitcher", "350 ml pitcher");
  let shots = 0;
  const shot = await api("POST", "/api/recipes", { name: "Morning flat white", brewerId: machine.id, basket: baskets[1], puckPrep, accessories: [scale, pitcher], method: "espresso", doseG: 18, waterG: 36, tempC: 93,
    grinderId: "k-ultra", grindSetting: 38, targetSec: 30, drink: "Flat white", milkG: 110, milkType: "Whole", steps: [{ label: "Pull the shot", atSec: 0, targetWaterG: 36, detail: null }] });
  RECIPES.push({ recipeId: shot.id, recipeName: shot.name, brewerId: machine.id, brewerName: machine.name, method: "espresso", doseG: 18, waterG: 36, w: 3 });
  const DRINKS = [["Flat white", 110], ["Flat white", 110], ["Latte", 200], ["Cappuccino", 120], ["Cortado", 60], ["Espresso", null]];
  const weighted = RECIPES.flatMap((r) => Array(r.w).fill(r));
  const milkBrews = [];
  // Each grinder's setting for each method: inside its library range for that method (pour-over / AeroPress / French press).
  const GRINDERS = [["ode-gen2", "Fellow Ode Gen 2", { pourover: 5.5, aeropress: 4.5, immersion: 9 }], ["comandante-c40", "Comandante C40", { pourover: 22, aeropress: 18, immersion: 30 }],
    ["k-ultra", "1Zpresso K-Ultra", { pourover: 85, aeropress: 60, immersion: 95, espresso: 38 }]];
  // What the grinder can be set to: whole clicks, or the Ode's thirds.
  const grindOn = (id, v) => (id === "ode-gen2" ? Math.round(v * 3) / 3 : Math.round(v));
  // Two papers for the V60 (demo/filters.json), every other cup each: the second one finishes about half a minute sooner (made up, like the
  // rest). The timer's record goes on these brews, so Insights shows the brew times and the last pour to finish.
  const papers = (await api("GET", "/api/filters")).sort((a, b) => a.id - b.id).slice(0, 2);
  const PAPER_SEC = [15, -15];
  const stepsOf = new Map((await api("GET", "/api/recipes")).map((x) => [x.id, x.steps]));
  let cones = 0;
  const WATERS = [[2, "Third Wave Water Classic Light Roast"], [1, "Rao/Perger (Lotus drops)"], [null, null]];

  let n = 0;
  for (let off = 150; off >= 0; off--) {
    const d = day(off);
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    const count = rnd() < 0.08 ? 0 : weekend ? (rnd() < 0.6 ? 2 : 1) : rnd() < 0.3 ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const hour = k === 0 ? (weekend ? 8 + Math.floor(rnd() * 3) : 6 + Math.floor(rnd() * 2)) : 13 + Math.floor(rnd() * 3);
      const at = new Date(d); at.setHours(hour, Math.floor(rnd() * 60), 0, 0);
      if (at > new Date()) continue;
      const bag = bags.find((b) => off <= b.from && off >= b.to) ?? null;
      const r = pick(weighted);
      const [grinderId, grinderName, bases] = r.method === "immersion" ? GRINDERS[0] : r.method === "espresso" ? GRINDERS[2] : pick(GRINDERS);
      const espresso = r.method === "espresso";
      const [drink, milkG] = espresso ? pick(DRINKS) : [null, null];
      const base = bases[r.method];
      const [waterId, waterName] = pick(WATERS);
      const rating = rnd() < 0.15 ? null : Math.min(5, Math.max(2, Math.round((3.6 + rnd() * 1.6) * 2) / 2));
      const cone = r.brewerId === "hario-v60-02" && papers.length === 2 ? cones++ % 2 : null, steps = cone == null ? null : stepsOf.get(r.recipeId);
      const paper = (totalTimeSec) => (cone == null ? { totalTimeSec } : {
        totalTimeSec: totalTimeSec + PAPER_SEC[cone], filters: [{ id: papers[cone].id, name: papers[cone].name, n: 1, place: null }],
        ...(steps?.length ? { steps, timeline: { steps: steps.map((s) => ({ plannedSec: s.atSec ?? 0, startSec: s.atSec ?? 0, plannedG: s.targetWaterG, pouredG: s.targetWaterG })), finishSec: totalTimeSec + PAPER_SEC[cone] } } : {}),
      });
      const brew = await api("POST", "/api/brews", {
        ...r, w: undefined, grinderId, grinderName, grindSetting: grindOn(grinderId, base + (rnd() - 0.5) * base * 0.1),
        inventoryId: bag?.id ?? null, coffee: bag?.name ?? null, tempC: r.method === "immersion" ? 94 : espresso ? 93 : 96, ...paper(espresso ? 26 + Math.floor(rnd() * 9) : (cone == null ? 150 : 165) + Math.floor(rnd() * 60)),
        ...(espresso ? { basket: baskets[1 + (shots++ % 2)], puckPrep, targetSec: 30, drink, milkG, milkType: milkG ? (rnd() < 0.7 ? "Whole" : "Oat") : null } : {}),
        accessories: espresso ? (milkG ? [scale, pitcher] : [scale]) : r.method === "pourover" ? [kettle, scale, server] : [kettle, scale],
        rating, waterId, waterName, brewedAt: at.toISOString(),
        // The scales on most rated brews, loosely following the rating: a better cup lands nearer balanced and just right
        // (sour or bitter, weak or strong, either side), cleaner and sweeter.
        sliders: rating != null && rnd() < 0.8 ? (() => {
          const q = (rating - 3) / 2, v = (x) => Math.min(5, Math.max(1, Math.round(x + (rnd() - 0.5) * 1.4)));
          const off = (k) => 3 + (rnd() < 0.5 ? -1 : 1) * Math.max(0, (1 - q) * k);
          return { extraction: v(off(2)), strength: v(off(1.4)), clarity: v(3 + 1.3 * q), acidity: v(3 + q), sweetness: v(3 + 1.5 * q), body: v(3 + (rnd() - 0.5)) };
        })() : undefined,
      });
      if (milkG) milkBrews.push(brew.id);
      n++;
    }
  }
  // The Hoffmann recipe asks for the first paper, and both are counted (one running low).
  if (papers.length === 2) {
    const hoffmann = (await api("GET", "/api/recipes")).find((x) => x.id === 1001);
    await api("PUT", "/api/recipes/1001", { ...hoffmann, filters: [{ id: papers[0].id, name: papers[0].name, n: 1, place: null }] });
    for (const [i, count] of [64, 9].entries()) await api("PUT", `/api/filters/${papers[i].id}`, { ...papers[i], count });
  }
  // Cup photos (demo/photos, drawn): six milk drinks spread over the months, the latte art getting better.
  const photos = PHOTOS.map((file, i) => ({ brewId: milkBrews[Math.floor((i * (milkBrews.length - 1)) / (PHOTOS.length - 1))], file })).filter((x) => x.brewId != null);
  return { bags: bags.length, brews: n, photos };
}
