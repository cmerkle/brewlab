// Counting coffee filters (a pack, running low, Brew setup's note, stop) and setting one on past brews, with Undo.
// BASE=http://localhost:3103 node filter-stock.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 780 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const gone = () => page.waitForFunction(() => !document.querySelector(".fullscreen"));
const fits = async (name) => {
  const [w, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(w <= inner, `${name}: nothing runs off the side`);
  if (process.env.SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); }
};
try {
  const recipe = (await send("GET", "/recipes")).find((r) => r.brewerId && r.method === "pourover");
  for (const f of await send("GET", "/filters")) await send("DELETE", `/filters/${f.id}`);
  for (const day of ["2026-01-10", "2026-02-10", "2026-03-10"]) await send("POST", "/brews", { recipeId: recipe.id, brewerId: recipe.brewerId, method: recipe.method, doseG: 15, waterG: 250, brewedAt: `${day}T12:00:00.000Z` });
  const blank = (await send("GET", "/brews")).filter((b) => b.brewerId === recipe.brewerId);
  for (const b of blank) await send("PUT", `/brews/${b.id}`, { filters: null });
  assert.ok(blank.length > 2);
  const shapes = (await send("GET", "/gear")).find((g) => g.id === recipe.brewerId).filterFits.map((x) => x.fit);
  const paper = await send("POST", "/filters", { name: "Example Cone", material: "paper", fits: shapes, packSize: 100 });
  const mesh = await send("POST", "/filters", { name: "Example Mesh", material: "metal", fits: [] });
  const get = async () => (await send("GET", "/filters")).find((f) => f.id === paper.id);

  await go("brew/gear/filters");
  const card = page.getByTestId(`filter-${paper.id}`), menu = (name) => page.getByRole("button", { name: `More actions for ${name}` }).click();
  await menu("Example Mesh");
  await page.getByTestId("filter-past").waitFor();
  await page.keyboard.press("Escape");
  const edit = (id) => page.getByTestId(`filter-${id}`).getByRole("button", { name: "Edit" }).click();
  const save = async () => { await page.getByRole("button", { name: "Save", exact: true }).click(); await gone(); };
  await edit(mesh.id);
  await page.locator("#fe-name").waitFor();
  assert.equal(await page.locator("#fe-counting").count(), 0, "a metal filter isn't used up");
  await page.getByRole("button", { name: "Cancel" }).click(); await gone();

  // A switch in the editor: it starts from a full pack, and the number can be typed over.
  await edit(paper.id);
  assert.equal(await page.locator("#fe-count").count(), 0);
  await page.locator("#fe-counting").check();
  assert.equal(await page.locator("#fe-count").inputValue(), "100");
  const sw = await page.locator("#fe-counting").boundingBox();
  assert.ok(Math.abs(sw.width - 51) < 1 && Math.abs(sw.height - 31) < 1, `a switch, not a bar: ${sw.width}×${sw.height}`);
  await page.fill("#fe-count", "");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Enter how many you have.").waitFor();
  await page.fill("#fe-count", "100");
  await fits("count");
  await save();
  await card.getByText(/100 left/).waitFor();
  await edit(paper.id);
  await page.fill("#fe-count", "3");
  await save();
  await card.getByTestId("filter-low").getByText("Running low: 3 left").waitFor();
  await fits("low");

  // Brew setup says so, and a logged brew takes one off without a reload.
  await page.evaluate(() => { location.hash = "#/brew/recipes"; });
  await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click();
  await page.selectOption("#sd-filter", String(paper.id));
  await page.getByTestId("sd-filter-note").getByText(/3 left\./).waitFor();
  await fits("setup");
  await page.getByRole("button", { name: "Log brew" }).click();
  await page.getByRole("button", { name: "Save brew", exact: true }).click(); await gone();
  await page.evaluate(() => { location.hash = "#/brew/gear/filters"; });
  await card.getByText("Running low: 2 left").waitFor();
  // Saving something else while a brew came in keeps the brew's off the count.
  await edit(paper.id);
  await page.fill("#fe-notes", "Tab on the side");
  const extra = await send("POST", "/brews", { doseG: 15, waterG: 250, method: "pourover", brewedAt: new Date(Date.now() + 1000).toISOString(), filters: [{ id: paper.id, n: 2 }] });
  await save();
  await card.getByText("None left").waitFor();
  await send("DELETE", `/brews/${extra.id}`);
  await page.reload();
  await card.getByText("Running low: 2 left").waitFor();
  // Someone else added a pack meanwhile: say so, show the new count, then it works.
  await send("PUT", `/filters/${paper.id}/stock`, { add: 1, left: 2 });
  await menu("Example Cone");
  await page.getByTestId("filter-add-pack").click();
  assert.equal(await page.locator("#fc-count").inputValue(), "100", "the pack's size to start with");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText(/it's 3 now/).waitFor();
  await page.getByTestId("fc-left").getByText("3 left").waitFor();
  await page.getByRole("button", { name: "Add", exact: true }).click(); await gone();
  await card.getByText(/103 left/).waitFor();
  assert.equal((await get()).left, 103);

  // Past brews: the brewer it fits is picked, dates narrow it, and Undo puts it back.
  await menu("Example Cone");
  await page.getByTestId("filter-past").click();
  assert.equal(await page.locator("#pb-brewer").inputValue(), recipe.brewerId);
  if (await page.locator("#pb-method").count()) await page.selectOption("#pb-method", "");
  const n = blank.length, set = page.getByRole("button", { name: `Set on ${n} brews` });
  await set.waitFor();
  await page.fill("#pb-from", "2999-01-01");
  await page.getByRole("button", { name: "No brews to set" }).waitFor();
  await page.fill("#pb-from", "");
  await fits("past");
  await set.click();
  await page.getByTestId("past-done").getByText(`${n} brews`).waitFor();
  await fits("past-done");
  const named = async () => (await send("GET", "/brews")).filter((b) => b.filters?.some((f) => f.id === paper.id)).length;
  assert.equal(await named(), n + 1);
  assert.equal((await get()).left, 103, "what's left doesn't move");
  await page.getByRole("button", { name: "Undo" }).click();
  await set.waitFor();
  assert.equal(await named(), 1);
  await set.click();
  await page.getByRole("button", { name: "Done" }).click(); await gone();
  await card.getByTestId("gear-toggle").click();
  await card.getByText(`${n + 1} brews`).waitFor();

  // The threshold is a setting; counting can stop.
  await go("more/settings/brewing-care");
  await page.fill("#filter-low", "200"); await page.locator("#filter-low").blur();
  await page.waitForFunction(async () => (await (await fetch("/api/setup")).json()).settings.filterLow === 200);
  await fits("setting");
  await go("brew/gear/filters");
  await card.getByText("Running low: 103 left").waitFor();
  await edit(paper.id);
  await page.locator("#fe-counting").uncheck();
  await save();
  assert.equal((await get()).left, null);
  await card.getByTestId("filter-low").waitFor({ state: "detached" });
  await send("DELETE", `/filters/${mesh.id}`);
  assert.deepEqual(errors, []);
  console.log("filter-stock OK");
} finally { await browser.close(); }
