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
  await page.waitForFunction((id) => document.activeElement?.id === "uc-grams");
  await page.keyboard.type("20");
  await page.keyboard.press("Enter");
  await page.getByText(`Used 20 g of ${bag.name} · 320 g left`).waitFor();
  assert.equal(await card.getByTestId("bag-remaining").innerText(), "320 g");
  assert.equal(await page.getByTestId("use-coffee").count(), 0, "the form closes after use");
  assert.equal((await card.getByTestId("bag-status").innerText()).toLowerCase(), "open", "using coffee opens the bag");
  // The quick link next to Remaining on the coffee page does the same.
  await card.getByTestId("bag-open").click();
  const profile = page.getByTestId(`coffee-${bag.id}`);
  await profile.getByRole("button", { name: `Use coffee from ${bag.name}` }).click();
  assert.match(await page.getByTestId("use-coffee").innerText(), /Use coffee test bag/);
  await page.locator("#uc-grams").fill("400"); await page.getByText("More than the 320 g left").waitFor();
  await page.locator("#uc-grams").fill("5"); await page.reload(); await page.locator("#uc-grams").waitFor(); assert.equal(await page.locator("#uc-grams").inputValue(), "5", "kept through a reload (a phone folding)");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText(`Used 5 g of ${bag.name} · 315 g left`).waitFor();
  // Cancel leaves it alone.
  await profile.getByRole("button", { name: `Use coffee from ${bag.name}` }).click();
  await page.locator("#uc-grams").fill("50"); page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancel" }).click(); await page.getByTestId("use-coffee").waitFor({ state: "detached" });
  assert.equal((await request("GET", "inventory")).find((b) => b.id === bag.id).remainingG, 315);
  // Usage history, from the timeline or the ⋯ menu: change one, remove one, and what's left follows.
  await profile.getByTestId("coffee-timeline").getByRole("button", { name: "Used 5 g" }).click();
  const history = page.getByTestId("usage-dialog");
  await history.getByText("25 g", { exact: true }).waitFor();
  await history.getByRole("button", { name: /^Edit the use of 5 g/ }).click();
  await page.locator("#eu-grams").fill("8");
  await page.locator("#eu-when").fill("2025-01-05"); await page.locator("#eu-when-time").fill("08:30");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/usage-edit.png` });
  await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByTestId("edit-use").waitFor({ state: "detached" });
  await history.getByText("28 g", { exact: true }).waitFor();
  await history.getByText("312 g", { exact: true }).waitFor();
  await history.getByText(/Jan 5, 2025 · 8:30/).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/usage.png` });
  page.once("dialog", (d) => d.accept());
  await history.getByRole("button", { name: /^Delete the use of 20 g/ }).click();
  await history.getByTestId("usage-total").getByText("8 g", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await history.waitFor({ state: "detached" });
  assert.equal(await profile.getByTestId("coffee-timeline").getByRole("button", { name: /^Used/ }).count(), 1, "the timeline follows");
  assert.equal((await request("GET", "inventory")).find((b) => b.id === bag.id).remainingG, 332);
  await page.goto(`${base}/#/brew/stash`);
  await card.getByRole("button", { name: `More actions for ${bag.name}` }).click();
  await page.getByRole("menuitem", { name: "Usage history" }).click();
  await history.getByTestId("usage-total").getByText("8 g", { exact: true }).waitFor();
  // A correction of what's left is an entry too, and the coffee page's number is the history's total.
  await request("POST", `inventory/${bag.id}/remaining`, { remainingG: 320 });
  await page.goto(`${base}/#/brew/stash/bag-${bag.id}`);
  await page.reload();
  const line = page.getByTestId("bag-unlogged");
  assert.equal(await line.innerText(), "20 g without a brew");
  await line.click();
  assert.equal(await page.getByTestId("usage-total").innerText(), "20 g");
  await history.getByText("Corrected · 12 g less").waitFor();
  await page.waitForTimeout(300);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/usage.png` });
  page.once("dialog", (d) => d.accept());
  await history.getByRole("button", { name: /^Undo the correction of 12 g/ }).click();
  await page.getByTestId("usage-total").getByText("8 g", { exact: true }).waitFor();
  // Someone else's use has their name and no buttons; grams with no entry are one line.
  await page.route("**/usage", (r) => r.fulfill({ json: { unloggedG: 117, undatedG: 81, entries: [{ id: 1, kind: "use", grams: 18, at: "2025-01-06T07:28:00Z", mine: true, by: null }, { id: 2, kind: "use", grams: 18, at: "2025-01-05T10:35:00Z", mine: false, by: "Sam" }] } }));
  await page.reload();
  await line.click();
  await page.getByTestId("usage-undated").getByText("81 g with no date").waitFor();
  assert.match(await page.getByTestId("use-2").innerText(), /18 g\s+Sam · Jan 5, 2025/);
  assert.equal(await page.getByTestId("use-2").getByRole("button").count(), 0);
  await page.waitForTimeout(300);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/usage-edit.png` });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll");
  console.log("Use coffee: menu and quick link, Enter submits, cancel leaves it, the bag opens; its history can be changed.");
} finally { await browser.close(); await request("DELETE", `inventory/${bag.id}`); }
