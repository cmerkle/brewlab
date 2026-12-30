// Puck prep: the steps and their tools in the recipe editor, Brew setup (kept through a reload), the log and the brew's page.
// BASE=http://localhost:3103 node puck-prep.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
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
const shot = async (name, at) => { if (process.env.SHOTS) { if (at) await at.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/prep-${name}.png` }); } };
const on = (p) => page.getByTestId(`${p}-prep`).locator(".prep-what").evaluateAll((l) => l.map((e) => e.value));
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
  // One row a step: what it is beside its gear, none until it's picked.
  const step = (p, n) => page.getByTestId(`${p}-prep`).getByLabel(`Puck prep step ${n}`, { exact: true }), gearFor = (w) => page.getByLabel(`Gear for ${w}`, { exact: true });
  const addStep = (p) => page.getByTestId(`${p}-prep-add`).click();
  await addStep("re");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Puck prep step 1");
  await step("re", 1).selectOption("Tamp");
  assert.equal(await gearFor("Tamp").inputValue(), "");
  await gearFor("Tamp").selectOption(b.id);
  await addStep("re"); await step("re", 2).selectOption("WDT"); await gearFor("WDT").selectOption(wdt.id);
  // The step's own tools come first; a kettle isn't offered.
  assert.deepEqual(await gearFor("WDT").locator("option").allTextContents(), ["None", "Example Needles", "Flat Tamper", "Ripple Tamper"]);
  // Your own name, even while it reads like a listed one.
  await addStep("re"); await step("re", 3).selectOption({ label: "Custom…" });
  await page.waitForFunction(() => document.activeElement?.tagName === "INPUT" && document.activeElement.getAttribute("aria-label") === "Puck prep step 3");
  await page.keyboard.type("Tamp twice");
  assert.equal(await step("re", 3).inputValue(), "Tamp twice");
  await shot("recipe", page.getByTestId("re-prep"));
  // Dragged by its handle, or moved with the arrow keys.
  const grip = async (w) => { const x = await page.getByRole("button", { name: `Move ${w}`, exact: true }).boundingBox(); return [x.x + x.width / 2, x.y + x.height / 2]; };
  const [x0, y0] = await grip("WDT"), [, y1] = await grip("Tamp");
  await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x0, (y0 + y1) / 2); await page.mouse.move(x0, y1 - 4); await page.waitForTimeout(250);
  await shot("drag"); await page.mouse.up();
  assert.deepEqual(await on("re"), ["WDT", "Tamp", "Tamp twice"]);
  await page.getByRole("button", { name: "Move Tamp twice", exact: true }).focus(); await page.keyboard.press("ArrowUp");
  assert.deepEqual(await on("re"), ["WDT", "Tamp twice", "Tamp"]);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Move Tamp twice");
  // Gear for another step doesn't follow.
  await step("re", 1).selectOption("Distribute"); assert.equal(await gearFor("Distribute").inputValue(), "");
  await step("re", 1).selectOption("WDT"); await gearFor("WDT").selectOption(wdt.id);
  await page.getByRole("button", { name: "Remove Tamp twice" }).click();
  // One left without a step isn't saved.
  await addStep("re");
  await page.getByRole("button", { name: /^Save( recipe)?$/ }).click(); await gone();
  const want = [{ step: "WDT", id: wdt.id, name: wdt.name }, { step: "Tamp", id: b.id, name: b.name }];
  assert.deepEqual((await send("GET", "/recipes")).find((x) => x.id === r.id).puckPrep, want);
  await page.getByTestId("recipe-prep").getByText("Tamp · Ripple Tamper").waitFor();
  await shot("card", page.getByTestId("recipe-prep"));

  // Brew setup starts with it; a change is kept through a reload and logged, and the recipe stays.
  await card.getByTestId("recipe-brew").click();
  await page.getByTestId("sd-prep").waitFor();
  await shot("setup", page.getByTestId("sd-prep"));
  assert.deepEqual(await on("sd"), ["WDT", "Tamp"]);
  await gearFor("Tamp").selectOption(a.id);
  await page.reload();
  await page.getByTestId("sd-prep").waitFor();
  assert.equal(await gearFor("Tamp").inputValue(), a.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByTestId("timer-prep").getByText("Tamp · Flat Tamper").waitFor();
  assert.match(await page.getByTestId("timer-ready").textContent(), /the shot/);
  await shot("timer");
  await page.getByRole("button", { name: "Back" }).first().click();
  await page.getByRole("button", { name: "Log brew", exact: true }).click();
  await page.getByTestId("lg-prep").waitFor();
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(async () => (await (await fetch("/api/brews")).json()).some((x) => x.recipeName === "Example shot"));
  await gone(); await page.waitForTimeout(300);
  const made = (await send("GET", "/brews")).find((x) => x.recipeName === "Example shot");
  assert.deepEqual(made.puckPrep.map((x) => x.name), ["Example Needles", "Flat Tamper"]);
  assert.equal((await send("GET", "/recipes")).find((x) => x.id === r.id).puckPrep[1].name, "Ripple Tamper");
  await go(`brew/log/brew-${made.id}`);
  await page.getByText("Tamp · Flat Tamper").first().waitFor();
  await shot("brew", page.getByText("Tamp · Flat Tamper").first());

  // Log a brew starts like the last one here; another kind of brewer has none.
  await go("brew/log");
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.locator("#bl-brewer").selectOption(m.id);
  await page.getByTestId("bl-prep").waitFor();
  assert.deepEqual(await on("bl"), ["WDT", "Tamp"]);
  await page.getByRole("button", { name: "Remove WDT" }).click(); await page.getByRole("button", { name: "Remove Tamp" }).click();
  assert.deepEqual(await on("bl"), [], "all of it can be taken off");
  const cone = (await send("GET", "/gear")).find((g) => g.type === "brewer" && g.defaultMethod === "pourover");
  await page.locator("#bl-brewer").selectOption(cone.id);
  assert.equal(await page.getByTestId("bl-prep").count(), 0);
  await page.getByRole("button", { name: "Cancel" }).click();
  // A new recipe starts like its method: a shot in its basket's size on this machine, 20 g to 320 g on a cone, and nothing once an amount is typed.
  await send("PUT", `/gear/${m.id}`, { ...m, baskets: [{ name: "Triple", grams: 21 }] });
  await go("brew/recipes");
  await page.locator(".head-actions button").last().click(); await page.getByTestId("add-new").click();
  const amounts = async () => [await page.locator("#re-dose").inputValue(), await page.locator("#re-water").inputValue()];
  const are = (d, w) => page.waitForFunction(([x, y]) => document.querySelector("#re-dose").value === x && document.querySelector("#re-water").value === y, [d, w]);
  await page.locator("#re-brewer").selectOption(cone.id); await are("20", "320");
  await page.locator("#re-brewer").selectOption(m.id); await are("18", "36");
  await page.locator("#re-basket").selectOption({ label: "Triple (21 g)" }); await are("21", "42");
  await shot("new-espresso");
  await page.locator("#re-brewer").selectOption(cone.id); await are("20", "320");
  await page.locator("#re-dose").fill("15");
  const typed = await amounts();
  await page.locator("#re-brewer").selectOption(m.id); await page.waitForTimeout(200);
  assert.deepEqual(await amounts(), typed);
  // Insights → Setup counts the brews each tool was used for: WDT and tamp with one tool is one brew.
  const shotWith = (puckPrep) => send("POST", "/brews", { brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, puckPrep });
  const tool = await send("POST", "/gear", { name: "Counted Needles", type: "other", kind: "WDT tool" });
  await shotWith([{ step: "WDT", id: tool.id }, { step: "Distribute", id: tool.id }, { step: "Tamp", id: a.id }]); await shotWith([{ step: "WDT", id: tool.id }]); await shotWith([{ step: "Tamp" }]);
  await page.goto(`${process.env.BASE ?? "http://localhost:3103"}/#/brew/insights/setup`); await page.reload();
  const chart = page.getByTestId("chart-puck-prep-tools"); await chart.waitFor(); await chart.scrollIntoViewIfNeeded();
  assert.match(await chart.innerText(), /Counted Needles\s+2 brews/); assert.match(await chart.innerText(), /with puck prep · each tool counts separately/);
  assert.match(await chart.innerText(), /without one recorded/);
  await shot("insights", chart);
  // Side by side with Filters in two columns, with or without a card more before them.
  const paper = await send("POST", "/filters", { name: "Example Screen", material: "metal" });
  await send("POST", "/brews", { brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, filters: [{ id: paper.id }] });
  const beside = async (what) => { await page.setViewportSize({ width: 950, height: 700 }); await page.reload(); await chart.waitFor(); const [x, y] = [await page.getByTestId("chart-filters").boundingBox(), await chart.boundingBox()]; assert.ok(Math.abs(x.y - y.y) < 2 && x.x < y.x, `${what}: beside Filters`); };
  await beside("no water recorded");
  await send("POST", "/brews", { brewerId: cone.id, method: "pourover", doseG: 15, waterG: 250, waterId: (await send("GET", "/water"))[0]?.id ?? (await send("POST", "/water", { name: "Example Water", volume: 1, volumeUnit: "l", additives: [] })).id });
  await beside("with waters"); await shot("insights-wide", chart);
  await page.setViewportSize({ width: 393, height: 780 });
  await chart.getByRole("button", { name: /Counted Needles/ }).click(); await page.getByRole("heading", { name: "Counted Needles" }).waitFor(); await page.getByTestId("insights-drill").getByText(/2 brews/).waitFor();
  assert.deepEqual(errors, []);
  console.log("OK puck-prep");
} catch (e) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/prep-fail.png` }); throw e; } finally { await browser.close(); }
