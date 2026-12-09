// Run against a disposable install with demo data: an open bag goes back to unopened, and a bag's dates can be cleared.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const request = async (method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); assert.ok(r.ok, `${method} ${path}`); return r.json(); };
const bag = await request("POST", "inventory", { name: "Date test bag", amountG: 250, roastDate: "2026-11-20", purchaseDate: "2026-11-25", openedDate: "2026-11-27" });
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
try {
  await page.goto(`${base}/#/brew/stash`);
  const card = page.getByTestId(`bag-${bag.id}`);
  assert.equal((await card.getByTestId("bag-status").innerText()).toLowerCase(), "open");
  // ⋯ → Mark unopened (asks first): the opened date goes, and the bag is unopened again.
  await card.getByRole("button", { name: `More actions for ${bag.name}` }).click();
  page.once("dialog", (d) => { assert.match(d.message(), /Mark Date test bag unopened\? Its opened date \(.+\) is cleared/); d.accept(); });
  await page.getByRole("menuitem", { name: "Mark unopened" }).click();
  await page.getByText(`${bag.name} is marked unopened`).waitFor();
  assert.equal((await card.getByTestId("bag-status").innerText()).toLowerCase(), "unopened");
  let saved = await request("GET", `inventory/${bag.id}`);
  assert.equal(saved.openedDate, null); assert.equal(saved.status, "unopened");
  await card.getByRole("button", { name: `More actions for ${bag.name}` }).click();
  assert.equal(await page.getByRole("menuitem", { name: "Mark unopened" }).count(), 0, "only an open bag offers it");
  await page.keyboard.press("Escape");
  // Edit bag: each set date has a Clear link; clearing and saving empties it.
  await card.getByRole("button", { name: `More actions for ${bag.name}` }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  assert.ok(await page.getByTestId("bf-openedDate-clear").isDisabled(), "× is shown but disabled for an empty date");
  assert.ok(await page.getByTestId("bf-purchaseDate-clear").isEnabled());
  await page.getByRole("button", { name: "Clear purchase date" }).click();
  assert.equal(await page.locator("#bf-purchaseDate").inputValue(), "");
  assert.ok(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "the phone context is a touch screen");
  assert.notEqual(await page.evaluate(() => document.activeElement?.id), "bf-purchaseDate", "on a touch screen Clear doesn't focus the date (that opens the picker)");
  assert.ok(await page.getByTestId("bf-purchaseDate-clear").isDisabled(), "× stays, disabled, once the date is empty");
  await page.getByRole("button", { name: "Save bag" }).click();
  await page.getByTestId("bag-form").waitFor({ state: "detached" });
  saved = await request("GET", `inventory/${bag.id}`);
  assert.equal(saved.purchaseDate, null, "the cleared date is saved empty");
  assert.equal(saved.roastDate, "2026-11-20", "other dates are kept");
  console.log("Stash dates: Mark unopened, and Clear on a bag's dates.");
} finally {
  await fetch(`${base}/api/inventory/${bag.id}`, { method: "DELETE" }).catch(() => {});
  await browser.close();
}
