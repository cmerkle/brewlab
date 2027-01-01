// Layout audit: every page, tab and dialog at standard iPhone sizes and both iPhone Duo screens,
// portrait + landscape. Flags horizontal overflow, elements past the screen edge, overlapping
// siblings in rows, text spilling out of its box, content hidden behind the bottom tab bar,
// and dialogs that don't exactly fill the screen.
//
// Usage: BASE=http://localhost:3100 node layout-audit.mjs   (read-mostly; run on a throwaway instance)
// Viewports for the iPhone Duo are the widely-quoted estimates (panel pixels ÷ 3x); verify on device.
import { chromium, webkit } from "playwright";
// BROWSER=webkit runs the same audit on WebKit (Safari's engine), e.g. inside the Playwright Docker image.
const ENGINE = process.env.BROWSER === "webkit" ? webkit : chromium;
import fs from "node:fs";
import { spacingInPage, openAll } from "./spacing.mjs";
import { bothCss, morePages, sameCss } from "./css-same.mjs";

const BASE = process.env.BASE || "http://localhost:3100";
const SHOTS = process.env.SHOTS || "";
// Layout is measured in CSS px, so pixel density doesn't change results; DPR=1 keeps memory low.
const DPR = Number(process.env.DPR || 1);
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null; // e.g. ONLY=Duo
const PAGE_ONLY = process.env.PAGE_ONLY ? new RegExp(process.env.PAGE_ONLY, "i") : null;
const IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

// PART=2/5 runs the second fifth of the screens, PART=auth only the signed-in ones, PART=fold only the live fold (check-ui.mjs runs them at once).
const PART = process.env.PART || "";
const VIEWPORTS = [
  ["iPhone SE", 375, 667], ["iPhone (6.1\")", 390, 844], ["iPhone Pro Max", 430, 932],
  ["Duo outer", 466, 678], ["Duo inner", 626, 890], ["Duo inner Split View", 313, 890],
  // Real-device screenshots showed the Duo's inner screen is wider than the 626/890 estimate in
  // landscape (it reached the ≥900px layout), so also cover a larger foldable.
  ["Large foldable", 700, 1000],
].flatMap(([name, w, h]) => [
  { name: `${name} portrait`, w, h, touch: true },
  { name: `${name} landscape`, w: name === "Duo inner Split View" ? 445 : h, h: name === "Duo inner Split View" ? 626 : w, touch: true },
]).concat([{ name: "Desktop (mouse)", w: 1280, h: 800, touch: false }]);

// A roaster's bag as a CoffeeJSON link (fictional): one coffee with a long name, two recipes, one the roaster's pick.
const AUDIT_PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const CJ_BAG = { coffeejson: "1.3", beans: [{ name: "Kiambu Peaberry Extended Fermentation Micro-lot Number Seven", roaster: { name: "Example Roastery" }, origin: { items: [{ country: "KE", region: "Kiambu" }] }, process: ["anaerobic", "natural"], roast_level: "light_medium", roaster_notes: ["blackcurrant", "tomato", "brown sugar"] }],
  recipes: [{ title: "The roaster's cone recipe for this coffee", recommended: true, coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" } }, { title: "French press", method: "french_press", coffee: { value: 30, unit: "gram" }, water: { value: 500, unit: "gram" } }] };
const CJ_BAG_LINK = `https://coffeejson.org/r?d=${Buffer.from(JSON.stringify(CJ_BAG)).toString("base64url")}`;
async function openCjBag(p) {
  await p.getByRole("button", { name: "Add a bag" }).click();
  await p.locator('[data-testid="add-coffeejson"]').click();
  await p.locator("#cj-link").fill(CJ_BAG_LINK);
  await p.locator('[data-testid="cj-open-link"]').click();
  await p.locator('[data-testid="cj-beans"]').waitFor();
}
/** A brew with a photo, once. */
const addBrewPhoto = (p) => p.evaluate(async () => {
  if ((await (await fetch("/api/brews")).json()).some((b) => b.photos?.length)) return;
  const c = document.createElement("canvas"); c.width = 480; c.height = 640; c.getContext("2d").fillRect(0, 0, 480, 640);
  const f = new FormData(); f.append("photo", await new Promise((r) => c.toBlob(r, "image/jpeg")), "cup.jpg");
  const { photo } = await (await fetch("/api/brew-photos", { method: "POST", body: f })).json();
  await fetch("/api/brews", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doseG: 18, waterG: 36, method: "espresso", coffee: "Audit Latte", photos: [photo] }) });
});
const PAGES = [
  { name: "Recipes", hash: "brew/recipes" },
  { name: "Recipes (row expanded)", hash: "brew/recipes", act: async (p) => p.locator('[data-testid="recipe-1001"] [data-testid="recipe-toggle"]').click() },
  { name: "Recipe share as CoffeeJSON", hash: "brew/recipes", act: async (p) => { const row = p.locator('[data-testid="recipe-1001"]'); await row.locator('[data-testid="recipe-toggle"]').click(); await row.locator(".menu .icon-btn").click(); await p.getByRole("menuitem", { name: "Share as CoffeeJSON…" }).click(); await p.locator('[data-testid="cj-copy-link"], [data-testid="cj-no-link"]').first().waitFor(); } },
  { name: "Import from CoffeeJSON", hash: "brew/recipes", act: async (p) => { await p.getByRole("button", { name: "New recipe" }).click(); await p.locator('[data-testid="add-coffeejson"]').click(); await p.locator('[data-testid="cj-import"]').waitFor(); } },
  { name: "Open CoffeeJSON bag", hash: "brew/stash", act: async (p) => { await openCjBag(p); } },
  { name: "Bag from CoffeeJSON", hash: "brew/stash", act: async (p) => { await openCjBag(p); await p.locator('[data-testid="cj-bean-add"]').click(); await p.locator('[data-testid="bag-form"]').waitFor(); } },
  { name: "Scan a CoffeeJSON code", hash: "brew/stash", act: async (p) => { await p.getByRole("button", { name: "Add a bag" }).click(); await p.locator('[data-testid="add-coffeejson"]').click(); await p.locator('[data-testid="cj-scan"]').click(); await p.locator('[data-testid="qr-scanner"]').waitFor(); await p.waitForTimeout(800); } },
  { name: "Bag share as CoffeeJSON", hash: "brew/stash", act: async (p) => { await p.locator('[data-testid="bag-1"] .menu .icon-btn').click(); await p.getByRole("menuitem", { name: "Share as CoffeeJSON…" }).click(); await p.locator('[data-testid="cj-copy-link"], [data-testid="cj-no-link"]').first().waitFor(); } },
  { name: "Guide", hash: "brew/guide" },
  { name: "Guide comparison", hash: "brew/guide", act: async (p) => p.getByRole("button", { name: "Compare grinders" }).click() },
  { name: "Stash", hash: "brew/stash" },
  { name: "Recipes ⋯ menu", hash: "brew/recipes", act: async (p) => { await p.getByTestId("recipe-1001").locator('[aria-haspopup="menu"]').click(); await p.getByTestId("recipe-edit").waitFor(); } },
  { name: "Stash ⋯ menu", hash: "brew/stash", act: async (p) => p.locator('[data-testid="bag-1"] .menu .icon-btn').click() },
  { name: "Stash use coffee", hash: "brew/stash", act: async (p) => { await p.locator('[data-testid="bag-1"] .menu .icon-btn').click(); await p.getByRole("menuitem", { name: "Use coffee…" }).click(); await p.getByTestId("use-coffee").waitFor(); }, dialog: true },
  { name: "Brew Log", hash: "brew/log" },
  // The Photos view (with a brew photo made here), then its large view. The view is a per-device pref: set back to List after.
  ...[false, true].map((large) => ({ name: large ? "Brew Log photo viewer" : "Brew Log photos", hash: "brew/log", dialog: large, act: async (p) => {
    await addBrewPhoto(p);
    await p.reload();
    await p.getByTestId("log-view-photos").click();
    await p.getByTestId("photo-tile").first().waitFor();
    await p.evaluate(() => localStorage.setItem("brewlab.log.view", JSON.stringify("list")));
    if (large) { await p.getByTestId("photo-tile").first().click(); await p.getByTestId("photo-viewer").waitFor(); }
  } })),
  { name: "Coffee page", hash: "brew/stash/bag-1", act: async (p) => p.getByTestId("coffee-1").waitFor() },
  ...["best", "settings", "compare", "compass"].map((t) => ({ name: `Coffee page dialing in ${t}`, hash: "brew/stash/bag-1", act: async (p) => {
    await p.getByTestId(`dial-tab-${t}`).click();
    if (t === "settings") { await p.getByTestId("dial-outcome").selectOption("extraction"); await p.getByTestId("dial-filter-custom").click().catch(() => {}); }
    await p.getByTestId("coffee-dial-in").scrollIntoViewIfNeeded();
  } })),
  { name: "Coffee page unopened", hash: "brew/stash/bag-2", act: async (p) => p.getByTestId("coffee-2").waitFor() },
  { name: "Coffee page ⋯ menu", hash: "brew/stash/bag-1", act: async (p) => p.locator('[data-testid="coffee-1"] .coffee-hero .menu .icon-btn').click() },
  { name: "Coffee page use coffee", hash: "brew/stash/bag-1", act: async (p) => { await p.locator('[data-testid="coffee-1"] .coffee-hero .menu .icon-btn').click(); await p.getByRole("menuitem", { name: "Use coffee…" }).click(); await p.getByTestId("use-coffee").waitFor(); }, dialog: true },
  { name: "Coffee page log brew", hash: "brew/stash/bag-1", act: async (p) => { await p.getByTestId("coffee-log").click(); await p.getByTestId("bl-sliders").waitFor(); } },
  { name: "Brew page", hash: "brew/log", act: async (p) => { await p.locator('[data-testid="brew-details-open"]').first().click(); await p.getByTestId("brew-rate").waitFor(); } },
  { name: "Brew details", hash: "brew/log", act: async (p) => { await p.locator('[data-testid="brew-details-open"]').first().click(); await p.getByTestId("brew-rate").click(); await p.getByTestId("brew-details").waitFor(); } },
  { name: "Brew details with rated scales", hash: "brew/log", act: async (p) => {
    const id = await p.evaluate(async () => (await (await fetch("/api/brews", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ doseG: 20, waterG: 320, sliders: { extraction: 3, strength: 3, clarity: 5, acidity: 2, body: 2, sweetness: 4, aroma: 4 } }),
    })).json()).id);
    // Navigate with a fresh load so the brew is in the app's local log.
    await p.goto(`${BASE}/#/brew/log/brew-${id}`);
    await p.reload();
    await p.getByTestId("brew-sliders").getByText("Aroma intensity", { exact: true }).waitFor();
  } },
  { name: "Gear", hash: "brew/gear/grinders" },
  { name: "Gear brewers", hash: "brew/gear/brewers" },
  { name: "Gear filters", hash: "brew/gear/filters", act: async (p) => {
    await p.evaluate(async () => {
      const send = (u, b) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      const lib = (await (await fetch("/api/filters")).json());
      if (!lib.length) for (const [catalogId, size] of [["cafec-abaca-plus-wedge", "102"], ["aeropress-steel", "Standard"], ["hario-v60-white", "02"]]) await send("/api/filters/from-catalog", { catalogId, size });
    });
    await p.reload();
    await p.locator('[data-testid^="filter-"]').first().waitFor();
  } },
  { name: "dialog: Filter library", hash: "brew/gear/filters", dialog: true, act: async (p) => {
    await p.getByRole("button", { name: "Add gear" }).click(); await p.getByTestId("add-new").click();
    await p.locator("[data-testid=filter-library] li").first().waitFor();
    await p.getByRole("button", { name: "All", exact: true }).click();
  } },
  ...[["add a pack", "filter-add-pack"], ["past brews", "filter-past"]].map(([what, id]) => ({ name: `dialog: Filter ${what}`, hash: "brew/gear/filters", dialog: true, act: async (p) => {
    await p.evaluate(async () => { const f = (await (await fetch("/api/filters")).json()).find((x) => x.material === "paper"); await fetch(`/api/filters/${f.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, count: 4 }) }); });
    await p.reload();
    await p.getByTestId("filter-low").first().waitFor();
    await p.locator("article", { has: p.getByTestId("filter-low") }).first().getByRole("button", { name: /^More actions/ }).click();
    await p.getByTestId(id).click();
  } })),
  { name: "dialog: Filter editor", hash: "brew/gear/filters", dialog: true, act: async (p) => {
    await p.locator("article").first().getByRole("button", { name: "Edit" }).click(); await p.locator("#fe-counting").check().catch(() => {});
  } },
  { name: "Gear accessories", hash: "brew/gear/accessories", act: async (p) => {
    await p.evaluate(async () => {
      const send = (body) => fetch("/api/gear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "other", ...body }) });
      if ((await (await fetch("/api/gear")).json()).some((g) => g.type === "other")) return;
      await send({ name: "Example Gooseneck Kettle with a long name", kind: "Kettle", brand: "Example Company", price: 165, acquiredDate: "2026-02-03", url: "https://example.com/kettle", details: "Hold at 94°C" });
      await send({ name: "Example Tamper", kind: "Tamper", price: 45 }); await send({ name: "Example Scale", kind: "Scale", retiredDate: "2026-05-01" });
    });
    await p.reload(); await p.locator('[data-testid="accessories"] [data-testid="gear-toggle"]').first().click(); } },
  { name: "dialog: Accessory editor", after: true, hash: "brew/gear/accessories", dialog: true, act: async (p) => {
    await p.locator('[data-testid="accessories"]').getByRole("button", { name: "Edit" }).first().click(); await p.locator("#go-retired").click(); await p.locator("#go-retired-on").waitFor(); } },
  { name: "dialog: Aiden editor baskets", after: true, hash: "brew/gear/brewers", dialog: true, act: async (p) => {
    await p.evaluate(async () => {
      if (!(await (await fetch("/api/gear")).json()).some((g) => g.profiles)) await fetch("/api/gear/from-catalog", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ catalogId: "fellow-aiden" }) });
    });
    await p.reload(); await p.locator("article").filter({ hasText: "Fellow Aiden" }).getByRole("button", { name: "Edit" }).click(); await p.getByTestId("ge-baskets").evaluate((e) => e.scrollIntoView()); } },
  { name: "dialog: Sync with Aiden", after: true, hash: "brew/recipes", dialog: true, act: async (p) => {
    const id = await p.evaluate(async () => {
      if (!(await (await fetch("/api/gear")).json()).some((g) => g.profiles)) await fetch("/api/gear/from-catalog", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ catalogId: "fellow-aiden" }) });
      return (await (await fetch("/api/recipes")).json())[0].id;
    });
    const at = { profileType: 0, title: "Morning Cup", ratio: 16, bloomEnabled: true, bloomRatio: 3, bloomDuration: 45, bloomTemperature: 94, ssPulsesEnabled: true, ssPulsesNumber: 2, ssPulsesInterval: 30, ssPulseTemperatures: [94, 94], batchPulsesEnabled: true, batchPulsesNumber: 2, batchPulsesInterval: 30, batchPulseTemperatures: [94, 94] };
    const one = (id, name, group, more = {}) => ({ id, name, group, profile: at, cold: null, problem: null, deviceId: "dev-1", deviceName: "Kitchen Aiden", recipe: null, twin: false, state: null, was: null, ...more });
    await p.route("**/api/aiden/account", (r) => r.fulfill({ json: { connected: true, email: "pat@example.com" } }));
    await p.route("**/api/aiden/profiles*", (r) => r.fulfill({ json: { gone: [{ id, name: "Evening Batch" }], profiles: [
      one("p1", "Morning Cup", "yours", { recipe: { id, name: "Morning Cup" }, state: "both", was: { ...at, ratio: 17, bloomDuration: 30 } }), one("p2", "Weekend Batch", "yours"),
      one("d1", "Lantern Roasters, Hillside Washed Heirloom Selection", "drops"), one("f1", "Light Roast", "fellow"), one("f2", "Odd One", "fellow", { profile: null, problem: "Ratio must be 1:14–20 in steps of 0.5." })] } }));
    await p.reload(); await p.getByRole("button", { name: "New recipe" }).first().click(); await p.getByTestId("add-aiden-sync").click();
    await p.getByTestId("aiden-group-drops").getByRole("checkbox").first().check(); } },
  { name: "dialog: Delete, also from the Aiden", after: true, hash: "brew/recipes", dialog: true, act: async (p) => {
    // A recipe as if it was sent.
    const brewerId = await p.evaluate(async () => {
      const aiden = async () => (await (await fetch("/api/gear")).json()).find((g) => g.profiles);
      if (!(await aiden())) await fetch("/api/gear/from-catalog", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ catalogId: "fellow-aiden" }) });
      return (await aiden()).id;
    });
    const profile = { profileType: 0, title: "Morning Cup", ratio: 16, bloomEnabled: true, bloomRatio: 3, bloomDuration: 45, bloomTemperature: 94, ssPulsesEnabled: true, ssPulsesNumber: 2, ssPulsesInterval: 30, ssPulseTemperatures: [94, 94], batchPulsesEnabled: true, batchPulsesNumber: 2, batchPulsesInterval: 30, batchPulseTemperatures: [94, 94] };
    let id = null;
    await p.route("**/api/aiden/account", (r) => r.fulfill({ json: { connected: true, email: "pat@example.com" } }));
    await p.route("**/api/recipes", async (r) => {
      const x = await r.fetch(), all = await x.json();
      Object.assign(all[0], { name: "Morning Cup", brewerId, method: "pourover", aidenProfile: { profile, deviceId: "dev-1", deviceName: "Kitchen Aiden", deviceProfileId: "p1" } });
      id = all[0].id;
      await r.fulfill({ response: x, json: all });
    });
    await p.reload(); const card = p.locator("[data-testid^='recipe-']").filter({ has: p.getByTestId("recipe-toggle") }).filter({ hasText: "Morning Cup" }).first();
    await card.waitFor(); await p.getByTestId(`recipe-${id}`).getByRole("button", { name: /^More actions/ }).click(); await p.getByRole("menuitem", { name: "Delete" }).dispatchEvent("click");
    await p.getByTestId("aiden-delete-sheet").getByRole("switch").waitFor(); } },
  { name: "dialog: Which one to keep", after: true, hash: "brew/recipes", dialog: true, act: async (p) => {
    // A recipe as if it was sent, then changed on the Aiden.
    const brewerId = await p.evaluate(async () => {
      const aiden = async () => (await (await fetch("/api/gear")).json()).find((g) => g.profiles);
      if (!(await aiden())) await fetch("/api/gear/from-catalog", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ catalogId: "fellow-aiden" }) });
      return (await aiden()).id;
    });
    const profile = { profileType: 0, title: "Morning Cup", ratio: 16, bloomEnabled: true, bloomRatio: 3, bloomDuration: 45, bloomTemperature: 94, ssPulsesEnabled: true, ssPulsesNumber: 2, ssPulsesInterval: 30, ssPulseTemperatures: [94, 94], batchPulsesEnabled: true, batchPulsesNumber: 2, batchPulsesInterval: 30, batchPulseTemperatures: [94, 94] };
    let id = null;
    await p.route("**/api/aiden/account", (r) => r.fulfill({ json: { connected: true, email: "pat@example.com" } }));
    await p.route("**/api/recipes", async (r) => {
      const x = await r.fetch(), all = await x.json();
      Object.assign(all[0], { name: "Morning Cup", brewerId, method: "pourover", aidenProfile: { profile, deviceId: "dev-1", deviceName: "Kitchen Aiden", deviceProfileId: "p1" } });
      id = all[0].id;
      await r.fulfill({ response: x, json: all });
    });
    await p.reload(); const card = p.locator("[data-testid^='recipe-']").filter({ has: p.getByTestId("recipe-toggle") }).filter({ hasText: "Morning Cup" }).first();
    await card.waitFor();
    await p.route("**/api/aiden/profiles*", (r) => r.fulfill({ json: { gone: [], profiles: [{ id: "p1", name: "Morning Cup", group: "yours", profile: { ...profile, ratio: 17, bloomDuration: 30 }, cold: null, problem: null, deviceId: "dev-1", deviceName: "Kitchen Aiden", recipe: { id, name: "Morning Cup" }, twin: false, state: "both", was: profile }] } }));
    await p.getByTestId(`recipe-${id}`).getByTestId("recipe-brew").click(); await p.getByTestId("aiden-keep").waitFor(); } },
  { name: "dialog: AeroPress caps", after: true, hash: "brew/gear/brewers", dialog: true, act: async (p) => {
    await p.locator("article").filter({ hasText: "AeroPress" }).first().getByRole("button", { name: "Edit" }).click(); await p.getByTestId("ge-baskets-add").click(); } },
  { name: "dialog: Brewer editor filters", hash: "brew/gear/brewers", dialog: true, act: async (p) => {
    await p.locator("article").filter({ hasText: "V60" }).first().getByRole("button", { name: "Edit" }).click(); await p.getByTestId("ge-fits-add").click();
    await p.getByTestId("ge-fits").scrollIntoViewIfNeeded();
  } },
  // Gear care on, with a task long overdue on the first grinder; later pages (Settings, the gear editor) show it too.
  ...["Gear care due", "dialog: Gear care"].map((name) => ({ name, after: name.startsWith("dialog"), hash: "brew/gear/grinders", dialog: name.startsWith("dialog"), act: async (p) => {
    await p.evaluate(async () => {
      const send = (m, u, b) => fetch(u, { method: m, headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      await send("PUT", "/api/settings", { gearCare: { enabled: true, since: null, intervals: {} } });
      await send("POST", "/api/gear/ode-gen2/care", { task: "grinder", doneAt: "2026-01-05T12:00:00.000Z" });
    });
    await p.reload();
    await p.getByTestId("care-ode-gen2-grinder").getByText("Due").waitFor();
    if (name.startsWith("dialog")) { await p.getByTestId("care-ode-gen2").getByRole("button", { name: "Care log" }).click(); await p.getByTestId("care-dialog").waitFor(); }
  } })),
  { name: "dialog: Gear editor care", hash: "brew/gear/grinders", dialog: true, act: async (p) => {
    await p.getByTestId("gear-ode-gen2").getByRole("button", { name: "Edit" }).click();
    await p.locator("#ge-care-grinder").selectOption("own");
    await p.getByRole("button", { name: "+ Add a reminder" }).click(); // no suggestions for a grinder
    await p.locator("#ge-care-add").scrollIntoViewIfNeeded();
  } },
  { name: "What should I brew (all picks)", hash: "brew/stash", act: async (p) => p.getByTestId("brew-next").getByRole("button", { name: /^Show \d/ }).click() },
  { name: "Brew Log with a brew waiting", hash: "brew/log", act: async (p) => {
    const set = (v) => p.evaluate((v) => (v ? localStorage.setItem("brewlab.brewQueue.1", v) : localStorage.removeItem("brewlab.brewQueue.1")), v);
    await set(JSON.stringify([{ opId: "audit-waiting-1", savedAt: "2026-12-01T08:00:00.000Z", refused: "Bag not found", body: { coffee: "A coffee with quite a long name for one line", doseG: 15, waterG: 250 } }]));
    await p.reload();
    await p.getByTestId("waiting-brews").waitFor();
    await set(null); // stored state only: the page keeps showing it for the audit
  } },
  { name: "Water", hash: "brew/water" },
  { name: "Stash archive", hash: "brew/stash/archive" },
  { name: "Insights", hash: "brew/insights" },
  { name: "Insights coffee", hash: "brew/insights/coffee" },
  { name: "Insights origin drill", hash: "brew/insights/coffee", dialog: true, act: async (p) => {
    // The demo's brews can be older than the default 30 days: look at all of them.
    await p.getByRole("group", { name: "Period" }).getByRole("button", { name: "All time" }).click();
    await p.getByTestId("chart-coffee-origin").getByRole("button", { name: /Open details/ }).first().click();
    await p.getByTestId("insights-drill").waitFor();
  } },
  // More roasters than a chart draws (finished bags, so the Stash stays as it was), every one shown.
  ...["Bars", "Donut"].map((kind) => ({ name: `Insights coffee, show all (${kind})`, hash: "brew/insights/coffee", act: async (p) => {
    await p.evaluate(async () => {
      if ((await (await fetch("/api/inventory")).json()).some((b) => b.name === "Audit Lot 1")) return;
      for (let i = 1; i <= 10; i++) await fetch("/api/inventory", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `Audit Lot ${i}`, roaster: `Example Roastery ${i}${i > 8 ? " with a name too long for one line on a phone" : ""}`, amountG: 250, finishedDate: "2026-12-01" }) });
    });
    await p.reload();
    await p.getByRole("combobox", { name: "Your coffee charts count" }).selectOption("all");
    await p.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name: kind }).click();
    const card = p.getByTestId("chart-coffee-roaster");
    const all = card.getByRole("button", { name: /^Show all/ });
    if (await all.count()) await all.click(); // stays on within a session
    await card.getByRole("button", { name: /^Show fewer/ }).scrollIntoViewIfNeeded();
  } })),
  { name: "Insights what you rate highest, show all", hash: "brew/insights/coffee", act: async (p) => {
    // Thirteen rated origins and two recipes, so the card has both pickers and Show all.
    await p.evaluate(async () => {
      const send = async (u, b) => (await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
      if ((await (await fetch("/api/inventory")).json()).some((b) => b.name === "Audit Origin 1")) return;
      const recipe = await send("/api/recipes", { name: "Audit recipe with quite a long name for a picker", brewerId: "aeropress", method: "aeropress", doseG: 15, waterG: 250, steps: [] });
      for (let i = 1; i <= 14; i++) {
        const bag = await send("/api/inventory", { name: `Audit Origin ${i}`, origin: `Example Origin ${i}`, amountG: 250, finishedDate: "2026-12-01" });
        await send("/api/brews", { recipeId: i % 2 ? recipe.id : 1001, inventoryId: bag.id, doseG: 15, waterG: 250, rating: 4 });
      }
    });
    await p.reload();
    const card = p.getByTestId("chart-best");
    const all = card.getByRole("button", { name: /^Show all/ });
    await card.getByTestId("best-recipe").waitFor();
    if (await all.count()) await all.click();
    await card.scrollIntoViewIfNeeded();
  } },
  { name: "Insights setup", hash: "brew/insights/setup" },
  { name: "Insights taste", hash: "brew/insights/taste" },
  { name: "Insights brewing", hash: "brew/insights/brewing" },
  { name: "Insights cups list", hash: "brew/insights/taste", act: async (p) => { const c = p.getByTestId("taste-compass"); if (!(await c.count())) return; await c.scrollIntoViewIfNeeded(); const h = c.locator("rect.hit[role=button]").first(); if (await h.count()) { await h.click(); await p.getByTestId("taste-drill").waitFor(); } } },
  ...["overview", "taste", "brewing"].map((t) => ({ name: `Insights ${t} (all time, tables)`, hash: `brew/insights/${t}`, act: async (p) => {
    await p.getByRole("button", { name: "All time" }).click();
    // Each click renames its button to "Chart", so click them all at once.
    await p.$$eval(".insight-card .insight-actions button", (bs) => bs.filter((b) => b.textContent === "Table").forEach((b) => b.click()));
  } })),
  { name: "Discover board", hash: "discover/board" },
  { name: "Past editions", hash: "discover/archive" },
  { name: "Tasting log", hash: "discover/tastings" },
  { name: "Avoid list", hash: "discover/avoid" },
  { name: "dialog: Log a coffee", hash: "discover/tastings", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Log a coffee" }).click(); await p.getByTestId("tasting-form").waitFor(); } },
  { name: "dialog: Add to avoid list", hash: "discover/avoid", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Add to avoid list" }).click(); await p.getByTestId("avoid-form").waitFor(); } },
  { name: "Refresh", hash: "discover/refresh" },
  { name: "dialog: Add candidate", hash: "discover/refresh", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Add candidate" }).click(); await p.getByTestId("candidate-form").waitFor(); } },
  { name: "Your taste", hash: "discover/taste" },
  { name: "Your taste (tags on, long own tag)", hash: "discover/taste", act: async (p) => {
    await p.locator('[data-testid="pref-notes-prefer"]').getByRole("button", { name: "Berries", exact: true }).click();
    await p.fill("#pref-roasters-prefer", "A rather long roaster name for wrapping, Coffee Co.");
    await p.press("#pref-roasters-prefer", "Enter");
  } },
  { name: "Your taste (research prompt open)", hash: "discover/taste", act: async (p) => p.getByRole("button", { name: /Show what the weekly research is told/ }).click() },
  { name: "More", hash: "more" },
  { name: "Settings", hash: "more/settings" },
  ...["units", "adjust", "timer", "advice", "stash", "caffeine", "care"].map((g) => ({ name: `Settings · Brewing ${g}`, hash: `more/settings/brewing-${g}` })),
  // One card is open at a time: the first, the middle one and the last.
  ...[0, 0.5, 1].map((at) => ({ name: `Gear open (${["first", "middle", "last"][at * 2]})`, hash: "brew/gear", act: async (p) => { const l = await p.getByTestId("gear-toggle").all(); await l[Math.round(at * (l.length - 1))].click(); } })),
  { name: "Settings · Discover & AI", hash: "more/settings/discover" },
  { name: "Settings · Notifications", hash: "more/settings/notifications", act: async (p) => p.getByTestId("notify-email").waitFor() },
  { name: "Settings · Household", hash: "more/settings/household" },
  { name: "Settings · Your data", hash: "more/settings/data" },
  { name: "Settings · App", hash: "more/settings/app" },
  { name: "dialog: Brew setup", hash: "brew/recipes", dialog: true, act: async (p) => p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click() },
  { name: "dialog: Brew setup, two filters", hash: "brew/recipes", dialog: true, act: async (p) => {
    const id = await p.evaluate(async () => {
      const call = async (m, u, b) => (await fetch(u, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) })).json();
      const all = await call("GET", "/api/recipes"), have = all.find((r) => r.name === "Example shot"); if (have) return have.id;
      const { id: _id, ...r } = all.find((x) => x.id === 1001);
      const add = (catalogId, size) => call("POST", "/api/filters/from-catalog", { catalogId, size });
      const a = await add("normcore-espresso-paper", "58 mm"), b = await add("normcore-puck-screen", "58.5 mm");
      return (await call("POST", "/api/recipes", { ...r, name: "Example shot", method: "espresso", filters: [{ id: a.id, n: 1, place: "bottom" }, { id: b.id, n: 1, place: "top" }] })).id;
    });
    await p.reload();
    await p.locator(`[data-testid="recipe-${id}"] [data-testid="recipe-brew"]`).click(); await p.locator("#sd-filter-2").waitFor();
  } },
  { name: "dialog: Brew setup, a latte", hash: "brew/recipes", dialog: true, act: async (p) => {
    const id = await p.evaluate(async () => {
      const have = (await (await fetch("/api/recipes")).json()).find((r) => r.name === "Audit Latte");
      return have?.id ?? (await (await fetch("/api/recipes", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Audit Latte", brewerId: "aeropress", method: "espresso", doseG: 18, waterG: 36, steps: [], drink: "Latte", milkType: "Oat" }) })).json()).id;
    });
    await p.reload();
    await p.locator(`[data-testid="recipe-${id}"] [data-testid="recipe-brew"]`).click();
    await p.locator("#sd-milk-type").scrollIntoViewIfNeeded();
  } },
  { name: "dialog: Timer", hash: "brew/recipes", dialog: true, act: async (p) => { await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click(); await p.getByRole("button", { name: "Ready to brew" }).click(); await p.waitForTimeout(300); } },
  { name: "dialog: Timer running", hash: "brew/recipes", dialog: true, act: async (p) => { await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click(); await p.getByRole("button", { name: "Ready to brew" }).click(); await p.getByRole("button", { name: "Start timer" }).click(); await p.waitForTimeout(300); } },
  { name: "dialog: Save to Brew Log", hash: "brew/recipes", dialog: true, act: async (p) => { await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click(); await p.getByRole("button", { name: "Ready to brew" }).click(); await p.getByRole("button", { name: "Start timer" }).click(); await p.getByRole("button", { name: "Finish" }).click(); } },
  // "For next time" (brew improvement suggestions, rules of thumb): after a sour, fast brew, then Brew setup's banner.
  { name: "dialog: For next time", hash: "brew/recipes", dialog: true, act: async (p) => {
    await p.evaluate(() => fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: false } }) }));
    await p.reload();
    await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click(); await p.getByRole("button", { name: "Ready to brew" }).click(); await p.getByRole("button", { name: "Start timer" }).click(); await p.getByRole("button", { name: "Finish" }).click();
    await p.getByRole("radio", { name: "3 stars", exact: true }).click();
    await p.fill("#lg-taste", "sour"); await p.press("#lg-taste", "Enter");
    await p.fill("#lg-process", "fast drawdown"); await p.press("#lg-process", "Enter");
    await p.getByRole("button", { name: "Save brew" }).click();
    await p.locator('[data-testid="advice-card"]').waitFor();
  } },
  { name: "dialog: Brew setup (last time's suggestion)", hash: "brew/recipes", dialog: true, act: async (p) => {
    // "For next time" above makes the suggestion; run on its own (PAGE_ONLY), this makes one.
    if (await p.evaluate(async () => {
      const call = (method, url, body) => fetch(`/api/${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
      if (await call("GET", "recipes/1001/suggestion")) return false;
      const r = (await call("GET", "recipes")).find((x) => x.id === 1001);
      await call("PUT", "settings", { brewAdvice: { enabled: true, when: "off", belowRating: 4, useAi: false } });
      const b = await call("POST", "brews", { recipeId: r.id, brewerId: r.brewerId, grinderId: r.grinderId, grindSetting: r.grindSetting, doseG: r.doseG, waterG: r.waterG, tempC: r.tempC, steps: r.steps, rating: 3, tasteTags: ["sour"], processTags: ["fast drawdown"] });
      await call("POST", `brews/${b.id}/suggestion`, {});
      return true;
    })) await p.reload();
    await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click();
    await p.locator('[data-testid="next-time"]').waitFor();
  } },
  { name: "Ratio calculator", hash: "brew/ratio" },
  { name: "dialog: Recipe editor", hash: "brew/recipes", dialog: true, act: async (p) => { await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-toggle"]').click(); await p.locator('[data-testid="recipe-1001"]').getByRole("button", { name: "Edit" }).click(); } },
  { name: "dialog: Recommend a brew", hash: "brew/stash", dialog: true, beforeLoad: async (p) => p.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, using: "household", researchSupported: false } })), act: async (p) => { await p.getByRole("button", { name: /^More actions for/ }).first().click(); await p.getByRole("menuitem", { name: "Recommend a brew…" }).click(); await p.getByTestId("recommend-brew-form").waitFor(); } },
  { name: "dialog: Brewlab assistant", hash: "more", dialog: true, beforeLoad: async (p) => p.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, using: "household", researchSupported: false } })), act: async (p) => { await p.getByRole("button", { name: /Brewlab assistant/ }).click(); await p.getByTestId("assistant").waitFor(); } },
  { name: "dialog: Duplicate brew", hash: "brew/log", dialog: true, act: async (p) => { await p.locator('[data-testid^="brew-"] .menu button').first().click(); await p.getByTestId("duplicate").click(); await p.locator(".fullscreen").waitFor(); } },
  { name: "dialog: Edit brewer (baskets)", hash: "brew/gear/brewers", dialog: true, act: async (p) => {
    const m = await p.evaluate(async () => { const has = (await (await fetch("/api/gear")).json()).find((g) => g.baskets?.some((b) => b.grams)); return has ?? (await fetch("/api/gear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "brewer", name: "Audit espresso machine", defaultMethod: "espresso", filterFits: [{ fit: "espresso-54" }, { fit: "espresso-58" }], baskets: [{ name: "Single", grams: 9 }, { name: "Precision basket with a long name", grams: 18.5, fits: ["espresso-58"] }] }) })).json(); });
    await p.reload(); await p.getByTestId(`gear-${m.id}`).getByRole("button", { name: "Edit" }).click(); await p.getByTestId("ge-baskets").waitFor(); } },
  // Caffeine and a use between the brews; added once, then the use's editor.
  ...["Brew Log with caffeine and a use", "dialog: Edit use"].map((name) => ({ name, hash: "brew/log", dialog: name.startsWith("dialog"), act: async (p) => {
    await p.evaluate(async () => { const send = (u, b) => fetch(`/api${u}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      if ((await (await fetch("/api/coffee-uses")).json()).length) return;
      await send("/caffeine-drinks", { name: "Large iced latte with an extra shot from the café", mg: 225, drankAt: new Date(Date.now() - 3600000).toISOString() });
      await send(`/inventory/${(await (await fetch("/api/inventory")).json()).find((b) => b.status !== "finished" && b.remainingG > 5).id}/use`, { grams: 2.5 }); });
    await p.reload(); const use = p.locator('[data-testid^="use-"]').first(); await use.waitFor();
    if (name.startsWith("dialog")) { await use.locator(".brew-open").click(); await p.getByTestId("edit-use").waitFor(); } else await use.scrollIntoViewIfNeeded();
  } })),
  { name: "dialog: Use coffee", hash: "brew/log", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-use").click(); await p.getByTestId("use-coffee").waitFor(); } },
  { name: "dialog: Add caffeine", hash: "brew/log", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-caffeine").click(); await p.getByTestId("caffeine-drink").waitFor(); } },
  { name: "dialog: Log a brew (puck prep)", hash: "brew/log", dialog: true, act: async (p) => {
    const m = await p.evaluate(async () => { const all = await (await fetch("/api/gear")).json(), add = async (g) => all.find((x) => x.name === g.name) ?? (await fetch("/api/gear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(g) })).json();
      await add({ type: "other", kind: "WDT tool", name: "Audit WDT tool with a long name" }); await add({ type: "other", kind: "Tamper", name: "Audit tamper" }); return add({ type: "brewer", name: "Audit puck machine", defaultMethod: "espresso" }); });
    await p.reload(); await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click(); await p.locator("#bl-brewer").selectOption(m.id); const g = p.getByTestId("bl-prep"), add = p.getByTestId("bl-prep-add"), last = g.locator(".prep-what").last();
    for (const w of ["WDT", "Tamp"]) { await add.click(); await last.selectOption(w); await g.getByLabel(`Gear for ${w}`).selectOption({ index: 1 }); } await add.click(); await last.selectOption({ label: "Custom…" }); await last.fill("Tap on the counter"); } },
  { name: "dialog: Brew setup (puck prep)", hash: "brew/recipes", dialog: true, act: async (p) => {
    await p.evaluate(async () => { const post = async (u, b) => (await fetch(`/api${u}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json(), all = await (await fetch("/api/recipes")).json();
      if (all.some((r) => r.name === "Audit shot")) return; const m = await post("/gear", { type: "brewer", name: "Audit prep machine", defaultMethod: "espresso" });
      await post("/recipes", { name: "Audit shot", brewerId: m.id, method: "espresso", doseG: 18, waterG: 36, tempC: 93, steps: [], notes: "", puckPrep: [{ step: "WDT", id: null, name: "Audit WDT tool with a long name" }, { step: "Tamp", id: null, name: "Audit tamper" }] }); });
    await p.reload(); await p.locator(".card").filter({ hasText: "Audit shot" }).first().getByTestId("recipe-brew").first().click(); await p.getByTestId("sd-prep").scrollIntoViewIfNeeded(); } },
  { name: "dialog: Log a brew (accessories)", hash: "brew/log", dialog: true, act: async (p) => {
    await p.evaluate(async () => { const all = await (await fetch("/api/gear")).json(); for (const [kind, name] of [["Kettle", "Audit gooseneck kettle with a long name"], ["Scale", "Audit scale"], ["Server", "Audit server"]]) if (!all.some((x) => x.name === name)) await fetch("/api/gear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "other", kind, name }) }); });
    await p.reload(); await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click(); const g = p.getByTestId("bl-accessories"), add = p.getByTestId("bl-accessories-add");
    for (const w of ["Audit gooseneck kettle with a long name", "Audit scale"]) { await add.click(); await g.locator("select").last().selectOption({ label: w }); } await add.scrollIntoViewIfNeeded(); } },
  { name: "dialog: Log a brew (basket too small)", hash: "brew/log", dialog: true, act: async (p) => {
    const m = await p.evaluate(async () => { const has = (await (await fetch("/api/gear")).json()).find((g) => g.baskets?.some((b) => b.grams)); return has ?? (await fetch("/api/gear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "brewer", name: "Audit espresso machine", defaultMethod: "espresso", filterFits: [{ fit: "espresso-54" }, { fit: "espresso-58" }], baskets: [{ name: "Single", grams: 9 }, { name: "Precision basket with a long name", grams: 18.5, fits: ["espresso-58"] }] }) })).json(); });
    await p.reload(); await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click(); await p.locator("#bl-brewer").selectOption(m.id); await p.locator("#bl-basket").selectOption(m.baskets[0].id); await p.locator("#bl-dose").fill("18"); await p.getByTestId("basket-note").waitFor(); } },
  { name: "dialog: Edit filter (packs)", hash: "brew/gear/filters", dialog: true, act: async (p) => {
    const id = await p.evaluate(async () => { const all = await (await fetch("/api/filters")).json(), f = all.find((x) => x.packs.length) ?? all[0]; if (!f.packs.length) for (const [price, date] of [[9.5, "2026-08-04"], [1110.25, "2026-11-20"]]) await fetch(`/api/filters/${f.id}/stock`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ price, date }) }); return f.id; });
    await p.reload(); await p.getByTestId(`filter-${id}`).getByRole("button", { name: "Edit" }).click(); await p.getByTestId("fe-packs").waitFor(); } },
  { name: "dialog: Brewlab assistant (photos)", hash: "more", dialog: true, beforeLoad: async (p) => { await p.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, using: "household", researchSupported: true } })); await p.route("**/api/assistant", (r) => r.fulfill({ json: { answer: "Your latest pour is more even than the one before.",
      brews: [], recipes: [], bags: [], waters: [], gear: [], actions: [], warnings: [], sources: [], lookups: ["3 brew photos"], photos: [1, 2, 3].map((n) => ({ photo: AUDIT_PHOTO, brewId: n })) } })); }, act: async (p) => { await p.getByRole("button", { name: /Brewlab assistant/ }).click(); await p.getByTestId("assistant").waitFor();
      const photo = (n) => ({ name: `${n}.png`, mimeType: "image/png", buffer: Buffer.from(AUDIT_PHOTO.split(",")[1], "base64") }), add = async (n) => { await p.getByTestId("assistant-photo-input").setInputFiles(Array.from({ length: n }, (_, i) => photo(i))); await p.getByTestId("assistant-attached").getByRole("listitem").nth(n - 1).waitFor(); };
      await add(2); await p.locator("#assistant-message").fill("Is my latte art getting better?"); await p.getByRole("button", { name: "Send", exact: true }).click(); await p.getByTestId("assistant-viewed").waitFor(); await add(4); } },
  { name: "dialog: Brewlab assistant (reply)", hash: "more", dialog: true, beforeLoad: async (p) => { await p.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, using: "household", researchSupported: true } })); await p.route("**/api/assistant", (r) => r.fulfill({ json: { answer: "Your three best-rated brews of this coffee were all around 1:16 at 93 °C, a little finer than your usual setting.\n- Try 15 g to 240 g\n- Grind one step finer", sources: [{ title: "A very long roaster product page title that needs to wrap on a narrow phone screen", url: "https://roaster.example/products/a-very-long-product-handle-that-keeps-going-and-going" }], warnings: ["The grinder it named isn't in your gear, so pick one and a grind setting in the editor."], lookups: ["your brews", "bag: A coffee with a fairly long name from a roaster", "brew stats", "grind conversion"], recipes: [], gear: [], waters: [],
      filters: [{ editId: null, libraryId: null, name: "A coffee filter with a rather long product name", brand: null, material: "paper", color: "white", size: null, shape: null, packSize: null, notes: null, warnings: ["Its shape isn't one Brewlab knows, so pick one in the editor."] }],
      brews: [1, 2].map((n) => ({ editId: null, coffee: `A coffee with a fairly long name from a roaster ${n}`, inventoryId: null, recipeId: null, brewedOn: null, brewerId: null, grinderId: null, doseG: 15, waterG: 250, tempC: null, grindSetting: null, rating: null, tasteTags: [], processTags: [], notes: null, totalTimeSec: null })),
      // A change (its summary shows under the button) with a note of its own, and a long new roaster name.
      bags: [{ editId: 1, name: null, roaster: "A roaster with a rather long name that needs to wrap", origin: null, processMethod: null, roastLevel: null, roastDate: null, purchaseDate: null, tastingNotes: [], amountG: null, price: 21, url: null, notes: null,
        warnings: ["The roast date wasn't a valid past day, so it was left empty."] }],
      actions: [{ type: "use_coffee", bagId: 1, grams: 15 }, { type: "finish_bag", bagId: 1, grams: null }] } })); }, act: async (p) => { await p.getByRole("button", { name: /Brewlab assistant/ }).click(); await p.getByTestId("assistant").waitFor(); await p.locator("#assistant-message").fill("How have my brews of this coffee gone?"); await p.getByRole("button", { name: "Send", exact: true }).click(); await p.getByTestId("assistant-lookups").waitFor(); } },
  { name: "dialog: Add a bag", hash: "brew/stash", dialog: true, act: async (p) => p.getByRole("button", { name: "Add a bag" }).click().then(() => p.getByTestId("add-new").click()) },
  { name: "dialog: Edit bag", hash: "brew/stash", dialog: true, act: async (p) => { await p.locator('[data-testid="bag-1"] .menu .icon-btn').click(); await p.getByRole("menuitem", { name: "Edit" }).click(); await p.locator("#bf-left").waitFor(); } },
  { name: "dialog: Edit bag (a blend)", hash: "brew/stash", dialog: true, act: async (p) => { await p.locator('[data-testid="bag-2"] .menu .icon-btn').click(); await p.getByRole("menuitem", { name: "Edit" }).click(); await p.locator("#bf-left").waitFor(); if (await p.getByTestId("bf-make-blend").count()) await p.getByTestId("bf-make-blend").click(); await p.getByTestId("bf-blend-summary").waitFor(); await p.locator("#bf-c0-elevationLow").fill("1950"); await p.locator("#bf-c0-elevationHigh").fill("2100"); } },
  { name: "dialog: Export items", hash: "more/settings/data", dialog: true, act: async (p) => { await p.getByTestId("items-export").click(); await p.getByTestId("items-export-sheet").waitFor(); } },
  { name: "dialog: Import items", hash: "more/settings/data", dialog: true, act: async (p) => {
    const file = { format: "brewlab-items", version: 1, app: "audit", gear: [], waters: [], bags: [{ id: 1, name: "Audit Example Lot With A Long Name", roaster: "Example Roasters" }], recipes: [{ id: 2, name: "Audit Example Recipe", brewerName: "Example Dripper", doseG: 15, waterG: 250, steps: [] }] };
    await p.getByTestId("items-file").setInputFiles({ name: "items.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
    await p.getByTestId("items-import-sheet").waitFor(); } },
  { name: "dialog: Duplicate bag", hash: "brew/stash", dialog: true, act: async (p) => { await p.locator('[data-testid="bag-1"] .menu .icon-btn').click(); await p.getByRole("menuitem", { name: "Duplicate" }).click(); await p.getByRole("heading", { name: "Duplicate bag" }).waitFor(); } },
  { name: "dialog: Freeze bag", hash: "brew/stash", dialog: true, act: async (p) => { await p.locator('[data-testid="bag-1"]').getByRole("button", { name: /^More actions for/ }).click(); await p.getByRole("menuitem", { name: "Freeze…" }).click(); await p.getByTestId("storage-dialog").waitFor(); } },
  { name: "dialog: Storage history", hash: "brew/stash", dialog: true, act: async (p) => { await p.locator('[data-testid="bag-1"] .menu .icon-btn').click(); await p.getByRole("menuitem", { name: "Storage history" }).click(); await p.getByTestId("storage-dialog").waitFor(); } },
  { name: "dialog: Storage history (new period)", hash: "brew/stash", dialog: true, act: async (p) => { await p.locator('[data-testid="bag-1"] .menu .icon-btn').click(); await p.getByRole("menuitem", { name: "Storage history" }).click(); await p.getByTestId("storage-dialog").getByRole("button", { name: "+ Add a freeze period" }).click(); await p.locator("#history-to").waitFor(); } },
  { name: "dialog: Finish bag", hash: "brew/stash", dialog: true, act: async (p) => { await p.getByTestId("bag-1").getByRole("button", { name: /^More actions for/ }).click(); await p.getByRole("menuitem", { name: "Mark finished" }).click(); } },
  { name: "dialog: Brew log form", hash: "brew/log", dialog: true, act: async (p) => { const entry = p.getByTestId("brew-1"); await entry.getByRole("button", { name: "More actions for this entry" }).click(); await entry.getByTestId("edit-brew").click(); } },
  { name: "dialog: Filter brews", hash: "brew/log", dialog: true, act: async (p) => { await p.getByRole("button", { name: /^Filters/ }).click(); await p.getByTestId("filter-sheet").waitFor(); await p.getByTestId("filter-sheet").locator("button.chip").first().click(); } },
  { name: "Brew log (caffeine only)", hash: "brew/log", act: async (p) => { await p.getByRole("button", { name: /^Filters/ }).click(); await p.getByTestId("filter-sheet").getByRole("button", { name: /^Caffeine, / }).click(); await p.getByTestId("filter-show").click(); await p.getByTestId("extra-stats").waitFor(); } },
  { name: "Brew log (filtered)", hash: "brew/log", act: async (p) => { await p.getByRole("button", { name: /^Filters/ }).click(); await p.getByTestId("filter-sheet").locator("button.chip").first().click(); await p.getByTestId("filter-show").click(); await p.getByTestId("active-filters").waitFor(); } },
  { name: "dialog: Filter your stash", hash: "brew/stash", dialog: true, act: async (p) => { await p.getByRole("button", { name: /^Filters/ }).click(); await p.getByTestId("filter-sheet").waitFor(); } },
  { name: "Stash (filtered)", hash: "brew/stash", act: async (p) => { await p.getByRole("button", { name: /^Filters/ }).click(); await p.getByTestId("filter-sheet").locator("button.chip").first().click(); await p.getByTestId("filter-show").click(); await p.getByTestId("active-filters").waitFor(); } },
  { name: "dialog: Gear editor", hash: "brew/gear/grinders", dialog: true, act: async (p) => p.locator('[data-testid="gear-ode-gen2"]').getByRole("button", { name: "Edit" }).click() },
  // First-run setup (re-run from Settings on the seeded data; finished again afterwards).
  ...[
    "Welcome", "Brewers", "Grinders", "Filters", "Preferences", "Starter recipes", "Discover",
  ].map((n) => ({
    name: `setup: ${n}`, hash: "brew/recipes", setup: true,
    act: async (p) => {
      await setupStep(p, n);
      await p.waitForFunction((want) => document.querySelector('[data-testid="setup"]')?.getAttribute("data-step") === want, n);
      await p.waitForLoadState("networkidle");
    },
  })),
  { name: "setup: custom grinder + calibration", hash: "brew/recipes", setup: true, act: async (p) => {
    await setupStep(p, "Grinders");
    await p.getByRole("button", { name: /add your own grinder/i }).click();
    await p.fill("#cg-v60", "25");
    await p.locator('[data-testid="calibration"]').waitFor();
  } },
  { name: "dialog: Suggest to the library", hash: "brew/gear/grinders", dialog: true, act: async (p) => { await p.locator('[data-testid="gear-ode-gen2"]').getByRole("button", { name: "Edit" }).click(); await p.locator('[data-testid="suggest-open"]').click(); await p.locator('[data-testid="suggest-json"]').waitFor(); } },
  { name: "dialog: Gear library", hash: "brew/gear/grinders", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Add gear" }).click().then(() => p.getByTestId("add-new").click()); await p.locator('[data-testid="gear-library"] li').first().waitFor(); } },
  { name: "dialog: Water library", hash: "brew/water", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Add water" }).click().then(() => p.getByTestId("add-new").click()); await p.locator('[data-testid^="water-lib-"]').first().waitFor(); } },
  { name: "dialog: Water editor", hash: "brew/water", dialog: true, act: async (p) => { await p.locator('[data-testid="water-1"]').getByRole("button", { name: "Edit" }).click(); await p.locator('[data-testid="water-form"]').waitFor(); await p.getByRole("button", { name: "+ Add an additive" }).click(); await p.selectOption("#wr-add-4", "__custom"); await p.selectOption("#wr-base", "tap"); } },
  // Every other dialog, so none goes unmeasured (tests/style.test.mjs lists which page here opens which dialog).
  { name: "dialog: Choose a recipe", hash: "brew/stash", dialog: true, act: async (p) => { await p.getByTestId("bag-1").getByRole("button", { name: "Brew", exact: true }).click(); await p.locator(".bag-recipe-option").first().waitFor(); } },
  { name: "dialog: Usage history", hash: "brew/stash", dialog: true, act: async (p) => { await p.evaluate(() => fetch("/api/inventory/1/use", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grams: 5, opId: "layout-audit-usage-history" }) }));
    await p.reload(); await p.getByTestId("bag-1").getByRole("button", { name: /^More actions for/ }).click(); await p.getByTestId("usage-history").click(); await p.getByTestId("usage-dialog").waitFor(); } },
  { name: "dialog: Usage history (edit)", hash: "brew/stash", dialog: true, act: async (p) => { await p.evaluate(() => fetch("/api/inventory/1/use", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grams: 5, opId: "layout-audit-usage-history" }) }));
    await p.reload(); await p.getByTestId("bag-1").getByRole("button", { name: /^More actions for/ }).click(); await p.getByTestId("usage-history").click(); await p.getByTestId("usage-dialog").waitFor(); await p.getByTestId("usage-dialog").getByRole("button", { name: /^Edit the use/ }).first().click(); await p.locator("#eu-when").waitFor(); } },
  { name: "dialog: Caffeine estimates", hash: "more/settings/brewing-caffeine", dialog: true, act: async (p) => { await p.locator(".caffeine-info").first().click(); await p.getByRole("dialog").waitFor(); } },
  { name: "dialog: Brew setup, a step", hash: "brew/recipes", dialog: true, act: async (p) => { await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click(); await p.getByTestId("step-edit-0").click(); await p.getByRole("dialog").nth(1).waitFor(); } },
  { name: "dialog: Recipe library", hash: "brew/recipes", dialog: true, act: async (p) => { await p.getByRole("button", { name: "New recipe" }).click(); await p.getByTestId("add-library").click(); await p.getByRole("dialog").waitFor(); } },
  { name: "dialog: New recipe", hash: "brew/recipes", dialog: true, act: async (p) => { await p.getByRole("button", { name: "New recipe" }).click(); await p.getByTestId("add-new").click(); await p.getByRole("dialog").waitFor(); } },
  { name: "dialog: New water", hash: "brew/water", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Add water" }).click(); await p.getByTestId("add-blank").click(); await p.getByTestId("water-form").waitFor(); } },
  { name: "dialog: Log a brew", hash: "brew/log", dialog: true, act: async (p) => { await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click(); await p.getByRole("dialog").waitFor(); } },
  ...["grinders", "brewers", "filters", "accessories"].map((t) => ({ name: `dialog: New gear (${t})`, hash: `brew/gear/${t}`, dialog: true, act: async (p) => {
    await p.getByRole("button", { name: "Add gear" }).first().click(); await p.getByTestId("add-blank").click(); await p.getByRole("dialog").waitFor(); } })),
  { name: "dialog: Resume brew, grinder gone", hash: "brew/recipes", dialog: true, beforeLoad: (p) => p.addInitScript(() => localStorage.setItem("brewlab.activeBrew", JSON.stringify({ startAt: Date.now(), phase: "timer", grindUnitVersion: 1, grinderId: "gone", plan: { grindSetting: 5, grinderId: "gone" } }))),
    act: (p) => p.getByRole("dialog", { name: "Resume brew" }).waitFor() },
  { name: "dialog: Brew photo", hash: "brew/log", dialog: true, act: async (p) => { await addBrewPhoto(p); await p.reload(); await p.getByTestId("brew-details-open").filter({ hasText: "Audit Latte" }).first().click(); await p.getByRole("button", { name: "Open brew photo 1" }).click(); await p.getByTestId("brew-photo-large").waitFor(); } },
];

/** First-run setup's screens by name: which ones there are depends on the gear (Filters). */
async function setupStep(p, want) {
  const at = () => p.getByTestId("setup").getAttribute("data-step");
  for (let i = 0; i < 8 && await at() !== want; i++) {
    const was = await at();
    await (was === "Welcome" ? p.getByRole("button", { name: "Start" }) : p.locator(".setup-nav").getByRole("button").first()).click();
    await p.waitForFunction((x) => document.querySelector('[data-testid="setup"]')?.getAttribute("data-step") !== x, was);
  }
}

function auditInPage({ isDialog, deviceW, deviceH }) {
  // Measure against the DEVICE size: on mobile browsers a too-wide element silently grows the
  // layout viewport (the page zooms out) instead of scrolling, so innerWidth can't be trusted.
  const vw = deviceW, vh = deviceH;
  const issues = [];
  if (window.innerWidth > deviceW + 1) issues.push(`layout viewport grew to ${window.innerWidth}px on a ${deviceW}px screen (page would zoom out)`);
  const desc = (el) => {
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    const txt = (el.innerText || el.value || el.getAttribute?.("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 30);
    return `<${el.tagName.toLowerCase()}${id}${cls}>${txt ? ` "${txt}"` : ""}`;
  };
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const clipped = (el) => {
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (["auto", "scroll", "hidden", "clip"].includes(s.overflowX) && a !== document.body && a !== document.documentElement) return a;
    }
    return null;
  };
  const scope = isDialog ? document.querySelector('[role="dialog"]') : document.body;
  // 00. an on/off switch keeps its own size, whatever row it's in
  for (const el of scope.querySelectorAll("input.switch")) {
    const r = el.getBoundingClientRect(), small = el.classList.contains("small");
    if (r.height && (Math.abs(r.width - (small ? 40 : 51)) > 1 || Math.abs(r.height - (small ? 24 : 31)) > 1)) issues.push(`on/off switch stretched to ${Math.round(r.width)}×${Math.round(r.height)} (${el.id || el.getAttribute("aria-label") || "no name"})`);
  }
  // 0. a segmented switch that hides part of a button (its overflow is clipped, so the checks below miss it)
  for (const seg of document.querySelectorAll(".seg")) {
    const s = seg.getBoundingClientRect();
    if (!s.width) continue;
    for (const btn of seg.querySelectorAll("button")) {
      const r = btn.getBoundingClientRect();
      if (r.width && (r.right > s.right + 1 || r.left < s.left - 1)) issues.push(`switch button cut off (${Math.round(r.left)}..${Math.round(r.right)} in ${Math.round(s.left)}..${Math.round(s.right)}): "${btn.textContent.trim()}"`);
    }
  }
  // 1. horizontal page overflow
  const sw = document.documentElement.scrollWidth;
  // Corners. A card on the page has the card corner; a box in a card's corner sits as far from the side as from the top or bottom,
  // and its own corner follows the card's (card corner less that distance).
  const filled = (el) => { const c = getComputedStyle(el); return !/^(transparent|rgba\(.*, 0\))$/.test(c.backgroundColor) && c.visibility !== "hidden"; };
  const probe = document.createElement("i"); probe.style.cssText = "position:absolute;background:var(--surface);border-radius:var(--card-radius)"; document.body.append(probe);
  const surface = getComputedStyle(probe).backgroundColor, cardR = parseFloat(getComputedStyle(probe).borderTopLeftRadius); probe.remove();
  const seen = new Set(), corner = (msg, el) => { const k = `${msg.split(":")[0]} ${el.className}`; if (!seen.has(k)) { seen.add(k); issues.push(`${msg}: ${desc(el)}`); } };
  // Insights: a hidden card never leaves a hole beside another one.
  for (const grid of document.querySelectorAll(".insights-grid")) {
    const g = grid.getBoundingClientRect(), rows = new Map(); if (!g.width) continue;
    for (const c of grid.children) { const b = c.getBoundingClientRect(); if (b.width) rows.set(Math.round(b.top), Math.max(rows.get(Math.round(b.top)) ?? 0, b.right)); }
    for (const right of rows.values()) if (g.right - right > 4) corner(`${Math.round(g.right - right)}px hole beside the last card of a row`, grid);
  }
  for (const card of scope.querySelectorAll("*")) {
    const c = card.getBoundingClientRect(), R = parseFloat(getComputedStyle(card).borderTopLeftRadius);
    if (c.height < 44 || c.width < 120 || !R || !filled(card)) continue;
    if (getComputedStyle(card).backgroundColor === surface && c.height >= 60 && R < 900 && Math.abs(R - cardR) > .5 && !card.matches("button, a, input")) corner(`card with a ${R}px corner, not ${cardR}px`, card);
    if (Math.abs(R - cardR) > .5) continue;
    // The space above the first thing in a card and below the last (rows that bring their own padding add it to the card's).
    let top = Infinity, bottom = -Infinity;
    for (const el of card.querySelectorAll("*")) {
      const b = el.getBoundingClientRect(); if (!b.width || !b.height || !visible(el)) continue;
      const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
      const own = el.matches("svg, img, input, select, textarea, canvas, video") || filled(el) ? [b] : text.map((n) => { const g = document.createRange(); g.selectNodeContents(n); return g.getBoundingClientRect(); });
      for (const x of own) if (x.height) { top = Math.min(top, x.top); bottom = Math.max(bottom, x.bottom); }
    }
    if (Number.isFinite(top) && !card.matches("button, .num-tile")) {
      if (top - c.top > 30) corner(`${Math.round(top - c.top)}px of empty space at a card's top`, card);
      // Cards side by side are stretched to the same height.
      const beside = [...(card.parentElement?.children ?? [])].some((x) => x !== card && x.getBoundingClientRect().height && Math.abs(x.getBoundingClientRect().top - c.top) < 2);
      if (!beside && c.bottom - bottom > 30) corner(`${Math.round(c.bottom - bottom)}px of empty space at a card's bottom`, card);
    }
    for (const box of card.querySelectorAll("*")) {
      const b = box.getBoundingClientRect();
      if (b.height < 28 || b.width < 60 || !filled(box) || box.matches(".switch, td, th") || getComputedStyle(box).position === "absolute") continue;
      let up = box.parentElement; while (up !== card && !filled(up)) up = up.parentElement;
      if (up !== card) continue;
      const r = Math.min(parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0, b.height / 2);
      const side = Math.min(c.right - b.right, b.left - c.left), end = Math.min(b.top - c.top, c.bottom - b.bottom);
      const left = b.left - c.left, right = c.right - b.right;
      if (box.matches("input, textarea") && b.width > c.width * .85 && !box.nextElementSibling?.matches(".row-x") && Math.abs(left - right) > 3) corner(`box ${Math.round(left)}px from the card's left but ${Math.round(right)}px from its right`, box);
      if (side < 1 || end < 1 || side >= cardR || end >= cardR) continue;
      if (box.matches("button") && side >= 14 && Math.abs((b.top - c.top) - (c.bottom - b.bottom)) < 2) continue; // centred beside the text
      if (box.matches("button")) { // centred in its own row, beside a name that takes two lines
        const row = box.parentElement.getBoundingClientRect(); if (row.height > b.height + 20 && Math.abs((b.top - row.top) - (row.bottom - b.bottom)) < 2) continue;
      }
      if (Math.abs(side - end) > 4.5) corner(`box ${Math.round(side)}px from the card's side but ${Math.round(end)}px from its end`, box);
      else if (r < b.height / 2 - 1 && (side < 14 ? Math.abs(r - (cardR - side)) > 4 : r > 14.5)) corner(`box corner ${r}px, ${Math.round(side)}px inside a ${cardR}px one`, box);
    }
  }

  if (sw > vw + 1) issues.push(`page scrolls horizontally (scrollWidth ${sw} > ${vw})`);
  const els = [...scope.querySelectorAll("*")].filter(visible);
  for (const el of els) {
    const r = el.getBoundingClientRect();
    // 2. past the screen edge (unless inside a scroll/clip container, e.g. the Discover tab strip)
    if ((r.right > vw + 1 || r.left < -1) && !clipped(el)) issues.push(`off-screen ${Math.round(r.left)}..${Math.round(r.right)}: ${desc(el)}`);
    // 3. text spilling out of its own box
    const cs = getComputedStyle(el);
    if (el.children.length === 0 && el.textContent.trim() && cs.overflowX === "visible" && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && !["INPUT", "TEXTAREA", "SELECT", "svg", "path", "OPTION"].includes(el.tagName) && !(el instanceof SVGElement))
      issues.push(`text overflows its box (${el.scrollWidth}>${el.clientWidth}): ${desc(el)}`);
    // 4. overlapping siblings in a row
    if (cs.display.includes("flex") || cs.display.includes("grid")) {
      const kids = [...el.children].filter((k) => visible(k) && !["absolute", "fixed", "sticky"].includes(getComputedStyle(k).position));
      for (let i = 0; i < kids.length; i++)
        for (let j = i + 1; j < kids.length; j++) {
          const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 2 && oy > 2) issues.push(`overlap ${Math.round(ox)}×${Math.round(oy)}px: ${desc(kids[i])} ⟷ ${desc(kids[j])}`);
        }
    }
  }
  // 5. dialogs fill the screen; header & footer controls fully visible
  if (isDialog) {
    const d = scope.getBoundingClientRect();
    if (Math.abs(d.left) > 1 || Math.abs(d.top) > 1 || Math.abs(d.width - vw) > 1 || Math.abs(d.height - vh) > 1)
      issues.push(`dialog doesn't fill the screen: ${Math.round(d.width)}×${Math.round(d.height)} @${Math.round(d.left)},${Math.round(d.top)}`);
    // Dialogs must live directly under <body>: iOS WebKit confines a position:fixed overlay that
    // sits inside a scrolling container to that container (the dialog then hides under the header).
    if (scope.parentElement !== document.body) issues.push(`dialog is nested inside <${scope.parentElement?.tagName.toLowerCase()}${scope.parentElement?.className ? "." + String(scope.parentElement.className).split(" ")[0] : ""}>, not directly under <body>`);
    for (let a = scope.parentElement; a && a !== document.body; a = a.parentElement) {
      const ov = getComputedStyle(a).overflowY;
      if (ov === "auto" || ov === "scroll") { issues.push(`dialog is inside a scrolling container <${a.tagName.toLowerCase()}>`); break; }
    }
    // Every dialog needs a reachable way back: a Back button on the left of its header.
    const back = scope.querySelector(".fs-head .back-btn");
    if (!back) issues.push("dialog has no Back button");
    else {
      const r = back.getBoundingClientRect();
      if (r.left < 0 || r.top < 0 || r.right > vw / 2 || r.bottom > vh) issues.push(`Back button not reachable at the top-left (${Math.round(r.left)},${Math.round(r.top)})`);
    }
    for (const b of scope.querySelectorAll(".fs-head button, .fs-foot button")) {
      const r = b.getBoundingClientRect();
      if (r.top < 0 || r.bottom > vh + 1 || r.left < 0 || r.right > vw + 1) issues.push(`dialog control not fully visible: ${desc(b)}`);
      if (r.height < 36) issues.push(`small tap target (${Math.round(r.height)}px): ${desc(b)}`);
    }
    const body = scope.querySelector(".fs-body")?.getBoundingClientRect();
    if (body && body.height < 120) issues.push(`dialog content area only ${Math.round(body.height)}px tall`);
  }
  return [...new Set(issues)];
}

async function navChecks(p, v) {
  // 6. Touch layout: the tab bar sits flush with the bottom of the screen, its items are centred,
  //    and the end of the content can scroll clear of it. Desktop: the nav is in the top bar.
  return p.evaluate(async ({ vw, vh, touch }) => {
    const issues = [];
    const tabbar = document.documentElement.classList.contains("tabbar");
    if (tabbar !== touch) issues.push(`wrong layout: ${tabbar ? "tab bar" : "top nav"} on a ${touch ? "touch" : "desktop"} screen`);
    const want = { "#/brew/recipes": ["New recipe"], "#/brew/stash": ["Add a bag"], "#/brew/log": ["Add to your log"], "#/brew/gear/grinders": ["Add gear"], "#/brew/gear/brewers": ["Add gear"], "#/brew/gear/filters": ["Add gear"], "#/brew/gear/accessories": ["Add gear"] }[location.hash] ?? [];
    for (const label of want)
      if (!document.querySelector(`.head-actions button[aria-label="${label}"]`)) issues.push(`title-bar button "${label}" missing`);
    const nav = document.querySelector(".nav");
    if (!nav) return [...issues, "no main nav"];
    const r = nav.getBoundingClientRect();
    if (!tabbar) {
      if (r.top > 80) issues.push(`desktop nav not in the top bar (top ${Math.round(r.top)})`);
      return issues;
    }
    if (Math.abs(r.bottom - vh) > 1) issues.push(`tab bar not at the bottom of the screen (bottom ${Math.round(r.bottom)} vs ${vh})`);
    if (Math.abs(r.left) > 1 || Math.abs(r.right - vw) > 1) issues.push(`tab bar doesn't span the screen (${Math.round(r.left)}..${Math.round(r.right)})`);
    const items = [...nav.querySelectorAll("a")].filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.getBoundingClientRect());
    const mid = (Math.min(...items.map((i) => i.left)) + Math.max(...items.map((i) => i.right))) / 2;
    if (Math.abs(mid - vw / 2) > 2) issues.push(`tab bar items off-centre by ${Math.round(mid - vw / 2)}px`);
    const main = document.querySelector("main");
    // Again while the page still grows (a busy machine is still loading it).
    for (let i = 0, was = -1; i < 20 && was !== main.scrollHeight; i++) { was = main.scrollHeight; main.scrollTop = was; await new Promise((res) => setTimeout(res, 80)); }
    // Items inside a menu that scrolls are clipped by it: the menu's own box is what has to clear the tab bar.
    const all = [...main.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().height > 0 && !e.parentElement?.closest(".menu-pop"));
    const lowest = Math.max(...all.map((e) => e.getBoundingClientRect().bottom));
    if (lowest > r.top + 1) issues.push(`last content (${Math.round(lowest)}) can't scroll clear of the tab bar (${Math.round(r.top)})`);
    main.scrollTop = 0;
    return issues;
  }, { vw: v.w, vh: v.h, touch: v.touch });
}

/** One screen in one viewport, with a hard time limit: a screen that never settles is reported, not waited on forever. */
async function runPage(ctx, pg, v, errs) {
  if (process.env.VERBOSE) console.log(`… ${v.name} · ${pg.name}`);
  let timer;
  const limit = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error("timed out after 120 s")), 120_000); });
  try {
    await Promise.race([runPageInner(ctx, pg, v, errs), limit]);
  } catch (e) {
    total++;
    report.push({ viewport: `${v.name} ${v.w}×${v.h}`, page: pg.name, issues: [`could not finish: ${e.message}`] });
    for (const p of ctx.pages()) await p.close().catch(() => {});
  } finally {
    clearTimeout(timer);
  }
}
async function runPageInner(ctx, pg, v, errs) {
    // A fresh tab per screen keeps memory flat across the run.
    const p = await ctx.newPage();
    // Measure the settled layout without sampling dialog entry animations.
    await p.emulateMedia({ reducedMotion: "reduce" });
    p.on("dialog", (d) => d.dismiss().catch(() => {}));
    p.on("pageerror", (e) => errs.push(e.message));
    // A running brew left by an earlier screen would reopen its timer over this one. Clear it
    // before the app's scripts run: clearing after load races the timer, which re-saves itself
    // when the page is hidden (that's how a brew survives iOS killing the app).
    await p.addInitScript((theme) => {
      try {
        localStorage.removeItem("brewlab.activeBrew");
        if (theme) localStorage.setItem("brewlab.theme", JSON.stringify(theme));
      } catch {}
    }, process.env.THEME || "");
    if (pg.beforeLoad) await pg.beforeLoad(p);
    await p.goto(`${BASE}/#/${pg.hash}`);
    if (pg.setup) await p.evaluate(() => fetch("/api/setup/restart", { method: "POST" }));
    await p.waitForLoadState("networkidle");
    // A pre-load mock must remain in force for the first app initialization. Reloading can
    // reuse WebKit's cached response instead of the route's mocked response.
    if (!pg.beforeLoad) { await p.reload(); await p.waitForLoadState("networkidle"); }
    let issues = [];
    try {
      if (pg.act) await pg.act(p);
      await p.waitForTimeout(200);
      // CSS_SAME=<old built css>: only whether the stylesheet still gives the same look (css-same.mjs), as the screen opens and with everything open.
      if (process.env.CSS_SAME) {
        const [was, now] = bothCss(); issues = await sameCss(p, was, now);
        await p.evaluate(openAll, { isDialog: !!pg.dialog }); await p.waitForTimeout(250);
        for (const x of await sameCss(p, was, now)) if (!issues.includes(x)) issues.push(`${x} (with everything open)`);
      } else {
      issues = await p.evaluate(auditInPage, { isDialog: !!pg.dialog, deviceW: v.w, deviceH: v.h });
      if (!pg.dialog && !pg.setup && !pg.noNav) issues.push(...(await navChecks(p, v)));
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        await p.evaluate(() => window.scrollTo(0, 0));
        await p.screenshot({ path: `${SHOTS}/${v.name.replace(/[^\w]+/g, "_")}--${pg.name.replace(/[^\w]+/g, "_")}.png` });
      }
      // Spacing and alignment (spacing.mjs), as the screen opens and with every ⓘ and fold open. SPACING=<file> also writes them there as
      // JSON lines and, with SHOTS, saves a picture of the whole length of each screen.
      const o = { isDialog: !!pg.dialog }, found = await p.evaluate(spacingInPage, o);
      await p.evaluate(openAll, o); await p.waitForTimeout(250);
      const all = [...found, ...(await p.evaluate(spacingInPage, o)).filter((x) => !found.some((y) => y.rule === x.rule && y.where === x.where)).map((x) => ({ ...x, open: true }))];
      for (const x of all) issues.push(`spacing, ${x.rule}${x.open ? " (with everything open)" : ""}: ${x.what} — ${x.where}`);
      if (process.env.SPACING) {
        fs.appendFileSync(process.env.SPACING, all.map((x) => `${JSON.stringify({ v: v.name, page: pg.name, ...x })}\n`).join(""));
        if (SHOTS) {
          // The whole length of the screen, everything open.
          const h = await p.evaluate(() => { const d = [...document.querySelectorAll('[role="dialog"]')].at(-1), b = d ? d.querySelector(".fs-body") : document.querySelector("main"); return b ? innerHeight - b.clientHeight + b.scrollHeight : innerHeight; });
          await p.setViewportSize({ width: v.w, height: Math.min(6000, Math.max(v.h, Math.ceil(h))) }); await p.waitForTimeout(250);
          await p.screenshot({ path: `${SHOTS}/open--${v.name.replace(/[^\w]+/g, "_")}--${pg.name.replace(/[^\w]+/g, "_")}.png` });
          await p.setViewportSize({ width: v.w, height: v.h });
        }
      }
      }
    } catch (e) {
      issues.push(`could not open: ${e.message.split("\n")[0]}`);
    }
    if (pg.setup) await p.evaluate(() => fetch("/api/setup/complete", { method: "POST" }));
    total++;
    if (issues.length) report.push({ viewport: `${v.name} ${v.w}×${v.h}`, page: pg.name, issues });
    await p.close();
  }

/**
 * The signed-in screens: turns sign-in on (admin "audit-admin"), adds a member and a brew made for
 * them, audits as each person and signed out, then turns sign-in off again.
 */
async function runSignedIn(v, errs) {
  const J = { "content-type": "application/json", "sec-fetch-site": "same-origin" };
  const fetch = (u, o = {}) => globalThis.fetch(u, { ...o, signal: AbortSignal.timeout(20_000) });
  const login = async (u, pw) => {
    const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: J, body: JSON.stringify({ username: u, password: pw }) });
    return r.ok ? (r.headers.get("set-cookie") ?? "").split(";")[0].split("=")[1] : null;
  };
  let admin = await login("audit-admin", "audit-password");
  if (!admin) {
    const r = await fetch(`${BASE}/api/auth/enable`, { method: "POST", headers: J, body: JSON.stringify({ name: "Audit Admin", username: "audit-admin", password: "audit-password" }) });
    admin = (r.headers.get("set-cookie") ?? "").split(";")[0].split("=")[1];
  }
  const A = { ...J, cookie: `brewlab_session=${admin}` };
  let member = (await (await fetch(`${BASE}/api/users`, { headers: A })).json()).find?.((u) => u.username === "audit-member");
  if (!member) member = await (await fetch(`${BASE}/api/users`, { method: "POST", headers: A, body: JSON.stringify({ name: "Audit Member with a long name", username: "audit-member", password: "member-password" }) })).json();
  await fetch(`${BASE}/api/brews`, { method: "POST", headers: A, body: JSON.stringify({ doseG: 18, waterG: 300, rating: 4, tasteTags: ["sweet", "juicy"], processTags: ["even drawdown"], drinkers: [member.id], recipeName: "Shared morning brew" }) });
  await fetch(`${BASE}/api/auth/me/welcomed`, { method: "POST", headers: A });
  const memberCookie = await login("audit-member", "member-password");
  await fetch(`${BASE}/api/auth/me/welcomed`, { method: "POST", headers: { ...J, cookie: `brewlab_session=${memberCookie}` } });
  const as = async (cookie, pages) => {
    const ctx = await browser.newContext(
      v.touch ? { viewport: { width: v.w, height: v.h }, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, userAgent: IOS_UA } : { viewport: { width: v.w, height: v.h }, deviceScaleFactor: DPR },
    );
    if (cookie) await ctx.addCookies([{ name: "brewlab_session", value: cookie, url: BASE }]);
    for (const pg of pages.filter((pg) => !PAGE_ONLY || PAGE_ONLY.test(pg.name))) await runPage(ctx, pg, v, errs);
    await ctx.close();
  };
  try {
    await as(admin, [
      { name: "signed in · Settings · Account", hash: "more/settings/you" },
      { name: "signed in · Settings · Household", hash: "more/settings/household" },
      { name: "signed in · Settings · Your data (metrics)", hash: "more/settings/data", act: async (p) => {
        await p.evaluate(() => fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ metrics: true }) }));
        await p.reload(); await p.locator('[data-testid="metrics-token"]').waitFor();
      } },
      { name: "signed in · account menu", hash: "brew/recipes", act: async (p) => { await p.getByTestId("account-button").click(); await p.getByTestId("account-menu").waitFor(); } },
      { name: "signed in · edit a person", hash: "more/settings/household", act: async (p) => { await p.getByRole("button", { name: /^Edit Audit Member/ }).click(); await p.fill(`[id^="ep-pass-"]`, "a-new-password"); } },
      { name: "signed in · turn off sign-in (others in it)", hash: "more/settings/household", act: async (p) => { await p.getByRole("button", { name: "Turn off sign-in…" }).click(); await p.getByTestId("turn-off-blocked").waitFor(); } },
      { name: "signed in · OpenID Connect setup (long address)", hash: "more/settings/household", act: async (p) => {
        const sso = p.getByTestId("sso-card");
        await sso.getByRole("button", { name: "Set up…" }).first().click();
        await sso.getByLabel("Brewlab's address").fill("https://brewlab.a-rather-long-household-domain.example.com");
        await sso.locator("code.cmd").first().waitFor();
      } },
      { name: "signed in · LDAP setup", hash: "more/settings/household", act: async (p) => { await p.getByTestId("sso-card").getByRole("button", { name: "Set up…" }).nth(1).click(); await p.getByTestId("ldap-form").waitFor(); } },
      { name: "signed in · email setup", hash: "more/settings/household", act: async (p) => { await p.getByTestId("email-card").getByRole("button", { name: "Set up…" }).click(); } },
      { name: "signed in · new API token", hash: "more/settings/you", act: async (p) => {
        const t = p.getByTestId("tokens-card");
        await t.getByLabel("New token for").fill("audit token"); await t.getByRole("button", { name: "Make a token" }).click(); await p.getByTestId("new-token").waitFor();
      } },
      { name: "signed in · change password", hash: "more/settings/you", act: async (p) => { await p.getByRole("button", { name: /Change password/ }).click(); await p.getByTestId("change-password").waitFor(); } },
      { name: "signed in · brew details (shared brew)", hash: "brew/log", dialog: true, act: async (p) => { await p.getByTestId("brew-details-open").first().click(); await p.getByTestId("brew-rate").click(); await p.getByTestId("brew-details").waitFor(); } },
    ]);
    await as(memberCookie, [
      { name: "member · Settings · Household", hash: "more/settings/household", act: async (p) => p.getByTestId("member-household").waitFor() },
      { name: "member · Settings · Your data", hash: "more/settings/data", act: async (p) => p.getByTestId("my-export").waitFor() },
      { name: "member · brew made for them", hash: "brew/log", dialog: true, act: async (p) => { await p.getByTestId("brew-details-open").first().click(); await p.getByTestId("brew-rate").click(); await p.getByTestId("brew-details").waitFor(); } },
    ]);
    await as(null, [
      { name: "signed out · sign-in", noNav: true, hash: "", act: async (p) => p.getByTestId("signin").waitFor() },
      { name: "signed out · expired link", noNav: true, hash: "reset/not-a-real-token-at-all-xyz123", act: async (p) => p.getByText("That link has expired").waitFor() },
      { name: "signed out · link can't be checked", noNav: true, hash: "reset/not-a-real-token-at-all-xyz123", act: async (p) => {
        await p.addInitScript(() => {
          const originalFetch = window.fetch.bind(window);
          window.fetch = (input, init) => String(input).includes("/api/auth/reset/")
            ? Promise.reject(new TypeError("Network unavailable")) : originalFetch(input, init);
        });
        await p.reload(); await p.getByTestId("reset-retry").waitFor();
      } },
    ]);
  } finally {
    await fetch(`${BASE}/api/settings`, { method: "PUT", headers: A, body: JSON.stringify({ metrics: false }) });
    for (const u of await (await fetch(`${BASE}/api/users`, { headers: A })).json()) if (u.username !== "audit-admin") await fetch(`${BASE}/api/users/${u.id}`, { method: "DELETE", headers: A });
    await fetch(`${BASE}/api/auth/disable`, { method: "POST", headers: A, body: JSON.stringify({ password: "audit-password" }) });
  }
}

if (process.env.CSS_SAME) PAGES.push(...morePages);
// Chromium's fake camera (a test pattern) lets the QR scanner show its live view.
const browser = await ENGINE.launch(ENGINE === chromium ? { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } : {});
const report = [];
let total = 0;
const inPart = (() => {
  if (!PART) return PAGES;
  const [i, n] = PART.split("/").map(Number); if (!n) return [];
  // A screen that uses what the one before it made (`after`) stays with it.
  const starts = PAGES.map((pg, k) => (pg.after ? -1 : k)).filter((k) => k >= 0), at = (f) => (f >= n ? PAGES.length : starts[Math.floor((starts.length * f) / n)]);
  return PAGES.slice(at(i - 1), at(i));
})();
if (PART !== "fold") for (const v of VIEWPORTS.filter((x) => !ONLY || ONLY.test(x.name))) {
  const ctx = await browser.newContext(
    v.touch
      ? { viewport: { width: v.w, height: v.h }, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, userAgent: IOS_UA }
      : { viewport: { width: v.w, height: v.h }, deviceScaleFactor: DPR },
  );
  const errs = [];
  for (const pg of inPart.filter((pg) => !PAGE_ONLY || PAGE_ONLY.test(pg.name))) {
    // Mocked responses need a fresh cache; WebKit may reuse a prior tab's real AI response. Service workers are
    // blocked there: a request a worker forwards isn't seen by page.route, so the mock could miss and the real
    // server answer. The other pages keep the worker (the installed-app path).
    const isolated = pg.beforeLoad ? await browser.newContext({ serviceWorkers: "block",
      ...(v.touch ? { viewport: { width: v.w, height: v.h }, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, userAgent: IOS_UA } : { viewport: { width: v.w, height: v.h }, deviceScaleFactor: DPR }) }) : null;
    try { await runPage(isolated ?? ctx, pg, v, errs); } finally { if (isolated) await isolated.close(); }
  }
  // Signed in (sign-in on, a second person, a shared brew): the household's own screens.
  if (!process.env.NO_AUTH && (!PART || PART === "auth")) await runSignedIn(v, errs);
  if (errs.length) report.push({ viewport: `${v.name} ${v.w}×${v.h}`, page: "(page errors)", issues: errs });
  await ctx.close();
}
if (PART ? PART === "fold" : !ONLY || ONLY.test("fold")) {
  // 7. Fold / unfold / rotate on a live page: the tab bar must follow the new screen every time.
  const ctx = await browser.newContext({ viewport: { width: 466, height: 678 }, isMobile: true, hasTouch: true, userAgent: IOS_UA });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/#/brew/recipes`);
  await p.waitForLoadState("networkidle");
  const seq = [[626, 890], [890, 626], [678, 466], [466, 678], [1000, 700], [466, 678], [700, 1000]];
  for (const [w, h] of seq) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(400);
    const issues = await navChecks(p, { w, h, touch: true });
    total++;
    if (issues.length) report.push({ viewport: `fold/rotate → ${w}×${h}`, page: "Recipes (live resize)", issues });
  }
  if (ENGINE === chromium) {
    // During an unfold the visible viewport can keep the old panel's height while the layout has resized.
    await p.setViewportSize({ width: 466, height: 678 });
    await p.waitForFunction(() => document.documentElement.style.getPropertyValue("--browser-viewport-height") === "678px");
    await p.evaluate(() => Object.defineProperty(window.visualViewport, "height", { configurable: true, value: 678 }));
    await p.setViewportSize({ width: 1000, height: 700 });
    await p.waitForTimeout(200);
    const issues = await navChecks(p, { w: 1000, h: 700, touch: true });
    total++;
    if (issues.length) report.push({ viewport: "unfold with stale visible height", page: "Recipes", issues });
    await p.evaluate(() => {
      delete window.visualViewport.height;
      window.visualViewport.dispatchEvent(new Event("resize"));
    });
    await p.waitForFunction(() => document.documentElement.style.getPropertyValue("--browser-viewport-height") === "700px");
    // Model a fold/browser-toolbar resize where CSS viewport units and the visible area temporarily disagree.
    await p.evaluate(() => {
      const viewport = window.visualViewport;
      const visibleHeight = viewport.height - 80;
      Object.defineProperty(viewport, "height", { configurable: true, value: visibleHeight });
      viewport.dispatchEvent(new Event("resize"));
    });
    await p.waitForTimeout(200);
    const gap = await p.evaluate(() => Math.abs(document.querySelector(".shell > .nav").getBoundingClientRect().bottom - window.visualViewport.height));
    total++;
    if (gap > 1) report.push({ viewport: "visible viewport resize", page: "Recipes", issues: [`tab bar misses the visible viewport by ${gap}px`] });

    // An unfold can also change Safari's page scale. A previous pixel override must not pin the shell short.
    await p.evaluate(() => {
      const viewport = window.visualViewport;
      delete viewport.height;
      Object.defineProperty(viewport, "scale", { configurable: true, value: 0.85 });
      viewport.dispatchEvent(new Event("resize"));
    });
    await p.waitForTimeout(200);
    const zoomIssues = await navChecks(p, { w: 1000, h: 700, touch: true });
    total++;
    if (zoomIssues.length) report.push({ viewport: "unfold at 85% scale", page: "Recipes", issues: zoomIssues });
  }
  await ctx.close();
}
await browser.close();
if (!total) { console.log("Nothing matched: no screen was audited."); process.exit(1); }
console.log(`Audited ${total} page/viewport combinations.`);
if (!report.length) console.log("No layout issues found.");
for (const r of report) {
  console.log(`\n✗ ${r.viewport} — ${r.page}`);
  for (const i of r.issues.slice(0, 8)) console.log(`   • ${i}`);
  if (r.issues.length > 8) console.log(`   … ${r.issues.length - 8} more`);
}
process.exit(report.length ? 1 : 0);
