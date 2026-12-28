// A coffee's page: tapping a Stash card opens it; details, freshness bar, brews, recipes and timeline; Log brew with
// the bag picked and the scales; Edit and the ⋯ menu; Back returns to the Stash. The journal Brew Log shows the
// scales, and Insights has "What moves your ratings". Run on a disposable instance with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3178";
const get = async (p) => (await fetch(`${base}${p}`)).json();
const send = async (method, p, body) => (await fetch(`${base}${p}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

const bag = (await get("/api/inventory")).find((b) => b.status !== "finished");
assert.ok(bag, "demo data has a bag");
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA");
const put = await send("PUT", `/api/inventory/${bag.id}`, { variety: "Example Variety", producer: "Example Producer", elevation: "1,850 m", roastDate: daysAgo(20), openedDate: daysAgo(15), roastLevel: "Light", frozenPeriods: [] });
assert.equal(put.variety, "Example Variety", JSON.stringify(put));
const recipe = (await get("/api/recipes"))[0];
assert.equal((await send("PUT", `/api/recipes/${recipe.id}`, { ...recipe, inventoryId: bag.id })).inventoryId, bag.id);
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const step = async (name, fn) => { await fn(); passed++; console.log("  ✓", name); };
try {
  await step("tapping a Stash card opens its page; Back returns", async () => {
    await page.goto(`${base}/#/brew/stash`);
    // A tap on the card's text (not its name): the name's link covers the card.
    const box = await page.getByTestId(`bag-${bag.id}`).locator(".muted").first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByTestId(`coffee-${bag.id}`).waitFor();
    assert.equal(await page.evaluate(() => location.hash), `#/brew/stash/bag-${bag.id}`);
    await page.getByRole("button", { name: "Back to Stash" }).click();
    await page.getByTestId(`bag-${bag.id}`).waitFor();
    // The card's buttons still do their own thing (not the link under them).
    await page.getByTestId(`bag-${bag.id}`).getByRole("button", { name: /^More actions for/ }).click();
    await page.getByRole("menuitem", { name: "Edit" }).waitFor();
    assert.equal(await page.evaluate(() => location.hash), "#/brew/stash");
    await page.keyboard.press("Escape");
  });

  await step("details, freshness bar, recipes and timeline", async () => {
    await page.goto(`${base}/#/brew/stash/bag-${bag.id}`);
    const c = page.getByTestId(`coffee-${bag.id}`);
    await c.waitFor();
    assert.equal(await page.getByTestId("coffee-name").textContent(), bag.name);
    for (const t of ["Example Variety", "Example Producer", "1,850 m"]) await c.getByText(t).first().waitFor();
    assert.match(await page.getByTestId("fresh-bar").getAttribute("aria-label"), /day 20 off roast\. Resting until day \d+, at its best until day \d+/);
    await page.getByTestId("coffee-recipes").getByText(recipe.name).waitFor();
    await page.getByTestId("coffee-timeline").getByText("Roasted").waitFor();
  });

  await step("Brew offers the recipes, then Brew setup with this bag; both come back after a reload", async () => {
    await page.getByTestId("coffee-brew").click();
    await page.locator(".bag-recipe-option").first().click();
    await page.getByRole("button", { name: "Ready to brew" }).waitFor();
    await page.reload();
    await page.getByRole("button", { name: "Ready to brew" }).waitFor();
    assert.equal(await page.locator("#sd-bag").inputValue(), String(bag.id));
    await page.getByRole("button", { name: "Back", exact: true }).last().click();
    await page.getByRole("dialog", { name: "Brew setup" }).waitFor({ state: "detached" });
    await page.locator(".bag-recipe-option").first().waitFor();
    await page.getByRole("button", { name: "Back", exact: true }).last().click();
    await page.locator(".bag-recipe-option").first().waitFor({ state: "detached" });
  });

  await step("One message at a time, and it doesn't follow you to another page", async () => {
    const say = (t) => page.evaluate((m) => window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: { message: m } })), t);
    await say("First"); await page.waitForTimeout(1100); await say("Second");
    assert.deepEqual(await page.locator(".toast").allInnerTexts(), ["Second"]);
    await page.waitForTimeout(1100);
    await page.getByTestId("coffee-log").click();
    assert.equal(await page.locator(".toast").count(), 0);
    await page.getByRole("button", { name: "Back", exact: true }).last().click();
  });

  await step("Log brew picks this bag; the scales are saved and shown on the page and in the journal", async () => {
    const before = (await get("/api/brews")).length;
    await page.getByTestId("coffee-log").click();
    await page.locator("#bl-dose").fill("16");
    await page.locator("#bl-water").fill("256");
    const scale = (id, word) => page.getByTestId(`scale-${id}`).getByRole("button", { name: word, exact: true });
    await scale("extraction", "a bit sour").click();
    await scale("clarity", "clean").click();
    await scale("clarity", "clean").click(); // tapping again clears it
    await scale("body", "leaning light").click();
    await page.getByRole("button", { name: /^Save/ }).last().click();
    await page.getByTestId("coffee-brews").getByTestId("brew-sliders").first().waitFor();
    const brews = await get("/api/brews");
    assert.equal(brews.length, before + 1);
    assert.equal(brews[0].inventoryId, bag.id, "logged against this bag");
    assert.deepEqual(brews[0].sliders, { extraction: 2, body: 2 });
    await page.waitForFunction(() => !document.querySelector(".fullscreen")); await page.waitForTimeout(300); // the dialog's Back step
    await page.goto(`${base}/#/brew/log`);
    await page.locator(".log-month-head").first().waitFor();
    assert.equal(await page.getByTestId(`brew-${brews[0].id}`).getByTestId("brew-sliders").textContent(), "A bit sour · Leaning light", "one line of words in the journal");
  });

  await step("a brew's page; Rate edits the scales; Edit and the ⋯ menu work from the coffee's page", async () => {
    const id = (await get("/api/brews"))[0].id;
    await page.goto(`${base}/#/brew/stash/bag-${bag.id}`);
    await page.getByTestId(`brew-${id}`).getByTestId("brew-details-open").click();
    await page.getByTestId(`brew-page-${id}`).waitFor();
    assert.match(await page.getByTestId("brew-page-title").textContent(), new RegExp(bag.name));
    const freshness = page.getByTestId("brew-page-coffee");
    await freshness.getByRole("img", { name: /Brewed on day \d+ off roast/ }).waitFor();
    await freshness.getByText(/^Day \d+( · open \d+ days?)?$/).waitFor();
    await page.getByTestId("brew-rate").click();
    await page.getByTestId("bd-sliders").getByTestId("scale-sweetness").getByRole("button", { name: "sweet", exact: true }).click();
    await page.getByTestId("save-rating").click();
    await page.waitForFunction(async ([b, i]) => (await (await fetch(`${b}/api/brews`)).json()).find((x) => x.id === i).sliders.sweetness === 5, [base, id]);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByTestId("brew-page-cup").getByText("Sweetness", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Back to Coffee" }).click(); // the page's back: to the coffee's page
    await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByTestId("coffee-edit").click();
    assert.equal(await page.locator("#bf-variety").inputValue(), "Example Variety");
    // Elevation: numbers, a low and an optional high, in the person's unit.
    assert.equal(await page.locator("#bf-elevationLow").inputValue(), "1850", "old text was read as metres");
    await page.locator("#bf-elevationLow").fill("1900");
    await page.locator("#bf-elevationHigh").fill("2000");
    await page.getByRole("button", { name: "Save" }).last().click();
    await page.getByTestId(`coffee-${bag.id}`).getByText("1,900–2,000 m").waitFor();
    const saved = (await get("/api/inventory")).find((b) => b.id === bag.id);
    assert.deepEqual([saved.elevationLow, saved.elevationHigh], [1900, 2000]);
    // In feet for someone who picks feet (Settings → Brewing's units); still metres underneath.
    await send("PUT", "/api/settings", { elevationUnit: "ft" });
    await page.reload();
    await page.getByTestId(`coffee-${bag.id}`).getByText("6,234–6,562 ft").waitFor();
    await send("PUT", "/api/settings", { elevationUnit: "m" });
    await page.reload();
    await page.locator(".coffee-hero .menu .icon-btn").click();
    await page.getByRole("menuitem", { name: "Storage history" }).waitFor();
    await page.keyboard.press("Escape");
  });

  await step("Dialing in: Best, Settings, Compass and Progress tabs", async () => {
    const brews = await get("/api/brews");
    const top = (await get("/api/inventory")).map((b) => [b, brews.filter((x) => x.inventoryId === b.id && x.rating != null)]).sort((a, c) => c[1].length - a[1].length)[0];
    await page.goto(`${base}/#/brew/stash/bag-${top[0].id}`);
    const card = page.getByTestId("coffee-dial-in");
    await card.waitFor();
    await card.getByTestId("dial-tab-best").click();
    await card.getByTestId("dial-best").waitFor();
    const bestRating = Math.max(...top[1].map((x) => x.rating));
    assert.match(await card.getByTestId("dial-best").textContent(), new RegExp(`(Best so far|Your top cup)${String(bestRating).replace(".", "\\.")}★`));
    await card.getByTestId("dial-next").waitFor();
    assert.match(await card.getByTestId("dial-next").textContent(), /Brew it the same way|Go back to your best|Keep dialing in/);
    await card.getByTestId("dial-tab-settings").click();
    await card.getByTestId("dial-settings").waitFor();
    // Scatter charts: one per setting that varied; the outcome selector moves every chart to a scale.
    assert.ok(await card.getByTestId("dial-scatter").count() >= 1, "a chart per setting that varied");
    await card.getByTestId("dial-filter-all").click().catch(() => {}); // only when the cups vary
    const nAll = top[1].length;
    assert.match(await card.getByTestId("dial-cups").textContent(), new RegExp(`${nAll} (of ${nAll} )?rated cups`));
    const answered = brews.filter((x) => x.inventoryId === top[0].id && x.sliders?.extraction != null).length; // a scale answer counts without stars too
    await card.getByTestId("dial-outcome").selectOption("extraction");
    assert.match(await card.getByTestId("dial-outcome-n").textContent(), new RegExp(`^${answered} cups? answered Sour / Bitter`), "unanswered cups are left out, never counted as the middle");
    const dots = await card.locator("[data-testid^=dial-dot-]").count();
    assert.ok(dots <= answered * 8, "dots are only for answered cups"); // one answer: nothing to chart
    await card.getByTestId("dial-settings-table").click();
    await card.getByTestId("dial-table").waitFor();
    // A cup is ground on one grinder: its row shows a grind under at most one grinder's column.
    const grindCols = await card.getByTestId("dial-table").locator("thead th").evaluateAll((ths) => ths.map((t, i) => (t.textContent.startsWith("Grind (") ? i : -1)).filter((i) => i >= 0));
    const doubled = await card.getByTestId("dial-table").locator("tbody tr").evaluateAll((trs, cols) => trs.filter((tr) => cols.filter((i) => tr.children[i].textContent !== "—").length > 1).length, grindCols);
    if (doubled) throw new Error(`${doubled} cups show a grind under two grinders`);
    await card.getByTestId("dial-settings-table").click();
    await card.getByTestId("dial-outcome").selectOption("rating");
    // Tapping a dot opens that brew.
    await card.locator("[data-testid^=dial-dot-]").first().click();
    await page.waitForURL(/#\/brew\/log\/brew-\d+/);
    await page.goBack();
    await card.getByTestId("dial-tab-compare").click();
    await card.getByTestId("dial-compare-table").waitFor();
    await card.getByTestId("dial-compare-best").click();
    await card.getByTestId("dial-compare").waitFor();
    await card.getByTestId("dial-compare-previous").click();
    await card.getByTestId("dial-tab-compass").click();
    const compass = card.getByTestId("dial-compass");
    await compass.waitFor();
    const across = card.getByTestId("dial-compass-x"), up = card.getByTestId("dial-compass-y");
    await across.selectOption("aroma");
    assert.equal(await across.inputValue(), "aroma", "the horizontal axis can use another scale");
    await across.selectOption("extraction");
    await up.selectOption("clarity");
    assert.equal(await up.inputValue(), "clarity", "the vertical axis can use another scale");
    await up.selectOption("strength");
    if (top[1].some((x) => x.sliders?.extraction != null && x.sliders?.strength != null)) {
      assert.ok((await compass.locator(".compass-dot").count()) >= 1);
      await card.getByTestId("dial-next").waitFor();
      const n = await compass.locator(".compass-n").last().textContent();
      assert.match(await card.getByTestId("dial-compass-rows").locator("li").first().textContent(), new RegExp(`^${n}`), "the rows are numbered like the dots");
    }
    await card.getByTestId("dial-tab-progress").click();
    await card.getByTestId("dial-progress").waitFor();
    // An overlay on its own scale (dashed); the pick is kept; nothing = rating only.
    if (await card.getByTestId("dial-overlay").count()) {
      await card.getByTestId("dial-overlay").selectOption("temp");
      await card.getByTestId("dial-overlay-line").waitFor();
      await card.getByTestId("dial-overlay").selectOption("");
      assert.equal(await card.getByTestId("dial-overlay-line").count(), 0);
    }
    // A phone's chart shows the latest 12 cups until Show all.
    const chartDots = () => card.locator('[data-testid="dial-progress"] svg circle.dot').count();
    if (top[1].length > 12) {
      assert.equal(await chartDots(), 12, "the latest 12 on a phone");
      assert.match(await card.getByTestId("dial-progress-window").textContent(), new RegExp(`latest 12 of ${top[1].length} cups`));
    }
    // Rows name two changes, then "+N more"; Show every change lists them all.
    const rowsText = () => card.locator("ol.dial-steps").textContent();
    if (await card.getByTestId("dial-every-change").count()) {
      assert.match(await rowsText(), /\+\d+ more/);
      await card.getByTestId("dial-every-change").check();
      assert.doesNotMatch(await rowsText(), /\+\d+ more/);
      await card.getByTestId("dial-every-change").uncheck();
    }
    if (top[1].length > 10) {
      assert.equal(await card.locator("ol.dial-steps > li").count(), 10, "the latest 10 first");
      await card.getByTestId("dial-progress-all").click();
    }
    assert.equal(await chartDots(), top[1].length, "Show all shows every cup on the chart too");
    assert.equal(await card.locator("ol.dial-steps > li").count(), top[1].length, "one numbered row per rated cup");
    assert.match(await card.locator("ol.dial-steps > li").last().textContent(), /^1First cup/);
    await page.reload();
    await card.getByTestId("dial-progress").waitFor(); // the tab is remembered
  });

  await step("Insights: the scales card", async () => {
    await page.goto(`${base}/#/brew/insights/coffee`);
    await page.evaluate(() => localStorage.setItem("brewlab.insights.period", JSON.stringify("all")));
    await page.reload();
    const best = page.getByTestId("chart-best");
    await best.waitFor();
    const groups = await best.getByLabel("Rate by").locator("option").allTextContents();
    for (const g of ["Varieties", "Recipes", "Brewers", "Grinders"]) assert.ok(groups.includes(g), `What you rate highest offers ${g}`);
    await best.getByLabel("Rate by").selectOption({ label: "Recipes" });
    await best.locator("ol.drivers li").first().waitFor();
    assert.match(await best.textContent(), /your average [\d.]+★/, "values against your average");
    assert.equal(await best.getByTestId("best-recipe").count(), 0, "no recipe filter while rating recipes");
    assert.equal(await page.getByTestId("chart-drivers").count(), 0, "What moves your ratings is gone (What you rate highest covers it)");
    assert.equal(await page.getByTestId("chart-sliders").count(), 0, "the 4★+ scales card is gone (Your taste profile replaces it)");
    await page.goto(`${base}/#/brew/insights/taste`);
    await page.getByTestId("taste-section").waitFor();
    await page.goto(`${base}/#/brew/insights/overview`);
    // Ratings in rating colour: the Brew ratings columns and the average rating per day/week/month.
    const fills = await page.getByTestId("chart-ratings").locator("path.col").evaluateAll((ps) => ps.map((x) => x.style.fill));
    assert.ok(fills.length && fills.every((f) => /rate-/.test(f)), `rating columns are rating-coloured: ${fills}`);
    const trend = page.getByTestId("chart-rating-trend");
    await trend.waitFor();
    assert.match(await trend.textContent(), /Average rating per (day|week|month)/);
    await trend.locator("rect.hit").last().focus();
    assert.match(await trend.locator(".tip").textContent(), /★|No rated cups/, "every column has a tooltip");
  });

  await step("the compass is drawn when its words load late, and after a resize (a fold)", async () => {
    const brews = await get("/api/brews");
    const withScales = (await get("/api/inventory")).find((b) => brews.some((x) => x.inventoryId === b.id && x.rating != null && x.sliders?.extraction != null && x.sliders?.strength != null));
    if (!withScales) return;
    await page.goto(`${base}/#/brew/stash/bag-${withScales.id}`);
    await page.getByTestId("dial-tab-compass").click();
    await page.route("**/api/brew-vocab*", async (r) => { await new Promise((ok) => setTimeout(ok, 800)); await r.continue(); });
    await page.reload();
    await page.locator(".dial-compass svg").waitFor({ timeout: 10000 });
    const vp = page.viewportSize();
    await page.setViewportSize({ width: Math.max(360, vp.width - 200), height: vp.height });
    await page.locator(".dial-compass svg").waitFor();
    await page.setViewportSize(vp);
    await page.unroute("**/api/brew-vocab*");
  });
  await step("a deleted coffee's page says so", async () => {
    await page.goto(`${base}/#/brew/stash/bag-99999`);
    await page.getByTestId("coffee-missing").waitFor();
  });
  await step("freshness: a window ending today is still the peak window", async () => {
    const made = await send("POST", "/api/inventory", { name: "Window Edge Test", roaster: "Example Roastery", roastDate: daysAgo(64), openedDate: daysAgo(30), restWindow: { rest: 3, peakEnd: 21 }, source: "manual" });
    assert.ok(made.id, JSON.stringify(made));
    await page.goto(`${base}/#/brew/stash/bag-${made.id}`);
    await page.reload(); // a new hash alone keeps the bags already loaded
    await page.getByTestId("fresh-bar").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.getByTestId("coffee-age").getByText(/^Day \d+ · past peak$/).isVisible(), "day 64 of a 3–21 window is past peak");
    // The window ends on today's day off roast (day 64 and some hours): still the peak window.
    await send("PUT", `/api/inventory/${made.id}`, { restWindow: { rest: 3, peakEnd: 64 } });
    await page.reload();
    await page.getByTestId("fresh-bar").waitFor();
    assert.ok(await page.getByTestId("coffee-age").getByText(/^Day \d+ · peak$/).isVisible(), "a window through day 64 includes day 64");
    await send("DELETE", `/api/inventory/${made.id}`);
  });

  assert.deepEqual(errors, []);
  console.log(` ${passed} passed, 0 failed`);
} finally { await browser.close(); }
