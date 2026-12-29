// What the 0.27 review found, as a person meets it: a draft's price kept, gear cost before any brew, narrow screens, ratios per brewer.
// On an EMPTY install (it marks setup complete itself): BASE=http://127.0.0.1:3161 node review-027.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const BASE = process.env.BASE || "http://127.0.0.1:3161", shots = process.env.SHOTS;
const browser = await chromium.launch();
const api = async (m, p, b) => { const r = await fetch(`${BASE}/api/${p}`, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); const out = await r.json(); assert.ok(r.ok, `${m} ${p}: ${JSON.stringify(out)}`); return out; };
const open = async (hash, viewport, o = {}) => { const ctx = await browser.newContext({ ...devices["iPhone 13"], ...(viewport ? { viewport } : {}), serviceWorkers: "block", ...o }), page = await ctx.newPage(); page.setDefaultTimeout(8000); await page.goto(`${BASE}/${hash}`); return page; };
const snap = async (page, name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: `${shots}/r27-${name}.png` }); } };
const NARROW = { width: 320, height: 640 };
const ok = (m) => console.log(`✓ ${m}`);
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

await api("POST", "setup/complete", {});
const lib = (await api("GET", "catalog")).gear.find((g) => g.type === "brewer" && /V60/.test(g.name));
assert.ok(lib);

{ // A draft for gear the library knows, saved untouched: its price and dates come too, and Insights has something to show with no brew.
  const page = await open("#/brew/gear");
  await page.route("**/api/ai", (r) => (r.request().method() === "GET" ? r.fulfill({ json: { enabled: true, using: "household" } }) : r.continue()));
  await page.route("**/api/assistant", (r) => r.fulfill({ json: { answer: "Here it is.", warnings: [], lookups: [], sources: [], actions: [], brews: [], recipes: [], bags: [], waters: [], filters: [],
    gear: [{ editId: null, name: lib.name, type: "brewer", brand: lib.brand, details: null, units: null, burrs: null, defaultMethod: "pourover", kind: null, price: 32, priceCurrency: "USD", acquiredDate: "2026-02-03", retiredDate: null, url: null, libraryMatch: { id: lib.id, name: lib.name, type: "brewer" }, warnings: [] }] } }));
  await page.reload();
  await page.getByRole("button", { name: "Brewlab assistant", exact: true }).click();
  await page.locator("#assistant-message").fill("I got a V60 for $32"); await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: /^Review .* from the library$/ }).click();
  await page.locator("#go-acquired").waitFor({ state: "attached" });
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(async () => (await (await fetch("/api/gear")).json()).length === 1);
  await page.waitForTimeout(400);
  const [g] = await api("GET", "gear");
  assert.deepEqual([g.catalogId, g.price, g.acquiredDate], [lib.id, 32, "2026-02-03"]);
  await page.context().close();
  ok("a library draft saved as it came keeps its price and date");
}
for (const [tab, id] of [["overview", "kpi-gear-cost"], ["setup", "chart-gear-cost"]]) {
  const page = await open(`#/brew/insights/${tab}`, NARROW);
  await page.getByTestId(id).waitFor();
  assert.equal(await page.getByTestId("insights-empty").count(), 0);
  if (tab === "overview") assert.match(await page.getByTestId(id).innerText(), /gear you still use, any period/);
  await page.getByTestId(id).scrollIntoViewIfNeeded(); await snap(page, `insights-${tab}`);
  await page.goto(`${BASE}/#/brew/insights/taste`); await page.getByTestId("insights-empty").waitFor();
  await page.context().close();
}
ok("gear cost shows before the first brew; Taste still says there's nothing");

{ // Currency: a price on gear is reason enough to ask.
  const page = await open("#/more/settings/brewing-units"); let said = "";
  page.on("dialog", (d) => { said = d.message(); d.dismiss(); });
  await page.locator("#pref-currency").selectOption("EUR");
  await page.waitForTimeout(200);
  assert.match(said, /The price already saved keeps its number.*32/);
  assert.equal(await page.locator("#pref-currency").inputValue(), "USD");
  await page.context().close(); ok("changing the currency asks when only gear has a price");
}
{ // Narrow: the whole date, and a name beside a photo.
  const [g] = await api("GET", "gear");
  const form = new FormData(); form.append("photo", new Blob([png], { type: "image/png" }), "v60.png");
  const up = await (await fetch(`${BASE}/api/gear-photos`, { method: "POST", body: form })).json(); assert.ok(up.photo, JSON.stringify(up));
  await api("PUT", `gear/${g.id}`, { ...g, photo: up.photo });
  const page = await open("#/brew/gear/brewers", NARROW);
  const card = page.getByTestId(`gear-${g.id}`); await card.waitFor();
  const title = await card.locator(".fold-title").boundingBox(), edit = await card.getByRole("button", { name: "Edit", exact: true }).boundingBox();
  assert.ok(edit.y >= title.y + title.height - 1 && title.width > 170, `Edit goes under the name (${JSON.stringify([title, edit])})`);
  await snap(page, "gear-card");
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  const date = page.locator("#go-acquired"); await date.scrollIntoViewIfNeeded();
  const box = await date.boundingBox(), label = await page.locator('label[for="go-acquired"]').boundingBox();
  assert.ok(box.width > 240 && box.y > label.y + 10, `the date has the row to itself (${box.width})`);
  await snap(page, "date"); await page.context().close(); ok("at 320 px a date is whole and a photo leaves the name its line");
}
{ // Water: a name of your own sits in the picker's box.
  const page = await open("#/brew/water", NARROW);
  await page.getByRole("button", { name: "Add water", exact: true }).first().click(); await page.getByTestId("add-blank").click();
  await page.locator("#wr-base").selectOption("");
  await page.locator(".joined > #wr-base + #wr-basename").fill("Filtered tap");
  await page.getByRole("button", { name: "+ Add an additive" }).click();
  await page.locator('[id^="wr-add-"]').last().selectOption({ label: "Your own…" });
  await page.locator('.joined > [id^="wr-add-"] + [id^="wr-lname-"]').last().fill("Drops");
  await page.locator("#wr-base").scrollIntoViewIfNeeded(); await snap(page, "water"); await page.context().close(); ok("your own water and additive names join their pickers");
}
{ // Ratios per brewer in the calculator.
  const page = await open("#/brew/ratio", NARROW);
  const quick = async () => (await page.getByRole("group", { name: "Ratio quick toggles" }).getByRole("button").allInnerTexts()).join(" ");
  const pick = page.getByTestId("ratio-for");
  await page.getByRole("group", { name: "Ratio quick toggles" }).getByRole("button").first().waitFor(); await page.waitForLoadState("networkidle");
  assert.equal(await quick(), "1:13 1:14 1:15 1:16 1:16.7 1:17");
  for (const [name, want] of [["AeroPress", "1:6 1:7.5 1:10 1:13 1:15 1:16"], ["Espresso", "1:1.5 1:2 1:2.5 1:3"], ["Rapid", "1:3.6 1:4 1:6 1:8 1:10 1:15"]]) { await pick.getByRole("button", { name }).click(); assert.equal(await quick(), want); }
  await page.fill("#rc-dose", "22"); await page.getByRole("button", { name: "1:3.6", exact: true }).click();
  await page.waitForFunction(() => /^79(\.\d)?$/.test(document.querySelector("#rc-water").value));
  assert.ok(await pick.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "the switch fits");
  await snap(page, "ratio");
  await page.reload(); assert.equal(await pick.getByRole("button", { name: "Rapid" }).getAttribute("aria-pressed"), "true");
  await page.context().close(); ok("the calculator has each brewer's ratios and remembers which");
}
{ // A menu left open while the page scrolls under it closes.
  for (let i = 0; i < 14; i++) await api("POST", "inventory", { name: `Lot ${i}`, roaster: "Example Roasters", amountG: 250 });
  const page = await open("#/brew/stash", { width: 1000, height: 600 }, { isMobile: false, hasTouch: false });
  const more = page.locator('main [aria-haspopup="menu"]').nth(2);
  await more.click(); await page.getByRole("menu").waitFor(); await page.waitForTimeout(250);
  assert.equal(await page.getByRole("menu").count(), 1, "opening one doesn't close it");
  // Off the menu itself (it scrolls on its own), towards wherever there's more of the page.
  const at = await page.getByRole("menu").boundingBox(), y = async () => (await more.boundingBox()).y, was = await y();
  await page.mouse.move(at.x > 500 ? 100 : 950, 350); await page.mouse.wheel(0, -200); await page.waitForTimeout(150);
  if (Math.abs((await y()) - was) < 4) await page.mouse.wheel(0, 200);
  await page.getByRole("menu").waitFor({ state: "detached" });
  await page.context().close(); ok("scrolling the page closes an open menu");
}
await browser.close();
