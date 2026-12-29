// Library recipes outside setup, on a disposable install with demo data (BASE=… node library-recipes.mjs):
// Recipes' + → From the recipe library (nothing ticked; adds what you tick), and adding a brewer offers the library's
// recipes for that brewer (ticked), also for a second copy of the same brewer.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
import { checkSpacing } from "./spacing.mjs";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const get = (p) => page.evaluate((p) => fetch(p).then((r) => r.json()), p);
let n = 0;
const ok = (msg) => { n++; console.log(`  ✓ ${msg}`); };
try {
  await page.goto(`${base}/#/brew/recipes`);
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-library").click();
  const sheet = page.getByTestId("library-recipes");
  await sheet.locator("li[data-template]").first().waitFor();
  assert.equal(await sheet.locator('input[type="checkbox"]:checked').count(), 0, "nothing ticked to start with");
  assert.equal(await sheet.locator(".setup-nav .primary").textContent(), "Close");
  await page.locator(".fs-body").last().evaluate((m) => m.scrollTo(0, 60));
  await page.waitForTimeout(150);
  const gap = await page.evaluate(() => [...document.querySelectorAll(".fs-body")].pop().getBoundingClientRect().bottom - document.querySelector(".fullscreen .setup-nav").getBoundingClientRect().bottom);
  assert.ok(Math.abs(gap) <= 1, `the Add / Close row sits on the sheet's bottom edge (gap ${Math.round(gap)} px)`);
  const open = sheet.locator("li[data-template]").filter({ has: page.locator('input[type="checkbox"]:not([disabled])') }).first();
  const tplName = await open.locator("strong").textContent();
  const before = (await get("/api/recipes")).length;
  await open.locator('input[type="checkbox"]').check();
  await sheet.locator(".setup-nav .primary", { hasText: "Add 1 recipe" }).click();
  await sheet.waitFor({ state: "detached" });
  const after = await get("/api/recipes");
  assert.equal(after.length, before + 1);
  assert.ok(after.some((r) => r.name === tplName), `${tplName} added`);
  ok(`+ → From the recipe library adds the ticked recipe (${tplName})`);

  // A brewer the demo doesn't have, with library recipes.
  const gear = await get("/api/gear");
  const lib = (await get("/api/catalog")).gear;
  const candidates = ["hario-switch-03", "orea-z1", "fellow-aiden", "aeropress-xl"];
  const pick = candidates.map((id) => lib.find((g) => g.id === id)).find((g) => g && !gear.some((x) => x.catalogId === g.id || x.id === g.id));
  assert.ok(pick, "a library brewer with recipes that the demo lacks");
  await page.goto(`${base}/#/brew/gear/brewers`);
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-new").click();
  const libSheet = page.getByTestId("gear-library");
  await libSheet.getByRole("searchbox").fill(pick.name);
  await libSheet.getByRole("button", { name: `Add ${pick.name}`, exact: true }).click();
  const offer = page.getByTestId("library-recipes");
  await offer.locator("li[data-template]").first().waitFor();
  assert.equal(await page.getByRole("dialog").last().locator("h2").first().textContent(), `Recipes for ${pick.name}`);
  await checkSpacing(page, "Recipes for a new brewer");
  const offered = await offer.locator("li[data-template]").count();
  assert.equal(await offer.locator('input[type="checkbox"]:checked').count(), offered, "the brewer's recipes are ticked");
  await offer.locator(".setup-nav .primary", { hasText: `Add ${offered} recipe` }).click();
  await offer.waitFor({ state: "detached" });
  // Then the filters that fit it, in the same dialog: none of the demo's does.
  const papers = page.getByTestId("brewer-filters");
  await papers.getByTestId("filter-library").locator("li").first().waitFor();
  assert.equal(await page.getByRole("dialog").last().locator("h2").first().textContent(), `Filters for ${pick.name}`);
  await checkSpacing(page, "Filters for a new brewer");
  await papers.getByRole("button", { name: "Not now" }).waitFor();
  const shapes = pick.filterFits?.map((x) => x.fit) ?? (await get("/api/gear")).find((g) => g.catalogId === pick.id || g.id === pick.id).filterFits.map((x) => x.fit);
  const owned = (await get("/api/filters")).length;
  await papers.locator("[data-lib] button").first().click();
  await papers.getByRole("button", { name: /^Remove / }).first().waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/brewer-filters.png` });
  await papers.getByRole("button", { name: "Done" }).click();
  await papers.waitFor({ state: "detached" });
  const own = await get("/api/filters");
  assert.equal(own.length, owned + 1);
  assert.ok(own.some((f) => shapes.includes(f.fits[0]) && f.catalogId), "one that fits it");
  // Done: back on Gear, with the new brewer there.
  await libSheet.waitFor({ state: "detached" });
  await page.locator(".gear-cards").getByText(pick.name).first().waitFor();
  const g1 = (await get("/api/gear")).find((g) => g.catalogId === pick.id || g.id === pick.id);
  assert.equal((await get("/api/recipes")).filter((r) => r.brewerId === g1.id).length, offered);
  ok(`adding ${pick.name} offers its ${offered} library recipe(s), ticked, and adds them for it`);

  // A second one: its own offer, for the new copy.
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-new").click();
  await libSheet.getByRole("searchbox").fill(pick.name);
  await libSheet.getByRole("button", { name: `Add another ${pick.name}` }).click();
  await offer.locator("li[data-template]").first().waitFor();
  await offer.locator(".setup-nav .primary", { hasText: `Add ${offered} recipe` }).click();
  await offer.waitFor({ state: "detached" });
  await page.waitForTimeout(400);
  assert.equal(await papers.count(), 0, "a filter of yours fits it already: not offered again");
  const copies = (await get("/api/gear")).filter((g) => g.catalogId === pick.id || g.id === pick.id);
  assert.equal(copies.length, 2);
  const second = copies.find((g) => g.id !== g1.id);
  assert.equal((await get("/api/recipes")).filter((r) => r.brewerId === second.id).length, offered);
  ok("a second copy gets its own offer and its own recipes");

  // Nothing left to offer: adding a grinder, or the same brewer's recipes all added already, opens no offer.
  await libSheet.waitFor({ state: "detached" });
  await page.waitForFunction(() => !history.state?.brewlabDialogDepth); await page.waitForTimeout(300); // back on its tab
  await page.getByTestId("gear-tab-grinders").click();
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-new").click();
  await libSheet.locator("li button.small-btn").first().click();
  await page.waitForTimeout(800);
  assert.equal(await page.getByTestId("library-recipes").count(), 0, "no offer for a grinder");
  ok("no offer after adding a grinder");
  // A custom brewer of a kind the library has recipes for (a cone dripper) gets the offer too, after Save.
  await page.getByRole("dialog").last().getByRole("button", { name: "Back", exact: true }).click();
  await page.getByTestId("gear-tab-brewers").click();
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-blank").click();
  await page.locator("#ge-name").fill("Test cone");
  await page.locator("#ge-cat").selectOption("cone-dripper");
  await page.getByRole("button", { name: /^Save/ }).click();
  await offer.locator("li[data-template]").first().waitFor();
  assert.equal(await page.getByRole("dialog").last().locator("h2").first().textContent(), "Recipes for Test cone");
  await offer.getByRole("button", { name: "Deselect all" }).click();
  await offer.locator(".setup-nav .primary", { hasText: "Not now" }).click();
  await offer.waitFor({ state: "detached" });
  const cone = (await get("/api/gear")).find((g) => g.name === "Test cone");
  assert.equal((await get("/api/recipes")).filter((r) => r.brewerId === cone.id).length, 0, "Not now adds nothing");
  ok("a custom cone dripper gets the offer after Save; Deselect all turns the button into Not now");
  assert.deepEqual(errors, []);
  console.log(`library-recipes: ${n} passed`);
} finally { await browser.close(); }
