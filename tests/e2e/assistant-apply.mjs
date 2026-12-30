// Run against a disposable install with demo data: the assistant's bag actions (and what's left), and changes applied with one tap.
// Apply must save exactly the before → after lines it shows: every other field of the item comes back unchanged.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const call = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const out = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path}: ${JSON.stringify(out)}`);
  return out;
};
const find = async (list, id) => (await call("GET", list)).find((x) => x.id === id);
/** Everything but what was meant to change (and the time it changed) is the same as before. */
const sameExcept = (before, after, changed, what) => {
  for (const k of Object.keys(before)) if (![...changed, "updatedAt"].includes(k)) assert.deepEqual(after[k], before[k], `${what}: ${k} is unchanged`);
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const made = { inventory: [], recipes: [], brews: [], water: [], gear: [] };
try {
  const gear = await call("GET", "gear");
  const grinder = gear.find((g) => g.type === "grinder" && g.grindRanges?.methods?.pourover), brewer = gear.find((g) => g.type === "brewer");
  const range = grinder.grindRanges.methods.pourover;
  const bag = await call("POST", "inventory", { name: "Apply test bag", roaster: "Test roaster", amountG: 250, roastDate: "2026-11-01", price: 18, notes: "Kept as it is" });
  made.inventory.push(bag.id);
  const recipe = await call("POST", "recipes", { name: "Apply test recipe", brewerId: brewer.id, grinderId: grinder.id, method: "pourover", doseG: 15, waterG: 250, tempC: 93, grindSetting: range.low,
    notes: "Swirl at the end", steps: [{ label: "Bloom", atSec: 0, targetWaterG: 50, detail: null }, { label: "Pour", atSec: 45, targetWaterG: 250, detail: null }] });
  const loose = await call("POST", "recipes", { name: "Apply loose recipe", brewerId: brewer.id, method: "pourover", doseG: 15, waterG: 250, tempC: 93,
    steps: [{ label: "Bloom", atSec: 0, targetWaterG: 50, detail: "Pour 50 g and wait" }] });
  const latteRecipe = await call("POST", "recipes", { name: "Apply latte recipe", brewerId: brewer.id, method: "espresso", doseG: 18, waterG: 36, steps: [], drink: "Latte", milkG: 110, milkType: "Oat" });
  made.recipes.push(recipe.id, loose.id, latteRecipe.id);
  const brew = await call("POST", "brews", { coffee: "Apply test coffee", brewerId: brewer.id, grinderId: grinder.id, grindSetting: range.low, doseG: 15, waterG: 250, tempC: 93, rating: 3.5, notes: "Bright", tasteTags: ["sour"], sliders: { strength: 3 } });
  const shot = await call("POST", "brews", { coffee: "Apply test shot", brewerId: brewer.id, method: "espresso", doseG: 18, waterG: 36, rating: 4, notes: "Silky" });
  made.brews.push(brew.id, shot.id);
  const water = await call("POST", "water", { name: "Apply test water", baseId: "distilled", volume: 1, volumeUnit: "L", additives: [{ additiveId: "epsom-salt", name: "Epsom salt", amount: 0.1, unit: "g" }], notes: "For light roasts" });
  const tapWater = await call("POST", "water", { name: "Apply tap water", baseId: null, baseName: "Tap", baseGh: 120, baseKh: 80, volume: 1, volumeUnit: "L", additives: [] });
  made.water.push(water.id, tapWater.id);
  const { id: _id, ...copy } = grinder;
  const myGrinder = await call("POST", "gear", { ...copy, name: "Apply test grinder" });
  made.gear.push(myGrinder.id);

  const blade = await call("POST", "gear", { name: "Apply test blade", type: "grinder", category: "blade-grinder" });
  made.gear.push(blade.id);

  const empty = { brews: [], recipes: [], gear: [], bags: [], waters: [], actions: [] };
  const noBag = { name: null, roaster: null, origin: null, processMethod: null, roastLevel: null, roastDate: null, purchaseDate: null, tastingNotes: [], amountG: null, price: null, url: null, notes: null };
  const noRecipe = { name: null, brewerId: null, grinderId: null, inventoryId: null, method: null, roastLevel: null, doseG: null, waterG: null, tempC: null, grindSetting: null, notes: null, steps: [] };
  const noBrew = { coffee: null, inventoryId: null, recipeId: null, brewedOn: null, brewerId: null, grinderId: null, doseG: null, waterG: null, tempC: null, grindSetting: null, rating: null, tasteTags: [], processTags: [], notes: null, totalTimeSec: null };
  const noGear = { name: null, type: null, brand: null, details: null, units: null, burrs: null, defaultMethod: null };
  const action = (type) => ({ ...empty, actions: [{ type, bagId: bag.id, grams: null }] });
  const answers = {
    "Open it": action("open_bag"), "Unopen it": action("unopen_bag"), "Freeze it": action("freeze_bag"), "Thaw it": action("thaw_bag"),
    "Finish it": action("finish_bag"), "Use some": { ...empty, actions: [{ type: "use_coffee", bagId: bag.id, grams: 30, }] },
    "Set it to 100": { ...empty, actions: [{ type: "set_remaining", bagId: bag.id, grams: 100 }] },
    "Fill it": { ...empty, actions: [{ type: "set_remaining", bagId: bag.id, grams: 250 }] }, "Bring it back": action("unfinish_bag"),
    "Change the price": { ...empty, bags: [{ ...noBag, editId: bag.id, price: 21.5 }] },
    "More water": { ...empty, recipes: [{ ...noRecipe, editId: recipe.id, waterG: 300 }] },
    "Make the latte a pour-over": { ...empty, recipes: [{ ...noRecipe, editId: latteRecipe.id, method: "pourover" }] },
    "More water, loose": { ...empty, recipes: [{ ...noRecipe, editId: loose.id, waterG: 300 }] },
    "Use the blade grinder": { ...empty, recipes: [{ ...noRecipe, editId: recipe.id, grinderId: blade.id }] },
    "Grind it 12 seconds": { ...empty, recipes: [{ ...noRecipe, editId: recipe.id, grindTimeSec: 12 }] },
    "I used the blade grinder": { ...empty, brews: [{ ...noBrew, editId: brew.id, grinderId: blade.id, grindSize: "medium", grindTimeSec: 14 }] },
    "It used my test water": { ...empty, brews: [{ ...noBrew, editId: brew.id, waterId: water.id }] },
    "Make it with my test water": { ...empty, recipes: [{ ...noRecipe, editId: recipe.id, waterId: water.id }] },
    "Rate the brew": { ...empty, brews: [{ ...noBrew, editId: brew.id, rating: 4.5 }] },
    "It was an oat latte": { ...empty, brews: [{ ...noBrew, editId: shot.id, drink: "Latte", milkG: 200, milkType: "Oat" }] },
    "Make the pour-over a latte": { ...empty, brews: [{ ...noBrew, editId: brew.id, drink: "Latte", milkG: 200, milkType: null }] },
    "It was a bit sour": { ...empty, brews: [{ ...noBrew, editId: brew.id, scales: [{ id: "extraction", stop: 2 }, { id: "strength", stop: 4 }] }] },
    "More epsom": { ...empty, waters: [{ editId: water.id, name: null, baseId: null, volume: null, volumeUnit: null, notes: null, additives: [{ concentrateId: null, additiveId: "epsom-salt", name: "Epsom salt", amount: 0.2, unit: "g" }] }] },
    "Use distilled": { ...empty, waters: [{ editId: tapWater.id, name: null, baseId: "distilled", volume: null, volumeUnit: null, notes: null, additives: [] }] },
    "Describe the grinder": { ...empty, gear: [{ ...noGear, editId: myGrinder.id, details: "Cleaned monthly" }] },
    "Price my gear": { ...empty, gear: [{ ...noGear, editId: myGrinder.id, price: 199, warnings: ["Price found at example.com: change it if you paid something else."] }, { ...noGear, editId: blade.id, price: 25 }] },
    "It is the second version": { ...empty, gear: [{ ...noGear, editId: myGrinder.id, variants: ["Test Gen 2"] }] },
    "A new grinder with a version": { ...empty, gear: [{ ...noGear, editId: null, name: "Example Unlisted Mill", type: "grinder", variants: ["Gen 2"] }] },
  };
  await page.route("**/api/assistant", (route) => route.fulfill({ json: { answer: "Here you go.", warnings: [], lookups: [], ...answers[route.request().postDataJSON().messages.at(-1).text] } }));
  await page.route("**/api/ai", (route) => route.request().method() === "GET" ? route.fulfill({ json: { enabled: true, using: "household" } }) : route.continue());
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: "Brewlab assistant", exact: true }).click();
  const ask = async (text) => {
    // Every reply says the same, so wait for one more of them (not just any).
    const replies = await page.getByText("Here you go.").count();
    await page.locator("#assistant-message").fill(text);
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Here you go.").nth(replies).waitFor();
  };
  const tap = async (name, done) => {
    await page.getByRole("button", { name }).last().click();
    await page.getByRole("status").filter({ hasText: done }).last().waitFor();
  };
  const status = async () => (await call("GET", `inventory/${bag.id}`));

  // A button from before the bag changed doesn't re-date or undo anything: it says why.
  await ask("Open it");
  await call("POST", `inventory/${bag.id}/open`, {});
  const openedOn = (await status()).openedDate;
  await page.getByRole("button", { name: "Mark Apply test bag opened" }).last().click();
  await page.getByText(/Apply test bag is already open/).last().waitFor();
  assert.equal((await status()).openedDate, openedOn, "the opened date stays");
  await call("PUT", `inventory/${bag.id}`, { openedDate: null });
  await ask("Set it to 100");
  await call("POST", `inventory/${bag.id}/finish`, {});
  await page.getByRole("button", { name: "Set Apply test bag to 100 g left" }).last().click();
  await page.getByText(/Apply test bag is finished now/).last().waitFor();
  assert.equal((await status()).remainingG, 250, "a finished bag isn't touched");
  await call("PUT", `inventory/${bag.id}`, { finishedDate: null, openedDate: null });

  // Actions: a button each, nothing happens until it's tapped.
  await ask("Open it");
  assert.equal((await status()).status, "unopened", "an action waits for the tap");
  await tap("Mark Apply test bag opened", "Apply test bag marked opened");
  assert.equal((await status()).status, "open");
  await ask("Unopen it"); await tap("Mark Apply test bag unopened", "Apply test bag marked unopened");
  assert.equal((await status()).openedDate, null);
  await ask("Freeze it"); await tap("Freeze Apply test bag", "Apply test bag frozen");
  let periods = (await status()).frozenPeriods;
  assert.equal(periods.length, 1); assert.equal(periods[0].to, null);
  await ask("Thaw it"); await tap("Thaw Apply test bag", "Apply test bag thawed");
  periods = (await status()).frozenPeriods;
  assert.equal(periods.length, 1); assert.ok(periods[0].to, "the open period is closed");
  await ask("Use some"); await tap("Use 30 g of Apply test bag", "Used 30 g of Apply test bag");
  assert.equal((await status()).remainingG, 220);
  await ask("Fill it"); await tap("Set Apply test bag back to full (250 g left)", "Apply test bag has 250 g left");
  assert.equal((await status()).remainingG, 250, "back to full");
  await ask("Finish it"); await tap("Mark Apply test bag finished", "Apply test bag marked finished");
  assert.equal((await status()).status, "finished");
  await ask("Bring it back"); await tap("Put Apply test bag back in your Stash", "Apply test bag is back in your Stash");
  assert.equal((await status()).finishedDate, null);

  // Apply: the summary is what's saved, and nothing else moves.
  const applyEach = async (text, done, list, id, changed, check, shows = []) => {
    const before = await find(list, id);
    await ask(text);
    const apply = page.getByTestId("assistant-apply").last();
    await apply.waitFor();
    assert.equal(JSON.stringify(await find(list, id)), JSON.stringify(before), `${text}: nothing changes before Apply`);
    for (const line of shows) assert.ok(await page.getByTestId("assistant-changes").last().getByText(line).isVisible(), `${text}: the summary shows "${line}"`);
    const shown = await page.getByText(`✓ ${done}`).count();
    await apply.click();
    await page.getByText(`✓ ${done}`).nth(shown).waitFor();
    assert.equal(await page.getByTestId("assistant-apply").count(), 0, `${text}: Apply goes once it's done (left: ${await page.getByTestId("assistant-apply").allInnerTexts()} / ${await page.getByTestId("assistant-changes").allInnerTexts()})`);
    const after = await find(list, id);
    sameExcept(before, after, changed, text);
    check(after, before);
  };
  await applyEach("Change the price", "Coffee changed", "inventory", bag.id, ["price", "remainingG"], (a) => assert.equal(a.price, 21.5));
  await applyEach("More water", "Recipe changed", "recipes", recipe.id, ["waterG", "steps"], (a) => {
    assert.equal(a.waterG, 300);
    assert.deepEqual(a.steps.map((s) => s.targetWaterG), [60, 300], "the steps follow the water, as in the editor");
  }, ["Water: 250 g → 300 g", "Steps: water targets scaled to the new water"]);
  await applyEach("It used my test water", "Brew changed", "brews", brew.id, ["waterId", "waterName", "drinkers"], (a) => assert.deepEqual([a.waterId, a.waterName], [water.id, "Apply test water"]), ["Water recipe: — → Apply test water"]);
  await applyEach("Make it with my test water", "Recipe changed", "recipes", recipe.id, ["waterId", "waterName"], (a) => assert.equal(a.waterId, water.id), ["Water recipe: — → Apply test water"]);
  await applyEach("Rate the brew", "Brew changed", "brews", brew.id, ["rating", "drinkers"], (a) => assert.equal(a.rating, 4.5));
  // A drink on an espresso brew applies in one tap; on a pour-over it would be dropped, so it opens the editor instead.
  await applyEach("It was an oat latte", "Brew changed", "brews", shot.id, ["drink", "milkG", "milkType", "drinkers"], (a) => assert.deepEqual([a.drink, a.milkG, a.milkType], ["Latte", 200, "Oat"]),
    ["Drink: — → Latte", "Milk: — → 200 g", "Milk type: — → Oat"]);
  await ask("Make the pour-over a latte");
  assert.equal(await page.getByTestId("assistant-apply").count(), 0, "a drink for a pour-over: review only");
  // A method change that would clear the recipe's saved drink: no one-tap Apply, and the chat says why.
  await ask("Make the latte a pour-over");
  await page.getByTestId("assistant-review-why").last().waitFor();
  assert.equal(await page.getByTestId("assistant-apply").count(), 0, "a method change that clears the drink: review only");
  assert.match(await page.getByTestId("assistant-review-why").last().innerText(), /Latte · 110 g oat milk would be cleared/);
  // Scales: the brew's other answers stay; each moved scale is a line in its words.
  await applyEach("It was a bit sour", "Brew changed", "brews", brew.id, ["sliders", "drinkers"], (a) => assert.deepEqual(a.sliders, { strength: 4, extraction: 2 }),
    ["Sour or bitter: — → a bit sour", "Strength: just right → a bit strong"]);
  await applyEach("More epsom", "Water changed", "water", water.id, ["additives", "hardness"], (a) => assert.equal(a.additives[0].amount, 0.2));
  await applyEach("Use distilled", "Water changed", "water", tapWater.id, ["baseId", "baseName", "baseGh", "baseKh", "hardness"], (a) => {
    assert.equal(a.baseId, "distilled"); assert.equal(a.baseGh, null, "the custom base's hardness goes with it");
    assert.ok(a.hardness.gh < 5, "distilled water's own hardness");
  });
  // To a blade grinder: the dial setting goes, with the usual size for the method and no made-up time.
  const ground = (a) => [a.grinderId, a.grindSetting, a.grindSize, a.grindTimeSec];
  await applyEach("Use the blade grinder", "Recipe changed", "recipes", recipe.id, ["grinderId", "grinderName", "grindSetting", "grindSize"], (a) => assert.deepEqual(ground(a), [blade.id, null, "medium_fine", null]), [/Grind size: .*→ Medium-fine/]);
  await applyEach("Grind it 12 seconds", "Recipe changed", "recipes", recipe.id, ["grindTimeSec"], (a) => assert.deepEqual(ground(a), [blade.id, null, "medium_fine", 12]), ["Grind time: — → 0:12"]);
  await applyEach("I used the blade grinder", "Brew changed", "brews", brew.id, ["grinderId", "grinderName", "grindSetting", "grindSize", "grindTimeSec", "drinkers"], (a) => assert.deepEqual(ground(a), [blade.id, null, "medium", 14]), ["Grind time: — → 0:14"]);
  await page.setViewportSize({ width: 466, height: 678 });
  // Several at once: one tap saves what every line says, and nothing else.
  { const before = [await find("gear", myGrinder.id), await find("gear", blade.id)];
    await ask("Price my gear");
    await page.getByText("Price found at example.com").last().waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/assistant-apply-all.png` });
    await page.getByRole("button", { name: "Apply all 2 changes" }).click();
    await page.getByText("2 changes saved").waitFor();
    const after = [await find("gear", myGrinder.id), await find("gear", blade.id)];
    assert.deepEqual(after.map((g) => g.price), [199, 25]);
    after.forEach((g, n) => sameExcept(before[n], g, ["price"], "Apply all")); }
  await page.setViewportSize(devices["iPhone SE"].viewport);
  await applyEach("Describe the grinder", "Gear changed", "gear", myGrinder.id, ["details"], (a) => assert.equal(a.details, "Cleaned monthly"));
  await applyEach("It is the second version", "Gear changed", "gear", myGrinder.id, ["variants"], (a) => assert.deepEqual(a.variants, ["Test Gen 2"]), [/Version or sizes: .*→ Test Gen 2/]);
  // A new grinder's draft, and a change opened in the editor, both fill in Version.
  await ask("A new grinder with a version");
  await page.getByRole("button", { name: /^Review gear/ }).last().click();
  assert.equal(await page.locator("#ge-var-0").inputValue(), "Gen 2");
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("ge-var").waitFor({ state: "detached" });

  // Steps with written quantities ("Pour 50 g") need a look in the editor, so there's no one-tap Apply.
  await ask("More water, loose");
  assert.equal(await page.getByTestId("assistant-apply").count(), 0, "written quantities: review only");
  assert.ok(await page.getByRole("button", { name: /Review changes to Apply loose recipe/ }).isVisible());
  console.log("Assistant: bag actions (open, unopen, freeze, thaw, finish, back) and one-tap Apply for bags, recipes, brews, water and gear.");
} finally {
  for (const [list, ids] of Object.entries(made)) for (const id of ids) await fetch(`${base}/api/${list}/${id}`, { method: "DELETE" }).catch(() => {});
  await browser.close();
}
