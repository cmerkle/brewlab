// Coffee bought ground, on a disposable install with demo data: the bag's switch and size, Brew setup and the log without a grinder,
// the warning for a size that doesn't suit, the Aiden and a drip machine, Log a brew, the recipe editor, and whole beans as before.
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
/** Beans says Pre-ground in that form. */
const onGround = (form) => page.locator(`[data-testid="${form}-pre-ground"][aria-pressed="true"]`).or(page.getByTestId(`${form}-beans`).filter({ hasText: "Pre-ground" })).waitFor();
const saveBrew = async () => { await page.getByRole("button", { name: "Save brew" }).click(); await page.locator("#lg-water").waitFor({ state: "detached" }); return (await request("GET", "brews"))[0]; };
try {
  const gear = await request("GET", "gear"), grinder = gear.find((g) => g.type === "grinder");
  const cone = await request("POST", "gear", { name: "Test cone", type: "brewer", defaultMethod: "pourover" });
  const recipe = await request("POST", "recipes", { name: "Ground test", brewerId: cone.id, method: "pourover", doseG: 18, waterG: 300, tempC: 93, grinderId: grinder.id, grindSetting: 5, steps: [{ atSec: 0, label: "Pour", targetWaterG: 300 }] });
  const beans = await request("POST", "inventory", { name: "Bean lot", amountG: 250 });

  // The bag.
  await go("brew/stash");
  await page.getByRole("button", { name: "Add a bag" }).click(); await page.getByTestId("add-new").click();
  await page.fill("#bf-name", "Ground lot");
  ok(await page.getByTestId("bf-whole-bean").getAttribute("aria-pressed") === "true" && await page.locator("#bf-grind-size").count() === 0, "a new bag is whole beans, with no size asked");
  await page.getByTestId("bf-pre-ground").click();
  await page.selectOption("#bf-grind-size", "fine");
  await page.getByTestId("bf-pre-ground").scrollIntoViewIfNeeded();
  await fits("ground-bag");
  await page.fill("#bf-amount", "250");
  await page.getByRole("button", { name: "Save bag" }).click(); await page.locator("#bf-name").waitFor({ state: "detached" });
  const bag = (await request("GET", "inventory")).find((b) => b.name === "Ground lot");
  ok(bag.preGround && bag.grindSize === "fine", "saved with its size");
  ok(/Pre-ground, fine/i.test(await page.getByTestId(`bag-${bag.id}`).innerText()), "its card says so");
  await page.getByTestId(`bag-${bag.id}`).getByRole("button", { name: "Brew", exact: true }).click();
  ok(await page.getByTestId("recipe-unsuited").count() > 0, "the recipe picker marks recipes its grind doesn't suit");
  await shot("ground-picker");

  // Brew setup: no grinder, a warning; whole beans bring the grinder back as it was.
  await setup(recipe.id);
  await page.fill("#sd-grind", "7");
  await page.selectOption("#sd-bag", String(bag.id));
  await onGround("sd");
  ok(/Pre-ground, fine/.test(await page.getByTestId("sd-beans").innerText()) && await page.locator("#sd-grind, #sd-grinder").count() === 0, "a pre-ground bag: no grinder or setting");
  ok(/Pour-over usually needs medium-fine/.test(await page.getByTestId("sd-ground-warning").innerText()), "and a warning that fine doesn't suit a pour-over");
  await page.getByTestId("sd-beans").scrollIntoViewIfNeeded();
  await fits("ground-setup");
  await page.selectOption("#sd-bag", String(beans.id));
  ok(await page.inputValue("#sd-grind") === "7", "back on whole beans, the typed setting is still there");
  await page.selectOption("#sd-bag", String(bag.id));
  await page.reload(); await onGround("sd");
  ok(true, "a reload keeps it");
  ok(await page.getByTestId("sd-pre-ground").count() === 0, "the bag says it: nothing to switch in Brew setup");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByRole("button", { name: "Start timer" }).click();
  ok(/Pre-ground, fine/.test(await page.locator(".timer-summary").innerText()), "the timer says how it's ground");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.locator("#lg-water").waitFor();
  await onGround("lg");
  ok(await page.locator("#lg-grind, #lg-grinder").count() === 0, "the log asks for no grinder or grind setting");
  await page.getByTestId("lg-beans").scrollIntoViewIfNeeded(); await fits("ground-save");
  const brew = await saveBrew();
  ok(brew.preGround && brew.grindSize === "fine" && brew.grinderId === null && brew.grindSetting === null, "the brew records pre-ground, not a grinder");
  ok((await request("GET", "recipes")).find((r) => r.id === recipe.id).grindSetting === 5, "the recipe is unchanged");

  // Its page, and editing it.
  await go(`brew/log/brew-${brew.id}`);
  await page.getByText("Pre-ground").first().waitFor();
  await fits("ground-brew-page");
  await go("brew/log");
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.locator("#bl-date").waitFor();
  ok(await page.getByTestId("bl-whole-bean").count() === 1, "Log a brew asks when there's no bag");
  await page.selectOption("#bl-recipe", String(recipe.id));
  await page.getByTestId("bl-pre-ground").click(); await page.selectOption("#bl-grind-size", "medium");
  ok(await page.locator("#bl-grinder").count() === 0 && await page.locator("#bl-waterrec").count() >= 0, "pre-ground: no grinder there either");
  await page.getByTestId("bl-pre-ground").scrollIntoViewIfNeeded(); await fits("ground-log");
  await page.getByRole("button", { name: "Save brew" }).click(); await page.locator("#bl-date").waitFor({ state: "detached" });
  const loose = (await request("GET", "brews")).find((b) => b.preGround && b.id !== brew.id);
  ok(loose?.grindSize === "medium" && loose.grinderId === null, "saved without a bag");

  // The recipe editor with it linked keeps the recipe's grind.
  await request("PUT", `recipes/${recipe.id}`, { ...recipe, inventoryId: bag.id });
  await go("brew/recipes");
  await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${recipe.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  await onGround("re");
  ok(await page.getByTestId("re-ground-kept").count() === 1, "it says the recipe keeps its grind");
  ok(await page.locator("#re-grind").count() === 0, "the recipe editor hides the grinder for its pre-ground coffee");
  await page.getByTestId("re-beans").scrollIntoViewIfNeeded(); await fits("ground-recipe");
  await page.getByRole("button", { name: "Save recipe" }).click(); await page.locator("#re-name").waitFor({ state: "detached" });
  const after = (await request("GET", "recipes")).find((r) => r.id === recipe.id);
  ok(after.grindSetting === 5 && after.grinderId === grinder.id, "saving it keeps the recipe's own grind");

  // A recipe of its own for ground coffee, with no bag: Brew setup and Log a brew start from it.
  await page.getByRole("button", { name: "New recipe" }).or(page.getByRole("button", { name: "Add a recipe" })).first().click(); await page.getByTestId("add-new").click();
  await page.fill("#re-name", "Ground recipe"); await page.selectOption("#re-brewer", cone.id);
  await page.getByTestId("re-pre-ground").click(); await page.selectOption("#re-grind-size", "medium");
  ok(await page.locator("#re-grinder, #re-grind").count() === 0, "Pre-ground in a recipe: no grinder or setting");
  await page.getByRole("button", { name: "Save recipe" }).click(); await page.locator("#re-name").waitFor({ state: "detached" });
  const own = (await request("GET", "recipes")).find((r) => r.name === "Ground recipe");
  ok(own.preGround === true && own.grindSize === "medium" && own.grinderId === null && own.grindSetting === null, "saved for ground coffee");
  ok(/Pre-ground, medium/.test(await page.getByTestId(`recipe-${own.id}`).innerText()), "its card says so");
  await setup(own.id); await onGround("sd");
  ok(await page.inputValue("#sd-grind-size") === "medium", "Brew setup starts from it");
  await page.getByTestId("sd-whole-bean").click();
  ok(await page.locator("#sd-grinder").count() === 1, "without a bag, Beans is a switch: Whole bean asks for the grinder");
  await page.reload(); await page.getByTestId("sd-whole-bean").waitFor();
  ok(await page.getByTestId("sd-whole-bean").getAttribute("aria-pressed") === "true", "a reload keeps the switch");
  await page.getByTestId("sd-pre-ground").click();
  ok(await page.inputValue("#sd-grind-size") === "medium", "switched back: the recipe's size again");
  await page.selectOption("#sd-bag", String(beans.id));
  ok(await page.locator("#sd-grinder").count() === 1 && await page.inputValue("#sd-grind") === "", "a whole bean bag asks for a grinder, with no setting made up");
  await page.evaluate(() => localStorage.removeItem("brewlab.activeBrew"));
  await go("brew/log");
  await page.evaluate(() => localStorage.removeItem("brewlab.activeBrew")); await page.reload();
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click(); await page.locator("#bl-date").waitFor();
  await page.selectOption("#bl-recipe", String(own.id)); await onGround("bl");
  ok(await page.inputValue("#bl-grind-size") === "medium", "and so does Log a brew");
  await page.selectOption("#bl-recipe", String(recipe.id));
  ok(await page.getByTestId("bl-whole-bean").getAttribute("aria-pressed") === "true" && await page.inputValue("#bl-grind") === "5", "another recipe brings its own grind");
  await page.getByRole("button", { name: "Cancel" }).click();

  // At a drip machine and an Aiden: weigh it.
  for (const [catalogId, testId, name] of [["hamilton-beach-drip", "machine-brew", "a drip machine"], ["fellow-aiden", "aiden-brew", "an Aiden"]]) {
    const b = gear.find((g) => g.catalogId === catalogId) ?? await request("POST", "gear/from-catalog", { catalogId });
    const r = await request("POST", "recipes", { name: `Ground on ${catalogId}`, brewerId: b.id, method: "batch", doseG: 50, waterG: 750, tempC: catalogId === "fellow-aiden" ? 93 : null, grinderId: grinder.id, grindSetting: 5, inventoryId: bag.id, steps: [] });
    await setup(r.id);
    await onGround("sd");
    await page.getByTestId("aiden-skip").or(page.getByRole("button", { name: "Ready to brew" })).first().click();
    await page.getByTestId(testId).waitFor();
    const text = await page.getByTestId(testId).innerText();
    ok(/Weigh \d+ g/.test(text) && !/Grind \d/.test(text), `${name} says to weigh it, not grind it`);
    await shot(`ground-${testId}`);
  }

  await go(`brew/stash/bag-${bag.id}`);
  await page.getByTestId("coffee-name").waitFor(); await fits("ground-coffee");
  await go("brew/insights/setup");
  await page.getByText("Pre-ground").first().waitFor(); ok(true, "Insights counts it as Pre-ground");
  assert.deepEqual(errors, []);
  console.log(`${passed} checks passed`);
} catch (e) { await shot("failed"); throw e; } finally { await browser.close(); }
