// Caffeine from a drink you didn't brew: added on the caffeine chart, counted today, changed from the day's list, remembered by name.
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
const until = (n) => page.waitForFunction((x) => Math.abs(Number(/Today · ([\d,]+)/.exec(document.querySelector('[data-testid="caffeine-today"]').textContent)[1].replace(",", "")) - x) <= 1, n);
try {
  const brews = (await get("/brews")).length;
  await page.goto(`${base}/#/brew/insights/overview`);
  const add = page.getByRole("button", { name: "Add caffeine from a drink you didn't brew" });
  await add.scrollIntoViewIfNeeded();
  const was = await today();
  await shot("card");
  await add.click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Say what you had.").waitFor();
  await page.locator("#cd-name").fill("Café latte");
  await page.locator("#cd-mg").fill("150");
  await shot("form");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await gone();
  await until(was + 150);
  assert.equal((await get("/brews")).length, brews, "not a brew");
  // The same name again brings its caffeine.
  await add.click();
  await page.locator("#cd-name").fill("café latte");
  assert.equal(await page.locator("#cd-mg").inputValue(), "150");
  await page.getByRole("button", { name: "Cancel" }).click(); await gone();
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
