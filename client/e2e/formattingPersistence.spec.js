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
 * Phase 3.6 acceptance against the real stack: formatting that survives.
 *
 * Phase 3.5 proved a format is stored beside the value. This suite proves the
 * other half — that it *stays* there through the things a user actually does:
 * reload the page, undo a change, redo it, and edit a neighbouring cell.
 *
 * Every assertion is made twice, as in `numberFormat.spec.js`: once on the
 * string the grid draws, and once on the document MongoDB returns through
 * `GET /rows`. A format that only survived in one of the two would pass half
 * the suite and still be broken.
 *
 * Nothing here depends on the system clipboard. Copy and paste of formatting is
 * covered by `phase36Formatting.test.js` against the real helper functions,
 * because headless Chromium does not grant clipboard access by default and a
 * suite that fails for that reason proves nothing about formatting.
 */

const execFileAsync = promisify(execFile);

const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SCRIPT = path.join(SPEC_DIR, '..', '..', 'server', 'scripts', 'seed-realapi-fixture.mjs');

const AMOUNT_COLUMN = 'Premium';
const CITY_COLUMN = 'City';
const STORED_AMOUNT = 1234567.89;
const FORMATTED_AMOUNT = '₹12,34,567.89';

function rowsPath(fixture) {
  return `/api/datasets/${fixture.datasetId}/rows?limit=50&sheetId=${fixture.sheetId}`;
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
  expect(fixture.rows?.length ?? 0, 'the fixture must carry rows').toBeGreaterThan(2);
  return fixture;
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

/** Applies the INR currency preset to the selected cell. */
async function applyIndianCurrency(page) {
  await page.getByRole('tabpanel').getByRole('button', { name: 'Number Format', exact: true }).click();
  await page.getByRole('option', { name: 'Currency (₹)', exact: true }).click();
}

/** Reads the stored document for a row index through the page's own session. */
async function storedRow(page, fixture, rowIndex) {
  const response = await page.request.get(rowsPath(fixture));
  expect(response.status(), 'the rows must be readable').toBe(200);
  const body = await response.json();
  const rows = body.rows || body.data || [];
  return rows.find((row) => row.rowIndex === rowIndex);
}

test.describe('VozGrid formatting — persistence across reload, undo and redo', () => {
  let fixture = null;

  test.beforeEach(async () => {
    fixture = await seedFixture();
  });

  test.afterEach(async () => {
    if (!fixture) return;
    await runFixtureScript(['purge', fixture.datasetId]);
    fixture = null;
  });

  test('a number format survives a page reload', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(String(STORED_AMOUNT));
    await selectFirstCellInColumn(page, AMOUNT_COLUMN);
    await applyIndianCurrency(page);
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(FORMATTED_AMOUNT);

    // A reload is the hardest persistence test there is: nothing survives except
    // what is in the database. If the format were held in client state only, the
    // grid would come back drawing the plain number.
    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });

    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(FORMATTED_AMOUNT);

    // And the stored document agrees: the format is beside the value, and the
    // value is still a number.
    const document = await storedRow(page, fixture, 0);
    expect(document.rowData[AMOUNT_COLUMN]).toBe(STORED_AMOUNT);
    expect(document.formatting?.[AMOUNT_COLUMN]?.numberFormat?.category).toBe('currency');
    expect(document.formatting?.[AMOUNT_COLUMN]?.numberFormat?.currency).toBe('INR');

    expect(problems, `console problems: ${problems.join(' | ')}`).toEqual([]);
  });

  test('undo removes the format and restores the plain value exactly', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(String(STORED_AMOUNT));
    await selectFirstCellInColumn(page, AMOUNT_COLUMN);
    await applyIndianCurrency(page);
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(FORMATTED_AMOUNT);

    // Undo must restore *exactly* what was there. The inverse is a replace
    // patch, so a property the change added is removed rather than left behind.
    await page.getByRole('button', { name: /^Undo/ }).click();

    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(String(STORED_AMOUNT));

    const document = await storedRow(page, fixture, 0);
    // The value never moved; only the presentation was removed.
    expect(document.rowData[AMOUNT_COLUMN]).toBe(STORED_AMOUNT);
    expect(document.formatting?.[AMOUNT_COLUMN]?.numberFormat).toBeUndefined();

    expect(problems, `console problems: ${problems.join(' | ')}`).toEqual([]);
  });

  test('redo re-applies the format after an undo', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    await selectFirstCellInColumn(page, AMOUNT_COLUMN);
    await applyIndianCurrency(page);
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(FORMATTED_AMOUNT);

    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(String(STORED_AMOUNT));

    await page.getByRole('button', { name: /^Redo/ }).click();
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(FORMATTED_AMOUNT);

    const document = await storedRow(page, fixture, 0);
    expect(document.rowData[AMOUNT_COLUMN]).toBe(STORED_AMOUNT);
    expect(document.formatting?.[AMOUNT_COLUMN]?.numberFormat?.currency).toBe('INR');

    expect(problems, `console problems: ${problems.join(' | ')}`).toEqual([]);
  });

  test('editing a neighbouring cell does not disturb an existing format', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    await selectFirstCellInColumn(page, AMOUNT_COLUMN);
    await applyIndianCurrency(page);
    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN)).toBe(FORMATTED_AMOUNT);

    // Edit a *different* cell in a *different* row. A value write touches
    // `rowData` only, so the format on the first row must be untouched.
    const { columnIndex } = await selectFirstCellInColumn(page, CITY_COLUMN);
    const rows = page.locator('tr.sheet-row');
    const secondRowNumber = await rowNumberOf(rows.nth(1));
    const target = cellAtRow(page, secondRowNumber, columnIndex);
    await target.dblclick();
    const editor = page.locator('input.sheet-cell-input').first();
    await editor.fill('Edited City');
    await editor.press('Tab');

    await expect.poll(() => textOfFirstCell(page, AMOUNT_COLUMN), { timeout: 30_000 }).toBe(FORMATTED_AMOUNT);

    const document = await storedRow(page, fixture, 0);
    expect(document.rowData[AMOUNT_COLUMN]).toBe(STORED_AMOUNT);
    expect(document.formatting?.[AMOUNT_COLUMN]?.numberFormat?.currency).toBe('INR');

    expect(problems, `console problems: ${problems.join(' | ')}`).toEqual([]);
  });
});
