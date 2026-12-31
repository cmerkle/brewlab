// A Fellow Aiden brew in the log: Edit brew and Log a brew are set like the machine, with the profile it ran in place of pours.
// On a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175", shots = process.env.SHOTS;
const request = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${r.ok ? "" : await r.text()}`);
  return r.json();
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 466, height: 678 } })).newPage();
// Which one to keep is asked as a recipe opens (aiden-sync.mjs covers it): decided later here.
await page.addLocatorHandler(page.getByTestId("aiden-keep"), () => page.getByRole("button", { name: "Back" }).last().click());
page.on("dialog", (d) => d.accept());
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const ok = (cond, what) => { assert.ok(cond, what); console.log(`✓ ${what}`); };
const go = async (hash) => { await page.goto(`${base}/#/${hash}`); await page.evaluate(() => sessionStorage.clear()); await page.reload(); };
const shot = async (name) => { if (shots) { await page.setViewportSize({ width: 466, height: 2300 }); await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/aiden-log-${name}.png` }); await page.setViewportSize({ width: 466, height: 678 }); } };
const edit = async (id) => {
  await go(`brew/log/brew-${id}`);
  await page.getByRole("button", { name: /^More actions/ }).last().click();
  await page.getByTestId("edit-brew").dispatchEvent("click");
  await page.locator("#bl-water").waitFor();
};
const save = async () => { await page.getByRole("dialog").getByRole("button", { name: /^(Save|Log)/ }).last().click(); await page.getByText("Brew saved").first().waitFor(); await page.waitForTimeout(200); };
const brewNow = async (id) => (await request("GET", "brews")).find((b) => b.id === id);
const picks = (sel) => page.locator(`${sel} option`).evaluateAll((os) => os.map((o) => o.value));
const profile = { profileType: 0, title: "Pot", ratio: 16, bloomEnabled: true, bloomRatio: 2, bloomDuration: 45, bloomTemperature: 94,
  ssPulsesEnabled: true, ssPulsesNumber: 3, ssPulsesInterval: 30, ssPulseTemperatures: [94, 94, 94], batchPulsesEnabled: true, batchPulsesNumber: 3, batchPulsesInterval: 30, batchPulseTemperatures: [94, 94, 94] };
const pours = [[0, 125, "Bloom"], [45, 417, "Pulse 1"], [75, 708, "Pulse 2"], [105, 1000, "Pulse 3"]].map(([atSec, targetWaterG, label]) => ({ atSec, targetWaterG, label, detail: null }));
try {
  await request("PUT", "settings", { tempUnit: "C" });
  const aiden = await request("POST", "gear/from-catalog", { catalogId: "fellow-aiden" });
  const recipe = await request("POST", "recipes", { name: "Pot", brewerId: aiden.id, method: "batch", doseG: 62.5, waterG: 1000, tempC: 94, steps: pours });
  const usual = JSON.stringify((await request("GET", "recipes")).find((r) => r.id === recipe.id));
  const log = (o) => request("POST", "brews", { brewerId: aiden.id, recipeId: recipe.id, recipeName: "Pot", method: "batch", doseG: 62.5, waterG: 1000, tempC: 94, steps: pours, aidenProgram: profile, ...o });

  // A filter for each basket: another basket on a logged brew brings the one that goes in it.
  const by = Object.fromEntries((await request("GET", "filters/catalog")).filters.find((f) => f.id === "fellow-aiden").sizes.map((s) => [s.fits.join() === "wedge-2" ? "ss" : "batch", s.label]));
  const [cone, flat] = [await request("POST", "filters/from-catalog", { catalogId: "fellow-aiden", size: by.ss }), await request("POST", "filters/from-catalog", { catalogId: "fellow-aiden", size: by.batch })];
  // Edit: the machine's fields and the profile, no pours; saved untouched, nothing in it moves.
  const cup = await log({ filters: [{ id: flat.id }] });
  await edit(cup.id);
  ok(await page.getByTestId("aiden-program").isVisible() && await page.getByTestId("bl-basket-batch").getAttribute("aria-pressed") === "true", "Edit brew shows the basket and the profile it ran");
  ok(await page.locator("#bl-temp").count() === 1 && await page.getByText("If you brew it in the").count() === 0 && await page.getByRole("dialog").getByText(/^Steps/).count() === 0, "with one temperature, only its own basket and no pour steps");
  ok(!(await picks("#bl-water")).includes("450") && (await picks("#bl-ratio")).includes("16.5"), "water and ratio are what the Aiden offers");
  for (const width of [375, 466, 940]) {
    await page.setViewportSize({ width, height: 678 }); await page.waitForTimeout(200);
    const wide = await page.getByRole("dialog").evaluate((d) => [...d.querySelectorAll(".group, .group *")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className || e.tagName));
    assert.deepEqual(wide, [], `fits ${width}px`);
  }
  await page.setViewportSize({ width: 466, height: 678 });
  await shot("edit");
  await page.fill("#bl-notes", "Sweet");
  await save();
  const same = await brewNow(cup.id);
  assert.deepEqual([same.aidenProgram, same.steps, same.doseG, same.waterG, same.tempC, same.method], [cup.aidenProgram, cup.steps, 62.5, 1000, 94, "batch"]);
  ok(same.notes === "Sweet", "a note saved leaves the profile, pours and amounts as logged");

  // Changed: the profile, the pours, the temperature and the amounts say the same thing.
  await edit(cup.id);
  await page.selectOption("#bl-ratio", "17");
  await page.selectOption("#bl-batch-n", "2");
  await page.selectOption("#bl-temp", "92");
  await save();
  const moved = await brewNow(cup.id);
  ok(moved.aidenProgram.ratio === 17 && moved.aidenProgram.batchPulsesNumber === 2 && moved.aidenProgram.batchPulseTemperatures.every((t) => t === 92) && moved.tempC === 92 && moved.doseG === 58.8, "a ratio, pulses and temperature put right are in the brew's profile, with the coffee for it");
  ok(moved.steps.length === 3 && moved.steps.at(-1).targetWaterG === 1000 && moved.steps[0].targetWaterG === Math.round((1000 / 17) * 2), "and its pours follow");
  // Coffee weighed is only the coffee.
  await edit(cup.id);
  await page.fill("#bl-dose", "60");
  await save();
  const weighed = await brewNow(cup.id);
  ok(weighed.doseG === 60 && weighed.aidenProgram.ratio === 17, "the coffee you weighed doesn't change what the Aiden was set to");
  // The other basket.
  await edit(cup.id);
  await page.getByTestId("bl-basket-ss").click();
  ok(Number(await page.inputValue("#bl-water")) <= 450, "the other basket brings an amount it takes");
  await save();
  const small = await brewNow(cup.id);
  ok(small.method === "pourover" && small.steps.at(-1).targetWaterG === small.waterG && small.filters[0].id === cone.id, "and the brew counts under it, with a filter that goes in it");
  await go(`brew/log/brew-${cup.id}`);
  await page.getByText("Aiden profile", { exact: true }).waitFor();
  await shot("page");
  ok(/1:17 · Bloom 2× the coffee for 0:45, then 2 pulses/.test(await page.locator('[aria-label="Brewed with"]').innerText()), "the brew's page says what it ran");
  ok(JSON.stringify((await request("GET", "recipes")).find((r) => r.id === recipe.id)) === usual, "the recipe is as it was");

  // An older log: its pours say the profile; one without either can have it added.
  const older = await log({ aidenProgram: null });
  await edit(older.id);
  ok(await page.inputValue("#bl-batch-n") === "3", "an older log's profile is read from its pours");
  await page.fill("#bl-notes", "Old");
  await save();
  ok((await brewNow(older.id)).aidenProgram == null, "but isn't recorded unless you change it");
  const bare = await log({ aidenProgram: null, steps: null, recipeId: null, recipeName: null });
  await edit(bare.id);
  ok(await page.getByTestId("aiden-program").count() === 0 && await page.locator("#bl-temp").count() === 1, "with nothing recorded it says nothing");
  await page.getByTestId("bl-aiden-add").click();
  await page.getByTestId("aiden-program").waitFor();
  await save();
  ok((await brewNow(bare.id)).aidenProgram?.ratio === 16, "and what it ran can be added");

  // Logged under the batch category with a single cup's water (older logs): the water says which basket.
  // Made before its brewer was known to be an Aiden, as nothing can log one now.
  const plain = await request("POST", "gear", { type: "brewer", name: "Older Aiden", defaultMethod: "batch" });
  const wrong = await log({ brewerId: plain.id, doseG: 20, waterG: 320, steps: null, aidenProgram: null });
  await request("PUT", `gear/${plain.id}`, { ...plain, profiles: "aiden", automatic: true });
  assert.equal((await brewNow(wrong.id)).method, "batch");
  await go(`brew/log/brew-${wrong.id}`);
  await page.getByText("Single-serve basket").waitFor();
  await edit(wrong.id);
  const offered = await picks("#bl-water");
  ok(await page.getByTestId("bl-basket-ss").getAttribute("aria-pressed") === "true" && offered.includes("320") && !offered.includes("1000") && [...offered].sort((a, b) => a - b).join() === offered.join(), "320 ml logged as a batch is shown in the single-serve basket, with its amounts");
  await page.fill("#bl-notes", "Cone");
  await save();
  const noted = await brewNow(wrong.id);
  ok(noted.notes === "Cone" && noted.method === "batch" && noted.tempC === wrong.tempC, "a note leaves the brew as it was logged");
  await page.selectOption("#bl-water", "330");
  await save();
  ok((await brewNow(wrong.id)).method === "pourover", "another amount puts its category right");
  ok((await log({ doseG: 20, waterG: 320, steps: null, aidenProgram: null })).method === "pourover", "a new log can't be one");

  // Cold brew is the Aiden's own profile.
  const cold = await log({ method: "coldbrew", aidenProgram: null, steps: null, recipeId: null, recipeName: null, tempC: null });
  await edit(cold.id);
  ok(await page.getByTestId("bl-basket-ss").count() + await page.getByTestId("aiden-program").count() + await page.getByTestId("bl-aiden-add").count() === 0, "cold brew has no basket or profile to set");
  await page.fill("#bl-notes", "Cold");
  await save();
  ok((await brewNow(cold.id)).method === "coldbrew", "and stays cold brew");

  // Log a brew: the recipe's amounts and profile; leaving the Aiden leaves its profile.
  await go("brew/log");
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.selectOption("#bl-recipe", String(recipe.id));
  await page.getByTestId("aiden-program").waitFor();
  ok(await page.inputValue("#bl-water") === "1000" && await page.inputValue("#bl-ratio") === "16" && await page.inputValue("#bl-dose") === "62.5", "Log a brew takes the recipe's amounts");
  await shot("new");
  await page.selectOption("#bl-batch-n", "4");
  await save();
  const made = (await request("GET", "brews")).find((b) => b.recipeId === recipe.id && b.aidenProgram?.batchPulsesNumber === 4);
  ok(made && made.method === "batch" && made.steps.length === 5 && made.tempC === 94, "and saves the profile as set");
  const other = (await request("GET", "gear")).find((g) => g.type === "brewer" && !g.profiles && g.defaultMethod === "pourover");
  await edit(made.id);
  await page.selectOption("#bl-brewer", other.id);
  ok(await page.getByTestId("aiden-program").count() === 0, "another brewer has no Aiden profile");
  await page.locator("#bl-water").fill("1000");
  await save();
  ok((await brewNow(made.id)).aidenProgram == null, "and it's gone from the brew");
  assert.deepEqual(errors, []);
  console.log("aiden-log OK");
} finally { await browser.close(); }
