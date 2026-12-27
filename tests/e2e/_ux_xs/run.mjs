import { go, run, page, base, shot } from "./lib.mjs";
await run(async () => {
  const send = async (m, u, b) => (await fetch(`${base}/api${u}`, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) })).json();
  const recipe = (await send("GET", "/recipes")).find((r) => r.brewerId && r.method === "pourover");
  const [a, b] = await send("GET", "/filters");
  await send("PUT", `/recipes/${recipe.id}`, { ...recipe, filters: [{ id: a.id }, { id: b.id }] });
  await go("brew/recipes");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => localStorage.setItem("brewlab.theme", t), theme);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    const look = async (n) => { await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme); await page.waitForTimeout(250); await shot(`${n}-${theme}`); };
    await go("brew/recipes"); await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click();
    await page.locator("#sd-filter-2").scrollIntoViewIfNeeded(); await look("setup"); await page.getByRole("button", { name: "Back" }).first().click();
    await go("brew/stash"); await page.locator('[data-testid="bag-1"] .menu button').first().click(); await page.getByTestId("edit-bag").or(page.getByRole("menuitem", { name: /^Edit/ })).first().click();
    await page.locator('[data-testid$="-clear"]').first().scrollIntoViewIfNeeded(); await look("bag");
    await page.getByRole("button", { name: "Back" }).first().click();
    await go("brew/gear/brewers"); await page.getByRole("button", { name: "Edit", exact: true }).nth(2).click(); await page.locator(".list-line").first().scrollIntoViewIfNeeded(); await look("gear");
    await page.locator(".fit-line").first().scrollIntoViewIfNeeded().catch(() => {}); await look("shapes"); await page.getByRole("button", { name: "Back" }).first().click();
  }
});
