import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import {
  createSheet,
  deleteSheet,
  duplicateSheet,
  fetchSheets,
  fetchSheetRows,
  renameSheet,
  updateSheetCells,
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
  updateSheetLayout: vi.fn(),
  updateSheetCells: vi.fn(),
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
  { id: 'row-1', rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 } },
  { id: 'row-2', rowIndex: 1, rowData: { Name: 'Ravi', Premium: 95000 } },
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
  });

  afterEach(() => {
    cleanup();
  });

  it('loads worksheets and renders stored rows', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Members' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Sheet1/ })).toBeTruthy();
    const grid = await screen.findByRole('grid');
    expect(within(grid).getByText('Asha')).toBeTruthy();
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
});
