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
  ok(stub.state.profiles.size === 1 && /profile Big Batch/.test(text), "Send to Aiden sends it and goes on to the Aiden's screen");
  ok(/Set the water to 650 ml/.test(text) && /Grind 40\.6 g/.test(text) && /batch basket/.test(text), "it says what to do: 40.6 g, 650 ml, the batch basket");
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
  await page.getByTestId("aiden-water-note").getByRole("button", { name: /^4 cups/ }).click();
  ok(await page.inputValue("#re-water") === "600" && await page.inputValue("#re-dose") === "37.5" && await page.getByTestId("aiden-water-note").count() === 0, "the recipe editor moves both, at 1:16");
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`${passed} passed, 0 failed`);
} finally { await browser.close(); await stub.close(); }
