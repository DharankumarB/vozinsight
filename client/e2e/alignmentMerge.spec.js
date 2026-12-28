import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, expect } from '@playwright/test';
import { cellAtRow, login, observe, openWorksheetById, rowNumberOf } from './helpers/ui.js';

/**
 * Phase 3.4 acceptance against the real stack: alignment, wrapping, indentation
 * and merged cells.
 *
 * Like `realApi.spec.js`, nothing here is intercepted, stubbed or fulfilled by
 * Playwright. Every write goes to the real API and lands in the real MongoDB,
 * and each assertion is made three ways — on the rendered computed style, on the
 * bytes the browser sent, and on the document the database returned through
 * `GET /datasets/:id/rows`.
 *
 * The merge assertions exist because a merge is the one operation in this phase
 * that could lose data. They prove the opposite: a merge hides cells, it never
 * deletes them, and unmerging puts every value back.
 *
 * Prerequisites (provided by CI, or set up manually):
 *   - API on :5000, client on :5173, real MongoDB reachable through MONGODB_URI
 *   - `server/scripts/seed-e2e.mjs` has created the E2E account
 */

const execFileAsync = promisify(execFile);

const API = process.env.E2E_API_URL || 'http://localhost:5000';
const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SCRIPT = path.join(SPEC_DIR, '..', '..', 'server', 'scripts', 'seed-realapi-fixture.mjs');

/** The fixture's columns, in the order the grid draws them. */
const COLUMNS = ['City', 'Status', 'Premium'];

function formattingPath(fixture) {
  return `/datasets/${fixture.datasetId}/sheets/${fixture.sheetId}/formatting`;
}

function mergesPath(fixture) {
  return `/datasets/${fixture.datasetId}/sheets/${fixture.sheetId}/merges`;
}

function rowsPath(fixture) {
  return `${API}/api/datasets/${fixture.datasetId}/rows?limit=50&sheetId=${fixture.sheetId}`;
}

/** Runs the fixture script and parses its single line of JSON. */
async function runFixtureScript(args) {
  const { stdout } = await execFileAsync('node', [FIXTURE_SCRIPT, ...args], {
    env: { ...process.env, E2E_EMAIL: EMAIL },
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const lines = stdout.trim().split('\n').filter(Boolean);
  try {
    return JSON.parse(lines[lines.length - 1]);
  } catch (error) {
    throw new Error(`The fixture script did not print JSON. stdout was: ${stdout.slice(0, 800)}`, { cause: error });
  }
}

/**
 * Captures the real request and response that `action` triggers.
 *
 * Both waiters are registered before the action runs, so a write cannot slip
 * past them, and the response is awaited separately so a write the browser never
 * saw succeed cannot be reported as a success.
 */
async function capture(page, { method, marker }, action) {
  const requestPromise = page.waitForRequest((request) => request.method() === method && request.url().includes(marker));
  const responsePromise = page.waitForResponse((response) => response.request().method() === method && response.url().includes(marker));
  await action();
  const [request, response] = await Promise.all([requestPromise, responsePromise]);
  // Read the payload off the response's own request: a second, unrelated write
  // could otherwise replace it.
  return { request, response, payload: response.request().postDataJSON() };
}

/** The formatting a single cell carries in the database. */
async function storedFormatting(page, fixture, rowIndex, column) {
  const response = await page.request.get(rowsPath(fixture));
  expect(response.status()).toBe(200);
  const body = await response.json();
  const row = body.rows.find((entry) => entry.rowIndex === rowIndex);
  return row?.formatting?.[column] || {};
}

/** The raw value and formula a single cell carries in the database. */
async function storedCell(page, fixture, rowIndex, column) {
  const response = await page.request.get(rowsPath(fixture));
  expect(response.status()).toBe(200);
  const body = await response.json();
  const row = body.rows.find((entry) => entry.rowIndex === rowIndex);
  return { value: row?.rowData?.[column] ?? null, formula: row?.formulas?.[column] ?? null };
}

/** Opens the ribbon's Alignment dropdown and picks one option. */
async function pickAlignment(page, panel, command, option) {
  await panel.getByRole('button', { name: command, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

test.describe('VozGrid alignment, wrapping and merging — real API, real MongoDB', () => {
  let fixture = null;

  test.beforeEach(async () => {
    fixture = await runFixtureScript(['seed']);
    expect(fixture.datasetId, 'the fixture script must report a dataset id').toMatch(/^[a-f0-9]{24}$/);
    expect(fixture.sheetId, 'the fixture script must report a sheet id').toMatch(/^[a-f0-9]{24}$/);
    expect(fixture.rows?.length ?? 0, 'the fixture must carry rows to format').toBeGreaterThan(3);
  });

  test.afterEach(async () => {
    if (!fixture) return;
    await runFixtureScript(['purge', fixture.datasetId]);
    fixture = null;
  });

  test('aligns, wraps and indents a range, and every choice survives a reload', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);
    const panel = page.getByRole('tabpanel');

    const rows = [0, 1, 2].map((offset) => page.locator('tr.sheet-row').nth(offset));
    await rows[0].locator('td.sheet-cell').first().click();
    await rows[2].locator('td.sheet-cell').nth(1).click({ modifiers: ['Shift'] });
    const rowNumbers = await Promise.all(rows.map(rowNumberOf));
    expect(rowNumbers, 'the grid must render the fixture rows in order').toEqual(
      fixture.rows.slice(0, 3).map((row) => String(row.rowIndex + 1)),
    );
    const cellAt = (rowOffset, columnIndex) => cellAtRow(page, rowNumbers[rowOffset], columnIndex);

    // --- 1. Horizontal alignment: centre, across a 3x2 range ----------------
    const centred = await capture(page, { method: 'PATCH', marker: formattingPath(fixture) }, async () => {
      await pickAlignment(page, panel, 'Horizontal', 'Align centre');
    });
    expect(centred.response.status(), 'the alignment write must succeed over HTTP').toBe(200);
    expect((await centred.response.json()).success).toBe(true);
    expect(centred.payload.updates, 'every cell of the range is aligned').toHaveLength(6);
    for (const update of centred.payload.updates) {
      expect(update.style, 'the patch carries only the alignment').toEqual({ horizontalAlign: 'center' });
      expect(COLUMNS, 'the update targets a column inside the range').toContain(update.column);
    }
    for (const rowOffset of [0, 1, 2]) {
      for (const columnIndex of [0, 1]) {
        await expect(cellAt(rowOffset, columnIndex), `cell ${rowOffset}/${columnIndex} is centred`).toHaveCSS('text-align', 'center', {
          timeout: 20_000,
        });
      }
    }
    // A cell outside the range is untouched.
    await expect(cellAt(0, 2), 'a cell outside the range keeps its own alignment').not.toHaveCSS('text-align', 'center');

    // --- 2. Vertical alignment: middle, which only shows on a tall row ------
    const middle = await capture(page, { method: 'PATCH', marker: formattingPath(fixture) }, async () => {
      await pickAlignment(page, panel, 'Vertical', 'Align middle');
    });
    expect(middle.response.status()).toBe(200);
    for (const update of middle.payload.updates) {
      expect(update.style).toEqual({ verticalAlign: 'middle' });
    }
    await expect(cellAt(1, 0)).toHaveCSS('vertical-align', 'middle', { timeout: 20_000 });

    // --- 3. Wrapping: the text breaks and the row grows ---------------------
    const wrapped = await capture(page, { method: 'PATCH', marker: formattingPath(fixture) }, async () => {
      await pickAlignment(page, panel, 'Wrap', 'Wrap text');
    });
    expect(wrapped.response.status()).toBe(200);
    for (const update of wrapped.payload.updates) {
      expect(update.style).toEqual({ wrap: 'wrap' });
    }
    await expect(cellAt(0, 0)).toHaveCSS('white-space', 'pre-wrap', { timeout: 20_000 });

    // --- 4. Indentation: one step is 8px of padding -------------------------
    const indented = await capture(page, { method: 'PATCH', marker: formattingPath(fixture) }, async () => {
      await panel.getByRole('button', { name: 'Increase indent', exact: true }).click();
    });
    expect(indented.response.status()).toBe(200);
    for (const update of indented.payload.updates) {
      expect(update.style).toEqual({ indent: 1 });
    }
    await expect(cellAt(0, 0)).toHaveCSS('padding-left', '16px', { timeout: 20_000 });

    // --- 5. The database holds exactly what was sent ------------------------
    const stored = await storedFormatting(page, fixture, fixture.rows[0].rowIndex, COLUMNS[0]);
    expect(stored, 'the stored style carries every applied property').toEqual({
      horizontalAlign: 'center',
      verticalAlign: 'middle',
      wrap: 'wrap',
      indent: 1,
    });

    // --- 6. A reload reads the same choices back from MongoDB ---------------
    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });
    await expect(cellAtRow(page, rowNumbers[0], 0)).toHaveCSS('text-align', 'center', { timeout: 30_000 });
    await expect(cellAtRow(page, rowNumbers[0], 0)).toHaveCSS('vertical-align', 'middle');
    await expect(cellAtRow(page, rowNumbers[0], 0)).toHaveCSS('white-space', 'pre-wrap');
    await expect(cellAtRow(page, rowNumbers[0], 0)).toHaveCSS('padding-left', '16px');

    expect(problems, `browser problems: ${problems.join('\n')}`).toEqual([]);
  });

  test('merges a range with confirmation, keeps every value, and restores it on unmerge', async ({ page }) => {
    // This test deliberately provokes 4xx responses — the confirmation a merge
    // asks for and the malformed requests at the end — so the shared `observe`
    // helper, which treats every 4xx as a browser problem, is not used here.
    // Each status is asserted explicitly instead.
    await login(page);
    await openWorksheetById(page, fixture.datasetId);
    const panel = page.getByRole('tabpanel');

    const rows = [0, 1].map((offset) => page.locator('tr.sheet-row').nth(offset));
    await rows[0].locator('td.sheet-cell').first().click();
    await rows[1].locator('td.sheet-cell').nth(1).click({ modifiers: ['Shift'] });
    const rowNumbers = await Promise.all(rows.map(rowNumberOf));

    // The values the merge is about to hide, read from the database first.
    const anchor = { rowIndex: fixture.rows[0].rowIndex, column: COLUMNS[0] };
    const hidden = [
      { rowIndex: fixture.rows[0].rowIndex, column: COLUMNS[1] },
      { rowIndex: fixture.rows[1].rowIndex, column: COLUMNS[0] },
      { rowIndex: fixture.rows[1].rowIndex, column: COLUMNS[1] },
    ];
    const before = [];
    for (const cell of [anchor, ...hidden]) before.push(await storedCell(page, fixture, cell.rowIndex, cell.column));
    expect(before.every((cell) => cell.value !== null || cell.formula), 'the fixture must hold data under the merge').toBe(true);

    // --- 1. The first attempt is refused: cells that hold data would be hidden
    const refused = await capture(page, { method: 'PUT', marker: mergesPath(fixture) }, async () => {
      await panel.getByRole('button', { name: 'Merge cells', exact: true }).click();
    });
    expect(refused.response.status(), 'a merge that hides data must be confirmed first').toBe(409);
    const refusedBody = await refused.response.json();
    expect(refusedBody.details.conflict).toBe(true);
    expect(refusedBody.details.affected, 'every covered cell that holds data is listed').toHaveLength(hidden.length);

    // --- 2. The confirmation names the cells and says they are kept ---------
    const dialog = page.getByRole('dialog', { name: 'Merge cells' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Nothing is deleted');
    for (const cell of hidden) {
      await expect(dialog).toContainText(`${cell.column} ${cell.rowIndex + 1}`);
    }

    // --- 3. Confirming writes the merge ------------------------------------
    const merged = await capture(page, { method: 'PUT', marker: mergesPath(fixture) }, async () => {
      await dialog.getByRole('button', { name: /Merge and hide these cells/ }).click();
    });
    expect(merged.response.status(), 'the confirmed merge must succeed over HTTP').toBe(200);
    const mergedBody = await merged.response.json();
    expect(mergedBody.success).toBe(true);
    expect(mergedBody.sheet.mergedRanges, 'the worksheet records the rectangle').toHaveLength(1);
    expect(mergedBody.sheet.mergedRanges[0]).toMatchObject({
      startRow: fixture.rows[0].rowIndex,
      endRow: fixture.rows[1].rowIndex,
      startColumn: COLUMNS[0],
      endColumn: COLUMNS[1],
    });
    expect(mergedBody.affected, 'the response reports what the merge hides').toHaveLength(hidden.length);

    // --- 4. The grid draws one rectangle instead of four cells --------------
    const rectangle = page.locator('td.sheet-cell[data-merge="merged"]').first();
    await expect(rectangle).toHaveAttribute('rowspan', '2', { timeout: 20_000 });
    await expect(rectangle).toHaveAttribute('colspan', '2');
    // The anchor's value is what the rectangle displays.
    await expect(rectangle).toContainText(String(before[0].value));

    // --- 5. Nothing was deleted: every covered value is still in MongoDB ----
    for (const [position, cell] of hidden.entries()) {
      const after = await storedCell(page, fixture, cell.rowIndex, cell.column);
      expect(after.value, `${cell.column} ${cell.rowIndex + 1} keeps its value`).toBe(before[position + 1].value);
      expect(after.formula, `${cell.column} ${cell.rowIndex + 1} keeps its formula`).toBe(before[position + 1].formula);
    }

    // --- 6. A reload reads the merge back from MongoDB ----------------------
    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });
    const reloaded = page.locator('td.sheet-cell[data-merge="merged"]').first();
    await expect(reloaded).toHaveAttribute('rowspan', '2', { timeout: 30_000 });
    await expect(reloaded).toHaveAttribute('colspan', '2');

    // --- 7. Unmerging restores every covered cell ---------------------------
    await reloaded.click();
    const unmerged = await capture(page, { method: 'PUT', marker: mergesPath(fixture) }, async () => {
      await page.getByRole('tabpanel').getByRole('button', { name: 'Unmerge cells', exact: true }).click();
    });
    expect(unmerged.response.status()).toBe(200);
    expect((await unmerged.response.json()).sheet.mergedRanges, 'the rectangle is gone').toEqual([]);
    await expect(page.locator('td.sheet-cell[data-merge="merged"]')).toHaveCount(0);
    // The values the merge hid are drawn again.
    for (const [position, cell] of hidden.entries()) {
      const rowOffset = position < 1 ? 0 : 1;
      const columnIndex = COLUMNS.indexOf(cell.column);
      await expect(cellAtRow(page, rowNumbers[rowOffset], columnIndex)).toContainText(String(before[position + 1].value), {
        timeout: 20_000,
      });
    }

    // --- 8. Malformed merges are rejected at the real HTTP controller -------
    const send = (ranges) => page.request.put(`${API}/api${mergesPath(fixture)}`, { data: { ranges, confirm: true } });
    const unknownColumn = await send([{ startRow: 0, endRow: 0, startColumn: 'Nope', endColumn: COLUMNS[1] }]);
    expect(unknownColumn.status()).toBe(400);
    expect((await unknownColumn.json()).message).toMatch(/Unknown column/);
    const overlapping = await send([
      { startRow: 0, endRow: 1, startColumn: COLUMNS[0], endColumn: COLUMNS[1] },
      { startRow: 1, endRow: 2, startColumn: COLUMNS[1], endColumn: COLUMNS[2] },
    ]);
    expect(overlapping.status()).toBe(400);
    expect((await overlapping.json()).message).toMatch(/cannot overlap/);
    const rogue = await send([{ startRow: 0, endRow: 0, startColumn: COLUMNS[0], endColumn: COLUMNS[1], rogue: true }]);
    expect(rogue.status()).toBe(400);
    // A rejected write stores nothing.
    const afterReject = await page.request.get(`${API}/api/datasets/${fixture.datasetId}/sheets`);
    expect(afterReject.status()).toBe(200);
    const sheetsBody = await afterReject.json();
    const sheet = sheetsBody.sheets.find((entry) => entry.id === fixture.sheetId);
    expect(sheet.mergedRanges, 'a rejected merge must store nothing').toEqual([]);
  });
});
