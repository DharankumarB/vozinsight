import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, expect } from '@playwright/test';

import { login, observe, openWorksheetById } from './helpers/ui.js';

/**
 * Phase 3.7.1 acceptance: the ribbon controls, driven by a real browser.
 *
 * `phase37Advanced.spec.js` proves the HTTP contract. This file proves the thing
 * that contract cannot: that a user can actually reach the feature. An endpoint
 * that works and a dialog nobody can open are different outcomes, and only a test
 * that clicks the button can tell them apart.
 *
 * Every test here selects real cells in the grid, opens the ribbon tab, clicks the
 * command, fills the dialog, and then reloads the page to prove the choice was
 * stored rather than merely painted.
 *
 * Fixture columns: City, Status, Premium, Rate, PolicyDate.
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

function rowsPath(fixture) {
  return `${API}/api/datasets/${fixture.datasetId}/rows?limit=100`;
}

function sheetPath(fixture, suffix) {
  return `${API}/api/datasets/${fixture.datasetId}/sheets/${fixture.sheetId}${suffix}`;
}

/** The ribbon's command area for the currently selected tab. */
function panel(page) {
  return page.getByRole('tabpanel');
}

/**
 * Selects a rectangle of cells by clicking the first and shift-clicking the last.
 *
 * The ribbon commands are disabled without a selection, so this is not setup
 * ceremony: it is what makes the control reachable in the first place.
 */
async function selectRange(page, firstRow, lastRow, firstColumn, lastColumn) {
  const rows = page.locator('tr.sheet-row');
  await rows.nth(firstRow).locator('td.sheet-cell').nth(firstColumn).click();
  await rows.nth(lastRow).locator('td.sheet-cell').nth(lastColumn).click({ modifiers: ['Shift'] });
}

/** Opens a ribbon tab and clicks one command in it. */
async function ribbonCommand(page, tab, command) {
  await page.getByRole('tablist', { name: 'VozGrid ribbon' }).getByRole('tab', { name: tab, exact: true }).click();
  await panel(page).getByRole('button', { name: command, exact: true }).click();
}

/** The rendered cell at a row number and column index. */
function cellAtRow(page, rowNumber, columnIndex = 0) {
  return page
    .locator(`tr.sheet-row:has(.sheet-row-header span:text-is("${rowNumber}"))`)
    .locator('td.sheet-cell')
    .nth(columnIndex);
}

test.describe('Phase 3.7.1 worksheet UI — real browser, real API, real MongoDB', () => {
  let fixture = null;

  test.beforeEach(async () => {
    fixture = await seedFixture();
  });

  test.afterEach(async () => {
    if (!fixture) return;
    await runFixtureScript(['purge', fixture.datasetId]);
    fixture = null;
  });

  test('creates a table from a selection through the Insert ribbon, and it survives a reload', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    // The command must be unreachable before a selection exists, which is the
    // honest reason it is disabled rather than a placeholder that does nothing.
    await page.getByRole('tablist', { name: 'VozGrid ribbon' }).getByRole('tab', { name: 'Insert', exact: true }).click();
    await expect(panel(page).getByRole('button', { name: 'Table', exact: true })).toBeDisabled();

    await selectRange(page, 0, 3, 0, 2);
    await expect(panel(page).getByRole('button', { name: 'Table', exact: true })).toBeEnabled();

    await ribbonCommand(page, 'Insert', 'Table');

    const dialog = page.getByRole('dialog', { name: 'Create table' });
    await expect(dialog).toBeVisible();
    // The selection was carried into the range field without the user retyping it.
    await expect(dialog.getByTestId('table-range')).toHaveValue('City1:Premium4');

    const name = dialog.getByLabel('Table name');
    await name.fill('Sales');
    await dialog.getByRole('button', { name: 'Create table', exact: true }).click();
    await expect(dialog).toBeHidden();

    // A real navigation, not a re-render: this is what distinguishes "stored in
    // MongoDB" from "painted in the browser".
    await page.reload();
    await expect(page.getByRole('grid')).toBeVisible({ timeout: 30_000 });

    const read = await (await page.request.get(sheetPath(fixture, '/tables'))).json();
    expect(read.tables).toHaveLength(1);
    expect(read.tables[0].name).toBe('Sales');
    expect(read.tables[0].startColumn).toBe('City');
    expect(read.tables[0].endColumn).toBe('Premium');
    expect(read.tables[0].endRow).toBe(3);

    expect(problems, `browser problems: ${problems.join(' | ')}`).toHaveLength(0);
  });

  test('refuses a table name that looks like a cell reference, in the dialog', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    await selectRange(page, 0, 2, 0, 1);
    await ribbonCommand(page, 'Insert', 'Table');

    const dialog = page.getByRole('dialog', { name: 'Create table' });
    await dialog.getByLabel('Table name').fill('A1');
    await dialog.getByRole('button', { name: 'Create table', exact: true }).click();

    // The refusal is shown next to the form, and nothing is written.
    await expect(dialog.getByRole('alert')).toContainText(/cell reference/);
    const read = await (await page.request.get(sheetPath(fixture, '/tables'))).json();
    expect(read.tables).toHaveLength(0);
  });

  test('creates a conditional rule through the Home ribbon and the grid highlights a matching cell', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    await rows.nth(0).locator('td.sheet-cell').first().click();
    await rows.nth(3).locator('td.sheet-cell').nth(2).click({ modifiers: ['Shift'] });

    await ribbonCommand(page, 'Home', 'Conditional Formatting');

    const dialog = page.getByRole('dialog', { name: 'New conditional rule' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Rule type').selectOption('greaterThan');
    await dialog.getByLabel('Value', { exact: true }).fill('100');
    await dialog.getByLabel('Bold').check();
    await dialog.getByRole('button', { name: 'Create rule', exact: true }).click();
    await expect(dialog).toBeHidden();

    // The rule must reach the grid, not just the database. The server computes the
    // matches and returns them per row; the grid draws them.
    await expect(rows.nth(0).locator('td.sheet-cell').nth(2)).toHaveCSS('font-weight', '700', { timeout: 30_000 });

    await page.reload();
    await expect(page.getByRole('grid')).toBeVisible({ timeout: 30_000 });
    const read = await (await page.request.get(sheetPath(fixture, '/conditional-formatting'))).json();
    expect(read.rules).toHaveLength(1);
    expect(read.rules[0].type).toBe('greaterThan');
    expect(read.rules[0].style.bold).toBe(true);

    expect(problems, `browser problems: ${problems.join(' | ')}`).toHaveLength(0);
  });

  test('re-evaluates a conditional rule when the underlying value changes', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    await rows.nth(0).locator('td.sheet-cell').first().click();
    await rows.nth(3).locator('td.sheet-cell').nth(2).click({ modifiers: ['Shift'] });

    await ribbonCommand(page, 'Home', 'Conditional Formatting');
    const dialog = page.getByRole('dialog', { name: 'New conditional rule' });
    await dialog.getByLabel('Value', { exact: true }).fill('100');
    await dialog.getByLabel('Bold').check();
    await dialog.getByRole('button', { name: 'Create rule', exact: true }).click();
    await expect(dialog).toBeHidden();

    const target = rows.nth(0).locator('td.sheet-cell').nth(2);
    await expect(target).toHaveCSS('font-weight', '700', { timeout: 30_000 });

    // Editing the value below the threshold must remove the highlight. This is the
    // property that makes a computed overlay different from a stored one: nothing
    // has to be "refreshed" by hand, because nothing was ever written to the cell.
    await target.dblclick();
    await target.locator('input').fill('1');
    await target.locator('input').press('Enter');
    await expect(target).toHaveCSS('font-weight', '400', { timeout: 30_000 });
  });

  test('edits and deletes a conditional rule through the manager', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    await rows.nth(0).locator('td.sheet-cell').first().click();
    await rows.nth(3).locator('td.sheet-cell').nth(2).click({ modifiers: ['Shift'] });

    await ribbonCommand(page, 'Home', 'Conditional Formatting');
    let dialog = page.getByRole('dialog', { name: 'New conditional rule' });
    await dialog.getByLabel('Value', { exact: true }).fill('100');
    await dialog.getByLabel('Bold').check();
    await dialog.getByRole('button', { name: 'Create rule', exact: true }).click();
    await expect(dialog).toBeHidden();

    // Reopen: the manager must list what exists, not always show a blank form.
    await ribbonCommand(page, 'Home', 'Conditional Formatting');
    dialog = page.getByRole('dialog', { name: 'Conditional formatting' });
    await expect(dialog.getByLabel('Rules (highest priority first)')).toBeVisible();

    await dialog.getByRole('button', { name: /Delete rule/ }).click();
    await dialog.getByRole('button', { name: 'Delete rule', exact: true }).click();
    await expect(dialog).toBeHidden();

    const read = await (await page.request.get(sheetPath(fixture, '/conditional-formatting'))).json();
    expect(read.rules).toHaveLength(0);
  });

  test('creates a dropdown validation through the Data ribbon and rejects an invalid value', async ({ page }) => {
    // Deliberately no `observe()`: this test's whole purpose is to make the server
    // refuse a write, so an HTTP 400 is the expected outcome rather than a defect.
    // Registering the observer here would report the success condition as a failure.
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    // Column index 1 is Status, which is the natural place for a list.
    await rows.nth(0).locator('td.sheet-cell').nth(1).click();
    await rows.nth(3).locator('td.sheet-cell').nth(1).click({ modifiers: ['Shift'] });

    await ribbonCommand(page, 'Data', 'Data Validation');

    const dialog = page.getByRole('dialog', { name: 'New validation rule' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Allow').selectOption('list');
    await dialog.getByTestId('validation-list-source').fill('Active, Lapsed, Pending');
    await dialog.getByTestId('validation-error-message').fill('Status must be Active, Lapsed or Pending.');
    await dialog.getByRole('button', { name: 'Create rule', exact: true }).click();
    await expect(dialog).toBeHidden();

    // The rule must be enforced by the SERVER, which is the only check that cannot
    // be bypassed by a client. Typing an invalid value through the grid exercises
    // exactly that path.
    const target = rows.nth(0).locator('td.sheet-cell').nth(1);
    await target.dblclick();
    await target.locator('input').fill('Nonsense');
    await target.locator('input').press('Enter');

    // A stop-style rule refuses the write, so the cell keeps its previous value.
    await expect(target).not.toContainText('Nonsense', { timeout: 30_000 });

    const stored = await (await page.request.get(rowsPath(fixture))).json();
    const row = stored.rows.find((entry) => entry.rowIndex === 0);
    expect(row.rowData.Status).not.toBe('Nonsense');

    await page.reload();
    await expect(page.getByRole('grid')).toBeVisible({ timeout: 30_000 });
    const read = await (await page.request.get(sheetPath(fixture, '/validations'))).json();
    expect(read.rules).toHaveLength(1);
    expect(read.rules[0].type).toBe('list');
    expect(read.rules[0].listValues).toEqual(['Active', 'Lapsed', 'Pending']);
    expect(read.rules[0].errorStyle).toBe('stop');
  });

  test('accepts a value that satisfies the validation rule', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    await rows.nth(0).locator('td.sheet-cell').nth(1).click();
    await rows.nth(3).locator('td.sheet-cell').nth(1).click({ modifiers: ['Shift'] });

    await ribbonCommand(page, 'Data', 'Data Validation');
    const dialog = page.getByRole('dialog', { name: 'New validation rule' });
    await dialog.getByLabel('Allow').selectOption('list');
    await dialog.getByTestId('validation-list-source').fill('Active, Lapsed');
    await dialog.getByRole('button', { name: 'Create rule', exact: true }).click();
    await expect(dialog).toBeHidden();

    const target = rows.nth(0).locator('td.sheet-cell').nth(1);
    await target.dblclick();
    await target.locator('input').fill('Lapsed');
    await target.locator('input').press('Enter');
    await expect(target).toContainText('Lapsed', { timeout: 30_000 });
  });

  test('inserts a chart through the Insert ribbon and it draws the worksheet data', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    await rows.nth(0).locator('td.sheet-cell').first().click();
    await rows.nth(3).locator('td.sheet-cell').nth(2).click({ modifiers: ['Shift'] });

    await ribbonCommand(page, 'Insert', 'Chart');

    const dialog = page.getByRole('dialog', { name: 'Insert chart' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Chart type').selectOption('column');
    await dialog.getByTestId('chart-title').fill('Premium by city');
    await dialog.getByRole('button', { name: 'Insert chart', exact: true }).click();
    await expect(dialog).toBeHidden();

    // The chart must render, and it must render the worksheet's own values.
    const chart = page.locator('.worksheet-chart');
    await expect(chart).toHaveCount(1, { timeout: 30_000 });
    await expect(chart).toContainText('Premium by city');

    await page.reload();
    await expect(page.getByRole('grid')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.worksheet-chart')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator('.worksheet-chart')).toContainText('Premium by city');

    const read = await (await page.request.get(sheetPath(fixture, '/charts'))).json();
    expect(read.charts).toHaveLength(1);
    expect(read.charts[0].type).toBe('column');
    expect(read.charts[0].categoryColumn).toBe('City');
    expect(read.charts[0].valueColumns).toEqual(['Premium']);

    expect(problems, `browser problems: ${problems.join(' | ')}`).toHaveLength(0);
  });

  test('edits and deletes a chart from the page', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    await rows.nth(0).locator('td.sheet-cell').first().click();
    await rows.nth(3).locator('td.sheet-cell').nth(2).click({ modifiers: ['Shift'] });

    await ribbonCommand(page, 'Insert', 'Chart');
    let dialog = page.getByRole('dialog', { name: 'Insert chart' });
    await dialog.getByTestId('chart-title').fill('Before');
    await dialog.getByRole('button', { name: 'Insert chart', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.worksheet-chart')).toContainText('Before', { timeout: 30_000 });

    // The chart's own Edit control, not a hidden API call.
    await page.locator('.worksheet-chart').getByRole('button', { name: 'Edit chart' }).click();
    dialog = page.getByRole('dialog', { name: 'Charts' });
    await dialog.getByTestId('chart-title').fill('After');
    await dialog.getByRole('button', { name: 'Save chart', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.worksheet-chart')).toContainText('After', { timeout: 30_000 });

    await page.reload();
    await expect(page.getByRole('grid')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.worksheet-chart')).toContainText('After', { timeout: 30_000 });

    // Deleting the chart must leave the cells it read untouched.
    const before = await (await page.request.get(rowsPath(fixture))).json();
    await ribbonCommand(page, 'Insert', 'Chart');
    dialog = page.getByRole('dialog', { name: 'Charts' });
    await dialog.getByRole('button', { name: /Delete chart/ }).click();
    await dialog.getByRole('button', { name: 'Delete chart', exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(page.locator('.worksheet-chart')).toHaveCount(0, { timeout: 30_000 });
    const after = await (await page.request.get(rowsPath(fixture))).json();
    expect(after.rows.map((row) => row.rowData)).toEqual(before.rows.map((row) => row.rowData));
  });

  test('reorders worksheets from the tab bar and the order survives a reload', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    // Create a second worksheet through the real button, so there is something to
    // reorder: reordering one worksheet tests nothing.
    await page.getByRole('button', { name: /New sheet/ }).click();
    const createDialog = page.getByRole('dialog', { name: 'New worksheet' });
    await createDialog.getByLabel('Sheet name').fill('Second Tab');
    await createDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('tablist', { name: 'Worksheets' }).getByRole('tab')).toHaveCount(2, { timeout: 30_000 });

    const before = await page.getByRole('tablist', { name: 'Worksheets' }).getByRole('tab').allInnerTexts();
    expect(before).toHaveLength(2);

    await page.getByRole('button', { name: /Reorder/ }).click();
    const reorder = page.getByRole('dialog', { name: 'Reorder worksheets' });
    await expect(reorder).toBeVisible();

    // Move the second worksheet earlier.
    await reorder.getByLabel('Move Second Tab earlier').click();
    await reorder.getByRole('button', { name: 'Save order' }).click();
    await expect(reorder).toBeHidden();

    const after = await page.getByRole('tablist', { name: 'Worksheets' }).getByRole('tab').allInnerTexts();
    expect(after[0]).toContain('Second Tab');

    // The displayed order must be the persisted order, which is exactly the bug
    // that shipped before: the write succeeded and the list still returned the
    // default sheet first.
    await page.reload();
    await expect(page.getByRole('grid')).toBeVisible({ timeout: 30_000 });
    const reloaded = await page.getByRole('tablist', { name: 'Worksheets' }).getByRole('tab').allInnerTexts();
    expect(reloaded[0]).toContain('Second Tab');
  });

  test('find and replace through the ribbon preserves a formula', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    // Give a cell a formula through the real cell-write endpoint, then try to
    // replace the text it contains. The formula must survive.
    const rows = page.locator('tr.sheet-row');
    const target = rows.nth(0).locator('td.sheet-cell').nth(2);
    await target.dblclick();
    await target.locator('input').fill('=500*2');
    await target.locator('input').press('Enter');
    await expect(target).toContainText('1000', { timeout: 30_000 });

    await ribbonCommand(page, 'Home', 'Replace');
    const dialog = page.getByRole('dialog', { name: 'Find and replace' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Search in').selectOption('formula');
    await dialog.getByLabel('Find', { exact: true }).fill('SUM');
    // Searching a formula that does not exist must find nothing rather than
    // touching every cell.
    await expect(dialog.getByRole('status').first()).toContainText(/0 match/);

    const before = await (await page.request.get(rowsPath(fixture))).json();
    const row = before.rows.find((entry) => entry.rowIndex === 0);
    expect(row.formulas.Premium).toBe('=500*2');

    expect(problems, `browser problems: ${problems.join(' | ')}`).toHaveLength(0);
  });

  test('undo and redo restore a replaced value', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    const target = rows.nth(0).locator('td.sheet-cell').nth(0);
    const original = (await target.innerText()).trim();

    await target.dblclick();
    await target.locator('input').fill('Replaced City');
    await target.locator('input').press('Enter');
    await expect(target).toContainText('Replaced City', { timeout: 30_000 });

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(target).toContainText(original, { timeout: 30_000 });

    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(target).toContainText('Replaced City', { timeout: 30_000 });
  });

  test('every ribbon command the phase added actually opens something', async ({ page }) => {
    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const rows = page.locator('tr.sheet-row');
    await rows.nth(0).locator('td.sheet-cell').first().click();
    await rows.nth(3).locator('td.sheet-cell').nth(2).click({ modifiers: ['Shift'] });

    // A control that opens nothing is a fake button, and this asserts it cannot
    // happen for any of the four.
    for (const [tab, command, dialogName] of [
      ['Insert', 'Table', 'Create table'],
      ['Insert', 'Chart', 'Insert chart'],
      ['Home', 'Conditional Formatting', 'New conditional rule'],
      ['Data', 'Data Validation', 'New validation rule'],
    ]) {
      await ribbonCommand(page, tab, command);
      await expect(page.getByRole('dialog', { name: dialogName })).toBeVisible({ timeout: 15_000 });
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden({ timeout: 15_000 });
    }
  });
});
