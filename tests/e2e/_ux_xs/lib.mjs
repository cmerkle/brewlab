import fs from "node:fs";
import { chromium, devices } from "playwright";
export const base = process.env.BASE, out = process.env.OUT;
export const browser = await chromium.launch();
export const page = await (await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 466, height: 678 }, deviceScaleFactor: 1 })).newPage();
page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
page.setDefaultTimeout(7000);
export const api = async (m, p, b) => { const r = await fetch(`${base}/api/${p}`, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); const t = await r.text(); if (!r.ok) console.log(m, p, r.status, t.slice(0, 200)); try { return JSON.parse(t); } catch { return t; } };
let n = 0;
/** tall = the whole screen in one picture; inner = also on the unfolded screen. */
export const shot = async (name, { tall = 0, inner = false } = {}) => {
  const f = `${out}/${String(++n).padStart(2, "0")}-${name}`;
  await page.waitForTimeout(250);
  if (tall) await page.setViewportSize({ width: 466, height: tall }), await page.waitForTimeout(200);
  await page.screenshot({ path: `${f}.png` });
  if (inner) { await page.setViewportSize({ width: 890, height: 626 }); await page.waitForTimeout(250); await page.screenshot({ path: `${f}-inner.png` }); }
  await page.setViewportSize({ width: 466, height: 678 }); await page.waitForTimeout(150);
};
export const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.waitForTimeout(400); };
export const btn = (name, exact = true) => page.getByRole("button", { name, exact });
export const back = () => page.getByRole("button", { name: "Back", exact: true }).last().click();
export const run = async (fn) => { try { await fn(); console.log("DONE"); } catch (e) { console.log("STOPPED:", e.message.slice(0, 600)); await page.screenshot({ path: `${out}/zz-stopped.png` }); } finally { await browser.close(); } };
