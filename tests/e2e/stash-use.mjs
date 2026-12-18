// Run against a disposable install with demo data: "Use coffee" takes grams from a bag without a brew.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const request = async (method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); assert.ok(r.ok, `${method} ${path}`); return r.json(); };
const bag = await request("POST", "inventory", { name: "Use coffee test bag", amountG: 340 });
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
try {
  await page.goto(`${base}/#/brew/stash`);
  const card = page.getByTestId(`bag-${bag.id}`);
  // From the ⋯ menu: type the grams and press Enter.
  await card.getByRole("button", { name: `More actions for ${bag.name}` }).click();
  await page.getByRole("menuitem", { name: "Use coffee…" }).click();
  await page.waitForFunction((id) => document.activeElement?.id === `bag-use-${id}`, bag.id);
  await page.keyboard.type("20");
  await page.keyboard.press("Enter");
  await page.getByText(`Used 20 g of ${bag.name} · 320 g left`).waitFor();
  assert.equal(await card.getByTestId("bag-remaining").innerText(), "320 g");
  assert.equal(await card.getByTestId("bag-use").count(), 0, "the form closes after use");
  assert.equal((await card.getByTestId("bag-status").innerText()).toLowerCase(), "open", "using coffee opens the bag");
  // The quick link next to Remaining on the coffee page does the same.
  await card.getByTestId("bag-open").click();
  const profile = page.getByTestId(`coffee-${bag.id}`);
  await profile.getByRole("button", { name: `Use coffee from ${bag.name}` }).click();
  await profile.getByLabel("Grams used").fill("5");
  await profile.getByRole("button", { name: "Use", exact: true }).click();
  await page.getByText(`Used 5 g of ${bag.name} · 315 g left`).waitFor();
  // Cancel leaves it alone.
  await profile.getByRole("button", { name: `Use coffee from ${bag.name}` }).click();
  await profile.getByLabel("Grams used").fill("50");
  await profile.getByRole("button", { name: "Cancel" }).click();
  assert.equal((await request("GET", "inventory")).find((b) => b.id === bag.id).remainingG, 315);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
  console.log("Use coffee: menu and quick link, Enter submits, cancel leaves it, the bag opens.");
} finally { await browser.close(); await request("DELETE", `inventory/${bag.id}`); }
