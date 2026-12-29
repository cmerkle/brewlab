// What the 0.28.0 review found: photos found for another link, a new espresso recipe after a reload, Apply never clearing puck prep, a photo
// from a link on a blank bag, four photos to send in a narrow split view. BASE=http://localhost:3103 node review-028.mjs (demo data; SHOTS=<folder>)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103", shots = process.env.SHOTS;
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 780 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000); page.on("dialog", (d) => d.accept());
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const shot = async (n) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/r028-${n}.png` }); } };
const dot = Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 600; const x = c.getContext("2d"); x.fillStyle = "#8a5a3b"; x.fillRect(0, 0, 600, 600); return c.toDataURL("image/png").split(",")[1]; }), "base64");
try {
  const machine = await send("POST", "/gear", { name: "Example Machine", type: "brewer", defaultMethod: "espresso", baskets: [{ name: "Double", grams: 18 }] });
  const shotRecipe = await send("POST", "/recipes", { name: "Example shot", brewerId: machine.id, method: "espresso", doseG: 18, waterG: 36, steps: [], puckPrep: [{ step: "Tamp" }] });

  // A blank bag offers a photo from a link at once. An answer for a link that's no longer in the box isn't shown.
  let release; const held = new Promise((r) => { release = r; });
  await page.route("**/api/import/page-photos", async (route) => { const { url } = route.request().postDataJSON(); if (url.endsWith("first")) await held; await route.fulfill({ json: { site: "shop.example", photos: [url.split("/").at(-1)] } }).catch(() => {}); });
  await page.route("**/api/import/page-photos/*", (route) => route.fulfill({ contentType: "image/png", body: dot }));
  await go("brew/stash");
  await page.locator(".head-actions button").last().click(); await page.getByTestId("add-new").click();
  await page.getByTestId("bf-attach-from-link").click();
  await page.locator("#bf-attach-link").fill("https://shop.example/first"); await page.getByTestId("bf-attach-find").click();
  await page.locator("#bf-attach-link").fill("https://shop.example/second");
  release(); await page.waitForTimeout(500);
  assert.equal(await page.locator(".page-photo").count(), 0, "the first link's photos aren't shown under the second");
  assert.ok(await page.getByTestId("bf-attach-find").isEnabled());
  await page.getByTestId("bf-attach-find").click(); await page.locator(".page-photo").waitFor(); await shot("bag-link");
  await page.getByRole("button", { name: "Photo 1" }).click(); await page.getByAltText("Bag photo").waitFor();
  await page.getByRole("button", { name: "Cancel" }).click(); await page.getByTestId("bag-form").waitFor({ state: "detached" });

  // A new recipe with only a name, reloaded (a phone folding), still starts like a shot.
  await go("brew/recipes");
  await page.locator(".head-actions button").last().click(); await page.getByTestId("add-new").click();
  await page.locator("#re-name").fill("Example new shot"); await page.waitForTimeout(400); await page.reload();
  await page.locator("#re-name").waitFor();
  assert.equal(await page.locator("#re-name").inputValue(), "Example new shot");
  await page.locator("#re-brewer").selectOption(machine.id);
  await page.waitForFunction(() => document.querySelector("#re-dose").value === "18" && document.querySelector("#re-water").value === "36");
  await page.getByRole("button", { name: "Cancel" }).click(); await page.locator("#re-name").waitFor({ state: "detached" });

  // The assistant's method change would clear the puck prep: it says so, and there's no Apply.
  const draft = Object.fromEntries(["name", "brewerId", "grinderId", "inventoryId", "roastLevel", "doseG", "waterG", "tempC", "grindSetting", "grindSecondary", "steps", "notes", "coffee", "waterId", "targetSec", "drink", "milkG", "milkType"].map((k) => [k, null]));
  await page.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, researchSupported: false, provider: "test", model: "test", hasKey: true } }));
  await page.route("**/api/assistant", (r) => r.fulfill({ json: { answer: "Here it is for a moka pot.", brews: [], gear: [], bags: [], waters: [], filters: [], actions: [], warnings: [], sources: [], lookups: [], recipes: [{ ...draft, editId: shotRecipe.id, method: "moka", warnings: [] }] } }));
  await go("brew/recipes"); await page.getByRole("button", { name: /assistant/i }).first().click();
  await page.setViewportSize({ width: 313, height: 890 });
  await page.getByTestId("assistant-photo-input").setInputFiles([1, 2, 3, 4].map((i) => ({ name: `${i}.png`, mimeType: "image/png", buffer: dot })));
  const last = page.getByRole("button", { name: "Remove photo 4" }); await last.waitFor();
  const at = await last.boundingBox(); assert.ok(at.x + at.width <= 313 && at.x > 0, "the fourth photo's × is in view");
  await shot("four-photos"); await last.click(); await last.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 393, height: 780 });
  await page.locator("#assistant-message").fill("Make it for a moka pot"); await page.getByRole("button", { name: "Send" }).click();
  assert.match(await page.getByTestId("assistant-review-why").innerText(), /its puck prep \(Tamp\) would be cleared, since the new method doesn't have it/);
  assert.equal(await page.getByTestId("assistant-apply").count(), 0); await shot("clears-prep");
  assert.deepEqual(errors, []);
  console.log("OK review-028");
} catch (e) { if (shots) await page.screenshot({ path: `${shots}/r028-fail.png` }); throw e; } finally { await browser.close(); }
