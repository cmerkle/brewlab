// A brewer's baskets: added in the gear editor, picked in a recipe and Brew setup, a dose too big for one said, logged and shown.
// BASE=http://localhost:3103 node baskets.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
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
const shot = async (name, at) => { if (process.env.SHOTS) { if (at) await at.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/bask-${name}.png` }); } };
const options = (id) => page.locator(`#${id} option`).allTextContents();
try {
  // The machine: two shapes, so each basket can say its own.
  const m = await send("POST", "/gear", { name: "Example Machine", type: "brewer", defaultMethod: "espresso", filterFits: [{ fit: "espresso-54" }, { fit: "espresso-58" }] });
  await go("brew/gear/brewers");
  const card = page.getByTestId(`gear-${m.id}`);
  const edit = async () => { await card.getByRole("button", { name: /^Edit/ }).first().click(); await page.locator("#ge-name").waitFor(); };
  await edit();
  await page.getByTestId("ge-baskets-add").click();
  const ready = (i) => page.waitForFunction((x) => document.activeElement?.id === x, `ge-baskets-${i}`); // a new row is ready to type in
  await ready(0);
  await page.locator("#ge-baskets-g-0").fill("9");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Give the new basket a name.").first().waitFor();
  await page.locator("#ge-baskets-0").fill("Single");
  await page.getByTestId("ge-baskets-add").click();
  await ready(1);
  await page.locator("#ge-baskets-1").fill("Double"); await page.locator("#ge-baskets-g-1").fill("18");
  await page.getByTestId("ge-baskets-group-1").getByRole("button", { name: "Remove filter 1" }).click(); // starts like the first: both shapes
  await shot("gear", page.getByTestId("ge-baskets-add"));
  await page.getByRole("button", { name: "Save", exact: true }).click(); await gone();
  const saved = (await send("GET", "/gear")).find((g) => g.id === m.id);
  assert.deepEqual(saved.baskets, [{ id: "single", name: "Single", grams: 9, fits: ["espresso-54", "espresso-58"] }, { id: "double", name: "Double", grams: 18, fits: ["espresso-58"] }]);
  await card.locator("button[aria-expanded]").first().click();
  await card.getByTestId("takes-filters").getByText(/^Double \(18 g\) · /).waitFor();
  await shot("card", card);

  // A recipe picks one; too much coffee for it is said.
  const r = await send("POST", "/recipes", { name: "Example shot", brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, tempC: 93, steps: [] });
  await go("brew/recipes");
  await page.getByTestId("recipe-row").or(page.locator(".card")).filter({ hasText: "Example shot" }).first().getByTestId("recipe-toggle").click();
  await page.getByRole("button", { name: /^Edit/ }).first().click();
  assert.deepEqual(await options("re-basket"), ["Not set", "Single (9 g)", "Double (18 g)"]);
  await page.locator("#re-basket").selectOption("single");
  await page.getByText("18 g may not fit: Single is made for 9 g.").waitFor();
  await shot("recipe", page.getByTestId("basket-note"));
  await page.locator("#re-basket").selectOption("double");
  assert.equal(await page.getByTestId("basket-note").count(), 0);
  // A brewer without baskets has no field; back on this one the answer returns.
  const cone = (await send("GET", "/gear")).find((g) => g.type === "brewer" && g.defaultMethod === "pourover");
  await page.locator("#re-brewer").selectOption(cone.id);
  assert.equal(await page.locator("#re-basket").count(), 0);
  await page.locator("#re-brewer").selectOption(m.id);
  assert.equal(await page.locator("#re-basket").inputValue(), "double");
  await page.getByRole("button", { name: /^Save( recipe)?$/ }).click(); await gone();
  assert.equal((await send("GET", "/recipes")).find((x) => x.id === r.id).basket.name, "Double");
  await page.getByTestId("recipe-basket").getByText("Double (18 g)").waitFor();

  // Brew setup starts with it, keeps another pick through a reload, and the log saves it.
  await page.getByTestId("recipe-brew").first().waitFor();
  await page.locator(".card").filter({ has: page.getByTestId("recipe-basket") }).getByTestId("recipe-brew").first().click();
  await page.locator("#sd-basket").waitFor();
  assert.equal(await page.locator("#sd-basket").inputValue(), "double");
  await shot("setup");
  await page.locator("#sd-basket").selectOption("single");
  await page.getByTestId("basket-note").waitFor();
  await page.reload();
  await page.locator("#sd-basket").waitFor();
  assert.equal(await page.locator("#sd-basket").inputValue(), "single");
  await page.locator("#sd-basket").selectOption("double");
  await page.getByRole("button", { name: "Log brew", exact: true }).click();
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(async () => (await (await fetch("/api/brews")).json()).some((b) => b.recipeName === "Example shot"));
  const b = (await send("GET", "/brews")).find((x) => x.recipeName === "Example shot");
  assert.deepEqual(b.basket, { id: "double", name: "Double", grams: 18 });
  await gone(); await page.waitForTimeout(300); // the closing screen steps back in history first
  await go(`brew/log/brew-${b.id}`);
  await page.getByText("Double (18 g)").first().waitFor();
  await shot("brew", page.getByText("Double (18 g)").first());

  // Log a brew starts with the last one used here; Edit brew has it too.
  await go("brew/log");
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.locator("#bl-brewer").selectOption(m.id);
  assert.equal(await page.locator("#bl-basket").inputValue(), "double");
  await shot("log", page.locator("#bl-basket"));
  assert.deepEqual(errors, []);
  console.log("OK baskets");
} catch (e) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/bask-fail.png` }); throw e; } finally { await browser.close(); }
