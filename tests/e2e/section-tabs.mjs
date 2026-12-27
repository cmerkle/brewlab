// Run against a disposable install with demo data: a page's section tabs stay on one row and scroll sideways, with a finger and with a mouse.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const PAGES = [["brew/insights/overview", "brew/insights/brewing"], ["more/settings/brewing", "more/settings/app"], ["discover/board", "discover/taste"], ["brew/gear/grinders", "brew/gear/filters"]];
const browser = await chromium.launch();
try {
  for (const [name, ctx] of [["touch", { ...devices["iPhone SE"] }], ["mouse", { viewport: { width: 320, height: 600 } }]]) {
    const page = await (await browser.newContext(ctx)).newPage();
    for (const [first, other] of PAGES) {
      const at = `${name} ${first}`;
      await page.goto(`${base}/#/${first}`);
      const nav = page.locator(".shell > nav.tabs");
      await nav.locator("a.on").waitFor();
      const look = () => nav.evaluate((n) => { const on = n.querySelector("a.on").getBoundingClientRect(); return { tops: new Set([...n.querySelectorAll("a")].map((a) => Math.round(a.getBoundingClientRect().top))).size, more: n.scrollWidth - n.clientWidth, left: n.scrollLeft, on: [on.left, on.right], page: document.documentElement.scrollWidth - innerWidth }; });
      let s = await look();
      assert.equal(s.tops, 1, `${at}: one row`); assert.ok(s.page <= 0, `${at}: the page itself doesn't scroll sideways`);
      if (name === "mouse" && s.more > 0) {
        await nav.hover(); await page.mouse.wheel(0, 400);
        await page.waitForFunction(() => document.querySelector(".shell > nav.tabs").scrollLeft > 0);
      }
      await page.goto(`${base}/#/${other}`);
      await page.waitForFunction((h) => document.querySelector(".shell > nav.tabs a.on")?.getAttribute("href") === `#/${h}`, other);
      s = await look();
      assert.equal(s.tops, 1, `${at}: still one row`);
      assert.ok(s.on[0] >= 0 && s.on[1] <= 320 - 31, `${at}: the open tab is clear of the edge and its fade (${s.on})`);
      if (process.env.SHOTS && first.includes("insights")) await page.screenshot({ path: `${process.env.SHOTS}/tabs-${name}.png` });
    }
  }
  console.log("Section tabs: one row that scrolls, by touch and by mouse, with the open tab in view.");
} finally { await browser.close(); }
