// Fellow Aiden profiles, on a disposable install with demo data whose server was started with
// FELLOW_API_URL=http://127.0.0.1:3196/v1 (this script runs a stand-in for Fellow's service there; never the real one).
// Nothing Aiden-related shows until an Aiden is in the gear; then a recipe's ⋯ → Aiden profile… fills a profile from
// the recipe, connects the Fellow account, makes a brew.link, updates it, and a brew.link imports back as a recipe.
import assert from "node:assert/strict";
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
const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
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
  ok(await page.getByRole("menuitem", { name: "Aiden profile…" }).count() === 0, "no Aiden profile item without an Aiden in the gear");
  await page.keyboard.press("Escape");
  await page.goto(`${base}/#/more/settings/brewing`);
  await page.getByTestId("settings-units").waitFor();
  ok(await page.getByTestId("fellow-account").count() === 0, "no Fellow card in Settings without an Aiden");

  // Add the Aiden from the library and a recipe for it.
  const aiden = await request("POST", "gear/from-catalog", { catalogId: "fellow-aiden" });
  const recipe = await request("POST", "recipes", {
    name: "Holiday Batch", brewerId: aiden.id, method: "batch", doseG: 20, waterG: 320, tempC: 94,
    steps: [{ atSec: 0, label: "Bloom to 60g", targetWaterG: 60 }, { atSec: 45, label: "Pulse to 190g", targetWaterG: 190 }, { atSec: 90, label: "Pulse to 320g", targetWaterG: 320 }],
  });
  card = await openRecipe(recipe.id);
  // The recipe editor has a row for it, under the brewer.
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  ok((await page.getByTestId("re-aiden").innerText()) === "Set up…", "the recipe editor offers the Aiden profile");
  await page.getByTestId("re-aiden").click();
  await page.getByTestId("aiden-sheet").waitFor();
  ok((await page.inputValue("#ap-title")) === "Holiday Batch", "it opens the profile sheet from the editor");
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("aiden-sheet").waitFor({ state: "detached" });
  // The ⋯ menu of an opened recipe (its button is near the left) stays on screen.
  await card.getByRole("button", { name: `More actions for ${recipe.name}` }).click();
  const box = await page.getByRole("menu").boundingBox();
  const vw = page.viewportSize().width;
  ok(box && box.x >= 0 && box.x + box.width <= vw, `the ⋯ menu stays on screen (${Math.round(box?.x)}–${Math.round(box?.x + box?.width)} of ${vw})`);
  await page.getByTestId("recipe-aiden").click();
  const sheet = page.getByTestId("aiden-sheet");
  await sheet.waitFor();
  ok((await page.inputValue("#ap-title")) === "Holiday Batch" && (await page.inputValue("#ap-ratio")) === "16" && (await page.inputValue("#ap-bratio")) === "3" && (await page.inputValue("#ap-bdur")) === "0:45",
    "the profile is filled in from the recipe (title, 1:16, bloom 3× for 45 s)");
  ok((await page.inputValue("#ap-ss-n")) === "2" && (await page.inputValue("#ap-ss-int")) === "0:45", "the steps after the bloom become two pulses 45 s apart");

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
    await toBottom();
    await page.getByRole("button", { name: "Connect Fellow to send" }).click();
    await inView("#ap-email");
    ok(await page.evaluate(() => document.activeElement?.id) === "ap-email", `the Fellow sign-in is on screen and focused${again ? " when tapped again" : ""}`);
  }
  await page.fill("#ap-email", "pat@example.com");
  await page.fill("#ap-password", "nope");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("Fellow didn't accept that email and password.").waitFor();
  ok(true, "a wrong Fellow password is refused, in words");
  await page.fill("#ap-password", "correct horse");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByTestId("aiden-send").waitFor();
  ok(await page.getByTestId("fellow-connect").count() === 0, "connected: the form goes and Send to Aiden appears");

  // Create the link.
  await toBottom();
  await page.getByTestId("aiden-send").click();
  const panel = page.getByTestId("aiden-link");
  await panel.waitFor();
  await inView(".aiden-url");
  ok(true, "the new brew.link is scrolled into view");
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

  // Change it: the link is marked out of date until Update sends it.
  await page.fill("#ap-bdur", "40");
  await page.locator("#ap-title").click(); // leave the number field so it commits
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Profile saved").waitFor();
  ok(/You've changed the profile since this link was made/.test(await panel.innerText()), "a saved change marks the link out of date");
  await page.getByRole("button", { name: "Update on Aiden" }).click();
  await page.waitForFunction(() => /s2x/.test(document.querySelector("[data-testid=aiden-link]")?.textContent ?? ""));
  ok(stub.state.profiles.size === 1 && stub.state.profiles.get("p0").bloomDuration === 40, "Update changes the same profile on the Aiden");
  await page.getByRole("button", { name: "Back" }).first().click();
  await page.getByTestId("recipe-aiden-link").waitFor();
  ok(/brew\.link\/p\/s2x/.test(await page.getByTestId("recipe-aiden-link").innerText()), "the recipe card shows its brew.link");

  // Settings: the account, and import.
  await page.goto(`${base}/#/more/settings/brewing`);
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
  ok(/Holiday Batch/.test(await page.getByTestId("aiden-import-found").innerText()), "a brew.link shows its profile");
  ok(await page.getByTestId("ai-basket-ss").getAttribute("aria-pressed") === "true" && await page.getByTestId("ai-basket-batch").isVisible(), "the import asks which basket the recipe is for");
  await page.getByRole("button", { name: "Make a recipe" }).click();
  await page.locator("#re-name").waitFor();
  ok((await page.inputValue("#re-name")) === "Holiday Batch" && (await page.inputValue("#re-brewer")) === aiden.id, "it opens as a new recipe on the Aiden");
  await page.fill("#re-name", "Holiday Batch (imported)");
  await page.getByRole("dialog").last().getByRole("button", { name: /^Save( recipe)?$/ }).first().click();
  await page.getByText("Recipe saved with its Aiden profile").waitFor();
  const imported = (await request("GET", "recipes")).find((r) => r.name === "Holiday Batch (imported)");
  ok(imported?.aidenProfile?.link === "https://brew.link/p/s2x" && imported.aidenProfile.profile.bloomDuration === 40 && imported.waterG === 300 && imported.method === "pourover", "the imported recipe keeps the profile and its link");

  // Remove it in the recipe editor: Cancel keeps it; Save recipe clears it (the profile stays on the Aiden).
  card = await openRecipe(recipe.id);
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  ok(/brew\.link ready/.test(await page.getByTestId("re-aiden").innerText()), "the editor shows the profile's brew.link is ready");
  await page.getByTestId("re-aiden-remove").click();
  await page.getByTestId("re-aiden-undo").waitFor();
  ok(/stays on your Aiden/.test(await page.locator(".field", { has: page.getByTestId("re-aiden-undo") }).innerText()), "Remove says the Aiden keeps it, and can be undone");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  ok((await request("GET", "recipes")).find((x) => x.id === recipe.id)?.aidenProfile?.link, "Cancel keeps the profile");
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByTestId("re-aiden-remove").click();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  const cleared = (await request("GET", "recipes")).find((x) => x.id === recipe.id);
  ok(cleared && cleared.aidenProfile == null && cleared.name === recipe.name && stub.state.profiles.size === 1, "Save recipe clears the profile; the recipe and the Aiden's copy are untouched");
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  ok((await page.getByTestId("re-aiden").innerText()) === "Set up…", "the editor offers a new profile again");
  await page.getByRole("button", { name: "Back" }).first().click();

  // The assistant (its AI faked here; the server's checks are unit-tested): a new recipe with a profile, saved with it;
  // and a profile for an existing recipe, applied with one tap.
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
  ok(/With a Fellow Aiden profile \(Assistant Batch\)/.test(await page.getByTestId("assistant-aiden").innerText()), "a recipe draft says it comes with an Aiden profile");
  await page.getByRole("button", { name: /Review recipe/ }).click();
  const suggested = page.getByTestId("re-aiden-suggested");
  await suggested.waitFor();
  ok(/Ratio 1:16\.5/.test(await suggested.innerText()) && /Saved with the recipe/.test(await suggested.innerText()), "the editor shows the suggested profile in its row");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved with its Aiden profile", { exact: true }).last().waitFor();
  let made;
  for (let i = 0; i < 50 && !made?.aidenProfile; i++) { made = (await request("GET", "recipes")).find((x) => x.name === "Assistant Batch"); if (!made?.aidenProfile) await page.waitForTimeout(100); }
  ok(made?.aidenProfile?.profile.ratio === 16.5 && made.aidenProfile.profile.batchPulsesNumber === 3 && !made.aidenProfile.link, "Save recipe saves the profile with it (no brew.link until asked)");
  await page.getByTestId("aiden-send").waitFor();
  ok(await page.getByTestId("aiden-send").innerText() === "Send to Aiden", "and Send to Aiden is offered at once");
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("aiden-sheet").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  await ask("Profile for Holiday Batch");
  ok(/Aiden profile: added/.test(await page.getByTestId("assistant-changes").last().innerText()), "a profile for an existing recipe shows as a change");
  await page.getByTestId("assistant-apply").last().click();
  await page.getByRole("status").filter({ hasText: /✓/ }).last().waitFor();
  const applied = (await request("GET", "recipes")).find((x) => x.id === recipe.id);
  ok(applied.aidenProfile?.profile.title === "Holiday Batch" && applied.name === recipe.name && applied.waterG === recipe.waterG, "Apply saves just the profile; the recipe is unchanged");
  await page.getByRole("button", { name: "Back" }).first().click();

  // Recipes' + menu imports a brew.link whenever there's an Aiden (not only under a recipe for one).
  await page.goto(`${base}/#/brew/recipes`);
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-brewlink").click();
  await page.locator("#ai-link").waitFor();
  ok(true, "Recipes' + menu opens Import a brew.link");
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.locator("#ai-link").waitFor({ state: "detached" });

  // Filling a profile from a recipe with a cue says what was left out.
  const cued = await request("POST", "recipes", { name: "Cued batch", brewerId: aiden.id, method: "batch", doseG: 20, waterG: 320, tempC: 94,
    steps: [{ atSec: 0, label: "Bloom to 40g", targetWaterG: 40, detail: null }, { atSec: 45, label: "Pour to 320g", targetWaterG: 320, detail: null }, { atSec: 65, label: "Stir", targetWaterG: null, detail: null }] });
  card = await openRecipe(cued.id);
  await card.getByRole("button", { name: "More actions for Cued batch" }).click();
  await page.getByTestId("recipe-aiden").click();
  await page.getByTestId("aiden-fill-notes").waitFor();
  ok(/Left out.*Stir at 1:05/.test(await page.getByTestId("aiden-fill-notes").innerText()), "the profile sheet says which steps aren't pours the Aiden makes");
  await page.getByRole("button", { name: "Back" }).last().click();

  // The gear editor shows (and keeps) the field.
  await page.goto(`${base}/#/brew/gear`);
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`${passed} passed, 0 failed`);
} finally {
  await browser.close();
  await stub.close();
}
