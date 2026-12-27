/** TEMPORARY diagnostic — deleted once the browser suite is green. */
import { chromium } from 'playwright';

const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const PASSWORD = process.env.E2E_PASSWORD || 'E2eTestPassword!234';
const WEB = process.env.E2E_WEB_URL || 'http://localhost:5173';
const out = [];

const browser = await chromium.launch();
const page = await browser.newPage();
page.on('response', async (r) => {
  if (r.url().includes('/cells') || r.url().includes('/rows')) {
    let body = '';
    try { body = (await r.text()).slice(0, 200); } catch { body = '(unreadable)'; }
    out.push(`RESP ${r.status()} ${r.url().replace(WEB, '')} :: ${body.replace(/\s+/g, ' ')}`);
  }
});

try {
  await page.goto(`${WEB}/login`);
  await page.getByPlaceholder('you@company.com').fill(EMAIL);
  await page.getByPlaceholder('Enter your password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 30_000 });

  await page.goto(`${WEB}/`);
  const card = page.locator('.dataset-item').filter({ hasText: 'E2E Policies' });
  await card.waitFor({ timeout: 30_000 });
  const href = await card.getByRole('link', { name: 'View profile' }).getAttribute('href');
  const id = String(href || '').split('/').filter(Boolean).pop();
  await page.goto(`${WEB}/datasets/${id}/spreadsheet`);
  await page.getByRole('grid').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(4000);
  out.push(`loaded cells=${await page.locator('.sheet-cell-value').count()}`);

  // --- formula flow -------------------------------------------------------
  await page.getByRole('gridcell').first().click();
  const bar = page.getByLabel('Formula bar');
  out.push(`barBefore=${JSON.stringify(await bar.inputValue())}`);
  await bar.fill('=2+3');
  await bar.press('Enter');
  await page.waitForTimeout(5000);
  out.push(`cellAfter=${JSON.stringify(await page.getByRole('gridcell').first().locator('.sheet-cell-value').innerText())}`);
  out.push(`barAfter=${JSON.stringify(await bar.inputValue())}`);
  out.push(`errorBanner=${JSON.stringify(await page.locator('.spreadsheet-error').innerText().catch(() => '(none)'))}`);

  // --- ribbon sort flow ---------------------------------------------------
  await page.getByRole('tablist', { name: 'VozGrid ribbon' }).getByRole('tab', { name: 'Data', exact: true }).click();
  const sortBtn = page.getByRole('tabpanel').getByRole('button', { name: 'Sort Ascending', exact: true });
  out.push(`sortBtnDisabled=${await sortBtn.isDisabled()}`);
  await sortBtn.click();
  await page.waitForTimeout(4000);
  out.push(`sortIndicators=${await page.locator('.sheet-col-sort').count()}`);
  out.push(`sortStatus=${JSON.stringify((await page.locator('.sheet-sort-indicator').innerText().catch(() => '(none)')).slice(0, 120))}`);
} catch (e) {
  out.push(`FATAL ${String(e.message).split('\n').slice(0, 5).join(' | ')}`);
}

console.log(`::error title=DIAG::${out.join(' /// ').slice(0, 1700)}`);
await browser.close();
