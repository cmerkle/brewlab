// The Brew Log shows added caffeine and Use coffee between the brews: added from its +, changed with a tap, deleted from ⋯, searchable, left out by
// filters and never counted as brews. BASE=http://localhost:3103 node log-extras.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const get = async (p) => (await fetch(`${base}/api/${p}`)).json();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const shot = async (n) => { if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/log-extras-${n}.png` }); } };
const add = async (id) => { await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId(id).click(); };
try {
  const bag = (await get("inventory")).find((b) => b.status !== "finished" && b.remainingG > 20), n = (await get("brews")).length;
  await page.goto(`${base}/#/brew/log`);
  await page.getByTestId("brew-stats").waitFor(); const stats = await page.getByTestId("brew-stats").innerText();
  await add("add-caffeine"); await page.locator("#cd-name").fill("Example Café latte"); await page.locator("#cd-mg").fill("150"); await page.getByRole("button", { name: "Save", exact: true }).click();
  const drink = page.locator('[data-testid^="drink-"]'), use = page.locator('[data-testid^="use-"]');
  await drink.getByText("Caffeine · 150 mg").waitFor();
  await add("add-use"); await page.locator("#uc-bag").selectOption(String(bag.id)); await page.locator("#uc-grams").fill("12"); await page.getByRole("button", { name: "Save", exact: true }).click();
  await use.getByText("Used without a brew · 12 g").waitFor(); assert.match(await use.innerText(), new RegExp(bag.name));
  assert.equal(await page.getByTestId("brew-stats").innerText(), stats, "not counted as brews"); assert.equal((await get("brews")).length, n);
  await shot("list");

  // A tap changes it; what's left in the bag follows.
  const left = async () => (await get("inventory")).find((b) => b.id === bag.id).remainingG;
  assert.equal(await left(), bag.remainingG - 12);
  await use.locator(".brew-open").click(); await page.locator("#eu-grams").fill("10"); await shot("edit"); await page.getByRole("button", { name: "Save", exact: true }).click();
  await use.getByText("· 10 g").waitFor(); assert.equal(await left(), bag.remainingG - 10);
  await drink.locator(".brew-open").click(); await page.locator("#cd-mg").fill("160"); await page.getByRole("button", { name: "Save", exact: true }).click(); await drink.getByText("160 mg").waitFor();
  // Moved to a year ago, it's among the older entries.
  await drink.locator(".brew-open").click(); await page.locator("#cd-when").fill("2024-01-05"); await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator(".log-month").filter({ hasText: "January 2024" }).locator('[data-testid^="drink-"]').waitFor();
  assert.equal(await page.locator(".log-month").last().locator(".log-month-head").innerText().then((t) => /brew/i.test(t)), false, "a month without brews gives no count");

  // Search finds it; one coffee's log has its uses only.
  await page.getByLabel("Search brews").fill("latte 160"); await drink.waitFor(); assert.equal(await use.count(), 0); await page.getByLabel("Search brews").fill("");
  await page.goto(`${base}/#/brew/log/bag-${bag.id}`); await use.waitFor(); assert.equal(await drink.count(), 0);
  // Deleted from the menu; the coffee goes back.
  await page.goto(`${base}/#/brew/log`); await use.locator('[aria-haspopup="menu"]').click(); await page.getByRole("menuitem", { name: "Delete" }).click(); await use.waitFor({ state: "detached" }); assert.equal(await left(), bag.remainingG);
  await drink.locator(".brew-open").click(); await page.getByRole("button", { name: "Delete", exact: true }).click(); await drink.waitFor({ state: "detached" }); assert.equal((await get("caffeine-drinks")).length, 0);
  assert.deepEqual(errors, []); console.log("OK log-extras");
} catch (e) { await shot("failed"); throw e; } finally { await browser.close(); }
