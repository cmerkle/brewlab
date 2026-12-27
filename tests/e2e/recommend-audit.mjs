// Recommendation editing regressions. Run against a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
import { convertSetting } from "../../dist/shared/grind.js";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const put = (body) => fetch(`${base}/api/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const originalSettings = (await (await fetch(`${base}/api/setup`)).json()).settings.timeNudge;
const noRanges = await (await fetch(`${base}/api/gear`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Uncalibrated test grinder", type: "grinder", units: "clicks" }) })).json();
const gear = await (await fetch(`${base}/api/gear`)).json();
const brewer = gear.find((g) => g.type === "brewer");
const grinders = gear.filter((g) => g.type === "grinder");
const source = grinders[0], target = grinders[1];
const converted = convertSetting(5, source, target, "pourover");
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
let missingTargets = false;
try {
  await put({ timeNudge: { enabled: true, percent: 20 } });
  await page.route("**/api/ai", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/inventory/*/recommend-brew", (route) => route.fulfill({ json: {
    name: "Audit example", brewerId: brewer.id, brewerName: brewer.name, grinderId: source.id, grinderName: source.name,
    method: "pourover", coffee: "Coffee", doseG: 15, waterG: 300, tempC: 94, grindSetting: 5,
    grindSecondary: null, notes: "", inventoryId: Number(route.request().url().match(/inventory\/(\d+)/)[1]), roastLevel: "Light",
    steps: [{ label: "Bloom", detail: "Pour gently", atSec: 0, targetWaterG: missingTargets ? null : 50 }, { label: "Finish", detail: "", atSec: 120, targetWaterG: missingTargets ? null : 300 }].map((s, i) => i === 0 && !missingTargets ? { ...s, detail: "Pour 50 g gently" } : s),
  } }));
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: /^More actions for/ }).first().click(); await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.locator("#re-dose").fill("30");
  await page.waitForFunction(() => document.getElementById("re-st0")?.value === "100");
  assert.equal(await page.getByLabel("Step 1 detail").inputValue(), "Pour 50 g gently");
  await page.getByText(/Review quantities in the written step instructions/).waitFor();
  // Back at the original water the warning clears itself; changing it again brings it back.
  await page.locator("#re-dose").fill("15");
  await page.getByText(/Review quantities in the written step instructions/).waitFor({ state: "detached" });
  await page.locator("#re-dose").fill("30");
  await page.getByText(/Review quantities in the written step instructions/).waitFor();
  assert.equal(await page.locator("#re-timing").inputValue(), "20");
  // Each step shows when it will start once the timing adjustment applies.
  await page.getByTestId("re-scaled-at1").getByText("2:24").waitFor();
  await page.locator("#re-grinder").selectOption(target.id);
  assert.equal(await page.locator("#re-grind").inputValue(), converted.ok ? String(converted.value) : "");
  await page.locator("#re-grinder").selectOption(noRanges.id);
  assert.equal(await page.locator("#re-grind").inputValue(), "", "no conversion data clears the prior grinder setting");
  await page.getByText(/No conversion data yet/).waitFor();
  // Back to the first grinder: its own setting returns exactly (no compounding conversions), and the message goes.
  await page.locator("#re-grinder").selectOption(source.id);
  assert.equal(await page.locator("#re-grind").inputValue(), "5");
  assert.equal(await page.getByText(/No conversion data yet|Estimated from the previous grinder/).count(), 0);
  await page.locator("#re-grinder").selectOption(target.id);
  await page.locator("#re-grind").fill("7");
  assert.equal(await page.getByText(/Estimated from the previous grinder|No conversion data yet/).count(), 0, "typing a grind clears the conversion message");
  // A recommendation whose steps have no water targets is flagged; adding one back clears it.
  assert.equal(await page.getByTestId("no-water-targets").count(), 0);
  await page.locator("#re-st0").fill("");
  await page.locator("#re-st1").fill("");
  await page.getByTestId("no-water-targets").waitFor();
  await page.locator("#re-st0").fill("100");
  await page.getByTestId("no-water-targets").waitFor({ state: "detached" });
  await page.locator("#re-st1").fill("500");
  await page.getByText(/last water target is below/).waitFor();
  await page.locator("#re-st1").fill("600");
  await page.getByRole("button", { name: "Brew now" }).click();
  await page.getByRole("button", { name: "Start timer" }).waitFor();
  assert.ok(await page.getByText("2:24", { exact: true }).count() > 0, "timing is scaled from the recommendation dose");
  missingTargets = true;
  // Leave the brew that's set up (a reload would bring it back).
  await page.goto("about:blank"); await page.goto(`${base}/favicon.svg`).catch(() => {});
  await page.evaluate(() => localStorage.removeItem("brewlab.activeBrew"));
  await page.goto(`${base}/#/brew/stash`);
  await page.reload();
  await page.getByRole("button", { name: /^More actions for/ }).first().click(); await page.getByRole("menuitem", { name: "Recommend a brew…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Recommend a brew" }).click();
  await page.getByText(/No water targets were provided/).waitFor();
  await page.locator("#re-st1").fill("300");
  await page.getByText(/No water targets were provided/).waitFor({ state: "detached" });
  console.log("Recommendation: grind conversion (round trip, message clears), written quantity warning (clears itself), per-step scaled times, water target warnings (incomplete, none) and timing passed.");
} finally {
  await put({ timeNudge: originalSettings });
  await fetch(`${base}/api/gear/${noRanges.id}`, { method: "DELETE" });
  await browser.close();
}
