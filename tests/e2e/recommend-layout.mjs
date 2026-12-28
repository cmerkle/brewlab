// Run against a disposable instance with demo data.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3177";
const gear = await (await fetch(`${base}/api/gear`)).json();
const brewer = gear.find((g) => g.type === "brewer"), grinder = gear.find((g) => g.type === "grinder");
const browser = await chromium.launch();
try {
  for (const width of [375, 768, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.route("**/api/ai", (route) => route.fulfill({ json: { enabled: true, using: "household", researchSupported: false } })); // the button needs an AI provider
    await page.route("**/api/inventory/*/recommend-brew", async (route) => {
      const id = Number(route.request().url().match(/inventory\/(\d+)/)[1]);
      await route.fulfill({ json: { name: "Layout recipe", brewerId: brewer.id, brewerName: brewer.name, grinderId: grinder.id, grinderName: grinder.name, method: "pourover", coffee: "Coffee", doseG: 18, waterG: 300, tempC: 94, grindSetting: 5, steps: [{ label: "Pour", detail: "Pour gently", atSec: 0, targetWaterG: 300 }], inventoryId: id, notes: "" } });
    });
    await page.goto(`${base}/#/brew/stash`);
    await page.getByRole("button", { name: /^More actions for/ }).first().click(); await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
    await page.getByRole("button", { name: "Brew now" }).waitFor();
    const bounds = await page.evaluate(() => Object.fromEntries(["re-brewer", "re-method", "re-dose", "re-water", "re-ratio", "re-grinder", "re-grind"].map((id) => { const el = document.getElementById(id), box = el.closest(".grind-input") ?? el, r = box.getBoundingClientRect(); return [id, { x: r.x, y: r.y, w: r.width, end: r.right - (box.tagName === "INPUT" ? parseFloat(getComputedStyle(el).paddingRight) : box !== el ? 8 : 0) }]; })));
    // Grouped form: coffee / water / ratio side by side at every width (water a little wider for its g/oz switch); pickers and the grind are rows
    // with their values lined up on the right (a number's box, and the grind's + button, reach 8px further, like every box in a group).
    for (const [a, b] of [["re-dose", "re-water"], ["re-water", "re-ratio"]]) {
      assert.ok(Math.abs(bounds[a].y - bounds[b].y) < 2, `${width}: ${a} and ${b} are not side by side`);
    }
    for (const [a, b] of [["re-brewer", "re-method"], ["re-grinder", "re-grind"]]) {
      assert.ok(bounds[b].y > bounds[a].y, `${width}: ${a} and ${b} should be rows, one under the other`);
      assert.ok(Math.abs(bounds[a].end - bounds[b].end) < 5, `${width}: ${a} and ${b} don't end at the same right edge`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: horizontal overflow`);
    await page.close();
  }
  console.log("Recommendation fields: coffee/water/ratio side by side, pickers as rows lined up on the right, no overflow, at every width.");
} finally { await browser.close(); }
