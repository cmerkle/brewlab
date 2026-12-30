// The Brew Log's Photos view, on a fresh demo install (it adds brews with photos):
// - List / Photos switch (kept per device), a tile per photo with its date, grouped by month, newest first;
// - a tile opens the photo large with Newer / Older and Open brew → the brew's page, and Back returns to the Photos view;
// - the log's search narrows the photos; a log without photos says how to add them.
//   BASE=http://localhost:3110 node photo-library.mjs   (BROWSER=webkit for WebKit)
import { chromium, webkit, devices } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:3103";
const browser = await (process.env.BROWSER === "webkit" ? webkit : chromium).launch();
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
let pass = 0, fail = 0;
const check = (ok, what) => { console.log(`${ok ? "✓" : "✗"} ${what}`); ok ? pass++ : fail++; };
const api = (method, url, body) => fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNIMlMFAAG7AL48G7J8AAAAAElFTkSuQmCC", "base64");
const upload = async () => {
  const body = new FormData();
  body.append("photo", new Blob([png], { type: "image/png" }), "cup.png");
  return (await (await fetch(`${BASE}/api/brew-photos`, { method: "POST", body })).json()).photo;
};
// A real photo (one of the demo's drawn cups) where its size on screen matters.
const uploadJpeg = async () => {
  const body = new FormData();
  const fs = await import("node:fs");
  const dir = new URL("../../demo/photos/", import.meta.url);
  const name = fs.readdirSync(dir).find((f) => f.endsWith(".jpg"));
  body.append("photo", new Blob([fs.readFileSync(new URL(name, dir))], { type: "image/jpeg" }), "cup.jpg");
  return (await (await fetch(`${BASE}/api/brew-photos`, { method: "POST", body })).json()).photo;
};
const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();

try {
  const demo = (await api("GET", "/api/brews"))[0];
  const base = { doseG: 18, waterG: 36, method: "espresso", brewerId: demo?.brewerId ?? null };
  // Newest first: today's two photos, then one from about 40 days ago (another month).
  const older = await api("POST", "/api/brews", { ...base, coffee: "Photo Test Older", rating: 3, photos: [await upload()], brewedAt: daysAgo(40) });
  const newer = await api("POST", "/api/brews", { ...base, coffee: "Photo Test Latte", rating: 4.5, photos: [await upload(), await uploadJpeg()], brewedAt: daysAgo(0) });
  check(older.photos?.length === 1 && newer.photos?.length === 2, "three photos attached to two brews");

  await p.goto(`${BASE}/#/brew/log`);
  await p.getByTestId("log-view-photos").click();
  const tiles = p.getByTestId("photo-tile");
  await tiles.first().waitFor();
  const total = (await api("GET", "/api/brews")).reduce((n, b) => n + (b.photos?.length ?? 0), 0);
  check(await tiles.count() === total, `a tile per photo (${await tiles.count()} of ${total})`);
  check(/\(\d+\)/.test(await p.getByTestId("log-view-photos").innerText()), "the switch counts the photos");
  const first = await tiles.first().getAttribute("aria-label");
  check(/Photo Test Latte/.test(first) && /photo 1 of 2/.test(first), `newest first, numbered within its brew (${first})`);
  const today = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
  check((await tiles.first().innerText()).includes(today) && (await tiles.first().innerText()).includes("4.5★"), `the tile shows its date and rating (${(await tiles.first().innerText()).replace(/\n/g, " ")})`);
  check(await p.locator('[data-testid="photo-library"] .log-month').count() >= 2, "grouped by month");

  // Large view: Newer / Older, then Open brew → the brew page, Back → the Photos view again.
  await tiles.first().click();
  const viewer = p.getByTestId("photo-viewer");
  await viewer.waitFor();
  check((await viewer.innerText()).includes("Photo Test Latte"), "the large view names the coffee");
  check(await p.getByRole("button", { name: "Newer photo" }).isDisabled(), "Newer is off on the newest photo");
  await p.getByRole("button", { name: "Older photo" }).click();
  check(/photo 2 of 2/.test(await viewer.innerText()), "Older steps to the next photo");
  await p.keyboard.press("ArrowLeft");
  check(/photo 1 of 2/.test(await viewer.innerText()), "← steps back");
  await p.getByTestId("photo-open-brew").click();
  await p.waitForURL(new RegExp(`#/brew/log/brew-${newer.id}$`));
  check(true, "Open brew goes to the brew's page");
  check(await p.getByRole("dialog").count() === 0, "no dialog left open over it");
  await p.locator("button.back-btn").first().click();
  await tiles.first().waitFor();
  check(await p.getByTestId("photo-library").count() === 1, "Back returns to the Photos view");

  // The log's search narrows the photos; the view is remembered.
  await p.getByLabel("Search your log").fill("Photo Test Older");
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="photo-tile"]').length === 1);
  check(await tiles.count() === 1, "search narrows the photos");
  await p.getByLabel("Search your log").fill("");
  await p.reload();
  await tiles.first().waitFor();
  check(true, "Photos stays the view after a reload");
  check(await p.getByTestId("log-view-photos").getAttribute("aria-pressed") === "true", "the switch is a pressed button");
  check(/rated 4\.5 stars/.test(await tiles.first().getAttribute("aria-label")), "a tile's name includes its rating");

  // At the end, focus moves to the button that still works; the open photo comes back after a reload (a fold).
  await p.getByLabel("Search your log").fill("Photo Test Latte");
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="photo-tile"]').length === 2);
  await tiles.first().click();
  await viewer.waitFor();
  await p.getByRole("button", { name: "Older photo" }).focus();
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => /photo 2 of 2/.test(document.querySelector('[data-testid="photo-viewer"]')?.textContent ?? ""));
  check(await p.evaluate(() => document.activeElement?.getAttribute("aria-label")) === "Newer photo", "Older disabled at the end: focus moves to Newer");
  await p.reload();
  await viewer.waitFor({ timeout: 5000 }).catch(() => {});
  check(await viewer.count() === 1 && /photo 2 of 2/.test(await viewer.innerText()), "the viewer reopens on the same photo after a reload");
  // Short landscape: the photo stays large, beside its caption.
  await p.setViewportSize({ width: 667, height: 375 });
  await p.waitForTimeout(300);
  const size = await viewer.locator("img").boundingBox();
  check(size && size.height >= 180, `a full-screen photo stays large in short landscape (${Math.round(size?.height ?? 0)} px tall)`);
  await p.setViewportSize({ width: 390, height: 664 });
  await p.locator("button.back-btn").first().click();
  await viewer.waitFor({ state: "detached" });
  await p.getByLabel("Search your log").fill("");

  // Times with different offsets sort by the instant: B (23:30 UTC) is newer than A (01:00 at +04:00 = 21:00 UTC).
  await api("POST", "/api/brews", { ...base, coffee: "Offset Test A", photos: [await upload()], brewedAt: "2026-12-01T01:00:00+04:00" });
  await api("POST", "/api/brews", { ...base, coffee: "Offset Test B", photos: [await upload()], brewedAt: "2026-11-30T23:30:00Z" });
  await p.reload();
  await p.getByLabel("Search your log").fill("Offset Test");
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="photo-tile"]').length === 2);
  check(/Offset Test B/.test(await tiles.first().getAttribute("aria-label")), "photos sort by the instant, not the text");
  await p.getByLabel("Search your log").fill("");

  await p.getByTestId("log-view-list").click();
  await p.locator('[data-testid^="brew-"]').first().waitFor();
  check(await p.getByTestId("photo-library").count() === 0, "List brings the journal back");
} catch (e) {
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  check(false, `unexpected: ${e.message}`);
} finally {
  check(!errors.length, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
}
