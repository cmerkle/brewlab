// Puck prep: the steps and their tools in the recipe editor, Brew setup (kept through a reload), the log and the brew's page.
// BASE=http://localhost:3103 node puck-prep.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 780 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const gone = () => page.waitForFunction(() => !document.querySelector(".fullscreen"));
const shot = async (name, at) => { if (process.env.SHOTS) { if (at) await at.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/prep-${name}.png` }); } };
const chip = (form, word) => page.getByTestId(`${form}-prep`).getByRole("button", { name: word, exact: true });
const on = (form) => page.getByTestId(`${form}-prep`).locator("button[aria-pressed=true]").allTextContents();
try {
  const m = await send("POST", "/gear", { name: "Example Machine", type: "brewer", defaultMethod: "espresso" });
  for (const g of await send("GET", "/gear")) if (g.kind === "WDT tool" || g.kind === "Tamper") await send("DELETE", `/gear/${g.id}`);
  const wdt = await send("POST", "/gear", { name: "Example Needles", type: "other", kind: "WDT tool" });
  const [a, b] = [await send("POST", "/gear", { name: "Flat Tamper", type: "other", kind: "Tamper" }), await send("POST", "/gear", { name: "Ripple Tamper", type: "other", kind: "Tamper" })];
  const r = await send("POST", "/recipes", { name: "Example shot", brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, tempC: 93, steps: [] });

  await go("brew/recipes");
  const card = page.locator(".card").filter({ hasText: "Example shot" }).first();
  await card.getByTestId("recipe-toggle").click();
  await card.getByRole("button", { name: /^Edit/ }).first().click();
  // Tapped in any order, kept in the order they're done; the only tool of a kind is filled in, one of two is picked.
  await chip("re", "Tamp").click(); await chip("re", "WDT").click();
  assert.deepEqual(await on("re"), ["WDT", "Tamp"]);
  assert.equal(await page.getByLabel("WDT with").inputValue(), wdt.id);
  assert.equal(await page.getByLabel("Tamp with").inputValue(), "");
  await page.getByLabel("Tamp with").selectOption(b.id);
  // A step without a tool of yours asks for none.
  await chip("re", "Distribute").click();
  assert.equal(await page.getByLabel("Distribute with").count(), 0);
  await chip("re", "Distribute").click();
  // Your own, even while it reads like a listed one.
  await page.getByRole("button", { name: "Add a puck prep step of your own" }).click();
  const own = page.getByLabel("Puck prep step", { exact: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Puck prep step");
  await page.keyboard.type("Tamp twice");
  assert.equal(await own.inputValue(), "Tamp twice");
  await shot("recipe", page.getByTestId("re-prep"));
  // Left as a listed word it's that step; left empty it isn't saved.
  await own.fill("Shake"); await page.locator("#re-name").focus();
  assert.deepEqual(await on("re"), ["Shake", "WDT", "Tamp"]);
  await chip("re", "Shake").click();
  await page.getByRole("button", { name: "Add a puck prep step of your own" }).click();
  await page.getByRole("button", { name: /^Save( recipe)?$/ }).click(); await gone();
  const want = [{ step: "WDT", id: wdt.id, name: wdt.name }, { step: "Tamp", id: b.id, name: b.name }];
  assert.deepEqual((await send("GET", "/recipes")).find((x) => x.id === r.id).puckPrep, want);
  await page.getByTestId("recipe-prep").getByText("WDT (Example Needles), Tamp (Ripple Tamper)").waitFor();
  await shot("card", page.getByTestId("recipe-prep"));

  // Brew setup starts with it; a change is kept through a reload and logged, and the recipe stays.
  await card.getByTestId("recipe-brew").click();
  await page.getByTestId("sd-prep").waitFor();
  assert.deepEqual(await on("sd"), ["WDT", "Tamp"]);
  await shot("setup", page.getByTestId("sd-prep"));
  await page.getByLabel("Tamp with").selectOption(a.id);
  await page.reload();
  await page.getByTestId("sd-prep").waitFor();
  assert.equal(await page.getByLabel("Tamp with").inputValue(), a.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByTestId("timer-prep").getByText("WDT (Example Needles), Tamp (Flat Tamper)").waitFor();
  await shot("timer");
  await page.getByRole("button", { name: "Back" }).first().click();
  await page.getByRole("button", { name: "Log brew", exact: true }).click();
  await page.getByTestId("lg-prep").waitFor();
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(async () => (await (await fetch("/api/brews")).json()).some((x) => x.recipeName === "Example shot"));
  const made = (await send("GET", "/brews")).find((x) => x.recipeName === "Example shot");
  assert.deepEqual(made.puckPrep.map((x) => x.name), ["Example Needles", "Flat Tamper"]);
  assert.equal((await send("GET", "/recipes")).find((x) => x.id === r.id).puckPrep[1].name, "Ripple Tamper");
  await go(`brew/log/brew-${made.id}`);
  await page.getByText("WDT (Example Needles), Tamp (Flat Tamper)").first().waitFor();
  await shot("brew", page.getByText("WDT (Example Needles), Tamp (Flat Tamper)").first());

  // Log a brew starts like the last one here; another kind of brewer has none.
  await go("brew/log");
  await page.getByRole("button", { name: /^Log a brew/ }).first().click();
  await page.locator("#bl-brewer").selectOption(m.id);
  await page.getByTestId("bl-prep").waitFor();
  assert.deepEqual(await on("bl"), ["WDT", "Tamp"]);
  const cone = (await send("GET", "/gear")).find((g) => g.type === "brewer" && g.defaultMethod === "pourover");
  await page.locator("#bl-brewer").selectOption(cone.id);
  assert.equal(await page.getByTestId("bl-prep").count(), 0);
  assert.deepEqual(errors, []);
  console.log("OK puck-prep");
} catch (e) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/prep-fail.png` }); throw e; } finally { await browser.close(); }
