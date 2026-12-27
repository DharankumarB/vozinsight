/** TEMPORARY diagnostic — deleted once the browser suite is green. */
import { chromium } from 'playwright';

const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const PASSWORD = process.env.E2E_PASSWORD || 'E2eTestPassword!234';
const WEB = process.env.E2E_WEB_URL || 'http://localhost:5173';
const out = [];

const browser = await chromium.launch();
const page = await browser.newPage();

// Capture the most recent worksheet read so the server's answer is visible.
let rowsResponse = null;
page.on('response', async (response) => {
  if (!response.url().includes('/rows')) return;
  try {
    const json = await response.json();
    const first = json.rows?.[0];
    rowsResponse = JSON.stringify({
      status: response.status(),
      row0: first ? { rowIndex: first.rowIndex, city: first.rowData?.City, formulas: first.formulas } : null,
      formulaValues: json.formulaValues,
    });
  } catch {
    /* ignore */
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

  // Dump the DOM row order as the grid actually renders it.
  const domRows = await page.locator('tr.sheet-row').evaluateAll((rows) =>
    rows.slice(0, 4).map((row) => ({
      gutter: row.querySelector('.sheet-row-header span')?.textContent,
      first: row.querySelector('.sheet-cell-value')?.textContent,
    })),
  );
  out.push(`domRows=${JSON.stringify(domRows)}`);

  const firstRow = page.locator('tr.sheet-row').first();
  await firstRow.locator('td.sheet-cell').first().click();
  out.push(`addressSpan=${JSON.stringify(await page.locator('.sheet-formula-address').innerText())}`);

  const bar = page.getByLabel('Formula bar', { exact: true });
  out.push(`barBefore=${JSON.stringify(await bar.inputValue())}`);

  const cell = firstRow.locator('td.sheet-cell').first().locator('.sheet-cell-value');
  await bar.fill('=2+3');
  await bar.press('Enter');
  await page.waitForTimeout(5000);

  out.push(`cellAfter=${JSON.stringify(await cell.innerText())}`);
  out.push(`hasFormulaBadge=${await page.locator('.sheet-formula-badge').count()}`);
  out.push(`domRowsAfter=${JSON.stringify(await page.locator('tr.sheet-row').evaluateAll((rows) => rows.slice(0, 4).map((row) => ({
    gutter: row.querySelector('.sheet-row-header span')?.textContent,
    first: row.querySelector('.sheet-cell-value')?.textContent,
  }))))}`);

  // What the server actually returned on the last /rows read.
  if (rowsResponse) out.push(`serverAfter=${rowsResponse}`);
} catch (e) {
  out.push(`FATAL ${String(e.message).split('\n').slice(0, 5).join(' | ')}`);
}

console.log(`::error title=DIAG::${out.join(' /// ').slice(0, 1700)}`);
await browser.close();
