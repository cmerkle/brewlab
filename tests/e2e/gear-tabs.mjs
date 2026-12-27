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

  // + adds what the tab holds, on every tab: its library, and a blank one that doesn't ask what it is.
  const back = () => page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
  for (const kind of ["brewer", "grinder"]) {
    await page.getByTestId(`gear-tab-${kind}s`).click();
    await on(`${kind}s`);
    await page.getByRole("button", { name: "Add gear" }).click();
    assert.equal(await page.getByTestId("add-new").innerText(), `${kind[0].toUpperCase()}${kind.slice(1)} library…`);
    assert.equal(await page.getByTestId("add-blank").innerText(), `New ${kind}…`);
    await page.getByTestId("add-new").click();
    await page.getByRole("heading", { name: `Add ${kind}s`, exact: true }).waitFor();
    await page.locator('[data-testid="gear-library"] li').first().waitFor();
    assert.equal(await page.locator('li[data-lib="niche-zero"]').count(), kind === "grinder" ? 1 : 0);
    assert.equal(await page.locator('li[data-lib="hario-v60-02"]').count(), kind === "brewer" ? 1 : 0, "only what the tab holds");
    await page.getByRole("button", { name: `Add custom ${kind}` }).click();
    await page.getByRole("heading", { name: `Add a ${kind}`, exact: true }).waitFor();
    assert.equal(await page.locator("#ge-type").count(), 0, "a blank one isn't asked its type");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/blank-${kind}.png` });
    await back();
    await page.waitForFunction(() => !history.state?.brewlabDialogDepth);
  }
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-blank").click();
  await page.fill("#ge-name", "Tab test grinder");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("heading", { name: "Tab test grinder" }).waitFor();
  assert.equal((await api("GET", "/gear")).find((g) => g.name === "Tab test grinder").type, "grinder");
  await page.waitForFunction(() => location.hash === "#/brew/gear/grinders" && !history.state?.brewlabDialogDepth);
  // Edit doesn't ask it either; only something that is neither (an old "Other") can be made one.
  await page.goto(`${base}/#/brew/gear/${(await api("GET", "/gear")).find((g) => g.name === "Tab test grinder").id}`);
  await page.locator("#ge-name").waitFor();
  assert.equal(await page.locator("#ge-type").count(), 0, "Edit has no Type");
  await back();
  await on("grinders");
  await page.waitForFunction(() => !history.state?.brewlabDialogDepth);
  // From the library: the sheet stays open for more, and the page stays on its tab.
  await page.getByRole("button", { name: "Add gear" }).click();
  await page.getByTestId("add-new").click();
  await page.getByRole("button", { name: "Add Niche Zero", exact: true }).click();
  await page.getByRole("button", { name: "Add another Niche Zero" }).waitFor();
  await page.waitForTimeout(400);
  assert.equal(await page.getByTestId("gear-library").count(), 1, "adding one keeps the library open");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lib-grinder.png` });
  await back();
  await on("grinders");
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => location.hash), "#/brew/gear/grinders", "and it stays there");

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
