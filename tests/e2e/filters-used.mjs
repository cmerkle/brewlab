// Coffee filters in use: on a recipe, in Brew setup (two of them, a reload in the middle), in the log, and "Same as last time".
// BASE=http://localhost:3103 node filters-used.mjs (an install with demo data)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 780 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
let accept = true; page.on("dialog", (d) => (accept ? d.accept() : d.dismiss()));
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const picked = (id) => page.locator(id).evaluate((s) => s.selectedOptions[0].textContent);
const latest = async () => (await send("GET", "/brews")).sort((a, b) => b.id - a.id)[0];
const gone = () => page.waitForFunction(() => !document.querySelector(".fullscreen"));
try {
  const recipe = (await send("GET", "/recipes")).find((r) => r.brewerId && r.method === "pourover");
  for (const f of await send("GET", "/filters")) await send("DELETE", `/filters/${f.id}`); // the demo's: start without any
  // No filters yet: the recipe offers one, straight from the library; Brew setup doesn't mention them.
  await go("brew/recipes");
  const row = page.getByTestId(`recipe-${recipe.id}`);
  await row.getByTestId("recipe-brew").click();
  await page.locator("#sd-dose").waitFor();
  assert.equal(await page.locator("#sd-filter, [data-testid=sd-filter-add]").count(), 0);
  await page.getByRole("button", { name: "Back" }).first().click(); await gone();
  await row.getByTestId("recipe-toggle").click();
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByTestId("re-filter-add").click();
  const lib = page.getByTestId("filter-library");
  await lib.getByRole("button", { name: "Add Hario V60 White 02" }).click();
  await lib.waitFor({ state: "detached" });
  const [paper] = await send("GET", "/filters");
  assert.equal(await picked("#re-filter"), paper.name, "added and picked in one go");
  await page.getByRole("button", { name: "Save recipe", exact: true }).click(); await gone();
  assert.match(await row.getByTestId("recipe-filter").innerText(), new RegExp(paper.name));
  const mesh = await send("POST", "/filters", { name: "Example Mesh", material: "metal", fits: [] });

  // Brew setup starts with the recipe's; another one plus a second are for this brew only, and survive a reload.
  await go("brew/recipes");
  await row.getByTestId("recipe-brew").click();
  await page.locator("#sd-filter").waitFor();
  assert.equal(await picked("#sd-filter"), paper.name);
  assert.equal(await page.getByTestId("sd-filter-note").count(), 0, "nothing to say about the recipe's own");
  assert.deepEqual(await page.locator("#sd-filter optgroup").evaluateAll((g) => g.map((x) => x.label.replace(/ .*/, ""))), ["Fits", "Other"]);
  await page.selectOption("#sd-filter", String(mesh.id));
  assert.match(await page.getByTestId("sd-filter-note").innerText(), /The recipe uses/);
  await page.getByTestId("sd-filter-more").click();
  await page.selectOption("#sd-filter-2", String(paper.id));
  await page.reload();
  await page.locator("#sd-filter-2").waitFor();
  assert.deepEqual([await picked("#sd-filter"), await picked("#sd-filter-2")], ["Example Mesh", paper.name]);
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(width[0] <= width[1], "nothing runs off the side");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  assert.equal(await page.getByTestId("timer-filter").innerText(), `Example Mesh, ${paper.name}`);
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.locator("#lg-filter-2").waitFor();
  await page.getByRole("button", { name: "Remove second filter" }).click();
  await page.locator("#lg-filter-2").waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(async (n) => (await (await fetch("/api/brews")).json()).some((b) => b.filters?.[0]?.name === n), "Example Mesh");
  const brew = await latest();
  assert.deepEqual(brew.filters, [{ id: mesh.id, name: "Example Mesh", n: 1, place: null }]);
  assert.equal((await send("GET", "/recipes")).find((r) => r.id === recipe.id).filters[0].id, paper.id, "the recipe keeps its own");

  // A recipe that names none starts with what was used last on that brewer.
  const { filters: _f, ...rest } = recipe;
  await send("PUT", `/recipes/${recipe.id}`, { ...rest, filters: null });
  await go("brew/recipes");
  await row.getByTestId("recipe-brew").click();
  await page.locator("#sd-filter").waitFor();
  assert.equal(await picked("#sd-filter"), "Example Mesh");
  assert.equal(await page.getByTestId("sd-filter-note").innerText(), "Same as last time.");
  await page.getByRole("button", { name: "Back" }).first().click(); await gone();

  // The log: its chip, its page, a correction to No filter, and the facet.
  await go("brew/log");
  const chip = page.getByTestId("brew-filter").first();
  assert.match(await chip.innerText(), /Example Mesh/);
  await go(`brew/log/brew-${brew.id}`);
  await page.getByText("Example Mesh").first().waitFor();
  await page.getByRole("button", { name: /^More actions/ }).click();
  await page.getByTestId("edit-brew").click();
  await page.selectOption("#bl-filter", "none");
  await page.getByRole("button", { name: "Save brew", exact: true }).click(); await page.getByText("Brew saved", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click(); await gone();
  assert.deepEqual((await latest()).filters, []);
  // Renamed in Gear: the log follows.
  await send("PUT", `/brews/${brew.id}`, { filters: [{ id: mesh.id }] });
  await go("brew/gear/filters");
  await page.getByTestId(`filter-${mesh.id}`).getByRole("button", { name: "Edit" }).click();
  await page.fill("#fe-name", "Renamed Mesh");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await gone();
  await page.evaluate(() => { location.hash = "#/brew/log"; });
  await page.getByTestId("brew-filter").first().getByText("Renamed Mesh").waitFor();
  // Log a brew by hand starts the same way.
  await page.getByRole("button", { name: "Log a brew manually" }).click();
  await page.selectOption("#bl-recipe", String(recipe.id));
  assert.equal(await picked("#bl-filter"), "Renamed Mesh");
  await page.getByRole("button", { name: "Back" }).first().click(); await gone();

  // Espresso: each filter is a block with where it goes. It starts under the coffee and always says one; × takes the block away.
  const { id: _id, ...plain } = recipe;
  const shot = await send("POST", "/recipes", { ...plain, name: "Example shot", method: "espresso", filters: [{ id: paper.id, n: 1, place: "bottom" }] });
  await go("brew/recipes");
  await page.getByTestId(`recipe-${shot.id}`).getByTestId("recipe-brew").click();
  const where = (name) => page.getByRole("group", { name: `Where ${name} is` });
  const on = (name) => where(name).locator('[aria-pressed="true"]').allInnerTexts();
  await where(paper.name).waitFor();
  assert.deepEqual(await on(paper.name), ["Under the coffee"]);
  await page.getByTestId("sd-filter-more").click();
  await page.selectOption("#sd-filter-2", String(mesh.id));
  assert.deepEqual(await on("Renamed Mesh"), ["Under the coffee"]);
  await where("Renamed Mesh").getByRole("button", { name: "On top" }).click();
  assert.deepEqual([await on(paper.name), await on("Renamed Mesh")], [["Under the coffee"], ["On top"]]);
  await where(paper.name).getByRole("button", { name: "Under the coffee" }).click();
  assert.deepEqual(await on(paper.name), ["Under the coffee"], "tapping it again keeps it");
  await page.getByRole("button", { name: "Remove first filter" }).click();
  await page.locator("#sd-filter-2").waitFor({ state: "detached" });
  assert.deepEqual([await picked("#sd-filter"), await on("Renamed Mesh")], ["Renamed Mesh", ["On top"]]);
  await page.getByRole("button", { name: "Log brew", exact: true }).click();
  await page.locator("#lg-filter").waitFor();
  await page.getByRole("button", { name: /^Save/ }).last().click(); await gone();
  assert.deepEqual((await latest()).filters, [{ id: mesh.id, name: "Renamed Mesh", n: 1, place: "top" }]);
  assert.deepEqual(errors, []);
  console.log("filters-used OK");
} finally { await browser.close(); }
