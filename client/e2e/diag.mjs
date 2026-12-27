/** TEMPORARY diagnostic — deleted once the browser suite is green. */
import { chromium } from 'playwright';

const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const PASSWORD = process.env.E2E_PASSWORD || 'E2eTestPassword!234';
const WEB = process.env.E2E_WEB_URL || 'http://localhost:5173';
const out = [];

const browser = await chromium.launch();
const page = await browser.newPage();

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

  const rows = page.locator('tr.sheet-row');
  const count = await rows.count();
  out.push(`rowCount=${count}`);

  // Click each of the first three rendered rows and see which address the
  // selection reports. If the address does not follow the row, the click is
  // not reaching the cell.
  for (let i = 0; i < Math.min(3, count); i += 1) {
    const row = rows.nth(i);
    const gutter = (await row.locator('.sheet-row-header span').first().innerText()).trim();
    const first = (await row.locator('td.sheet-cell').first().locator('.sheet-cell-value').innerText()).trim();
    await row.locator('td.sheet-cell').first().click();
    await page.waitForTimeout(250);
    const address = await page.locator('.sheet-formula-address').innerText();
    const bar = await page.getByLabel('Formula bar', { exact: true }).inputValue();
    out.push(`row${i}: gutter=${gutter} first=${JSON.stringify(first)} -> address=${JSON.stringify(address)} bar=${JSON.stringify(bar)}`);
  }

  // Now write a formula into whichever cell is selected and watch it.
  const address = await page.locator('.sheet-formula-address').innerText();
  const bar = page.getByLabel('Formula bar', { exact: true });
  await bar.fill('=2+3');
  await bar.press('Enter');
  await page.waitForTimeout(4000);
  out.push(`afterWrite address=${JSON.stringify(address)} addressSpan=${JSON.stringify(await page.locator('.sheet-formula-address').innerText())}`);
  out.push(`formulaBadges=${await page.locator('.sheet-formula-badge').count()}`);
  out.push(`values=${JSON.stringify(await page.locator('tr.sheet-row').evaluateAll((rs) => rs.slice(0, 4).map((r) => ({
    gutter: r.querySelector('.sheet-row-header span')?.textContent,
    v: r.querySelector('.sheet-cell-value')?.textContent,
  }))))}`);
  out.push(`notice=${JSON.stringify(await page.locator('.spreadsheet-notice').allInnerTexts())}`);
} catch (e) {
  out.push(`FATAL ${String(e.message).split('\n').slice(0, 5).join(' | ')}`);
}

console.log(`::error title=DIAG::${out.join(' /// ').slice(0, 1700)}`);
await browser.close();
