import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import {
  createSheet,
  deleteSheet,
  duplicateSheet,
  listFilterViews,
  fetchSheets,
  fetchSheetRows,
  renameSheet,
  updateSheetCells,
  updateSheetFormatting,
  updateSheetLayout,
} from '../services/spreadsheetApi.js';
import Spreadsheet from './Spreadsheet.jsx';

vi.mock('../services/api.js', () => ({
  default: { get: vi.fn() },
}));

vi.mock('../services/spreadsheetApi.js', () => ({
  fetchSheets: vi.fn(),
  fetchSheetRows: vi.fn(),
  createSheet: vi.fn(),
  renameSheet: vi.fn(),
  duplicateSheet: vi.fn(),
  deleteSheet: vi.fn(),
  listFilterViews: vi.fn(),
  updateSheetLayout: vi.fn(),
  updateSheetCells: vi.fn(),
  updateSheetFormatting: vi.fn(),
}));

const defaultSheet = {
  id: 'sheet-1',
  name: 'Sheet1',
  position: 0,
  columns: ['Name', 'Premium'],
  rowCount: 2,
  isDefault: true,
  columnWidths: {},
  rowHeights: {},
  hiddenColumns: [],
  hiddenRows: [],
  frozenRows: 1,
  frozenColumns: 0,
};

const rows = [
  { id: 'row-1', rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 }, formatting: {} },
  { id: 'row-2', rowIndex: 1, rowData: { Name: 'Ravi', Premium: 95000 }, formatting: {} },
];

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/datasets/dataset-1/spreadsheet']}>
      <Routes>
        <Route path="/datasets/:datasetId/spreadsheet" element={<Spreadsheet />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Spreadsheet page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({
      data: { dataset: { id: 'dataset-1', name: 'Members', columns: ['Name', 'Premium'], rowCount: 2 } },
    });
    fetchSheets.mockResolvedValue({
      dataset: { id: 'dataset-1', name: 'Members', columns: ['Name', 'Premium'], rowCount: 2 },
      sheets: [defaultSheet],
    });
    fetchSheetRows.mockResolvedValue({
      rows,
      pagination: { page: 1, limit: 200, total: 2, pages: 1 },
    });
    listFilterViews.mockResolvedValue({ views: [] });
    updateSheetFormatting.mockResolvedValue({ updated: 1, rejected: [], rows: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it('loads worksheets and renders stored rows', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Members' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Sheet1/ })).toBeTruthy();
    const grid = await screen.findByRole('grid');
    // The grid element exists before its rows arrive, so the first assertion
    // has to wait for the rows rather than read them synchronously. Reading
    // them straight away made this test fail at random on a loaded CI runner
    // while passing every time locally.
    expect(await within(grid).findByText('Asha')).toBeTruthy();
    expect(within(grid).getByText('Ravi')).toBeTruthy();
    expect(within(grid).getByText('120000')).toBeTruthy();
  });

  it('creates a new worksheet from the toolbar', async () => {
    const claimsSheet = { ...defaultSheet, id: 'sheet-2', name: 'Claims', position: 1, isDefault: false, rowCount: 0 };
    let currentSheets = [defaultSheet];
    fetchSheets.mockImplementation(async () => ({
      dataset: { id: 'dataset-1', name: 'Members', columns: ['Name', 'Premium'], rowCount: 2 },
      sheets: currentSheets,
    }));
    createSheet.mockImplementationOnce(async () => {
      currentSheets = [defaultSheet, claimsSheet];
      return claimsSheet;
    });
    renderPage();
    await screen.findByRole('heading', { name: 'Members' });

    fireEvent.click(screen.getByRole('button', { name: /New sheet/ }));
    const dialog = await screen.findByRole('dialog', { name: 'New worksheet' });
    const input = within(dialog).getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Claims' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(createSheet).toHaveBeenCalledWith('dataset-1', 'Claims', ['Name', 'Premium']);
    });
    expect(await screen.findByRole('tab', { name: /Claims/ })).toBeTruthy();
  });

  it('recalculates dependent formulas in place after an edit, without a page reload', async () => {
    // Row 1 holds a formula whose result is 240000. Editing another cell must
    // refresh the calculated result in place — no loading state, no scroll reset.
    const formulaRows = [
      { id: 'row-1', rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 }, formulas: { Premium: '=B1*2' } },
      { id: 'row-2', rowIndex: 1, rowData: { Name: 'Ravi', Premium: 95000 } },
    ];
    let call = 0;
    fetchSheetRows.mockImplementation(async () => {
      call += 1;
      return {
        rows: formulaRows,
        formulaValues: { 'row-1': { Premium: call === 1 ? 240000 : 260000 } },
        formulaEvaluation: { skipped: false, reason: null, formulaCells: 1 },
        pagination: { page: 1, limit: 200, total: 2, pages: 1 },
      };
    });
    updateSheetCells.mockResolvedValue({
      updated: 1,
      rejected: [],
      rows: [{ id: 'row-1', rowIndex: 0, rowData: { Name: 'Asha Rao', Premium: 120000 }, formulas: { Premium: '=B1*2' } }],
    });

    renderPage();
    const grid = await screen.findByRole('grid');
    expect(await within(grid).findByText('240000')).toBeTruthy();

    // Edit an unrelated cell.
    fireEvent.doubleClick(within(grid).getByText('Asha'));
    fireEvent.change(screen.getByLabelText('Edit A1'), { target: { value: 'Asha Rao' } });
    fireEvent.keyDown(screen.getByLabelText('Edit A1'), { key: 'Enter' });

    // The dependent formula is recalculated by the server and shown in place.
    expect(await within(grid).findByText('260000')).toBeTruthy();
    expect(call).toBeGreaterThanOrEqual(2);
    // No page reload happened: the grid never left the screen.
    expect(screen.getByRole('grid')).toBe(grid);
  });

  it('shows a clear error when worksheets cannot be loaded', async () => {
    fetchSheets.mockRejectedValueOnce({ response: { data: { message: 'Worksheet service unavailable.' } } });
    renderPage();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Worksheet service unavailable.');
  });

  it('shows a retryable failure panel instead of an empty grid when records fail to load', async () => {
    fetchSheetRows.mockRejectedValueOnce({
      response: { data: { message: 'Invalid request — Rows per page: Too big: expected number to be <=1000.' } },
    });
    renderPage();

    // Query the dedicated panel rather than role="alert": the page also renders
    // a generic error banner with that role.
    const panel = await screen.findByText('Worksheet records could not be loaded.');
    const container = panel.closest('.spreadsheet-load-failure');
    expect(container).toBeTruthy();
    expect(container.textContent).toContain('Rows per page');
    // The panel must not render an empty grid as if the dataset were empty.
    expect(screen.queryByRole('grid')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('filters on the server and reports the filtered record count', async () => {
    fetchSheetRows.mockImplementation(async (_datasetId, _sheetId, options = {}) => {
      const filtered = Array.isArray(options.filters?.conditions) && options.filters.conditions.length > 0;
      return filtered
        ? {
          rows: [rows[0]],
          pagination: { page: 1, limit: 200, total: 1, pages: 1, filtered: true, datasetTotal: 2 },
        }
        : {
          rows,
          pagination: { page: 1, limit: 200, total: 2, pages: 1, filtered: false, datasetTotal: 2 },
        };
    });
    renderPage();
    await screen.findByRole('heading', { name: 'Members' });

    fireEvent.click(screen.getByRole('button', { name: 'Filter Premium' }));
    const menu = await screen.findByRole('dialog', { name: /Filter Premium/ });
    const select = within(menu).getByRole('combobox');
    fireEvent.change(select, { target: { value: 'greaterThan' } });
    // Number columns render a numeric input (role `spinbutton`).
    fireEvent.change(within(menu).getByRole('spinbutton'), { target: { value: '100000' } });
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply' }));

    // The condition is sent to the server, not applied to the loaded page.
    await waitFor(() => {
      const call = fetchSheetRows.mock.calls.at(-1);
      expect(call[2].filters.conditions).toHaveLength(1);
      expect(call[2].filters.conditions[0]).toMatchObject({ column: 'Premium', operator: 'greaterThan', value: '100000' });
    });
    expect(await screen.findByText('Showing 1 of 2 records')).toBeTruthy();
  });

  it('sends the match-case choice with the filter', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Members' });

    fireEvent.click(screen.getByRole('button', { name: 'Filter Name' }));
    const menu = await screen.findByRole('dialog', { name: /Filter Name/ });
    fireEvent.change(within(menu).getByRole('textbox'), { target: { value: 'Asha' } });
    fireEvent.click(within(menu).getByRole('checkbox', { name: /Match case/ }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply' }));

    await waitFor(() => {
      const call = fetchSheetRows.mock.calls.at(-1);
      expect(call[2].filters.conditions[0]).toMatchObject({ column: 'Name', value: 'Asha', caseSensitive: true });
    });
  });

  it('clears every filter with the Clear all filters control', async () => {
    fetchSheetRows.mockImplementation(async (_datasetId, _sheetId, options = {}) => {
      const filtered = Array.isArray(options.filters?.conditions) && options.filters.conditions.length > 0;
      return filtered
        ? { rows: [rows[0]], pagination: { page: 1, limit: 200, total: 1, pages: 1, filtered: true, datasetTotal: 2 } }
        : { rows, pagination: { page: 1, limit: 200, total: 2, pages: 1, filtered: false, datasetTotal: 2 } };
    });
    renderPage();
    await screen.findByRole('heading', { name: 'Members' });

    fireEvent.click(screen.getByRole('button', { name: 'Filter Name' }));
    const menu = await screen.findByRole('dialog', { name: /Filter Name/ });
    fireEvent.change(within(menu).getByRole('textbox'), { target: { value: 'Asha' } });
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('Showing 1 of 2 records')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    await waitFor(() => {
      const call = fetchSheetRows.mock.calls.at(-1);
      expect(call[2].filters.conditions).toHaveLength(0);
    });
  });

  describe('VozGrid ribbon integration', () => {
    /** The ribbon's tab strip, scoped so worksheet tabs cannot interfere. */
    function ribbonTablist() {
      return screen.getByRole('tablist', { name: 'VozGrid ribbon' });
    }

    /** The ribbon's command area for the active tab. */
    function ribbonPanel() {
      return screen.getByRole('tabpanel');
    }

    function openRibbonTab(name) {
      fireEvent.click(within(ribbonTablist()).getByRole('tab', { name }));
    }

    function ribbonButton(name) {
      return within(ribbonPanel()).getByRole('button', { name });
    }

    it('renders the seven ribbon tabs above the worksheet', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });
      const tabs = within(ribbonTablist()).getAllByRole('tab');
      expect(tabs.map((tab) => tab.textContent)).toEqual([
        'Home', 'Insert', 'Page Layout', 'Formulas', 'Data', 'Review', 'View',
      ]);
      expect(within(ribbonTablist()).getByRole('tab', { name: 'Home' }).getAttribute('aria-selected')).toBe('true');
    });

    it('switches ribbon tabs without reloading the worksheet', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });
      await screen.findByRole('grid');
      const callsBefore = fetchSheetRows.mock.calls.length;

      for (const tab of ['Insert', 'Page Layout', 'Formulas', 'Data', 'Review', 'View', 'Home']) {
        openRibbonTab(tab);
      }

      expect(fetchSheetRows.mock.calls.length).toBe(callsBefore);
      // The rows and the grid survived every tab switch.
      const grid = screen.getByRole('grid');
      expect(within(grid).getByText('Asha')).toBeTruthy();
      expect(within(grid).getByText('Ravi')).toBeTruthy();
    });

    it('opens Find from the ribbon and leaves the worksheet intact', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });
      await screen.findByRole('grid');

      fireEvent.click(ribbonButton('Find'));
      expect(await screen.findByRole('dialog', { name: 'Find and replace' })).toBeTruthy();
      expect(within(screen.getByRole('grid')).getByText('Asha')).toBeTruthy();
    });

    it('clears filters from the ribbon Data tab', async () => {
      fetchSheetRows.mockImplementation(async (_datasetId, _sheetId, options = {}) => {
        const filtered = Array.isArray(options.filters?.conditions) && options.filters.conditions.length > 0;
        return filtered
          ? { rows: [rows[0]], pagination: { page: 1, limit: 200, total: 1, pages: 1, filtered: true, datasetTotal: 2 } }
          : { rows, pagination: { page: 1, limit: 200, total: 2, pages: 1, filtered: false, datasetTotal: 2 } };
      });
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });

      // Apply a filter through the existing column menu first.
      fireEvent.click(screen.getByRole('button', { name: 'Filter Name' }));
      const menu = await screen.findByRole('dialog', { name: /Filter Name/ });
      fireEvent.change(within(menu).getByRole('textbox'), { target: { value: 'Asha' } });
      fireEvent.click(within(menu).getByRole('button', { name: 'Apply' }));
      expect(await screen.findByText('Showing 1 of 2 records')).toBeTruthy();

      openRibbonTab('Data');
      fireEvent.click(ribbonButton('Clear Filters'));
      await waitFor(() => {
        const call = fetchSheetRows.mock.calls.at(-1);
        expect(call[2].filters.conditions).toHaveLength(0);
      });
    });

    it('sorts by the selected column from the ribbon Data tab', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });
      await screen.findByRole('grid');

      openRibbonTab('Data');
      fireEvent.click(ribbonButton('Sort Ascending'));
      await waitFor(() => {
        const call = fetchSheetRows.mock.calls.at(-1);
        expect(call[2].sort).toEqual([{ column: 'Name', direction: 'asc' }]);
      });
    });

    it('toggles gridlines from the ribbon View tab', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });
      await screen.findByRole('grid');

      const shell = document.querySelector('.sheet-grid-shell');
      expect(shell.className).not.toContain('no-gridlines');

      openRibbonTab('View');
      fireEvent.click(ribbonButton('Gridlines'));
      expect(document.querySelector('.sheet-grid-shell').className).toContain('no-gridlines');

      fireEvent.click(ribbonButton('Gridlines'));
      expect(document.querySelector('.sheet-grid-shell').className).not.toContain('no-gridlines');
    });

    it('hides and restores the formula bar from the ribbon View tab', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });
      expect(await screen.findByLabelText('Formula bar')).toBeTruthy();

      openRibbonTab('View');
      fireEvent.click(ribbonButton('Formula Bar'));
      expect(screen.queryByLabelText('Formula bar')).toBeNull();

      fireEvent.click(ribbonButton('Formula Bar'));
      expect(await screen.findByLabelText('Formula bar')).toBeTruthy();
    });

    it('inserts a function into the formula bar from the Formulas tab', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });
      const formulaBar = await screen.findByLabelText('Formula bar');

      openRibbonTab('Formulas');
      fireEvent.click(ribbonButton('Insert Function'));
      const listbox = await screen.findByRole('listbox', { name: 'Insert Function' });
      fireEvent.click(within(listbox).getByRole('option', { name: /^SUM/ }));

      // The cell holds plain text, so the function starts a fresh formula.
      expect(formulaBar.value).toBe('=SUM(');
    });

    it('keeps cell editing working after ribbon interaction', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Members' });
      const grid = await screen.findByRole('grid');

      openRibbonTab('Data');
      openRibbonTab('Home');

      fireEvent.doubleClick(within(grid).getByText('Asha'));
      const input = screen.getByLabelText('Edit A1');
      fireEvent.change(input, { target: { value: 'Asha Rao' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      await waitFor(() => {
        expect(updateSheetCells).toHaveBeenCalled();
      });
      const payload = updateSheetCells.mock.calls.at(-1)[2];
      expect(payload[0]).toMatchObject({ rowId: 'row-1', column: 'Name', value: 'Asha Rao' });
    });
  });

  it('retries loading rows when the failure panel is acknowledged', async () => {
    fetchSheetRows.mockRejectedValueOnce({
      response: { data: { message: 'Server temporarily unavailable.' } },
    });
    renderPage();
    await screen.findByText('Worksheet records could not be loaded.');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    // The retry issues a fresh request for the same worksheet.
    await waitFor(() => expect(fetchSheetRows).toHaveBeenCalledTimes(2));
    // The retry succeeded, so the grid renders again.
    expect(await screen.findByRole('grid')).toBeTruthy();
    expect(screen.queryByText('Worksheet records could not be loaded.')).toBeNull();
  });

  describe('formatting', () => {
    function grid() {
      return screen.getByRole('grid');
    }

    function ribbonPanel() {
      return screen.getByRole('tabpanel');
    }

    function selectCell(name) {
      fireEvent.mouseDown(within(grid()).getByText(name).parentElement, { button: 0 });
    }

    it('applies a bold toggle to the selected cell and records undo history', async () => {
      renderPage();
      await screen.findByRole('grid');
      await within(grid()).findByText('Asha');
      selectCell('Asha');

      fireEvent.click(within(ribbonPanel()).getByRole('button', { name: 'Bold' }));

      await waitFor(() => expect(updateSheetFormatting).toHaveBeenCalled());
      const [, , updates] = updateSheetFormatting.mock.calls[0];
      expect(updates).toHaveLength(1);
      expect(updates[0].rowId).toBe('row-1');
      expect(updates[0].column).toBe('Name');
      expect(updates[0].style.bold).toBe(true);
      expect(updateSheetCells).not.toHaveBeenCalled();
      // Undo becomes available.
      expect(screen.getByRole('button', { name: 'Undo' }).disabled).toBe(false);
    });

    it('sends a full style patch when a colour picker commits', async () => {
      renderPage();
      await screen.findByRole('grid');
      await within(grid()).findByText('Ravi');
      selectCell('Ravi');

      fireEvent.click(within(ribbonPanel()).getByRole('button', { name: 'Fill Colour' }));
      const picker = await screen.findByRole('dialog', { name: 'Fill Colour picker' });
      fireEvent.click(within(picker).getByRole('button', { name: 'Violet' }));

      await waitFor(() => expect(updateSheetFormatting).toHaveBeenCalled());
      const [, , updates] = updateSheetFormatting.mock.calls[0];
      expect(updates[0].rowId).toBe('row-2');
      expect(updates[0].style.fillColor).toBe('#7a4cff');
      // A colour change merges into the stored style: it must not clear bold or size.
      expect(updates[0].style.bold).toBeUndefined();
      expect(updates[0].style.fontSize).toBeUndefined();
    });

    it('undoes and redoes a formatting change', async () => {
      renderPage();
      await screen.findByRole('grid');
      await within(grid()).findByText('Asha');
      selectCell('Asha');

      fireEvent.click(within(ribbonPanel()).getByRole('button', { name: 'Bold' }));
      await waitFor(() => expect(updateSheetFormatting).toHaveBeenCalledTimes(1));
      const applied = updateSheetFormatting.mock.calls[0][2];
      expect(applied).toHaveLength(1);
      expect(applied[0].style.bold).toBe(true);

      // Undo must send the exact inverse patch: every property present, so the
      // stored style is restored rather than merged over.
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(updateSheetFormatting).toHaveBeenCalledTimes(2));
      const undone = updateSheetFormatting.mock.calls[1][2];
      expect(undone[0].rowId).toBe('row-1');
      expect(undone[0].column).toBe('Name');
      expect(undone[0].style.bold).toBeNull();
      expect(undone[0].style.fontSize).toBeNull();
      expect(undone[0].style.fillColor).toBeNull();

      // Redo re-applies the original change.
      fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
      await waitFor(() => expect(updateSheetFormatting).toHaveBeenCalledTimes(3));
      expect(updateSheetFormatting.mock.calls[2][2][0].style.bold).toBe(true);
    });

    it('reports a rejected formatting write instead of claiming success', async () => {
      updateSheetFormatting.mockRejectedValueOnce(new Error('Sheet is not accessible'));
      renderPage();
      await screen.findByRole('grid');
      await within(grid()).findByText('Asha');
      selectCell('Asha');
      fireEvent.click(within(ribbonPanel()).getByRole('button', { name: 'Italic' }));

      // The optimistic formatting is rolled back and an error is shown.
      await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
      expect(screen.getByRole('alert').textContent).toMatch(/Could not save the formatting/);
    });
  });
});
