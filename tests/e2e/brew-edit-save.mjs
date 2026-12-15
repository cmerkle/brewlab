// Saving an existing brew keeps its editor open and suggestions use saved changes.
// Run against a throwaway demo-data instance: BASE=http://localhost:3103 node brew-edit-save.mjs
import assert from 'node:assert/strict';
import { chromium, webkit, devices } from 'playwright';

const base = process.env.BASE ?? 'http://localhost:3103';
const api = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
const page = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage();
try {
  const settings = (await api('GET', '/api/setup')).settings.brewAdvice;
  await api('PUT', '/api/settings', { brewAdvice: { ...settings, enabled: true, useAi: false } });
  const brew = (await api('GET', '/api/brews'))[0];
  await page.goto(`${base}/#/brew/log`);
  await page.locator(`[data-testid="brew-${brew.id}"]`).getByTestId('brew-details-open').click();
  await page.getByTestId('brew-rate').click();
  await page.locator('#bd-notes').fill('Tasted after brewing');
  // The server normalizes tags to lowercase; the saved form must accept that normalization.
  await page.locator('#bd-taste').fill('Sour');
  await page.locator('#bd-taste').press('Enter');
  await page.locator('#bd-process').fill('Fast Drawdown');
  await page.locator('#bd-process').press('Enter');
  const ask = page.getByTestId('brew-details').getByTestId('advice-ask');
  await ask.waitFor();
  assert.equal(await ask.isDisabled(), true);
  await page.getByTestId('save-rating').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="save-rating"]')?.disabled);
  assert.equal(await page.getByTestId('brew-details').isVisible(), true);
  assert.equal((await api('GET', '/api/brews')).find(b => b.id === brew.id).notes, 'Tasted after brewing');
  assert.deepEqual((await api('GET', '/api/brews')).find(b => b.id === brew.id).tasteTags, ['sour']);
  assert.equal(await ask.isEnabled(), true);
  const suggestion = page.waitForResponse(r => r.url().endsWith(`/api/brews/${brew.id}/suggestion`) && r.request().method() === 'POST');
  await ask.click();
  assert.equal((await suggestion).ok(), true);
  await page.getByTestId('advice-again').waitFor();
  await page.getByTestId('edit-brew').last().click() // the dialog's (the page behind it has one too);
  await page.locator('#bl-notes').fill('Updated tasting notes');
  const again = page.getByTestId('advice-again');
  await again.waitFor();
  assert.equal(await again.isDisabled(), true);
  await page.getByRole('button', { name: 'Save brew' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="advice-again"]')?.disabled);
  assert.equal(await page.getByTestId('brew-form').isVisible(), true);
  assert.equal((await api('GET', '/api/brews')).find(b => b.id === brew.id).notes, 'Updated tasting notes');
  const refreshed = page.waitForResponse(r => r.url().endsWith(`/api/brews/${brew.id}/suggestion`) && r.request().method() === 'POST');
  await again.click();
  assert.equal((await refreshed).ok(), true);
  console.log('Brew details and full editor stay open after saving; suggestions use the saved brew.');
  await api('PUT', '/api/settings', { brewAdvice: settings });
} finally { await browser.close(); }
