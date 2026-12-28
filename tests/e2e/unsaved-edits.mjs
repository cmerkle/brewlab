// Leaving an editor: Gear and Water ask before unsaved edits are dropped (Cancel, the Back button and the browser's Back), and don't when nothing
// changed. An editor opened from the gear library has its own history entry. Also: the caffeine limit saves itself. Demo data: BASE=… node unsaved-edits.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const get = async (path) => (await fetch(`${base}/api/${path}`)).json();
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ ...devices["iPhone SE"] }), page = await context.newPage();
  const errors = [], asked = [];
  let answer = false;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  const dialog = page.locator(".fullscreen"), cancel = () => dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  const gone = () => dialog.waitFor({ state: "detached" });

  await page.goto(`${base}/#/brew/recipes`);
  await page.locator("[data-testid^=recipe-]").first().waitFor();
  await page.goto(`${base}/#/brew/gear`);
  const edit = page.locator("article").getByRole("button", { name: "Edit", exact: true }).first();
  await edit.click();
  await page.locator("#ge-name").click();
  await cancel(); await gone();
  assert.equal(asked.length, 0, "nothing changed: closes without asking");

  await edit.click();
  const was = await page.inputValue("#ge-name");
  await page.fill("#ge-name", "Changed name");
  await cancel();
  assert.deepEqual(asked, ["Discard your unsaved changes?"]);
  assert.equal(await page.inputValue("#ge-name"), "Changed name", "Cancel keeps the edits");
  await page.goBack();
  await page.waitForTimeout(200);
  assert.equal(asked.length, 2, "the browser's Back asks too");
  assert.equal(await page.inputValue("#ge-name"), "Changed name");
  await page.fill("#ge-name", was);
  await cancel(); await gone();
  assert.equal(asked.length, 2, "changed back: nothing to lose");
  await edit.click(); await page.fill("#ge-name", "Changed name");
  answer = true; await page.goBack(); await gone();
  assert.equal(asked.length, 3);
  assert.match(page.url(), /#\/brew\/gear/);
  assert.ok(!(await get("gear")).some((g) => g.name === "Changed name"));

  // From the library to an editor of your own: Back closes the editor, not the Gear page.
  await page.getByRole("button", { name: "Add gear" }).first().click();
  await page.getByTestId("add-new").click();
  await dialog.getByRole("button", { name: /^Add custom (grinder|brewer)$/ }).click();
  await page.locator("#ge-name").waitFor();
  await page.waitForTimeout(600);
  await page.goBack(); await gone();
  assert.match(page.url(), /#\/brew\/gear/, "still on Gear");

  await page.goto(`${base}/#/brew/water`);
  await page.getByRole("button", { name: /Add water/ }).first().click();
  await page.getByTestId("add-new").click();
  await dialog.getByRole("button", { name: "Make your own" }).click();
  await page.locator("#wr-name").fill("Half-made water");
  answer = false; const before = asked.length;
  await cancel();
  assert.equal(asked.length, before + 1, "water asks as well");
  answer = true; await cancel(); await gone();

  await page.goto(`${base}/#/more/settings/brewing-caffeine`);
  const limit = page.locator("#caffeine-limit");
  await limit.fill("310"); await limit.blur();
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#caffeine-limit")?.value === "310");
  assert.deepEqual(errors, []);
  console.log("unsaved edits: ok");
} finally { await browser.close(); }
