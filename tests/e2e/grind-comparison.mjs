// Run against an isolated demo instance: BASE=http://127.0.0.1:3164 node grind-comparison.mjs
import assert from 'node:assert/strict';
import { chromium, webkit, devices } from 'playwright';
const base = process.env.BASE || 'http://127.0.0.1:3164';
const response = await fetch(`${base}/api/gear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: `Comparison test grinder ${Date.now()}`, type: 'grinder', units: 'clicks', grindRanges: { methods: { pourover: { low: 20, high: 30 } }, unsupported: ['espresso'] }, rangeInfo: { estimated: ['pourover'] } }) });
assert.equal(response.status, 200);
const gear = await response.json();
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'] });
const p = await ctx.newPage();
try {
  await p.goto(`${base}/#/brew/guide`);
  await p.getByRole('button', { name: 'Compare grinders' }).click();
  const table = p.getByTestId('guide-comparison');
  await table.waitFor();
  assert.match(await table.locator(`[data-grinder="${gear.id}"][data-method="pourover"]`).innerText(), /20–30.*est\./);
  assert.match(await table.getByRole('columnheader', { name: gear.name }).innerText(), /clicks/);
  assert.equal(await table.locator(`[data-grinder="${gear.id}"][data-method="espresso"]`).innerText(), '—');
  assert.equal(await table.locator(`[data-grinder="${gear.id}"][data-method="moka"]`).innerText(), 'No range');
  const size = await table.locator('[role="region"]').evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth, page: document.documentElement.scrollWidth, viewport: innerWidth }));
  assert.ok(size.scroll > size.width, 'comparison table scrolls inside its region');
  assert.ok(size.page <= size.viewport, 'page has no horizontal overflow');
  await p.reload();
  await p.getByTestId('guide-comparison').waitFor();
  await p.getByRole('button', { name: 'By grinder' }).click();
  assert.equal(await p.getByTestId('guide-comparison').count(), 0);
  console.log('Comparison ranges, estimates, unsupported/missing methods, mobile scrolling and view preference passed.');
} finally { await ctx.close(); await browser.close(); }
