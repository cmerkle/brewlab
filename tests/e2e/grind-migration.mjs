// Run against a fresh isolated server: BASE=http://127.0.0.1:3160 node grind-migration.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

const base = process.env.BASE || "http://127.0.0.1:3160";
const t = new Date().toISOString();
const old = { app: "brewlab", gear_items: [
  { id: "legacy", name: "Test grinder", type: "grinder", units: "", grindRanges: JSON.stringify({ step: 0.1, methods: { pourover: { low: 4, high: 5 } } }), catalogId: "zp6", catalogVersion: 4, createdAt: t, updatedAt: t },
  { id: "custom", name: "Custom grinder", type: "grinder", units: "rotations", grindRanges: JSON.stringify({ methods: { pourover: { low: 1, high: 2 } } }), catalogId: "zp6", catalogVersion: 4, createdAt: t, updatedAt: t },
  { id: "c3", name: "C3 grinder", type: "grinder", units: "rotations", grindRanges: JSON.stringify({ step: 0.1, methods: { pourover: { low: 1.4, high: 2 } } }), catalogId: "timemore-c3-esp", catalogVersion: 1, createdAt: t, updatedAt: t },
  { id: "ode", name: "Thirds grinder", type: "grinder", units: "", grindRanges: JSON.stringify({ step: 1 / 3, notation: "thirds", min: 1, max: 11, methods: { pourover: { low: 4, high: 8 } } }), createdAt: t, updatedAt: t },
], recipes: [
  { id: 3, name: "Thirds recipe", method: "pourover", doseG: 15, waterG: 250, grinderId: "ode", grindSetting: "5.1", steps: "[]", createdAt: t, updatedAt: t },
  { id: 1, name: "Test recipe", method: "pourover", doseG: 15, waterG: 250, grinderId: "legacy", grindSetting: "4.5", steps: "[]", createdAt: t, updatedAt: t },
  { id: 2, name: "Custom recipe", method: "pourover", doseG: 15, waterG: 250, grinderId: "custom", grindSetting: "1.5", steps: "[]", createdAt: t, updatedAt: t },
] };
const response = await fetch(`${base}/api/setup/restore`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(old) });
assert.equal(response.status, 200, await response.text());
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const p = await ctx.newPage();
p.on("dialog", (d) => d.accept()); // leaving a form with something in it asks
try {
  await p.goto(base);
  await p.evaluate(() => localStorage.setItem("brewlab.activeBrew", JSON.stringify({
    plan: { recipeId: 1, name: "Test recipe", brewerId: null, brewerName: null, method: "pourover", coffee: null, doseG: 15, waterG: 250, tempC: null, grinderId: "legacy", grinderName: "Test grinder", grindSetting: 4.5, steps: [], inventoryId: null },
    dose: 15, water: 250, grinderId: "legacy", grind: 4.8, inventoryId: null, phase: "log", startAt: Date.now() - 5000, endAt: Date.now() - 1000,
  })));
  await p.reload();
  await p.locator("#lg-grind").waitFor();
  assert.equal(await p.locator("#lg-grind").inputValue(), "48");
  await p.waitForFunction(() => JSON.parse(localStorage.getItem("brewlab.activeBrew") || "null")?.grindUnitVersion === 3);
  await p.reload();
  await p.locator("#lg-grind").waitFor();
  assert.equal(await p.locator("#lg-grind").inputValue(), "48");
  console.log("Legacy active brew converted to clicks and stayed unchanged on reload.");
  await p.evaluate(() => localStorage.setItem("brewlab.activeBrew", JSON.stringify({
    plan: { recipeId: null, name: "C3 brew", brewerId: null, brewerName: null, method: "pourover", coffee: null, doseG: 15, waterG: 250, tempC: null, grinderId: "c3", grinderName: "C3 grinder", grindSetting: 1.5, steps: [], inventoryId: null },
    dose: 15, water: 250, grinderId: "c3", grind: 1.8, grindSecondary: "E", inventoryId: null, phase: "log", startAt: Date.now() - 5000, endAt: Date.now() - 1000, grindUnitVersion: 1,
  })));
  await p.reload();
  await p.locator("#lg-grind").waitFor();
  assert.equal(await p.locator("#lg-grind").inputValue(), "54");
  assert.equal(await p.locator("#lg-grind-secondary").inputValue(), "E");
  await p.waitForFunction(() => JSON.parse(localStorage.getItem("brewlab.activeBrew") || "null")?.grindUnitVersion === 3);
  await p.reload();
  await p.locator("#lg-grind").waitFor();
  assert.equal(await p.locator("#lg-grind").inputValue(), "54");
  console.log("A version-one active C3 brew converts once and keeps its secondary setting.");
  // A dial in thirds used to be written 5.1 for 5⅓: the restored recipe, a brew left unfinished and one waiting to be sent.
  const third = (n, m) => assert.ok(Math.abs(n - 16 / 3) < 1e-9, `${m}: ${n}`);
  third((await (await fetch(`${base}/api/recipes`)).json()).find((r) => r.id === 3).grindSetting, "restored recipe");
  await p.evaluate(() => {
    localStorage.setItem("brewlab.activeBrew", JSON.stringify({
      plan: { recipeId: 3, name: "Thirds recipe", brewerId: null, brewerName: null, method: "pourover", coffee: null, doseG: 15, waterG: 250, tempC: null, grinderId: "ode", grinderName: "Thirds grinder", grindSetting: 5.1, steps: [], inventoryId: null },
      dose: 15, water: 250, grinderId: "ode", grind: 5.1, inventoryId: null, phase: "log", startAt: Date.now() - 5000, endAt: Date.now() - 1000, grindUnitVersion: 2 }));
    localStorage.setItem("brewlab.brewQueue.1", JSON.stringify([{ opId: "e2e-thirds-1", savedAt: new Date().toISOString(), body: { recipeName: "Waiting", method: "pourover", doseG: 15, waterG: 250, grinderId: "ode", grindSetting: 5.1 } }]));
  });
  for (let i = 0; i < 2; i++) {
    await p.reload();
    await p.locator("#lg-grind").waitFor();
    assert.equal(await p.locator("#lg-grind").inputValue(), "5⅓");
    await p.waitForFunction(() => JSON.parse(localStorage.getItem("brewlab.activeBrew") || "null")?.grindUnitVersion === 3);
  }
  let sent;
  for (let i = 0; i < 80 && !sent; i++) { sent = (await (await fetch(`${base}/api/brews`)).json()).find((b) => b.recipeName === "Waiting"); if (!sent) await p.waitForTimeout(100); }
  third(sent?.grindSetting, "the brew that was waiting");
  console.log("Thirds written the old way are read once, wherever they were kept.");
  await p.evaluate(() => localStorage.removeItem("brewlab.activeBrew"));
  await p.goto(`${base}/#/brew/gear/grinders`);
  await p.reload();
  await p.getByTestId("gear-custom").getByRole("button", { name: "Edit" }).click();
  const fits = await p.locator("#ge-unit-factor").evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; });
  assert.ok(fits, "manual conversion field should fit the mobile viewport");
  await p.locator("#ge-unit-factor").fill("90");
  const converted = p.waitForResponse((r) => r.url().endsWith("/api/gear/custom/convert-to-clicks") && r.request().method() === "POST");
  await p.getByRole("button", { name: "Convert saved settings to clicks…" }).click();
  assert.equal((await converted).status(), 200);
  const recipes = await (await fetch(`${base}/api/recipes`)).json();
  assert.equal(recipes.find((r) => r.id === 2).grindSetting, 135);
  console.log("Manual custom-unit conversion preserved the linked physical setting.");
} finally {
  await ctx.close(); await browser.close();
}
