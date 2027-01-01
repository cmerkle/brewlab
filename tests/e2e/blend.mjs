// Species and blends (src/shared/composition.ts): the bag editor's Species field, Make it a blend with component cards,
// the shares line, saving, the Stash card and coffee page, Remove back to a single origin, the Stash filter, the
// Insights charts and the stash table's Blend column. Run on a disposable instance with demo data. Fictional coffees.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3178";
const get = async (p) => (await fetch(`${base}${p}`)).json();

const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const step = async (name, fn) => { await fn(); passed++; console.log("  ✓", name); };
const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "fits the phone");
let made = null;
try {
  await step("the demo's House Blend shows its components on its card and page", async () => {
    const hb = (await get("/api/inventory")).find((b) => b.name === "House Blend");
    assert.equal(hb.components?.length, 2, "demo blend");
    await page.goto(`${base}/#/brew/stash`);
    await page.getByTestId(`bag-${hb.id}`).getByText("Blend · Brazil 60% · Colombia 40%").waitFor();
    await page.goto(`${base}/#/brew/stash/bag-${hb.id}`);
    const parts = page.getByTestId("coffee-blend");
    await parts.getByText("Brazil 60%").waitFor();
    assert.match(await parts.innerText(), /Colombia 40%[\s\S]*Washed/);
    await fits();
  });

  await step("Species on a single origin; Make it a blend copies it into the first component; shares are checked as you type", async () => {
    await page.goto(`${base}/#/brew/stash`);
    await page.getByRole("button", { name: "Add a bag" }).click();
    await page.getByTestId("add-new").click();
    await page.locator("#bf-name").fill("Test Espresso Blend");
    // Roaster suggests the roasters already used (the demo's Example Roasters).
    await page.locator("#bf-roaster").pressSequentially("exa");
    await page.locator("#bf-roaster-suggest").getByRole("option", { name: "Example Roasters" }).click();
    assert.equal(await page.locator("#bf-roaster").inputValue(), "Example Roasters");
    await page.locator("#bf-origin").selectOption("Brazil");
    await page.locator("#bf-species").selectOption("Arabica");
    await page.locator("#bf-decaffeination").selectOption("swiss-water");
    await page.getByTestId("bf-make-blend").click();
    assert.equal(await page.locator("#bf-c0-origin").inputValue(), "Brazil", "the single origin's fields start the first component");
    assert.equal(await page.locator("#bf-c0-species").inputValue(), "Arabica");
    assert.equal(await page.locator("#bf-c0-decaffeination").inputValue(), "swiss-water");
    assert.equal(await page.locator("#bf-decaffeination").inputValue(), "");
    assert.equal(await page.locator("#bf-origin").count(), 0, "the bag's own origin field gives way to the components");
    await page.getByTestId("bf-blend-total").getByText(/No shares given/).waitFor();
    await page.locator("#bf-c0-pct").fill("80");
    await page.getByTestId("bf-blend-total").getByText("80% stated · 20% not stated").waitFor();
    await page.locator("#bf-c1-origin").selectOption("Vietnam");
    await page.locator("#bf-c1-species").selectOption("Robusta (Canephora)");
    await page.locator("#bf-c1-decaffeination").selectOption("ea");
    await page.locator("#bf-c1-pct").fill("10");
    // The bag as a whole, from its components, as they're edited.
    await page.getByTestId("bf-blend-summary").getByText("Origin: Brazil, Vietnam · Species: Arabica, Robusta (Canephora)").waitFor();
    await page.getByTestId("bf-blend-total").getByText("Shares add up to 90%: they must add up to 100%.").waitFor();
    // Saving with shares that don't add up shows the reason and saves nothing.
    await page.getByRole("button", { name: "Save bag" }).click();
    await page.getByText("The shares add up to 90%; they must add up to 100%.").waitFor();
    assert.ok(!(await get("/api/inventory")).some((b) => b.name === "Test Espresso Blend"));
    await page.locator("#bf-c1-pct").fill("20");
    await page.getByTestId("bf-blend-total").getByText("Shares add up to 100%.").waitFor();
    await fits();
  });

  await step("a third component, saved; the bag's own fields are the summary", async () => {
    await page.getByTestId("bf-add-part").click();
    await page.locator("#bf-c2-origin").selectOption("Ethiopia");
    await page.locator("#bf-c0-pct").fill("70");
    await page.locator("#bf-c2-pct").fill("10");
    await page.locator("#bf-c2-processMethod").selectOption("Washed");
    await page.fill("#bf-c0-elevationLow", "2000");
    await page.fill("#bf-c0-elevationHigh", "1800");
    await page.getByRole("button", { name: "Save bag" }).click();
    await page.getByRole("alert").filter({ hasText: "The top of the elevation range is below the bottom." }).waitFor();
    await page.fill("#bf-c0-elevationLow", "");
    await page.getByRole("button", { name: "Save bag" }).click();
    await page.getByRole("alert").filter({ hasText: "Enter the bottom of the elevation range too" }).waitFor();
    await page.fill("#bf-c0-elevationHigh", "");
    // Variety suggests the Stash's own as you type the part after the last comma (the demo's House Blend has Castillo).
    await page.locator("#bf-c2-variety").fill("Heirloom, ");
    await page.locator("#bf-c2-variety").pressSequentially("cas");
    await page.locator("#bf-c2-variety-suggest").getByRole("option", { name: "Castillo" }).click();
    assert.equal(await page.locator("#bf-c2-variety").inputValue(), "Heirloom, Castillo");
    assert.ok(await page.locator("#bf-c2-variety-suggest").isHidden(), "the list closes after a pick");
    // The common list knows other spellings: "geis" offers Gesha.
    await page.locator("#bf-c2-variety").fill("Heirloom, Castillo, ");
    await page.locator("#bf-c2-variety").pressSequentially("geis");
    await page.locator("#bf-c2-variety-suggest").getByRole("option", { name: "Gesha" }).click();
    assert.equal(await page.locator("#bf-c2-variety").inputValue(), "Heirloom, Castillo, Gesha");
    await page.getByRole("button", { name: "Save bag" }).click();
    await page.getByText("Bag added to the Stash").waitFor();
    made = (await get("/api/inventory")).find((b) => b.name === "Test Espresso Blend");
    assert.equal(made.components.length, 3);
    assert.equal(made.components[2].variety, "Heirloom, Castillo, Gesha");
    assert.equal(made.origin, "Brazil, Vietnam, Ethiopia");
    assert.equal(made.species, "Arabica, Robusta (Canephora)");
    await page.getByTestId(`bag-${made.id}`).getByText("Blend · Brazil 70% · Vietnam 20% · Ethiopia 10%").waitFor();
  });

  await step("the Stash's Species and Blend filters find it (a blend counts under each component's species)", async () => {
    await page.getByRole("button", { name: /^Filters/ }).click();
    // Blend first: once a pick leaves one bag, a filter with a single value is hidden.
    await page.getByTestId("facet-blend").getByRole("button", { name: /^Blend, 2 bags$/ }).click();
    await page.getByTestId("facet-species").getByRole("button", { name: /^Robusta \(Canephora\), 1 bag$/ }).click();
    await page.getByTestId("filter-show").click();
    assert.equal(await page.locator(".cards .bag").count(), 1);
    await page.getByTestId(`bag-${made.id}`).waitFor();
    await page.getByRole("button", { name: "Remove filter Species: Robusta (Canephora)" }).click();
    await page.getByRole("button", { name: "Remove filter Blend: Blend" }).click();
  });

  await step("Remove down to one component: a single origin again, with that component's fields", async () => {
    await page.goto(`${base}/#/brew/stash/bag-${made.id}`);
    await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByTestId("coffee-edit").dispatchEvent("click");
    await page.getByTestId("bf-part-remove-2").click();
    await page.getByTestId("bf-part-remove-0").click();
    assert.equal(await page.locator("#bf-origin").inputValue(), "Vietnam", "the one left");
    assert.equal(await page.locator("#bf-species").inputValue(), "Robusta (Canephora)");
    assert.equal(await page.locator("#bf-decaffeination").inputValue(), "ea");
    await page.locator("#bf-processMethod").selectOption("Natural");
    await page.getByRole("button", { name: "Save bag" }).click();
    await page.getByText("Bag updated").waitFor();
    const b = (await get("/api/inventory")).find((x) => x.id === made.id);
    assert.equal(b.components, null);
    assert.equal(b.origin, "Vietnam");
    assert.equal(b.processMethod, "Natural");
    assert.equal(b.decaffeination, "ea");
  });

  await step("Insights: Species and Blends charts; the stash table's Species and Blend columns", async () => {
    await page.goto(`${base}/#/brew/insights/coffee`);
    // No brews from a Stash bag yet: it says so, and the bags in the Stash can still be charted.
    await page.getByTestId("coffee-empty").or(page.getByTestId("chart-coffee-species")).first().waitFor();
    await page.getByLabel("Your coffee charts count").selectOption("stash");
    await page.getByTestId("chart-coffee-species").waitFor();
    await page.getByTestId("chart-coffee-blend").waitFor();
    // Varieties sits right after Species, then Elevations (eight cards in pairs).
    const order = await page.locator('[data-testid^="chart-coffee-"]').evaluateAll((els) => els.map((e) => e.dataset.testid.replace("chart-coffee-", "")));
    assert.deepEqual(order, ["roaster", "origin", "roastLevel", "processMethod", "species", "variety", "elevation", "blend"]);
    await page.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name: "Donut" }).click();
    const origin = page.getByTestId("chart-coffee-origin");
    await origin.locator(".donut").waitFor();
    assert.equal(await origin.getByTestId("donut-basis").innerText(), "Slices show shares of category counts.");
    await origin.locator(".donut-legend").getByRole("button", { name: /^Brazil: .* of category counts, .* of bags\. Open details$/ }).focus();
    assert.match(await origin.getByTestId("donut-coverage").innerText(), /^Brazil · .* of bags$/);
    // Each label is its own share of the memberships, so they needn't add up to exactly 100.
    const slices = await origin.locator(".donut-legend li").evaluateAll((ls) => ls.map((l) => [parseInt(l.querySelector(".donut-fig").textContent, 10), l.querySelector(".donut-pct").textContent]));
    const memberships = slices.reduce((sum, [n]) => sum + n, 0);
    for (const [n, label] of slices) assert.equal(label, `${Math.round((n / memberships) * 100)}%`);
    await origin.getByRole("button", { name: "Table", exact: true }).click();
    await origin.getByRole("button", { name: "Chart", exact: true }).waitFor();
    assert.ok((await origin.locator("thead th").allTextContents()).includes("Share of bags"));
    await page.getByTestId("chart-coffee-roaster").locator(".donut").waitFor();
    const t = page.getByTestId("stash-table");
    await t.locator("summary").click();
    const cols = t.getByRole("group", { name: "Columns to show" });
    await cols.getByLabel("Species", { exact: true }).check();
    await cols.getByLabel("Blend", { exact: true }).check();
    await t.locator("summary").click();
    await t.getByText("Blend · Brazil 60% · Colombia 40%").waitFor();
    await fits();
    await t.locator("summary").click();
    await t.getByRole("button", { name: "Reset columns" }).click();
  });
  assert.deepEqual(errors, []);
  console.log(`blend: ${passed} passed`);
} catch (e) {
  console.error(`✗ after ${passed} passed:`, e);
  process.exitCode = 1;
} finally {
  if (made) await fetch(`${base}/api/inventory/${made.id}`, { method: "DELETE" });
  await browser.close();
}
