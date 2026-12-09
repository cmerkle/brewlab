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
    const bounds = await page.evaluate(() => Object.fromEntries(["re-brewer", "re-method", "re-dose", "re-water", "re-ratio", "re-grinder", "re-grind"].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return [id, { x: r.x, y: r.y, w: r.width }]; })));
    const pairs = [["re-brewer", "re-method"], ["re-dose", "re-water"], ["re-water", "re-ratio"], ["re-grinder", "re-grind"]];
    for (const [a, b] of pairs) {
      if (width >= 560) { assert.ok(Math.abs(bounds[a].y - bounds[b].y) < 2, `${width}: ${a} and ${b} are not aligned`); assert.ok(Math.abs(bounds[a].w - bounds[b].w) < 2, `${width}: ${a} and ${b} differ in width`); }
      else assert.ok(bounds[b].y > bounds[a].y, `${width}: ${a} and ${b} should stack`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: horizontal overflow`);
    await page.close();
  }
  console.log("Recommendation fields align on wide screens and stack without overflow on mobile.");
} finally { await browser.close(); }
