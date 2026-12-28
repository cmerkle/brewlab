// First-run setup with only a blade grinder, on an EMPTY install: it isn't asked for a dial, and starter recipes come with the usual grind
// size and no setting or time.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3177";
const get = async (path) => (await fetch(`${base}/api/${path}`)).json();
assert.ok((await get("setup")).empty, "needs an empty install");
const browser = await chromium.launch();
const p = await browser.newPage({ viewport: { width: 466, height: 678 } });
p.setDefaultTimeout(8000);
const next = () => p.locator(".setup-nav").getByRole("button").first().click();
const step = (name) => p.locator(`[data-testid="setup"][data-step="${name}"]`).waitFor();
try {
  await p.goto(base);
  await p.getByRole("button", { name: /Set up my gear/ }).click(); await step("Brewers");
  await p.getByLabel("Search the brewer library").fill("v60 02");
  await p.getByRole("button", { name: "Add Hario V60 02" }).click(); await p.getByRole("button", { name: "Remove Hario V60 02" }).waitFor();
  await next(); await step("Grinders");
  await p.getByLabel("Search the grinder library").fill("blade");
  await p.getByText("No dial: grind by size and time").waitFor();
  await p.getByRole("button", { name: /add your own grinder/i }).click();
  await p.fill("#cg-name", "Kitchen blade");
  assert.equal(await p.locator("#cg-v60, #cg-units").count(), 2);
  await p.selectOption("#cg-cat", "blade-grinder");
  assert.equal(await p.locator("#cg-v60, #cg-units, #cg-low").count(), 0, "no dial to describe"); await p.getByTestId("cg-blade").waitFor();
  if (process.env.SHOTS) { (await import("node:fs")).mkdirSync(process.env.SHOTS, { recursive: true }); await p.screenshot({ path: `${process.env.SHOTS}/blade-setup-grinder.png` }); }
  await p.getByRole("button", { name: /^(Add|Save)/ }).last().click(); await p.locator("#cg-name").waitFor({ state: "detached" });
  const g = (await get("gear")).find((x) => x.name === "Kitchen blade");
  assert.deepEqual([g.category, g.units, g.grindRanges], ["blade-grinder", null, null]);
  while (await p.locator('[data-testid="setup"]').getAttribute("data-step") !== "Starter recipes") { const at = await p.locator('[data-testid="setup"]').getAttribute("data-step"); await next(); await p.waitForFunction((s) => document.querySelector('[data-testid="setup"]')?.getAttribute("data-step") !== s, at); }
  const row = p.locator('li[data-template="hoffmann-v60"]'); await row.waitFor();
  assert.match(await row.innerText(), /Kitchen blade, medium-fine/); assert.doesNotMatch(await row.innerText(), /set the grind yourself/);
  await p.locator(".setup-nav").getByRole("button", { name: /^Add \d+ recipes?$/ }).click(); await step("Discover");
  const recipes = await get("recipes");
  assert.ok(recipes.length); assert.ok(recipes.every((r) => r.grinderId === g.id && r.grindSetting === null && r.grindSize && r.grindTimeSec === null), JSON.stringify(recipes.map((r) => [r.grindSetting, r.grindSize, r.grindTimeSec])));
  console.log("Setup with a blade grinder passed.");
} finally { await browser.close(); }
