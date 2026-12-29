// Gear → Accessories: add a kettle, one of a type of your own and a tamper; retire a grinder; what gear cost in Insights. Run on a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE, shots = process.env.SHOTS;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true, baseURL: base });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const ok = (c, m) => { assert.ok(c, m); console.log("✓", m); };
const shot = async (n, fullPage = false) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/accessories-${n}.png`, fullPage }); } };
const gear = async () => (await page.request.get("/api/gear")).json();
const save = async () => { await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" }); };
try {
  await page.goto("/#/brew/gear/other");
  await page.locator('[data-testid="gear-tab-accessories"][aria-current="page"]').waitFor();
  await shot("empty");
  await page.getByRole("button", { name: "Add an accessory" }).click();
  await page.locator("#ae-name").fill("Example Gooseneck");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Choose what type it is", { exact: false }).first().waitFor();
  ok(true, "it asks for a type");
  assert.deepEqual(await page.locator("#ae-kind optgroup").evaluateAll((g) => g.map((x) => x.label)), ["Puck prep"]);
  await page.locator("#ae-kind").selectOption("Kettle");
  await page.locator("#ae-brand").fill("Example Co");
  await page.locator("#go-acquired").fill("2026-02-03");
  await page.locator("#go-price").fill("165");
  await page.locator("#ae-url").fill("https://example.com/kettle");
  await shot("editor");
  await page.locator("#ae-notes").scrollIntoViewIfNeeded(); await shot("editor-end");
  await save();
  const add = async (name, pick, own) => {
    await page.getByRole("button", { name: "Add gear" }).click(); await page.getByTestId("add-blank").click();
    await page.locator("#ae-name").fill(name); await page.locator("#ae-kind").selectOption(pick); if (own) await page.locator("#ae-kind-custom").fill(own);
    await save();
  };
  await add("Example Tamper", "Tamper"); await add("Example Knock Box", "__custom", "Knock box"); await add("Example Scale", "Scale");
  assert.deepEqual(await page.getByTestId("accessories").locator("h3.group-head").allInnerTexts().then((t) => t.map((x) => x.toLowerCase())), ["kettles", "scales", "puck prep", "knock box"]);
  ok(true, "grouped by type, your own after the list's");
  const k = (await gear()).find((g) => g.name === "Example Gooseneck"), card = page.getByTestId(`gear-${k.id}`);
  await card.getByTestId("gear-toggle").click();
  for (const t of ["Feb 3, 2026", "$165", "Product page"]) await card.getByText(t, { exact: false }).first().waitFor();
  await shot("cards");
  await page.getByRole("button", { name: "Add gear" }).click(); await page.getByTestId("add-blank").click();
  ok((await page.locator("#ae-kind option").allInnerTexts()).includes("Knock box"), "your own type is offered next time");
  await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });

  // With gear care on, a kettle is offered descaling, by days only.
  const settings = await (await page.request.get("/api/settings")).json();
  assert.ok((await page.request.put("/api/settings", { data: { gearCare: { ...settings.gearCare, enabled: true } } })).ok());
  await page.reload(); await card.getByRole("button", { name: "Edit" }).click(); await page.locator("#ge-care-add").scrollIntoViewIfNeeded();
  // iOS opens a picker that gets the focus: after a removal, or a save without a type, on a touch screen it mustn't.
  const at = () => page.evaluate(() => ({ select: document.activeElement?.tagName === "SELECT", row: !!document.activeElement?.querySelector?.("#ge-care-add, #ae-kind") }));
  await page.locator("#ge-care-add").selectOption("own-"); await page.getByRole("button", { name: "Remove reminder: New reminder" }).click();
  assert.deepEqual(await at(), { select: false, row: true }, "removing a reminder leaves the picker closed");
  await page.locator("#ge-care-add").selectOption("descale-kettle"); await page.locator("#ge-care-descale-kettle-days").waitFor();
  ok(await page.locator("#ge-care-descale-kettle-days").inputValue() === "90" && await page.locator("#ge-care-descale-kettle-amount").count() === 0, "a kettle's descaling counts days only");
  // A type with nothing to suggest gets a plain button.
  await page.locator("#ae-kind").selectOption("Scale");
  const plain = page.getByRole("button", { name: "+ Add a reminder" });
  await plain.click(); await page.getByLabel("Reminder", { exact: true }).waitFor(); await shot("care-button");
  await page.getByRole("button", { name: "Remove reminder: New reminder" }).click();
  ok(await plain.evaluate((el) => el === document.activeElement), "with nothing to suggest, a reminder is added with a button");
  await page.locator("#ae-kind").selectOption("Kettle");
  await shot("care"); await save();
  assert.deepEqual((await gear()).find((x) => x.id === k.id).care, { "descale-kettle": { amount: null, days: 90 } });
  await card.getByTestId("gear-toggle").click(); await card.getByText("Descale").first().waitFor(); await shot("care-card");

  // A retired grinder: folded away in Gear, gone from a new recipe, still on one that has it.
  await page.getByTestId("gear-tab-grinders").click();
  const recipes = await (await page.request.get("/api/recipes")).json();
  const r = recipes.find((x) => x.grinderId), g = (await gear()).find((x) => x.id === r.grinderId);
  await page.getByTestId(`gear-${g.id}`).getByRole("button", { name: "Edit" }).click();
  await page.locator("#go-price").fill("300"); await page.locator("#go-acquired").fill("2025-05-05");
  await page.locator("#go-retired").click(); await page.locator("#go-retired-on").waitFor(); await page.locator("#go-retired").scrollIntoViewIfNeeded(); await shot("retire");
  await save();
  const fold = page.getByTestId("gear-retired");
  ok(!(await page.getByTestId(`gear-${g.id}`).isVisible()), "a retired grinder is folded away"); await fold.locator("summary").scrollIntoViewIfNeeded(); await shot("retired");
  await fold.locator("summary").click(); await page.getByTestId(`gear-${g.id}`).waitFor();
  const options = async () => page.locator("#re-grinder option").evaluateAll((o) => o.map((x) => x.value));
  await page.goto("/#/brew/recipes"); await page.getByRole("button", { name: "New recipe" }).click(); await page.getByTestId("add-new").click(); await page.locator("#re-grinder").waitFor();
  ok(!(await options()).includes(g.id), "it isn't offered for a new recipe");
  await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });
  const row = page.getByTestId(`recipe-${r.id}`); await row.getByTestId("recipe-toggle").click(); await row.getByRole("button", { name: "Edit", exact: true }).click(); await page.locator("#re-grinder").waitFor();
  ok(await page.locator("#re-grinder").inputValue() === g.id, "the recipe that uses it keeps it");
  await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });

  // Insights: spending on gear, and what the gear in use cost.
  await page.goto("/#/brew/insights/overview"); await page.getByRole("button", { name: "All time" }).or(page.getByRole("button", { name: "All", exact: true })).first().click();
  await page.getByTestId("kpi-gear-cost").getByText("$165", { exact: false }).first().waitFor();
  const spend = page.getByTestId("chart-cum-spend"); await spend.scrollIntoViewIfNeeded();
  await page.getByTestId("spend-of").selectOption("gear"); await spend.getByText("$465", { exact: false }).first().waitFor();
  ok(true, "spending on gear counts what's retired, from before the first brew too");
  await page.getByTestId("spend-of").selectOption("both"); await spend.getByText(/^Spent on coffee(, filters)? and gear$/).first().waitFor(); await spend.scrollIntoViewIfNeeded(); await shot("spend");
  await page.goto("/#/brew/insights/setup"); const cost = page.getByTestId("chart-gear-cost"); await cost.scrollIntoViewIfNeeded(); await cost.getByText("$165", { exact: false }).first().waitFor(); await shot("cost");
  await cost.getByRole("button", { name: /Kettles/ }).first().click(); await page.getByTestId("insights-drill").getByText("Example Gooseneck").waitFor(); await shot("drill");
  ok(true, "what gear cost opens its pieces");

  // A filter has a price and a date acquired too, and counts with gear.
  await page.goto("/#/brew/gear/filters"); await page.getByRole("button", { name: "Add gear" }).click(); await page.getByTestId("add-blank").click();
  await page.locator("#fe-name").fill("Example Papers"); await page.locator("#go-price").fill("9.5"); await page.locator("#go-acquired").fill("2026-03-04");
  ok(await page.locator("#go-retired").count() === 0, "a filter has no \"No longer used\""); await page.locator("#go-price").scrollIntoViewIfNeeded(); await shot("filter"); await save();
  const f = (await (await page.request.get("/api/filters")).json()).find((x) => x.name === "Example Papers"); assert.deepEqual([f.price, f.acquiredDate], [9.5, "2026-03-04"]);
  await page.waitForTimeout(300); const card2 = page.getByTestId(`filter-${f.id}`);
  await card2.getByTestId("gear-toggle").click(); await card2.getByText("$9.50").waitFor();
  // Another pack is spending on its own day, whether or not the filter is counted.
  await card2.getByRole("button", { name: /More actions/ }).click(); await page.getByTestId("filter-add-pack").click(); await page.locator("#fc-price").fill("10.25"); await page.locator("#fc-date").fill("2026-04-05"); await shot("pack");
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" }); await card2.getByText("1 · $10.25").waitFor(); await shot("filter-card");
  // Used up, so it's spending, never part of what the gear cost.
  await page.goto("/#/brew/insights/setup"); await cost.waitFor(); ok(await cost.getByText("Filters").count() === 0 && await cost.getByText("$165", { exact: false }).count() > 0, "filters aren't in what the gear cost");
  await page.goto("/#/brew/insights/overview"); await page.getByTestId("spend-of").selectOption("filters"); await spend.getByText("$19.75", { exact: false }).first().waitFor(); await spend.scrollIntoViewIfNeeded(); await shot("filter-spend");
  ok(true, "every pack counts as spending on filters");
  await page.goto(`/#/brew/gear/filter_${f.id}`); await page.getByTestId("filter-form").waitFor(); ok(await page.locator("#go-price").inputValue() === "9.50", "a filter opens by its link");
  await page.getByTestId("fe-packs").scrollIntoViewIfNeeded(); await shot("packs"); await page.getByRole("button", { name: /^Remove the pack of/ }).click(); await save();
  await page.waitForURL(/#\/brew\/gear\/filters$/); assert.deepEqual((await (await page.request.get("/api/filters")).json()).find((x) => x.id === f.id).packs, []);
  assert.deepEqual(errors, []);
  console.log("Accessories: all checks passed");
} finally { await browser.close(); }
