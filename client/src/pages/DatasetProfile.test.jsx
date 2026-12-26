import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import { downloadDatasetCsv } from '../services/datasetExport.js';
import DatasetProfile from './DatasetProfile.jsx';

vi.mock('../services/api.js', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('../services/datasetExport.js', () => ({
  downloadDatasetCsv: vi.fn(),
}));

const dataset = {
  id: 'dataset-1',
  name: 'Inventory',
  originalFileName: 'inventory.csv',
  columns: ['quantity', 'amount'],
  rowCount: 2,
  createdAt: '2026-12-15T00:00:00.000Z',
};

const profile = {
  dataset,
  profiledAt: '2026-12-15T00:00:00.000Z',
  summary: {
    totalRows: 2,
    totalColumns: 2,
    totalCells: 4,
    totalMissingCells: 1,
    overallMissingPercentage: 25,
    duplicateRowCount: 0,
    mixedTypeColumnCount: 1,
    mixedTypeColumns: [{ name: 'amount', types: ['number', 'string'] }],
  },
  columns: [
    {
      name: 'quantity',
      type: 'number',
      detectedTypes: ['number'],
      isIdentifier: false,
      missingCount: 0,
      missingPercentage: 0,
      uniqueCount: 2,
      numericStatistics: { minimum: 1, maximum: 3, sum: 4, mean: 2, count: 2 },
    },
    {
      name: 'amount',
      type: 'mixed',
      detectedTypes: ['number', 'string'],
      isIdentifier: false,
      missingCount: 1,
      missingPercentage: 50,
      uniqueCount: 1,
      numericStatistics: { minimum: 5, maximum: 5, sum: 5, mean: 5, count: 1 },
    },
  ],
  healthScore: 70,
  scoreBreakdown: {
    score: 70,
    penalties: { missing: 10, duplicates: 0, mixedTypes: 20 },
    weights: { missing: 40, duplicates: 30, mixedTypes: 30 },
  },
};

function renderProfilePage() {
  return render(
    <MemoryRouter initialEntries={['/datasets/dataset-1']}>
      <Routes>
        <Route path="/datasets/:datasetId" element={<DatasetProfile />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('DatasetProfile', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') {
        return Promise.resolve({ data: { dataset } });
      }
      if (path === '/datasets/dataset-1/profile') {
        return Promise.resolve({ data: { profile } });
      }
      if (path === '/datasets/dataset-1/columns') {
        return Promise.resolve({
          data: {
            columns: [
              { name: 'quantity', type: 'number', uniqueCount: 2, missingCount: 0 },
              { name: 'amount', type: 'mixed', uniqueCount: 1, missingCount: 1 },
            ],
          },
        });
      }
      if (path === '/datasets/dataset-1/exports/job-1/download') {
        return Promise.resolve({
          data: new Blob(['quantity,amount\r\n']),
          headers: { 'content-disposition': 'attachment; filename="inventory.csv"' },
        });
      }
      if (path === '/datasets/dataset-1/rows') {
        return Promise.resolve({
          data: {
            rows: [{ rowIndex: 0, rowData: { quantity: '1', amount: '' } }],
            pagination: { page: 1, limit: 20, total: 2, pages: 1 },
          },
        });
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
  });

  it('renders the backend profile, health breakdown, column stats, and quality issues', async () => {
    renderProfilePage();

    expect(await screen.findByRole('heading', { name: 'Inventory' })).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Data Health Score' }).getAttribute('aria-valuenow')).toBe('70');
    expect(screen.getByText('Missing cells')).toBeTruthy();
    expect(screen.getAllByText('Duplicate rows')).toHaveLength(2);
    expect(screen.getByText('Column profile')).toBeTruthy();
    expect(screen.getByText('Dataset preview')).toBeTruthy();
    expect(within(screen.getAllByRole('row')[1]).getAllByRole('cell')[1].textContent).toBe('1');
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText('Contains number and string values.')).toBeTruthy();
    expect(screen.getAllByText('5', { exact: true }).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 missing cells/)).toBeTruthy();
  });

  it('exports the filtered CSV through the background export job and displays errors', async () => {
    api.post.mockRejectedValueOnce({
      response: { data: { message: 'Export unavailable.' } },
    });
    renderProfilePage();

    fireEvent.click(await screen.findByRole('button', { name: 'Export' }));
    fireEvent.click(await screen.findByRole('button', { name: /CSV/ }));

    expect((await screen.findByRole('alert')).textContent).toContain('Export unavailable.');
    expect(api.post).toHaveBeenCalledWith(
      '/datasets/dataset-1/exports',
      expect.objectContaining({ format: 'csv', scope: 'filtered' }),
      expect.anything(),
    );
  });

  it('starts a CSV download from the dataset profile', async () => {
    api.post.mockResolvedValueOnce({
      data: {
        job: {
          id: 'job-1',
          status: 'completed',
          progress: 100,
          processedRows: 2,
          totalRows: 2,
          filename: 'inventory.csv',
        },
      },
    });
    renderProfilePage();

    fireEvent.click(await screen.findByRole('button', { name: 'Export' }));
    fireEvent.click(await screen.findByRole('button', { name: /CSV/ }));

    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith('/datasets/dataset-1/exports/job-1/download', expect.anything());
    });
  });

  it('offers profile generation when a dataset has not yet been profiled', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') {
        return Promise.resolve({ data: { dataset } });
      }
      if (path === '/datasets/dataset-1/columns') {
        return Promise.resolve({
          data: {
            columns: [
              { name: 'quantity', type: 'number', uniqueCount: 2, missingCount: 0 },
              { name: 'amount', type: 'mixed', uniqueCount: 1, missingCount: 1 },
            ],
          },
        });
      }
      if (path === '/datasets/dataset-1/exports/job-1/download') {
        return Promise.resolve({
          data: new Blob(['quantity,amount\r\n']),
          headers: { 'content-disposition': 'attachment; filename="inventory.csv"' },
        });
      }
      if (path === '/datasets/dataset-1/rows') {
        return Promise.resolve({ data: { rows: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 } } });
      }
      return Promise.reject({ response: { status: 409 } });
    });
    api.post.mockResolvedValue({ data: { profile } });
    renderProfilePage();

    fireEvent.click(await screen.findByRole('button', { name: 'Generate profile' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/datasets/dataset-1/profile');
      expect(screen.getByRole('progressbar', { name: 'Data Health Score' })).toBeTruthy();
    });
  });
});
