// Cards side by side: Gear's fill their row (their own height while one is open), and an Insights donut sits in the middle of a card
// stretched to its neighbour's height, except next to a card showing every row. Run on a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE, shots = process.env.SHOTS;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 930, height: 700 }, hasTouch: true, isMobile: true, baseURL: base });
const snap = (name) => shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null;
const post = async (path, data) => { const r = await page.request.post(`/api/${path}`, { data }); assert.ok(r.ok(), `${path}: ${await r.text()}`); return r.json(); };
const ok = (c, m) => { assert.ok(c, m); console.log("✓", m); };

const grinder = (await (await page.request.get("/api/gear")).json()).find((g) => g.type === "grinder").id;
for (let i = 0; i < 11; i++) {
  const name = i % 2 ? `Dripper ${i}` : `Riverbend Everyday Ceramic Dripper with a Long Name, size ${i}`;
  const g = await post("gear", { type: "brewer", name, brand: "Riverbend", category: "cone-dripper", defaultMethod: "pourover" });
  for (let n = 0; n <= 11 - i; n++) await post("brews", { method: "pourover", doseG: 15, waterG: 250, brewerId: g.id, grinderId: grinder });
}
try {
  await page.goto("/#/brew/gear");
  await page.getByText("Brewers", { exact: true }).first().click();
  await page.getByText("Dripper 1", { exact: true }).waitFor();
  const rows = () => page.locator(".gear-cards > .card:visible").evaluateAll((cs) => {
    const by = {};
    for (const c of cs) { const r = c.getBoundingClientRect(), e = c.querySelector(".small-btn").getBoundingClientRect(), t = c.querySelector("h3").getBoundingClientRect(); (by[Math.round(r.top)] ??= []).push([r.height, e.top, t.top].map(Math.round)); }
    return Object.values(by);
  });
  let r = await rows();
  ok(r.some((x) => x.length > 1) && new Set(r.flat().map((x) => x[0])).size > 1, "two columns, with short and tall cards");
  ok(r.every((x) => x.every((c) => c.every((v, i) => Math.abs(v - x[0][i]) <= 1))), "cards in a row are the same height, their names and buttons level");
  await snap("gear");
  await page.getByTestId("gear-toggle").first().click();
  r = await rows();
  ok(r[0][0][0] > r[0][1][0] + 40, "an open card doesn't leave a tall empty one beside it");
  await snap("gear-open");

  // Recipes are one column on a touch screen: opening one leaves every card as wide as it was.
  for (const width of [390, 930]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/#/brew/recipes");
    await page.getByTestId("recipe-toggle").first().waitFor();
    const widths = () => page.locator(".recipe-rows > .card:visible").evaluateAll((l) => [...new Set(l.map((c) => Math.round(c.getBoundingClientRect().width)))]);
    const closed = await widths(), n = await page.getByTestId("recipe-toggle").count();
    for (let i = 0; i < n; i++) {
      await page.getByTestId("recipe-toggle").nth(i).click();
      assert.deepEqual(await widths(), closed, `recipe ${i + 1} open at ${width}px`);
      if (!i) await snap(`recipe-open-${width}`);
      await page.getByTestId("recipe-toggle").nth(i).click();
    }
    ok(closed.length === 1, `${n} recipes keep their width when opened (${closed[0]}px of ${width})`);
  }
  // One card open at a time; the one tapped stays put when a tall one above it closes.
  for (const [hash, id, list] of [["brew/recipes", "recipe-toggle", ".recipe-rows"], ["brew/gear/brewers", "gear-toggle", ".gear-cards"]]) {
    for (const width of [390, 930]) {
      await page.setViewportSize({ width, height: 700 });
      await page.goto("/#/more"); await page.goto(`/#/${hash}`);
      const toggles = page.getByTestId(id), opened = page.locator(`${list} > .card.open`);
      await toggles.first().waitFor();
      const n = await toggles.count(), last = toggles.nth(n - 1);
      await toggles.nth(n - 2).click();
      await last.evaluate((b) => b.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(150);
      const top = () => last.evaluate((b) => b.closest(".card").getBoundingClientRect().top);
      const scroll = () => page.evaluate(() => document.querySelector("main").scrollTop);
      const before = await top(), room = await scroll();
      const tall = await opened.evaluate((c) => c.getBoundingClientRect().height);
      await last.click(); await page.waitForTimeout(150);
      const after = await top();
      assert.equal(await opened.count(), 1);
      assert.equal(await last.getAttribute("aria-expanded"), "true");
      console.log(`  ${hash} ${width}: ${Math.round(before)} -> ${Math.round(after)}, scroll ${Math.round(room)} -> ${Math.round(await scroll())}, closed card was ${Math.round(tall)}`);
      assert.ok(Math.abs(after - before) <= 1 || await scroll() === 0, "the tapped card stays where it was");
      await last.click();
      assert.equal(await opened.count(), 0, "a tap on the open one closes it");
    }
  }
  ok(true, "one card open at a time, and the tapped one keeps its place");
  await page.setViewportSize({ width: 930, height: 700 });

  await page.goto("/#/brew/insights/setup");
  await page.getByRole("button", { name: "Donut", exact: true }).click();
  const card = (title) => page.locator(".insight-card", { has: page.getByRole("heading", { name: title, exact: true }) });
  const gaps = (title) => card(title).evaluate((c) => { const h = c.querySelector("header").getBoundingClientRect(), d = c.querySelector(".donut-wrap").getBoundingClientRect(), b = (c.querySelector(".show-all") ?? c.querySelector(".donut-wrap")).getBoundingClientRect(), r = c.getBoundingClientRect(), pad = parseFloat(getComputedStyle(c).paddingBottom); return [d.top - h.bottom, r.bottom - pad - b.bottom]; });
  await card("Grinders").locator(".donut").waitFor();
  let [top, bottom] = await gaps("Grinders");
  ok(top > 30 && Math.abs(top - bottom) < 20, `the short card's donut is in the middle (${Math.round(top)} above, ${Math.round(bottom)} below)`);
  await card("Grinders").scrollIntoViewIfNeeded(); await snap("donut");
  await card("Brewers").locator(".show-all").click();
  [top, bottom] = await gaps("Grinders");
  ok(top < 30, "next to a card showing every row it stays at the top");
  await snap("donut-all");
  await page.setViewportSize({ width: 390, height: 844 });
  [top, bottom] = await gaps("Grinders");
  ok(top < 30 && bottom < 20, "one column: no gaps");
} finally { await browser.close(); }
