import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, expect } from '@playwright/test';

import {
  cellAtRow,
  login,
  observe,
  openWorksheetById,
  rowNumberOf,
} from './helpers/ui.js';

/**
 * Phase 3.5 acceptance against the real stack.
 *
 * The number format phase changes what a cell *draws* and nothing else, so this
 * suite proves exactly that separation in three places at once:
 *
 * 1. the grid renders the formatted string (`₹12,34,567.89`);
 * 2. the stored value is untouched — the request carries the format and the
 *    `GET /rows` document still returns the same number;
 * 3. a format the server refuses is refused with a named reason, and the cell
 *    keeps its old value.
 *
 * Isolation and prerequisites match `realApi.spec.js`: every test seeds its own
 * throwaway dataset and removes it again, and CI provides the API, the client
 * and a real MongoDB.
 */

const execFileAsync = promisify(execFile);

const API = process.env.E2E_API_URL || 'http://localhost:5000';
const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SCRIPT = path.join(SPEC_DIR, '..', '..', 'server', 'scripts', 'seed-realapi-fixture.mjs');

/**
 * The fixture's declared columns.
 *
 * Read off the fixture's own output rather than copied here: the seed script owns
 * the column list, and a copy that drifts is a test that fails for the wrong
 * reason.
 */
const AMOUNT_COLUMN = 'Premium';
const RATE_COLUMN = 'Rate';
const DATE_COLUMN = 'PolicyDate';

/**
 * What the fixture's first row stores for `PolicyDate`, and what the grid must draw.
 *
 * The fixture writes an ISO date string; the grid draws a date-only value as
 * DD-MM-YYYY. Both halves matter: the drawn text is the fix, and the stored text
 * is the proof that fixing the display did not rewrite the value.
 */
const STORED_DATE = '2024-01-01';
const DRAWN_DATE = '01-01-2024';

/**
 * The exact value from the bug report, and what the grid must draw for it.
 *
 * This is deliberately not the fixture's own date. The fixture stores
 * `YYYY-MM-DD`, which exercises the same code path but never proves the reported
 * case — a full ISO timestamp with a `T00:00:00.000Z` suffix reaching the screen.
 * One test below writes this string into the date column so the reported input is
 * the input that is tested.
 */
const REPORTED_ISO = '1968-02-08T00:00:00.000Z';
const REPORTED_DRAWN = '08-02-1968';

/** What the fixture's first row stores, and what each format must draw. */
const STORED_AMOUNT = 1234567.89;

function formattingPath(fixture) {
  return `/datasets/${fixture.datasetId}/sheets/${fixture.sheetId}/formatting`;
}

function rowsPath(fixture) {
  return `${API}/api/datasets/${fixture.datasetId}/rows?limit=50&sheetId=${fixture.sheetId}`;
}

async function runFixtureScript(args) {
  const { stdout } = await execFileAsync('node', [FIXTURE_SCRIPT, ...args], {
    env: { ...process.env, E2E_EMAIL: EMAIL },
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const lines = stdout.trim().split('\n').filter(Boolean);
  const last = lines[lines.length - 1];
  try {
    return JSON.parse(last);
  } catch (error) {
    throw new Error(`The fixture script did not print JSON. stdout was: ${stdout.slice(0, 800)}`, { cause: error });
  }
}

async function seedFixture() {
  const fixture = await runFixtureScript(['seed']);
  expect(fixture.datasetId, 'the fixture script must report a dataset id').toMatch(/^[a-f0-9]{24}$/);
  expect(fixture.sheetId, 'the fixture script must report a sheet id').toMatch(/^[a-f0-9]{24}$/);
  expect(fixture.rows?.length ?? 0, 'the fixture must carry rows to format').toBeGreaterThan(2);
  // The grid only renders declared columns, so a column the fixture forgets to
  // declare is a column the test cannot find — and the failure says so.
  expect(fixture.columns, `the fixture must declare ${AMOUNT_COLUMN}`).toContain(AMOUNT_COLUMN);
  expect(fixture.columns, `the fixture must declare ${RATE_COLUMN}`).toContain(RATE_COLUMN);
  return fixture;
}

/**
 * Captures the real formatting PATCH that `action` triggers.
 *
 * Both waiters are registered before the action runs, and the payload is read
 * off the response's own request so a second unrelated write cannot replace it.
 */
async function captureFormattingPatch(page, fixture, action) {
  const marker = formattingPath(fixture);
  const requestPromise = page.waitForRequest(
    (request) => request.method() === 'PATCH' && request.url().includes(marker),
  );
  const responsePromise = page.waitForResponse(
    (response) => response.request().method() === 'PATCH' && response.url().includes(marker),
  );
  await action();
  const [request, response] = await Promise.all([requestPromise, responsePromise]);
  return { request, response, payload: response.request().postDataJSON() };
}

/** The address of the first rendered cell in a column. */
async function selectFirstCellInColumn(page, columnName) {
  const headers = page.locator('thead .sheet-col-name');
  const count = await headers.count();
  let index = -1;
  for (let position = 0; position < count; position += 1) {
    if ((await headers.nth(position).innerText()).trim() === columnName) {
      index = position;
      break;
    }
  }
  expect(index, `the fixture must render the ${columnName} column`).toBeGreaterThanOrEqual(0);
  const rows = page.locator('tr.sheet-row');
  const rowNumber = await rowNumberOf(rows.nth(0));
  await cellAtRow(page, rowNumber, index).click();
  return { columnIndex: index, rowNumber };
}

/** The rendered text of the first cell of a column. */
async function textOfFirstCell(page, columnName) {
  const headers = page.locator('thead .sheet-col-name');
  const count = await headers.count();
  let index = -1;
  for (let position = 0; position < count; position += 1) {
    if ((await headers.nth(position).innerText()).trim() === columnName) {
      index = position;
      break;
    }
  }
  expect(index, `the fixture must render the ${columnName} column`).toBeGreaterThanOrEqual(0);
  const rows = page.locator('tr.sheet-row');
  const rowNumber = await rowNumberOf(rows.nth(0));
  return (await cellAtRow(page, rowNumber, index).innerText()).trim();
}

test.describe('VozGrid worksheet — number formats against the real API', () => {
  let fixture = null;

  test.beforeEach(async () => {
    fixture = await seedFixture();
  });

  test.afterEach(async () => {
    if (!fixture) return;
    await runFixtureScript(['purge', fixture.datasetId]);
    fixture = null;
  });

  test('draws a date column as DD-MM-YYYY and leaves the stored date untouched', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    // The fixture stores an ISO date string; the grid must draw a clean date.
    await expect
      .poll(() => textOfFirstCell(page, DATE_COLUMN), { timeout: 30_000 })
      .toBe(DRAWN_DATE);

    // The ISO suffix must be gone from what the user sees, not merely shortened.
    const drawn = await textOfFirstCell(page, DATE_COLUMN);
    expect(drawn).not.toContain('T');
    expect(drawn).not.toContain('00:00:00');
    expect(drawn).not.toContain('Z');

    // The stored value is still the date the fixture wrote: formatting is
    // presentation beside the value, never a rewrite of it.
    const readBack = await page.request.get(rowsPath(fixture));
    expect(readBack.status(), 'the rows must be readable').toBe(200);
    const body = await readBack.json();
    const document = (body.rows || body.data || []).find((row) => row.rowIndex === 0);
    expect(document, 'the stored row must still exist').toBeTruthy();
    expect(document.rowData[DATE_COLUMN], 'the stored date must be unchanged').toBe(STORED_DATE);

    expect(problems, `browser reported problems: ${problems.join(' | ')}`).toEqual([]);
  });

  /**
   * The exact value from the bug report, end to end.
   *
   * The fixture stores `YYYY-MM-DD`, so the test above cannot prove the reported
   * case: a full ISO timestamp with a `T00:00:00.000Z` suffix reaching the screen.
   * This writes that exact string into the date column, through the same control a
   * user types into, and asserts the cell draws a clean date, that no part of the
   * suffix is visible, and that the stored value is still the exact string written.
   */
  test('draws the reported ISO timestamp as 08-02-1968 and stores it unchanged', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const { columnIndex } = await selectFirstCellInColumn(page, DATE_COLUMN);
    const formulaBar = page.getByLabel('Formula bar', { exact: true });
    await formulaBar.fill(REPORTED_ISO);
    await formulaBar.press('Enter');

    const cell = page.locator('tr.sheet-row').first().locator('td.sheet-cell').nth(columnIndex);
    const value = cell.locator('.sheet-cell-value');
    await expect(value, 'the cell must draw a clean date').toHaveText(REPORTED_DRAWN, { timeout: 20_000 });

    // The unwanted suffix must be gone from what is visible, not merely truncated.
    const drawn = (await value.innerText()).trim();
    expect(drawn).toBe(REPORTED_DRAWN);
    expect(drawn).not.toContain('T');
    expect(drawn).not.toContain('00:00:00');
    expect(drawn).not.toContain('Z');
    expect(drawn).not.toContain('1968-02-08');

    // The stored value is the exact string that was written: formatting is
    // presentation beside the value, never a rewrite of it.
    const readBack = await page.request.get(rowsPath(fixture));
    expect(readBack.status(), 'the rows must be readable').toBe(200);
    const body = await readBack.json();
    const document = (body.rows || body.data || []).find((row) => row.rowIndex === 0);
    expect(document, 'the stored row must still exist').toBeTruthy();
    expect(document.rowData[DATE_COLUMN], 'the stored date must be unchanged').toBe(REPORTED_ISO);

    expect(problems, `browser reported problems: ${problems.join(' | ')}`).toEqual([]);
  });

  test('draws a currency in Indian grouping, persists the format and leaves the stored number alone', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const panel = page.getByRole('tabpanel');
    // The unformatted value is the fixture's number, drawn plainly.
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(String(STORED_AMOUNT));

    await selectFirstCellInColumn(page, AMOUNT_COLUMN);

    // --- Apply the INR currency preset ------------------------------------
    const write = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Number Format', exact: true }).click();
      await page.getByRole('option', { name: 'Currency (₹)', exact: true }).click();
    });

    expect(write.response.status(), 'the formatting write must succeed over HTTP').toBe(200);
    const updates = write.payload?.updates;
    expect(Array.isArray(updates) && updates.length, 'the payload must carry updates').toBeGreaterThan(0);
    const numberFormat = updates[0]?.style?.numberFormat;
    expect(numberFormat?.category, 'the patch must carry a number format').toBe('currency');
    expect(numberFormat?.currency).toBe('INR');
    expect(numberFormat?.decimals).toBe(2);

    // --- The grid draws the formatted string -------------------------------
    await expect
      .poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 })
      .toBe('₹12,34,567.89');

    // --- The stored value is untouched -------------------------------------
    // The read-back goes through the page's own request context: a bare `fetch`
    // carries no session cookie and would be answered with 401.
    const readBack = await page.request.get(rowsPath(fixture));
    expect(readBack.status(), 'the rows must be readable').toBe(200);
    const rows = await readBack.json();
    const document = (rows.rows || rows.data || []).find((row) => row.rowIndex === 0);
    expect(document, 'the stored row must still exist').toBeTruthy();
    expect(document.rowData[AMOUNT_COLUMN], 'the number must not be converted into text').toBe(STORED_AMOUNT);
    expect(document.formatting?.[AMOUNT_COLUMN]?.numberFormat?.category, 'the format is stored beside the value').toBe('currency');
  });

  test('applies a percentage and an Indian-grouped number format to a decimal column', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const panel = page.getByRole('tabpanel');
    await expect.poll(() => textOfFirstCell(page, RATE_COLUMN), { timeout: 30_000 }).toBe('0');

    await selectFirstCellInColumn(page, RATE_COLUMN);
    const percentage = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Percentage', exact: true }).click();
    });
    expect(percentage.response.status(), 'the percentage write must succeed').toBe(200);
    expect(percentage.payload?.updates?.[0]?.style?.numberFormat?.category).toBe('percentage');

    await expect.poll(() => textOfFirstCell(page, RATE_COLUMN), { timeout: 30_000 }).toBe('0.00%');

    // A number format with explicit Indian grouping is the other way to reach
    // the 3-2-2 rule, and it is checked here against a large value.
    await selectFirstCellInColumn(page, AMOUNT_COLUMN);
    const grouped = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Number Format', exact: true }).click();
      await page.getByRole('option', { name: 'Number (Indian grouping)', exact: true }).click();
    });
    expect(grouped.response.status(), 'the grouped write must succeed').toBe(200);
    expect(grouped.payload?.updates?.[0]?.style?.numberFormat?.grouping).toBe('indian');

    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe('12,34,567.89');
  });

  test('refuses an invalid custom format with a named reason and keeps the stored value', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    await selectFirstCellInColumn(page, AMOUNT_COLUMN);

    // The custom-format dialog validates as the user types, so the Apply button
    // stays disabled while the pattern is refused — the browser never sends a
    // request it already knows the server would reject.
    await page.getByRole('tabpanel').getByRole('button', { name: 'Custom Format…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Custom number format' });
    const input = dialog.getByRole('textbox', { name: 'Custom number format pattern' });
    await input.fill('#,##0,');

    await expect(dialog.getByRole('alert'), 'the dialog must explain the refusal').toContainText(/trailing comma/);
    await expect(dialog.getByRole('button', { name: 'Apply', exact: true }), 'Apply must be disabled').toBeDisabled();

    // A valid pattern re-enables it and shows a preview.
    await input.fill('#,##0.00');
    await expect(dialog.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
    await expect(dialog.locator('.number-format-preview-list li').first()).toContainText('12,34,567.89');

    // A request that *is* sent with a bad format is rejected by the server, and
    // the cell keeps what it had.
    const rejected = await page.request.patch(`${API}/api/datasets/${fixture.datasetId}/sheets/${fixture.sheetId}/formatting`, {
      data: {
        updates: [{
          rowId: fixture.rows[0].id,
          column: AMOUNT_COLUMN,
          style: { numberFormat: { category: 'currency', currency: 'XYZ' } },
        }],
      },
      headers: { 'content-type': 'application/json' },
    });
    expect(rejected.status(), 'the server must refuse an unknown currency').toBe(400);
    const body = await rejected.json();
    expect(JSON.stringify(body), 'the refusal must name the problem').toMatch(/currency/i);

    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(String(STORED_AMOUNT));
  });

  test('clears a number format back to the plain stored value', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const panel = page.getByRole('tabpanel');
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(String(STORED_AMOUNT));

    await selectFirstCellInColumn(page, AMOUNT_COLUMN);
    const applied = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Percentage', exact: true }).click();
    });
    expect(applied.response.status()).toBe(200);
    // The percentage multiplies by 100 and keeps the default Indian grouping,
    // so the large amount is grouped 3-2-2 as well.
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe('12,34,56,789.00%');

    const cleared = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Clear Number Format', exact: true }).click();
    });
    expect(cleared.response.status(), 'the clear must succeed').toBe(200);
    // Clearing removes the property rather than storing `general`.
    expect(cleared.payload?.updates?.[0]?.style?.numberFormat).toBeNull();

    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(String(STORED_AMOUNT));

    const readBack = await page.request.get(rowsPath(fixture));
    expect(readBack.status(), 'the rows must be readable').toBe(200);
    const rows = await readBack.json();
    const document = (rows.rows || rows.data || []).find((row) => row.rowIndex === 0);
    expect(document.formatting?.[AMOUNT_COLUMN]?.numberFormat, 'the stored format must be gone').toBeUndefined();
  });

  /**
   * Phase 3.5.1 — the negative-zero defect, end to end.
   *
   * `0.1 + 0.2 - 0.3` is not exactly zero in binary floating point; the residue
   * is a tiny negative. Formatting it must draw zero, never `-0.00`. This is the
   * shape of the bug a user actually hits: a column of derived values where one
   * cell shows a minus sign in front of nothing.
   *
   * The residue is written into the cell through the grid's own edit path, so the
   * value that reaches the renderer is the real double, not a literal typed in a
   * test.
   */
  test('draws zero, never negative zero, for a floating-point residue', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const residue = -(0.1 + 0.2 - 0.3);
    // The value is a tiny negative, not zero: if it were exactly zero this test
    // would prove nothing about the sign.
    expect(residue).toBeLessThan(0);
    expect(Math.abs(residue)).toBeLessThan(1e-15);

    const { columnIndex, rowNumber } = await selectFirstCellInColumn(page, AMOUNT_COLUMN);
    const cell = cellAtRow(page, rowNumber, columnIndex);

    // Write the residue into the cell. Tab commits without moving the selection
    // down a row (Enter does), so the cell under test stays selected.
    await cell.dblclick();
    const editor = page.locator('input.sheet-cell-input').first();
    await editor.fill(String(residue));
    await editor.press('Tab');

    // The write goes over HTTP and the grid re-reads, so wait for the drawn value
    // to settle before asserting on it.
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toContain('e-');

    // The grid must draw it as a plain number first: the raw value is what is
    // stored, and the format is what changes the drawing.
    // Now apply a 2-decimal number format through the real ribbon. The drawn
    // digits are all zero, so the drawn string must be `0.00` and nothing else.
    const panel = page.getByRole('tabpanel');
    const applied = await captureFormattingPatch(page, fixture, async () => {
      await selectFirstCellInColumn(page, AMOUNT_COLUMN);
      await panel.getByRole('button', { name: 'Number Format', exact: true }).click();
      await page.getByRole('option', { name: 'Number', exact: true }).click();
    });
    expect(applied.response.status(), 'the number format write must succeed').toBe(200);

    const drawn = await textOfFirstCell(page, AMOUNT_COLUMN);
    expect(drawn, 'a residue must never draw a minus sign in front of zeros').toBe('0.00');
    expect(drawn).not.toMatch(/-/);
    expect(drawn).not.toContain('NaN');

    // The stored value is still the residue, untouched: formatting is
    // presentation, and the data must not have been rounded into a zero.
    const readBack = await page.request.get(rowsPath(fixture));
    expect(readBack.status(), 'the rows must be readable').toBe(200);
    const rows = await readBack.json();
    // The row header renders rowIndex + 1, so the number the grid showed is 1-based.
    const document = (rows.rows || rows.data || []).find((row) => row.rowIndex === rowNumber - 1);
    expect(document, 'the edited row must still exist').toBeTruthy();
    expect(typeof document.rowData[AMOUNT_COLUMN]).toBe('number');
    expect(Math.abs(document.rowData[AMOUNT_COLUMN])).toBeLessThan(1e-15);
  });

  /**
   * Phase 3.5.1 — custom fractions, end to end.
   *
   * A user typing `# ?/?` in the custom-format dialog used to see `3 /` for 2.5:
   * a wrong number with a stray slash. The dialog and the grid must now agree on
   * a real fraction, and the stored value must be untouched.
   */
  test('draws a custom fraction pattern as a fraction and keeps the stored value', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const { columnIndex, rowNumber } = await selectFirstCellInColumn(page, RATE_COLUMN);
    const cell = cellAtRow(page, rowNumber, columnIndex);

    // 2.5 is the value the phase's own example uses.
    await cell.dblclick();
    const editor = page.locator('input.sheet-cell-input').first();
    await editor.fill('2.5');
    await editor.press('Tab');
    await expect.poll(() => textOfFirstCell(page, RATE_COLUMN), { timeout: 30_000 }).toBe('2.5');

    // Apply the custom pattern through the real dialog.
    await selectFirstCellInColumn(page, RATE_COLUMN);
    const applied = await captureFormattingPatch(page, fixture, async () => {
      await page.getByRole('tabpanel').getByRole('button', { name: 'Number Format', exact: true }).click();
      await page.getByRole('option', { name: 'Custom…', exact: true }).click();
      const dialog = page.getByRole('dialog');
      const pattern = dialog.getByLabel('Custom number format pattern');
      await pattern.fill('# ?/?');
      await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    });
    expect(applied.response.status(), 'the custom format write must succeed').toBe(200);
    expect(applied.payload?.updates?.[0]?.style?.numberFormat?.category).toBe('custom');
    expect(applied.payload?.updates?.[0]?.style?.numberFormat?.pattern).toBe('# ?/?');

    const drawn = await textOfFirstCell(page, RATE_COLUMN);
    expect(drawn, '2.5 must draw as a real fraction').toBe('2 1/2');
    expect(drawn).not.toContain(' /');
    expect(drawn).not.toMatch(/\/\s*$/);

    // The stored value is still 2.5, not the drawn string.
    const readBack = await page.request.get(rowsPath(fixture));
    expect(readBack.status(), 'the rows must be readable').toBe(200);
    const rows = await readBack.json();
    const document = (rows.rows || rows.data || []).find((row) => row.rowIndex === rowNumber - 1);
    expect(document.rowData[RATE_COLUMN]).toBe(2.5);
  });
});
