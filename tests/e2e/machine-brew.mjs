// Brewing on a drip machine (gear "Brews by itself"), on a disposable install with demo data: what to do at the machine instead of the
// pour timer, an optional count-up time, the log, and the setting in the gear editor. The OXO Rapid Brewer keeps the timer.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const request = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${r.ok ? "" : await r.text()}`);
  return r.json();
};
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed++; console.log(`✓ ${what}`); };
const fits = async (name) => {
  for (const [width, height] of [[466, 678], [678, 466], [626, 890], [890, 626], [375, 667]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const wide = await page.evaluate(() => { const d = [...document.querySelectorAll("[role=dialog]")].at(-1); return [d, ...d.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName}.${e.className}`); });
    assert.deepEqual(wide, [], `${name} is too wide at ${width}×${height}`);
    if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png` }); }
  }
  await page.setViewportSize({ width: 466, height: 678 });
  ok(true, `${name} fits every screen size`);
};
const openBrew = async (id) => {
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.getByTestId(`recipe-${id}`).getByTestId("recipe-brew").click();
  await page.locator("#sd-dose").waitFor();
};
const screen = page.getByTestId("machine-brew");
const saveBrew = async () => { await page.getByRole("button", { name: "Save brew" }).click(); await page.locator("#lg-water").waitFor({ state: "detached" }); return (await request("GET", "brews"))[0]; };
try {
  const drip = await request("POST", "gear/from-catalog", { catalogId: "hamilton-beach-drip" });
  const steps = [{ atSec: 0, label: "Fill reservoir to 1200g and start the brewer", targetWaterG: 1200 }, { atSec: 360, label: "Stir the carafe", targetWaterG: 1200, detail: "Once it finishes" }];
  const recipe = await request("POST", "recipes", { name: "Office pot", brewerId: drip.id, method: "batch", doseG: 70, waterG: 1200, tempC: null, targetSec: 400, steps });

  await openBrew(recipe.id);
  ok(await page.getByRole("heading", { name: "Steps" }).count() === 0 && await page.locator("#sd-temp").count() === 0, "Brew setup has no pours, and no temperature the recipe doesn't have");
  await page.fill("#sd-water", "900");
  await page.locator("#sd-water").blur();
  ok(await page.locator("#sd-timing").count() === 0 && await page.inputValue("#sd-dose") === "52.5", "another amount: the ratio holds, with no step timing to adjust");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await screen.waitFor();
  const text = await screen.innerText();
  ok(/Grind 52\.5 g/.test(text) && /Fill the brewer with 900 g/.test(text) && /Start the brewer/.test(text) && /Stir the carafe.*Once it finishes/.test(text) && !/reservoir/.test(text), "the machine's screen: grind, fill, start, then the recipe's own step");
  ok(await page.getByTestId("clock").count() === 0 && await page.getByRole("button", { name: "Start timer" }).count() === 0, "no pour timer");
  await fits("machine");
  await page.reload();
  await screen.waitFor();
  ok(/900 g/.test(await screen.innerText()), "it's still there after a reload");

  // Without a time.
  await page.getByTestId("machine-log").click();
  ok(await page.inputValue("#lg-water") === "900" && await page.inputValue("#lg-dose") === "52.5", "Log brew has the amounts");
  const plain = await saveBrew();
  ok(plain.recipeId === recipe.id && plain.waterG === 900 && plain.totalTimeSec == null && plain.timeline == null && plain.tempC == null, "saved with no time and no pour record");

  // Every way back goes to Brew setup, with the brew as it was.
  for (const [name, back] of [["the title's Back", () => page.getByRole("button", { name: "Back", exact: true }).first().click()], ["the Back gesture", () => page.goBack()], ["the button below", () => page.getByRole("button", { name: "Back", exact: true }).last().click()]]) {
    await openBrew(recipe.id);
    await page.fill("#sd-water", "900");
    await page.locator("#sd-water").blur();
    await page.getByRole("button", { name: "Ready to brew" }).click();
    await screen.waitFor();
    await back();
    await page.locator("#sd-water").waitFor();
    ok(await page.inputValue("#sd-water") === "900", `${name} returns to Brew setup`);
  }

  // With one: it counts up, survives a reload, stops, and goes in the log.
  await openBrew(recipe.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.setViewportSize({ width: 678, height: 466 });
  await page.getByTestId("machine-start").click();
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => { const b = document.querySelector('[data-testid="machine-stop"]').getBoundingClientRect(), f = document.querySelector('[data-testid="machine-log"]').getBoundingClientRect(); return b.top >= 0 && b.bottom <= f.top + 1; }), "on its side, the clock and Stop come into view as it starts");
  await page.setViewportSize({ width: 466, height: 678 });
  await page.waitForTimeout(2200);
  await page.reload();
  await screen.waitFor();
  ok(/^0:0[2-9]$/.test(await page.getByTestId("machine-clock").innerText()) && /Target 6:40/.test(await page.getByTestId("machine-target").innerText()), "Start timing counts up through a reload, next to the target");
  await fits("machine-timing");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  ok(await page.getByTestId("machine-clock").isVisible(), "leaving while it counts asks first");
  await page.getByTestId("machine-stop").click();
  const stopped = await page.getByTestId("machine-clock").innerText();
  await page.waitForTimeout(1500);
  ok(await page.getByTestId("machine-clock").innerText() === stopped, "Stop holds the time");
  await page.getByTestId("machine-log").click();
  const timed = await saveBrew();
  const [m, sec] = stopped.split(":").map(Number);
  ok(Math.abs(timed.totalTimeSec - (m * 60 + sec)) <= 1 && timed.timeline == null, "the log has it");

  // A recipe with pours for a drip machine: they're left out, and nothing offers to time them.
  const poured = await request("POST", "recipes", { name: "Machine pours test", brewerId: drip.id, method: "batch", doseG: 50, waterG: 800, steps: [{ label: "Bloom", atSec: 0, targetWaterG: 100 }, { label: "Pour", atSec: 45, targetWaterG: 450 }, { label: "Pour", atSec: 90, targetWaterG: 800 }] });
  await page.reload();
  await openBrew(poured.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await screen.waitFor();
  ok(/3 pours are left out: .* pours by itself\. To pour by hand, change the recipe's brewer\./.test(await page.getByTestId("machine-pours").innerText()), "a recipe's pours are left out, and it says so");
  ok(await page.getByRole("button", { name: /timer/i }).count() === 0, "no step timer: the machine pours");
  await fits("machine-pours");
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await request("DELETE", `recipes/${poured.id}`);

  // The recipe editor says what its steps are for.
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${recipe.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  ok(/brews by itself/.test(await page.getByTestId("re-automatic").innerText()), "the recipe editor says the machine has no pours to time");
  await page.getByRole("button", { name: "Cancel" }).click();

  // The setting, and the brewer you press by hand.
  await page.goto(`${base}/#/brew/gear/brewers`);
  await page.reload();
  await page.getByTestId(`gear-${drip.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  const auto = page.locator("#ge-automatic");
  ok(await auto.getByRole("button", { name: "Yes" }).getAttribute("aria-pressed") === "true", "the gear editor says it brews by itself");
  await auto.getByRole("button", { name: "No" }).click();
  await auto.scrollIntoViewIfNeeded();
  await fits("gear-automatic");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await auto.waitFor({ state: "detached" });
  await openBrew(recipe.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByTestId("clock").waitFor();
  ok(true, "turned off, it's the pour timer again");
  ok(await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).count() === 1, "one Back button on the timer");
  await page.goBack();
  await page.locator("#sd-dose").waitFor();
  ok(true, "the Back gesture on the timer returns to Brew setup too");
  const have = (await request("GET", "gear")).find((g) => g.catalogId === "oxo-rapid-brewer") ?? await request("POST", "gear/from-catalog", { catalogId: "oxo-rapid-brewer" });
  const press = await request("POST", "recipes", { name: "Pressed by hand", brewerId: have.id, method: "rapid", doseG: 20, waterG: 160, tempC: 95, steps: [{ atSec: 0, label: "Pour to 160g", targetWaterG: 160 }, { atSec: 120, label: "Press", targetWaterG: 160 }] });
  await openBrew(press.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByTestId("clock").waitFor();
  ok(await screen.count() === 0, "the OXO Rapid Brewer, steeped and pressed by hand, keeps the timer");
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`${passed} passed, 0 failed`);
} finally { await browser.close(); }
