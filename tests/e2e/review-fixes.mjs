// Small things people tripped over: a second window's brew, a layer that vanished, Back from Settings, repeated numbers, empty cards.
// On an install with demo data: BASE=http://127.0.0.1:3160 node review-fixes.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:3160", shots = process.env.SHOTS;
const browser = await chromium.launch();
const api = async (m, p, b) => { const r = await fetch(`${BASE}/api/${p}`, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); const out = await r.json(); assert.ok(r.ok, `${m} ${p}: ${JSON.stringify(out)}`); return out; };
const open = async (hash, viewport) => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], ...(viewport ? { viewport } : {}), serviceWorkers: "block" });
  return { ctx, page: await tab(ctx, hash) };
};
const tab = async (ctx, hash) => { const page = await ctx.newPage(); page.setDefaultTimeout(8000); page.on("dialog", (d) => d.accept()); await page.goto(`${BASE}/${hash}`); return page; };
const snap = async (page, name) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: `${shots}/review-${name}.png` }); } };
const recipe = (await api("GET", "recipes")).find((r) => r.method === "pourover" && r.grinderId);

{ // The same brew open in two windows, finished without a connection in both: the first is kept, the second says so and stays open.
  const { ctx, page: a } = await open("#/brew/recipes");
  await a.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click();
  await a.getByRole("button", { name: "Log brew" }).click();
  await a.getByRole("button", { name: /^Save/ }).last().waitFor();
  await a.waitForTimeout(600);
  const b = await tab(ctx, "#/brew/recipes");
  await b.getByRole("button", { name: /^Save/ }).last().waitFor();
  for (const p of [a, b]) await p.route("**/api/brews", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  const queue = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("brewlab.brewQueue.1") || "[]").map((q) => q.body.notes));
  const notes = (p) => p.locator("textarea[id$='notes']").last();
  await notes(a).fill("First window"); await notes(b).fill("Second window");
  await a.getByRole("button", { name: /^Save/ }).last().click();
  await a.getByTestId("queue-bar").waitFor();
  await b.getByRole("button", { name: /^Save/ }).last().click();
  await b.getByText(/already saved from another window/).first().waitFor();
  assert.deepEqual(await queue(b), ["First window"]);
  await b.getByRole("button", { name: /^Save/ }).last().click();
  await b.waitForTimeout(700);
  assert.deepEqual(await queue(b), ["First window"], "nor on a second tap");
  assert.equal(await notes(b).inputValue(), "Second window");
  await ctx.close();
  console.log("✓ A second window doesn't replace the brew the first one kept");
}
{ // Saved: the message leads to the brew.
  const { ctx, page } = await open("#/brew/recipes");
  await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click();
  await page.getByRole("button", { name: "Log brew" }).click();
  await page.getByRole("button", { name: /^Save/ }).last().click();
  const view = page.getByRole("button", { name: "View brew" });
  await view.waitFor(); await snap(page, "toast");
  await view.click();
  await page.waitForFunction(() => /^#\/brew\/log\/brew-\d+$/.test(location.hash));
  await ctx.close();
  console.log("✓ View brew opens the brew just saved");
}
{ // An open recipe says each number once; its grind is on the grinder picked.
  const { ctx, page } = await open("#/brew/recipes");
  const card = page.getByTestId(`recipe-${recipe.id}`);
  await card.locator(".recipe-chips").waitFor();
  await card.getByTestId("recipe-toggle").click();
  await card.locator(".metric-cards").waitFor();
  assert.equal(await card.locator(".recipe-chips").count(), 0);
  await snap(page, "recipe");
  await ctx.close();
  console.log("✓ An open recipe card shows its numbers once");
}
{ // Settings' tabs don't pile up behind Back.
  const { ctx, page } = await open("#/more");
  await page.evaluate(() => { location.hash = "#/more/settings/brewing"; });
  for (const name of ["Data", "App", "Household"]) { await page.getByTestId("settings-tabs").getByRole("link", { name }).click(); await page.waitForFunction((n) => location.hash.endsWith(n.toLowerCase()), name); }
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#/more");
  await ctx.close();
  console.log("✓ Back from Settings goes to More after switching tabs");
}
{ // Four layers (an import, an older brew) stay four when another field is edited; long names are read whole.
  const paper = await api("POST", "filters", { name: "Round Paper", material: "paper", fits: ["aeropress"] }), mesh = await api("POST", "filters", { name: "Steel Mesh", material: "metal", fits: ["aeropress"] });
  const long = "North Ridge Community Lot, washed, two papers and a steel mesh";
  const r = await api("POST", "recipes", { name: long, doseG: 15, waterG: 220, method: "aeropress", steps: [], filters: [paper, mesh, paper, mesh].map((f) => ({ id: f.id, place: "bottom" })) });
  assert.equal(r.filters.length, 4);
  const { ctx, page } = await open("#/brew/recipes", { width: 375, height: 667 });
  const card = page.getByTestId(`recipe-${r.id}`);
  await card.getByTestId("recipe-toggle").click();
  await card.getByRole("button", { name: "Edit" }).click();
  const name = page.locator("#re-name");
  assert.ok(await name.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 2 && e.getBoundingClientRect().height > 40), "the whole name shows");
  assert.equal(await page.getByLabel("Filter 4", { exact: true }).count(), 1);
  await snap(page, "four-layers");
  await page.getByRole("spinbutton").or(page.locator("#re-dose")).first().fill("16");
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  assert.equal((await api("GET", "recipes")).find((x) => x.id === r.id).filters.length, 4);
  await ctx.close();
  console.log("✓ A fourth filter layer is kept, and a long name shows whole");
}
{ // The converter without a grinder says what to do.
  const { ctx, page } = await open("#/brew/recipes");
  await page.route("**/api/gear", async (r) => { const got = await (await r.fetch()).json(); await r.fulfill({ json: Array.isArray(got) ? got.filter((g) => g.type !== "grinder") : got }); });
  await page.goto(`${BASE}/#/brew/guide`); await page.reload();
  await page.getByTestId("converter-start").getByRole("link", { name: "Add a grinder" }).click();
  await page.waitForFunction(() => location.hash === "#/brew/gear/grinders");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await ctx.close();
  console.log("✓ The converter without a grinder offers to add one");
}
{ // Reset preferences sits under everything it resets.
  const { ctx, page } = await open("#/discover/taste");
  const reset = page.getByTestId("reset-prefs"); await reset.waitFor();
  assert.ok((await reset.boundingBox()).y > (await page.locator("#palate-notes").boundingBox()).y);
  await ctx.close();
  console.log("✓ Reset preferences is at the bottom");
}
await browser.close();
console.log("review-fixes OK");
