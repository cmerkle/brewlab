// Recipes for a Fellow Aiden, on a disposable install with demo data whose server was started with
// FELLOW_API_URL=http://127.0.0.1:3196/v1 (this script runs a stand-in for Fellow's service there; never the real one).
// Nothing Aiden-related shows until an Aiden is in the gear; then the recipe is the profile: its editor has the Aiden's settings, and sends
// it: the Fellow account connects, a brew.link is made and updated, and a brew.link imports back as a recipe.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium, devices } from "playwright";
import { startFellowStub } from "../fixtures/fellow-stub.mjs";
import { checkSpacing } from "./spacing.mjs";

const base = process.env.BASE ?? "http://127.0.0.1:3175";
const stub = await startFellowStub({ port: Number(process.env.FELLOW_STUB_PORT ?? 3196) });
const request = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.ok(r.ok, `${method} ${path}: ${r.status}`);
  return r.json();
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
// Which one to keep is asked as a recipe opens (aiden-sync.mjs covers it): decided later here.
await page.addLocatorHandler(page.getByTestId("aiden-keep"), () => page.getByRole("button", { name: "Back" }).last().click());
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed++; console.log(`✓ ${what}`); };
const openRecipe = async (id) => {
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload(); // data added through the API since the page loaded
  const card = page.getByTestId(`recipe-${id}`);
  await card.getByTestId("recipe-toggle").click();
  return card;
};
try {
  // Before there's an Aiden: nothing.
  const before = (await request("GET", "recipes"))[0];
  let card = await openRecipe(before.id);
  await card.getByRole("button", { name: /^More actions for/ }).click();
  ok(await page.getByTestId("recipe-aiden").count() === 0, "no Send to Aiden without an Aiden in the gear");
  await page.keyboard.press("Escape");
  await page.goto(`${base}/#/more/settings/brewing`);
  await page.getByTestId("settings-brewing").waitFor();
  ok(await page.getByTestId("settings-group-aiden").count() === 0, "no Fellow card in Settings without an Aiden");

  // Add the Aiden from the library and a recipe for it.
  const aiden = await request("POST", "gear/from-catalog", { catalogId: "fellow-aiden" });
  const recipe = await request("POST", "recipes", {
    name: "Holiday Batch", brewerId: aiden.id, method: "pourover", doseG: 20, waterG: 320, tempC: 94,
    steps: [{ atSec: 0, label: "Bloom to 60g", targetWaterG: 60 }, { atSec: 45, label: "Pulse to 190g", targetWaterG: 190 }, { atSec: 90, label: "Pulse to 320g", targetWaterG: 320 }],
  });
  card = await openRecipe(recipe.id);
  // The recipe is the profile: the editor has the Aiden's own settings in place of steps, and nothing else to set up.
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByTestId("aiden-program").waitFor();
  ok(await page.locator("#re-water").inputValue() === "320" && await page.locator("#re-ratio").inputValue() === "16" && await page.locator("#re-dose").innerText() === "20 g", "water, ratio and coffee: 320 ml at 1:16 is 20 g");
  ok(await page.inputValue("#ap-bratio") === "3" && await page.inputValue("#ap-bdur") === "0:45" && await page.inputValue("#ap-ss-n") === "2" && await page.inputValue("#ap-ss-int") === "0:45", "its pours are the bloom (3× for 45 s) and two pulses 45 s apart");
  ok(await page.getByRole("button", { name: "Add step" }).count() === 0 && await page.locator("#re-temp").count() === 0 && await page.getByText(/Aiden profile/).count() === 0, "no steps, second temperature or profile beside them");
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  // The ⋯ menu of an opened recipe (its button is near the left) stays on screen.
  await card.getByRole("button", { name: `More actions for ${recipe.name}` }).click();
  const box = await page.getByRole("menu").boundingBox();
  const vw = page.viewportSize().width;
  ok(box && box.x >= 0 && box.x + box.width <= vw, `the ⋯ menu stays on screen (${Math.round(box?.x)}–${Math.round(box?.x + box?.width)} of ${vw})`);
  await page.getByTestId("recipe-aiden").dispatchEvent("click");
  const sheet = page.getByTestId("aiden-sheet");
  await sheet.waitFor();
  // Connect from the sheet: a wrong password says so; the right one connects.
  // The button is in the footer and the form at the top of a long page: from the bottom, the tap brings it into view.
  const inView = (sel) => page.waitForFunction((s) => {
    const el = document.querySelector(s), foot = document.querySelector('[data-testid="aiden-sheet"]')?.closest("[role=dialog]")?.querySelector("footer, .fs-foot, .fs-footer");
    if (!el) return false;
    const b = el.getBoundingClientRect();
    return b.top >= 0 && b.bottom <= (foot?.getBoundingClientRect().top ?? innerHeight);
  }, sel, { timeout: 3000 });
  const toBottom = () => page.getByRole("button", { name: "Copy settings as text" }).scrollIntoViewIfNeeded();
  for (const again of [false, true]) {
    if (again) { await toBottom(); await page.getByTestId("aiden-connect").click(); }
    await inView("#ap-email");
    ok(await page.evaluate(() => document.activeElement?.id) === "ap-email", `the Fellow sign-in is on screen and focused${again ? " when tapped again" : ""}`);
  }
  await page.fill("#ap-email", "pat@example.com");
  await page.fill("#ap-password", "nope");
  await page.getByTestId("aiden-connect").click();
  await page.getByText("Fellow didn't accept that email and password.").waitFor();
  ok(true, "a wrong Fellow password is refused, in words");
  await page.fill("#ap-password", "correct horse");
  await page.getByTestId("aiden-connect").click();
  // Connected: it goes on by itself, since sending is what was asked for.
  const panel = page.getByTestId("aiden-link");
  await panel.waitFor();
  await checkSpacing(page, "Send to Aiden");
  await inView(".aiden-url");
  ok(true, "once connected it's sent, and the new brew.link is scrolled into view");
  ok(/brew\.link\/p\/s1x/.test(await panel.innerText()) && /Also saved on your Aiden "Kitchen Aiden" as "Holiday Batch"/.test(await panel.innerText()), "the brew.link shows, and says it's on the Aiden too");
  ok(stub.state.profiles.get("p0")?.ratio === 16, "the profile went to the Aiden");
  // Copy works over plain http on the local network too, where browsers have no clipboard API (the fallback).
  await page.evaluate(() => {
    Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
    window.__copied = null;
    document.addEventListener("copy", (e) => { window.__copied = e.target?.value ?? null; }, { once: true });
  });
  await panel.getByRole("button", { name: "Copy", exact: true }).click();
  await page.getByText("brew.link copied").waitFor();
  ok((await page.evaluate(() => window.__copied)) === "https://brew.link/p/s1x", "Copy works without the clipboard API (plain http)");
  ok(await page.getByTestId("aiden-send").count() === 0 && await page.getByTestId("aiden-done").isVisible(), "nothing to send again until something changes: Done");

  // Change it in the recipe: one button saves it and updates the same one on the Aiden.
  await page.getByTestId("aiden-done").click();
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  await page.fill("#ap-bdur", "40");
  await page.locator("#re-name").click(); // leave the time field so it commits
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  ok(/Changed since it was sent to Kitchen Aiden/.test(await page.getByTestId("recipe-aiden-link").innerText()), "saved only: the recipe says it changed since it was sent");
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  await page.fill("#re-name", "Holiday Batch 2");
  await page.getByTestId("save-send").click();
  await page.waitForFunction(() => /s2x/.test(document.querySelector("[data-testid=aiden-link]")?.textContent ?? ""));
  ok(stub.state.profiles.size === 1 && stub.state.profiles.get("p0").bloomDuration === 40 && stub.state.profiles.get("p0").title === "Holiday Batch 2", "Save and send updates the same one on the Aiden, under the recipe's name");
  await page.getByTestId("aiden-done").click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  ok(/On Kitchen Aiden: brew\.link\/p\/s2x/.test(await page.getByTestId("recipe-aiden-link").innerText()), "the recipe card says it's on the Aiden, with its brew.link");

  // Settings: the account, and import.
  await page.goto(`${base}/#/more/settings/brewing-aiden`);
  await page.reload();
  const fa = page.getByTestId("fellow-account");
  await fa.getByText("Connected as").waitFor();
  ok(/Connected as pat@example.com/.test(await fa.innerText()), "Settings shows the connected account (never the password)");
  await fa.getByRole("button", { name: "Check connection" }).click();
  await fa.getByText("Kitchen Aiden").waitFor();
  ok(true, "Check connection lists the Aiden");
  await fa.getByRole("button", { name: "Import a brew.link…" }).click();
  await page.fill("#ai-link", "https://brew.link/p/s2x");
  await page.getByRole("button", { name: "Look it up" }).click();
  await page.getByTestId("aiden-import-found").waitFor();
  ok(/Holiday Batch/.test(await page.getByTestId("aiden-import-found").innerText()), "a brew.link shows what it brews");
  ok(await page.getByTestId("ai-basket-ss").getAttribute("aria-pressed") === "true" && await page.getByTestId("ai-basket-batch").isVisible(), "the import asks which basket the recipe is for");
  await page.getByRole("button", { name: "Make a recipe" }).click();
  await page.locator("#re-name").waitFor();
  ok((await page.inputValue("#re-name")) === "Holiday Batch 2" && (await page.inputValue("#re-brewer")) === aiden.id, "it opens as a new recipe on the Aiden");
  await page.getByRole("dialog").last().getByRole("button", { name: /^Save( recipe)?$/ }).first().click();
  await page.getByText("Recipe saved").waitFor();
  const imported = (await request("GET", "recipes")).find((r) => r.name === "Holiday Batch 2" && r.id !== recipe.id);
  ok(imported?.aidenProfile?.link === "https://brew.link/p/s2x" && imported.aidenProfile.profile.bloomDuration === 40 && imported.waterG === 300 && imported.method === "pourover", "the imported recipe keeps its settings and its link");

  // The assistant (its AI faked here; the server's checks are unit-tested): a new recipe with its Aiden settings, and new ones for an existing recipe,
  // looked at in the editor.
  const P = { profileType: 0, title: "Assistant Batch", ratio: 16.5, bloomEnabled: true, bloomRatio: 2.5, bloomDuration: 40, bloomTemperature: 95,
    ssPulsesEnabled: true, ssPulsesNumber: 2, ssPulsesInterval: 35, ssPulseTemperatures: [95, 93],
    batchPulsesEnabled: true, batchPulsesNumber: 3, batchPulsesInterval: 45, batchPulseTemperatures: [95, 94, 93] };
  const none = { brews: [], recipes: [], gear: [], bags: [], waters: [], actions: [], sources: [] };
  const noRecipe = { editId: null, name: null, brewerId: null, grinderId: null, inventoryId: null, coffee: null, method: null, roastLevel: null, doseG: null, waterG: null, tempC: null, grindSetting: null, notes: null, steps: [], aidenProfile: null };
  const answers = {
    "New Aiden recipe": { ...none, recipes: [{ ...noRecipe, name: "Assistant Batch", brewerId: aiden.id, method: "batch", doseG: 20, waterG: 330, tempC: 95, aidenProfile: P,
      steps: [{ label: "Bloom", detail: null, atSec: 0, targetWaterG: 50 }, { label: "Pulse 1", detail: null, atSec: 40, targetWaterG: 190 }, { label: "Pulse 2", detail: null, atSec: 75, targetWaterG: 330 }] }] },
    "Profile for Holiday Batch": { ...none, recipes: [{ ...noRecipe, editId: recipe.id, aidenProfile: { ...P, title: "Holiday Batch" } }] },
  };
  await page.route("**/api/assistant", (route) => route.fulfill({ json: { answer: "Here you go.", warnings: [], lookups: [], ...answers[route.request().postDataJSON().messages.at(-1).text] } }));
  await page.route("**/api/ai", (route) => route.request().method() === "GET" ? route.fulfill({ json: { enabled: true, using: "household" } }) : route.continue());
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.getByRole("button", { name: "Brewlab assistant", exact: true }).click();
  const ask = async (text) => {
    const replies = await page.getByText("Here you go.").count();
    await page.locator("#assistant-message").fill(text);
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Here you go.").nth(replies).waitFor();
  };
  await ask("New Aiden recipe");
  ok(/for the Fellow Aiden/.test(await page.getByTestId("assistant-aiden").innerText()), "a recipe draft says it's set up for the Aiden");
  await page.getByRole("button", { name: /Review recipe/ }).click();
  await page.getByTestId("aiden-program").waitFor();
  ok(await page.inputValue("#re-ratio") === "16.5" && await page.inputValue("#ap-ss-t1") === "93" && await page.inputValue("#ap-batch-n") === "3", "the editor's own fields have the suggested settings, each pour's temperature and both baskets");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved", { exact: true }).last().waitFor();
  let made;
  for (let i = 0; i < 50 && !made?.aidenProfile; i++) { made = (await request("GET", "recipes")).find((x) => x.name === "Assistant Batch"); if (!made?.aidenProfile) await page.waitForTimeout(100); }
  ok(made?.aidenProfile?.profile.ratio === 16.5 && made.aidenProfile.profile.batchPulsesNumber === 3 && !made.aidenProfile.link, "Save recipe saves them with it (no brew.link until asked)");
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  await ask("Profile for Holiday Batch");
  ok(/new bloom, pulses and temperatures/.test(await page.getByTestId("assistant-changes").last().innerText()) && await page.getByTestId("assistant-apply").count() === 0, "new settings for an existing recipe show as a change, to look at in the editor");
  await page.getByRole("button", { name: /Review changes to Holiday/ }).last().click();
  await page.getByTestId("aiden-program").waitFor();
  ok(await page.inputValue("#ap-bratio") === "2.5" && await page.inputValue("#ap-ss-int") === "0:35", "the editor opens with them");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  const applied = (await request("GET", "recipes")).find((x) => x.id === recipe.id);
  ok(applied.aidenProfile.profile.bloomRatio === 2.5 && applied.aidenProfile.stale && applied.waterG === 320 && applied.steps[0].targetWaterG === 50, "and saves them in the recipe, its steps too");
  await page.getByRole("button", { name: "Back" }).first().click();

  // Recipes' + menu imports a brew.link whenever there's an Aiden (not only under a recipe for one).
  await page.goto(`${base}/#/brew/recipes`);
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-brewlink").click();
  await page.locator("#ai-link").waitFor();
  await checkSpacing(page, "Import a brew.link");
  ok(true, "Recipes' + menu opens Import a brew.link");
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.locator("#ai-link").waitFor({ state: "detached" });

  // Sending a recipe with something the Aiden doesn't do: it says so first, and saves what it sends in the recipe.
  const cued = await request("POST", "recipes", { name: "Cued batch", brewerId: aiden.id, method: "batch", doseG: 20, waterG: 325, tempC: 94,
    steps: [{ atSec: 0, label: "Bloom to 40g", targetWaterG: 40, detail: null }, { atSec: 45, label: "Pour to 325g", targetWaterG: 325, detail: null }, { atSec: 65, label: "Stir", targetWaterG: null, detail: null }] });
  card = await openRecipe(cued.id);
  await card.getByRole("button", { name: "More actions for Cued batch" }).click();
  await page.getByTestId("recipe-aiden").dispatchEvent("click");
  await page.getByTestId("aiden-fit").waitFor();
  ok(/325 g → 330 g[\s\S]*Left out.*Stir at 1:05/.test(await page.getByTestId("aiden-fit").innerText()) && stub.state.profiles.size === 1, "what has to change is listed before anything is sent");
  await page.getByTestId("aiden-send").click();
  await page.getByTestId("aiden-done").waitFor();
  const sent = (await request("GET", "recipes")).find((x) => x.id === cued.id);
  ok(sent.waterG === 330 && sent.method === "pourover" && sent.steps.length === 2 && stub.state.profiles.size === 2, "then the recipe is what was sent");
  await page.getByTestId("aiden-done").click();

  // A new recipe: only what the Aiden takes is offered, start to finish in one screen.
  await page.goto(`${base}/#/brew/recipes`);
  await page.reload();
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-new").click();
  await page.selectOption("#re-brewer", aiden.id);
  await page.fill("#re-name", "From scratch");
  ok(await page.getByTestId("aiden-fit").count() === 0 && await page.inputValue("#ap-ss-n") === "3" && await page.inputValue("#ap-temp") === "96", "a new one starts from Fellow's own defaults");
  await page.getByTestId("re-basket-batch").click();
  const amounts = await page.locator("#re-water option").evaluateAll((os) => os.map((o) => o.value));
  ok(await page.inputValue("#re-water") === "500" && amounts[0] === "500" && amounts[1] === "550" && amounts.at(-1) === "1500" && await page.getByTestId("aiden-either").count() === 0, "the batch basket: 500 to 1500 ml");
  if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.getByTestId("re-basket-batch").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/editor-basket.png` }); }
  await page.getByTestId("re-basket-ss").click();
  ok(await page.inputValue("#re-water") === "320" && await page.locator("#re-water option").last().getAttribute("value") === "450" && await page.inputValue("#ap-ss-n") === "3", "back to single-serve: its own amounts, the water and pulses from before");
  await page.getByTestId("re-basket-batch").click();
  await page.selectOption("#re-water", "600");
  await page.getByTestId("re-basket-ss").click();
  ok(await page.inputValue("#re-water") === "450", "an amount picked since moves to the closest one the basket has");
  await page.getByTestId("re-basket-batch").click();
  await page.selectOption("#re-water", "1500");
  ok(await page.inputValue("#re-ratio") === "18.5" && await page.locator("#re-ratio option").count() === 4 && await page.locator("#re-dose").innerText() === "81.1 g", "a full tank: only the ratios its basket can hold");
  await page.selectOption("#ap-batch-n", "2");
  await page.getByTestId("aiden-each-temp").click();
  await page.selectOption("#ap-batch-t1", "92");
  await page.getByTestId("save-send").click();
  await page.getByTestId("aiden-done").waitFor();
  const scratch = (await request("GET", "recipes")).find((x) => x.name === "From scratch"), on = [...stub.state.profiles.values()].find((x) => x.title === "From scratch");
  ok(scratch.waterG === 1500 && scratch.doseG === 81.1 && scratch.method === "batch" && scratch.tempC === 96 && scratch.steps.length === 3 && on.ratio === 18.5 && on.batchPulseTemperatures.join() === "96,92" && on.ssPulsesNumber === 3, "saved and on the Aiden in one go, the recipe and the Aiden the same");
  await page.getByTestId("aiden-done").click();
  await page.locator("#re-name").waitFor({ state: "detached" });

  // The gear editor shows (and keeps) the field.
  await page.goto(`${base}/#/brew/gear/brewers`);
  await page.reload();
  await page.getByTestId(`gear-${aiden.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  const kind = page.locator("#ge-profiles"), field = page.locator(".field", { has: kind });
  await kind.scrollIntoViewIfNeeded();
  ok(await kind.inputValue() === "aiden", "the gear editor has it as a brewer you can program");
  const gap = async () => Math.round((await kind.boundingBox()).y - (await field.locator("label").boundingBox()).y), row = await gap();
  await field.locator(".info-btn").click();
  const help = field.locator(".info-panel");
  await help.waitFor();
  ok(await gap() === row && (await help.boundingBox()).y > (await kind.boundingBox()).y && !/Aiden profile/.test(await help.innerText()), "its explanation opens under the row, the value still beside its label");
  if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: `${process.env.SHOTS}/gear-profiles.png` }); }
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`${passed} passed, 0 failed`);
} finally {
  await browser.close();
  await stub.close();
}
