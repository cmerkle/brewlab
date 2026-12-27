// Run against a disposable install with demo data: on a coffee's page Freshness and Remaining sit side by side on every screen, at the same height.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const bag = (await (await fetch(`${base}/api/inventory`)).json()).find((b) => b.status === "open" && b.roastDate && b.remainingG != null);
const ago = (d) => new Date(Date.now() - d * 86400000).toLocaleDateString("en-CA");
const json = { "content-type": "application/json" };
// Open but not past the rule of thumb: the days to go show as a whole number.
const made = await (await fetch(`${base}/api/inventory`, { method: "POST", headers: json, body: JSON.stringify({ name: "Pair test", roaster: "Example Roasters", roastLevel: "Medium-light", roastDate: ago(34), openedDate: ago(17), amountG: 340 }) })).json();
const browser = await chromium.launch();
try {
  for (const [width, height] of [[320, 568], [388, 678], [393, 852], [466, 678], [678, 466], [932, 678], [1280, 800]]) {
    for (const id of [bag.id, made.id]) {
    const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 })).newPage();
    await page.goto(`${base}/#/brew/stash/bag-${id}`);
    const pair = page.locator(".coffee-condition"); await page.getByTestId("coffee-freshness").waitFor(); await page.getByTestId("bag-remaining").first().waitFor();
    const [a, b, box] = await pair.evaluate((n) => [...n.children, n].map((e) => { const r = e.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, height: r.height }; }));
    assert.equal(await pair.locator(":scope > *").count(), 2);
    assert.ok(Math.abs(a.top - b.top) < 1 && b.left >= a.right, `${width}px: side by side`);
    assert.ok(Math.abs(a.height - b.height) < 1, `${width}px: the same height`); assert.ok(b.right <= box.right + 1 && b.right >= box.right - 1, `${width}px: they fill the row`);
    if (process.env.SHOTS && width === 388 && id === made.id) { await pair.evaluate((e) => e.scrollIntoView({ block: "center" })); await page.screenshot({ path: `${process.env.SHOTS}/pair.png` }); }
    // The card is short: what the days rest on is behind its ⓘ.
    const card = page.getByTestId("coffee-freshness");
    assert.ok(await card.locator("p:visible").count() <= 2, "two lines under the bar at most");
    const lines = await card.locator("p:visible").evaluateAll((ps) => ps.map((p) => [p.textContent, Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight))]));
    for (const [text, n] of lines) { if (width > 320) assert.equal(n, 1, `${width}px: "${text}" fits on one line`); assert.doesNotMatch(text, /\d\.\d/, "whole numbers"); }
    if (id === made.id) assert.deepEqual(lines.map(([t]) => t), ["Day 34 · peak", "Open 17 days"]);
    await card.getByRole("button", { name: "More info" }).click();
    assert.match(await card.locator(".info-panel").innerText(), /Days are counted from the roast date/);
    assert.doesNotMatch(await card.innerText(), /\d\.\d{2}/, "nothing unrounded");
    if (id === made.id) assert.match(await card.getByTestId("coffee-open-left").innerText(), /: 1[23] days to go\.$/);
    if (process.env.SHOTS && width === 388 && id === made.id) await page.screenshot({ path: `${process.env.SHOTS}/pair-info.png` });
    await page.close();
    }
  }
  console.log("Coffee page: Freshness and Remaining side by side at every width.");
} finally { await browser.close(); await fetch(`${base}/api/inventory/${made.id}`, { method: "DELETE" }); }
