// "How much did you drink?": asked when a large brew is saved, in ml or oz, and only the caffeine follows it. Also: a brew started from a
// Stash card closes the recipe picker with it once it's saved. Run against a disposable install with demo data: BASE=… node how-much.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const api = async (method, path, body) => (await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) })).json();
const pot = await api("POST", "recipes", { name: "Big Pot", method: "batch", doseG: 60, waterG: 1000, steps: [] });
const cup = await api("POST", "recipes", { name: "One Cup", method: "pourover", doseG: 15, waterG: 250, steps: [] });
const bag = await api("POST", "inventory", { name: "Harbor Lot", roaster: "Example Roasters", amountG: 500 });
const browser = await chromium.launch();
/** Two people sharing a small brew: it asks once someone else is ticked, and unticked it doesn't. */
const sharedCup = async () => {
  const context = await browser.newContext({ ...devices["iPhone SE"] }), page = await context.newPage();
  await page.route("**/api/auth/me", async (route) => {
    const r = await route.fetch(), me = await r.json(), user = me.user ?? { id: 1, name: "Alex" };
    await route.fulfill({ response: r, json: { ...me, signin: true, user, household: [user, { id: 2, name: "Sam" }] } });
  });
  await page.goto(`${base}/#/brew/recipes`);
  await page.getByTestId(`recipe-${cup.id}`).getByTestId("recipe-brew").click();
  await page.getByRole("button", { name: "Log brew", exact: true }).click();
  await page.locator("#lg-dose").waitFor();
  assert.equal(await page.getByTestId("drank").count(), 0);
  const sam = page.getByTestId("who-drank").getByLabel("Sam");
  await sam.check();
  assert.match(await page.getByTestId("drank").innerText(), /about 220 ml\. Empty means an even share/);
  await page.fill("#lg-drank-2", "150"); await page.locator("#lg-drank-2").blur();
  await page.getByTestId("drank-hint").getByText("these come to 150 ml").waitFor();
  await page.fill("#lg-drank", "150"); await page.locator("#lg-drank").blur();
  await page.getByTestId("drank-hint").getByText("scaled down to it").waitFor();
  await page.getByTestId("drank-even").click();
  await page.waitForFunction(() => ["#lg-drank", "#lg-drank-2"].every((x) => document.querySelector(x).value === "110"));
  await page.fill("#lg-drank", ""); await page.locator("#lg-drank").blur();
  await sam.uncheck();
  assert.equal(await page.getByTestId("drank").count(), 0);
  await context.close();
};
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const fromStash = async (name) => {
  await page.goto(`${base}/#/brew/stash`);
  await page.getByTestId(`bag-${bag.id}`).getByRole("button", { name: "Brew", exact: true }).click();
  await page.locator(".bag-recipe-option").filter({ hasText: name }).click();
  await page.getByRole("button", { name: "Log brew", exact: true }).click();
  await page.locator("#lg-dose").waitFor();
};
const saved = async () => {
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText(/Brew saved to the log/).waitFor();
  await page.waitForFunction(() => !document.querySelector("[role=dialog]"), null, { timeout: 5000 });
  assert.match(page.url(), /#\/brew\/stash$/, "back on the Stash, not on Choose a recipe");
};
const last = async () => (await api("GET", "brews"))[0];
try {
  await sharedCup();
  await fromStash("One Cup");
  assert.equal(await page.getByTestId("drank").count(), 0, "one cup doesn't ask");
  await saved();
  await fromStash("Big Pot");
  const ask = page.getByTestId("drank");
  assert.match(await ask.innerText(), /This brew makes about 880 ml/);
  await ask.getByRole("button", { name: "oz" }).click();
  assert.match(await ask.innerText(), /about 30 oz/);
  await page.fill("#lg-drank", "12"); await page.locator("#lg-drank").blur();
  await ask.getByRole("button", { name: "ml" }).click();
  await page.waitForFunction(() => document.querySelector("#lg-drank").value === "355"); // 12 oz is 355 ml
  await page.fill("#lg-drank", "220"); await page.locator("#lg-drank").blur();
  // A reload (a phone folding) keeps the answer.
  await page.reload(); await page.locator("#lg-drank").waitFor();
  assert.equal(await page.locator("#lg-drank").inputValue(), "220");
  await saved();
  const b = await last();
  assert.deepEqual([b.recipeName, b.drankMl, b.drankShare, b.share], ["Big Pot", 220, 0.25, 1]);
  // The brew page: your part, with the full brew under it; Details changes it.
  await page.goto(`${base}/#/brew/log/brew-${b.id}`);
  const tile = page.getByTestId("brew-caffeine");
  await tile.waitFor();
  const n = (s) => Number(s.replace(/,/g, ""));
  const [, mine, all] = /([\d,]+)\s*mg\s+([\d,]+) mg in the full brew/.exec(await tile.innerText());
  assert.ok(Math.abs(n(mine) * 4 - n(all)) <= 4, `${mine} of ${all}`);
  await page.getByTestId("brew-rate").click();
  assert.equal(await page.locator("#bd-drank").inputValue(), "220");
  await page.fill("#bd-drank", "2000"); await page.locator("#bd-drank").blur();
  assert.match(await page.getByTestId("drank").innerText(), /counts as all of it|scaled down to fit/);
  await page.fill("#bd-drank", "440"); await page.locator("#bd-drank").blur();
  await page.getByTestId("save-rating").click();
  await page.getByText("Saved", { exact: true }).first().waitFor();
  assert.equal((await last()).drankShare, 0.5);
  // Settings: empty = never asked.
  await page.goto(`${base}/#/more/settings/brewing-caffeine`);
  await page.fill("#large-brew", ""); await page.locator("#large-brew").blur();
  await page.waitForFunction(async () => (await (await fetch("/api/settings")).json()).largeBrewG === null);
  await fromStash("Big Pot");
  assert.equal(await page.getByTestId("drank").count(), 0, "turned off");
  console.log("how-much OK");
} finally {
  await browser.close();
}
