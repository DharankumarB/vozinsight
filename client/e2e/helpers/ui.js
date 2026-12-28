import { expect } from '@playwright/test';

/**
 * Shared browser helpers.
 *
 * `worksheet.spec.js` and `realApi.spec.js` both drive the real frontend against
 * the real API, so they need the same two things: a way to sign in with the
 * test-only E2E account, and a way to notice a problem the page would otherwise
 * swallow. Keeping them here means a change to how the suite authenticates or
 * how it judges a browser problem is made once.
 */

export const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
export const PASSWORD = process.env.E2E_PASSWORD || 'E2eTestPassword!234';

/**
 * Collects console errors, page errors and failed network requests.
 *
 * HTTP status is judged from the response, not from the browser's console text:
 * a 401 from /auth/me is the app probing for a session before login and is the
 * expected answer, while the console only reports "Failed to load resource"
 * without saying which URL failed.
 */
export function observe(page, problems) {
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // Network-level failures are covered by the response handler below, which
    // knows the URL and status; the console text does not.
    if (message.text().includes('Failed to load resource')) return;
    problems.push(`console.error: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    // A favicon 404 is noise, not a defect.
    if (request.url().includes('favicon')) return;
    const failure = request.failure();
    const errorText = failure?.errorText || '';
    // Navigating away aborts in-flight requests: the dashboard's `/health` and
    // `/datasets` calls are cancelled when the test moves on to the worksheet.
    // An aborted request is not a failed resource, and counting it made this
    // suite fail at random — the same commit passed in one run and failed in
    // another. Everything else is still reported, with the reason.
    if (/ERR_ABORTED|ERRCanceled|net::ERR_ABORTED/i.test(errorText)) return;
    problems.push(`requestfailed: ${request.method()} ${request.url()} (${errorText || 'unknown reason'})`);
  });
  page.on('response', (response) => {
    const url = response.url();
    if (url.includes('/auth/me') && response.status() === 401) return;
    if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${url}`);
  });
}

/** Signs in through the real login form with the test-only E2E account. */
export async function login(page) {
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(EMAIL);
  await page.getByPlaceholder('Enter your password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30_000 });
}

/**
 * Opens a worksheet by dataset id, without going through the dashboard.
 *
 * The profile page only exposes the VozGrid link once a dataset has been
 * profiled, and a fixture dataset is deliberately not profiled. The worksheet
 * route itself needs no profile, so navigating straight to it is both shorter
 * and independent of what else the dashboard happens to list.
 */
export async function openWorksheetById(page, datasetId) {
  await page.goto(`/datasets/${datasetId}/spreadsheet`);
  await page.getByRole('grid').waitFor({ timeout: 30_000 });
}

/** The address the worksheet itself reports for the selected cell. */
export async function readAddress(page) {
  return (await page.locator('.sheet-formula-address').innerText()).trim();
}

/** The row number a rendered row header shows, which is `rowIndex + 1`. */
export function rowNumberOf(rowLocator) {
  return rowLocator
    .locator('.sheet-row-header span')
    .first()
    .innerText()
    .then((text) => text.trim());
}

/**
 * Locates a cell by the row number its own header renders.
 *
 * The grid virtualises its rows, so the rendered row order and the row index
 * behind a click can differ. Reading the number off the row that was actually
 * clicked removes any dependence on how the two are derived, so a mismatch can
 * never make a test assert against the wrong cell.
 */
export function cellAtRow(page, rowNumber, columnIndex = 0) {
  return page
    .locator(`tr.sheet-row:has(.sheet-row-header span:text-is("${rowNumber}"))`)
    .locator('td.sheet-cell')
    .nth(columnIndex);
}

export { expect };
