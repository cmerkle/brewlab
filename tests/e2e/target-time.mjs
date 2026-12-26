// A recipe's target time (when the brew should finish): set in the recipe editor, shown on the recipe, in Brew setup (scaled
// with the dose timing), on the timer and against the logged time (within the margin, a % of the target = on target); the brew keeps it.
// Run against a disposable install with demo data: BASE=… node target-time.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const put = (body) => fetch(`${base}/api/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const recipe = await (await fetch(`${base}/api/recipes/1001`)).json();
assert.ok(recipe.steps.at(-1).atSec > 0, "recipe 1001 has timed steps");
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const row = page.locator('[data-testid="recipe-1001"]');
let brewId = null;
try {
  await put({ timeNudge: { enabled: false, percent: 20 } });
  await page.goto(`${base}/#/brew/recipes`);
  await row.getByTestId("recipe-toggle").click();
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  // Time fields take digits that fill from the right (a phone's number pad has no colon) and show m:ss.
  await page.locator("#re-target").pressSequentially("3");
  assert.equal(await page.locator("#re-target").inputValue(), "0:03");
  await page.locator("#re-target").pressSequentially("15");
  assert.equal(await page.locator("#re-target").inputValue(), "3:15", "the colon appears as you type");
  await page.getByTestId("re-target-said").getByText("Finish at 3:15").waitFor();
  await page.locator("#re-target").press("Backspace");
  assert.equal(await page.locator("#re-target").inputValue(), "0:31", "backspace takes the last digit off");
  // Seconds past 59 carry over once you leave the field.
  await page.locator("#re-target").fill("90");
  assert.equal(await page.locator("#re-target").inputValue(), "0:90");
  await page.locator("#re-target").blur();
  assert.equal(await page.locator("#re-target").inputValue(), "1:30", "90 seconds become 1:30");
  // Pasting over a selected value that shares most of its text keeps the whole replacement.
  const target = page.locator("#re-target");
  await target.fill("3:15");
  await target.blur();
  await target.click();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("13:15"));
  await page.keyboard.press("Control+v");
  assert.equal(await target.inputValue(), "13:15", "clipboard paste replaces the whole time");
  await target.blur();
  await target.click();
  await target.fill("3:15");
  assert.equal(await target.inputValue(), "3:15", "a whole replacement can be shorter");
  await target.evaluate((input) => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "128");
    input.dispatchEvent(new InputEvent("input", { inputType: "insertCompositionText", isComposing: true, bubbles: true }));
  });
  assert.equal(await target.inputValue(), "128", "composition text is left alone while typing");
  await page.getByTestId("re-target-said").getByText("Finish at 3:15").waitFor();
  await target.dispatchEvent("compositionend", { data: "128", bubbles: true });
  assert.equal(await target.inputValue(), "1:28", "composition is parsed at commit");
  await target.fill("90");
  await target.blur();
  // After a tap, typing starts a new time (not more digits on the old one), and Backspace clears it.
  await page.locator("#re-target").click();
  await page.keyboard.press("End");
  await page.keyboard.type("315");
  assert.equal(await page.locator("#re-target").inputValue(), "3:15", "typing after a tap replaces 1:30");
  await page.locator("#re-target").blur();
  await page.locator("#re-target").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  assert.equal(await page.locator("#re-target").inputValue(), "", "Backspace after a tap clears it");
  // Wherever the caret lands (a phone puts it under the finger), the first key starts a new time.
  await page.locator("#re-target").fill("3:15");
  await page.locator("#re-target").blur();
  await page.locator("#re-target").click();
  await page.keyboard.press("Home");
  await page.keyboard.type("9");
  assert.equal(await page.locator("#re-target").inputValue(), "0:09", "9 typed at the start of 3:15 after a tap");
  await page.locator("#re-target").fill("3:15");
  assert.equal(await page.locator("#re-target").inputValue(), "3:15", "a pasted 3:15 works too");
  assert.equal(await page.locator("#re-target").getAttribute("inputmode"), "numeric", "the number pad");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the recipe editor fits the phone");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await row.getByTestId("recipe-target").getByText("3:15").waitFor();
  const saved = await (await fetch(`${base}/api/recipes/1001`)).json();
  assert.equal(saved.targetSec, 195);

  // Brew setup: the target, then scaled with the dose timing (×1.2 for twice the dose at 20%).
  await row.getByTestId("recipe-brew").first().click();
  await page.getByTestId("sd-target").getByText("3:15", { exact: true }).waitFor();
  await page.locator("#sd-dose").fill(String(recipe.doseG * 2));
  await page.locator("#sd-timing").fill("20");
  await page.getByTestId("sd-target").getByText("3:54 · Adjusted for dose").waitFor();
  await page.locator("#sd-dose").fill(String(recipe.doseG));
  await page.getByTestId("sd-target").getByText("3:15", { exact: true }).waitFor();

  // The timer shows it before and while running; the log says the time against it, and the brew keeps it.
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByTestId("timer-target").getByText("Target 3:15").waitFor();
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.getByTestId("timer-target").getByText("Target 3:15").waitFor();
  // Past the target its time changes every second; a screen reader hears that it's past once.
  assert.equal(await page.getByTestId("timer-target-said").textContent(), "");
  const heard = await page.evaluate(() => new Promise((done) => {
    const el = document.querySelector('[data-testid="timer-target-said"]'), out = [], real = Date.now, t0 = real();
    new MutationObserver(() => out.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
    Date.now = () => real() + 194_000;
    setTimeout(() => { Date.now = () => real() + 230_000; }, 1200);
    setTimeout(() => { const seen = document.querySelector('[data-testid="timer-target"]').textContent; Date.now = real; done({ out: [...out], seen, ms: real() - t0 }); }, 4500);
  }));
  assert.deepEqual(heard.out, ["On target (3:15)", "Past the target (3:15)"]);
  assert.match(heard.seen, /by \d+ s$/);
  await page.getByTestId("timer-target").getByText("Target 3:15").waitFor();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.locator("#lg-time").fill("230");
  await page.getByTestId("lg-target").getByText("2:30: 45 s short of 3:15").waitFor();
  await page.locator("#lg-time").fill("320");
  await page.getByTestId("lg-target").getByText("on target (5 s over 3:15)").waitFor();
  const posted = page.waitForResponse((r) => r.url().endsWith("/api/brews") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Save brew" }).click();
  const brew = await (await posted).json();
  brewId = brew.id;
  assert.deepEqual([brew.totalTimeSec, brew.targetSec], [200, 195], "the brew keeps its target");

  // The brew's details say it.
  // A fresh load of the brew page (straight after saving, the log's data may still be reloading).
  await page.goto(`${base}/#/brew/log/brew-${brewId}`);
  await page.reload();
  await page.getByTestId("brew-facts").getByText("on target (5 s over 3:15)").waitFor().catch(async (e) => {
    console.error("brew facts:", await page.getByTestId("brew-facts").innerText().catch(() => "(none)"), "| url:", page.url());
    throw e;
  });

  // A tighter margin (Settings → Brewing → Target time) makes the same brew over its target.
  await page.goto(`${base}/#/more/settings/brewing-timer`);
  await page.getByTestId("target-margin-settings").waitFor();
  assert.equal(await page.locator("#target-margin").inputValue(), "10");
  const savedSetting = page.waitForResponse((r) => r.url().endsWith("/api/settings") && r.request().method() === "PUT");
  await page.locator("#target-margin").fill("2");
  await savedSetting;
  await page.goto(`${base}/#/brew/log/brew-${brewId}`);
  await page.getByTestId("brew-facts").getByText("5 s over 3:15").waitFor();
  console.log("Target time: editor, recipe card, Brew setup (scaled with the dose timing), timer, log and brew facts.");
} finally {
  if (brewId) await fetch(`${base}/api/brews/${brewId}`, { method: "DELETE" });
  await fetch(`${base}/api/recipes/1001`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...recipe, targetSec: null }) });
  await put({ targetMarginPct: 10 });
  await browser.close();
}
