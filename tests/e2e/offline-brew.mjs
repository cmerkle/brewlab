// A brew saved without a connection is kept and sent once; a lost reply never makes two; a finished brew waits past three
// hours; a broken address still opens. On an install with demo data: BASE=http://127.0.0.1:3160 node offline-brew.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:3160";
const browser = await chromium.launch();
const api = async (m, p, b) => { const r = await fetch(BASE + p, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); return r.json(); };
const count = async () => (await api("GET", "/api/brews")).length;
const open = async (hash) => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on("dialog", (d) => d.accept());
  await page.goto(`${BASE}/${hash}`);
  return { ctx, page };
};
const logBrew = async (page, notes) => {
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").click();
  await page.locator("#bl-recipe").selectOption({ index: 1 });
  await page.locator("#bl-notes").fill(notes);
  await page.getByRole("button", { name: "Save brew" }).click();
};

{ // Offline: kept, still there after a reload, then sent once.
  const { ctx, page } = await open("#/brew/log");
  await page.getByTestId("brew-stats").waitFor();
  const n = await count();
  await page.route("**/api/brews", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await logBrew(page, "Kept while offline");
  await page.getByTestId("waiting-brews").waitFor();
  assert.match(await page.getByTestId("queue-bar").innerText(), /1 brew waiting/);
  await page.reload();
  await page.getByTestId("waiting-brews").waitFor();
  assert.equal(await count(), n);
  await page.unroute("**/api/brews");
  // The app also tries again by itself (on load, on focus), so it may send the brew before the button is tapped: once, either way.
  const waiting = page.getByTestId("waiting-brews"), gone = waiting.waitFor({ state: "detached" });
  await Promise.any([waiting.getByRole("button", { name: "Try now" }).click(), gone]);
  await gone;
  await page.getByText("Kept while offline").waitFor();
  assert.equal(await count(), n + 1);
  await ctx.close();
}
{ // The brew is saved but the reply is lost: the app sends it again by itself, and there's still one.
  const { ctx, page } = await open("#/brew/log");
  await page.getByTestId("brew-stats").waitFor();
  const n = await count();
  let lost = 0;
  await page.route("**/api/brews", async (r) => { if (r.request().method() !== "POST" || lost) return r.continue(); lost++; await r.fetch(); await r.abort(); });
  await logBrew(page, "Reply lost");
  // The form shows the note too: wait until the form has gone and the app has sent it again.
  await page.getByRole("button", { name: "Save brew" }).waitFor({ state: "detached" });
  await page.getByText("Reply lost").waitFor();
  await page.getByTestId("queue-bar").waitFor({ state: "detached" });
  for (let i = 0; i < 40 && (!lost || await count() < n + 1); i++) await page.waitForTimeout(100);
  await page.waitForTimeout(500);
  assert.deepEqual([lost, await count()], [1, n + 1]);
  await ctx.close();
}
{ // A brew the server refuses (its bag was deleted meanwhile) says why and can be saved without its links.
  const bag = await api("POST", "/api/inventory", { name: "Gone Soon", amountG: 100 });
  const { ctx, page } = await open("#/brew/log");
  await page.getByTestId("brew-stats").waitFor();
  await page.evaluate((id) => localStorage.setItem("brewlab.brewQueue.1", JSON.stringify([{ opId: "e2e-refused-1", savedAt: new Date().toISOString(), body: { coffee: "Gone Soon", inventoryId: id, doseG: 15, waterG: 250 } }])), bag.id);
  await api("DELETE", `/api/inventory/${bag.id}`);
  await page.reload();
  const list = page.getByTestId("waiting-brews");
  await list.getByText(/^Not saved:/).waitFor();
  // Discard asks the server first; not in the log, so it says so (and is turned down here).
  page.removeAllListeners("dialog");
  let said = "";
  page.once("dialog", (d) => { said = d.message(); return d.dismiss(); });
  await list.getByRole("button", { name: "Discard" }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="waiting-brews"] .danger').disabled);
  assert.match(said, /isn't in your log yet/);
  await list.getByRole("button", { name: "Save without what's gone" }).click();
  await list.waitFor({ state: "detached" });
  assert.equal((await api("GET", "/api/brews")).filter((b) => b.coffee === "Gone Soon" && b.inventoryId == null).length, 1);
  await ctx.close();
}
{ // Another person signed in since, or a server put back to an older version: the brew waits, and says why.
  const { ctx, page } = await open("#/brew/log");
  await page.getByTestId("brew-stats").waitFor();
  const n = await count();
  await page.evaluate(() => localStorage.setItem("brewlab.brewQueue.1", JSON.stringify([{ opId: "e2e-waits-01", savedAt: new Date().toISOString(), body: { coffee: "Waits", doseG: 15, waterG: 250 } }])));
  let old = true;
  await page.route("**/api/brews/ops/*", (r) => (old ? r.fulfill({ status: 404, json: { error: "Not found" } }) : r.continue()));
  await page.route("**/api/brews", (r) => (r.request().method() === "POST" ? r.continue({ postData: JSON.stringify({ ...r.request().postDataJSON(), forUser: 2 }) }) : r.continue()));
  await page.reload();
  const list = page.getByTestId("waiting-brews"), tryNow = list.getByRole("button", { name: "Try now" });
  await tryNow.click();
  await page.getByText(/older version/).waitFor();
  old = false;
  await page.locator(".toast").first().waitFor({ state: "detached" });
  await tryNow.click();
  await page.getByText(/Someone else is signed in here now/).waitFor();
  assert.equal(await count(), n);
  await page.unroute("**/api/brews");
  await tryNow.click();
  await list.waitFor({ state: "detached" });
  assert.equal(await count(), n + 1);
  await ctx.close();
}
{ // Brew setup → log: a finished brew comes back the next day, on the day it was made; a running timer that old doesn't.
  const { ctx, page } = await open("#/brew/recipes");
  await page.getByTestId("recipe-brew").first().click();
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByRole("button", { name: "Start timer" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: /Save/ }).last().waitFor();
  const age = (phase) => page.evaluate((phase) => { const k = "brewlab.activeBrew", a = JSON.parse(localStorage.getItem(k)); a.phase = phase; a.startAt -= 26 * 3600_000; a.endAt = phase === "log" ? a.startAt + 180_000 : null; localStorage.setItem(k, JSON.stringify(a)); return a.endAt; }, phase);
  // The page writes its own copy while it's open, so change it from a page that isn't brewing.
  const kept = await page.evaluate(() => localStorage.getItem("brewlab.activeBrew"));
  await page.goto("about:blank");
  await page.goto(`${BASE}/api/health`);
  await page.evaluate((v) => localStorage.setItem("brewlab.activeBrew", v), kept);
  const endAt = await age("log");
  const n = await count();
  await page.goto(`${BASE}/#/brew/recipes`);
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(() => localStorage.getItem("brewlab.activeBrew") === "null");
  // The closed dialog steps back in history: let it, before going elsewhere.
  await page.getByRole("dialog").first().waitFor({ state: "detached" });
  await page.waitForTimeout(500);
  const brews = await api("GET", "/api/brews");
  assert.equal(brews.length, n + 1);
  assert.ok(brews.some((b) => b.brewedAt === new Date(endAt).toISOString()), "dated when it was finished");
  await page.goto(`${BASE}/api/health`);
  await page.evaluate((v) => localStorage.setItem("brewlab.activeBrew", v), kept);
  await age("timer");
  await page.goto(`${BASE}/#/brew/recipes`);
  await page.getByTestId("recipe-brew").first().waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  await ctx.close();
}
{ // A broken address opens the app rather than a blank page.
  for (const h of ["#/brew/stash/100%", "#/more/settings/%E0%A4%A", "#/discover/board/%"]) {
    const { ctx, page } = await open(h);
    await page.getByRole("navigation", { name: "Main" }).waitFor();
    assert.equal(await page.getByTestId("page-error").count(), 0, h);
    await ctx.close();
  }
}
await browser.close();
console.log("offline-brew: ok");
