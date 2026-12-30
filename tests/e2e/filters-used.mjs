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

  // The log: nothing about it on the card, its page, a correction to No filter, and the facet.
  await go("brew/log");
  await page.getByTestId("brew-details-open").first().waitFor();
  assert.equal(await page.getByRole("main").getByText("Example Mesh").count(), 0, "the cards leave the filter out");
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
  await page.getByTestId("brew-details-open").first().click();
  await page.getByText("Renamed Mesh").first().waitFor();
  await page.evaluate(() => { location.hash = "#/brew/log"; });
  // Log a brew by hand starts the same way.
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.selectOption("#bl-recipe", String(recipe.id));
  assert.equal(await picked("#bl-filter"), "Renamed Mesh");
  await page.getByRole("button", { name: "Back" }).first().click(); await gone();

  // An opened espresso recipe draws its stack, one filter too; a pour-over names it.
  const { id: _r, ...base2 } = recipe;
  const drawn = await send("POST", "/recipes", { ...base2, name: "Drawn shot", method: "espresso", filters: [{ id: paper.id, n: 2 }, { id: mesh.id, place: "top" }] });
  const plainOne = await send("POST", "/recipes", { ...base2, name: "One paper", method: "espresso", filters: [{ id: paper.id }] });
  await go("brew/recipes");
  const opened = page.getByTestId(`recipe-${drawn.id}`);
  await opened.getByTestId("recipe-toggle").click();
  assert.deepEqual((await opened.getByTestId("filter-stack-view").locator("li").allInnerTexts()).map((t) => t.trim()), ["Renamed Mesh", "Coffee", paper.name, paper.name]);
  await opened.getByTestId("filter-stack-view").scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/recipe-stack.png` }).catch(() => {});
  const single = page.getByTestId(`recipe-${plainOne.id}`);
  await single.getByTestId("recipe-toggle").click();
  assert.deepEqual((await single.getByTestId("filter-stack-view").locator("li").allInnerTexts()).map((t) => t.trim()), ["Coffee", paper.name]);
  const cone = await send("POST", "/recipes", { ...base2, name: "One cone", method: "pourover", filters: [{ id: paper.id }] });
  await go("brew/recipes");
  await page.getByTestId(`recipe-${cone.id}`).getByTestId("recipe-toggle").click();
  assert.match(await page.getByTestId(`recipe-${cone.id}`).getByTestId("recipe-filter").innerText(), new RegExp(paper.name));
  assert.equal(await page.getByTestId(`recipe-${cone.id}`).getByTestId("filter-stack-view").count(), 0);
  // Edited in the editor, a favorite stays one.
  await page.getByTestId(`recipe-${cone.id}`).getByRole("button", { name: "Add to favorites" }).click();
  await page.getByTestId(`recipe-${cone.id}`).getByRole("button", { name: "Remove from favorites" }).waitFor();
  if (!await page.getByTestId(`recipe-${cone.id}`).getByRole("button", { name: "Edit", exact: true }).count()) await page.getByTestId(`recipe-${cone.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${cone.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  await page.fill("#re-name", "One cone, edited");
  await page.getByRole("button", { name: /^Save/ }).first().click(); await gone();
  assert.equal((await send("GET", "/recipes")).find((r) => r.id === cone.id).favorite, true, "still a favorite");

  // Espresso: the filters are a stack with the coffee in it. It starts under the coffee; dragging, a tap and the arrow keys move it.
  const { id: _id, ...plain } = recipe;
  const shot = await send("POST", "/recipes", { ...plain, name: "Example shot", method: "espresso", filters: [{ id: paper.id, n: 1 }] });
  await go("brew/recipes");
  await page.getByTestId(`recipe-${shot.id}`).getByTestId("recipe-brew").click();
  const stack = page.getByTestId("sd-filter-stack");
  await stack.waitFor();
  /** From the top down: names, with the coffee among them. */
  const order = () => stack.locator("li").evaluateAll((l) => l.map((x) => (x.dataset.row === "coffee" ? "coffee" : x.querySelector(".stack-name > span").textContent)));
  const becomes = async (want, why) => { for (let i = 0; i < 20 && (await order()).join() !== want.join(); i++) await page.waitForTimeout(50); assert.deepEqual(await order(), want, why); };
  const mover = (name) => stack.getByRole("button", { name: new RegExp(`^Move ${name}`) });
  const settle = () => page.waitForTimeout(350);
  const dragTo = async (name, dy) => {
    const h = await mover(name).boundingBox(), x = h.x + 60, y = h.y + h.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + dy / 2, { steps: 4 }); await page.mouse.move(x, y + dy, { steps: 4 }); await page.mouse.up(); await settle();
  };
  await becomes(["coffee", paper.name], "under the coffee to start with");
  await page.getByTestId("sd-filter-more").selectOption(String(mesh.id));
  await becomes(["coffee", "Renamed Mesh", paper.name], "a new one lands right under the coffee");
  await dragTo("Renamed Mesh", -90);
  await becomes(["Renamed Mesh", "coffee", paper.name], "dragged over the coffee");
  await dragTo("Renamed Mesh", 12);
  await becomes(["Renamed Mesh", "coffee", paper.name], "let go too soon, it goes back");
  await dragTo("Renamed Mesh", 300);
  await becomes(["coffee", paper.name, "Renamed Mesh"], "and to the bottom, no further");
  const size = page.viewportSize();
  for (const width of [375, 466, 940]) {
    await page.setViewportSize({ width, height: 700 }); await page.waitForTimeout(150);
    assert.deepEqual(await page.locator(".stack-field").evaluate((g) => { const r = g.getBoundingClientRect(); return [...g.querySelectorAll("button, div.stack-name, .stack-add")].filter((e) => { const b = e.getBoundingClientRect(); return b.right > r.right + 1 || b.left < r.left - 1 || b.height < 40; }).map((e) => e.className); }), [], `the stack fits ${width}px`);
  }
  await page.setViewportSize(size); await settle();
  // A finger on the picture moves the filter, not the page.
  const cdp = await page.context().newCDPSession(page), touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const h = await mover("Renamed Mesh").boundingBox(), scrolled = () => page.locator(".fs-body").last().evaluate((el) => el.scrollTop), before = await scrolled();
  await touch("touchStart", h.x + 60, h.y + 24);
  for (let i = 1; i <= 10; i++) await touch("touchMove", h.x + 60, h.y + 24 - i * 20);
  await touch("touchEnd"); await settle();
  await becomes(["Renamed Mesh", "coffee", paper.name], "dragged with a finger");
  assert.equal(await scrolled(), before, "the page stays where it was");
  await dragTo("Renamed Mesh", 300);
  await becomes(["coffee", paper.name, "Renamed Mesh"]);
  await mover("Renamed Mesh").focus();
  await page.keyboard.press("ArrowUp");
  await becomes(["coffee", "Renamed Mesh", paper.name], "an arrow key moves it a place");
  await settle();
  assert.match(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""), /^Move Renamed Mesh, under/, "and it keeps the focus");
  await mover(paper.name).click();
  await becomes([paper.name, "coffee", "Renamed Mesh"], "a tap takes it to the other side"); await settle();
  await mover(paper.name).click();
  await becomes(["coffee", paper.name, "Renamed Mesh"], "and back"); await settle();
  await mover("Renamed Mesh").click(); await settle();
  await page.reload();
  await stack.waitFor();
  await becomes(["Renamed Mesh", "coffee", paper.name], "a reload keeps the stack");
  await stack.getByRole("button", { name: `Remove ${paper.name}` }).click();
  await becomes(["Renamed Mesh", "coffee"]);
  assert.equal(await picked("#sd-filter"), "Renamed Mesh");
  await page.getByRole("button", { name: "Log brew", exact: true }).click();
  await page.locator("#lg-filter").waitFor();
  await page.getByRole("button", { name: /^Save/ }).last().click(); await gone();
  assert.deepEqual((await latest()).filters, [{ id: mesh.id, name: "Renamed Mesh", n: 1, place: "top" }]);
  assert.deepEqual(errors, []);
  console.log("filters-used OK");
} finally { await browser.close(); }
