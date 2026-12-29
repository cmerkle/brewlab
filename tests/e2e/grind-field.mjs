// The grind setting: − / + one step of the grinder, typing goes to the nearest one, an Ode's thirds as fractions; a stepless dial keeps what's
// typed. Everywhere it's entered. Run on a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE, shots = process.env.SHOTS;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true, baseURL: base });
page.setDefaultTimeout(8000);
const ok = (c, m) => { assert.ok(c, m); console.log("✓", m); };
const send = async (method, path, data) => { const r = await page.request.fetch(`/api${path}`, { method, data }); assert.ok(r.ok(), `${path}: ${await r.text()}`); return r.json(); };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is ${b}`);
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
try {
  const gear = await send("GET", "/gear"), have = async (id) => gear.find((g) => g.catalogId === id) ?? send("POST", "/gear/from-catalog", { catalogId: id });
  const ode = await have("ode-gen2"), niche = await have("niche-zero"), kultra = await have("k-ultra");
  const brewer = gear.find((g) => g.type === "brewer" && g.defaultMethod === "pourover");
  const recipe = await send("POST", "/recipes", { name: "Thirds", brewerId: brewer.id, method: "pourover", doseG: 15, waterG: 250, grinderId: ode.id, grindSetting: 5, steps: [{ label: "Pour", atSec: 0, targetWaterG: 250, detail: null }] });
  await page.goto("/#/brew/recipes");
  const row = page.getByTestId(`recipe-${recipe.id}`);
  // Brew setup
  await row.getByTestId("recipe-brew").click();
  const at = (id) => page.locator(`#${id}`), value = (id) => at(id).inputValue(), more = (id) => page.getByTestId(`${id}-more`), less = (id) => page.getByTestId(`${id}-less`);
  await at("sd-grind").waitFor();
  const seen = [await value("sd-grind")];
  for (let i = 0; i < 3; i++) { await more("sd-grind").tap(); seen.push(await value("sd-grind")); }
  assert.deepEqual(seen, ["5", "5⅓", "5⅔", "6"]);
  await less("sd-grind").tap();
  ok(await value("sd-grind") === "5⅔", "an Ode goes 5, 5⅓, 5⅔, 6 and back");
  await at("sd-grind").scrollIntoViewIfNeeded(); if (shots) await page.screenshot({ path: `${shots}/grind-setup.png` });
  await at("sd-grind").click(); await page.keyboard.type("5.5"); await at("sd-grind").blur();
  ok(await value("sd-grind") === "5⅔", "typed 5.5: the nearest third, and typing replaced the fraction");
  await at("sd-grind").fill("40"); await at("sd-grind").blur();
  ok(await value("sd-grind") === "11" && await more("sd-grind").isDisabled(), "no further than the dial goes");
  await at("sd-grind").press("ArrowDown");
  ok(await value("sd-grind") === "10⅔", "the arrow keys step too");
  await at("sd-grind").fill(""); await at("sd-grind").blur();
  ok(await value("sd-grind") === "" && await more("sd-grind").isDisabled() && await less("sd-grind").isDisabled(), "an empty setting stays empty");
  await at("sd-grind").fill("5"); await at("sd-grind").blur();
  // Held: it repeats, and stops when let go.
  const box = await more("sd-grind").boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20); await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
  const held = await value("sd-grind"); await page.waitForTimeout(250);
  ok(!["5", "5⅓", "5⅔"].includes(held) && await value("sd-grind") === held, `held, it repeats until let go (${held})`);
  // Saved from the field without leaving it first.
  await at("sd-grind").fill("5.3");
  await page.getByTestId("log-without-timer").click();
  await page.getByRole("button", { name: "Save brew" }).click();
  await at("sd-grind").waitFor({ state: "detached" });
  await page.waitForFunction(async (id) => (await (await fetch("/api/brews")).json()).some((b) => b.recipeId === id), recipe.id);
  const brew = (await send("GET", "/brews")).find((b) => b.recipeId === recipe.id);
  near(brew.grindSetting, 16 / 3);
  await page.goto("/#/more"); await page.goto(`/#/brew/log/brew-${brew.id}`);
  await page.getByText("5⅓").first().waitFor();
  ok(true, "saved as exactly 5⅓ and shown that way");
  // Edit brew, on a stepless grinder and one with clicks
  await page.getByRole("button", { name: /^More actions/ }).first().click(); await page.getByTestId("edit-brew").click();
  await at("bl-grind").waitFor();
  ok(await value("bl-grind") === "5⅓", "Edit brew shows the same");
  await page.selectOption("#bl-grinder", niche.id); await at("bl-grind").fill("15.5"); await at("bl-grind").blur();
  assert.equal(await value("bl-grind"), "15.5"); await more("bl-grind").tap();
  ok(await value("bl-grind") === "16.5", "stepless: what's typed is kept, + adds a step");
  await page.selectOption("#bl-grinder", kultra.id); await at("bl-grind").fill("72.4"); await at("bl-grind").blur();
  ok(await value("bl-grind") === "72", "clicks: whole ones");
  const line = await at("bl-grind").evaluate((i) => { const f = i.closest(".field"), l = f.querySelector("label").getBoundingClientRect(), b = i.getBoundingClientRect(); return b.top < l.bottom && b.left >= l.right; });
  ok(line, "the buttons stay beside the label, also with its unit");
  await at("bl-grind").scrollIntoViewIfNeeded(); if (shots) await page.screenshot({ path: `${shots}/grind-log.png` });
  await page.selectOption("#bl-grinder", niche.id); await at("bl-grind").fill("15.5");
  await page.getByRole("button", { name: "Save brew" }).click(); await page.getByText("Brew saved").waitFor(); await page.getByRole("button", { name: "Close", exact: true }).click(); await at("bl-grind").waitFor({ state: "detached" });
  await page.getByText("15.5").first().waitFor();
  // Recipe editor, and the converter
  await page.goto("/#/brew/recipes"); await row.getByTestId("recipe-toggle").click(); await row.getByRole("button", { name: "Edit", exact: true }).click();
  await at("re-grind").waitFor(); await more("re-grind").tap();
  await at("re-grind").scrollIntoViewIfNeeded(); if (shots) await page.screenshot({ path: `${shots}/grind-recipe.png` });
  await page.getByRole("button", { name: /^Save/ }).first().click(); await at("re-grind").waitFor({ state: "detached" });
  near((await send("GET", "/recipes")).find((r) => r.id === recipe.id).grindSetting, 16 / 3);
  await page.goto("/#/brew/guide"); await at("cv-from").waitFor(); await page.selectOption("#cv-from", ode.id);
  await at("cv-value").fill("5.7"); await at("cv-value").blur();
  ok(await value("cv-value") === "5⅔", "the recipe editor and the converter have it too");
  await at("cv-value").scrollIntoViewIfNeeded(); if (shots) await page.screenshot({ path: `${shots}/grind-guide.png` });
  // The gear editor: no dial notation; a Stepless switch
  await page.goto("/#/brew/gear/grinders"); await page.getByTestId(`gear-${ode.id}`).getByRole("button", { name: "Edit" }).click();
  await at("ge-step").waitFor();
  ok(await page.getByText("Dial notation").count() === 0 && await at("ge-step").inputValue() === "1/3" && !(await at("ge-stepless").isChecked()), "the Ode's editor: steps of 1/3, no dial notation");
  await at("ge-stepless").scrollIntoViewIfNeeded(); if (shots) await page.screenshot({ path: `${shots}/grind-gear.png` });
  // A phone's number pad has no "/": 0.33 is a third, exactly.
  await at("ge-step").fill("0.5"); await at("ge-step").blur(); assert.equal(await at("ge-step").inputValue(), "0.5");
  await at("ge-step").fill(""); await at("ge-step").pressSequentially("0.33"); assert.equal(await at("ge-step").inputValue(), "0.33");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await at("ge-step").waitFor({ state: "detached" });
  near((await send("GET", "/gear")).find((g) => g.id === ode.id).grindRanges.step, 1 / 3);
  await page.getByTestId(`gear-${ode.id}`).getByRole("button", { name: "Edit" }).click(); await at("ge-step").waitFor();
  ok(await at("ge-units").inputValue() === "", "numbered settings stay numbered when the grinder is edited again");
  ok(await at("ge-step").inputValue() === "1/3", "0.33 typed on the number pad is saved and shown as 1/3");
  // The number of clicks typed as the step: said on Save, nothing saved until it's put right.
  await at("ge-min").fill("1"); await at("ge-max").fill("40"); await at("ge-step").fill("40");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  ok((await page.getByTestId("ge-count").textContent()).startsWith("1 setting, from 1 to 40"), "the editor counts the settings");
  await page.getByText("Step is the size of one click or mark, usually 1.", { exact: false }).waitFor();
  if (shots) await page.screenshot({ path: `${shots}/grind-step-error.png` });
  near((await send("GET", "/gear")).find((g) => g.id === ode.id).grindRanges.step, 1 / 3);
  await at("ge-step").fill("1"); await at("ge-max").fill("1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("The physical max must be higher than the physical min.").waitFor();
  await at("ge-max").fill("40");
  ok((await page.getByTestId("ge-count").textContent()) === "40 settings, from 1 to 40", "and again once it's right"); if (shots) { await page.getByTestId("ge-count").scrollIntoViewIfNeeded(); await page.waitForTimeout(6000); await page.screenshot({ path: `${shots}/grind-count.png` }); }
  await page.getByRole("button", { name: "Save", exact: true }).click(); await at("ge-step").waitFor({ state: "detached" });
  ok((await send("GET", "/gear")).find((g) => g.id === ode.id).grindRanges.max === 40, "a step of 40 on a 40-click dial is explained, and saves once it's 1");
  // One saved like that before: the field takes what's typed.
  const odd = await send("POST", "/gear", { type: "grinder", name: "Forty Step", grindRanges: { step: 40, min: 1, max: 40, methods: {} } });
  const stuck = await send("POST", "/recipes", { name: "Stuck", brewerId: brewer.id, method: "pourover", doseG: 15, waterG: 250, grinderId: odd.id, grindSetting: 40, steps: [{ label: "Pour", atSec: 0, targetWaterG: 250 }] });
  await page.goto("/#/brew/recipes"); await page.reload(); await page.getByTestId(`recipe-${stuck.id}`).getByTestId("recipe-brew").click();
  await at("sd-grind").fill("20"); await at("sd-grind").blur();
  ok(await value("sd-grind") === "20", "a grinder saved with a step of 40 still takes a typed setting");
  assert.deepEqual(errors, []);
  console.log("grind-field OK");
} finally { if (shots) await page.screenshot({ path: `${shots}/grind-last.png` }).catch(() => {}); await browser.close(); }
