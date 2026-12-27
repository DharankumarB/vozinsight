import path from 'node:path';
import { test, expect } from '@playwright/test';

/**
 * Where ribbon screenshots are written. CI sets RIBBON_SHOT_DIR to an absolute
 * path so the upload step does not depend on the test process's working
 * directory; locally it falls back to test-results/ribbon.
 */
const SHOT_DIR = process.env.RIBBON_SHOT_DIR || path.join(process.cwd(), 'test-results', 'ribbon');

/**
 * Real-browser acceptance for the VozGrid worksheet.
 *
 * Every assertion observes the rendered UI or the bytes of a downloaded file.
 * Nothing is stubbed: the page talks to the real API, which talks to real
 * MongoDB.
 *
 * Prerequisites (provided by CI, or set up manually):
 *   - API on :5000, client on :5173
 *   - `server/scripts/seed-e2e.mjs` has created the E2E account and dataset
 */

const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const PASSWORD = process.env.E2E_PASSWORD || 'E2eTestPassword!234';

/**
 * Collects console errors, page errors and failed network requests.
 *
 * HTTP status is judged from the response, not from the browser's console text:
 * a 401 from /auth/me is the app probing for a session before login and is the
 * expected answer, while the console only reports "Failed to load resource"
 * without saying which URL failed.
 */
function observe(page, problems) {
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

async function login(page) {
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(EMAIL);
  await page.getByPlaceholder('Enter your password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30_000 });
}

/** TEMPORARY diagnostic: dumps a cell's inline and computed style to the log. */
async function dumpCell(page, label, cell) {
  const inline = await cell.getAttribute('style');
  const computed = await cell.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      borderTop: s.borderTop,
      borderTopWidth: s.borderTopWidth,
      borderTopStyle: s.borderTopStyle,
      borderBottomStyle: s.borderBottomStyle,
      borderLeftStyle: s.borderLeftStyle,
      background: s.backgroundColor,
      fontWeight: s.fontWeight,
    };
  });
  const notice = await page.locator('.spreadsheet-notice, [role="alert"]').allInnerTexts();
  console.log(`DIAG ${label} inline=${JSON.stringify(inline)} computed=${JSON.stringify(computed)} notices=${JSON.stringify(notice)}`);
}

async function openWorksheet(page) {
  await page.goto('/');
  // The dashboard renders each dataset as a card; the card's only link is
  // "View profile", and the dataset name is a heading inside the card.
  const card = page.locator('.dataset-item').filter({ hasText: 'E2E Policies' });
  await card.waitFor({ timeout: 30_000 });
  await expect(card.getByRole('heading', { name: 'E2E Policies' })).toBeVisible();
  const profileHref = await card.getByRole('link', { name: 'View profile' }).getAttribute('href');
  const datasetId = String(profileHref || '').split('/').filter(Boolean).pop();
  expect(datasetId, 'the dataset card must link to its profile').toBeTruthy();
  // The profile page only exposes the VozGrid link once the dataset has been
  // profiled, and the seed deliberately does not profile it. The worksheet
  // route itself needs no profile, so navigate to it directly.
  await page.goto(`/datasets/${datasetId}/spreadsheet`);
  await page.getByRole('grid').waitFor({ timeout: 30_000 });
}

test.describe('VozGrid worksheet — real browser', () => {
  test('filters, sorts, saves a view, restores it after reload, and exports', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheet(page);

    // --- 1. Open a column filter menu -------------------------------------
    await page.getByRole('button', { name: 'Filter City' }).click();
    const cityMenu = page.getByRole('dialog', { name: 'Filter City' });
    await expect(cityMenu).toBeVisible();

    // --- 2. Apply a text filter -------------------------------------------
    await cityMenu.locator('select').first().selectOption('equals');
    await cityMenu.getByRole('textbox').fill('Chennai');
    await cityMenu.getByRole('button', { name: 'Apply' }).click();

    // The status bar must report the filtered count against the dataset total.
    await expect(page.getByText(/Showing \d+ of 250 records/)).toBeVisible({ timeout: 20_000 });

    // --- 3. Apply a numeric filter on top (multiple filters) --------------
    await page.getByRole('button', { name: 'Filter Premium' }).click();
    const premiumMenu = page.getByRole('dialog', { name: 'Filter Premium' });
    await premiumMenu.locator('select').first().selectOption('greaterThan');
    await premiumMenu.getByRole('spinbutton').fill('3000');
    await premiumMenu.getByRole('button', { name: 'Apply' }).click();

    // Two chips must be present; clearing one must not remove the other.
    await expect(page.locator('.sheet-filter-chip')).toHaveCount(2);
    await page.locator('.sheet-filter-chip').first().click();
    await expect(page.locator('.sheet-filter-chip')).toHaveCount(1);

    // The chip that was removed was the City condition (conditions keep their
    // order), so restoring the count means re-applying City, not Premium.
    await page.getByRole('button', { name: 'Filter City' }).click();
    const cityMenu2 = page.getByRole('dialog', { name: 'Filter City' });
    await cityMenu2.locator('select').first().selectOption('equals');
    await cityMenu2.getByRole('textbox').fill('Chennai');
    await cityMenu2.getByRole('button', { name: 'Apply' }).click();
    await expect(page.locator('.sheet-filter-chip')).toHaveCount(2);

    // --- 4. Sort descending from the filter menu --------------------------
    await page.getByRole('button', { name: 'Filter Premium' }).click();
    const sortMenu = page.getByRole('dialog', { name: 'Filter Premium' });
    await sortMenu.getByRole('button', { name: /Z → A/ }).click();
    await sortMenu.getByRole('button', { name: 'Close filter' }).click();
    await expect(page.locator('.sheet-col-sort')).toBeVisible();

    // --- 5. Save a filter view --------------------------------------------
    await page.getByRole('button', { name: 'Save as view' }).click();
    const viewDialog = page.getByRole('dialog', { name: 'Save filter view' });
    await expect(viewDialog).toBeVisible();
    await viewDialog.getByRole('textbox').fill('E2E Chennai high premium');
    await viewDialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Saved view/ })).toBeVisible({ timeout: 20_000 });

    // --- 6. Reload and restore the saved view ------------------------------
    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });

    const viewSelect = page.locator('#sheet-view-select');
    await expect(viewSelect).toBeVisible();
    await viewSelect.selectOption({ label: 'E2E Chennai high premium' });
    await expect(page.getByText(/Showing \d+ of 250 records/)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.sheet-filter-chip')).toHaveCount(2);

    // --- 7. Export the filtered view ---------------------------------------
    const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: /^Export/ }).first().click();
    await page.getByRole('button', { name: /CSV/ }).first().click();
    const download = await downloadPromise;
    expect(await download.path(), 'the export must produce a file').toBeTruthy();

    // --- 8. No console errors or failed requests ---------------------------
    expect(problems, `browser problems: ${problems.join('\n')}`).toEqual([]);
  });

  /**
   * Formula entry, calculation, persistence and dependency tracking.
   *
   * This used to be conditional on a selector existing, which meant a broken
   * formula bar would silently skip the whole sequence. It is now unconditional:
   * if the control is missing the test fails at step 1.
   */
  test('enters a formula, recalculates a dependent cell, and persists both across reload', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheet(page);

    // --- 1. The real formula editing control -------------------------------
    const formulaBar = page.getByLabel('Formula bar', { exact: true });
    await expect(formulaBar, 'the formula bar must exist on the worksheet').toBeVisible();

    // Cells are driven by the address the worksheet itself reports, not by a
    // guess about DOM order: the grid virtualises its rows, so the rendered row
    // order and the row index behind a click can differ. The address span is
    // the single source of truth, and a row is located by the same number.
    const addressOf = async () => (await page.locator('.sheet-formula-address').innerText()).trim();
    const cellAtAddress = (address, columnIndex = 0) => {
      const rowNumber = address.replace(/^[A-Z]+/, '');
      return page
        .locator(`tr.sheet-row:has(.sheet-row-header span:text-is("${rowNumber}"))`)
        .locator('td.sheet-cell')
        .nth(columnIndex);
    };

    await page.locator('tr.sheet-row').first().locator('td.sheet-cell').first().click();
    const addressA = await addressOf();
    expect(addressA, 'a cell must be selected').toMatch(/^[A-Z]+\d+$/);

    // --- 2. Enter a formula and commit it ----------------------------------
    await formulaBar.fill('=2+3');
    await formulaBar.press('Enter');
    // The browser must not compute this: the result comes back from the server.
    await expect(cellAtAddress(addressA).locator('.sheet-cell-value'), `${addressA} must show the calculated result`).toHaveText('5', {
      timeout: 20_000,
    });

    // --- 3. A second cell depends on the first -----------------------------
    const rowOf = page.locator(
      `tr.sheet-row:has(.sheet-row-header span:text-is("${addressA.replace(/^[A-Z]+/, '')}"))`,
    );
    await rowOf.locator('td.sheet-cell').nth(1).click();
    const addressB = await addressOf();
    await formulaBar.fill(`=${addressA}*2`);
    await formulaBar.press('Enter');
    await expect(cellAtAddress(addressB, 1).locator('.sheet-cell-value'), 'the dependent cell must show the precedent doubled').toHaveText('10', {
      timeout: 20_000,
    });

    // --- 4. Reload: both formulas and both results must persist ------------
    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });
    await rowOf.locator('td.sheet-cell').nth(0).click();
    expect(await addressOf(), 'the same cell must still be selected after reload').toBe(addressA);
    await expect(cellAtAddress(addressA).locator('.sheet-cell-value'), 'the formula must survive a reload').toHaveText('5', { timeout: 20_000 });
    await expect(cellAtAddress(addressB, 1).locator('.sheet-cell-value'), 'the dependent formula must survive a reload').toHaveText('10', { timeout: 20_000 });

    // --- 5. Editing the dependency must recalculate the dependent cell ------
    await rowOf.locator('td.sheet-cell').nth(0).click();
    await formulaBar.fill('=2+4');
    await formulaBar.press('Enter');
    await expect(cellAtAddress(addressA).locator('.sheet-cell-value'), 'the edited cell must recalculate').toHaveText('6', { timeout: 20_000 });
    await expect(cellAtAddress(addressB, 1).locator('.sheet-cell-value'), 'the dependent cell must follow its precedent').toHaveText('12', { timeout: 20_000 });

    // --- 6. No console errors or failed requests ---------------------------
    expect(problems, `browser problems: ${problems.join('\n')}`).toEqual([]);
  });

  /**
   * Ribbon architecture: tab navigation, group layout, honest disabled states,
   * and proof that switching tabs leaves the worksheet untouched.
   *
   * Screenshots of every tab are written to test-results/ribbon/ so the
   * acceptance report can show the real rendered interface.
   */
  test('switches ribbon tabs without disturbing the worksheet', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheet(page);

    const ribbonTabs = page.getByRole('tablist', { name: 'VozGrid ribbon' });
    await expect(ribbonTabs).toBeVisible();

    // --- 1. All seven tabs are present, Home active ------------------------
    const expectedTabs = ['Home', 'Insert', 'Page Layout', 'Formulas', 'Data', 'Review', 'View'];
    await expect(ribbonTabs.getByRole('tab')).toHaveCount(7);
    for (const name of expectedTabs) {
      await expect(ribbonTabs.getByRole('tab', { name, exact: true })).toBeVisible();
    }
    await expect(ribbonTabs.getByRole('tab', { name: 'Home', exact: true })).toHaveAttribute('aria-selected', 'true');

    // --- 2. Home shows its command groups ----------------------------------
    const panel = page.getByRole('tabpanel');
    for (const group of ['Clipboard', 'Font', 'Borders', 'Alignment', 'Number', 'Appearance', 'Editing']) {
      await expect(panel.getByRole('group', { name: group, exact: true })).toBeVisible();
    }

    // --- 3. Unbuilt commands are disabled, working ones are not ------------
    await expect(panel.getByRole('button', { name: 'Bold', exact: true })).toBeEnabled();
    await expect(panel.getByRole('button', { name: 'Format Painter', exact: true })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Copy', exact: true })).toBeEnabled();
    await expect(panel.getByRole('button', { name: 'Find', exact: true })).toBeEnabled();

    // --- 4. Every tab renders its own groups and leaves the grid intact -----
    const groupsByTab = {
      Insert: ['Tables', 'Charts', 'PivotTables', 'Illustrations', 'Links'],
      'Page Layout': ['Page Setup', 'Sheet Options', 'Print'],
      Formulas: ['Function Library', 'Calculation', 'Formula Auditing'],
      Data: ['Sort & Filter', 'Queries', 'Data Tools'],
      Review: ['Notes', 'Protect', 'Changes'],
      View: ['Workbook Views', 'Show', 'Freeze', 'Zoom'],
    };

    await page.screenshot({ path: path.join(SHOT_DIR, 'home.png'), fullPage: false });

    for (const [tabName, groups] of Object.entries(groupsByTab)) {
      await ribbonTabs.getByRole('tab', { name: tabName, exact: true }).click();
      await expect(ribbonTabs.getByRole('tab', { name: tabName, exact: true })).toHaveAttribute('aria-selected', 'true');
      for (const group of groups) {
        await expect(panel.getByRole('group', { name: group, exact: true })).toBeVisible();
      }
      // The worksheet must survive every switch: same grid, same loaded rows.
      await expect(page.getByRole('grid')).toBeVisible();
      await expect(page.locator('.sheet-cell-value').first()).toBeVisible();
      const slug = tabName.toLowerCase().replace(/\s+/g, '-');
      await page.screenshot({ path: path.join(SHOT_DIR, `${slug}.png`), fullPage: false });
    }

    // --- 4b. Responsive layouts, captured from the real rendered interface ---
    // The ribbon must collapse to compact command widths and dropdowns on
    // tablet and phone widths without the worksheet becoming unusable.
    const desktopViewport = page.viewportSize();
    await page.setViewportSize({ width: 820, height: 900 });
    await ribbonTabs.getByRole('tab', { name: 'Home', exact: true }).click();
    await expect(page.getByRole('grid')).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, 'tablet-home.png') });

    await page.setViewportSize({ width: 390, height: 844 });
    await ribbonTabs.getByRole('tab', { name: 'View', exact: true }).click();
    await expect(page.getByRole('grid')).toBeVisible();
    await expect(ribbonTabs.getByRole('tab')).toHaveCount(7);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-view.png') });

    await page.setViewportSize(desktopViewport);
    await ribbonTabs.getByRole('tab', { name: 'Home', exact: true }).click();

    // --- 5. A working command drives real worksheet behaviour ---------------
    await ribbonTabs.getByRole('tab', { name: 'Data', exact: true }).click();
    await panel.getByRole('button', { name: 'Sort Ascending', exact: true }).click();
    await expect(page.locator('.sheet-col-sort')).toBeVisible({ timeout: 20_000 });

    await panel.getByRole('button', { name: 'Clear Filters', exact: true }).click();
    await expect(page.locator('.sheet-col-sort')).toHaveCount(0, { timeout: 20_000 });

    // --- 6. Keyboard navigation across tabs ---------------------------------
    await ribbonTabs.getByRole('tab', { name: 'Home', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(ribbonTabs.getByRole('tab', { name: 'Insert', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(ribbonTabs.getByRole('tab', { name: 'View', exact: true })).toHaveAttribute('aria-selected', 'true');

    // --- 7. The worksheet is still fully usable ------------------------------
    await expect(page.getByRole('grid')).toBeVisible();
    await expect(page.locator('.sheet-cell-value').first()).toBeVisible();
    await expect(page.getByLabel('Formula bar', { exact: true })).toBeVisible();

    // --- 8. No console errors or failed requests ----------------------------
    expect(problems, `browser problems: ${problems.join('\n')}`).toEqual([]);
  });

  /**
   * Font formatting, cell fill, persistence and undo.
   *
   * Every assertion observes the rendered inline style or the bytes written by
   * the API: nothing is stubbed, and the cell is located by the address the
   * worksheet itself reports.
   */
  test('formats cells, survives a reload, and undoes the change', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheet(page);

    const panel = page.getByRole('tabpanel');
    const ribbonTabs = page.getByRole('tablist', { name: 'VozGrid ribbon' });
    await expect(ribbonTabs.getByRole('tab', { name: 'Home', exact: true })).toHaveAttribute('aria-selected', 'true');

    const addressOf = async () => (await page.locator('.sheet-formula-address').innerText()).trim();
    // A cell is located by the row number its own header renders, never by the
    // formula bar. The formula bar reports the row's stored `rowIndex`, while
    // the header reports the same number — but reading it off the row that was
    // actually clicked removes any dependence on how the two are derived, so a
    // mismatch can never make this test assert against the wrong cell.
    const rowNumberOf = (rowLocator) => rowLocator
      .locator('.sheet-row-header span')
      .first()
      .innerText()
      .then((text) => text.trim());
    const cellAtRow = (rowNumber, columnIndex = 0) => page
      .locator(`tr.sheet-row:has(.sheet-row-header span:text-is("${rowNumber}"))`)
      .locator('td.sheet-cell')
      .nth(columnIndex);

    // --- 1. Select the first cell ------------------------------------------
    const firstRow = page.locator('tr.sheet-row').first();
    await firstRow.locator('td.sheet-cell').first().click();
    const address = await addressOf();
    expect(address, 'a cell must be selected').toMatch(/^[A-Z]+\d+$/);
    const rowNumber = await rowNumberOf(firstRow);
    expect(rowNumber, 'the clicked row must render a row number').toMatch(/^\d+$/);
    const cell = () => cellAtRow(rowNumber);
    // Formatting is presentation: the stored value must be untouched by every
    // step below, so it is captured before any of them run.
    const valueBefore = await cell().locator('.sheet-cell-value').innerText();

    // --- 2. Bold from the ribbon -------------------------------------------
    await expect(panel.getByRole('button', { name: 'Bold', exact: true })).toBeEnabled();
    await panel.getByRole('button', { name: 'Bold', exact: true }).click();
    await expect(cell(), 'the cell must render bold').toHaveCSS('font-weight', '700', { timeout: 20_000 });

    // The ribbon must reflect the state it just wrote.
    await expect(panel.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'true');

    // --- 3. Font colour from the picker ------------------------------------
    await panel.getByRole('button', { name: 'Font Colour', exact: true }).click();
    const fontPicker = page.getByRole('dialog', { name: 'Font Colour picker' });
    await expect(fontPicker).toBeVisible();
    await fontPicker.getByRole('button', { name: 'Gold' }).click();
    await expect(cell(), 'the cell must render the chosen font colour').toHaveCSS('color', 'rgb(232, 182, 76)', {
      timeout: 20_000,
    });

    // --- 4. Cell fill -------------------------------------------------------
    await panel.getByRole('button', { name: 'Fill Colour', exact: true }).click();
    const fillPicker = page.getByRole('dialog', { name: 'Fill Colour picker' });
    await expect(fillPicker).toBeVisible();
    await fillPicker.getByRole('button', { name: 'Deep violet' }).click();
    await expect(cell(), 'the cell must render the chosen fill').toHaveCSS('background-color', 'rgb(42, 27, 77)', {
      timeout: 20_000,
    });

    // --- 5. Formatting must not change the stored value --------------------
    expect(valueBefore, 'a cell must have a value to protect').toBeTruthy();
    await expect(cell().locator('.sheet-cell-value'), 'formatting must not rewrite the stored value').toHaveText(
      valueBefore,
    );

    await page.screenshot({ path: path.join(SHOT_DIR, 'formatting.png'), fullPage: false });

    // --- 6. Undo restores the previous style -------------------------------
    await dumpCell(page, 'before-undo', cell());
    await page.getByRole('button', { name: /Undo/ }).click();
    await page.waitForTimeout(3000);
    await dumpCell(page, 'after-undo', cell());
    await expect(cell(), 'undo must clear the fill again').not.toHaveCSS('background-color', 'rgb(42, 27, 77)', {
      timeout: 20_000,
    });
    // Bold and the font colour survive: undo only reverts the fill.
    await expect(cell()).toHaveCSS('font-weight', '700');

    // --- 7. Redo re-applies the fill ---------------------------------------
    await page.getByRole('button', { name: /Redo/ }).click();
    await expect(cell(), 'redo must restore the fill').toHaveCSS('background-color', 'rgb(42, 27, 77)', {
      timeout: 20_000,
    });

    // --- 8. Reload: formatting is stored beside the row, not in the value --
    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });
    await expect(cell(), 'formatting must survive a reload').toHaveCSS('font-weight', '700', { timeout: 20_000 });
    await expect(cell(), 'the fill must survive a reload').toHaveCSS('background-color', 'rgb(42, 27, 77)', {
      timeout: 20_000,
    });
    await expect(cell(), 'the font colour must survive a reload').toHaveCSS('color', 'rgb(232, 182, 76)', {
      timeout: 20_000,
    });

    // --- 9. Reset formatting clears it -------------------------------------
    await cell().click();
    await panel.getByRole('button', { name: 'Default', exact: true }).click();
    await expect(cell(), 'reset must clear the fill').not.toHaveCSS('background-color', 'rgb(42, 27, 77)', {
      timeout: 20_000,
    });
    await expect(cell(), 'reset must clear bold').not.toHaveCSS('font-weight', '700', { timeout: 20_000 });

    // --- 10. No console errors or failed requests --------------------------
    expect(problems, `browser problems: ${problems.join('\n')}`).toEqual([]);
  });

  /**
   * Borders: drawing on a range, restyling, recolouring, clearing, undo and
   * persistence across a reload.
   *
   * Every assertion observes the rendered inline style of a real cell, and the
   * range is selected with the grid's own shift-click, so the test exercises the
   * same path a user does. Nothing is stubbed.
   */
  test('draws, restyles and clears borders on a range, and they survive a reload', async ({ page }) => {
    const problems = [];
    observe(page, problems);

    await login(page);
    await openWorksheet(page);

    const panel = page.getByRole('tabpanel');
    const rowNumberOf = (rowLocator) => rowLocator
      .locator('.sheet-row-header span')
      .first()
      .innerText()
      .then((text) => text.trim());
    const cellAt = (rowNumber, columnIndex) => page
      .locator(`tr.sheet-row:has(.sheet-row-header span:text-is("${rowNumber}"))`)
      .locator('td.sheet-cell')
      .nth(columnIndex);

    // --- 1. Select a 2x2 block ------------------------------------------
    // The row numbers are read from the rows themselves, so the block is
    // wherever the worksheet happens to start, not a hard-coded address.
    const firstRow = page.locator('tr.sheet-row').first();
    const secondRow = page.locator('tr.sheet-row').nth(1);
    await firstRow.locator('td.sheet-cell').first().click();
    // Shift-click the opposite corner: the grid must report a range, so the
    // border commands below run against four cells, not one.
    await secondRow.locator('td.sheet-cell').nth(2).click({ modifiers: ['Shift'] });
    const rowNumbers = await Promise.all([firstRow, secondRow].map((row) => rowNumberOf(row)));
    const block = [
      [rowNumbers[0], 0], [rowNumbers[0], 2],
      [rowNumbers[1], 0], [rowNumbers[1], 2],
    ];

    // --- 2. All Borders draws every edge of every cell -------------------
    await panel.getByRole('button', { name: 'Borders', exact: true }).click();
    await page.getByRole('option', { name: 'All Borders' }).click();
    for (const [rowNumber, columnIndex] of block) {
      const cell = cellAt(rowNumber, columnIndex);
      await dumpCell(page, `after-all-borders ${rowNumber}/${columnIndex}`, cell);
      await expect(cell, `cell ${rowNumber}/${columnIndex} must get a top border`).toHaveCSS('border-top-style', 'solid', {
        timeout: 20_000,
      });
      await expect(cell).toHaveCSS('border-bottom-style', 'solid');
      await expect(cell).toHaveCSS('border-left-style', 'solid');
      await expect(cell).toHaveCSS('border-right-style', 'solid');
      // The weight is asserted on the inline declaration the grid writes: the
      // computed border width of a table cell is not a stable thing to assert
      // across engines, while the declaration is exactly what the command
      // produced.
      await expect(cell).toHaveAttribute('style', /border-top:\s*1px solid rgb\(74, 68, 85\)/);
    }

    await page.screenshot({ path: path.join(SHOT_DIR, 'borders-all.png'), fullPage: false });

    // --- 3. Border style -------------------------------------------------
    await panel.getByRole('button', { name: 'Border Style', exact: true }).click();
    await page.getByRole('option', { name: 'Dashed' }).click();
    for (const [rowNumber, columnIndex] of block) {
      await expect(cellAt(rowNumber, columnIndex), 'the border style must change').toHaveCSS('border-top-style', 'dashed', {
        timeout: 20_000,
      });
    }

    // --- 4. Border weight ------------------------------------------------
    await panel.getByRole('button', { name: 'Border Weight', exact: true }).click();
    await page.getByRole('option', { name: 'Thick' }).click();
    for (const [rowNumber, columnIndex] of block) {
      await expect(cellAt(rowNumber, columnIndex), 'the border weight must change').toHaveAttribute(
        'style',
        /border-top:\s*3px solid/,
        { timeout: 20_000 },
      );
    }

    // --- 5. Border colour ------------------------------------------------
    await panel.getByRole('button', { name: 'Border Colour', exact: true }).click();
    const borderPicker = page.getByRole('dialog', { name: 'Border Colour picker' });
    await expect(borderPicker).toBeVisible();
    await borderPicker.getByRole('button', { name: 'Violet' }).click();
    for (const [rowNumber, columnIndex] of block) {
      await expect(cellAt(rowNumber, columnIndex), 'the border colour must change').toHaveCSS(
        'border-top-color',
        'rgb(122, 76, 255)',
        { timeout: 20_000 },
      );
    }

    await page.screenshot({ path: path.join(SHOT_DIR, 'borders-styled.png'), fullPage: false });

    // --- 6. Clear Borders removes every edge -----------------------------
    await panel.getByRole('button', { name: 'Clear Borders', exact: true }).click();
    for (const [rowNumber, columnIndex] of block) {
      await expect(cellAt(rowNumber, columnIndex), 'clearing borders must remove the top edge').toHaveCSS(
        'border-top-style',
        'none',
        { timeout: 20_000 },
      );
      await expect(cellAt(rowNumber, columnIndex)).toHaveCSS('border-left-style', 'none');
    }

    // --- 7. Re-apply, then reload: borders are stored beside the value ----
    await panel.getByRole('button', { name: 'Borders', exact: true }).click();
    await page.getByRole('option', { name: 'Outside Borders' }).click();
    await expect(cellAt(rowNumbers[0], 0), 'an outside border must be drawn on the range edge').toHaveCSS(
      'border-top-style',
      'solid',
      { timeout: 20_000 },
    );
    await expect(cellAt(rowNumbers[1], 2)).toHaveCSS('border-bottom-style', 'solid');

    await page.reload();
    await page.getByRole('grid').waitFor({ timeout: 30_000 });
    await expect(cellAt(rowNumbers[0], 0), 'the border must survive a reload').toHaveCSS('border-top-style', 'solid', {
      timeout: 20_000,
    });
    await expect(cellAt(rowNumbers[1], 2), 'the border must survive a reload').toHaveCSS('border-bottom-style', 'solid', {
      timeout: 20_000,
    });

    // --- 8. Reset Borders in the Appearance group -------------------------
    await panel.getByRole('button', { name: 'Reset Borders', exact: true }).click();
    await expect(cellAt(rowNumbers[0], 0), 'reset borders must remove the edge').toHaveCSS('border-top-style', 'none', {
      timeout: 20_000,
    });

    // --- 9. No console errors or failed requests --------------------------
    expect(problems, `browser problems: ${problems.join('\n')}`).toEqual([]);
  });
});
