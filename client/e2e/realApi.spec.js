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
  readAddress,
  rowNumberOf,
} from './helpers/ui.js';

/**
 * Phase 3.3 acceptance against the real stack.
 *
 * This suite is deliberately narrower than `worksheet.spec.js` and deliberately
 * stricter about what it proves. Every request in it goes to the real API, which
 * writes to the real MongoDB: nothing is intercepted, stubbed or fulfilled by
 * Playwright, and the formatting assertions are made three ways — on the
 * rendered computed style, on the bytes the browser sent, and on the document
 * the database returned through `GET /datasets/:id/rows`.
 *
 * Isolation. Each test creates its own dataset through
 * `server/scripts/seed-realapi-fixture.mjs` and removes it again, so no test
 * reads state another test wrote and no test leaves state behind. The dataset is
 * named, so a run that dies mid-test is cleaned up by the next run's seed rather
 * than accumulating fixtures.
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

/** The block the border commands run against: three rows by three columns. */
const COLUMNS = ['City', 'Status', 'Premium'];
const CUSTOM_COLOUR = '#1f8a4c';
const CUSTOM_COLOUR_RGB = 'rgb(31, 138, 76)';
const DEFAULT_BORDER_COLOUR = '#4a4455';

/**
 * Every cell of a 3x3 block that an *outside* border draws on, and which of its
 * edges it draws. The centre cell is absent on purpose: an outside border must
 * leave the interior of the range alone, and that absence is asserted below.
 */
const EDGE_SIDES = [
  [0, 0, ['top', 'left']],
  [0, 1, ['top']],
  [0, 2, ['top', 'right']],
  [1, 0, ['left']],
  [1, 2, ['right']],
  [2, 0, ['bottom', 'left']],
  [2, 1, ['bottom']],
  [2, 2, ['bottom', 'right']],
];

/** The side sets a 3x3 outside border must produce, sorted for comparison. */
const EXPECTED_SIDE_SETS = [
  'bottom',
  'bottom,left',
  'bottom,right',
  'left',
  'left,top',
  'right',
  'right,top',
  'top',
].sort();

/** The side sets the four corners must carry once the style is applied. */
const EXPECTED_EDGE = { style: 'dashed', width: 3, color: CUSTOM_COLOUR };

/**
 * The grid draws its own 1px separator on every cell's right and bottom edge
 * (`.sheet-cell` in styles.css), so a *cleared* edge is not `0px` on those two
 * sides — it falls back to the separator. `top` and `left` carry no separator,
 * so there a cleared edge really is 0px.
 *
 * Both facts are asserted, because together they say the cell's own border is
 * gone rather than merely thinner, and the inline style carries no border
 * declaration at all.
 */
const GRIDLINE_COLOUR = 'rgba(255, 255, 255, 0.05)';
const SEPARATOR_SIDES = ['right', 'bottom'];

/**
 * Asserts that a cell no longer carries a border of its own.
 *
 * @param {import('@playwright/test').Locator} cell
 * @param {string[]} sides
 * @param {string} label
 */
async function expectCleared(cell, sides, label) {
  const inline = (await cell.getAttribute('style')) || '';
  expect(inline, `${label}: the cell must carry no border declaration of its own`).not.toMatch(/border/i);
  for (const side of sides) {
    if (SEPARATOR_SIDES.includes(side)) {
      await expect(cell, `${label}: the ${side} edge must fall back to the grid separator`).toHaveCSS(
        `border-${side}-width`,
        '1px',
        { timeout: 20_000 },
      );
      await expect(cell).toHaveCSS(`border-${side}-color`, GRIDLINE_COLOUR);
      await expect(cell).toHaveCSS(`border-${side}-style`, 'solid');
    } else {
      await expect(cell, `${label}: the ${side} edge must be gone`).toHaveCSS(`border-${side}-width`, '0px', {
        timeout: 20_000,
      });
    }
  }
}

function formattingPath(fixture) {
  return `/datasets/${fixture.datasetId}/sheets/${fixture.sheetId}/formatting`;
}

function rowsPath(fixture) {
  return `${API}/api/datasets/${fixture.datasetId}/rows?limit=50&sheetId=${fixture.sheetId}`;
}

/**
 * Runs the fixture script and parses its single line of JSON.
 *
 * The script is the only thing in this suite that touches the database directly,
 * and it only ever creates or removes the throwaway dataset the test is about to
 * use. Everything the test itself observes comes from the HTTP API.
 */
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
  expect(fixture.rows?.length ?? 0, 'the fixture must carry rows to format').toBeGreaterThan(3);
  return fixture;
}

/**
 * Captures the real formatting PATCH that `action` triggers.
 *
 * Both waiters are registered before the action runs, so the request cannot slip
 * past them, and the response is awaited separately so a write that the browser
 * never saw succeed cannot be reported as a success.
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
  // Read the payload off the response's own request. Reading it off the
  // `waitForRequest` result would assert bytes that a second, unrelated PATCH
  // could have replaced.
  return { request, response, payload: response.request().postDataJSON() };
}

/**
 * Prints the rendered state of every cell of the block to the test log.
 *
 * A border that survives a clear is invisible in an assertion message: the
 * locator and the expected value are identical to the ones for a border that
 * did clear. This dumps the inline style attribute and all four computed edges,
 * so the CI log says which layer kept the border — the document, the client
 * state, or the DOM.
 */
async function dumpBlock(page, rowNumbers, label) {
  const lines = [];
  for (let rowOffset = 0; rowOffset < 3; rowOffset += 1) {
    for (let columnIndex = 0; columnIndex < 3; columnIndex += 1) {
      const cell = cellAtRow(page, rowNumbers[rowOffset], columnIndex);
      const inline = await cell.getAttribute('style');
      const computed = await cell.evaluate((element) => {
        const style = getComputedStyle(element);
        return ['top', 'bottom', 'left', 'right']
          .map((side) => {
            const name = `border${side[0].toUpperCase()}${side.slice(1)}`;
            return `${side}:${style[`${name}Width`]}/${style[`${name}Style`]}/${style[`${name}Color`]}`;
          })
          .join(' ');
      });
      lines.push(`DIAG ${label} r${rowOffset}c${columnIndex} inline=${inline || '(none)'} computed=${computed}`);
    }
  }
  console.log(lines.join('\n'));
}

/** Asserts every edge of every update in a formatting payload. */
function expectEdges(payload, expected) {
  const updates = payload?.updates;
  expect(Array.isArray(updates) && updates.length > 0, 'the payload must carry updates').toBe(true);
  for (const update of updates) {
    const sides = update.style?.borders || {};
    expect(Object.keys(sides).length, 'an update must carry at least one edge').toBeGreaterThan(0);
    for (const side of Object.values(sides)) {
      expect(side, 'every edge must carry the applied style, weight and colour').toEqual(expected);
    }
  }
}

test.describe('VozGrid worksheet — real API, real MongoDB', () => {
  let fixture = null;

  test.beforeEach(async () => {
    fixture = await seedFixture();
  });

  // Deterministic cleanup, even when a test fails halfway through. The test
  // itself also deletes the dataset and proves it is gone; this is the backstop
  // that makes a crashed run self-healing rather than a leak.
  test.afterEach(async () => {
    if (!fixture) return;
    await runFixtureScript(['purge', fixture.datasetId]);
    fixture = null;
  });

  test('draws outside borders with a custom colour on a range, persists them, and clears them', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheetById(page, fixture.datasetId);

    const panel = page.getByRole('tabpanel');
    const renderedRows = [0, 1, 2].map((offset) => page.locator('tr.sheet-row').nth(offset));

    // --- 1. Select a 3x3 block with the grid's own shift-click -------------
    await renderedRows[0].locator('td.sheet-cell').first().click();
    await renderedRows[2].locator('td.sheet-cell').nth(2).click({ modifiers: ['Shift'] });
    const rowNumbers = await Promise.all(renderedRows.map(rowNumberOf));
    // The rendered header is `rowIndex + 1`, so this ties every cell the test
    // touches to the row document the fixture created. Without it, a grid that
    // rendered the wrong rows could still satisfy the assertions below.
    expect(rowNumbers, 'the grid must render the fixture rows in order').toEqual(
      fixture.rows.slice(0, 3).map((row) => String(row.rowIndex + 1)),
    );
    expect(await readAddress(page), 'a range must be selected').toMatch(/^[A-Z]+\d+$/);
    const cellAt = (rowOffset, columnIndex) => cellAtRow(page, rowNumbers[rowOffset], columnIndex);

    // --- 2. Outside Borders: the real request and the real response --------
    const outside = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Borders', exact: true }).click();
      await page.getByRole('option', { name: 'Outside Borders' }).click();
    });

    expect(outside.response.status(), 'the formatting write must succeed over HTTP').toBe(200);
    const outsideBody = await outside.response.json();
    expect(outsideBody.success).toBe(true);
    expect(outsideBody.rejected, 'no cell may be rejected').toEqual([]);
    expect(outsideBody.cells, 'eight cells of a 3x3 block carry an outer edge').toBe(8);
    expect(outsideBody.updated, 'three row documents are written').toBe(3);

    const outsideUpdates = outside.payload.updates;
    expect(outsideUpdates).toHaveLength(8);
    const sideSets = new Map();
    for (const update of outsideUpdates) {
      expect(update.rowId, 'every update must name a real row of this dataset').toMatch(/^[a-f0-9]{24}$/);
      expect(COLUMNS, 'every update must target a column inside the block').toContain(update.column);
      const sides = update.style?.borders || {};
      expect(Object.keys(sides).length, 'an update must carry at least one edge').toBeGreaterThan(0);
      sideSets.set(`${update.rowId}:${update.column}`, Object.keys(sides).sort().join(','));
    }
    expect(
      [...sideSets.values()].sort(),
      'an outside border draws the outer edges and leaves the interior alone',
    ).toEqual(EXPECTED_SIDE_SETS);

    // --- 3. Border style: dashed on every edge the block carries -----------
    const styled = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Border Style', exact: true }).click();
      await page.getByRole('option', { name: 'Dashed' }).click();
    });
    expect(styled.response.status()).toBe(200);
    expect((await styled.response.json()).success).toBe(true);
    expectEdges(styled.payload, { style: 'dashed', width: 1, color: DEFAULT_BORDER_COLOUR });
    for (const [rowOffset, columnIndex, sides] of EDGE_SIDES) {
      for (const side of sides) {
        await expect(
          cellAt(rowOffset, columnIndex),
          `the ${side} edge of ${rowOffset}/${columnIndex} must be dashed`,
        ).toHaveCSS(`border-${side}-style`, 'dashed', { timeout: 20_000 });
      }
    }

    // --- 4. Border weight: thick (3px) -------------------------------------
    const weighted = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Border Weight', exact: true }).click();
      await page.getByRole('option', { name: 'Thick' }).click();
    });
    expect(weighted.response.status()).toBe(200);
    expect((await weighted.response.json()).success).toBe(true);
    expectEdges(weighted.payload, { style: 'dashed', width: 3, color: DEFAULT_BORDER_COLOUR });
    for (const [rowOffset, columnIndex, sides] of EDGE_SIDES) {
      for (const side of sides) {
        await expect(cellAt(rowOffset, columnIndex)).toHaveCSS(`border-${side}-width`, '3px', { timeout: 20_000 });
      }
    }

    // --- 5. Border colour: a custom hex value, not a palette preset --------
    const coloured = await captureFormattingPatch(page, fixture, async () => {
      await panel.getByRole('button', { name: 'Border Colour', exact: true }).click();
      const picker = page.getByRole('dialog', { name: 'Border Colour picker' });
      await expect(picker).toBeVisible();
      await picker.getByLabel('Custom border colour').fill(CUSTOM_COLOUR);
    });
    expect(coloured.response.status()).toBe(200);
    expect((await coloured.response.json()).success).toBe(true);
    expectEdges(coloured.payload, EXPECTED_EDGE);
    for (const [rowOffset, columnIndex, sides] of EDGE_SIDES) {
      for (const side of sides) {
        await expect(
          cellAt(rowOffset, columnIndex),
          `the ${side} edge of ${rowOffset}/${columnIndex} must be the custom colour`,
        ).toHaveCSS(`border-${side}-color`, CUSTOM_COLOUR_RGB, { timeout: 20_000 });
      }
    }
    // The interior of the range is left alone by an outside border.
    await expect(
      cellAt(1, 1),
      'an outside border must not draw inside the range',
    ).toHaveCSS('border-top-width', '0px');

    await dumpBlock(page, rowNumbers, 'after-colour');

    // --- 6. Reload: the border must come back from MongoDB -----------------
    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });
    expect(
      await Promise.all(renderedRows.map(rowNumberOf)),
      'the same rows must render after a reload',
    ).toEqual(rowNumbers);
    for (const [rowOffset, columnIndex, sides] of EDGE_SIDES) {
      for (const side of sides) {
        await expect(cellAt(rowOffset, columnIndex), 'the border must survive a reload').toHaveCSS(
          `border-${side}-width`,
          '3px',
          { timeout: 20_000 },
        );
        await expect(cellAt(rowOffset, columnIndex)).toHaveCSS(`border-${side}-style`, 'dashed');
        await expect(cellAt(rowOffset, columnIndex)).toHaveCSS(`border-${side}-color`, CUSTOM_COLOUR_RGB);
      }
    }

    // --- 7. Read the formatting back from the real API ---------------------
    const readBack = await page.request.get(rowsPath(fixture));
    expect(readBack.status()).toBe(200);
    const readBackBody = await readBack.json();
    expect(readBackBody.success).toBe(true);
    expect(readBackBody.rows, 'the fixture must be returned in full').toHaveLength(fixture.rowCount);
    const storedByIndex = new Map(readBackBody.rows.map((row) => [row.rowIndex, row]));

    for (const [rowOffset, columnIndex, sides] of EDGE_SIDES) {
      const rowIndex = fixture.rows[rowOffset].rowIndex;
      const column = COLUMNS[columnIndex];
      const stored = storedByIndex.get(rowIndex)?.formatting?.[column];
      expect(stored, `${column} of row ${rowIndex} must be stored beside the value`).toBeTruthy();
      for (const side of sides) {
        expect(
          stored.borders?.[side],
          `the ${side} edge of ${column}@${rowIndex} must be persisted as dashed 3px ${CUSTOM_COLOUR}`,
        ).toEqual(EXPECTED_EDGE);
      }
      // Formatting is presentation: the stored value is untouched.
      expect(storedByIndex.get(rowIndex).rowData[column], 'the stored value must be unchanged').toBeTruthy();
    }
    expect(
      storedByIndex.get(fixture.rows[1].rowIndex)?.formatting?.[COLUMNS[1]] || {},
      'the interior cell must carry no borders at all',
    ).toEqual({});

    // --- 8. Clear Borders, then reload and confirm it stayed cleared -------
    const cleared = await captureFormattingPatch(page, fixture, async () => {
      // A reload drops the selection, so the range is selected again first.
      await cellAt(0, 0).click();
      await cellAt(2, 2).click({ modifiers: ['Shift'] });
      await panel.getByRole('button', { name: 'Clear Borders', exact: true }).click();
    });
    expect(cleared.response.status()).toBe(200);
    expect((await cleared.response.json()).success).toBe(true);
    const clearedUpdates = cleared.payload.updates;
    expect(clearedUpdates, 'every cell of the block is cleared').toHaveLength(9);
    for (const update of clearedUpdates) {
      expect(update.style.borders, 'clearing removes all four edges of a cell').toEqual({
        top: null,
        bottom: null,
        left: null,
        right: null,
      });
    }
    // The document is the source of truth. If it is clean here and the DOM is
    // not, the fault is in the client, and the dump below says which cell.
    const clearedReadBackEarly = await page.request.get(rowsPath(fixture));
    expect(clearedReadBackEarly.status()).toBe(200);
    const earlyRows = new Map((await clearedReadBackEarly.json()).rows.map((row) => [row.rowIndex, row]));
    for (let rowOffset = 0; rowOffset < 3; rowOffset += 1) {
      for (let columnIndex = 0; columnIndex < 3; columnIndex += 1) {
        expect(
          earlyRows.get(fixture.rows[rowOffset].rowIndex)?.formatting?.[COLUMNS[columnIndex]] || {},
          `the document must be clean after clearing ${COLUMNS[columnIndex]}@${fixture.rows[rowOffset].rowIndex}`,
        ).toEqual({});
      }
    }
    await dumpBlock(page, rowNumbers, 'after-clear');

    for (const [rowOffset, columnIndex, sides] of EDGE_SIDES) {
      await expectCleared(
        cellAt(rowOffset, columnIndex),
        sides,
        `clearing must remove the ${sides.join(' and ')} edge of ${rowOffset}/${columnIndex}`,
      );
    }

    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });
    expect(
      await Promise.all(renderedRows.map(rowNumberOf)),
      'the same rows must render after the second reload',
    ).toEqual(rowNumbers);
    for (const [rowOffset, columnIndex, sides] of EDGE_SIDES) {
      await expectCleared(
        cellAt(rowOffset, columnIndex),
        sides,
        `the ${sides.join(' and ')} edge of ${rowOffset}/${columnIndex} must stay cleared after a reload`,
      );
    }
    const clearedReadBack = await page.request.get(rowsPath(fixture));
    expect(clearedReadBack.status()).toBe(200);
    const clearedBody = await clearedReadBack.json();
    const clearedStored = new Map(clearedBody.rows.map((row) => [row.rowIndex, row]));
    for (const [rowOffset, columnIndex] of EDGE_SIDES) {
      expect(
        clearedStored.get(fixture.rows[rowOffset].rowIndex)?.formatting?.[COLUMNS[columnIndex]] || {},
        'the cleared edge must be gone from the document, not merely hidden',
      ).toEqual({});
    }

    // --- 9. Clean up the test dataset --------------------------------------
    const removed = await page.request.delete(`${API}/api/datasets/${fixture.datasetId}`);
    expect(removed.status()).toBe(200);
    expect((await removed.json()).success).toBe(true);
    const gone = await page.request.get(`${API}/api/datasets/${fixture.datasetId}`);
    expect(gone.status(), 'the dataset must no longer exist').toBe(404);

    expect(problems, `browser problems: ${problems.join('\n')}`).toEqual([]);
  });

  test('rejects malformed border properties at the real HTTP controller', async ({ page }) => {
    await login(page);

    const url = `${API}/api${formattingPath(fixture)}`;
    const rowId = fixture.rows[0].id;
    const column = COLUMNS[0];
    const send = (style) => page.request.patch(url, { data: { updates: [{ rowId, column, style }] } });

    // (a) A side that is a string rather than an object. The HTTP schema rejects
    //     this before the service is reached, which is the gap that once let a
    //     border write return 400 with no explanation.
    const stringSide = await send({ borders: { top: 'solid' } });
    expect(stringSide.status()).toBe(400);
    expect((await stringSide.json()).message).toBe('Please check the worksheet details.');

    // (b) An unknown line style: the envelope is well formed, the meaning is not.
    const badStyle = await send({ borders: { top: { style: 'wavy', width: 1, color: '#112233' } } });
    expect(badStyle.status()).toBe(400);
    expect((await badStyle.json()).message).toMatch(/Border style must be one of/);

    // (c) A width outside the supported presets.
    const badWidth = await send({ borders: { top: { style: 'solid', width: 9, color: '#112233' } } });
    expect(badWidth.status()).toBe(400);
    expect((await badWidth.json()).message).toMatch(/Border width must be one of/);

    // (d) A colour that is not a six-digit hex value.
    const badColour = await send({ borders: { top: { style: 'solid', width: 1, color: 'red' } } });
    expect(badColour.status()).toBe(400);
    expect((await badColour.json()).message).toMatch(/six-digit hex colour/);

    // (e) An unknown property inside a side.
    const unknownProperty = await send({ borders: { top: { style: 'solid', radius: 4 } } });
    expect(unknownProperty.status()).toBe(400);
    expect((await unknownProperty.json()).message).toBe('Please check the worksheet details.');

    // (f) An unknown side name.
    const unknownSide = await send({ borders: { diagonal: { style: 'solid', width: 1, color: '#112233' } } });
    expect(unknownSide.status()).toBe(400);
    expect((await unknownSide.json()).message).toMatch(/Unknown border side/);

    // Nothing was stored: a rejected write must not leave a partial style behind.
    const rows = await page.request.get(rowsPath(fixture));
    expect(rows.status()).toBe(200);
    const rowsBody = await rows.json();
    const stored = rowsBody.rows.find((row) => row.rowIndex === fixture.rows[0].rowIndex);
    expect(stored, 'the fixture row must still be there').toBeTruthy();
    expect(stored.formatting[column] || {}, 'a rejected write must store nothing').toEqual({});
  });
});
