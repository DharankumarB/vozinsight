/**
 * TEMPORARY diagnostic — reproduces the browser E2E steps and reports exactly
 * where they break. Deleted once the suite is green.
 */
import { chromium } from 'playwright';

const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const PASSWORD = process.env.E2E_PASSWORD || 'E2eTestPassword!234';
const WEB = process.env.E2E_WEB_URL || 'http://localhost:5173';
const out = [];

const browser = await chromium.launch();
const page = await browser.newPage();
page.on('console', (m) => { if (m.type() === 'error') out.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => out.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) out.push(`HTTP ${r.status()} ${r.url()}`); });

try {
  await page.goto(`${WEB}/login`);
  await page.getByPlaceholder('you@company.com').fill(EMAIL);
  await page.getByPlaceholder('Enter your password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 30_000 });
  out.push(`logged in at ${new URL(page.url()).pathname}`);

  await page.goto(`${WEB}/`);
  const card = page.locator('.dataset-item').filter({ hasText: 'E2E Policies' });
  await card.waitFor({ timeout: 30_000 });
  const href = await card.getByRole('link', { name: 'View profile' }).getAttribute('href');
  const id = String(href || '').split('/').filter(Boolean).pop();
  out.push(`dataset id ${id}`);

  await page.goto(`${WEB}/datasets/${id}/spreadsheet`);
  await page.getByRole('grid').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(3000);
  out.push(`gridcells=${await page.getByRole('gridcell').count()}`);
  out.push(`cellValues=${await page.locator('.sheet-cell-value').count()}`);
  out.push(`statusbar=${(await page.locator('.sheet-grid-statusbar').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120)}`);

  await page.getByRole('button', { name: 'Filter Premium' }).click();
  const dlg = page.getByRole('dialog', { name: 'Filter Premium' });
  await dlg.waitFor({ timeout: 15_000 });
  const sel = dlg.locator('select').first();
  out.push(`dialogs=${await page.getByRole('dialog').count()}`);
  out.push(`selects=${await dlg.locator('select').count()}`);
  out.push(`visible=${await sel.isVisible()} enabled=${await sel.isEnabled()}`);
  out.push(`options=${JSON.stringify(await sel.locator('option').allTextContents())}`);
  out.push(`bbox=${JSON.stringify(await sel.boundingBox())}`);
  try {
    await sel.selectOption('greaterThan', { timeout: 5000 });
    out.push('selectOption OK');
  } catch (e) {
    out.push(`selectOption FAILED: ${String(e.message).split('\n').slice(0, 6).join(' | ')}`);
  }
} catch (e) {
  out.push(`FATAL ${String(e.message).split('\n').slice(0, 6).join(' | ')}`);
}

console.log(`::error title=DIAG::${out.join(' /// ').slice(0, 1700)}`);
await browser.close();
