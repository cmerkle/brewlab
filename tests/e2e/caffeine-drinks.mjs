// Caffeine from a drink you didn't brew: added from the Brew Log's +, counted today, changed from the day's list, remembered by name.
// BASE=http://localhost:3103 node caffeine-drinks.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const get = async (url) => (await fetch(`${base}/api${url}`)).json();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 780 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
page.on("dialog", (d) => d.accept());
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const shot = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/caf-${name}.png` }); } };
const gone = () => page.waitForFunction(() => !document.querySelector(".fullscreen"));
const today = async () => Number(/Today · ([\d,]+)/.exec(await page.getByTestId("caffeine-today").textContent())[1].replace(",", ""));
const until = async (n) => { await page.getByTestId("caffeine-today").waitFor(); return page.waitForFunction((x) => Math.abs(Number(/Today · ([\d,]+)/.exec(document.querySelector('[data-testid="caffeine-today"]').textContent)[1].replace(",", "")) - x) <= 1, n); };
try {
  const brews = (await get("/brews")).length;
  await page.goto(`${base}/#/brew/insights/overview`);
  await page.getByTestId("caffeine-today").waitFor();
  const was = await today();
  const add = async () => { await page.goto(`${base}/#/brew/log`); await page.getByRole("button", { name: "Add to your log" }).click(); if (process.env.SHOTS) await shot("menu"); await page.getByTestId("add-caffeine").click(); await page.locator("#cd-name").waitFor(); };
  await add();
  // Every box of the form starts and ends at the same place.
  const boxes = await page.evaluate(() => ["cd-name", "cd-mg", "cd-when", "cd-when-time"].map((id) => { const e = document.getElementById(id), r = (e.closest(".with-suffix, .list-entry, .date-clear") ?? e).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)].join("-"); }));
  assert.equal(new Set(boxes).size, 1, `aligned: ${boxes}`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Say what you had.").waitFor();
  await page.locator("#cd-name").fill("Café latte");
  await page.locator("#cd-mg").fill("150");
  await shot("form");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await gone();
  await page.goto(`${base}/#/brew/insights/overview`); await until(was + 150);
  assert.equal((await get("/brews")).length, brews, "not a brew");
  // The same name again brings its caffeine.
  await add();
  await page.waitForTimeout(300); await page.locator("#cd-name").fill("café latte");
  assert.equal(await page.locator("#cd-mg").inputValue(), "150");
  await page.getByRole("button", { name: "Cancel" }).click(); await gone();
  // Use coffee is in the same menu.
  const bag = (await get("/inventory")).find((b) => b.status === "open" && b.amountG != null);
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-use").click();
  await page.locator("#uc-bag").selectOption(String(bag.id)); await page.locator("#uc-grams").fill("7"); await shot("use");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await gone();
  assert.equal((await get("/inventory")).find((b) => b.id === bag.id).remainingG, Math.round((bag.remainingG - 7) * 10) / 10);
  await page.goto(`${base}/#/brew/insights/overview`);
  // The day's list has it; a tap changes or deletes it.
  await page.getByTestId("chart-caffeine").getByRole("button", { name: /Open details/ }).last().click();
  await page.getByTestId("drill-drinks").getByText("Café latte").waitFor();
  assert.equal(await page.getByRole("dialog").getByRole("heading").first().innerText(), "Caffeine");
  assert.match(await page.getByTestId("drill-drinks").innerText(), /\d:\d\d.*150 mg\s+Edit/s, "its time, and that it can be changed");
  await shot("drill");
  await page.getByRole("button", { name: "Edit Café latte, 150 mg" }).click();
  await page.locator("#cd-mg").fill("90");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await gone();
  await until(was + 90);
  await page.getByTestId("chart-caffeine").getByRole("button", { name: /Open details/ }).last().click();
  await page.getByRole("button", { name: "Edit Café latte, 90 mg" }).click();
  await page.getByRole("button", { name: "Delete" }).click(); await gone();
  await until(was);
  assert.deepEqual(errors, []);
  console.log("OK caffeine-drinks");
} catch (e) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/caf-fail.png` }); throw e; } finally { await browser.close(); }
