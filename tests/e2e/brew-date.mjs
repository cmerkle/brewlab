// Run against a disposable install with demo data: an edited brew keeps its time unless its day changes.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const request = async (method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); assert.ok(r.ok, `${method} ${path}`); return r.json(); };
const at = new Date(2024, 4, 10, 7, 45).toISOString(); // 07:45 local on 2024-05-10
const brew = await request("POST", "brews", { doseG: 15, waterG: 250, notes: "Brew date test", brewedAt: at });
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const openEdit = async () => {
  await page.goto(`${base}/#/brew/log`);
  await page.locator(`[data-testid="brew-${brew.id}"]`).getByTestId("brew-details-open").click();
  await page.getByRole("button", { name: "More actions for this brew" }).click(); // Edit is in the page's ⋯
  await page.getByTestId("edit-brew").dispatchEvent("click");
};
try {
  await openEdit();
  assert.equal(await page.locator("#bl-date").inputValue(), "2024-05-10", "an edit shows the brew's own day");
  await page.locator("#bl-notes").fill("Brew date test, edited");
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText("Brew saved", { exact: true }).waitFor();
  assert.equal((await request("GET", "brews")).find((b) => b.id === brew.id).brewedAt, at, "saving without a new day keeps the time");
  await page.locator("#bl-date").fill("2024-05-08");
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText("Brew saved", { exact: true }).last().waitFor();
  const moved = (await request("GET", "brews")).find((b) => b.id === brew.id).brewedAt;
  assert.equal(await page.evaluate((iso) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }, moved), "2024-5-8", "a new day moves the brew");
  console.log("Brewed on: an edit keeps the time unless the day changes.");
} finally { await browser.close(); await request("DELETE", `brews/${brew.id}`); }
