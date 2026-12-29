// ⋯ menus stay on screen sideways (an opened recipe's ⋯ sits near the left edge) and an open menu is above every other
// card's ⋯ (each lifted ⋯ is its own layer). Run against a disposable install with demo data: BASE=… node menus.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
let n = 0;
try {
  for (const [name, ctx] of [["iPhone SE", devices["iPhone SE"]], ["Duo outer", { viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true }]]) {
    const page = await (await browser.newContext(ctx)).newPage();
    await page.goto(`${base}/#/brew/recipes`);
    await page.getByTestId("recipe-toggle").first().click();
    await page.locator(".recipe-rows .menu > button").first().click();
    const pop = page.locator(".menu-pop");
    await pop.waitFor();
    await page.waitForTimeout(300);
    const r = await pop.boundingBox();
    const vw = await page.evaluate(() => document.documentElement.clientWidth);
    assert.ok(r.x >= 0 && r.x + r.width <= vw, `${name}: an opened recipe's menu stays on screen (${Math.round(r.x)}…${Math.round(r.x + r.width)} of ${vw})`);
    n++;
    await page.keyboard.press("Escape");
    // The Stash: open the first bag's ⋯; where another card's ⋯ lies under the menu, the menu is what's on top.
    await page.goto(`${base}/#/brew/stash`);
    const menus = page.locator(".card.bag > header .menu > button");
    await menus.first().waitFor();
    await menus.first().click();
    await pop.waitFor();
    await page.waitForTimeout(300);
    const box = await pop.boundingBox();
    const covered = [];
    for (const b of await menus.all()) {
      const bb = await b.boundingBox();
      if (!bb) continue;
      const x = bb.x + bb.width / 2, y = bb.y + bb.height / 2;
      if (x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height) covered.push([x, y]);
    }
    for (const [x, y] of covered)
      assert.ok(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".menu-pop"), [x, y]), `${name}: another card's ⋯ shows through the open menu at ${Math.round(x)},${Math.round(y)}`);
    const main = await page.locator("main").boundingBox();
    assert.ok(box.y >= main.y && box.y + box.height <= main.y + main.height + 1, `${name}: a long menu stays between the title bar and the tab bar (${Math.round(box.y)}…${Math.round(box.y + box.height)} of ${Math.round(main.y)}…${Math.round(main.y + main.height)})`);
    // One taller than the view ends partway down a row, never neatly between two.
    const cut = await pop.evaluate((el) => {
      const end = el.getBoundingClientRect().bottom, more = el.scrollHeight > el.clientHeight + 2;
      return { more, row: [...el.querySelectorAll("button")].some((b) => { const r = b.getBoundingClientRect(); return r.top + 12 < end && r.bottom - 12 > end; }) };
    });
    assert.ok(!cut.more || cut.row, `${name}: a menu that scrolls shows part of the next row`);
    if (name === "iPhone SE") assert.ok(cut.more, "the longest menu scrolls on an iPhone SE");
    console.log(`  ${name}: ${covered.length} other ⋯ under the open menu, all covered`);
    n++;
  }
  console.log(`menus: ${n} passed`);
} finally { await browser.close(); }
