// Moving through the app: Back, reloads, a second window and messages. Demo data: BASE=… node flow.mjs
//  - a finished brew asks before it's discarded; the same brew open in two windows can't replace what the first saved
//  - a recipe being edited comes back after a reload
//  - Back from a brew opened from an Insights list returns to that list, and says Insights; Forward never lands on a closed dialog
//  - a message goes with the screen it was about
//  - brewing again a cup whose pours go past its water fits them to it
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const get = async (path) => (await fetch(`${base}/api/${path}`)).json();
const post = async (path, body) => (await fetch(`${base}/api/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" }), page = await context.newPage();
  const errors = [], asked = [];
  let answer = false;
  const watch = (p) => { p.on("pageerror", (e) => errors.push(e.message)); p.on("dialog", (d) => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); }); };
  watch(page);
  const back = (p = page) => p.getByRole("dialog").last().getByRole("button", { name: "Back", exact: true }).click();

  // A finished brew: Back and Discard ask, and No keeps the notes.
  await page.goto(`${base}/#/brew/recipes`);
  await page.getByTestId("recipe-brew").first().click();
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  const notes = page.locator(".fullscreen textarea").first();
  await notes.fill("First window");
  await back();
  assert.match(asked.at(-1) ?? "", /Discard this brew/);
  assert.equal(await notes.inputValue(), "First window", "No keeps the form");
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  assert.equal(asked.length, 2, "Discard asks too");

  // The same brew in a second window.
  const other = await context.newPage();
  watch(other);
  await other.goto(`${base}/#/brew/recipes`);
  const theirs = other.locator(".fullscreen textarea").first();
  await theirs.waitFor();
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.locator(".fullscreen").waitFor({ state: "detached" });
  const n = (await get("brews")).length;
  await theirs.fill("Second window");
  await other.getByRole("button", { name: "Save brew" }).click();
  await other.getByText(/already saved from another window/).first().waitFor();
  const saved = (await get("brews")).sort((a, b) => b.id - a.id);
  assert.equal(saved.length, n); assert.equal(saved[0].notes, "First window");
  assert.equal(await theirs.inputValue(), "Second window", "what was typed stays");
  answer = true;
  await back(other);
  await other.locator(".fullscreen").waitFor({ state: "detached" });
  await other.close(); answer = false;

  // A recipe being edited, over a reload.
  await page.goto(`${base}/#/brew/recipes`);
  await page.getByRole("button", { name: "New recipe" }).click();
  await page.getByTestId("add-new").click();
  await page.locator("#re-name").fill("Half typed");
  await page.reload();
  await page.locator("#re-name").waitFor();
  assert.equal(await page.locator("#re-name").inputValue(), "Half typed");
  const before = asked.length;
  await back();
  assert.equal(asked.length, before + 1, "still an unsaved recipe: closing asks");
  answer = true; await back();
  await page.locator(".fullscreen").waitFor({ state: "detached" });
  await page.reload();
  await page.getByTestId("recipe-brew").first().waitFor();
  assert.equal(await page.locator(".fullscreen").count(), 0, "closed: it doesn't come back");

  // Forward onto a dialog that's closed: nothing opens, and the page still works.
  await page.goForward().catch(() => {});
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".fullscreen").count(), 0);
  await page.getByTestId("recipe-brew").first().click();
  await page.locator(".fullscreen").waitFor();
  await page.goBack();
  await page.locator(".fullscreen").waitFor({ state: "detached" });

  // Insights → a mark's list → a brew → Back: the list again.
  await page.goto(`${base}/#/brew/insights/setup`);
  await page.locator(".barlist-mark, .donut-legend-mark").first().click();
  const list = page.getByRole("dialog").last();
  await list.waitFor();
  const title = await list.getByRole("heading").first().innerText();
  await list.locator("button.taste-cup").first().click();
  await page.waitForURL(/#\/brew\/log\/brew-/);
  await page.locator(".fullscreen").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Back to Insights" }).click();
  await page.waitForURL(/insights\/setup/);
  await page.getByRole("dialog").last().waitFor();
  assert.equal(await page.getByRole("dialog").last().getByRole("heading").first().innerText(), title);
  await back();
  await page.locator(".fullscreen").waitFor({ state: "detached" });

  // Pours past the logged water.
  const recipe = (await get("recipes")).find((r) => new Set((r.steps ?? []).map((s) => s.targetWaterG).filter(Boolean)).size > 2);
  const last = Math.max(...recipe.steps.map((s) => s.targetWaterG ?? 0)), half = Math.round(last / 2);
  const brew = await post("brews", { recipeId: recipe.id, recipeName: recipe.name, doseG: Math.round(recipe.doseG / 2), waterG: half, steps: recipe.steps });
  await page.goto(`${base}/#/brew/log/brew-${brew.id}`);
  await page.reload();
  await page.getByRole("button", { name: /Re-brew|Brew again|Brew it again/ }).first().click();
  const steps = await page.locator(".fullscreen [data-testid=steps]").first().innerText();
  const grams = [...steps.matchAll(/(\d+) g/g)].map((m) => Number(m[1]));
  assert.equal(Math.max(...grams), half, steps);
  assert.ok(new Set(grams).size > 2, `the pours keep their shares: ${steps}`);

  // An empty bag offers Mark finished as its main button; finishing needs no verdict, and one that's given is logged.
  const empties = [];
  for (const name of ["Example empty one", "Example empty two"]) { const b = await post("inventory", { name, roaster: "Example", amountG: 20, openedDate: "2026-01-02" }); await post(`inventory/${b.id}/use`, { grams: 20 }); empties.push(b); }
  await page.goto(`${base}/#/brew/stash`); await page.reload();
  const card = page.getByTestId(`bag-${empties[0].id}`);
  await card.getByTestId("bag-empty-finish").click();
  assert.equal(await page.locator("#fin-notes").count(), 0);
  await page.getByRole("button", { name: "Finish bag" }).click();
  await card.waitFor({ state: "detached" });
  await page.goto(`${base}/#/brew/stash/bag-${empties[1].id}`);
  await page.getByTestId("coffee-finish").click();
  await page.locator("#fin-verdict").selectOption({ index: 1 });
  await page.locator("#fin-notes").fill("Example notes");
  await page.getByRole("button", { name: "Finish bag" }).click();
  await page.locator(".fullscreen").waitFor({ state: "detached" });
  // The same for a frozen one, brewed straight from the freezer: it stays frozen until it's finished.
  for (const where of ["card", "page"]) {
    const f = await post("inventory", { name: `Example frozen ${where}`, roaster: "Example", amountG: 20, frozenPeriods: [{ from: "2026-01-03T08:00:00.000Z", to: null }] });
    await post("brews", { inventoryId: f.id, coffee: f.name, doseG: 20, waterG: 300 }); await page.goto(`${base}/#/brew/stash${where === "page" ? `/bag-${f.id}` : ""}`); await page.reload();
    const at = where === "page" ? page.locator("main") : page.getByTestId(`bag-${f.id}`), done = at.getByTestId(where === "page" ? "coffee-finish" : "bag-empty-finish"); await done.waitFor();
    assert.deepEqual([await at.locator(".card-actions .primary").allInnerTexts(), await at.locator(".card-actions button").first().innerText()], [["Mark finished"], "Mark finished"]); assert.equal(await at.getByRole("button", { name: "Thaw…" }).count(), 1);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/frozen-${where}.png` });
    await done.click(); await page.getByRole("button", { name: "Finish bag" }).click(); await page.locator(".fullscreen").waitFor({ state: "detached" }); assert.ok((await get("inventory")).find((x) => x.id === f.id).finishedDate);
  }
  const [one, two] = await Promise.all(empties.map(async (b) => (await get("inventory")).find((x) => x.id === b.id)));
  assert.ok(one.finishedDate && two.finishedDate);
  const logged = JSON.stringify(await get("discover/tastings").catch(() => get("tastings")));
  assert.ok(!logged.includes("Example empty one") && logged.includes("Example empty two"));
  assert.deepEqual(errors, []);
  console.log("flow: OK");
} finally { await browser.close(); }
