// Accessories used: picked in the recipe editor, filled in by Brew setup (kept through a reload), logged, on the brew's page and in Insights; none offered without any.
// BASE=http://localhost:3103 node accessories-used.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 780 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000); page.on("dialog", (d) => d.accept());
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const gone = () => page.waitForFunction(() => !document.querySelector(".fullscreen"));
const shot = async (name, at) => { if (process.env.SHOTS) { if (at) await at.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/used-${name}.png` }); } };
const box = (p) => page.getByTestId(`${p}-accessories`), row = (p, n) => box(p).getByLabel(`Accessory ${n}`, { exact: true });
const on = (p) => box(p).locator("select").evaluateAll((l) => l.map((e) => e.selectedOptions[0].textContent));
const card = () => page.locator(".card").filter({ hasText: "Example cup" }).first();
try {
  for (const g of await send("GET", "/gear")) if (g.type === "other") await send("DELETE", `/gear/${g.id}`);
  const m = await send("POST", "/gear", { name: "Example Dripper", type: "brewer", defaultMethod: "pourover" });
  const r = await send("POST", "/recipes", { name: "Example cup", brewerId: m.id, method: "pourover", doseG: 15, waterG: 250, tempC: 93, steps: [{ label: "Pour", detail: null, atSec: 0, targetWaterG: 250 }] });
  const edit = async () => { await go("brew/recipes"); if (!(await card().getByRole("button", { name: /^Edit/ }).count())) await card().getByTestId("recipe-toggle").click(); await card().getByRole("button", { name: /^Edit/ }).first().click(); await page.locator("#re-temp").waitFor(); };
  // Without accessories there's nothing to fill in; a tamper alone goes with puck prep.
  await send("POST", "/gear", { name: "Example Tamper", type: "other", kind: "Tamper" });
  await edit(); assert.equal(await box("re").count(), 0);
  const [k, s] = [await send("POST", "/gear", { name: "Example Kettle", type: "other", kind: "Kettle" }), await send("POST", "/gear", { name: "Example Scale", type: "other", kind: "Scale" })];
  await edit();
  await page.getByTestId("re-accessories-add").click();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Accessory 1");
  assert.deepEqual(await row("re", 1).locator("option").allTextContents(), ["Choose…", "Example Kettle", "Example Scale"]);
  await row("re", 1).selectOption(k.id);
  await page.getByTestId("re-accessories-add").click(); await row("re", 2).selectOption(s.id);
  assert.equal(await page.getByTestId("re-accessories-add").count(), 0, "nothing left to add");
  await shot("recipe", box("re"));
  await page.getByRole("button", { name: "Remove Example Scale" }).click();
  // One not picked isn't saved.
  await page.getByTestId("re-accessories-add").click();
  await page.getByRole("button", { name: /^Save( recipe)?$/ }).click(); await gone();
  assert.deepEqual((await send("GET", "/recipes")).find((x) => x.id === r.id).accessories, [{ id: k.id, name: k.name }]);
  await card().getByTestId("recipe-accessories").getByText("Example Kettle").waitFor(); await shot("card", card().getByTestId("recipe-accessories"));

  // Brew setup starts with the recipe's; a change is kept through a reload and logged, and the recipe stays.
  await card().getByTestId("recipe-brew").click(); await box("sd").waitFor();
  assert.deepEqual(await on("sd"), ["Example Kettle"]);
  await page.getByTestId("sd-accessories-add").click(); await row("sd", 2).selectOption(s.id); await shot("setup", box("sd"));
  await page.reload(); await box("sd").waitFor();
  assert.deepEqual(await on("sd"), ["Example Kettle", "Example Scale"]);
  await page.getByRole("button", { name: "Log brew", exact: true }).click(); await box("lg").waitFor();
  assert.deepEqual(await on("lg"), ["Example Kettle", "Example Scale"]); await shot("log", box("lg"));
  await page.getByRole("button", { name: /^Save( to Brew Log| brew)?$/ }).click();
  await page.waitForFunction(async () => (await (await fetch("/api/brews")).json()).some((b) => b.accessories?.length === 2));
  await gone();
  const b = (await send("GET", "/brews")).find((x) => x.accessories?.length === 2);
  assert.equal((await send("GET", "/recipes")).find((x) => x.id === r.id).accessories.length, 1);
  await go(`brew/log/brew-${b.id}`);
  const used = page.getByTestId("brew-accessories"); await used.getByText("Example Scale").waitFor(); assert.match(await used.innerText(), /Example Kettle\s+Example Scale/); await shot("page", used);

  // A log for this brewer without a recipe starts with the last ones; cleared, it stays cleared.
  await go("brew/log"); await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.locator("#bl-brewer").selectOption(m.id); await box("bl").waitFor();
  assert.deepEqual(await on("bl"), ["Example Kettle", "Example Scale"]);
  for (const x of ["Example Kettle", "Example Scale"]) await box("bl").getByRole("button", { name: `Remove ${x}` }).click();
  assert.deepEqual(await on("bl"), []); await shot("empty", box("bl"));

  // Insights: under each, always as bars, and a tap lists its brews.
  await go("brew/insights/setup");
  const chart = page.getByTestId("chart-accessories"); await chart.scrollIntoViewIfNeeded(); await shot("chart", chart);
  await chart.getByRole("button", { name: /Example Scale/ }).first().click(); await page.getByTestId("insights-drill").getByText(/Example cup|brew/).first().waitFor();
  assert.deepEqual(errors, []);
  console.log("Accessories used: all checks passed");
} catch (e) { await page.screenshot({ path: `${process.env.SHOTS ?? "."}/used-failed.png` }); throw e; } finally { await browser.close(); }
