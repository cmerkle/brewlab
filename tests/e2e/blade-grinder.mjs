// A blade grinder, on a disposable install with demo data: adding one, its size and time in the recipe editor, Brew setup, the log and
// Log a brew, switching to and from a grinder with a dial, the last time's hint, the Grind guide and Dialing in, and burr grinders as before.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:3176";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const request = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${r.ok ? "" : await r.text()}`);
  return r.json();
};
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("dialog", (d) => d.accept());
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed++; console.log(`✓ ${what}`); };
const shot = async (name) => { if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
const fits = async (name) => {
  for (const [width, height] of [[466, 678], [678, 466], [626, 890], [890, 626], [375, 667]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    const wide = await page.evaluate(() => { const d = [...document.querySelectorAll("[role=dialog]")].at(-1) ?? document.querySelector("main"); return [d, ...d.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest(".sr-only")).map((e) => `${e.tagName}.${e.className}`); });
    assert.deepEqual(wide, [], `${name} is too wide at ${width}×${height}`);
    await shot(`${name}-${width}`);
  }
  await page.setViewportSize({ width: 466, height: 678 });
  ok(true, `${name} fits every screen size`);
};
const go = async (hash) => { await page.goto(`${base}/#/${hash}`); await page.reload(); };
// The last brew's setup would reopen after the reload.
const setup = async (id) => {
  await page.goto("about:blank"); await page.goto(`${base}/favicon.svg`).catch(() => {});
  await page.evaluate(() => localStorage.removeItem("brewlab.activeBrew"));
  await page.goto(`${base}/#/brew/recipes`);
  await page.getByTestId(`recipe-${id}`).getByTestId("recipe-brew").click(); await page.locator("#sd-bag").waitFor();
};
const saveBrew = async () => { await page.getByRole("button", { name: "Save brew" }).click(); await page.locator("#lg-water").waitFor({ state: "detached" }); return (await request("GET", "brews"))[0]; };
try {
  const gear = await request("GET", "gear"), burr = gear.find((g) => g.type === "grinder" && g.grindRanges?.methods?.pourover);
  const cone = await request("POST", "gear", { name: "Test cone", type: "brewer", category: "cone-dripper", defaultMethod: "pourover" });

  // Adding one: no dial, burrs or ranges are asked for.
  await go("brew/gear/grinders");
  await page.getByRole("button", { name: "Add gear" }).click(); await page.getByTestId("add-blank").click();
  await page.fill("#ge-name", "Test blade");
  ok(await page.getByTestId("range-table").count() === 1, "a grinder has ranges to fill in");
  await page.selectOption("#ge-cat", "blade-grinder");
  ok(await page.getByTestId("range-table").count() === 0 && await page.locator("#ge-units, #ge-burrs, #ge-contact").count() === 0 && await page.getByTestId("ge-blade").count() === 1, "a blade grinder has none, and says what it uses instead");
  await fits("blade-gear");
  await page.getByRole("dialog").getByRole("button", { name: /^(Save|Add)/ }).last().click(); await page.locator("#ge-name").waitFor({ state: "detached" });
  const blade = (await request("GET", "gear")).find((g) => g.name === "Test blade");
  ok(blade.category === "blade-grinder" && blade.grindRanges == null && !blade.units, "saved as one");
  ok(/Size and time/.test(await page.getByTestId(`gear-${blade.id}`).innerText()), "its card says it goes by size and time");

  // The recipe editor: switching a recipe's grinder to it and back.
  const recipe = await request("POST", "recipes", { name: "Blade test", brewerId: cone.id, method: "pourover", doseG: 18, waterG: 300, tempC: 93, grinderId: burr.id, grindSetting: 5, steps: [{ atSec: 0, label: "Pour", targetWaterG: 300, detail: "" }] });
  await go("brew/recipes");
  await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${recipe.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("#re-grinder").waitFor();
  await page.selectOption("#re-grinder", blade.id);
  ok(await page.locator("#re-grind").count() === 0 && await page.locator("#re-grind-size").inputValue() === "medium_fine" && await page.locator("#re-grind-time").inputValue() === "", "to a blade grinder: the usual size, and no made-up time");
  await page.selectOption("#re-grinder", burr.id);
  ok(await page.locator("#re-grind").inputValue() === "5" && await page.locator("#re-grind-size").count() === 0, "back again: the setting as it was");
  await page.selectOption("#re-grinder", blade.id);
  await page.locator("#re-grind-time").click(); await page.keyboard.type("12");
  await page.locator("#re-grind-time").scrollIntoViewIfNeeded();
  await fits("blade-recipe");
  await page.getByRole("button", { name: "Save recipe" }).click(); await page.locator("#re-grinder").waitFor({ state: "detached" });
  const saved = (await request("GET", "recipes")).find((r) => r.id === recipe.id);
  assert.deepEqual([saved.grindSetting, saved.grindSize, saved.grindTimeSec], [null, "medium_fine", 12]); ok(true, "the recipe keeps the size and time");
  ok(/Medium-fine/.test(await page.getByTestId(`recipe-${recipe.id}`).innerText()), "its card shows them");
  await shot("blade-recipe-card");

  // Brew setup.
  await setup(recipe.id);
  ok(await page.locator("#sd-grind").count() === 0 && await page.locator("#sd-grind-size").inputValue() === "medium_fine" && await page.locator("#sd-grind-time").inputValue() === "0:12", "Brew setup has the size and time in place of a setting");
  await page.fill("#sd-dose", "25"); await page.locator("#sd-dose").blur();
  ok(/12 s was for 18 g/.test(await page.getByTestId("sd-blade-dose").innerText()), "another dose: a note, not a worked-out time");
  await page.selectOption("#sd-grind-size", "coarse");
  ok(/usually needs/.test(await page.getByTestId("sd-blade-warning").innerText()), "a size that doesn't suit the brew says so");
  await page.locator("#sd-grind-size").scrollIntoViewIfNeeded();
  await fits("blade-setup");
  await page.fill("#sd-dose", "18"); await page.locator("#sd-dose").blur();
  await page.selectOption("#sd-grind-size", "medium"); await page.locator("#sd-grind-time").click(); await page.keyboard.type("15"); await page.locator("#sd-grind-time").blur();
  await page.reload(); await page.locator("#sd-grind-time").waitFor();
  ok(await page.locator("#sd-grind-time").inputValue() === "0:15" && await page.locator("#sd-grind-size").inputValue() === "medium", "a reload keeps what was set");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  ok(/Grind on Test blade for 15 seconds, to a medium grind/.test(await page.locator(".timer-summary").innerText()), "the timer says what to do");
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByRole("button", { name: "Log brew" }).click(); await page.locator("#lg-water").waitFor();
  ok(await page.locator("#lg-grind-time").inputValue() === "0:15" && await page.locator("#lg-grind").count() === 0, "the log has them too");
  await fits("blade-log");
  const brew = await saveBrew();
  assert.deepEqual([brew.grinderId, brew.grindSetting, brew.grindSize, brew.grindTimeSec, brew.preGround], [blade.id, null, "medium", 15, false]); ok(true, "the brew is saved with them");
  await request("PUT", `brews/${brew.id}`, { rating: 4 });

  // Next time: the last time is there to go by.
  await setup(recipe.id);
  ok(/Last time: 15 s for 18 g, medium, 4★/.test(await page.getByTestId("sd-blade-last").innerText()), "the last time is shown");
  await page.getByTestId("sd-blade-last").getByRole("button", { name: "Use 15 s" }).click();
  await page.waitForFunction(() => document.querySelector("#sd-grind-time").value === "0:15");
  ok(true, "and one tap uses it");
  // The other way: a dial grinder gets its range, and an empty setting.
  await page.selectOption("#sd-grinder", burr.id);
  ok(await page.locator("#sd-grind").inputValue() === "" && /blade grinder.*range for Pour-over/.test(await page.getByTestId("sd-grind").innerText()), "to a dial grinder: no setting made up, its range shown");

  // The log card and page, and Log a brew.
  await go(`brew/log/brew-${brew.id}`);
  await page.getByTestId("brew-facts").waitFor();
  ok(/Medium/.test(await page.getByTestId("brew-facts").innerText()) && /15 s/.test(await page.getByTestId("brew-facts").innerText()), "the brew page shows them");
  await shot("blade-brew-page");
  await go("brew/log");
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click(); await page.locator("#bl-grinder").waitFor();
  await page.selectOption("#bl-grinder", burr.id); await page.fill("#bl-grind", "7");
  await page.selectOption("#bl-grinder", blade.id);
  ok(await page.locator("#bl-grind").count() === 0 && await page.locator("#bl-grind-time").inputValue() === "", "Log a brew: size and time for it, and the other grinder's number doesn't carry over");
  await page.selectOption("#bl-recipe", String(recipe.id));
  await page.locator("#bl-grind-size").scrollIntoViewIfNeeded();
  await fits("blade-form");
  await page.selectOption("#bl-grinder", burr.id);
  ok(await page.locator("#bl-grind").inputValue() === "", "and back: an empty setting");

  // The Grind guide: sizes to look for; it's never something to convert to.
  await go("brew/guide");
  const card = page.getByTestId(`guide-${blade.id}`); await card.getByText(/Medium-fine/).first().waitFor();
  ok(/Medium-fine/.test(await card.innerText()), "the Grind guide lists the size for each method");
  ok(!(await page.locator("#cv-from").innerText()).includes("Test blade") && await page.locator(`[data-testid=converter-results] [data-grinder="${blade.id}"]`).count() === 0, "the converter leaves it out");
  await card.scrollIntoViewIfNeeded(); await fits("blade-guide");

  // Dialing in: cups by grind time.
  const bag = await request("POST", "inventory", { name: "Blade lot", amountG: 250, roastDate: "2026-11-20" });
  for (const [day, grindTimeSec, rating] of [["01", 9, 2.5], ["02", 12, 3.5], ["03", 15, 4.5], ["04", 15, 4]])
    await request("POST", "brews", { recipeId: recipe.id, brewerId: cone.id, method: "pourover", doseG: 18, waterG: 300, tempC: 93, grinderId: blade.id, grindSize: "medium", grindTimeSec, rating, inventoryId: bag.id, brewedAt: `2026-12-${day}T08:00:00.000Z` });
  await go(`brew/stash/bag-${bag.id}`);
  await page.getByRole("tab", { name: "Settings" }).or(page.getByRole("button", { name: "Settings", exact: true })).first().click();
  await page.getByText("Grind time").first().waitFor();
  ok(true, "Dialing in charts the grind time");
  await page.getByText("Grind time").first().scrollIntoViewIfNeeded(); await fits("blade-dialin");
  await go("brew/insights/brewing"); await page.getByTestId("taste-settings").waitFor();
  ok(await page.locator("main").count() === 1, "Insights opens with them");

  assert.deepEqual(errors, []);
  console.log(`\n${passed} checks passed`);
} catch (e) {
  await shot("blade-failed"); if (errors.length) console.log("page errors:", errors); throw e;
} finally {
  await browser.close();
}
