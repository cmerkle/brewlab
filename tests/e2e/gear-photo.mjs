// A photo on a grinder, brewer or filter: added in its editor, small on its card, large on a tap, removed again. Run on a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE, shots = process.env.SHOTS;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true, baseURL: base });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const ok = (c, m) => { assert.ok(c, m); console.log("✓", m); };
const shot = async (n) => { if (shots) await page.screenshot({ path: `${shots}/gear-photo-${n}.png` }); };
const gear = async () => (await page.request.get("/api/gear")).json();
try {
  const grinders = (await gear()).filter((g) => g.type === "grinder"), [g, other] = grinders, card = page.getByTestId(`gear-${g.id}`);
  await page.goto("/#/brew/gear/grinders"); await card.waitFor();
  ok(await page.locator(".gear-thumb").count() === 0, "no tiles while nothing has a photo");
  // A drawn picture stands in for a photo: wider than tall, like most.
  const png = Buffer.from((await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 900; c.height = 600; const x = c.getContext("2d"); x.fillStyle = "#7a8a94"; x.fillRect(0, 0, 900, 600); x.fillStyle = "#222"; x.fillRect(350, 120, 200, 400); x.fillStyle = "#d9b38c"; x.beginPath(); x.arc(450, 200, 70, 0, 7); x.fill(); return c.toDataURL("image/png").split(",")[1]; })), "base64");
  await card.getByRole("button", { name: "Edit" }).click();
  await page.getByTestId("ge-photo-picker").waitFor(); await shot("empty");
  // On a slow connection: the photo just added is there at once, and one that has to load keeps its place.
  const slow = (route) => setTimeout(() => route.continue().catch(() => {}), 1500);
  await page.route("**/uploads/**", slow);
  await page.locator("#ge-photo-choose").setInputFiles({ name: "grinder.png", mimeType: "image/png", buffer: png });
  await page.getByTestId("ge-photo-row").waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="ge-photo-row"] img')?.naturalWidth > 0, null, { timeout: 1000 });
  ok((await page.getByTestId("ge-photo-row").boundingBox()).height > 150, "a photo just added shows without downloading it back"); await page.getByTestId("ge-photo-row").scrollIntoViewIfNeeded(); await shot("editor");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });
  const photo = (await gear()).find((x) => x.id === g.id).photo;
  assert.match(photo, /^\/uploads\/gear-u1-/);
  await card.locator("img.gear-thumb").waitFor(); await page.waitForTimeout(300); await shot("cards");
  ok(await page.getByTestId(`gear-${other.id}`).locator(".gear-thumb.none").count() === 1, "the others get a plain tile, so names line up");
  { const b = await card.locator("img.gear-thumb").boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); } // the folded card's tap area lies over it
  await card.getByTestId("gear-photo").waitFor();
  ok(await card.getByTestId("gear-toggle").getAttribute("aria-expanded") === "true", "on a folded card the photo opens the card like the rest of it"); await shot("open");
  await card.getByTestId("gear-photo").click(); await page.getByTestId("gear-photo-large").waitFor(); await page.waitForTimeout(300); await shot("large");
  await page.getByRole("button", { name: "Back", exact: true }).click(); await page.getByTestId("gear-photo-large").waitFor({ state: "detached" });
  ok(await card.getByTestId("gear-toggle").getAttribute("aria-expanded") === "true", "a tap shows it large, and Back returns to the open card");
  // Another edit keeps it; Remove takes it off, and the file with it.
  await page.reload(); await card.getByRole("button", { name: "Edit" }).click(); await page.getByTestId("ge-photo-row").waitFor();
  const [box, x] = [await page.getByTestId("ge-photo-row").boundingBox(), await page.getByRole("button", { name: "Remove photo" }).boundingBox()];
  ok(box.height > 200 && x.y >= box.y && x.y + x.height <= box.y + box.height, "a saved photo's card keeps its place while it loads"); await shot("loading");
  await page.getByRole("button", { name: "Back", exact: true }).click(); await page.unroute("**/uploads/**", slow);
  await card.getByRole("button", { name: "Edit" }).click(); await page.locator("#ge-details").fill("With a photo");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });
  ok((await gear()).find((x) => x.id === g.id).photo === photo, "editing something else keeps the photo");
  await card.getByRole("button", { name: "Edit" }).click(); await page.getByRole("button", { name: "Remove photo" }).click(); await page.locator("#ge-photo-choose").waitFor({ state: "attached" });
  await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.locator(".gear-thumb").first().waitFor({ state: "detached" });
  ok((await gear()).find((x) => x.id === g.id).photo === null, "Remove photo takes it off");
  // Filters: the same field and picture.
  const f = await (await page.request.post("/api/filters", { data: { name: "Test Papers", material: "paper" }, headers: { origin: base } })).json();
  await (await page.request.post("/api/filters", { data: { name: "Test Cloth", material: "cloth" }, headers: { origin: base } })).json();
  await page.goto("/#/brew/gear/filters"); await page.reload(); const fc = page.getByTestId(`filter-${f.id}`); await fc.getByRole("button", { name: "Edit" }).click();
  await page.locator("#fe-photo-choose").setInputFiles({ name: "papers.png", mimeType: "image/png", buffer: png }); await page.getByTestId("fe-photo-row").waitFor(); await page.waitForTimeout(300); await shot("filter-editor");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });
  await fc.locator("img.gear-thumb").waitFor(); await fc.getByTestId("gear-toggle").click(); await fc.getByTestId("gear-photo").waitFor(); await page.waitForTimeout(300); await shot("filter-cards");
  ok(await page.locator(".gear-thumb.none").count() > 0, "a filter's photo shows on its card, the others get a tile");
  await fc.getByTestId("gear-photo").click(); await page.getByTestId("gear-photo-large").waitFor(); await page.getByRole("button", { name: "Back", exact: true }).click(); await page.getByTestId("gear-photo-large").waitFor({ state: "detached" });
  await fc.getByRole("button", { name: "Edit" }).click(); await page.locator("#fe-notes").fill("With a photo"); await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });
  const saved = (await (await page.request.get("/api/filters")).json()).find((x) => x.id === f.id);
  ok(saved.photo && saved.notes === "With a photo", "editing the filter keeps it");
  assert.deepEqual(errors, []);
  console.log("gear-photo OK");
} finally { await browser.close(); }
