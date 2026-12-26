// Gear's tabs: each address, the tab this device used last, old links to one piece of gear, new gear landing on its own tab, and Back.
//   BASE=http://127.0.0.1:3103 node gear-tabs.mjs   (an install with demo data)
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3103";
const api = async (m, u, b) => { const r = await fetch(base + "/api" + u, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); assert.ok(r.ok, `${m} ${u} ${r.status}`); return r.json(); };
const gear = await api("GET", "/gear");
const grinder = gear.find((g) => g.type === "grinder"), brewer = gear.find((g) => g.type === "brewer");
const browser = await chromium.launch();
const ctx = await browser.newContext(devices["iPhone 13"]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const card = (g) => page.getByTestId(`gear-${g.id}`);
const on = (slug) => page.locator(`[data-testid="gear-tab-${slug}"][aria-current="page"]`).waitFor();
try {
  await page.goto(`${base}/#/brew/gear`);
  await on("grinders");
  await card(grinder).waitFor();
  assert.equal(await card(brewer).count(), 0, "one kind at a time");
  assert.equal(await page.getByTestId("gear-tab-other").count(), 0, "no Other tab without old items");

  // Switching replaces the history entry, and the tab is remembered.
  await page.goto(`${base}/#/brew/recipes`);
  await page.evaluate(() => { location.hash = "#/brew/gear"; });
  await on("grinders");
  await page.getByTestId("gear-tab-brewers").click();
  await on("brewers");
  await card(brewer).waitFor();
  assert.equal(await page.evaluate(() => location.hash), "#/brew/gear/brewers");
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/brew/recipes");
  await page.evaluate(() => { location.hash = "#/brew/gear"; });
  await on("brewers");

  // A link to one piece of gear opens it on its own tab: today's form, and the bare id from before the tabs.
  for (const arg of [`edit_${grinder.id}`, grinder.id]) {
    await page.goto(`${base}/#/brew/recipes`);
    await page.goto(`${base}/#/brew/gear/${arg}`);
    await page.locator("#ge-name").waitFor();
    assert.equal(await page.locator("#ge-name").inputValue(), grinder.name);
    await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
    await page.locator("#ge-name").waitFor({ state: "detached" });
    await on("grinders");
    await page.waitForFunction(() => location.hash === "#/brew/gear/grinders");
    await card(grinder).waitFor();
    await page.goBack(); // to where the link was, not to the editor again
    await page.waitForFunction(() => location.hash === "#/brew/recipes");
    assert.equal(await page.locator("#ge-name").count(), 0);
    await page.goto(`${base}/#/brew/gear/grinders`);
  }

  // A blank one starts as the tab's kind, and lands on the tab of what it was saved as.
  await page.getByTestId("gear-tab-brewers").click();
  await on("brewers");
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-blank").click();
  assert.equal(await page.locator("#ge-type").inputValue(), "brewer");
  await page.selectOption("#ge-type", "grinder");
  await page.fill("#ge-name", "Tab test grinder");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await on("grinders");
  await page.getByRole("heading", { name: "Tab test grinder" }).waitFor();
  await page.waitForFunction(() => location.hash === "#/brew/gear/grinders" && !history.state?.brewlabDialogDepth);
  // From the library: the sheet stays open for more, then the page is on the tab of what was added last.
  await page.getByTestId("gear-tab-brewers").click();
  await on("brewers");
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-new").click();
  await page.getByTestId("lib-tab-grinder").click();
  await page.getByRole("button", { name: "Add Niche Zero", exact: true }).click();
  await page.getByRole("button", { name: "Add another Niche Zero" }).waitFor();
  await page.waitForTimeout(400);
  assert.equal(await page.getByTestId("gear-library").count(), 1, "adding one keeps the library open");
  await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
  await on("grinders");
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => location.hash), "#/brew/gear/grinders", "and it stays there");
  // The library opens on the tab's kind.
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-new").click();
  assert.equal(await page.getByTestId("lib-tab-grinder").getAttribute("aria-selected"), "true");
  await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();

  // Care due on a brewer: its tab has the dot, the other doesn't.
  await api("PUT", "/settings", { gearCare: { enabled: true, since: null, intervals: {} } });
  await api("PUT", `/gear/${brewer.id}`, { ...brewer, care: { "own-test": { label: "Soak it", amount: null, days: 7 } } });
  await api("POST", `/gear/${brewer.id}/care`, { task: "own-test", doneAt: "2026-01-05T12:00:00.000Z" });
  await page.reload();
  await page.getByTestId("gear-tab-brewers").locator(".tab-dot").waitFor();
  assert.equal(await page.getByTestId("gear-tab-grinders").locator(".tab-dot").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Gear tabs: all checks passed");
} finally { await browser.close(); }
