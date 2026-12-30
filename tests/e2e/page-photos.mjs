// A photo from a product page: "From a link" in the editors, and on the assistant's cards (Apply, Review, Apply all). The page reading and the
// assistant are stubbed; the uploads are real. Run on a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE, shots = process.env.SHOTS;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true, baseURL: base });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const ok = (c, m) => { assert.ok(c, m); console.log("✓", m); };
const shot = async (n) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/page-photos-${n}.png` }); } };
const get = async (p) => (await page.request.get(p)).json();
const send = async (method, p, data) => { const r = await page.request.fetch(p, { method, data }); assert.ok(r.ok(), `${method} ${p} ${await r.text()}`); return r.json(); };
await page.goto("/");
const drawn = async (color) => Buffer.from((await page.evaluate((c) => { const e = document.createElement("canvas"); e.width = 900; e.height = 700; const x = e.getContext("2d"); x.fillStyle = "#e9e4dc"; x.fillRect(0, 0, 900, 700); x.fillStyle = c; x.beginPath(); x.arc(450, 350, 240, 0, 7); x.fill(); return e.toDataURL("image/png").split(",")[1]; }, color)), "base64");
const pictures = { front: await drawn("#8a5a3b"), side: await drawn("#3b6a8a"), top: await drawn("#5b8a3b") };
const asked = [];
await page.route("**/api/import/page-photos", (route) => {
  const { url } = route.request().postDataJSON(); asked.push(url);
  return url.includes("nothing") ? route.fulfill({ status: 422, json: { error: "No product photo was found on that page at shop.example.", busy: url.includes("busy") } }) : route.fulfill({ json: { site: "shop.example", photos: ["front", "side", "gone", "top"] } });
});
await page.route("**/api/import/page-photos/*", (route) => { const body = pictures[route.request().url().split("/").at(-1)]; return body ? route.fulfill({ contentType: "image/png", body }) : route.fulfill({ status: 404, json: { error: "gone" } }); });
const save = async () => { await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" }); };
try {
  const gear = await get("/api/gear"), [g, g2] = gear.filter((x) => x.type === "grinder"), brewer = gear.find((x) => x.type === "brewer");
  const bag = (await get("/api/inventory")).find((b) => !b.finishedDate && !b.photo);
  // The editor: no AI involved.
  await page.goto("/#/brew/gear/grinders"); await page.getByTestId(`gear-${g.id}`).getByRole("button", { name: "Edit" }).click();
  await page.getByTestId("ge-photo-from-link").click();
  await page.locator("#ge-photo-link").fill("https://shop.example/nothing"); await page.getByTestId("ge-photo-find").click();
  await page.getByText("No product photo was found").waitFor(); ok(true, "a page without a photo says so"); await shot("none");
  await page.locator("#ge-photo-link").fill("https://shop.example/grinder"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".page-photo").length === 3);
  ok(true, "the page's photos to pick from, without the one that can't be loaded"); await page.getByTestId("page-photos").scrollIntoViewIfNeeded(); await shot("editor");
  await page.getByRole("button", { name: "Photo 2" }).click(); await page.getByTestId("ge-photo-row").waitFor(); await save();
  const first = (await get("/api/gear")).find((x) => x.id === g.id).photo;
  ok(/^\/uploads\/gear-u1-/.test(first) && (await page.request.get(first)).ok(), "a tap adds it, kept on the server");

  // The assistant's cards.
  const none = { name: null, type: null, kind: null, url: null, acquiredDate: null, price: null, retiredDate: null, brand: null, details: null, units: null, burrs: null, variants: null, defaultMethod: null, automatic: null, blade: null, warnings: [] };
  const bagNone = { name: null, roaster: null, origin: null, processMethod: null, roastLevel: null, roastDate: null, purchaseDate: null, tastingNotes: [], amountG: null, price: null, url: null, notes: null, warnings: [] };
  const reply = { answer: "Here are photos for your gear.", brews: [], recipes: [], waters: [], filters: [], actions: [], warnings: [], sources: [], lookups: ["your gear"],
    gear: [{ ...none, editId: g.id, photoPages: ["https://maker.example/nothing", "https://shop.example/a"] }, { ...none, editId: g2.id, photoPages: ["https://maker.example/nothing", "https://shop.example/b"] }, { ...none, editId: brewer.id, photoPages: ["https://maker.example/nothing", "https://busy.example/nothing"] }], bags: [{ ...bagNone, editId: bag.id, photoPages: ["https://maker.example/nothing", "https://shop.example/c"] }] };
  await page.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, researchSupported: true, provider: "test", model: "test", hasKey: true } }));
  let product = { pages: [], price: null, notes: [] }; const searches = [];
  await page.route("**/api/assistant/product", (r) => { searches.push(r.request().postDataJSON()); return r.fulfill({ json: product }); });
  await page.route("**/api/assistant", (r) => r.fulfill({ json: reply }));
  await page.reload(); await page.getByRole("button", { name: /assistant/i }).first().click();
  await page.locator("#assistant-message").fill("Add photos to my gear"); await page.getByRole("button", { name: "Send" }).click();
  await page.getByTestId("assistant-apply-all").filter({ hasText: "Apply all 3 changes" }).waitFor(); // it counts them as their photos arrive
  const cards = page.locator(".assistant-offer"), at = (i) => cards.nth(i);
  ok(await page.getByTestId("assistant-apply-all").innerText() === "Apply all 3 changes", "the ones with a photo can be applied together");
  ok(await at(0).locator("figure img").getAttribute("src") === first, "an item with a photo shows the one it has beside the new ones");
  ok(await at(2).getByTestId("assistant-no-photo").isVisible() && await at(2).getByTestId("assistant-apply").count() === 0, "a page without a photo has nothing to apply");
  await at(2).getByText("No photo was found in the shops tried.").waitFor();
  assert.deepEqual(searches.map((x) => [x.name, x.tried]), [[brewer.name, ["maker.example", "busy.example"]]]); ok(true, "only the one without a photo is searched for in other shops");
  ok(await at(2).getByRole("button", { name: "Search again" }).isVisible() && await at(2).getByText("Add photo").isVisible(), "it offers another search, and Add photo"); await at(2).scrollIntoViewIfNeeded(); await shot("no-photo");
  await at(0).scrollIntoViewIfNeeded(); await shot("cards");
  ok((await get("/api/gear")).find((x) => x.id === g2.id).photo == null, "nothing is saved before Apply");
  await at(0).getByRole("button", { name: "Photo 3" }).click();
  ok(await at(0).getByRole("button", { name: "Photo 3" }).getAttribute("aria-pressed") === "true", "another photo can be picked");
  const was = (await get("/api/gear")).find((x) => x.id === g.id);
  await at(0).getByTestId("assistant-apply").click(); await page.locator(".assistant-saved").first().waitFor();
  const now = (await get("/api/gear")).find((x) => x.id === g.id);
  ok(now.photo !== first && now.photo.startsWith("/uploads/gear-u1-"), "Apply replaces the photo");
  for (const k of Object.keys(was)) if (!["photo", "updatedAt"].includes(k)) assert.deepEqual(now[k], was[k], `${k} unchanged`);
  // Opened and closed without a change: the card is as it was.
  await cards.filter({ hasText: g2.name }).getByRole("button", { name: /Review/ }).click(); await page.getByTestId("ge-photo-row").waitFor(); await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Back", exact: true }).last().click(); await page.getByTestId("ge-photo-row").waitFor({ state: "detached" });
  ok(await cards.filter({ hasText: g2.name }).getByTestId("assistant-photo").isVisible() && await cards.filter({ hasText: g2.name }).getByTestId("assistant-apply").isVisible(), "looking in the editor keeps the card's photo and Apply");
  // Review opens the editor with the picked photo in it; Save keeps it.
  await cards.filter({ hasText: g2.name }).getByRole("button", { name: /Review/ }).click(); await page.getByTestId("ge-photo-row").waitFor(); await shot("review");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll(".assistant-saved").length === 2);
  ok((await get("/api/gear")).find((x) => x.id === g2.id).photo?.startsWith("/uploads/gear-u1-"), "Review → Save keeps the photo");
  await cards.filter({ hasText: bag.name }).getByTestId("assistant-apply").click(); await page.waitForFunction(() => document.querySelectorAll(".assistant-saved").length === 3);
  ok((await get("/api/inventory")).find((b) => b.id === bag.id).photo?.startsWith("/uploads/bag-u1-"), "a coffee gets its photo the same way");
  // Asked again after a reload: a kept conversation from a while ago asks before visiting the shop.
  const n = asked.length;
  await page.waitForTimeout(500);
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("brewlab.assistant.")) localStorage[k] = localStorage[k].replace(/"at":(\d+)/g, (_, t) => `"at":${t - 2 * 3600_000}`); });
  await page.reload(); await page.getByRole("button", { name: /assistant/i }).first().click();
  await page.getByTestId("assistant-find-photo").waitFor(); ok(asked.length === n, "an older card doesn't visit the shop by itself"); await shot("older");
  await page.getByTestId("assistant-find-photo").click(); await page.getByTestId("assistant-no-photo").waitFor();
  // A new conversation's cards look up their own photos, never the last one's.
  page.on("dialog", (d) => d.accept()); await page.getByTestId("assistant-new").click();
  reply.gear = [{ ...none, editId: brewer.id, photoPages: ["https://shop.example/fresh"] }]; reply.bags = [];
  await page.locator("#assistant-message").fill("And the brewer"); await page.getByRole("button", { name: "Send" }).click();
  await page.getByTestId("assistant-photo").waitFor(); ok(asked.at(-1) === "https://shop.example/fresh", "a new conversation reads its own pages");
  // A new accessory with no photo or price in the reply: one more search finds both.
  product = { pages: ["https://third.example/scale"], price: 129, notes: ["Price found at third.example: change it if you paid something else."] };
  reply.gear = [{ ...none, editId: null, name: "Example Scale", brand: "Example", type: "other", kind: "Scale", photoPages: ["https://maker.example/nothing"] }];
  await page.locator("#assistant-message").fill("Add my scale"); await page.getByRole("button", { name: "Send" }).click();
  const added = page.locator(".assistant-offer").filter({ hasText: "Example Scale" });
  await added.getByText("$129.00").waitFor(); await added.getByTestId("page-photos").waitFor(); await added.scrollIntoViewIfNeeded(); await shot("looked-up");
  ok(await added.getByText("Price found at third.example").isVisible() && asked.at(-1) === "https://third.example/scale", "the photo and the price come from another shop");
  // The first page has the photo, the next one the price: both are read, and nothing more is searched for.
  await page.route("**/api/import/page-photos", (route) => (route.request().postDataJSON().url.includes("priced") ? route.fulfill({ json: { site: "shop.example", photos: ["top"], price: 59, notes: [] } }) : route.fallback()));
  const sofar = searches.length; reply.gear = [{ ...none, editId: null, name: "Example Kettle", brand: "Example", type: "other", kind: "Kettle", photoPages: ["https://shop.example/kettle", "https://other.example/priced"] }];
  await page.locator("#assistant-message").fill("Add my kettle"); await page.getByRole("button", { name: "Send" }).click();
  const kettle = page.locator(".assistant-offer").filter({ hasText: "Example Kettle" }); await kettle.getByText("$59.00").waitFor();
  ok(await kettle.locator(".page-photo").count() === 3 && searches.length === sofar, "the photo from the first page, the price from the next");
  const times = searches.length; await page.waitForTimeout(500); await page.reload(); await page.getByRole("button", { name: /assistant/i }).first().click(); await added.getByText("$129.00").waitFor(); await page.waitForTimeout(500);
  ok(searches.length === times, "it's searched for once");
  await added.getByRole("button", { name: /Review/ }).click(); await page.getByRole("button", { name: "Save", exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll(".assistant-saved").length > 0);
  const scale = (await get("/api/gear")).find((x) => x.name === "Example Scale"); ok(scale.price === 129, "Save keeps the price");
  assert.deepEqual(errors, []);
  console.log("page photos: all good");
} catch (e) { await shot("failed"); throw e; } finally { await browser.close(); }
