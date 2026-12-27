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
  await page.evaluate(() => localStorage.removeItem("brewlab.activeBrew")); // an unfinished brew would reopen
  await page.reload();
  const card = page.getByTestId(`recipe-${id}`);
  await card.getByTestId("recipe-brew").click();
  await page.getByTestId("aiden-setup").waitFor();
};
const brew = page.getByTestId("aiden-brew");
/** Send from Brew setup: it goes by itself, unless there are changes to look at first. */
const send = async () => {
  await page.getByTestId("aiden-setup-send").click();
  await page.locator('[data-testid="aiden-brew"], [data-testid="aiden-fit"]').first().waitFor();
  if (await page.getByTestId("aiden-fit").count()) await page.getByTestId("aiden-send").click();
  await brew.waitFor();
};
try {
  const aiden = await request("POST", "gear/from-catalog", { catalogId: "fellow-aiden" });
  const recipe = await request("POST", "recipes", { name: "Big Batch", brewerId: aiden.id, method: "batch", doseG: 40, waterG: 640, tempC: 94,
    steps: [{ atSec: 0, label: "Bloom", targetWaterG: 120 }, { atSec: 45, label: "Pulse 1", targetWaterG: 380 }, { atSec: 90, label: "Pulse 2", targetWaterG: 640 }] });
  await request("PUT", "aiden/account", { email: "pat@example.com", password: "correct horse" });

  await openBrew(recipe.id);
  ok(/isn't on your Aiden yet/.test(await page.getByTestId("aiden-setup").innerText()), "Brew setup says it isn't on the Aiden yet");
  ok(/can't be set to 40 g of coffee with 640 g/.test(await page.getByTestId("aiden-water-note").innerText()) && await page.inputValue("#sd-water") === "650" && await page.inputValue("#sd-dose") === "40.6", "640 g: it starts from 650 ml with 40.6 g, and says so");
  ok(await page.getByRole("heading", { name: "Steps" }).count() === 0, "no pours to edit: the Aiden does them");
  await page.getByTestId("aiden-water-note").scrollIntoViewIfNeeded();
  await fits("setup");
  await page.getByTestId("aiden-setup-send").click();
  await page.getByTestId("aiden-fit").waitFor();
  ok(/640 g → 650 g/.test(await page.getByTestId("aiden-fit").innerText()) && stub.state.profiles.size === 0, "what the recipe needs for the Aiden is said before it's sent");
  await page.getByTestId("aiden-send").click();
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
  ok((await request("GET", "recipes")).find((r) => r.id === recipe.id).waterG === 650, "the recipe is what the Aiden has");

  // On the Aiden already: straight on. A changed profile: Update.
  await openBrew(recipe.id);
  ok(await page.getByTestId("aiden-setup-send").count() === 0 && /was sent to Kitchen Aiden/.test(await page.getByTestId("aiden-setup").innerText()), "already on the Aiden: no need to send");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await brew.waitFor();
  await page.getByRole("button", { name: "Use the pour timer instead" }).click();
  await page.getByTestId("clock").waitFor();
  ok(true, "the pour timer is still a tap away");
  // By hand: the timer has the pours its screen showed, and the log doesn't say the Aiden ran.
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.locator("#lg-water").waitFor({ state: "detached" });
  const handBrew = (await request("GET", "brews"))[0], pours = (b) => b.steps.map((x) => x.targetWaterG);
  ok(handBrew.id !== saved.id && handBrew.aidenProgram == null && saved.aidenProgram != null && handBrew.timeline != null, "timed by hand: a pour record, no Aiden program");
  ok(JSON.stringify(pours(handBrew)) === JSON.stringify(pours(saved)), `the same pours the Aiden would do (${pours(handBrew)})`);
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
  if (await page.getByTestId("aiden-setup-send").count()) { await send(); await page.getByRole("button", { name: "Back", exact: true }).last().click(); }
  await page.fill("#sd-temp", String(Number(await page.inputValue("#sd-temp")) + 4));
  await page.locator("#sd-temp").blur();
  ok(/The Aiden is set to .* this brew says /.test(await page.getByTestId("aiden-temp-note").innerText()), "another temperature: the card says what the Aiden is set to");
  await send();
  const hotter = (await request("GET", "recipes")).find((r) => r.id === recipe.id);
  ok(hotter.aidenProfile.profile.bloomTemperature > 95 && hotter.tempC === 94 && stub.state.profiles.size === 1, "Update on Aiden changes the profile's temperatures, on the same profile; the recipe keeps its own");
  await page.getByTestId("aiden-log").click();
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.locator("#lg-water").waitFor({ state: "detached" });
  const hotBrew = (await request("GET", "brews"))[0];
  ok(hotBrew.tempC > 95 && hotBrew.steps[0].label === "Bloom" && hotBrew.steps.at(-1).targetWaterG === 650 && hotBrew.steps.length === 3, "the log has the temperature it brewed at and the Aiden's own pours");

  // A recipe written for something else: the editor fits it and says what changed; nothing is saved until Save.
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  const edit = async (id) => { await page.getByTestId(`recipe-${id}`).getByTestId("recipe-toggle").click(); await page.getByTestId(`recipe-${id}`).getByRole("button", { name: "Edit", exact: true }).click(); await page.getByTestId("aiden-fit").waitFor(); };
  const hand = await request("POST", "recipes", { name: "Hand pour", brewerId: aiden.id, method: "batch", doseG: 15, waterG: 255, tempC: 100,
    steps: [{ atSec: 0, label: "Bloom", targetWaterG: 45 }, { atSec: 40, label: "Pour", targetWaterG: 120 }, { atSec: 110, label: "Pour", targetWaterG: 255 }, { atSec: 120, label: "Swirl", targetWaterG: null }] });
  await page.reload();
  await edit(hand.id);
  const bloom = await page.locator("input.switch[id$='-bloom']").boundingBox();
  ok(Math.abs(bloom.width - 51) < 1 && Math.abs(bloom.height - 31) < 1, `the Bloom switch is a switch, not a bar (${Math.round(bloom.width)}×${Math.round(bloom.height)})`);
  ok(/255 g → 260 g[\s\S]*pour-over[\s\S]*Swirl/.test(await page.getByTestId("aiden-fit").innerText()), "the editor lists what changed to fit the Aiden");
  await page.getByTestId("aiden-fit").scrollIntoViewIfNeeded();
  await fits("editor-misfit");
  await page.getByTestId("aiden-program").scrollIntoViewIfNeeded();
  await fits("editor-program");
  await page.getByTestId("aiden-each-temp").click();
  await page.getByTestId("aiden-apart").click();
  await page.getByTestId("aiden-other-basket").scrollIntoViewIfNeeded();
  await fits("editor-each");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByTestId("aiden-fit").waitFor({ state: "detached" });
  const fitted = (await request("GET", "recipes")).find((r) => r.id === hand.id);
  ok(fitted.waterG === 260 && fitted.tempC === 99 && fitted.method === "pourover" && fitted.steps.length === 3 && fitted.steps.at(-1).targetWaterG === 260, "saved: 260 g, 99 °C, the pour-over grind, a bloom and even pulses");
  await openBrew(hand.id);
  await send();
  ok(/single-serve basket[\s\S]*one green dot[\s\S]*mug[\s\S]*Guided Brew[\s\S]*260 ml[\s\S]*Hand pour/.test(await brew.innerText()), "single serve: the cone basket, one green dot, a mug, 260 ml");
  await fits("aiden-single");

  const saveBrew = async () => { await page.getByRole("button", { name: "Save brew" }).click(); await page.locator("#lg-water").waitFor({ state: "detached" }); return (await request("GET", "brews"))[0]; };
  // The basket switch: 450 ml as a batch, for one brew.
  await openBrew(hand.id);
  const basketIs = async (k) => (await page.getByTestId(`sd-basket-${k}`).getAttribute("aria-pressed")) === "true";
  ok(await basketIs("ss"), "Brew setup starts on the recipe's basket");
  await page.getByTestId("sd-basket-batch").click();
  await shows("#sd-water", "450");
  ok(await basketIs("batch") && /^Batch basket/.test(await page.getByTestId("aiden-setup-program").innerText()), "switching to batch moves the water to its smallest amount");
  await page.getByTestId("sd-basket-batch").scrollIntoViewIfNeeded();
  await fits("setup-basket");
  await page.reload();
  await page.getByTestId("sd-basket-batch").waitFor();
  ok(await basketIs("batch"), "the basket is kept over a reload");
  await page.getByRole("button", { name: "Ready to brew" }).click(); // both baskets have the same pulses, so it's on the Aiden already
  ok(/blue batch basket[\s\S]*three blue dots[\s\S]*carafe[\s\S]*450 ml/.test(await brew.innerText()), "at the machine: the batch basket, three blue dots, the carafe, 450 ml");
  await page.getByTestId("aiden-log").click();
  const small = await saveBrew();
  ok(small.waterG === 450 && small.method === "batch", "the log has it as a batch");
  await openBrew(hand.id);
  ok(await page.locator("#sd-water option").last().getAttribute("value") === "450" && await page.locator("#sd-dose").inputValue() === "15.3", "next time it starts on the recipe's basket again, with only its amounts");

  // A full tank at 1:16 is more coffee than the batch basket takes.
  const full = await request("POST", "recipes", { name: "Full tank", brewerId: aiden.id, method: "batch", doseG: 93.8, waterG: 1500, tempC: 94, steps: [{ atSec: 0, label: "Bloom", targetWaterG: 188 }, { atSec: 45, label: "Pulse", targetWaterG: 1500 }] });
  await openBrew(full.id);
  ok(await page.inputValue("#sd-water") === "1500" && await page.inputValue("#sd-ratio") === "18.5" && await page.inputValue("#sd-dose") === "81.1" && await page.getByTestId("aiden-water-note").count() === 1, "a full tank keeps its water, at the strongest ratio the basket holds");
  await page.fill("#sd-dose", "93.8");
  await page.locator("#sd-dose").blur();
  ok(await page.getByTestId("aiden-setup-send").isDisabled() && await page.getByTestId("aiden-skip").count() === 0 && await page.getByTestId("log-without-timer").isEnabled(), "too much coffee can't be sent or brewed, only logged");
  ok(/82\.5 g of coffee/.test(await page.getByTestId("aiden-dose-note").innerText()), "too much coffee for the batch basket is said");
  await fits("setup-full");
  await page.selectOption("#sd-ratio", "18.5");
  await page.fill("#sd-dose", "80");
  await page.getByTestId("aiden-dose-note").waitFor({ state: "detached" });
  ok(await page.getByTestId("aiden-setup-send").isEnabled(), "less coffee, and it goes on");

  // Cold brew is the Aiden's own profile.
  const cold = await request("POST", "recipes", { name: "Cold", brewerId: aiden.id, method: "coldbrew", doseG: 100, waterG: 1000, tempC: null, steps: [{ atSec: 0, label: "Pour", targetWaterG: 1000 }] });
  await openBrew(cold.id);
  ok(await page.getByTestId("aiden-setup-send").count() === 0 && await page.getByTestId("aiden-dose-note").count() === 0, "cold brew: nothing to send, up to 110 g");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  ok(/choose Cold Brew/.test(await brew.innerText()), "cold brew: the Aiden's own profile");
  await page.getByTestId("aiden-log").click();
  const coldBrew = await saveBrew();
  ok(coldBrew.tempC === null && coldBrew.steps.length === 0, "its log makes up no temperature or pours");
  const tooCold = await request("POST", "recipes", { name: "Too much cold", brewerId: aiden.id, method: "coldbrew", doseG: 120, waterG: 1500, tempC: null, steps: [] });
  await openBrew(tooCold.id);
  ok(Number(await page.inputValue("#sd-dose")) <= 110 && await page.getByTestId("aiden-water-note").count() === 1 && await page.locator("#sd-ratio").count() === 0, "too much cold brew: it starts from a batch that fits, with no ratio to pick");
  await page.fill("#sd-dose", "120");
  await page.getByTestId("aiden-dose-note").waitFor();
  ok(await page.getByRole("button", { name: "Ready to brew" }).isDisabled(), "120 g of cold brew is over its limit too");

  // The first send carries the temperature typed for this brew; the usual profile is kept and comes back next time.
  const recipeOf = async (id) => (await request("GET", "recipes")).find((r) => r.id === id);
  const setTemp = async (n) => { await page.fill("#sd-temp", String(n)); await page.locator("#sd-temp").blur(); };
  const cone = await request("POST", "recipes", { name: "Cone", brewerId: aiden.id, method: "pourover", doseG: 28.1, waterG: 450, tempC: 94, steps: [{ atSec: 0, label: "Bloom", targetWaterG: 56 }, { atSec: 40, label: "Pulse 1", targetWaterG: 253 }, { atSec: 70, label: "Pulse 2", targetWaterG: 450 }] });
  await openBrew(cone.id);
  const f = (c) => Math.round((c * 9 / 5 + 32) * 10) / 10, unit = /°F/.test(await page.locator("label[for=sd-temp]").innerText()) ? f : (c) => c;
  await setTemp(unit(97));
  ok(/Sending changes this recipe on your Aiden.*offers to put it back/.test(await page.getByTestId("aiden-temp-note").innerText()), "the card says it's changed for this brew before it's sent");
  await page.getByTestId("aiden-temp-note").scrollIntoViewIfNeeded();
  await fits("setup-one-off");
  await send();
  let c1 = await recipeOf(cone.id);
  ok(c1.aidenProfile.profile.ssPulseTemperatures[0] === 97 && c1.aidenProfile.oneOff.ssPulseTemperatures[0] === 94 && c1.tempC === 94, "97 is sent the first time; the usual 94 is kept");
  // What the log says is what ran, even if the profile is edited meanwhile and the page reloads.
  await request("PUT", `recipes/${cone.id}/aiden`, { profile: { ...c1.aidenProfile.profile, ssPulseTemperatures: [91, 91], bloomTemperature: 91 }, oneOff: c1.aidenProfile.oneOff });
  await page.reload();
  await brew.waitFor();
  await page.getByTestId("aiden-log").click();
  ok((await saveBrew()).tempC === 97, "the log has the program that ran, not one edited since");
  await request("PUT", `recipes/${cone.id}/aiden`, { profile: c1.aidenProfile.profile, oneOff: c1.aidenProfile.oneOff });
  await request("POST", `aiden/recipes/${cone.id}/send`, {});
  await openBrew(cone.id);
  ok(/still has the settings you changed for an earlier brew/.test(await page.getByTestId("aiden-setup").innerText()), "next time, Brew setup says the trial's profile is still there");
  await fits("setup-put-back");
  await send();
  c1 = await recipeOf(cone.id);
  ok(c1.aidenProfile.profile.ssPulseTemperatures[0] === 94 && c1.aidenProfile.oneOff == null, "and puts the usual one back");

  // Across 450 ml: the other basket's temperatures, grind range and category. Locked water waits for a choice.
  await request("PUT", `recipes/${cone.id}/aiden`, { profile: { ...c1.aidenProfile.profile, batchPulseTemperatures: [90, 89] } });
  await openBrew(cone.id);
  await page.getByTestId("sd-basket-batch").click();
  await page.selectOption("#sd-water", "500");
  ok(/batch basket/.test(await page.getByTestId("aiden-grind-note").innerText()), "500 g: the grind note says it's the other basket");
  await setTemp(unit(97));
  await send();
  ok((await recipeOf(cone.id)).aidenProfile.profile.batchPulseTemperatures.join() === "97,96", "97 is the batch basket's first pulse");
  await page.getByTestId("aiden-log").click();
  const crossed = await saveBrew();
  ok(crossed.method === "batch" && crossed.tempC === 97 && /96°C/.test(crossed.steps.at(-1).detail), "the log: batch grind category, 97, and each pulse's temperature");

  // The ratio is the profile's: another one is sent for this brew. Your own coffee isn't: the Aiden keeps its settings.
  await request("PUT", "recipes/" + cone.id, { ...(await recipeOf(cone.id)), doseG: 20, waterG: 320, method: "pourover" });
  await openBrew(cone.id);
  ok(await page.inputValue("#sd-water") === "320" && await page.inputValue("#sd-ratio") === "16" && await page.inputValue("#sd-dose") === "20" && await page.getByTestId("lock-water").count() === 0, "Brew setup: water and ratio to pick, the coffee filled in");
  await page.selectOption("#sd-ratio", "17");
  await shows("#sd-dose", "18.8");
  await page.fill("#sd-dose", "18");
  await page.locator("#sd-dose").blur();
  ok(/ask for 18\.8 g\. With 18 g this brews at 1:17\.8/.test(await page.getByTestId("aiden-weighed").innerText()) && await page.inputValue("#sd-ratio") === "17" && await page.inputValue("#sd-water") === "320", "your own coffee: the water and ratio stay, and the real ratio is said");
  await fits("setup-weighed");
  await page.reload();
  await shows("#sd-ratio", "17");
  ok(await page.inputValue("#sd-dose") === "18", "both are kept over a reload");
  await send();
  c1 = await recipeOf(cone.id);
  ok(c1.aidenProfile.profile.ratio === 17 && c1.aidenProfile.oneOff.ratio === 16 && c1.doseG === 20, "1:17 is sent for this brew; the recipe keeps 1:16");
  ok(/set to 1:17, so it will ask for 18\.8 g/.test(await page.getByTestId("aiden-ratio-note").innerText()), "at the machine: what it asks for, and to use yours");
  await page.getByTestId("aiden-log").click();
  const own = await saveBrew(), bloomG = own.steps[0].targetWaterG;
  ok(own.doseG === 18 && own.waterG === 320 && Math.abs(bloomG - (320 / 17) * c1.aidenProfile.profile.bloomRatio) <= 1, "the log: the coffee you used, and the bloom the Aiden poured for 1:17");
  await openBrew(cone.id);
  await page.fill("#sd-dose", "25");
  await page.locator("#sd-dose").blur();
  await page.selectOption("#sd-water", "300");
  await shows("#sd-dose", "18.8");
  ok(await page.inputValue("#sd-ratio") === "16" && await page.getByTestId("aiden-weighed").count() === 0, "another water amount works the coffee out again");
  await send();
  ok((await recipeOf(cone.id)).aidenProfile.oneOff == null, "and the recipe's own ratio goes back on the Aiden");

  // A trial of fewer pulses changes the profile, and is judged by what ran.
  const bagless = await request("POST", "recipes", { name: "Pulses", brewerId: aiden.id, method: "pourover", doseG: 20, waterG: 320, tempC: 94, steps: [{ atSec: 0, label: "Bloom", targetWaterG: 40 }, { atSec: 40, label: "Pulse 1", targetWaterG: 180 }, { atSec: 70, label: "Pulse 2", targetWaterG: 320 }] });
  await request("PUT", "settings", { brewAdvice: { enabled: false, when: "always", belowRating: 4, useAi: false } });
  const poor = await request("POST", "brews", { recipeId: bagless.id, brewerId: aiden.id, method: "pourover", doseG: 20, waterG: 320, tempC: 94, rating: 2, processTags: ["too many pours"], steps: [{ atSec: 0, label: "Bloom", targetWaterG: 40 }, { atSec: 40, label: "Pulse 1", targetWaterG: 180 }, { atSec: 70, label: "Pulse 2", targetWaterG: 320 }] });
  const advice = await request("POST", `brews/${poor.id}/suggestion`, {});
  ok(advice.advice.changes[0].pulses === 1, "too many pours on an Aiden: one pulse instead of two");
  await openBrew(bagless.id);
  await page.getByTestId("trial-preview").getByText("Pulses: 2 → 1").waitFor();
  await page.getByTestId("next-time-apply").click();
  await page.getByTestId("trial-applied").waitFor();
  await send();
  ok([...stub.state.profiles.values()].find((x) => x.title === "Pulses").ssPulsesNumber === 1, "the trial's one pulse is on the Aiden");
  await page.getByTestId("aiden-log").click();
  await page.getByRole("button", { name: /^2 star/ }).first().click().catch(() => {});
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.locator("#lg-water").waitFor({ state: "detached" });
  const tried = (await request("GET", "brews"))[0];
  if (tried.rating == null) await request("PUT", `brews/${tried.id}`, { rating: 1 });
  ok((await request("GET", `brews/${tried.id}/follow-up`))?.changes[0].pulses === 1, "and the follow-up knows it was tried");
  await page.goto(`${base}/#/brew/log/brew-${tried.id}`);
  await page.reload();

  // Removed on the Aiden, disconnected elsewhere, and an uncertain send: the way on is always on screen.
  await page.goto(`${base}/#/brew/recipes`);
  const inView = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  await openBrew(cone.id);
  if (await page.getByTestId("aiden-setup-send").count()) await send(); else await page.getByRole("button", { name: "Ready to brew" }).click();
  await brew.waitFor();
  const mine = (await recipeOf(cone.id)).aidenProfile.deviceProfileId;
  stub.state.profiles.delete(mine);
  await page.getByTestId("aiden-resend").click();
  await page.getByTestId("aiden-sheet").waitFor({ state: "detached" });
  const again = (await recipeOf(cone.id)).aidenProfile.deviceProfileId;
  ok(again !== mine && stub.state.profiles.has(again) && await brew.isVisible(), "removed on the Aiden: Send it again, and back to the steps");
  // Every way back goes to Brew setup, with the brew as it was, also after a reload.
  for (const [name, back] of [["the title's Back", () => page.getByRole("button", { name: "Back", exact: true }).first().click()], ["the Back gesture", () => page.goBack()], ["the button below", () => page.getByRole("button", { name: "Back", exact: true }).last().click()], ["the title's Back after a reload", async () => { await page.reload(); await brew.waitFor(); await page.getByRole("button", { name: "Back", exact: true }).first().click(); }]]) {
    await brew.waitFor();
    await back();
    await page.getByTestId("aiden-setup").waitFor();
    ok(await brew.count() === 0, `${name} returns to Brew setup`);
    await page.getByRole("button", { name: "Ready to brew" }).click();
  }
  await brew.waitFor();
  const lost = await request("POST", "recipes", { ...bagless, id: undefined, aidenProfile: undefined, name: "Lost reply" });
  await openBrew(lost.id);
  stub.state.dropCreateResponse = true;
  await page.getByTestId("aiden-setup-send").click();
  const retry = page.getByRole("button", { name: "I checked · try again" });
  await retry.waitFor();
  await page.waitForTimeout(300);
  ok(await inView(retry), "an uncertain send: Try again is on screen");
  await request("DELETE", "aiden/account");
  await retry.click();
  await page.locator("#ap-email").waitFor();
  await page.waitForTimeout(300);
  ok(await inView(page.locator("#ap-email")), "disconnected elsewhere: the sign-in form comes up, on screen");
  await request("PUT", "aiden/account", { email: "pat@example.com", password: "correct horse" });

  // An AI recommendation for the Aiden: saved first, so its profile can be sent, once and without a second recipe.
  await page.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, using: "household", researchSupported: false } }));
  await page.route("**/api/inventory/*/recommend-brew", (r) => r.fulfill({ json: { name: "Suggested", brewerId: aiden.id, brewerName: aiden.name, grinderId: null, grinderName: null, method: "pourover", coffee: "Coffee", doseG: 20, waterG: 320, tempC: 94,
    grindSetting: null, grindSecondary: null, notes: "", steps: [{ label: "Bloom", detail: null, atSec: 0, targetWaterG: 60 }, { label: "Pulse 1", detail: null, atSec: 40, targetWaterG: 190 }, { label: "Pulse 2", detail: null, atSec: 70, targetWaterG: 320 }] } }));
  await page.goto(`${base}/#/brew/stash`);
  await page.reload();
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.getByTestId("aiden-program").waitFor();
  await page.getByRole("button", { name: "Save and brew" }).click();
  await send();
  ok((await request("GET", "recipes")).filter((r) => r.name === "Suggested" && r.aidenProfile?.deviceProfileId).length === 1, "a recommendation: Save and brew, Send to Aiden, brew");

  // The rest of Brewlab knows about it too. The assistant gets what Brew setup has on screen: basket, ratio and pulses.
  const one = await request("POST", "recipes", { name: "One cup", brewerId: aiden.id, method: "pourover", doseG: 20, waterG: 320, tempC: 94, steps: [] });
  let asked = null;
  await page.route("**/api/assistant", (r) => { asked = r.request().postDataJSON(); return r.fulfill({ json: { answer: "Fine.", sources: [], warnings: [], lookups: [], brews: [], recipes: [], gear: [], bags: [], waters: [], actions: [] } }); });
  await openBrew(one.id);
  await page.selectOption("#sd-water", "450");
  await page.getByTestId("ask-setup").click();
  await page.locator("#assistant-message").fill("Is this strong?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("Fine.", { exact: true }).waitFor();
  ok(asked.focus.setup.aidenBasket === "ss" && asked.focus.setup.aidenRatio === 16 && asked.focus.setup.waterG === 450, "the assistant is told the basket and ratio on screen");
  // Log a brew with more water than the recipe's basket takes: logged as the batch basket.
  await page.goto(`${base}/#/brew/log`);
  await page.reload();
  await page.getByRole("button", { name: "Log a brew" }).first().click();
  await page.selectOption("#bl-recipe", String(one.id));
  await page.fill("#bl-water", "900");
  const logged = page.waitForResponse((r) => r.url().endsWith("/api/brews") && r.request().method() === "POST");
  await page.getByRole("dialog").getByRole("button", { name: /^(Save|Log)/ }).last().click();
  const big = await (await logged).json();
  ok(big.waterG === 900 && big.method === "batch", "Log a brew: 900 g is the batch basket, whatever the recipe's is");
  // The coffee page: nothing about pouring by hand for a machine that pours.
  // The form's history entry goes as it closes: moving on before that would be undone by it.
  await page.getByRole("heading", { name: "Log a brew" }).waitFor({ state: "detached" });
  await page.waitForFunction(() => !document.querySelector("[role=dialog]") && !history.state?.brewlabDialogDepth);
  const lot = await request("POST", "inventory", { name: "Machine lot" });
  for (const day of [1, 2]) await request("POST", "brews", { inventoryId: lot.id, coffee: "Machine lot", brewerId: aiden.id, method: "pourover", doseG: 20, waterG: 320, rating: 2.5, processTags: ["dry spots"], brewedAt: `2026-01-0${day}T08:00:00.000Z` });
  await page.goto(`${base}/#/brew/stash/bag-${lot.id}`);
  await page.reload();
  const nextCup = await page.getByTestId("dial-next").first().innerText();
  ok(!/swirl|pour/i.test(nextCup), "the coffee page's Next cup has no hand pouring for an Aiden");

  // Without a Fellow account: straight on, with the settings to enter by hand.
  await request("DELETE", "aiden/account");
  await openBrew(full.id);
  await page.getByTestId("aiden-card-send").waitFor();
  await page.getByRole("button", { name: "Ready to brew" }).click();
  ok(/Ratio 1:18\.5/.test(await page.getByTestId("aiden-by-hand").innerText()), "no account: the profile's settings to enter by hand");
  await fits("aiden-by-hand");
  // By hand, from a recipe the Aiden can't follow: the log has the settings listed, not the recipe's swirl and 100 °C.
  const swirl = await request("POST", "recipes", { name: "Swirl", brewerId: aiden.id, method: "pourover", doseG: 20, waterG: 320, tempC: 100, steps: [{ atSec: 0, label: "Bloom and swirl", targetWaterG: 60 }, { atSec: 95, label: "Swirl again", targetWaterG: null }, { atSec: 120, label: "Pour", targetWaterG: 320 }] });
  await openBrew(swirl.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByTestId("aiden-log").click();
  const byHand = await saveBrew();
  ok(byHand.tempC === 99 && byHand.steps.map((x) => x.label).join() === "Bloom,Pour", "by hand: the log has the program that was entered");

  // Cups, and your own amounts.
  await page.goto(`${base}/#/more/settings/brewing-aiden`);
  await page.reload();
  await page.selectOption("#aw-units", "cups");
  await page.locator("#aw-cup").waitFor();
  ok(await page.inputValue("#aw-list") === "1–3 by 0.5" && await page.inputValue("#aw-list-batch") === "3–10 by 0.5", "cups in halves: up to 3 for single serve, from 3 for a batch");
  await page.fill("#aw-list", "nonsense");
  await page.locator("#aw-list").blur();
  await page.getByText("Write each range like").waitFor();
  await page.fill("#aw-list", "1-4 by 1");
  await page.locator("#aw-list").blur();
  await page.getByText("takes up to 450 ml").waitFor();
  await page.fill("#aw-list", "1-3 by 1");
  await page.fill("#aw-list-batch", "3-12 by 1");
  await page.locator("#aw-list-batch").blur();
  await page.getByText("tank holds 1500 ml").waitFor();
  await page.fill("#aw-list-batch", "3-10 by 1");
  await page.locator("#aw-list-batch").blur();
  await page.getByRole("button", { name: "Use the default amounts" }).waitFor();
  await page.waitForFunction(async () => { const w = (await (await fetch("/api/setup")).json()).settings.aidenWater; return w.cups?.[0].step === 1 && w.cupsBatch?.[0].step === 1; });
  ok(true, "your own amounts are saved, for each basket");
  await page.getByRole("button", { name: "Use the default amounts" }).click();
  await page.getByRole("button", { name: "Use the default amounts" }).waitFor({ state: "detached" });
  await page.getByTestId("aiden-water-settings").scrollIntoViewIfNeeded();
  await fits("settings");
  await openBrew(recipe.id);
  ok(/4½ cups \(675 ml\)/.test(await page.locator("#sd-water option:checked").innerText()), "Brew setup then speaks in cups");
  // The recipe editor offers those amounts, at the same ratio.
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${recipe.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  await shows("#re-water", "675");
  ok(await page.locator("#re-dose").innerText() === "42.2 g" && /650 g → 675 g/.test(await page.getByTestId("aiden-fit").innerText()), "the recipe editor fits it to a cup amount, at 1:16");
  // Another brewer's recipe: opening the ratio's explanation leaves the boxes where they are, with the text full width under them.
  await page.selectOption("#re-brewer", (await request("GET", "gear")).find((g) => g.type === "brewer" && !g.profiles).id);
  await page.locator("#re-dose").scrollIntoViewIfNeeded();
  const row = page.locator(".ratio-fields"), at = async () => { const b = await row.locator("#re-dose").boundingBox(), r = await row.boundingBox(); return Math.round(b.y - r.y); };
  const before = await at();
  await row.locator(".info-btn").click();
  const panel = await row.locator(".info-panel").boundingBox(), whole = await row.boundingBox();
  ok(await at() === before && panel.width > whole.width * 0.85, "the ratio's explanation opens full width, below the boxes");
  await fits("editor-ratio-info");
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`${passed} passed, 0 failed`);
} finally { await browser.close(); await stub.close(); }
