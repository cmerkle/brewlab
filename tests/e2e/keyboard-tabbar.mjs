// The on-screen keyboard keeps the tab bar behind it (html.keyboard hides the bar) instead of the bar riding up above it.
// A real keyboard can't be opened here; shrinking the screen while a field has focus is what Android does (iOS shrinks only
// the visual viewport, which the hook reads too). Run on a disposable install with demo data: BASE=… node keyboard-tabbar.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const page = await ctx.newPage();
const { width, height } = page.viewportSize();
const nav = page.getByRole("navigation", { name: "Main" });
let n = 0;
const ok = (m) => { n++; console.log(`  ✓ ${m}`); };
try {
  await page.goto(`${base}/#/brew/recipes`);
  await nav.waitFor();
  const search = page.getByRole("searchbox").first();
  await search.focus();
  await page.waitForTimeout(200);
  assert.ok(await nav.isVisible(), "focus alone (a hardware keyboard) keeps the bar");
  ok("a focused field without a keyboard keeps the tab bar");
  await page.setViewportSize({ width, height: height - 300 });
  await page.waitForFunction(() => document.documentElement.classList.contains("keyboard"));
  assert.equal(await nav.isVisible(), false);
  ok("the keyboard opening hides the tab bar");
  await search.blur();
  await page.setViewportSize({ width, height });
  await page.waitForFunction(() => !document.documentElement.classList.contains("keyboard"));
  assert.ok(await nav.isVisible());
  ok("closing it brings the bar back");
  // Rotating (width changes) isn't the keyboard.
  await page.setViewportSize({ width: height, height: width });
  await page.waitForTimeout(300);
  assert.ok(await nav.isVisible(), "a rotation keeps the bar");
  ok("a rotation without a focused field keeps the bar");
  // A checkbox focused while the screen shrinks isn't typing.
  console.log(`keyboard-tabbar: ${n} passed`);
} finally { await browser.close(); }
