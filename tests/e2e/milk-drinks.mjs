// Milk drinks, on a fresh demo install (it adds an espresso recipe on the AeroPress):
// - the recipe editor asks for the drink for espresso, shows milk for a milk drink with its typical amount as a hint;
// - Brew setup and Save to Brew Log start from the recipe's drink, and the brew saves it;
// - the log card and the brew page show it, search finds it; Log a brew asks only for espresso / moka recipes;
// - recipe search, the timer and Insights' Drinks / Milks cards.
//   BASE=http://localhost:3110 node milk-drinks.mjs   (BROWSER=webkit for WebKit)
import { chromium, webkit, devices } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:3103";
const browser = await (process.env.BROWSER === "webkit" ? webkit : chromium).launch();
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
let pass = 0, fail = 0;
const check = (ok, what) => { console.log(`${ok ? "✓" : "✗"} ${what}`); ok ? pass++ : fail++; };
const api = (method, url, body) => fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());

try {
  const rec = await api("POST", "/api/recipes", { name: "Test Shot", brewerId: "aeropress", method: "espresso", doseG: 18, waterG: 36, tempC: 93, steps: [] });
  check(rec.id > 0, "an espresso recipe to start from");

  // The recipe editor: Drink → Latte; milk appears with a hint; 180 g of oat milk.
  await p.goto(`${BASE}/#/brew/recipes`);
  await p.locator(`[data-testid="recipe-${rec.id}"] [data-testid="recipe-toggle"]`).click();
  await p.locator(`[data-testid="recipe-${rec.id}"]`).getByRole("button", { name: "Edit", exact: true }).click();
  await p.locator("#re-drink").waitFor();
  const quick = async () => (await p.getByRole("group", { name: "Ratio quick toggles" }).last().getByRole("button").allInnerTexts()).join(" ");
  check(await quick() === "1:1.5 1:2 1:2.5 1:3", `an espresso recipe has espresso ratios (${await quick()})`);
  await p.getByRole("button", { name: "1:2.5", exact: true }).click();
  await p.waitForFunction(() => document.querySelector("#re-water")?.value === "45", null, { timeout: 3000 }).catch(() => {});
  check(await p.locator("#re-water").inputValue() === "45", "1:2.5 keeps the 18 g and makes 45 g");
  await p.getByRole("button", { name: "1:2", exact: true }).click();
  check(await p.locator("#re-milk").count() === 0, "no milk fields before a milk drink is picked");
  await p.locator("#re-drink").selectOption("Espresso");
  check(await p.locator("#re-milk").count() === 0, "an espresso has no milk");
  await p.locator("#re-drink").selectOption("Latte");
  await p.locator("#re-milk").waitFor();
  check(await p.getByText(/usually takes about 200 g of milk/).count() === 1, "a latte's typical milk is a hint");
  check(await p.locator("#re-milk").inputValue() === "", "…and isn't filled in");
  await p.locator("#re-milk").fill("180");
  await p.locator("#re-milk-type").selectOption("Oat");
  // An espresso takes no milk: picking it clears and hides the milk; back to a latte, the milk typed comes back.
  await p.locator("#re-drink").selectOption("Espresso");
  check(await p.locator("#re-milk").count() === 0, "picking Espresso after typing milk hides it");
  await p.locator("#re-drink").selectOption("Latte");
  await p.locator("#re-milk").waitFor();
  check(await p.locator("#re-milk").inputValue() === "180" && await p.locator("#re-milk-type").inputValue() === "Oat", "…and a latte again brings the milk back");
  await p.getByRole("button", { name: "Save recipe" }).click();
  await p.waitForFunction(async (id) => (await (await fetch(`/api/recipes`)).json()).find((r) => r.id === id)?.drink === "Latte", rec.id);
  const saved = (await api("GET", "/api/recipes")).find((r) => r.id === rec.id);
  check(saved.drink === "Latte" && saved.milkG === 180 && saved.milkType === "Oat", `the recipe saves it (${saved.drink}, ${saved.milkG}, ${saved.milkType})`);
  check((await p.locator(`[data-testid="recipe-${rec.id}"] [data-testid="recipe-drink"]`).innerText()) === "Latte · 180 g oat milk", "the recipe card says it");

  // Brew setup → Log brew → Save brew: the drink carries through, editable.
  await p.locator(`[data-testid="recipe-${rec.id}"] [data-testid="recipe-brew"]`).click();
  await p.locator("#sd-drink").waitFor();
  check(await p.locator("#sd-drink").inputValue() === "Latte" && await p.locator("#sd-milk").inputValue() === "180", "Brew setup starts from the recipe's drink");
  await p.getByTestId("log-without-timer").click();
  await p.locator("#lg-drink").waitFor();
  check(await p.locator("#lg-milk-type").inputValue() === "Oat", "Save to Brew Log shows it");
  await p.locator("#lg-drink").selectOption("Flat white");
  await p.locator("#lg-milk").fill("120");
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.waitForFunction(async () => (await (await fetch("/api/brews")).json()).some((b) => b.drink === "Flat white"));
  const brew = (await api("GET", "/api/brews")).find((b) => b.drink === "Flat white");
  check(brew.milkG === 120 && brew.milkType === "Oat" && brew.recipeId === rec.id, "the brew saves the drink as changed");
  const after = (await api("GET", "/api/recipes")).find((r) => r.id === rec.id);
  check(after.drink === "Latte" && after.milkG === 180, "the recipe keeps its own");

  // The log card, search, the brew page (once the save has closed its dialog and its history entry).
  await p.getByRole("dialog").waitFor({ state: "detached" });
  await p.waitForTimeout(300);
  await p.goto(`${BASE}/#/brew/log`);
  const card = p.getByTestId(`brew-${brew.id}`);
  await card.waitFor();
  check((await card.getByTestId("brew-drink").innerText()) === "Flat white · 120 g oat milk", "the log card says it");
  await p.getByLabel("Search your log").fill("flat white");
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="brew-details-open"]').length === 1);
  check(true, "search finds it");
  await card.getByTestId("brew-details-open").click();
  await p.getByTestId("brew-page-title").waitFor();
  await p.locator('[aria-label="Brewed with"]').getByText("Flat white · 120 g oat milk").waitFor({ timeout: 5000 });
  check(true, "the brew page lists it");

  // Log a brew: nothing for a pour-over recipe, the drink for the espresso one (prefilled from it).
  await p.goto(`${BASE}/#/brew/log`);
  await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click();
  await p.locator("#bl-recipe").waitFor();
  await p.locator("#bl-recipe").selectOption({ label: "Hoffmann V60" }).catch(async () => p.locator("#bl-recipe").selectOption({ index: 1 }));
  check(await p.locator("#bl-drink").count() === 0, "no drink for a pour-over");
  await p.locator("#bl-recipe").selectOption(String(rec.id));
  await p.locator("#bl-drink").waitFor();
  check(await p.locator("#bl-drink").inputValue() === "Latte", "the espresso recipe's drink fills it");
  // Back to the pour-over recipe: the latte, now hidden, doesn't go onto its brew.
  const beforeLog = await (await p.request.get(`${BASE}/api/brews`)).json();
  await p.locator("#bl-recipe").selectOption({ label: "Hoffmann V60" }).catch(async () => p.locator("#bl-recipe").selectOption({ index: 1 }));
  await p.locator("#bl-dose").fill("15").catch(() => {});
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.locator("#bl-recipe").waitFor({ state: "detached" });
  const afterLog = await (await p.request.get(`${BASE}/api/brews`)).json();
  const logged = afterLog.find((b) => !beforeLog.some((x) => x.id === b.id));
  check(logged && logged.drink == null && logged.milkG == null, `a pour-over brew logged after picking the latte has no drink (${logged?.drink})`);
  await p.waitForTimeout(300);

  // Log a brew from the espresso recipe, whose AeroPress brewer isn't an espresso brewer: the drink shown is the drink saved.
  // And another recipe replaces drink values still as the last recipe left them, never ones typed.
  const capp = await api("POST", "/api/recipes", { name: "Test Cappuccino", brewerId: "aeropress", method: "espresso", doseG: 18, waterG: 36, steps: [], drink: "Cappuccino", milkG: 90, milkType: "Whole" });
  await p.reload();
  await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click();
  await p.locator("#bl-recipe").selectOption(String(rec.id));
  await p.locator("#bl-drink").waitFor();
  await p.locator("#bl-recipe").selectOption(String(capp.id));
  check(await p.locator("#bl-drink").inputValue() === "Cappuccino" && await p.locator("#bl-milk").inputValue() === "90" && await p.locator("#bl-milk-type").inputValue() === "Whole",
    "picking another recipe replaces the first recipe's drink");
  await p.locator("#bl-milk").fill("100");
  await p.locator("#bl-recipe").selectOption(String(rec.id));
  check(await p.locator("#bl-drink").inputValue() === "Cappuccino" && await p.locator("#bl-milk").inputValue() === "100", "…but not a drink you changed");
  await p.locator("#bl-drink").selectOption("Latte");
  await p.locator("#bl-milk").fill("180");
  await p.locator("#bl-milk-type").selectOption("Oat");
  const beforeShot = await (await p.request.get(`${BASE}/api/brews`)).json();
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.locator("#bl-recipe").waitFor({ state: "detached" });
  const shotLog = (await (await p.request.get(`${BASE}/api/brews`)).json()).find((b) => !beforeShot.some((x) => x.id === b.id));
  check(shotLog?.drink === "Latte" && shotLog.milkG === 180 && shotLog.milkType === "Oat" && shotLog.method === "espresso",
    `a log from the espresso recipe on a non-espresso brewer keeps its drink (${shotLog?.drink}, ${shotLog?.method})`);
  await p.waitForTimeout(300);

  // The cappuccino recipe switched to Espresso in its editor: saved without milk, so neither export carries any.
  await p.goto(`${BASE}/#/brew/recipes`);
  const cappRow = p.locator(`[data-testid="recipe-${capp.id}"]`);
  await cappRow.getByTestId("recipe-toggle").click();
  await cappRow.getByRole("button", { name: "Edit", exact: true }).click();
  await p.locator("#re-milk").waitFor();
  await p.locator("#re-drink").selectOption("Espresso");
  await p.getByRole("button", { name: "Save recipe" }).click();
  await p.waitForFunction(async (id) => (await (await fetch(`/api/recipes`)).json()).find((r) => r.id === id)?.drink === "Espresso", capp.id);
  const espresso = (await api("GET", "/api/recipes")).find((r) => r.id === capp.id);
  check(espresso.milkG == null && espresso.milkType == null, `switched to Espresso, the recipe saves no milk (${espresso.milkG}, ${espresso.milkType})`);
  const cj = (await api("GET", `/api/recipes/${capp.id}/coffeejson`)).document.recipes[0];
  check(!(cj.additions ?? []).some((a) => a.type === "milk") && /Drink: Espresso\./.test(cj.notes ?? ""), "its CoffeeJSON has no milk addition, only the drink's note");
  await p.getByRole("dialog").waitFor({ state: "detached" }).catch(() => {});
  await cappRow.getByRole("button", { name: /^More actions for / }).click();
  await p.getByTestId("export-json").click();
  const [dl] = await Promise.all([p.waitForEvent("download"), p.getByTestId("items-download").click()]);
  const items = JSON.parse(await (await import("node:fs")).promises.readFile(await dl.path(), "utf8"));
  const exported = items.recipes.find((r) => r.name === "Test Cappuccino");
  check(exported?.drink === "Espresso" && exported.milkG == null && exported.milkType == null, "its Brewlab JSON has no milk either");
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);

  // Recipes: search and the Drink filter find it; the timer says it; Insights counts it.
  await p.goto(`${BASE}/#/brew/recipes`);
  await p.getByLabel("Search recipes").fill("latte");
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="recipe-toggle"]').length === 1);
  check(true, "recipe search finds the drink");
  await p.getByLabel("Search recipes").fill("");
  await p.locator(`[data-testid="recipe-${rec.id}"] [data-testid="recipe-brew"]`).click();
  await p.getByRole("button", { name: "Ready to brew" }).click();
  check((await p.getByTestId("timer-drink").innerText()) === "Latte · 180 g oat milk", "the timer says the drink");
  await p.goto(`${BASE}/#/brew/insights/setup`);
  await p.getByTestId("chart-drinks").waitFor();
  check((await p.getByTestId("chart-drinks").innerText()).includes("Flat white"), "Insights → Setup has a Drinks card");
  check((await p.getByTestId("chart-drinks").innerText()).includes("Filter coffee"), "…with the pour-overs as filter coffee");
  check(await p.getByTestId("chart-milks").count() === 1, "…and a Milks card");
  // Cards that don't apply are hidden, and whatever is left fills its row.
  const size = p.viewportSize();
  await p.setViewportSize({ width: 1180, height: 820 });
  const fills = () => p.locator(".insights-grid").evaluate((g) => {
    const rows = new Map(), all = g.getBoundingClientRect();
    for (const c of g.children) { const b = c.getBoundingClientRect(), y = Math.round(b.top); rows.set(y, [(rows.get(y)?.[0] ?? 0) + 1, Math.max(rows.get(y)?.[1] ?? 0, b.right)]); }
    return { cards: g.children.length, paired: [...rows.values()].some(([n]) => n === 2), full: [...rows.values()].every(([, right]) => all.right - right < 2) };
  });
  const seen = new Set(), water = { waterId: null, waterName: "Example water" };
  for (const [what, keep, change] of [
    ["every card", () => true, water],
    ["no water", () => true, {}],
    ["pour-over only with water", (b) => b.method === "pourover", water],
    ["pour-over only", (b) => b.method === "pourover", {}],
  ]) {
    await p.route("**/api/brews", async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, json: (await res.json()).filter(keep).map((b) => ({ ...b, ...change })) }); });
    await p.goto(`${BASE}/#/brew/insights/setup`); await p.reload();
    await p.getByTestId("chart-brewers").waitFor();
    const g = await fills(); seen.add(g.cards % 2);
    check(g.paired && g.full, `${what}: ${g.cards} cards, no hole beside one`);
    if (what.startsWith("pour-over")) check(await p.getByTestId("chart-drinks").count() === 0, "…without a Drinks card for one kind");
    if (process.env.KEEP) await p.locator(".insights-grid").screenshot({ path: `${process.env.KEEP}/setup-${what.replace(/\W+/g, "-")}.png` });
    await p.unroute("**/api/brews");
  }
  check(seen.size === 2, "tried with an odd and an even number of cards");
  await p.setViewportSize(size); await p.reload();
  await p.goto(`${BASE}/#/brew/insights/gear`);
  await p.getByTestId("chart-drinks").waitFor();
  check(p.url().endsWith("#/brew/insights/setup") && (await p.locator('[data-testid="insights-tabs"] a.on').innerText()) === "Setup", "the old Gear address opens Setup");
} catch (e) {
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  check(false, `unexpected: ${e.message}`);
} finally {
  check(!errors.length, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
}
