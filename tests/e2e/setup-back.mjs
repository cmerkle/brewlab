// First-run setup on an EMPTY install: the browser's Back goes to the step before, a reload stays on the step, and Back after setup doesn't
// return to it. BASE=… node setup-back.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
try {
  const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
  await page.goto("about:blank"); await page.goto(base);
  const heading = () => page.getByTestId("setup").getAttribute("data-step");
  const next = async () => { const was = await heading(); await (was === "Welcome" ? page.locator("main button.primary").first() : page.locator(".setup-nav button.primary")).click(); await page.locator(`[data-testid=setup]:not([data-step="${was}"])`).waitFor(); return heading(); };
  await page.getByTestId("setup").waitFor();
  const first = await heading(), second = await next(), third = await next();
  await page.goBack(); await page.waitForTimeout(200);
  assert.equal(await heading(), second, "Back goes one step back");
  await page.goForward(); await page.waitForTimeout(200);
  assert.equal(await heading(), third);
  await page.reload(); await page.getByTestId("setup").waitFor();
  assert.equal(await heading(), third, "a reload stays on the step");
  await page.goBack(); await page.goBack(); await page.waitForTimeout(200);
  assert.equal(await heading(), first);
  // With nothing brewed yet, Insights has one place to start.
  await fetch(`${base}/api/setup/complete`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  await page.goto(`${base}/#/brew/insights`); await page.reload();
  await page.getByTestId("insights-empty").getByRole("link", { name: "Brew a recipe" }).waitFor();
  assert.equal(await page.locator(".insight-card").count(), 0);
  console.log("setup-back: OK");
} finally { await browser.close(); }
