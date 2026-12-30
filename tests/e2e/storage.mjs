// Frozen-storage interactions on an isolated install with sign-in off and setup completed.
// BASE=http://127.0.0.1:3127 node storage.mjs
import assert from "node:assert/strict";
import { chromium, webkit, devices } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:3127";
const browser = await (process.env.BROWSER === "webkit" ? webkit : chromium).launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
const ids = [];
const call = async (method, path, body) => {
  const response = await ctx.request.fetch(`${BASE}${path}`, { method, ...(body ? { data: body } : {}) });
  assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
  return response.json();
};
const closeDialog = async () => { await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" }); };
try {
  if ((await call("GET", "/api/auth/me")).signin) throw new Error("Use an isolated install with sign-in off.");
  const bag = await call("POST", "/api/inventory", { name: "Test frozen coffee with a very long name", roastDate: "2025-01-01", openedDate: "2025-01-04", roastLevel: "Light" });
  const unknown = await call("POST", "/api/inventory", { name: "Test unknown roast" });
  ids.push(bag.id, unknown.id);
  await page.goto(`${BASE}/#/brew/stash`);
  const card = page.getByTestId(`bag-${bag.id}`);
  await card.getByRole("button", { name: /^More actions for/ }).click(); await page.getByRole("menuitem", { name: "Freeze…" }).click();
  let dialog = page.getByRole("dialog");
  assert.equal(await dialog.locator('input[type="date"]').count(), 1);
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
    for (const [width, height] of [[320, 568], [375, 667], [667, 375], [466, 678], [678, 466]]) {
      await page.setViewportSize({ width, height });
      const bounds = await dialog.getByLabel("Frozen on", { exact: true }).evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; });
      assert.ok(bounds.left >= 0 && bounds.right <= width, `${theme} freeze field fits at ${width}×${height}`);
    }
  }
  await dialog.getByLabel("Frozen on", { exact: true }).fill("2025-01-11"); await dialog.getByLabel("Frozen on, time").fill("12:00");
  await dialog.getByRole("button", { name: "Freeze", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await card.locator(".status.frozen").waitFor();
  await card.getByTestId("bag-open").click();
  const profile = page.getByTestId(`coffee-${bag.id}`);
  await profile.getByText(/^Day \d+ · clock paused/).waitFor();
  await profile.getByText(/^Since Jan 11, 2025 · /).waitFor();
  await page.getByRole("button", { name: "Back to Stash" }).click();
  await card.getByRole("button", { name: "Thaw…" }).click();
  dialog = page.getByRole("dialog");
  assert.equal(await dialog.locator('input[type="date"]').count(), 1);
  await dialog.getByLabel("Thawed on", { exact: true }).fill("2025-03-12"); await dialog.getByLabel("Thawed on, time").fill("12:00");
  await dialog.getByRole("button", { name: "Thaw", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await card.locator(".status.frozen").count(), 0);
  await card.getByTestId("bag-open").click();
  await profile.getByTestId("bag-opened").getByText(/Jan 4, 2025/).waitFor();
  await page.getByRole("button", { name: "Back to Stash" }).click();
  await card.getByRole("button", { name: `More actions for ${bag.name}` }).click();
  await page.getByRole("menuitem", { name: "Storage history" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByText("Frozen period", { exact: true }).waitFor();
  assert.equal(await dialog.locator('input[type="date"]').count(), 0);
  await dialog.getByRole("button", { name: "Edit", exact: true }).click();
  await dialog.getByLabel("Thawed on (leave empty if still frozen)", { exact: true }).fill("2025-01-01"); await dialog.getByLabel("Thawed on (leave empty if still frozen), time").fill("12:00");
  await dialog.getByRole("button", { name: "Save period" }).click();
  await dialog.getByRole("alert").getByText(/thaw after freezing/i).waitFor();
  await dialog.getByLabel("Thawed on (leave empty if still frozen)", { exact: true }).fill("2025-03-13"); await dialog.getByLabel("Thawed on (leave empty if still frozen), time").fill("12:00");
  await dialog.getByRole("button", { name: "Save period" }).click();
  await dialog.getByText(/Thawed Mar 13, 2025/).waitFor();
  await dialog.getByRole("button", { name: "Add a freeze period" }).click();
  await dialog.getByLabel("Frozen on", { exact: true }).fill("2025-04-01"); await dialog.getByLabel("Frozen on, time").fill("12:00");
  await dialog.getByLabel("Thawed on (leave empty if still frozen)", { exact: true }).fill("2025-04-05"); await dialog.getByLabel("Thawed on (leave empty if still frozen), time").fill("12:00");
  await dialog.getByRole("button", { name: "Save period" }).click();
  await dialog.getByText(/Thawed Apr 5, 2025/).waitFor();
  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "Delete", exact: true }).last().click();
  await dialog.getByText(/Thawed Apr 5, 2025/).waitFor({ state: "detached" });
  await closeDialog();
  const saved = await call("GET", `/api/inventory/${bag.id}`);
  assert.equal(saved.frozenPeriods.length, 1);
  assert.match(saved.frozenPeriods[0].to, /^2025-03-13T12:00/);
  const missing = page.getByTestId(`bag-${unknown.id}`);
  await missing.getByRole("button", { name: /^More actions for/ }).click(); await page.getByRole("menuitem", { name: "Freeze…" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByText(/roast date is unknown/i).waitFor();
  await dialog.getByRole("button", { name: "Freeze", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await missing.getByRole("button", { name: "Add roast date" }).waitFor();
  assert.equal((await call("GET", `/api/inventory/${unknown.id}`)).roastDate, null);
  for (const [width, height] of [[320, 568], [375, 667], [667, 375], [466, 678], [678, 466]]) {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(overflow, false, `no horizontal overflow at ${width}×${height}`);
  }
  console.log("Frozen storage: freeze, thaw, history edits, missing roast date and responsive layouts passed.");
} finally {
  for (const id of ids) await ctx.request.delete(`${BASE}/api/inventory/${id}`);
  await browser.close();
}
