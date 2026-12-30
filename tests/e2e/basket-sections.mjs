// Baskets for any brewer, each with its own filters: an extra one on an Aiden, two on a drip machine (the filter follows), an AeroPress's caps.
// BASE=http://localhost:3103 node basket-sections.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 900 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const shot = async (name, at) => { if (at) await at.evaluate((e) => e.scrollIntoView({ block: "start" })); if (process.env.SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/bs-${name}.png` }); } };
const gear = async (id) => (await send("GET", "/gear")).find((g) => g.id === id);
const edit = async (id) => { await page.getByTestId(`gear-${id}`).getByRole("button", { name: /^Edit/ }).first().click(); await page.locator("#ge-name").waitFor(); };
const save = async () => { await page.getByRole("button", { name: "Save", exact: true }).click(); await page.locator("#ge-name").waitFor({ state: "detached" }); };
const group = (i) => page.getByTestId(`ge-baskets-group-${i}`);
try {
  const aiden = await send("POST", "/gear/from-catalog", { catalogId: "fellow-aiden" });
  await go("brew/gear/brewers");
  await edit(aiden.id);
  assert.equal(await page.getByTestId("ge-fits").count(), 0, "its filters are listed once, by basket");
  // Two filters for one basket, and a basket of your own.
  await page.getByTestId("ge-baskets-fits-0-add").click(); await page.locator("#ge-baskets-fits-0-1").selectOption("cone-03");
  await page.getByTestId("ge-baskets-add").click();
  await page.waitForFunction(() => document.activeElement?.id === "ge-baskets-2");
  assert.equal(await group(2).locator("select[id^=ge-baskets-fits]").count(), 0, "nothing assumed where its baskets differ");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByText("Give the new basket a name.").waitFor();
  await page.locator("#ge-baskets-2").fill("Mesh cone");
  await page.getByTestId("ge-baskets-fits-2-add").click(); await page.locator("#ge-baskets-fits-2-0").selectOption("cone-01");
  await shot("aiden", page.getByTestId("ge-baskets")); await shot("aiden-own", group(2));
  await save();
  assert.deepEqual((await gear(aiden.id)).baskets.map((b) => [b.name, b.mode, b.fits]), [["Single-serve", "ss", ["wedge-2", "cone-03"]], ["Batch", "batch", ["basket-8-12"]], ["Mesh cone", "ss", ["cone-01"]]]);
  await page.getByTestId(`gear-${aiden.id}`).getByTestId("gear-toggle").click();
  assert.match(await page.getByTestId("takes-filters").innerText(), /Single-serve · Wedge #2 \(102\), Cone 03[^\n]*[\s\S]*Batch · [\s\S]*Mesh cone · /); await shot("aiden-card", page.getByTestId(`gear-${aiden.id}`));

  // It can be picked: the recipe says it, Brew setup starts with it, the brew keeps it, and Batch still changes the water.
  const small = await send("POST", "/filters", { name: "Example Small", material: "paper", fits: ["cone-01"] }), wedge = await send("POST", "/filters", { name: "Example Wedge", material: "paper", fits: ["wedge-2"] });
  const r = await send("POST", "/recipes", { name: "Aiden cup", brewerId: aiden.id, method: "pourover", doseG: 20, waterG: 320, tempC: 93, basket: { name: "Mesh cone" }, filters: [{ id: small.id, name: small.name, n: 1, place: null }], steps: [{ label: "Bloom", detail: null, atSec: 0, targetWaterG: 60 }, { label: "Pour", detail: null, atSec: 40, targetWaterG: 320 }] });
  await go("brew/recipes");
  const row = page.locator(".card").filter({ hasText: "Aiden cup" });
  await row.getByTestId("recipe-brew").first().click();
  const label = () => page.locator("#sd-basket").evaluate((e) => e.selectedOptions[0].textContent);
  await page.locator("#sd-basket").waitFor(); assert.equal(await label(), "Mesh cone");
  const water = await page.locator("#sd-water").inputValue();
  await shot("aiden-setup");
  await page.locator("#sd-basket").selectOption({ label: "Single-serve" });
  assert.equal(await page.locator("#sd-water").inputValue(), water, "the same mode: the water stays");
  await page.locator('[id^="sd-filter"]').first().waitFor();
  assert.ok(await page.getByText("Example Wedge").count(), "the filter that goes in it");
  await page.locator("#sd-basket").selectOption({ label: "Batch" }); assert.notEqual(await page.locator("#sd-water").inputValue(), water);
  await page.locator("#sd-basket").selectOption({ label: "Mesh cone" });
  await page.reload(); await page.locator("#sd-basket").waitFor(); assert.equal(await label(), "Mesh cone", "kept through a reload");
  await page.getByRole("button", { name: "Log brew", exact: true }).click();
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(async () => (await (await fetch("/api/brews")).json()).some((b) => b.recipeName === "Aiden cup"));
  assert.equal((await send("GET", "/brews")).find((b) => b.recipeName === "Aiden cup").basket.name, "Mesh cone");
  // The recipe editor has it too.
  await page.waitForFunction(() => !document.querySelector(".fullscreen")); await page.waitForTimeout(300);
  await go("brew/recipes"); await row.getByTestId("recipe-toggle").click(); await row.getByRole("button", { name: /^Edit/ }).first().click();
  assert.equal(await page.locator("#re-basket").evaluate((e) => e.selectedOptions[0].textContent), "Mesh cone");
  await page.locator("#re-basket").selectOption({ label: "Single-serve" }); await page.getByRole("button", { name: /^Save( recipe)?$/ }).click(); await page.locator("#re-basket").waitFor({ state: "detached" });
  const now = (await send("GET", "/recipes")).find((x) => x.id === r.id); assert.deepEqual([now.basket.name, now.filters?.[0]?.name], ["Single-serve", "Example Wedge"]);

  // An AeroPress's caps: the first takes over its filters; the last one taken off gives them back.
  const press = (await send("GET", "/gear")).find((g) => /^AeroPress/.test(g.name) && g.type === "brewer"), had = press.filterFits;
  await go("brew/gear/brewers"); await edit(press.id);
  assert.deepEqual([await page.locator("#ge-baskets-0").inputValue(), await page.locator("#ge-baskets-1").inputValue()], ["Standard", "Flow control"], "the library's");
  for (const name of ["Standard", "Flow control"]) await page.getByRole("button", { name: `Remove ${name}`, exact: true }).click();
  assert.match(await page.getByTestId("ge-baskets-add").innerText(), /Add a cap/); await shot("caps-none", page.getByTestId("ge-fits"));
  await page.getByTestId("ge-baskets-add").click(); await page.locator("#ge-baskets-0").fill("Standard");
  assert.equal(await page.locator("#ge-baskets-fits-0-0").inputValue(), had[0].fit); assert.equal(await page.locator("#ge-baskets-g-0").count(), 1, "asked for a cap too");
  await page.getByTestId("ge-baskets-add").click(); await page.locator("#ge-baskets-1").fill("Flow control");
  await shot("caps", page.getByTestId("ge-baskets")); await save();
  assert.deepEqual((await gear(press.id)).baskets.map((b) => b.name), ["Standard", "Flow control"]); assert.deepEqual((await gear(press.id)).filterFits.map((x) => x.fit), had.map((x) => x.fit));
  await go("brew/log"); await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click(); await page.locator("#bl-brewer").selectOption(press.id);
  assert.match(await page.locator("label[for=bl-basket]").innerText(), /^Cap$/); await page.locator("#bl-basket").selectOption({ label: "Flow control" }); await page.locator("#bl-dose").fill("15"); await page.locator("#bl-water").fill("230"); await shot("caps-log");
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(async () => (await (await fetch("/api/brews")).json()).some((b) => b.basket?.name === "Flow control"));
  const b = (await send("GET", "/brews")).find((x) => x.basket?.name === "Flow control");
  await page.waitForFunction(() => !document.querySelector(".fullscreen")); await page.waitForTimeout(300);
  await go(`brew/log/brew-${b.id}`); await page.getByText("Flow control").first().waitFor(); assert.match(await page.locator("main").innerText(), /Cap\s+Flow control/i); await shot("caps-brew");
  await go("brew/gear/brewers"); await edit(press.id);
  for (let i = 0; i < 2; i++) await group(0).getByRole("button", { name: /^Remove (Standard|Flow control)$/ }).click();
  assert.equal(await page.locator("#ge-fits-0").inputValue(), had[0].fit); await save();
  assert.deepEqual([(await gear(press.id)).baskets, (await gear(press.id)).filterFits.map((x) => x.fit)], [[], had.map((x) => x.fit)]);
  // A plain dripper can have them too, called what you like.
  const cone = (await send("GET", "/gear")).find((g) => /V60/.test(g.name));
  await go("brew/gear/brewers"); await edit(cone.id); await page.getByTestId("ge-baskets-add").click(); await page.locator("#ge-baskets-0").fill("Steel mesh");
  assert.deepEqual(await page.locator("#ge-baskets-called option").allTextContents(), ["Basket", "Cap", "Insert", "Custom…"]);
  await page.locator("#ge-baskets-called").selectOption("Insert"); assert.match(await page.getByTestId("ge-baskets").innerText(), /Inserts and filters/);
  await page.locator("#ge-baskets-called").selectOption({ label: "Custom…" }); await page.locator("#ge-baskets-called-custom").fill("Mesh"); await shot("called", page.getByTestId("ge-baskets")); await save();
  assert.equal((await gear(cone.id)).basketName, "Mesh");
  await go("brew/log"); await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click(); await page.locator("#bl-brewer").selectOption(cone.id);
  assert.match(await page.locator("label[for=bl-basket]").innerText(), /^Mesh$/);
  assert.deepEqual(errors, []);
  console.log("basket-sections OK");
} catch (e) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/bs-fail.png` }); throw e; } finally { await browser.close(); }
