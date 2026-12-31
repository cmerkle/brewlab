// Fellow Aiden, the details: brewing a logged cup again as it was, temperatures and baskets, cold brew, limits, an unreachable server.
// On a disposable install with demo data whose server was started with FELLOW_API_URL=http://127.0.0.1:3196/v1 (a stand-in runs here).
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
import { startFellowStub } from "../fixtures/fellow-stub.mjs";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const stub = await startFellowStub({ port: Number(process.env.FELLOW_STUB_PORT ?? 3196) });
const request = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${r.ok ? "" : await r.text()}`);
  return r.json();
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 466, height: 678 } })).newPage();
// Which one to keep is asked as a recipe opens (aiden-sync.mjs covers it): decided later here.
await page.addLocatorHandler(page.getByTestId("aiden-keep"), () => page.getByRole("button", { name: "Back" }).last().click());
page.on("dialog", (d) => d.accept()); // leaving a form with something in it asks
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed++; console.log(`✓ ${what}`); };
const go = async (hash) => { await page.goto(`${base}/#/${hash}`); await page.evaluate(() => sessionStorage.clear()); await page.reload(); }; // an editor left open would come back
const setup = async (id) => { await go("brew/recipes"); await page.getByTestId(`recipe-${id}`).getByTestId("recipe-brew").click(); await page.getByTestId("aiden-setup").waitFor(); };
const saveLog = async () => { await page.getByRole("button", { name: "Save brew" }).click(); await page.locator("#lg-water").waitFor({ state: "detached" }); return (await request("GET", "brews"))[0]; };
const recipeNow = async (id) => (await request("GET", "recipes")).find((r) => r.id === id);
/** A field redraws a moment after something changes it. */
const shows = async (sel, value) => page.waitForFunction(([q, v]) => document.querySelector(q)?.value === String(v), [sel, value], { timeout: 4000 }).then(() => true, async () => { console.log(`${sel} is ${await page.inputValue(sel)}, not ${value}`); return false; });
const tempIs = (c) => shows("#sd-temp", c);
try {
  await request("PUT", "settings", { tempUnit: "C" });
  await request("PUT", "aiden/account", { email: "pat@example.com", password: "correct horse" });
  const aiden = await request("POST", "gear/from-catalog", { catalogId: "fellow-aiden" });
  const steps = (w) => [[0, 0.125], [45, 0.417], [90, 0.708], [135, 1]].map(([atSec, f], i) => ({ atSec, label: i ? `Pulse ${i}` : "Bloom", targetWaterG: Math.round(w * f) }));
  const make = (o) => request("POST", "recipes", { brewerId: aiden.id, method: "batch", doseG: 62.5, waterG: 1000, tempC: 94, steps: steps(o.waterG ?? 1000), ...o });

  // A cup is brewed again as it was, whatever the recipe became.
  const pot = await make({ name: "Pot" });
  await setup(pot.id);
  await page.selectOption("#sd-ratio", "17");
  await page.fill("#sd-temp", "91");
  await page.getByTestId("log-without-timer").click();
  const cup = await saveLog();
  ok(cup.aidenProgram?.ratio === 17 && cup.tempC === 91 && cup.aidenProgram.batchPulsesNumber === 3 && !/device/i.test(JSON.stringify(cup.aidenProgram)), "a logged brew keeps the settings it ran, and nothing about the machine");
  const p = { ...cup.aidenProgram, ratio: 16, batchPulsesNumber: 1, batchPulseTemperatures: [94], bloomTemperature: 94 };
  await request("PUT", `recipes/${pot.id}/aiden`, { profile: p, fromRecipe: null });
  await go("brew/log");
  await page.locator('[data-testid="brew-details-open"]').first().waitFor();
  await page.getByRole("button", { name: "Re-brew" }).first().click();
  await page.getByTestId("aiden-setup").waitFor();
  ok(await shows("#sd-ratio", "17") && await tempIs(91) && /3 pulses/.test(await page.getByTestId("aiden-setup-program").innerText()), "Re-brew repeats its ratio, temperature and pulses, not the recipe's of today");
  await page.reload();
  await page.getByTestId("aiden-setup").waitFor();
  ok(await shows("#sd-ratio", "17") && /3 pulses/.test(await page.getByTestId("aiden-setup-program").innerText()), "also after a reload");

  // The recipe's own temperature, typed for the other basket.
  const two = await make({ name: "Two temps", method: "pourover", doseG: 28.1, waterG: 450, tempC: 94, steps: steps(450) });
  await request("PUT", `recipes/${two.id}/aiden`, { profile: { ...cup.aidenProgram, title: "Two temps", ratio: 16, bloomTemperature: 94, ssPulseTemperatures: [94, 94, 94], batchPulseTemperatures: [90, 90, 90] }, fromRecipe: null });
  await setup(two.id);
  const field = page.getByTestId("sd-basket-batch");
  const height = (await field.boundingBox()).height;
  const beans = (await page.locator("#sd-ground button").first().boundingBox()).height;
  ok(Math.abs(height - beans) < 1, `the basket's buttons are the size of the other switches (${height}, ${beans})`);
  await field.click();
  await page.selectOption("#sd-water", "600");
  ok(await tempIs(90), "the other basket has its own temperature");
  await page.fill("#sd-temp", "94");
  await page.locator("#sd-temp").blur();
  ok(await tempIs(94) && /94\s*°C/.test(await page.getByTestId("aiden-setup-program").innerText()), "typing the recipe's own temperature there is a choice, too");
  await page.reload();
  await page.getByTestId("aiden-setup").waitFor();
  ok(await tempIs(94), "kept through a reload");
  await page.getByTestId("log-without-timer").click();
  ok((await saveLog()).tempC === 94, "and logged");

  // More coffee than the batch basket takes, at an amount the single-serve one has too.
  const dial = (await request("GET", "setup")).settings.aidenWater;
  await request("PUT", "settings", { aidenWater: { ...dial, mlBatch: [{ from: 450, to: 1500, step: 50 }] } });
  await page.reload();
  await setup(two.id);
  await page.getByTestId("sd-basket-batch").click();
  await page.fill("#sd-dose", "90");
  await page.locator("#sd-dose").blur();
  ok(await shows("#sd-water", "450") && await page.getByTestId("aiden-setup-send").isDisabled() && /82\.5 g/.test(await page.getByTestId("aiden-dose-note").innerText()), "90 g in the batch basket at 450 ml can't go on");
  ok(await page.getByTestId("log-without-timer").isEnabled(), "but it can be logged");

  // An amount on both lists: a batch of it gets the same pulses for both.
  await go("brew/recipes");
  await page.getByTestId(`recipe-${two.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${two.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByTestId("re-basket-batch").click();
  ok(await shows("#re-water", "450") && await page.getByTestId("aiden-either").count() === 1, "an amount both baskets have: the editor says both get its pulses");
  await page.reload();

  // An oversized batch keeps its water.
  const big = await make({ name: "Full tank", doseG: 93.8, waterG: 1500, steps: steps(1500) });
  await go("brew/recipes");
  await page.getByTestId(`recipe-${big.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${big.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  ok(/1:18\.5.*same water/s.test(await page.getByTestId("aiden-fit").innerText()) && await shows("#re-water", "1500") && await shows("#re-ratio", "18.5"), "a full tank at 1:16 stays a full tank, weaker");

  // An older recipe that calls a small brew drip coffee maker.
  const grinder = (await request("GET", "gear")).find((g) => g.type === "grinder" && g.grindRanges?.methods?.batch && g.grindRanges?.methods?.pourover);
  const old = await make({ name: "Small and old", doseG: 20, waterG: 320, steps: steps(320), grinderId: grinder.id, grindSetting: grinder.grindRanges.methods.batch.high });
  await setup(old.id);
  ok(Number(await page.inputValue("#sd-grind")) !== old.grindSetting && /single-serve basket/.test(await page.getByTestId("aiden-grind-note").innerText()), "its grind moves to the basket it brews in");
  await page.getByTestId("log-without-timer").click();
  ok((await saveLog()).method === "pourover", "and that's the category logged");

  // Cold brew: no temperature to set, none made up; one you measured can be logged.
  const cold = await make({ name: "Cold", method: "coldbrew", doseG: 80, waterG: 1000, steps: [] });
  await setup(cold.id);
  ok(await page.locator("#sd-temp").count() === 0, "cold brew: Brew setup has no temperature");
  await page.getByTestId("log-without-timer").click();
  ok(await page.inputValue("#lg-temp") === "", "the log doesn't make one up");
  await page.fill("#lg-temp", "20");
  ok((await saveLog()).tempC === 20, "a measured one is kept");
  await go("brew/recipes");
  await page.getByTestId(`recipe-${cold.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${cold.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("#re-name").waitFor();
  ok(await page.locator("#re-temp").count() === 0 && await page.getByRole("button", { name: "Add step" }).count() === 0, "nor does its editor, or steps the machine does");
  await page.fill("#re-name", "Colder");
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  ok((await recipeNow(cold.id)).name === "Colder", "and it saves");

  // Which basket, when both take the water: asked in the log.
  await go("brew/log");
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.locator("#bl-recipe").selectOption(String(two.id));
  await page.getByTestId("bl-basket-batch").click();
  await page.getByRole("dialog").getByRole("button", { name: /^(Save|Log)/ }).last().click();
  await page.locator("#bl-recipe").waitFor({ state: "detached" });
  const by = (await request("GET", "brews")).find((b) => b.recipeId === two.id && b.waterG === 450);
  ok(by?.method === "batch", "Log a brew keeps the basket picked for 450 ml");

  // Brewlab's server can't be reached: that isn't "no account".
  let down = true;
  await page.route("**/api/aiden/account", (r) => (down ? r.abort() : r.continue()));
  await setup(big.id);
  await page.getByTestId("aiden-setup-send").click();
  await page.getByTestId("aiden-unreached").waitFor();
  ok(await page.getByTestId("fellow-connect").count() === 0 && await page.getByRole("button", { name: /Copy settings/ }).count() > 0, "an unreachable server says so: no sign-in form, and the settings can still be copied");
  down = false;
  await page.getByTestId("aiden-retry").click();
  await page.getByTestId("aiden-send").waitFor();
  ok(await page.getByTestId("aiden-unreached").count() === 0, "Try again finds the account");

  // Changed on another device since: nothing is overwritten, and nothing goes out.
  const sent = stub.state.profiles.size;
  await request("PUT", `recipes/${big.id}`, { ...(await recipeNow(big.id)), aidenProfile: undefined, notes: "From the other phone" });
  await page.getByTestId("aiden-send").click();
  await page.getByTestId("aiden-error").waitFor();
  ok(/changed somewhere else/.test(await page.getByTestId("aiden-error").innerText()) && (await recipeNow(big.id)).notes === "From the other phone" && stub.state.profiles.size === sent, "a recipe changed elsewhere isn't written over or sent");
  // On the Aiden already, changed in setup and logged from there: the log has what setup shows, not what the Aiden still has.
  /** Out of an open brew by its Back buttons (a reload would go back to it). */
  const closeBrew = async () => { for (let i = 0; i < 4 && await page.getByRole("dialog").count(); i++) { await page.getByRole("dialog").last().getByRole("button", { name: "Back", exact: true }).first().click(); await page.waitForTimeout(300); } };
  const sentPot = await make({ name: "Sent pot" });
  await closeBrew();
  await setup(sentPot.id);
  await page.getByTestId("aiden-setup-send").click();
  await page.getByTestId("aiden-brew").waitFor();
  await closeBrew();
  await setup(sentPot.id);
  await page.selectOption("#sd-ratio", "18");
  await page.fill("#sd-temp", "91");
  await page.getByTestId("log-without-timer").click();
  const direct = await saveLog();
  ok(direct.aidenProgram?.ratio === 18 && direct.tempC === 91, `Log brew keeps setup's settings (1:${direct.aidenProgram?.ratio}, ${direct.tempC}°C)`);

  // A brew.link looked up slowly, then another one typed: the first answer is dropped.
  await go("brew/recipes");
  let release; const held = new Promise((r) => { release = r; });
  await page.route("**/api/aiden/shared?*", async (r) => { const first = r.request().url().includes("aa11"); if (first) await held; await r.fulfill({ json: { profile: { ...direct.aidenProgram, title: first ? "First" : "Second" }, link: "https://brew.link/p/x" } }).catch(() => {}); });
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-brewlink").click();
  await page.fill("#ai-link", "aa11");
  await page.getByRole("button", { name: "Look it up" }).click();
  await page.fill("#ai-link", "bb22");
  release();
  await page.waitForTimeout(300);
  ok(await page.getByTestId("aiden-import-found").count() === 0, "an answer for an earlier link isn't shown for another");
  await page.locator("#ai-link").press("Enter");
  ok(/Second/.test(await page.getByTestId("aiden-import-found").innerText()), "the link in the box is the one looked up");
  ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`${passed} passed, 0 failed`);
} finally { await browser.close(); await stub.close(); }
