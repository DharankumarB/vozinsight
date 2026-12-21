import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import VisualIqDashboard from './VisualIqDashboard.jsx';

vi.mock('../services/api.js', () => ({
  default: { get: vi.fn() },
}));

vi.mock('recharts', () => {
  const Mock = ({ children }) => <div>{children}</div>;
  return {
    Bar: Mock, BarChart: Mock, CartesianGrid: Mock, Cell: Mock, Line: Mock,
    LineChart: Mock, Pie: Mock, PieChart: Mock, ResponsiveContainer: Mock,
    Scatter: Mock, ScatterChart: Mock, Tooltip: Mock, XAxis: Mock, YAxis: Mock,
  };
});

const dashboard = {
  dataset: { id: 'dataset-1', name: 'Transactions', rowCount: 3, columnCount: 3, healthScore: 100, columns: ['name', 'note', 'created_at'] },
  selectedColumns: {
    metric: 'amount',
    category: 'region',
    dateColumn: 'date',
    period: 'month',
    metricOptions: ['amount'],
    categoryOptions: ['region'],
    dateOptions: ['date'],
  },
  kpis: {
    total: 60,
    metricName: 'amount',
    recordCount: 3,
    totalDatasetRows: 3,
    average: 20,
    metricValueCount: 3,
    topCategory: { value: 'North', count: 2 },
  },
  categoryBreakdown: [{ value: 'North', count: 2 }, { value: 'South', count: 1 }],
  categoryBreakdownTitle: 'region record count',
  timeTrend: [{ period: '2024-01', sum: 30 }],
  timeTrendTitle: 'amount by month',
  filters: { category: 'region', value: null, availableValues: [{ value: 'North' }, { value: 'South' }] },
  emptyStates: { metric: null, category: null, timeTrend: null },
};

function renderDashboard({ datasetSwitch = false } = {}) {
  return render(
    <MemoryRouter initialEntries={['/datasets/dataset-1/dashboard']}>
      {datasetSwitch && <Link to="/datasets/dataset-2/dashboard">Switch dataset</Link>}
      <Routes>
        <Route path="/datasets/:datasetId/dashboard" element={<VisualIqDashboard />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('VisualIqDashboard', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path.endsWith('/dashboard')) return Promise.resolve({ data: { data: dashboard } });
      return Promise.resolve({ data: { rows: [], pagination: { total: 0, pages: 0 } } });
    });
  });

  it('displays backend-computed metrics and chart data', async () => {
    renderDashboard();
    expect(await screen.findByText('Transactions')).toBeTruthy();
    expect(screen.getByText('60')).toBeTruthy();
    expect(screen.getByText('20')).toBeTruthy();
    expect(screen.getByText('North', { selector: '.visualiq-kpi-category' })).toBeTruthy();
    expect(screen.getByText('region record count')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/datasets/dataset-1/dashboard', expect.objectContaining({ params: { period: 'month' } }));
  });

  it('sends selected columns and category filters back to the backend', async () => {
    renderDashboard();
    await screen.findByText('Transactions');
    fireEvent.change(screen.getByRole('combobox', { name: 'Category', exact: true }), { target: { value: 'region' } });
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(
      '/datasets/dataset-1/dashboard',
      expect.objectContaining({ params: { category: 'region', period: 'month' } }),
    ));
    await screen.findByRole('combobox', { name: 'Category filter' });

    fireEvent.change(screen.getByLabelText('Category filter'), { target: { value: 'North' } });
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(
      '/datasets/dataset-1/dashboard',
      expect.objectContaining({ params: { category: 'region', filterValue: 'North', period: 'month' } }),
    ));
    await screen.findByRole('button', { name: 'Clear filter' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(
      '/datasets/dataset-1/dashboard',
      expect.objectContaining({ params: { category: 'region', period: 'month' } }),
    ));
  });

  it('shows an explicit empty state when no chart data is available', async () => {
    api.get.mockResolvedValue({
      data: {
        data: {
          ...dashboard,
          categoryBreakdown: [],
          timeTrend: [],
          emptyStates: { metric: 'No eligible metric.', category: 'No eligible category.', timeTrend: 'No valid date column.' },
        },
      },
    });
    renderDashboard();
    expect(await screen.findByText('No eligible category.')).toBeTruthy();
    expect(screen.getByText('No valid date column.')).toBeTruthy();
  });

  it('exports and prints only the exact owner-scoped record selected from search', async () => {
    const darrin = {
      id: 'record-3',
      datasetId: 'dataset-1',
      rowIndex: 2,
      rowData: { name: 'Darrin Van Huff', note: 'North, "Priority" — café', created_at: '2024-01-03' },
    };
    const claire = {
      id: 'record-2',
      datasetId: 'dataset-1',
      rowIndex: 1,
      rowData: { name: 'Claire Gute', note: 'South, standard', created_at: '2024-02-04' },
    };
    api.get.mockImplementation((path) => {
      if (path.endsWith('/dashboard')) return Promise.resolve({ data: { data: dashboard } });
      if (path.endsWith('/rows')) return Promise.resolve({ data: { rows: [darrin, claire], pagination: { total: 2, pages: 1 } } });
      if (path.endsWith('/record-3')) return Promise.resolve({ data: { row: darrin } });
      if (path.endsWith('/record-2')) return Promise.resolve({ data: { row: claire } });
      throw new Error(`Unexpected request: ${path}`);
    });

    const createdBlobs = [];
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn((blob) => {
        createdBlobs.push(blob);
        return `blob:record-${createdBlobs.length}`;
      }),
      revokeObjectURL: vi.fn(),
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const reportWindow = {
      document: { write: vi.fn(), close: vi.fn() },
      focus: vi.fn(),
      print: vi.fn(),
    };
    vi.spyOn(window, 'open').mockReturnValue(reportWindow);

    renderDashboard();
    const search = await screen.findByRole('searchbox', { name: 'Search dataset records' });
    fireEvent.change(search, { target: { value: 'Darrin Van Huff' } });
    const darrinResult = await screen.findByRole('button', { name: /Row 3/ });
    expect(screen.queryByLabelText('Selected record profile')).toBeNull();
    fireEvent.click(darrinResult);
    expect(await screen.findByText('Darrin Van Huff', { selector: '.visualiq-individual-fields strong' })).toBeTruthy();
    expect(screen.getByText('North, "Priority" — café', { selector: '.visualiq-individual-fields strong' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(createdBlobs).toHaveLength(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    const csv = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(createdBlobs[0]);
    });
    expect(csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/)).toEqual([
      'name,note,created_at',
      'Darrin Van Huff,"North, ""Priority"" — café",2024-01-03',
    ]);
    expect(clickSpy.mock.contexts[0].download).toBe('Transactions-record-3.csv');

    fireEvent.click(screen.getByRole('button', { name: 'Print / PDF' }));
    await waitFor(() => expect(reportWindow.print).toHaveBeenCalledTimes(1));
    const darrinReport = reportWindow.document.write.mock.calls[0][0];
    expect(darrinReport).toContain('Darrin Van Huff');
    expect(darrinReport).toContain('North, &quot;Priority&quot; — café');
    expect(darrinReport).not.toContain('Claire Gute');
    expect(darrinReport).toContain('Dataset: Transactions');
    expect(darrinReport).toContain('Generated:');

    fireEvent.change(search, { target: { value: 'Claire Gute' } });
    fireEvent.click(await screen.findByRole('button', { name: /Row 2/ }));
    expect(await screen.findByText('Claire Gute', { selector: '.visualiq-individual-fields strong' })).toBeTruthy();
    expect(screen.queryByText('Darrin Van Huff', { selector: '.visualiq-individual-fields strong' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    const claireCsv = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(createdBlobs[1]);
    });
    expect(claireCsv).toContain('Claire Gute');
    expect(claireCsv).not.toContain('Darrin Van Huff');

    fireEvent.click(screen.getByRole('button', { name: 'Print / PDF' }));
    await waitFor(() => expect(reportWindow.document.write).toHaveBeenCalledTimes(2));
    const claireReport = reportWindow.document.write.mock.calls[1][0];
    expect(claireReport).toContain('Claire Gute');
    expect(claireReport).not.toContain('Darrin Van Huff');
    expect(claireReport).not.toBe(darrinReport);
  });

  it('distinguishes duplicate matching records by stable identifier and clears selection with search', async () => {
    const duplicates = [
      { id: 'duplicate-1', datasetId: 'dataset-1', rowIndex: 0, rowData: { name: 'Alex Lee', note: 'First office' } },
      { id: 'duplicate-2', datasetId: 'dataset-1', rowIndex: 1, rowData: { name: 'Alex Lee', note: 'Second office' } },
    ];
    api.get.mockImplementation((path) => {
      if (path.endsWith('/dashboard')) return Promise.resolve({ data: { data: dashboard } });
      if (path.endsWith('/rows')) return Promise.resolve({ data: { rows: duplicates, pagination: { total: 2, pages: 1 } } });
      if (path.endsWith('/duplicate-1')) return Promise.resolve({ data: { row: duplicates[0] } });
      if (path.endsWith('/duplicate-2')) return Promise.resolve({ data: { row: duplicates[1] } });
      throw new Error(`Unexpected request: ${path}`);
    });

    renderDashboard();
    const search = await screen.findByRole('searchbox', { name: 'Search dataset records' });
    fireEvent.change(search, { target: { value: 'Alex Lee' } });
    fireEvent.click(await screen.findByRole('button', { name: /Row 1/ }));
    expect(await screen.findByText('First office', { selector: '.visualiq-individual-fields strong' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Row 2/ }));
    expect(await screen.findByText('Second office', { selector: '.visualiq-individual-fields strong' })).toBeTruthy();
    expect(screen.queryByText('First office', { selector: '.visualiq-individual-fields strong' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.queryByLabelText('Selected record')).toBeNull();
    expect(search.value).toBe('');
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
  });

  it('clears selected record and search state when the active dataset changes', async () => {
    const oldRecord = {
      id: 'dataset-one-record',
      datasetId: 'dataset-1',
      rowIndex: 0,
      rowData: { name: 'Old dataset profile', note: 'Must not remain visible' },
    };
    api.get.mockImplementation((path) => {
      if (path.endsWith('/dashboard')) {
        const datasetId = path.includes('dataset-2') ? 'dataset-2' : 'dataset-1';
        return Promise.resolve({
          data: { data: { ...dashboard, dataset: { ...dashboard.dataset, id: datasetId, name: datasetId === 'dataset-2' ? 'New dataset' : 'Transactions' } } },
        });
      }
      if (path === '/datasets/dataset-1/rows') return Promise.resolve({ data: { rows: [oldRecord], pagination: { total: 1, pages: 1 } } });
      if (path.endsWith('/dataset-one-record')) return Promise.resolve({ data: { row: oldRecord } });
      return Promise.resolve({ data: { rows: [], pagination: { total: 0, pages: 0 } } });
    });

    renderDashboard({ datasetSwitch: true });
    const search = await screen.findByRole('searchbox', { name: 'Search dataset records' });
    fireEvent.change(search, { target: { value: 'Old dataset profile' } });
    fireEvent.click(await screen.findByRole('button', { name: /Row 1/ }));
    expect(await screen.findByText('Must not remain visible', { selector: '.visualiq-individual-fields strong' })).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Switch dataset' }));
    expect(await screen.findByText('New dataset')).toBeTruthy();
    expect(screen.queryByText('Old dataset profile', { selector: '.visualiq-individual-fields strong' })).toBeNull();
    expect(screen.getByRole('searchbox', { name: 'Search dataset records' }).value).toBe('');
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
  });
});
