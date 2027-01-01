// Keeps the assistant, the Prometheus metrics and CoffeeJSON in step with the app's data. Each part lists what the app stores
// and where the other side has it, or why it doesn't: a new field, table or endpoint fails here until someone decides.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-step-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { collect, render } = await import("../dist/server/metrics.js");
const schemas = await import("../dist/server/schemas.js");
const { AssistantOut, ACTION_TYPES } = await import("../dist/server/llm.js");
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** The keys of an object schema, through any refinement, default or list around it. */
const keysOf = (z) => { while (z && !z.shape) z = z.element ?? z.def?.in ?? z.def?.innerType; return Object.keys(z.shape); };
const words = (s) => s.trim().split(/\s+/);
/** Every `have` is decided and nothing decided is gone. */
const settled = (have, decided, what) => {
  assert.deepEqual(have.filter((k) => !(k in decided)), [], `${what}: new, so decide it here`);
  assert.deepEqual(Object.keys(decided).filter((k) => !have.includes(k)), [], `${what}: listed here but gone`);
};
const all = (names, why) => Object.fromEntries(words(names).map((n) => [n, why]));

/* ------------------------------ the assistant ------------------------------ */

const NAMES = "filled from the item it's linked to", FILE = "comes with an opened file", KEPT = "worked out or kept by the app";
/** What a form saves that the assistant's draft of it doesn't have, and why. */
const NOT_DRAFTED = {
  recipes: [schemas.RecipeSchema, { ...all("brewerName grinderName waterName", NAMES), coffeejson: FILE, favorite: "a tap on the star", grindSecondary: "for the person to set on the grinder" }],
  brews: [schemas.BrewSchema, { ...all("recipeName brewerName grinderName waterName", NAMES), ...all("method steps targetSec timeline aidenProgram suggestionFrom", KEPT), brewedAt: "brewedOn", sliders: "scales", photos: "photoNumber",
    grindSecondary: "for the person to set on the grinder", techniqueTried: "confirmed in the log", ...all("roasterNoteScores brewerDrank drinkerMl guests guestMl", "asked in the log's own form") }],
  gear: [schemas.GearSchema, { ...all("grindRanges rangeInfo", "ranges are never made up: from the library or the person"), espressoCapable: "older apps only", ...all("profiles filterFits basketName coffeejsonId", "set in the gear editor"), category: "blade, or the library's",
    care: "set in the gear editor", photo: "photoPages" }],
  bags: [schemas.InventorySchema, { coffeejson: FILE, elevation: "elevationLow and elevationHigh", frozenPeriods: "freeze_bag and thaw_bag", openedDate: "open_bag", finishedDate: "finish_bag", source: KEPT, photo: "photoPages",
    rating: "a tap on the stars", restWindow: "set in the bag editor" }],
  waters: [schemas.WaterSchema, { ...all("baseName baseGh baseKh", "bases come from the library"), concentrate: "set in the water editor", source: KEPT }],
  filters: [schemas.FilterSchema, { count: "the person counts them", packs: "Add a pack", fits: "shape", source: KEPT, photo: "photoPages" }],
};
test("the assistant's drafts have what the forms save", () => {
  for (const [kind, [form, why]] of Object.entries(NOT_DRAFTED)) {
    const draft = keysOf(AssistantOut.shape[kind]);
    settled(keysOf(form).filter((k) => !draft.includes(k)), why, `${kind} form`);
    for (const [k, w] of Object.entries(why)) if (/^[a-z]+[A-Z]\w*$/.test(w)) assert.ok(draft.includes(w), `${kind}.${k}: the draft has ${w}`);
  }
});

/** What can be added or done through the API: a draft kind, an action, or why only by hand. */
const DONE_BY = {
  "/brews": "brews", "/recipes": "recipes", "/gear": "gear", "/gear/from-catalog": "gear", "/inventory": "bags", "/water": "waters", "/water/from-catalog": "waters", "/filters": "filters", "/filters/from-catalog": "filters",
  "/caffeine-drinks": "add_caffeine", "/inventory/:id/use": "use_coffee", "/inventory/:id/open": "open_bag", "/inventory/:id/finish": "finish_bag", "/inventory/:id/remaining": "set_remaining",
  ...all("/assistant /assistant/product /inventory/:id/recommend-brew /brews/:id/suggestion", "by hand: asks the AI itself"),
  ...all("/import/photo /import/lookup /import/link /import/page-photos /import/prices /import/text /coffeejson/read", "by hand: reads a page, file or photo; saves nothing"),
  ...all("/recipes/:id/copy /gear/:id/library-entry /gear/:id/convert-to-clicks /gear/:id/reset-ranges", "by hand: the item's own menu or editor"),
  ...all("/brews/:id/follow-up/keep /brews/:id/follow-up/revert", "by hand: the brew's follow-up shows what it changes"),
  "/filters/:id/past-brews": "by hand: picks from the brews", "/gear/:id/care": "by hand: a tap on the reminder",
  ...all("/tastings /avoids /candidates /refresh /prefs/reset /suggestions/:id /rules/check /picks/:id/add-to-inventory /inventory/add-from-recommendation", "by hand: Discover"),
};
test("everything that can be added has a way in through the assistant, or a reason", () => {
  const dir = new URL("../src/server/", import.meta.url);
  const posts = words("routes-brew routes-filters routes-water routes-care routes-discover routes-coffeejson").flatMap((f) => [...fs.readFileSync(new URL(`${f}.ts`, dir), "utf8").matchAll(/\br\.post\("([^"]+)"/g)].map((m) => m[1]));
  settled(posts, DONE_BY, "POST endpoints");
  const known = [...Object.keys(NOT_DRAFTED), ...ACTION_TYPES];
  for (const [url, by] of Object.entries(DONE_BY)) assert.ok(by.startsWith("by hand: ") || known.includes(by), `${url}: ${by}`);
});

/* ------------------------------ Prometheus ------------------------------ */

const ID = "- an id or a name's link", BOOK = "- bookkeeping", TEXT = "- free text", LIB = "- the library's own data";
/** Column → a metric that reads it, or "- why not". A table with a string is left out whole. */
const MEASURED = {
  brews: { ...all("id recipeId brewerId grinderId inventoryId waterId userId", ID), recipeName: "brews_by_recipe_total", brewerName: "brews_by_brewer_total", method: "brews_by_method_total", coffee: "brews_by_coffee_total", doseG: "coffee_used_grams_total",
    waterG: "water_used_grams_total", tempC: "last_brew_temperature_celsius", grinderName: "brews_by_grinder_total", ...all("grindSetting grindSecondary", "- only means something on its own grinder"), steps: "- the recipe's", rating: "brews_by_rating_total", ...all("notes tasteTags processTags", TEXT),
    totalTimeSec: "last_brew_duration_seconds", brewedAt: "brews_by_day_total", drink: "brews_by_drink_total", milkG: "milk_used_grams_total", milkType: "brews_by_milk_total", ...all("preGround grindSize", "brews_by_grind_size_total"), grindTimeSec: "- only means something on its own grinder",
    basket: "brews_by_basket_total", puckPrep: "brews_by_prep_tool_total", accessories: "brews_by_accessory_total", targetSec: "brews_by_target_time_total", caffeineCoffee: "caffeine_estimated_by_day_milligrams", ...all("brewerDrank drankMl guests guestMl", "caffeine_estimated_window_milligrams"), photos: "- files", ...all("aidenProgram timeline", "- one brew's own record"),
    sliders: "brew_scale_answers_total", ...all("roasterNotes roasterNoteScores", "brew_roaster_note_answers_total"), waterName: "brews_by_water_total", filters: "brews_by_filter_total" },
  brew_drinkers: { ...all("brewId userId", ID), rating: "brew_rating_average", ...all("notes tasteTags", TEXT), drankMl: "caffeine_estimated_window_milligrams", sliders: "brew_scale_answers_total", roasterNoteScores: "brew_roaster_note_answers_total" },
  inventory_items: { ...all("id ownerId", ID), name: "bag_remaining_grams", roaster: "bags_by_roaster_total", origin: "bags_by_origin_total", processMethod: "bags_by_process_total", decaffeination: "caffeine_estimated_by_day_milligrams", roastLevel: "bags_by_roast_level_total", roastDate: "bag_days_off_roast", purchaseDate: "bags_bought_by_month_total",
    openedDate: "bag_days_open", finishedDate: "bag_days_open_to_finish_average", amountG: "bag_size_grams", price: "spent_total", ...all("url notes producer", TEXT), rating: "bag_rating", photo: "- files", ...all("source createdAt updatedAt coffeejson", BOOK), status: "bags", tastingNotes: "bags_by_tasting_note_total", unloggedG: "stash_remaining_grams",
    ...all("frozenPeriods restWindow", "bag_freshness"), variety: "brews_by_variety_total", species: "bags_by_species_total", components: "bags_by_blend_total", ...all("elevation elevationLow elevationHigh", "brews_by_elevation_total"), ...all("preGround grindSize", "brews_by_grind_size_total") },
  gear_items: { ...all("id ownerId", ID), name: "brews_by_grinder_total", type: "gear_items", kind: "accessories", price: "gear_cost", acquiredDate: "spending_by_month_total", retiredDate: "accessories", care: "gear_care_due", baskets: "brews_by_basket_total", photo: "- files", url: TEXT,
    ...all("brand details units burrs espressoCapable variants grindRanges defaultMethod category rangeInfo profiles automatic filterFits basketName coffeejsonId", "- what the gear is, not what's done with it"), ...all("builtin catalogId catalogVersion createdAt updatedAt grindUnitMigrationFactor grindUnitMigratedAt grindUnitMigrationVersion", BOOK) },
  coffee_filters: { ...all("id ownerId", ID), ...all("name brand stockCount stockFrom", "filter_left"), price: "spending_total", ...all("acquiredDate packs", "spending_by_month_total"), ...all("material color size fits packSize", "- what the filter is"), notes: TEXT, photo: "- files", ...all("source catalogId catalogSize catalogVersion createdAt updatedAt", BOOK) },
  recipes: "- counted (recipes, recipes_favorite); what's brewed with them is in brews", water_recipes: "- counted (water_recipes); what's brewed with them is in brews",
  coffee_uses: { ...all("id userId inventoryId", ID), coffee: "- the bag's", grams: "coffee_used_without_brew_grams_total", usedAt: "coffee_used_without_brew_by_month_grams_total" },
  caffeine_drinks: { ...all("id userId", ID), name: TEXT, ...all("mg drankAt", "caffeine_not_brewed_by_day_milligrams") },
  gear_care: "- read by gear_care_due", brew_suggestions: "- counted (brew_suggestions)", bag_notes: "- read by bag_rating", ...all("board_editions tastings avoids refresh_state discover_state picks", "- counted (discover_*, tastings, avoids)"),
  users: "- counted (household_people)", settings: "- settings", user_settings: "- settings", bag_corrections: "- a correction, not coffee used",
  ...all("meta refresh_candidates use_ops pack_ops brew_ops care_notices", BOOK), ...all("sessions api_tokens password_tokens push_devices user_identities", "- never: accounts and devices"),
};
test("every stored field is in the metrics, or has a reason not to be", () => {
  const db = openDb(path.join(tmp, "metrics.sqlite")), text = render(collect(db, new Date(2026, 11, 20)));
  const served = new Set([...text.matchAll(/^# HELP brewlab_(\S+)/gm)].map((m) => m[1]));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite%'").pluck().all();
  settled(tables, MEASURED, "tables");
  for (const [table, cols] of Object.entries(MEASURED)) {
    if (typeof cols === "string") continue;
    settled(db.pragma(`table_info(${table})`).map((c) => c.name), cols, table);
    for (const [col, metric] of Object.entries(cols)) if (!metric.startsWith("- ")) assert.ok(served.has(metric), `${table}.${col}: /metrics serves ${metric}`);
  }
  db.close();
});

/* ------------------------------ CoffeeJSON ------------------------------ */

/** What a share can't carry, and why. Everything else has to come back as it went. */
const NOT_SHARED = {
  recipes: { ...all("inventoryId coffee", "the coffee goes as its own part of the file"), favorite: "your own", coffeejson: "the opened file itself", ...all("brewerName grinderName", "read back as your own gear"),
    ...all("waterId waterName grindSecondary roastLevel preGround accessories", "said as not included") },
  bags: { ...all("amountG price purchaseDate openedDate finishedDate frozenPeriods rating notes url source photo status", "your own, never shared"), coffeejson: "the opened file itself", elevation: "elevationLow and elevationHigh", decaffeination: "shared as decaf only, and said", grindSize: "the bag's own setting", preGround: "the coffee's form" },
};
test("a recipe and a coffee come back from CoffeeJSON as they were, or the share says what's missing", async () => {
  const db = openDb(path.join(tmp, "share.sqlite")), server = await new Promise((r) => { const s = createApp(db).app.listen(0, "127.0.0.1", () => r(s)); });
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }), out = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(out)}`); return out;
  };
  const back = async (url) => { const share = await call("GET", url); return { share, read: await call("POST", "/coffeejson/read", { text: JSON.stringify(share.document), langs: ["en"], today: "2026-12-20" }) }; };
  try {
    // Gear is matched by its CoffeeJSON id, never by name (only a blade grinder's: it has no dial to get wrong).
    const machine = await call("POST", "/gear", { name: "Example Machine", type: "brewer", category: "espresso-machine", defaultMethod: "espresso", coffeejsonId: "breville-bambino", baskets: [{ id: "b18", name: "Double", grams: 18 }] });
    const grinder = await call("POST", "/gear", { name: "Example Grinder", type: "grinder", units: "clicks", coffeejsonId: "1zpresso-zp6", grindRanges: { min: 0, max: 100, step: 1, methods: { espresso: { low: 10, high: 20 } } } });
    const blade = await call("POST", "/gear", { name: "Example Blade", type: "grinder", category: "blade-grinder" });
    const tool = await call("POST", "/gear", { name: "Example Tamper", type: "other", kind: "Tamper" });
    const scale = await call("POST", "/gear", { name: "Example Scale", type: "other", kind: "Scale" });
    const screen = await call("POST", "/filters", { name: "Example Screen", material: "metal" }), water = await call("POST", "/water", { name: "Example Water", baseId: "distilled", volume: 1, volumeUnit: "L", additives: [] });
    const recipe = { name: "Example Flat White", brewerId: machine.id, method: "espresso", doseG: 18, waterG: 36, tempC: 93, grinderId: grinder.id, grindSetting: 14, grindSecondary: "3", drink: "Flat white", milkG: 120, milkType: "Oat", targetSec: 30, notes: "Purge first.",
      steps: [{ label: "Pull", detail: "Watch the colour", atSec: 0, targetWaterG: null }], filters: [{ id: screen.id, name: screen.name, n: 1, place: "top" }], basket: { id: "b18", name: "Double", grams: 18 }, puckPrep: [{ step: "WDT", id: null, name: null }, { step: "Tamp", id: tool.id, name: tool.name }], accessories: [{ id: scale.id, name: scale.name }],
      waterId: water.id, waterName: water.name, roastLevel: "medium", coffee: "Example Lot" };
    const chopped = { name: "Example Blade Brew", method: "immersion", doseG: 20, waterG: 300, grinderId: blade.id, grindSize: "coarse", grindTimeSec: 12, steps: [{ label: "Pour", detail: "", atSec: 0, targetWaterG: 300 }] };
    const ground = { name: "Example Ground Brew", method: "batch", doseG: 60, waterG: 1000, preGround: true, grindSize: "medium", steps: [] };
    const came = new Set(), tried = new Set();
    for (const sent of [recipe, chopped, ground]) {
      const { id } = await call("POST", "/recipes", sent), saved = (await call("GET", "/recipes")).find((r) => r.id === id), { share, read } = await back(`/recipes/${id}/coffeejson`), got = read.recipes[0].draft;
      for (const k of Object.keys(sent)) {
        if (k in NOT_SHARED.recipes) continue;
        tried.add(k);
        const plain = (v) => JSON.stringify(k === "steps" ? v.map((s) => [s.atSec, s.targetWaterG, s.detail || ""]) : v ?? null, (key, x) => (key === "id" ? undefined : x)); // linked to your own again by name when saved
        if (sent === ground && k === "steps") continue; // a recipe without steps gets one to start from
        if (k === "notes") assert.ok(got.notes.startsWith(saved.notes), got.notes); // what the sender ground at is added
        else assert.equal(plain(got[k]), plain(saved[k]), `${sent.name}: ${k}`);
        came.add(k);
      }
      if (sent === recipe) for (const said of [/water recipe \(Example Water\)/, /secondary grind/, /roast level/, /accessories \(Example Scale\)/]) assert.match(share.leftOut.join("; "), said);
      if (sent === ground) assert.match(share.leftOut.join("; "), /pre-ground/);
    }
    settled(keysOf(schemas.RecipeSchema).filter((k) => !came.has(k)), NOT_SHARED.recipes, "recipe fields that don't come back"); assert.deepEqual([...tried], [...came]);

    const single = { name: "Example Lot", roaster: "Example Roasters", origin: "Ethiopia", processMethod: "Washed", variety: "Gesha", producer: "Example Farm", species: "Arabica", elevationLow: 1800, elevationHigh: 2000, roastLevel: "medium", roastDate: "2026-12-01", tastingNotes: ["jasmine", "peach"], restWindow: { rest: 10, peakEnd: 40 }, preGround: true };
    const part = (name, origin, pct) => ({ name, origin, processMethod: "Washed", variety: "Caturra", species: "Arabica", producer: "Example Farm", elevationLow: 1500, elevationHigh: null, decaffeination: null, pct });
    const blend = { name: "Example Blend", roaster: "Example Roasters", roastLevel: "medium", components: [part("North lot", "Brazil", 60), part("South lot", "Colombia", 40)] };
    const cameBag = new Set();
    for (const sent of [single, blend]) {
      const { id } = await call("POST", "/inventory", sent), saved = (await call("GET", "/inventory")).find((b) => b.id === id), { read } = await back(`/inventory/${id}/coffeejson?notes=1`), got = read.beans[0].draft;
      for (const k of Object.keys(sent)) { if (k in NOT_SHARED.bags && k !== "preGround") continue; const plain = (v) => JSON.stringify(k === "components" ? v.map((c) => Object.fromEntries(Object.entries(c).filter(([key, x]) => x != null && key !== "coffeejsonIndex").sort())) : v ?? null); assert.equal(plain(got[k]), plain(saved[k]), `${sent.name}: ${k}`); if (!(k in NOT_SHARED.bags)) cameBag.add(k); }
    }
    const { status: _s, ...bagOnly } = NOT_SHARED.bags;
    settled(keysOf(schemas.InventorySchema).filter((k) => !cameBag.has(k)), bagOnly, "bag fields that don't come back");
  } finally { server.close(); db.close(); }
});
