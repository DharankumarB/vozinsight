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
  healthScore: 79.63,
  scoreBreakdown: {
    score: 79.63,
    metrics: {
      completeness: { score: 75, affected: 1, total: 4, weight: 40, available: true, method: 'Non-missing cells / total cells' },
      uniqueness: { score: 100, affected: 0, total: 2, weight: 25, available: true, method: 'Duplicate occurrences of complete rows' },
      validity: { score: 66.67, affected: 1, total: 3, weight: 25, available: true, method: 'Values matching the predominant inferred type and valid inferred dates / non-missing cells' },
      consistency: { score: null, affected: 0, total: 0, weight: 10, available: false, method: 'Categorical values in formatting-variant groups / non-missing categorical values' },
    },
    weights: { completeness: 40, uniqueness: 25, validity: 25, consistency: 10 },
    availableWeight: 90,
    unavailableMetrics: ['consistency'],
  },
  qualityIssues: [{
    type: 'missing_values',
    column: 'amount',
    affectedRecordCount: 1,
    affectedRows: [{ recordId: 'record-1', rowIndex: 0, value: '' }],
    exampleValues: [''],
    explanation: 'One source record is missing an amount.',
    recommendation: 'Review the source and fill a separate copy only after confirmation.',
  }],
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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
    expect(screen.getByRole('progressbar', { name: 'Data Health Score' }).getAttribute('aria-valuenow')).toBe('79.63');
    expect(screen.getByText('Missing cells')).toBeTruthy();
    expect(screen.getByText('Duplicate rows')).toBeTruthy();
    expect(screen.getByText('Column profile')).toBeTruthy();
    expect(screen.getByText('Dataset preview')).toBeTruthy();
    expect(within(screen.getAllByRole('row')[1]).getAllByRole('cell')[1].textContent).toBe('1');
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText('Contains number and string values.')).toBeTruthy();
    expect(screen.getAllByText('5', { exact: true }).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 affected record/)).toBeTruthy();
  });

  it('exports the original CSV and displays export errors', async () => {
    downloadDatasetCsv.mockRejectedValueOnce({
      response: { data: { message: 'Export unavailable.' } },
    });
    renderProfilePage();

    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Export unavailable.');
    expect(downloadDatasetCsv).toHaveBeenCalledWith('dataset-1');
  });

  it('starts a CSV download from the dataset profile', async () => {
    downloadDatasetCsv.mockResolvedValueOnce(undefined);
    renderProfilePage();

    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));

    await waitFor(() => {
      expect(downloadDatasetCsv).toHaveBeenCalledWith('dataset-1');
    });
  });

  it('exports quality issue evidence and retrieves the exact affected source record', async () => {
    const baseImplementation = api.get.getMockImplementation();
    api.get.mockImplementation((path, ...args) => {
      if (path === '/datasets/dataset-1/rows/record-1') {
        return Promise.resolve({
          data: {
            row: {
              id: 'record-1',
              datasetId: 'dataset-1',
              rowIndex: 0,
              rowData: { quantity: '1', amount: '' },
            },
          },
        });
      }
      return baseImplementation(path, ...args);
    });
    const blobs = [];
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn((blob) => {
        blobs.push(blob);
        return 'blob:quality-report';
      }),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });

    fireEvent.click(screen.getByRole('button', { name: /Inspect row 1/ }));
    expect(await screen.findByRole('region', { name: 'Affected source record' })).toBeTruthy();
    expect(screen.getByText('1', { selector: '.quality-record-inspection strong' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Download quality issues CSV' }));
    const csv = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blobs[0]);
    });
    expect(csv).toContain('record-1');
    expect(csv).toContain('missing_values');
    expect(csv).toContain('Review the source');
  });

  it('offers profile generation when a dataset has not yet been profiled', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') {
        return Promise.resolve({ data: { dataset } });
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
