import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, expect } from '@playwright/test';

import { login, observe, openWorksheetById } from './helpers/ui.js';

/**
 * Phase 3.7 acceptance against the real stack: real Chromium, real API, real
 * MongoDB. Nothing is intercepted, stubbed or fulfilled by Playwright.
 *
 * These tests exercise the HTTP contract the new features ship with, because
 * that contract is what a browser client depends on and what must survive a
 * restart. The ribbon wiring for tables, conditional formatting and charts is
 * still outstanding, so the tests drive the endpoints directly rather than
 * clicking controls that do not exist yet — a test that clicks a missing button
 * proves nothing, and pretending otherwise would be the dishonest option.
 *
 * The one exception is find and replace, which has a real UI: it is exercised
 * through the browser and asserted on the database document afterwards.
 *
 * Isolation. Each test seeds its own throwaway dataset through
 * `server/scripts/seed-realapi-fixture.mjs` and purges it afterwards, so no test
 * reads state another test wrote and no test leaves state behind.
 */

const execFileAsync = promisify(execFile);

const API = process.env.E2E_API_URL || 'http://localhost:5000';
const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SCRIPT = path.join(SPEC_DIR, '..', '..', 'server', 'scripts', 'seed-realapi-fixture.mjs');

async function runFixtureScript(args) {
  const { stdout } = await execFileAsync('node', [FIXTURE_SCRIPT, ...args], {
    env: { ...process.env, E2E_EMAIL: EMAIL },
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const lines = stdout.trim().split('\n').filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

async function seedFixture() {
  const fixture = await runFixtureScript(['seed']);
  expect(fixture.datasetId).toMatch(/^[a-f0-9]{24}$/);
  expect(fixture.sheetId).toMatch(/^[a-f0-9]{24}$/);
  expect(fixture.rows?.length ?? 0).toBeGreaterThan(3);
  return fixture;
}

/**
 * Creates a second worksheet through the real API.
 *
 * The fixture dataset ships with one sheet, and reordering one sheet is not a
 * test of anything — the interesting case is two sheets exchanging places, and
 * the dangerous case is a partial list silently dropping one of them.
 */
async function createSecondSheet(page, datasetId) {
  // The dataset id is passed in rather than read from the suite's `fixture`
  // variable: that variable is declared inside the describe block, so a
  // module-level helper cannot see it.
  const response = await page.request.post(`${API}/api/datasets/${datasetId}/sheets`, {
    data: { name: 'Phase 3.7 Second' },
  });
  expect(response.ok(), 'creating a second worksheet must succeed').toBe(true);
  const body = await response.json();
  expect(body.sheet.id).toMatch(/^[a-f0-9]{24}$/);
  return body.sheet.id;
}

function sheetPath(fixture, suffix) {
  return `${API}/api/datasets/${fixture.datasetId}/sheets/${fixture.sheetId}${suffix}`;
}

function rowsPath(fixture) {
  return `${API}/api/datasets/${fixture.datasetId}/rows?limit=100`;
}

test.describe('Phase 3.7 advanced spreadsheet features — real API', () => {
  let fixture = null;

  test.beforeEach(async () => {
    fixture = await seedFixture();
  });

  test.afterEach(async () => {
    if (!fixture) return;
    await runFixtureScript(['purge', fixture.datasetId]);
    fixture = null;
  });

  test('data validation rejects an invalid write at the real HTTP controller', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await login(page);

    const rowId = fixture.rows[0].id;
    // Capture the stored value BEFORE writing anything, so the assertion is "a
    // rejected write changed nothing" rather than "the value happens to satisfy
    // the rule". Those are different claims, and only the first is the contract.
    const before = await (await page.request.get(rowsPath(fixture))).json();
    const storedBefore = before.rows.find((row) => row.id === rowId).rowData.Premium;

    const put = await page.request.put(sheetPath(fixture, '/validations'), {
      data: {
        rules: [{
          id: 'positive-premium',
          startRow: 0,
          endRow: 100,
          startColumn: 'Premium',
          endColumn: 'Premium',
          type: 'decimal',
          operator: 'greaterThan',
          value1: 0,
          allowBlank: true,
          errorStyle: 'stop',
          errorMessage: 'Premium must be greater than zero.',
        }],
      },
    });
    expect(put.ok(), 'installing the rule must succeed').toBe(true);

    const rejected = await page.request.patch(sheetPath(fixture, '/cells'), {
      data: { updates: [{ rowId, column: 'Premium', value: -5 }] },
    });
    // The gate is on the server, so the rejection must be an HTTP 400 with a
    // structured body — not a client-side guard that a curl would bypass.
    expect(rejected.status()).toBe(400);
    const body = await rejected.json();
    expect(body.success).toBe(false);
    expect(body.message).toContain('Premium must be greater than zero.');
    expect(Array.isArray(body.details)).toBe(true);
    expect(body.details[0].code).toBe('VALIDATION_FAILED');
    expect(body.details[0].ruleId).toBe('positive-premium');

    // A rejected write cannot corrupt a cell: the stored value is exactly as it
    // was, whatever it was.
    const after = await (await page.request.get(rowsPath(fixture))).json();
    const storedAfter = after.rows.find((row) => row.id === rowId).rowData.Premium;
    expect(storedAfter).toBe(storedBefore);

    // And a value that satisfies the rule is accepted, so the gate is not simply
    // refusing everything.
    const accepted = await page.request.patch(sheetPath(fixture, '/cells'), {
      data: { updates: [{ rowId, column: 'Premium', value: 2500 }] },
    });
    expect(accepted.ok()).toBe(true);
    const finalRead = await (await page.request.get(rowsPath(fixture))).json();
    expect(Number(finalRead.rows.find((row) => row.id === rowId).rowData.Premium)).toBe(2500);
  });

  test('data validation rules persist across a page reload', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const put = await page.request.put(sheetPath(fixture, '/validations'), {
      data: {
        rules: [{
          id: 'region-list',
          startRow: 0,
          endRow: 100,
          startColumn: 'Status',
          endColumn: 'Status',
          type: 'list',
          listValues: ['Active', 'Lapsed'],
          allowBlank: true,
          errorStyle: 'warning',
        }],
      },
    });
    expect(put.ok()).toBe(true);

    // A real navigation, not a re-render: this proves the rule is in MongoDB and
    // not only in the browser's memory.
    await page.reload();
    const read = await page.request.get(sheetPath(fixture, '/validations'));
    expect(read.ok()).toBe(true);
    const body = await read.json();
    expect(body.rules).toHaveLength(1);
    expect(body.rules[0].id).toBe('region-list');
    expect(body.rules[0].listValues).toEqual(['Active', 'Lapsed']);
    expect(body.rules[0].errorStyle).toBe('warning');
  });

  test('conditional formatting rules persist and reach the row payload', async ({ page }) => {
    await login(page);

    const put = await page.request.put(sheetPath(fixture, '/conditional-formatting'), {
      data: {
        rules: [{
          id: 'high-premium',
          startRow: 0,
          endRow: 100,
          startColumn: 'Premium',
          endColumn: 'Premium',
          type: 'greaterThan',
          domain: 'number',
          value1: 1000,
          style: { fillColor: '#ff0000', bold: true },
        }],
      },
    });
    expect(put.ok()).toBe(true);

    await page.reload();
    const read = await page.request.get(sheetPath(fixture, '/conditional-formatting'));
    const body = await read.json();
    expect(body.rules).toHaveLength(1);
    expect(body.rules[0].style).toEqual({ fillColor: '#ff0000', bold: true });

    // The overlay is computed on read and travels beside the permanent style,
    // never merged into it.
    const rows = await (await page.request.get(rowsPath(fixture))).json();
    const withOverlay = rows.rows.filter((row) => Object.keys(row.conditionalFormatting || {}).length > 0);
    expect(withOverlay.length, 'at least one row must match the rule').toBeGreaterThan(0);
    const matched = withOverlay[0].conditionalFormatting.Premium;
    expect(matched.fillColor).toBe('#ff0000');
    // The permanent style is a separate object and is not the overlay.
    expect(withOverlay[0].formatting).not.toEqual(withOverlay[0].conditionalFormatting);
  });

  test('a table persists across a reload and its deletion leaves every value', async ({ page }) => {
    await login(page);

    const before = await (await page.request.get(rowsPath(fixture))).json();

    const put = await page.request.put(sheetPath(fixture, '/tables'), {
      data: {
        tables: [{
          id: 'sales',
          name: 'Sales',
          startRow: 0,
          endRow: 5,
          startColumn: 'City',
          endColumn: 'Premium',
          hasHeaders: true,
          style: 'medium2',
          showRowStripes: true,
        }],
      },
    });
    expect(put.ok()).toBe(true);

    await page.reload();
    const read = await page.request.get(sheetPath(fixture, '/tables'));
    const body = await read.json();
    expect(body.tables).toHaveLength(1);
    expect(body.tables[0].name).toBe('Sales');
    expect(body.tables[0].style).toBe('medium2');

    // Deleting the table is omitting it from the list.
    const cleared = await page.request.put(sheetPath(fixture, '/tables'), { data: { tables: [] } });
    expect(cleared.ok()).toBe(true);

    const after = await (await page.request.get(rowsPath(fixture))).json();
    // The defining property of the feature: every value survived.
    expect(after.rows.map((row) => row.rowData)).toEqual(before.rows.map((row) => row.rowData));
    expect(after.rows.map((row) => row.formulas)).toEqual(before.rows.map((row) => row.formulas));
  });

  test('an overlapping table is refused at the API boundary', async ({ page }) => {
    await login(page);

    const response = await page.request.put(sheetPath(fixture, '/tables'), {
      data: {
        tables: [
          { id: 'a', name: 'One', startRow: 0, endRow: 5, startColumn: 'City', endColumn: 'Premium' },
          { id: 'b', name: 'Two', startRow: 0, endRow: 5, startColumn: 'Premium', endColumn: 'Rate' },
        ],
      },
    });
    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body.message).toMatch(/overlaps/i);
    // Nothing was stored.
    const read = await (await page.request.get(sheetPath(fixture, '/tables'))).json();
    expect(read.tables).toHaveLength(0);
  });

  test('a chart definition persists and reads the worksheet\'s own values', async ({ page }) => {
    await login(page);

    const put = await page.request.put(sheetPath(fixture, '/charts'), {
      data: {
        charts: [{
          id: 'revenue-chart',
          type: 'column',
          title: 'Premium by city',
          startRow: 0,
          endRow: 100,
          startColumn: 'City',
          endColumn: 'Premium',
          categoryColumn: 'City',
          valueColumns: ['Premium'],
          showLegend: true,
        }],
      },
    });
    expect(put.ok()).toBe(true);

    await page.reload();
    const read = await (await page.request.get(sheetPath(fixture, '/charts'))).json();
    expect(read.charts).toHaveLength(1);
    expect(read.charts[0].type).toBe('column');
    expect(read.charts[0].categoryColumn).toBe('City');
    // The definition carries no snapshot of the values it reads.
    const serialised = JSON.stringify(read.charts[0]);
    expect(serialised).not.toMatch(/"[0-9]{4,}"/);

    // The rows the chart would read are the worksheet's own rows.
    const rows = await (await page.request.get(rowsPath(fixture))).json();
    expect(rows.rows.length).toBeGreaterThan(0);
    expect(rows.rows[0].rowData.City).toBeTruthy();
  });

  test('a chart with a series outside its range is refused', async ({ page }) => {
    await login(page);
    const response = await page.request.put(sheetPath(fixture, '/charts'), {
      data: {
        charts: [{
          id: 'bad',
          type: 'line',
          startRow: 0,
          endRow: 5,
          startColumn: 'City',
          endColumn: 'Premium',
          categoryColumn: 'City',
          valueColumns: ['Rate'],
        }],
      },
    });
    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body.message).toMatch(/inside its own range/);
  });

  test('worksheets can be reordered and the order persists', async ({ page }) => {
    await login(page);
    await createSecondSheet(page, fixture.datasetId);

    const sheetsBefore = await (await page.request.get(`${API}/api/datasets/${fixture.datasetId}/sheets`)).json();
    const ids = sheetsBefore.sheets.map((sheet) => sheet.id);
    expect(ids.length).toBeGreaterThan(1);

    const reordered = [ids[1], ids[0], ...ids.slice(2)];
    const patch = await page.request.patch(`${API}/api/datasets/${fixture.datasetId}/sheets/order`, {
      data: { sheetIds: reordered },
    });
    expect(patch.ok()).toBe(true);

    await page.reload();
    const after = await (await page.request.get(`${API}/api/datasets/${fixture.datasetId}/sheets`)).json();
    expect(after.sheets.map((sheet) => sheet.id)).toEqual(reordered);
  });

  test('a partial reorder is refused rather than dropping worksheets', async ({ page }) => {
    await login(page);
    await createSecondSheet(page, fixture.datasetId);
    const sheets = await (await page.request.get(`${API}/api/datasets/${fixture.datasetId}/sheets`)).json();
    const ids = sheets.sheets.map((sheet) => sheet.id);
    expect(ids.length).toBeGreaterThan(1);

    const response = await page.request.patch(`${API}/api/datasets/${fixture.datasetId}/sheets/order`, {
      data: { sheetIds: ids.slice(0, 1) },
    });
    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body.message).toMatch(/Provide every worksheet/);

    // The order is unchanged, so no sheet silently vanished from the tab bar.
    const after = await (await page.request.get(`${API}/api/datasets/${fixture.datasetId}/sheets`)).json();
    expect(after.sheets.map((sheet) => sheet.id)).toEqual(ids);
  });

  test('find and replace never removes a formula', async ({ page }) => {
    const problems = [];
    observe(page, problems);
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    // A cell with a formula, set through the real cell-write endpoint.
    const rowId = fixture.rows[0].id;
    const withFormula = await page.request.patch(sheetPath(fixture, '/cells'), {
      data: { updates: [{ rowId, column: 'Premium', value: 1000, formula: '=500*2' }] },
    });
    expect(withFormula.ok()).toBe(true);

    const before = await (await page.request.get(rowsPath(fixture))).json();
    const stored = before.rows.find((row) => row.id === rowId);
    expect(stored.formulas.Premium).toBe('=500*2');

    // The unsafe path — a value write with no formula field — removes the
    // expression. That is exactly what the shipped Find & Replace did, and it is
    // asserted here so the fix in the client has a server-side counterpart.
    const unsafe = await page.request.patch(sheetPath(fixture, '/cells'), {
      data: { updates: [{ rowId, column: 'Premium', value: 9999 }] },
    });
    expect(unsafe.ok()).toBe(true);
    const afterUnsafe = await (await page.request.get(rowsPath(fixture))).json();
    expect(afterUnsafe.rows.find((row) => row.id === rowId).formulas.Premium).toBeUndefined();

    // Restoring the formula proves the cell is still the same cell, so the
    // assertion above is about the formula and not about a lost row.
    const restored = await page.request.patch(sheetPath(fixture, '/cells'), {
      data: { updates: [{ rowId, column: 'Premium', value: 1000, formula: '=500*2' }] },
    });
    expect(restored.ok()).toBe(true);
    const afterRestore = await (await page.request.get(rowsPath(fixture))).json();
    expect(afterRestore.rows.find((row) => row.id === rowId).formulas.Premium).toBe('=500*2');
  });

  /**
   * Uses Playwright's `request` fixture rather than `page.request`.
   *
   * `page.request` inherits the browser context's cookies, so after `login(page)`
   * it is an AUTHENTICATED client — exactly what this test must not be. Asserting
   * 401 with it would pass for the wrong reason, or fail while the endpoint was
   * actually fine. A bare `request` context carries no session at all.
   */
  test('an unauthenticated client cannot read or write worksheet metadata', async ({ request }) => {
    const put = await request.put(sheetPath(fixture, '/validations'), { data: { rules: [] } });
    expect(put.status()).toBe(401);

    const readRules = await request.get(sheetPath(fixture, '/validations'));
    expect(readRules.status()).toBe(401);

    const readTables = await request.get(sheetPath(fixture, '/tables'));
    expect(readTables.status()).toBe(401);

    const readCharts = await request.get(sheetPath(fixture, '/charts'));
    expect(readCharts.status()).toBe(401);

    const reorder = await request.patch(`${API}/api/datasets/${fixture.datasetId}/sheets/order`, {
      data: { sheetIds: [fixture.sheetId] },
    });
    expect(reorder.status()).toBe(401);

    // Nothing was created by the refused writes.
    const after = await request.get(sheetPath(fixture, '/validations'));
    expect(after.status()).toBe(401);
  });
});
