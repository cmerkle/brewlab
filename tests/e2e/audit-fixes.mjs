// Fixes from the 0.28.0 review: a basket taken off the brewer stays on the brews made with it, every Aiden mode can be picked, a lost answer
// doesn't save caffeine twice, a typed entry survives a reload, and Insights opens with only caffeine logged.
// BASE=http://localhost:3103 node audit-fixes.mjs (an install with demo data)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103", shots = process.env.SHOTS;
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status} ${r.ok ? "" : await r.text()}`); return r.json(); };
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(String(e))); page.on("dialog", (d) => d.accept());
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const shot = async (n) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: `${shots}/audit-${n}.png` }); } };
const save = () => page.getByRole("button", { name: "Save", exact: true }).click();
try {
  // Aiden: a basket of your own, brewed with, then taken off the brewer.
  const lib = (await send("GET", "/gear")).find((g) => g.catalogId === "fellow-aiden") ?? await send("POST", "/gear/from-catalog", { catalogId: "fellow-aiden" });
  const mesh = { name: "Example mesh", mode: "ss" }, put = (baskets) => send("PUT", `/gear/${lib.id}`, { ...lib, baskets });
  const g = await put([...lib.baskets, mesh]), own = g.baskets.find((b) => b.name === mesh.name);
  const brew = await send("POST", "/brews", { recipeName: "Example mesh brew", brewerId: g.id, method: "pourover", doseG: 20, waterG: 320, tempC: 94, basket: { id: own.id, name: own.name, grams: null } });
  await put(lib.baskets);
  const edit = async () => { await go(`brew/log/brew-${brew.id}`); await page.getByTestId("brew-page").waitFor().catch(() => {}); await page.getByRole("button", { name: /^More actions/ }).first().click(); await page.getByTestId("edit-brew").click(); await page.locator("#bl-basket").waitFor(); };
  await edit(); await shot("kept-basket");
  assert.match(await page.locator("#bl-basket").evaluate((s) => s.selectedOptions?.[0].textContent ?? ""), /Example mesh \(not on this brewer\)/);
  await page.locator("#bl-notes").fill("Only the notes"); await Promise.all([page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/api/brews/")), page.getByRole("button", { name: "Save brew" }).click()]);
  const after = (await send("GET", "/brews")).find((b) => b.id === brew.id);
  assert.deepEqual([after.notes, after.basket?.name], ["Only the notes", "Example mesh"], "a notes-only edit keeps the basket");
  await send("DELETE", `/brews/${brew.id}`);

  // With only a single-serve basket listed, batch is still there to pick.
  await put(lib.baskets.filter((b) => b.mode === "ss"));
  const recipe = await send("POST", "/recipes", { name: "Example one basket", brewerId: g.id, method: "pourover", doseG: 20, waterG: 320, tempC: 94, steps: [] });
  await go("brew/recipes"); await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click(); await page.getByTestId("sd-basket-batch").click();
  assert.equal(await page.getByTestId("sd-basket-batch").getAttribute("aria-pressed") ?? await page.getByTestId("sd-basket-batch").getAttribute("aria-checked"), "true"); await shot("batch");
  await page.getByRole("button", { name: "Back" }).first().click(); await send("DELETE", `/recipes/${recipe.id}`); await put(lib.baskets);

  // Caffeine: typed values survive a reload; the answer is lost once, and the retry doesn't add a second.
  const before = (await send("GET", "/caffeine-drinks")).length;
  await go("brew/log"); await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-caffeine").click();
  await page.locator("#cd-name").fill("Example cortado"); await page.locator("#cd-mg").fill("130"); await page.waitForTimeout(200); await page.reload();
  await page.locator("#cd-name").waitFor(); assert.deepEqual([await page.locator("#cd-name").inputValue(), await page.locator("#cd-mg").inputValue()], ["Example cortado", "130"], "kept through a reload");
  let lost = 0; await page.route("**/api/caffeine-drinks", async (r) => { if (r.request().method() === "POST" && !lost++) { await r.fetch(); return r.abort(); } return r.continue(); });
  await save(); await page.locator(".fs-errors > *").first().waitFor(); await page.waitForTimeout(200); await page.reload(); await page.locator("#cd-name").waitFor(); await save(); await page.locator("#cd-name").waitFor({ state: "detached" });
  assert.equal((await send("GET", "/caffeine-drinks")).length, before + 1, "saved once, also when it's sent again after a reload");
  await page.reload(); await page.getByTestId("brew-stats").waitFor(); assert.equal(await page.locator("#cd-name").count(), 0, "a saved one doesn't open again"); await shot("log");

  // Insights with caffeine and nothing brewed.
  await page.route("**/api/brews*", (r) => r.fulfill({ json: [] })); await page.route("**/api/coffee-uses*", (r) => r.fulfill({ json: [] }));
  await go("brew/insights/overview"); await page.getByTestId("kpi-caffeine").waitFor(); assert.equal(await page.getByTestId("insights-empty").count(), 0); await shot("caffeine-only");
  for (const d of await send("GET", "/caffeine-drinks")) if (d.name === "Example cortado") await send("DELETE", `/caffeine-drinks/${d.id}`);
  assert.deepEqual(errors, []); console.log("OK audit-fixes");
} catch (e) { await shot("failed"); throw e; } finally { await browser.close(); }
