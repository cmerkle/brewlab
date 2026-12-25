// Brewing on a Fellow Aiden, on a disposable install with demo data whose server was started with
// FELLOW_API_URL=http://127.0.0.1:3196/v1 (a stand-in runs here; never the real service): Brew setup sends the profile, water the
// Aiden can't be set to moves to the nearest with the ratio kept, and its own screen takes the timer's place. SHOTS=dir saves screens.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium, devices } from "playwright";
import { startFellowStub } from "../fixtures/fellow-stub.mjs";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const stub = await startFellowStub({ port: Number(process.env.FELLOW_STUB_PORT ?? 3196) });
const request = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.ok(r.ok, `${method} ${path}: ${r.status}`);
  return r.json();
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 466, height: 678 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed++; console.log(`✓ ${what}`); };
const SIZES = [[466, 678], [678, 466], [626, 890], [890, 626], [375, 667]];
const fits = async (name) => {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const wide = await page.evaluate(() => { const d = [...document.querySelectorAll("[role=dialog]")].at(-1) ?? document.documentElement; return [d, ...d.querySelectorAll("*")].filter((e) => {
      if (e.getBoundingClientRect().right <= innerWidth + 1) return false;
      for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1 && p.getBoundingClientRect().right <= innerWidth + 1 && p.matches("nav, [role=tablist], nav *")) return false;
      return true;
    }).map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 30)}`); });
    assert.deepEqual(wide, [], `${name} is too wide at ${width}×${height}`);
    if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png` }); }
  }
  await page.setViewportSize({ width: SIZES[0][0], height: SIZES[0][1] });
  ok(true, `${name} fits every screen size`);
};
/** A field redraws a moment after a button changes it. */
const shows = (sel, value) => page.waitForFunction(([q, v]) => document.querySelector(q)?.value === v, [sel, value], { timeout: 5000 });
const openBrew = async (id) => {
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  const card = page.getByTestId(`recipe-${id}`);
  await card.getByTestId("recipe-brew").click();
  await page.getByTestId("aiden-setup").waitFor();
};
try {
  const aiden = await request("POST", "gear/from-catalog", { catalogId: "fellow-aiden" });
  const recipe = await request("POST", "recipes", { name: "Big Batch", brewerId: aiden.id, method: "batch", doseG: 40, waterG: 640, tempC: 94,
    steps: [{ atSec: 0, label: "Bloom", targetWaterG: 120 }, { atSec: 45, label: "Pulse 1", targetWaterG: 380 }, { atSec: 90, label: "Pulse 2", targetWaterG: 640 }] });
  await request("PUT", "aiden/account", { email: "pat@example.com", password: "correct horse" });

  await openBrew(recipe.id);
  ok(/isn't on your Aiden yet/.test(await page.getByTestId("aiden-setup").innerText()), "Brew setup says the profile isn't on the Aiden yet");
  ok(/can't be set to 640 g.*650 ml with 40\.6 g/.test(await page.getByTestId("aiden-water-note").innerText()), "640 g: the note offers 650 ml with 40.6 g");
  ok(await page.getByRole("heading", { name: "Pours" }).count() === 0, "no pours to edit: the Aiden does them");
  await page.getByTestId("aiden-water-note").scrollIntoViewIfNeeded();
  await fits("setup");
  await page.getByTestId("aiden-setup-send").click();
  await page.getByTestId("aiden-sheet").waitFor();
  await page.getByTestId("aiden-send").click();
  const brew = page.getByTestId("aiden-brew");
  await brew.waitFor();
  const text = await brew.innerText();
  ok(stub.state.profiles.size === 1 && /profile Big Batch/.test(text) && /Guided Brew/.test(text), "Send to Aiden sends it and goes on to the Aiden's screen");
  ok(/Set the quantity to 650 ml/.test(text) && /Grind 40\.6 g/.test(text) && /batch basket/.test(text) && /three blue dots/.test(text) && /carafe/.test(text), "it says what to do: 40.6 g, 650 ml, the batch basket");
  ok(await page.getByTestId("clock").count() === 0, "no timer");
  await fits("aiden");
  await page.reload();
  await brew.waitFor();
  ok(/650 ml/.test(await brew.innerText()), "it's still there after a reload");
  await page.getByTestId("aiden-log").click();
  ok(await page.inputValue("#lg-water") === "650" && await page.inputValue("#lg-dose") === "40.6", "Log brew has the amounts used");
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.locator("#lg-water").waitFor({ state: "detached" });
  const saved = (await request("GET", "brews"))[0];
  ok(saved.recipeId === recipe.id && saved.waterG === 650 && saved.doseG === 40.6 && saved.timeline == null, "the brew is saved, with no pour record");
  ok((await request("GET", "recipes")).find((r) => r.id === recipe.id).waterG === 640, "the recipe is unchanged");

  // On the Aiden already: straight on. A changed profile: Update.
  await openBrew(recipe.id);
  ok(await page.getByTestId("aiden-setup-send").count() === 0 && /is on /.test(await page.getByTestId("aiden-setup").innerText()), "already on the Aiden: no need to send");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await brew.waitFor();
  await page.getByRole("button", { name: "Use the pour timer instead" }).click();
  await page.getByTestId("clock").waitFor();
  ok(true, "the pour timer is still a tap away");
  const now = (await request("GET", "recipes")).find((r) => r.id === recipe.id);
  await request("PUT", `recipes/${recipe.id}/aiden`, { profile: { ...now.aidenProfile.profile, bloomDuration: 50 } });
  await openBrew(recipe.id);
  ok(await page.getByTestId("aiden-setup-send").innerText() === "Update on Aiden", "a changed profile: Update on Aiden");
  await page.getByTestId("aiden-skip").click();
  await brew.waitFor();
  ok(true, "or go on without sending");

  // Temperature: the profile decides it, so another one means updating the profile (the recipe keeps its own).
  await request("PUT", `recipes/${recipe.id}/aiden`, { profile: now.aidenProfile.profile });
  await openBrew(recipe.id);
  if (await page.getByTestId("aiden-setup-send").count()) { await page.getByTestId("aiden-setup-send").click(); await page.getByTestId("aiden-send").click(); await brew.waitFor(); await page.getByRole("button", { name: "Back", exact: true }).last().click(); }
  await page.fill("#sd-temp", String(Number(await page.inputValue("#sd-temp")) + 4));
  await page.locator("#sd-temp").blur();
  ok(/The profile brews at .* this brew says /.test(await page.getByTestId("aiden-temp-note").innerText()), "another temperature: the card says the profile brews at its own");
  await page.getByTestId("aiden-setup-send").click();
  await page.getByTestId("aiden-sheet").waitFor();
  await page.getByTestId("aiden-send").click();
  await brew.waitFor();
  const hotter = (await request("GET", "recipes")).find((r) => r.id === recipe.id);
  ok(hotter.aidenProfile.profile.bloomTemperature > 95 && hotter.tempC === 94 && stub.state.profiles.size === 1, "Update on Aiden changes the profile's temperatures, on the same profile; the recipe keeps its own");
  await page.getByTestId("aiden-log").click();
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.locator("#lg-water").waitFor({ state: "detached" });
  const hotBrew = (await request("GET", "brews"))[0];
  ok(hotBrew.tempC > 95 && hotBrew.steps[0].label === "Bloom" && hotBrew.steps.at(-1).targetWaterG === 650 && hotBrew.steps.length === 3, "the log has the temperature it brewed at and the Aiden's own pours");

  // A recipe written for something else: the editor says what doesn't fit, and one tap fits it.
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  const edit = async (id) => { await page.getByTestId(`recipe-${id}`).getByTestId("recipe-toggle").click(); await page.getByTestId(`recipe-${id}`).getByRole("button", { name: "Edit", exact: true }).click(); await page.getByTestId("aiden-fit").waitFor(); };
  const hand = await request("POST", "recipes", { name: "Hand pour", brewerId: aiden.id, method: "batch", doseG: 15, waterG: 255, tempC: 100,
    steps: [{ atSec: 0, label: "Bloom", targetWaterG: 45 }, { atSec: 40, label: "Pour", targetWaterG: 120 }, { atSec: 110, label: "Pour", targetWaterG: 255 }, { atSec: 120, label: "Swirl", targetWaterG: null }] });
  await page.reload();
  await edit(hand.id);
  ok(/255 g of water[\s\S]*Swirl[\s\S]*closest to pour-over/.test(await page.getByTestId("aiden-fit").innerText()), "the editor lists what the Aiden can't do");
  await page.getByTestId("aiden-fit").scrollIntoViewIfNeeded();
  await fits("editor-misfit");
  await page.getByTestId("aiden-make-fit").click();
  await page.getByText("Fits the Aiden: single-serve basket").waitFor();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByTestId("aiden-fit").waitFor({ state: "detached" });
  const fitted = (await request("GET", "recipes")).find((r) => r.id === hand.id);
  ok(fitted.waterG === 260 && fitted.tempC === 99 && fitted.method === "pourover" && fitted.steps.length === 3 && fitted.steps.at(-1).targetWaterG === 260, "Make it fit: 260 g, 99 °C, the pour-over grind, a bloom and even pulses");
  await openBrew(hand.id);
  await page.getByTestId("aiden-setup-send").click();
  await page.getByTestId("aiden-send").click();
  await brew.waitFor();
  ok(/single-serve basket[\s\S]*one green dot[\s\S]*mug[\s\S]*Guided Brew[\s\S]*260 ml[\s\S]*Hand pour/.test(await brew.innerText()), "single serve: the cone basket, one green dot, a mug, 260 ml");
  await fits("aiden-single");

  // A full tank at 1:16 is more coffee than the batch basket takes.
  const full = await request("POST", "recipes", { name: "Full tank", brewerId: aiden.id, method: "batch", doseG: 93.8, waterG: 1500, tempC: 94, steps: [{ atSec: 0, label: "Bloom", targetWaterG: 188 }, { atSec: 45, label: "Pulse", targetWaterG: 1500 }] });
  await openBrew(full.id);
  ok(/93\.8 g of coffee.*82\.5 g/.test(await page.getByTestId("aiden-dose-note").innerText()), "too much coffee for the batch basket is said");
  await fits("setup-full");
  await page.getByTestId("aiden-water-note").getByRole("button", { name: /^1300 ml/ }).click();
  await shows("#sd-dose", "81.3");
  ok(await page.inputValue("#sd-dose") === "81.3" && await page.getByTestId("aiden-dose-note").count() === 0, "and the largest batch that fits is a tap away");

  // Cold brew is the Aiden's own profile.
  const cold = await request("POST", "recipes", { name: "Cold", brewerId: aiden.id, method: "coldbrew", doseG: 100, waterG: 1000, tempC: null, steps: [{ atSec: 0, label: "Pour", targetWaterG: 1000 }] });
  await openBrew(cold.id);
  ok(await page.getByTestId("aiden-setup-send").count() === 0 && await page.getByTestId("aiden-dose-note").count() === 0, "cold brew: nothing to send, up to 110 g");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  ok(/choose Cold Brew/.test(await brew.innerText()), "cold brew: the Aiden's own profile");

  // An AI recommendation for the Aiden: saved first, so its profile can be sent, once and without a second recipe.
  await page.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, using: "household", researchSupported: false } }));
  await page.route("**/api/inventory/*/recommend-brew", (r) => r.fulfill({ json: { name: "Suggested", brewerId: aiden.id, brewerName: aiden.name, grinderId: null, grinderName: null, method: "pourover", coffee: "Coffee", doseG: 20, waterG: 320, tempC: 94,
    grindSetting: null, grindSecondary: null, notes: "", steps: [{ label: "Bloom", detail: null, atSec: 0, targetWaterG: 60 }, { label: "Pulse 1", detail: null, atSec: 40, targetWaterG: 190 }, { label: "Pulse 2", detail: null, atSec: 70, targetWaterG: 320 }] } }));
  await page.goto(`${base}/#/brew/stash`);
  await page.reload();
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.getByText("Fits the Aiden: single-serve basket").waitFor();
  await page.getByRole("button", { name: "Save and brew" }).click();
  await page.getByTestId("aiden-setup-send").click();
  await page.getByTestId("aiden-send").click();
  await brew.waitFor();
  ok((await request("GET", "recipes")).filter((r) => r.name === "Suggested" && r.aidenProfile?.deviceProfileId).length === 1, "a recommendation: Save and brew, Send to Aiden, brew");

  // Without a Fellow account: straight on, with the settings to enter by hand.
  await request("DELETE", "aiden/account");
  await openBrew(full.id);
  await page.getByTestId("aiden-card-send").waitFor();
  await page.getByRole("button", { name: "Ready to brew" }).click();
  ok(/Ratio 1:16/.test(await page.getByTestId("aiden-by-hand").innerText()), "no account: the profile's settings to enter by hand");
  await fits("aiden-by-hand");

  // Cups, and your own amounts.
  await page.goto(`${base}/#/more/settings/brewing`);
  await page.reload();
  await page.selectOption("#aw-units", "cups");
  await page.locator("#aw-cup").waitFor();
  ok(await page.inputValue("#aw-list") === "1–10 by 0.5", "cups: 1 to 10 in halves");
  await page.fill("#aw-list", "nonsense");
  await page.locator("#aw-list").blur();
  await page.getByText("Write each range like").waitFor();
  await page.fill("#aw-list", "1-10 by 1");
  await page.locator("#aw-list").blur();
  await page.getByRole("button", { name: "Use the default amounts" }).waitFor();
  ok((await request("GET", "setup")).settings.aidenWater.cups[0].step === 1, "your own amounts are saved");
  await page.getByRole("button", { name: "Use the default amounts" }).click();
  await page.getByRole("button", { name: "Use the default amounts" }).waitFor({ state: "detached" });
  await page.getByTestId("aiden-water-settings").scrollIntoViewIfNeeded();
  await fits("settings");
  await openBrew(recipe.id);
  ok(/4½ cups \(675 ml\)/.test(await page.getByTestId("aiden-water-note").innerText()), "Brew setup then speaks in cups");
  // The recipe editor offers the amounts too, and a tap keeps the ratio.
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${recipe.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByTestId("aiden-make-fit").click();
  await page.getByText("Fits the Aiden: batch basket").waitFor();
  await shows("#re-water", "675");
  ok(await page.inputValue("#re-water") === "675" && await page.inputValue("#re-dose") === "42.2", "the recipe editor fits it to a cup amount, at 1:16");
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`${passed} passed, 0 failed`);
} finally { await browser.close(); await stub.close(); }
