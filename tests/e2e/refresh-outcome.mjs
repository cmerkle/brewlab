// Run on a disposable demo-data instance.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3171";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
try {
  await page.route("**/api/discover/refresh", route => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ status: "error", note: "Research failed; suggestions remain queued.", kept: [], dropped: [] }) }));
  await page.goto(`${base}/#/discover/refresh`);
  await page.getByRole("button", { name: "Run refresh now" }).click();
  const result = page.getByTestId("refresh-result");
  await result.waitFor();
  assert.match(await result.getAttribute("class"), /error/);
  assert.match(await result.innerText(), /Research failed; suggestions remain queued/);
  console.log("Refresh errors show the server's explanation with error styling.");
} finally { await browser.close(); }
