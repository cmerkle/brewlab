// Insights in tabs, and the Taste and Brewing tabs' cards: tab switching (period kept, no history entries), the coffee
// count agreeing with Overview, the weighting toggle, filters shared by Taste and Brewing (and nowhere else), What
// stands out, the taste profile's differences, the heatmap's difference view and column links, Compare two's order,
// drill-downs that open a real brew, the grind picker, the collapsed correlation tables, and every card's Table view.
// Run on a disposable instance with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3178";
const get = async (p) => (await fetch(`${base}${p}`)).json();
// The demo has two brews: log 32 more (fictional) with varied settings, ratings and scale answers, over three bags.
const post = async (p, body) => { const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const t = await r.text(); assert.ok(r.ok, `${p}: ${t}`); return JSON.parse(t); };
const [tmpl] = await get("/api/brews");
const bags = (await get("/api/inventory")).filter((b) => b.status !== "finished").slice(0, 3);
for (const name of ["Test Lot North", "Test Lot South", "Test Lot East"].slice(0, Math.max(0, 3 - bags.length))) bags.push(await post("/api/inventory", { name, roaster: "Example Roasters", amountG: 1000 }));
assert.ok(tmpl && bags.length === 3, "a brew to copy and three bags");
const notePairs = [["cranberry", "marzipan"], ["quince", "molasses"]];
for (const [index, tastingNotes] of notePairs.entries()) {
  const response = await fetch(`${base}/api/inventory/${bags[index].id}`, {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: bags[index].name, tastingNotes }),
  });
  assert.ok(response.ok, await response.text());
}
const at = (v) => Math.max(1, Math.min(5, v));
for (let i = 0; i < 32; i++) {
  // Good cups (4–4.5★) are sweeter and brighter; the 4.5★ ones span all three bags, so What stands out can say so.
  const good = i % 3 !== 0, wob = (k) => ((i * 7 + k * 3) % 3) - 1;
  await post("/api/brews", {
    recipeId: tmpl.recipeId, inventoryId: bags[Math.floor(i / 4) % 3].id, brewerId: tmpl.brewerId, grinderId: tmpl.grinderId, method: tmpl.method,
    doseG: 14 + (i % 4), waterG: 220 + (i % 5) * 10, tempC: 88 + (i % 6), grindSetting: tmpl.grindSetting != null ? tmpl.grindSetting + (i % 3) - 1 : 20 + (i % 3), totalTimeSec: 120 + (i % 7) * 10,
    brewedAt: new Date(Date.now() - (i * 3 + 1) * 86400000).toISOString(), rating: good ? 4 + (i % 2) / 2 : 3,
    ...(i === 0 || i === 4 ? {
      roasterNoteScores: notePairs[i === 0 ? 0 : 1].map((note, j) => ({ note, score: (i === 0 ? 2 : 4) + j })),
    } : {}),
    sliders: { extraction: at(3 + wob(1)), strength: at(3 + wob(2)), clarity: at(3 + (good ? 1 : 0) + wob(3) * (i % 2)), acidity: at(3 + (good ? 1 : -1)), body: at(3 + wob(4)), sweetness: at(good ? 4 : 2) },
  });
}
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
await ctx.addInitScript(() => localStorage.setItem("brewlab.insights.period", JSON.stringify("all")));
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const step = async (name, fn) => { await fn(); passed++; console.log("  ✓", name); };
const TASTE = ["taste-findings", "taste-profile", "taste-stops", "taste-dist", "taste-matrix", "taste-scorr", "taste-breakdown", "taste-compare", "taste-compass", "taste-time"];
const BREWING = ["brewing-findings", "taste-settings"];
const num = async (t) => Number((await page.getByTestId(t).locator(".num, .stat-value").first().textContent()).trim());
const tab = async (name) => { await page.getByTestId("insights-tabs").getByRole("link", { name }).click(); await page.waitForFunction((n) => location.hash.endsWith(`/${n.toLowerCase()}`), name); };
try {
  await step("five tabs: Overview by default, each tab its own cards, the period kept, no history entries", async () => {
    await page.goto(`${base}/#/brew/insights`);
    await page.getByTestId("insight-kpis").waitFor();
    assert.deepEqual(await page.getByTestId("insights-tabs").getByRole("link").allTextContents(), ["Overview", "Coffee", "Setup", "Taste", "Brewing"]);
    assert.equal(await page.getByTestId("taste-section").count(), 0, "no taste cards on Overview");
    const overviewCoffees = await num("kpi-coffees");
    const len = await page.evaluate(() => history.length);
    await tab("Coffee"); await page.getByTestId("chart-best").waitFor();
    await tab("Setup"); await page.locator('[data-testid^="chart-brewers"], [data-testid^="chart-grinders"]').first().waitFor();
    await tab("Taste"); await page.getByTestId("taste-profile").waitFor();
    for (const id of TASTE) assert.equal(await page.getByTestId(id).count(), 1, id);
    for (const id of BREWING) assert.equal(await page.getByTestId(id).count(), 0, `${id} is on Brewing`);
    assert.equal(await page.evaluate(() => history.length), len, "tab switches replace the history entry");
    assert.equal(await page.getByRole("button", { name: "All time" }).getAttribute("aria-pressed"), "true", "the period is kept");
    assert.equal(await num("taste-coffees"), overviewCoffees, "Taste counts coffees like Overview");
    assert.equal(await page.getByTestId("chart-sliders").count(), 0);
  });

  await step("weighting: Each coffee changes the averages' wording", async () => {
    await page.getByTestId("taste-weight-coffee").click();
    await page.locator('[data-testid="taste-weight-coffee"][aria-pressed="true"]').waitFor();
    assert.match(await page.getByTestId("taste-profile").textContent(), /each coffee counts once/);
    await page.getByTestId("taste-weight-brew").click();
    await page.locator('[data-testid="taste-weight-brew"][aria-pressed="true"]').waitFor();
  });

  await step("filters: shared by Taste and Brewing, and the rest of Insights ignores them", async () => {
    const before = await num("taste-stats");
    await page.getByTestId("taste-section").getByRole("button", { name: /^Filter/ }).click();
    const sheet = page.getByTestId("filter-sheet"); await sheet.waitFor();
    await sheet.locator("button.chip").first().click();
    await page.getByTestId("filter-show").click();
    await sheet.waitFor({ state: "detached" });
    const after = await num("taste-stats");
    assert.ok(after > 0 && after < before, `${after} of ${before}`);
    await tab("Brewing"); await page.getByTestId("taste-settings").waitFor();
    assert.equal(await num("taste-stats"), after, "Brewing has the same filters");
    await tab("Overview");
    assert.equal(await page.getByTestId("hero-brews").textContent(), String(before), "Overview ignores them");
    await tab("Taste");
    await page.getByTestId("taste-section").getByRole("button", { name: "Clear all" }).click();
    await page.waitForFunction((b) => Number(document.querySelector('[data-testid="taste-stats"] .num')?.textContent) === b, before);
  });

  await step("What stands out names a difference with its numbers; the profile shows each scale's difference", async () => {
    const f = page.getByTestId("taste-findings");
    await f.getByTestId("finding").first().waitFor();
    // The findings stay short. The disclosure and screen-reader text carry the scale and counts.
    assert.match(await f.getByTestId("finding").first().textContent(), /lean \w+: \d\.\d vs \d\.\d on .* cups/);
    await f.getByRole("button", { name: "More info" }).first().click();
    await page.getByText(/tendencies, not causes/).first().waitFor();
    await f.getByTestId("finding-details").getByRole("listitem").filter({ hasText: /cups.*coffees/ }).first().waitFor();
    await f.getByRole("button", { name: "More info" }).first().click();
    const diffs = await page.getByTestId("taste-profile").getByTestId("tp-diff").allTextContents();
    assert.ok(diffs.length >= 5 && diffs.some((d) => /^[+−]\d\.\d\d toward /.test(d)), diffs.join(" | "));
    await page.getByTestId("taste-cohort").selectOption("quarters");
    assert.match(await f.textContent(), /top quarter vs bottom quarter/i);
    await page.getByTestId("taste-cohort").selectOption("high-rest");
  });

  await step("distributions keep all five stops in order", async () => {
    const bars = page.getByTestId("taste-dist").locator(".dist-bar");
    for (let i = 0; i < (await bars.count()); i++) assert.equal(await bars.nth(i).locator(".dist-seg").count(), 5);
    assert.ok((await page.getByTestId("taste-dist").locator(".dist-seg.empty").count()) > 0, "a stop with no cups keeps its slot");
  });

  await step("heatmap: difference from all cups, and a heading opens that scale across groups", async () => {
    const card = page.getByTestId("taste-matrix"); await card.scrollIntoViewIfNeeded();
    assert.equal(await card.locator("button.heat-col").first().textContent(), "Sour / bitter");
    await card.getByRole("button", { name: "Against all cups", exact: true }).click();
    assert.match(await card.locator("button.heat-tile b").first().textContent(), /^[+−]?\d\.\d$/);
    await card.getByRole("button", { name: "Average", exact: true }).click();
    await card.getByTestId("taste-matrix-by").selectOption("coffee");
    await card.locator("button.heat-col").nth(2).click();
    assert.equal(await page.getByTestId("taste-break-by").inputValue(), "coffee");
    assert.equal(await page.getByTestId("taste-break-scale").inputValue(), "clarity");
  });

  await step("a heatmap tile's cups each show their answer on that scale, with the average on top", async () => {
    const card = page.getByTestId("taste-matrix"); await card.scrollIntoViewIfNeeded();
    const tile = card.locator("button.heat-tile").first();
    const shown = parseFloat(await tile.locator("b").first().textContent());
    await tile.click();
    const drill = page.getByTestId("taste-drill"); await drill.waitFor();
    const rows = await drill.locator("button.taste-cup").count();
    assert.ok(rows > 0 && (await drill.getByTestId("drill-scale").count()) === rows, "every cup shows its answer");
    const dots = drill.getByTestId("drill-scale").first().locator("ul.slider-dots li");
    assert.match(await dots.locator(".sr-only").textContent(), /^.+: .+/, "the scale drawn as dots, labelled");
    assert.equal(await dots.locator(".dots i.on").count(), 1, "one dot marks the answer");
    const avg = await drill.getByTestId("drill-scale-avg").textContent();
    assert.ok(avg.includes(`${shown.toFixed(1)} across these cups`), `the list's average matches the tile (${shown}): ${avg}`);
    await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
    await drill.waitFor({ state: "detached" });
  });

  await step("Compare two shows First first", async () => {
    const card = page.getByTestId("taste-compare"); await card.scrollIntoViewIfNeeded();
    await page.getByTestId("taste-compare-by").selectOption("coffee");
    const opts = await page.getByTestId("taste-compare-a").locator("option").allTextContents();
    await page.getByTestId("taste-compare-a").selectOption(opts[1]);
    await page.getByTestId("taste-compare-b").selectOption(opts[0]);
    assert.match(await card.getByTestId("compare-first").textContent(), new RegExp(opts[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(await card.getByTestId("compare-second").textContent(), new RegExp(opts[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });

  await step("a stop's dot lists its cups; a cup opens its brew page; Back returns to the tab", async () => {
    await page.getByTestId("taste-stops").scrollIntoViewIfNeeded();
    await page.getByTestId("taste-stops").locator("circle.hit[role=button]").first().click();
    const drill = page.getByTestId("taste-drill"); await drill.waitFor();
    await drill.locator("button.taste-cup").first().click();
    await page.waitForFunction(() => /^#\/brew\/log\/brew-\d+$/.test(location.hash));
    await page.goBack();
    await page.waitForFunction(() => location.hash === "#/brew/insights/taste");
    await page.getByTestId("taste-drill").waitFor(); // the list it was opened from
    await page.goBack();
    await page.getByTestId("taste-drill").waitFor({ state: "detached" });
    await page.getByTestId("taste-section").waitFor();
  });

  await step("the compass's modes and a cell's cups", async () => {
    const card = page.getByTestId("taste-compass"); await card.scrollIntoViewIfNeeded();
    for (const m of ["Avg rating", "4.5★+ share", "Cups"]) await card.getByRole("button", { name: m, exact: true }).click();
    await card.locator("rect.hit[role=button]").first().click();
    await page.getByTestId("taste-drill").waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
    await page.getByTestId("taste-drill").waitFor({ state: "detached" });
  });

  await step("scales that go together: always shown, right after Scales by group; a tile opens its 5 × 5 spread", async () => {
    assert.equal(await page.getByTestId("advanced-scales").count(), 0, "no Advanced toggle on Taste");
    assert.ok(await page.evaluate(() => { const m = document.querySelector('[data-testid="taste-matrix"]'); return m?.nextElementSibling?.getAttribute("data-testid") === "taste-scorr"; }), "it follows Scales by group");
    await page.getByTestId("taste-scorr").scrollIntoViewIfNeeded();
    await page.getByTestId("taste-scorr").locator("button.heat-tile").first().click();
    await page.getByTestId("taste-drill").waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
    await page.getByTestId("taste-drill").waitFor({ state: "detached" });
  });

  await step("combined roaster notes appear throughout Taste, with fractional scores in drill-downs", async () => {
    assert.match(await page.getByTestId("taste-roaster-notes").innerText(), /3\.5\s*\/5/);
    const dist = page.getByTestId("taste-dist-chart").filter({ hasText: "Roaster notes tasted" });
    await dist.getByRole("button", { name: /5, Dominant: 1 cup/ }).click();
    const drill = page.getByTestId("taste-drill");
    assert.match(await drill.getByTestId("drill-scale").innerText(), /Roaster notes tasted: 4.5\/5/);
    assert.doesNotMatch(await drill.innerText(), /quince|molasses/i);
    await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
    await drill.waitFor({ state: "detached" });
    assert.match(await page.getByTestId("taste-profile").innerText(), /Roaster notes tasted/);
    assert.match(await page.getByTestId("taste-stops").getByTestId("taste-stop-chart").last().innerText(), /1 rated cup|2 rated cups/);
    const stopChart = page.getByTestId("taste-stops").getByTestId("taste-stop-chart").last();
    assert.deepEqual(await stopChart.locator(".taste-plot-ends span").allTextContents(), ["None", "Dominant"]);
    assert.equal(await stopChart.locator("svg text").filter({ hasText: /None|Dominant/ }).count(), 0);
    await page.getByTestId("taste-matrix").getByRole("button", { name: /^Roaster notes tasted: show it/ }).click();
    assert.equal(await page.getByTestId("taste-break-scale").inputValue(), "roaster-notes");
    await page.getByTestId("taste-time-scales").selectOption("roaster-notes");
    assert.match(await page.getByTestId("taste-time-chart").innerText(), /Roaster notes tasted/);
    await page.getByTestId("taste-compass-x").selectOption("roaster-notes");
    assert.equal(await page.getByTestId("taste-compass").locator("rect.hit[role=button]").count(), 2);
  });

  await step("every Taste card has a Table view", async () => {
    for (const id of TASTE.filter((x) => x !== "taste-findings")) {
      const card = page.getByTestId(id); await card.scrollIntoViewIfNeeded();
      await card.getByRole("button", { name: "Table" }).click();
      await card.locator("table").first().waitFor();
      await card.getByRole("button", { name: "Chart" }).click();
    }
  });

  await step("Coffee tab: days off roast and elevation against the rating (not on Brewing)", async () => {
    await tab("Coffee");
    await page.getByTestId("coffee-settings").locator(".taste-panels-even figcaption strong").first().waitFor();
    const titles = await page.getByTestId("coffee-settings").locator(".taste-panels-even figcaption strong").allTextContents();
    assert.ok(titles.includes("Days off roast"), titles.join(" | "));
    await page.getByTestId("taste-outcome").selectOption({ label: "Roaster notes tasted" });
    assert.match(await page.getByTestId("taste-settings-n").innerText(), /2 cups answered Roaster notes tasted/);
    await page.getByTestId("taste-outcome").selectOption("rating");
  });

  await step("Brewing: one grind chart with its picker first, then the four settings you set; centred names its baseline", async () => {
    await tab("Brewing");
    const card = page.getByTestId("taste-settings"); await card.waitFor();
    await page.getByTestId("brewing-findings").waitFor();
    const titles = await card.locator(".taste-panels-even").locator("figcaption strong").allTextContents();
    assert.deepEqual(titles, ["Water temperature", "Ratio", "Dose", "Brew time"].filter((t) => titles.includes(t)));
    assert.ok(titles.length >= 2 && !titles.some((t) => /Grind|Days off roast|Elevation/.test(t)), titles.join(" | "));
    assert.ok(await card.evaluate((el) => { const g = el.querySelector('[data-testid="taste-grind"]'), p = el.querySelector(".taste-panels-even"); return !!g && !!p && !!(g.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING); }), "grind comes first");
    const grind = card.getByTestId("taste-grind"); await grind.waitFor();
    assert.equal(await grind.getByTestId("taste-scatter").count(), 1, "one grinder shown");
    await page.getByTestId("taste-centred").check();
    await card.getByText("the filters and the period set those averages", { exact: false }).waitFor();
    await page.getByTestId("taste-centred").uncheck();
    await page.getByTestId("taste-outcome").selectOption({ label: "Roaster notes tasted" });
    assert.match(await card.getByTestId("taste-settings-n").innerText(), /2 cups answered Roaster notes tasted/);
    await page.getByTestId("taste-outcome").selectOption({ index: 1 });
    await card.getByText(/answered/).first().waitFor();
    await page.getByTestId("taste-outcome").selectOption("rating");
  });

  await step("Brewing correlations: always shown; a tile opens its scatter and cups", async () => {
    assert.equal(await page.getByTestId("advanced-brewing").count(), 0, "no Advanced toggle on Brewing");
    const cell = page.getByTestId("taste-corr").locator("button.heat-tile").first();
    await cell.scrollIntoViewIfNeeded(); await cell.click();
    const drill = page.getByTestId("taste-drill"); await drill.waitFor();
    assert.ok((await drill.locator("svg circle").count()) > 0, "scatter drawn");
    await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
    await drill.waitFor({ state: "detached" });
    for (const id of ["taste-settings", "taste-corr"]) {
      const c = page.getByTestId(id); await c.scrollIntoViewIfNeeded();
      await c.getByRole("button", { name: "Table" }).click();
      await c.locator("table").first().waitFor();
      await c.getByRole("button", { name: "Chart" }).click();
    }
  });

  await step("Overview: cost per cup = your cups priced by their bags; the cost chart has a column per period and a table", async () => {
    // Give every bag a price and size so the numbers are known.
    for (const [i, b] of bags.entries()) {
      const r = await fetch(`${base}/api/inventory/${b.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ price: 15 + i * 3, amountG: 250 }) });
      assert.equal(r.status, 200, await r.text());
    }
    const all = await get("/api/inventory"), brews = await get("/api/brews");
    const ppg = new Map(all.filter((b) => b.price != null && b.amountG > 0).map((b) => [b.id, b.price / b.amountG]));
    const cups = brews.filter((b) => (b.share ?? 1) > 0 && b.doseG && ppg.has(b.inventoryId));
    const want = cups.reduce((t, b) => t + b.doseG * (b.share ?? 1) * ppg.get(b.inventoryId), 0) / cups.length;
    await page.goto(`${base}/#/brew/insights/overview`);
    await page.reload();
    const tile = page.getByTestId("kpi-cup-cost").locator(".num");
    await tile.waitFor();
    assert.equal((await tile.textContent()).trim(), `$${want.toFixed(2)}`);
    const card = page.getByTestId("chart-cost");
    assert.ok(await card.locator("rect, .col").count() > 0, "the chart draws columns");
    await card.getByRole("button", { name: "Table" }).click();
    assert.ok(await card.locator("table tr").count() > 1, "the table lists the periods with coffee");
  });
  await step("Overview on desktop: eight half-width cards, two to a row, each pair the same height", async () => {
    const d = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await d.goto(`${base}/#/brew/insights/overview`);
    await d.getByTestId("chart-rating-trend").waitFor();
    const boxes = await d.locator(".insights-grid > .insight-card").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid, x: r.x, y: r.y, w: r.width, h: r.height }; }));
    assert.deepEqual(boxes.map((b) => b.id), ["chart-timeline", "chart-when", "chart-cum-grams", "chart-cum-spend", "chart-cost", "chart-rating-trend", "chart-ratings", "chart-ratios"]);
    // Beside a taller card, a chart grows to the end of its own.
    const under = await d.getByTestId("chart-rating-trend").evaluate((e) => { e.previousElementSibling.style.minHeight = "420px"; return new Promise((r) => setTimeout(() => r(e.getBoundingClientRect().bottom - e.querySelector(".chart > svg").getBoundingClientRect().bottom), 200)); });
    assert.ok(under < 24, `the rating chart fills its card (${under}px under it)`);
    const grid = await d.locator(".insights-grid").boundingBox();
    for (let i = 0; i < 8; i += 2) {
      const [a, b] = [boxes[i], boxes[i + 1]];
      assert.ok(a.w < grid.width * 0.6 && b.w < grid.width * 0.6, `${a.id} and ${b.id} are half width`);
      assert.ok(Math.abs(a.y - b.y) < 1 && Math.abs(a.h - b.h) < 1 && b.x > a.x, `${a.id} and ${b.id} share a row at the same height`);
    }
    await d.close();
  });
  await step("Overview leaves unrated days out of the sparkline", async () => {
    await tab("Overview");
    await page.getByTestId("insights-unit").getByRole("button", { name: "Day", exact: true }).click();
    const rating = page.getByTestId("insight-kpis").locator(".tile-rating");
    const spark = rating.getByTestId("sparkline");
    await spark.waitFor();
    assert.ok(await spark.locator("polyline, circle").count() > 1, "the line separates runs of rated days");
  });
  await step("Coffee: Bars / Donut switches every Your coffee chart; the donut's legend adds up; the choice is remembered", async () => {
    await page.goto(`${base}/#/brew/insights/coffee`);
    const card = page.getByTestId("chart-coffee-roaster");
    await card.locator(".barlist").waitFor();
    await page.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name: "Donut" }).click();
    await card.locator(".donut").waitFor();
    assert.equal(await page.locator(".insights-grid .barlist").count(), 0, "no bar lists left in Your coffee");
    const n = await card.locator(".donut-slice").count();
    assert.equal(await card.locator(".donut-legend li").count(), n, "a legend row per slice");
    const pcts = (await card.locator(".donut-pct").allInnerTexts()).map((t) => Number(t.replace("%", "")));
    assert.ok(Math.abs(pcts.reduce((a, b) => a + b, 0) - 100) <= n, `shares add up to about 100%: ${pcts}`);
    await card.locator(".donut-legend [role=button]").first().focus();
    assert.match(await card.locator(".donut-mid").textContent(), /%$/, "focusing a group shows its share in the middle");
    assert.equal(await card.locator(".donut-slice.on").count(), 1, "and lights its slice");
    await page.reload();
    await card.locator(".donut").waitFor();
    await page.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name: "Bars" }).click();
    await card.locator(".barlist").waitFor();
  });

  await step("Show all: every roaster in the bars, the table and the donut's legend; kept after opening another page; Show fewer folds it", async () => {
    const roasters = Array.from({ length: 11 }, (_, i) => `Roastery ${String.fromCharCode(65 + i)}`);
    for (const roaster of roasters) await post("/api/inventory", { name: `${roaster} Lot`, roaster, amountG: 250 });
    await page.reload();
    await page.getByRole("combobox", { name: "Your coffee charts count" }).selectOption("all");
    const total = new Set((await get("/api/inventory")).map((b) => b.roaster?.trim().toLowerCase()).filter(Boolean)).size;
    const card = page.getByTestId("chart-coffee-roaster");
    const all = card.getByRole("button", { name: `Show all ${total}: Roasters` });
    await all.waitFor();
    assert.equal(await card.locator(".barlist > li").count(), 8);
    // The button is right under the rows; by keyboard the focus goes on to the first row it opened, where "Other" was, and nothing scrolls.
    const under = async (button, row) => { const a = await row.boundingBox(), b = await button.boundingBox(); return b.y - a.y - a.height; };
    const near = async (button, row) => { const d = await under(button, row); assert.ok(d >= 0 && d < 40, `the button is ${d}px under the last row`); };
    await all.scrollIntoViewIfNeeded();
    await near(all, card.locator(".barlist > li").last());
    const heading = card.locator("header"), y0 = (await heading.boundingBox()).y;
    await all.press("Enter");
    const fewer0 = card.getByRole("button", { name: "Show fewer: Roasters" });
    await near(fewer0, card.locator(".barlist > li").last());
    assert.ok(Math.abs((await heading.boundingBox()).y - y0) < 2, "the rows open without scrolling");
    assert.ok(await card.locator(".barlist > li").nth(7).evaluate((e) => e.contains(document.activeElement)), "focus is on the first new row");
    assert.equal(await card.locator(".barlist > li").count(), total, "a bar per roaster");
    assert.equal(await card.getByText(/^Other \(/).count(), 0);
    await card.getByRole("button", { name: "Table" }).click();
    assert.equal(await card.locator("tbody tr").count(), total, "the table follows");
    await card.getByRole("button", { name: "Chart", exact: true }).click();
    await page.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name: "Donut" }).click();
    assert.equal(await card.locator(".donut-slice").count(), total, "a slice per roaster");
    // Each slice starts a small gap after the one before it ends, all the way round.
    const ends = await card.locator(".donut-slice").evaluateAll((els) => els.map((e) => e.getAttribute("d").match(/^M (\S+ \S+) A \S+ \S+ \S+ \S+ \S+ (\S+ \S+) L/).slice(1)));
    const xy = (p) => p.split(" ").map(Number);
    ends.forEach(([start], i) => { const [a, b] = [xy(start), xy(ends.at(i - 1)[1])]; const gap = Math.hypot(a[0] - b[0], a[1] - b[1]);
      assert.ok(gap > 0 && gap < 2.1, `slice ${i + 1} starts right after the last one: ${gap}`); });
    assert.equal(new Set(await card.locator(".donut-slice").evaluateAll((s) => s.map((x) => getComputedStyle(x).fill))).size, total, "each its own colour");
    assert.equal(await card.locator(".donut-legend li").count(), total);
    assert.equal(await card.getByText(/^Other \(/).count(), 0);
    const shares = await card.locator(".donut-legend li").evaluateAll((ls) => ls.map((l) => [l.querySelector(".donut-fig").textContent, l.querySelector(".donut-pct").textContent]));
    assert.equal(new Set(shares.map((x) => x.join())).size, new Set(shares.map((x) => x[0])).size, "the same number of bags has the same share");
    assert.equal(await card.locator("svg [tabindex]").count(), 0, "one keyboard stop per roaster: its legend row");
    const row = card.locator(".donut-legend [role=button]").last();
    const name = await row.locator(".donut-name").innerText();
    await row.click();
    await page.getByRole("dialog").getByRole("heading", { name: new RegExp(`^Roasters: ${name}`) }).waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Back" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    if (process.env.SHOT) {
      const size = page.viewportSize();
      await page.setViewportSize({ width: size.width, height: 1400 });
      await page.mouse.move(0, 0); await page.evaluate(() => document.activeElement?.blur());
      for (const theme of ["dark", "light"]) {
        await page.evaluate((t) => localStorage.setItem("brewlab.theme", JSON.stringify(t)), theme);
        await page.reload();
        await all.click();
        await page.evaluate(() => document.activeElement?.blur());
        await card.screenshot({ path: `${process.env.SHOT}-donut-${theme}.png` });
      }
      await page.evaluate(() => localStorage.removeItem("brewlab.theme"));
      await page.setViewportSize(size);
      await page.reload();
      await card.locator(".donut").waitFor();
      await all.click();
    }
    await page.evaluate(() => { location.hash = "#/brew/stash"; });
    await page.getByTestId("insights-tabs").waitFor({ state: "detached" });
    await page.goBack();
    await card.getByRole("button", { name: "Show fewer: Roasters" }).waitFor();
    await page.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name: "Bars" }).click();
    if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}-bars.png` });
    const fewer = card.getByRole("button", { name: "Show fewer: Roasters" });
    await fewer.click();
    await all.waitFor();
    assert.equal(await card.locator(".barlist > li").count(), 8);
    const box = await all.boundingBox(), view = await page.locator("main").boundingBox();
    assert.ok(box.y >= view.y && box.y + box.height <= view.y + view.height, "the button is still on screen");
    await page.getByRole("combobox", { name: "Your coffee charts count" }).selectOption("brewed");
  });

  await step("a long donut: the ring stays by its header, colours start over past 24, and Back from a slice doesn't jump down the list", async () => {
    for (let i = 0; i < 20; i++) await post("/api/inventory", { name: `Long list ${i}`, roaster: `Long list roaster ${i}`, origin: `Example Place ${i % 10}`, amountG: 250, finishedDate: "2026-12-01" });
    const size = page.viewportSize();
    await page.setViewportSize({ width: 890, height: 626 }); // wide enough for the ring beside its list
    await page.reload();
    await page.getByRole("combobox", { name: "Your coffee charts count" }).selectOption("all");
    await page.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name: "Donut" }).click();
    const card = page.getByTestId("chart-coffee-roaster");
    await card.getByRole("button", { name: /^Show all/ }).click();
    const n = await card.locator(".donut-slice").count();
    assert.ok(n > 24, `${n} roasters`);
    const fills = await card.locator(".donut-slice").evaluateAll((s) => s.map((x) => getComputedStyle(x).fill));
    assert.equal(new Set(fills).size, 24);
    assert.equal(fills[24], fills[7], "the added colours start over");
    fills.forEach((f, i) => assert.notEqual(f, fills.at(i - 1), "never beside itself"));
    const gap = (await card.locator(".donut").boundingBox()).y - (await card.locator("header").boundingBox()).y;
    assert.ok(gap < 120, `the ring starts ${gap}px below the header`);
    // The card beside it stretches to the same height; its own Show all stays under its rows. Folding the long one brings its button back into view.
    const beside = page.getByTestId("chart-coffee-origin");
    const fold = beside.locator(".show-all");
    const [mine, its] = [await card.boundingBox(), await beside.boundingBox()];
    assert.ok(Math.abs(mine.y - its.y) < 2 && Math.abs(mine.height - its.height) < 2, "side by side, the same height");
    // Under the last thing in the chart (a donut of blends ends with a note), not at the bottom of the stretched card.
    const end = await beside.locator(".insight-body").evaluate((e) => Math.max(...[...e.querySelectorAll("*")].map((x) => x.getBoundingClientRect().bottom)));
    const its2 = await fold.boundingBox();
    assert.ok(its2.y - end >= 0 && its2.y - end < 24, `its Show all isn't pushed down: ${its2.y - end}px`);
    assert.ok(its.y + its.height - its2.y - its2.height > 200, "the room is under it");
    if (process.env.SHOT) await page.locator("main").screenshot({ path: `${process.env.SHOT}-pair.png` });
    await card.getByRole("button", { name: /^Show fewer/ }).click();
    const back = await card.locator(".show-all").boundingBox(), main = await page.locator("main").boundingBox();
    assert.ok(back.y >= main.y && back.y + back.height <= main.y + main.height, "folded: the button is on screen");
    await card.getByRole("button", { name: /^Show all/ }).click();
    await page.setViewportSize({ width: 313, height: 890 });
    await card.locator("header").evaluate((e) => e.scrollIntoView({ block: "start" }));
    const at = await card.locator(".donut-slice").last().evaluate((e) => {
      const b = e.getBoundingClientRect();
      const hits = []; // the middle one: at a corner, rounding can land in the gap beside it
      for (let x = b.left; x <= b.right; x++) for (let y = b.top; y <= b.bottom; y++) if (document.elementFromPoint(x, y) === e) hits.push({ x, y });
      return hits[hits.length >> 1];
    });
    await page.touchscreen.tap(at.x, at.y);
    await page.getByTestId("insights-drill").waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Back" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    const seen = await page.evaluate(() => { const b = document.activeElement.getBoundingClientRect(); return { on: document.activeElement.getAttribute("class"), ok: b.bottom > 0 && b.top < innerHeight }; });
    assert.ok(seen.ok && seen.on, `focus is on something in view: ${JSON.stringify(seen)}`);
    await page.setViewportSize(size);
    await page.getByRole("combobox", { name: "Your coffee charts count" }).selectOption("brewed");
    await page.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name: "Bars" }).click();
  });

  await step("What you rate highest past 12: its pickers, Show all and Table all fit the narrowest screen", async () => {
    const recipe = await post("/api/recipes", { name: "A second recipe with quite a long name for a picker", brewerId: tmpl.brewerId, method: tmpl.method, doseG: 15, waterG: 250, steps: [] });
    for (let i = 0; i < 14; i++) {
      const bag = await post("/api/inventory", { name: `Origin lot ${i}`, roaster: "Example Roasters", origin: `Example Origin ${i}`, amountG: 250, finishedDate: "2026-12-01" });
      await post("/api/brews", { recipeId: i % 2 ? recipe.id : tmpl.recipeId, inventoryId: bag.id, doseG: 15, waterG: 250, rating: 3 + (i % 4) / 2, brewedAt: new Date().toISOString() });
    }
    const size = page.viewportSize();
    await page.setViewportSize({ width: 313, height: 890 });
    await page.reload();
    const card = page.getByTestId("chart-best");
    await card.getByTestId("best-recipe").waitFor();
    assert.equal(await card.locator(".drivers > li").count(), 12);
    const fits = async () => {
      const edge = await page.evaluate(() => document.documentElement.clientWidth);
      for (const el of await card.locator("header button, select, .show-all").all()) { const b = await el.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= edge, `${await el.innerText()}: ${b.x}–${b.x + b.width} of ${edge}`); }
    };
    await fits();
    await card.getByRole("button", { name: /^Show all/ }).click();
    assert.ok(await card.locator(".drivers > li").count() >= 14);
    await fits();
    await card.getByRole("button", { name: "Table" }).click();
    assert.equal(await card.locator("tbody tr").count() >= 14, true);
    await fits();
    await page.setViewportSize(size);
  });

  await step("Setup by grams, Show all: a tiny group's slice is still painted, and shows as <1%", async () => {
    for (let i = 0; i < 10; i++) await post("/api/brews", { recipeName: `Skewed ${i}`, brewerId: tmpl.brewerId, method: tmpl.method, doseG: i ? (i === 9 ? 0.1 : 15) : 500, waterG: 250, brewedAt: new Date().toISOString() });
    await tab("Setup");
    await page.reload();
    await page.getByRole("group", { name: "What you brew with by" }).getByRole("button", { name: "Coffee brewed" }).click();
    await page.getByRole("group", { name: "What you brew with as" }).getByRole("button", { name: "Donut" }).click();
    const card = page.getByTestId("chart-recipes");
    await card.getByRole("button", { name: /^Show all/ }).click();
    const last = card.locator(".donut-legend li").last();
    assert.match(await last.innerText(), /Skewed 9\s+0\.1\s*g\s+<1%/);
    const hit = await card.locator(".donut-slice").last().evaluate((e) => {
      e.scrollIntoView({ block: "center" });
      const b = e.getBoundingClientRect();
      for (let x = b.left; x <= b.right; x += 0.25) for (let y = b.top; y <= b.bottom; y += 1) if (document.elementFromPoint(x, y) === e) return true;
      return false;
    });
    assert.ok(hit, "the smallest slice can be seen and tapped");
    await page.getByRole("group", { name: "What you brew with by" }).getByRole("button", { name: "Brews" }).click();
    await page.getByRole("group", { name: "What you brew with as" }).getByRole("button", { name: "Bars" }).click();
  });

  await step("Setup: its own Bars / Donut switch", async () => {
    await tab("Setup");
    await page.getByRole("group", { name: "What you brew with as" }).getByRole("button", { name: "Donut" }).click();
    await page.getByTestId("chart-brewers").locator(".donut").waitFor();
    await page.getByRole("group", { name: "What you brew with as" }).getByRole("button", { name: "Bars" }).click();
  });

  await step("Coffee: Bags in your stash lists the open and unopened bags, columns can be picked (remembered), headings sort", async () => {
    await tab("Coffee");
    const t = page.getByTestId("stash-table");
    await t.waitFor();
    const want = (await get("/api/inventory")).filter((b) => b.status !== "finished");
    assert.equal(await t.locator("tbody tr").count(), want.length);
    assert.deepEqual(await t.locator("thead th").allInnerTexts(), ["Coffee", "Roaster", "Roast", "Status", "Left (g)"]);
    await t.locator("summary").click();
    await t.getByRole("group", { name: "Columns to show" }).getByLabel("Price", { exact: true }).check();
    await t.getByRole("group", { name: "Columns to show" }).getByLabel("Roast", { exact: true }).uncheck();
    await page.reload();
    await t.waitFor();
    const heads = await t.locator("thead th").allInnerTexts();
    assert.ok(heads.includes("Price") && !heads.includes("Roast"), `picked columns kept after a reload: ${heads}`);
    await t.getByRole("button", { name: "Price", exact: true }).click(); // numbers sort highest first
    const prices = (await t.locator("tbody tr td:nth-child(" + (heads.indexOf("Price") + 1) + ")").allInnerTexts()).filter((x) => x !== "—").map((x) => Number(x.replace("$", "")));
    assert.deepEqual(prices, [...prices].sort((a, b) => b - a), `sorted by price: ${prices}`);
    assert.equal(await t.locator('th[aria-sort="descending"]').count(), 1);
    // Filters: a roaster picked from the column's values, then Price at least the median; Clear filters brings every bag back.
    const roaster = want.find((b) => b.roaster)?.roaster;
    await t.getByRole("button", { name: "Filter Roaster" }).click();
    await t.getByTestId("stash-filter").getByRole("group", { name: "Roaster values" }).getByRole("checkbox", { name: new RegExp(`^${roaster.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\d+$`) }).check();
    const mineN = want.filter((b) => b.roaster === roaster).length;
    assert.equal(await t.locator("tbody tr").count(), mineN, `only ${roaster}'s bags`);
    assert.match(await t.getByTestId("stash-count").innerText(), new RegExp(`${mineN} of ${want.length} bags`));
    await t.getByRole("button", { name: "Filter Price", exact: true }).click();
    const ps = want.filter((b) => b.roaster === roaster && b.price != null).map((b) => b.price).sort((a, b) => a - b);
    const floor = ps[Math.floor(ps.length / 2)];
    await t.getByLabel("Price: at least").fill(String(floor));
    assert.equal(await t.locator("tbody tr").count(), ps.filter((p) => p >= floor).length || 1, "price at least the median (or the no-match row)");
    await page.reload();
    await t.waitFor();
    assert.match(await t.getByTestId("stash-count").innerText(), / of /, "filters kept after a reload");
    await t.getByRole("button", { name: "Clear filters" }).click();
    assert.equal(await t.locator("tbody tr").count(), want.length, "Clear filters shows every bag");
    await t.locator("summary").click();
    await t.getByRole("button", { name: "Reset columns" }).click();
    assert.deepEqual(await t.locator("thead th").allInnerTexts(), ["Coffee", "Roaster", "Roast", "Status", "Left (g)"]);
  });

  await step("Coffee: Bags in your stash can include archived bags (remembered), and Freshness is the Stash's bar", async () => {
    const t = page.getByTestId("stash-table");
    // Archive one bag for this step (put back at the end).
    const before = (await get("/api/inventory")).filter((b) => b.status !== "finished");
    const archive = before.at(-1);
    await fetch(`${base}/api/inventory/${archive.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ finishedDate: new Date().toLocaleDateString("en-CA") }) });
    await page.reload();
    await t.waitFor();
    const all = await get("/api/inventory"), open = all.filter((b) => b.status !== "finished");
    assert.equal(open.length, before.length - 1, "one bag archived for the test");
    await t.getByTestId("stash-archived").check();
    assert.equal(await t.locator("tbody tr").count(), all.length, "archived bags join the table");
    assert.match(await t.getByTestId("stash-count").innerText(), /including archived/);
    await t.locator("summary").click();
    await t.getByRole("group", { name: "Columns to show" }).getByLabel("Freshness", { exact: true }).check();
    await t.locator("summary").click();
    await page.reload();
    await t.waitFor();
    assert.ok(await t.getByTestId("stash-archived").isChecked(), "kept after a reload");
    const finishedRow = t.locator("tbody tr", { hasText: "Finished" }).first();
    await finishedRow.waitFor();
    assert.equal(await finishedRow.getByTestId("bag-fresh").count(), 0, "a finished bag has no freshness bar");
    const bars = await t.getByTestId("bag-fresh").count();
    const expected = open.filter((b) => b.roastDate && !(b.frozenPeriods ?? []).some((p) => !p.to)).length;
    assert.ok(bars > 0 && bars <= expected, `freshness bars for the bags in the stash with a roast date (${bars} of at most ${expected})`);
    const states = t.getByTestId("bag-fresh").getByText(/^Day \d+ · /);
    await states.first().waitFor();
    // Sorting Freshness follows the bar: resting, peak window, past peak, by day within each (not alphabetical).
    await t.getByRole("button", { name: "Freshness", exact: true }).click();
    const stage = { resting: 0, "peak window": 1, "past peak": 2 };
    const keys = (await states.allInnerTexts()).map((x) => { const m = /^Day (\d+) · (resting|peak window|past peak)/.exec(x); return stage[m[2]] * 100000 + Number(m[1]); });
    assert.deepEqual(keys, [...keys].sort((a, b) => a - b), `freshness in bar order: ${keys}`);
    await t.getByTestId("stash-archived").uncheck();
    assert.equal(await t.locator("tbody tr").count(), open.length);
    await t.locator("summary").click();
    await t.getByRole("button", { name: "Reset columns" }).click();
    await fetch(`${base}/api/inventory/${archive.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ finishedDate: null }) });
  });
  assert.deepEqual(errors, []);
  console.log(`taste insights: ${passed} passed`);
} catch (e) {
  console.error(`✗ after ${passed} passed:`, e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
