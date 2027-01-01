// Every item's ⋯ menu ends with Delete: it asks first (Cancel keeps the item), then removes it.
// BASE=http://localhost:3103 node menu-delete.mjs (an install with demo data; SHOTS=<folder> keeps a picture)
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103";
const get = async (p) => (await fetch(`${base}/api/${p}`)).json();
const add = async (p, body) => { const r = await fetch(`${base}/api/${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); assert.ok(r.ok, `${p} ${await r.clone().text()}`); return r.json(); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
let accept = false, asked = ""; page.on("dialog", (d) => { asked = d.message(); void (accept ? d.accept() : d.dismiss()); });
try {
  const grinder = await add("gear", { name: "Delete Grinder", type: "grinder" }), brewer = await add("gear", { name: "Delete Brewer", type: "brewer", defaultMethod: "pourover" });
  const kettle = await add("gear", { name: "Delete Kettle", type: "other", kind: "Kettle" }), filter = await add("filters", { name: "Delete Papers", material: "paper" });
  const water = (await get("water"))[0], recipe = (await get("recipes"))[0], bag = (await get("inventory"))[0], [brew, second] = await get("brews");
  await page.goto(base);
  for (const [hash, id, list, item] of [["brew/gear/grinders", `gear-${grinder.id}`, "gear", grinder], ["brew/gear/brewers", `gear-${brewer.id}`, "gear", brewer], ["brew/gear/accessories", `gear-${kettle.id}`, "gear", kettle], ["brew/gear/filters", `filter-${filter.id}`, "filters", filter],
    ...(water ? [["brew/water", `water-${water.id}`, "water", water]] : []), ["brew/log", `brew-${brew.id}`, "brews", brew], [`brew/log/brew-${second.id}`, null, "brews", second], ["brew/recipes", `recipe-${recipe.id}`, "recipes", recipe], ["brew/stash", `bag-${bag.id}`, "inventory", bag]]) {
    await page.goto(`${base}/#/${hash}`);
    const at = id ? page.getByTestId(id) : page.locator("main"), has = async () => (await get(list)).some((x) => x.id === item.id);
    if (list === "recipes") { // the closed card has the menu, Edit first
      await at.locator('[aria-haspopup="menu"]').click(); assert.equal(await page.getByRole("menuitem").first().innerText(), "Edit"); await page.getByTestId("recipe-edit").click();
      await page.locator("#re-name").waitFor(); await page.getByRole("button", { name: "Back" }).last().click(); await page.locator("#re-name").waitFor({ state: "detached" });
    }
    const choose = async () => { await at.locator('[aria-haspopup="menu"]').last().click(); const last = page.getByRole("menuitem").last(); assert.equal(await last.innerText(), "Delete", `${hash}: Delete comes last`); if (process.env.SHOTS && item === kettle) { await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOTS}/menu-delete.png` }); } await last.dispatchEvent("click"); };
    accept = false; asked = ""; await choose(); assert.match(asked, /^Delete /, hash); assert.ok(await has(), `${hash}: Cancel keeps it`);
    accept = true; await choose(); for (let i = 0; i < 60 && await has(); i++) await page.waitForTimeout(50);
    assert.ok(!await has(), `${hash}: it's gone`); if (id) await at.waitFor({ state: "detached" }); else await page.waitForFunction((h) => !location.hash.includes(h), `brew-${item.id}`); console.log("✓", hash);
  }
  assert.deepEqual(errors, []); console.log("OK menu-delete");
} catch (e) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/menu-delete-failed.png` }); throw e; } finally { await browser.close(); }
