import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import DatasetReport from './DatasetReport.jsx';
const styles = readFileSync('src/styles.css', 'utf8');

vi.mock('../services/api.js', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

const dataset = {
  id: 'dataset-1',
  name: 'Sales sample',
  originalFileName: 'sales_sample.csv',
  columns: ['Region', 'Revenue', 'Order Date'],
  rowCount: 3,
  createdAt: '2026-01-01T00:00:00.000Z',
  suggestedQuestions: [
    'What is the total Revenue?',
    'What is the average Revenue?',
    'Which Region has the highest Revenue?',
    'Which month had the lowest Revenue?',
  ],
};

const profile = {
  dataset,
  profiledAt: '2026-01-02T00:00:00.000Z',
  healthScore: 91.59,
  summary: {
    totalRows: 3,
    totalColumns: 3,
    totalCells: 9,
    totalMissingCells: 1,
    overallMissingPercentage: 11.11,
    duplicateRowCount: 0,
    mixedTypeColumnCount: 1,
  },
  scoreBreakdown: {
    score: 91.59,
    metrics: {
      completeness: { score: 88.89, affected: 1, total: 9, weight: 40, available: true, method: 'Non-missing cells / total cells' },
      uniqueness: { score: 100, affected: 0, total: 3, weight: 25, available: true, method: 'Duplicate occurrences of complete rows' },
      validity: { score: 87.5, affected: 1, total: 8, weight: 25, available: true, method: 'Values matching the predominant inferred type and valid inferred dates / non-missing cells' },
      consistency: { score: null, affected: 0, total: 0, weight: 10, available: false, method: 'Categorical values in formatting-variant groups / non-missing categorical values' },
    },
    weights: { completeness: 40, uniqueness: 25, validity: 25, consistency: 10 },
    availableWeight: 90,
    unavailableMetrics: ['consistency'],
  },
  columns: [{
    name: 'Revenue',
    type: 'number',
    missingCount: 1,
    missingPercentage: 33.33,
    invalidValueCount: 0,
  }],
};

const dashboard = {
    selectedColumns: { metric: 'Revenue', category: 'Region', dateColumn: 'Order Date', period: 'month', dateOptions: ['Order Date'] },
  kpis: {
    total: 175,
    metricName: 'Revenue',
    average: 58.333333,
    recordCount: 3,
    totalDatasetRows: 3,
    topCategory: { value: 'North', count: 2 },
  },
  categoryBreakdown: [{ value: 'North', count: 2 }, { value: 'South', count: 1 }],
  timeTrendTitle: 'Revenue by month',
  timeTrend: [{ period: '2026-01', sum: 100 }, { period: '2026-02', sum: 75 }],
  emptyStates: { category: null, timeTrend: null },
};

function insight(question, answer) {
  return {
    question,
    answer,
    operation: 'Metric total',
    columnsUsed: ['Revenue'],
    rowCount: 3,
    calculation: {
      description: 'Sum valid numeric values in Revenue.',
      rowsIncluded: 3,
    },
    result: 175,
  };
}

function renderReport() {
  return render(
    <MemoryRouter initialEntries={['/datasets/dataset-1/report']}>
      <Routes>
        <Route path="/datasets/:datasetId/report" element={<DatasetReport />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('DatasetReport', () => {
  afterEach(() => {
    cleanup();
    delete window.URL.createObjectURL;
    delete window.URL.revokeObjectURL;
    delete window.print;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') return Promise.resolve({ data: { dataset } });
      if (path === '/datasets/dataset-1/profile') return Promise.resolve({ data: { profile } });
      if (path === '/datasets/dataset-1/dashboard') return Promise.resolve({ data: { data: dashboard } });
      if (path === '/datasets/dataset-1/export') {
        return Promise.resolve({
          data: new Blob(['Region,Revenue']),
          headers: { 'content-disposition': 'attachment; filename="sales_sample.csv"' },
        });
      }
      if (path === '/datasets/dataset-1/report.xlsx') {
        return Promise.resolve({
          data: new Blob(['workbook']),
          headers: { 'content-disposition': 'attachment; filename="vozinsight-analysis.xlsx"' },
        });
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
    api.post.mockImplementation((_path, { question }) => Promise.resolve({
      data: { data: insight(question, `Verified answer for: ${question}`) },
    }));
  });

  it('renders persisted quality, backend analytics, and deterministic InsightAI results', async () => {
    renderReport();
    expect(await screen.findByRole('heading', { name: 'Sales sample' })).toBeTruthy();
    expect(screen.getByText(/11\.11\s*%\s*of\s*9\s*cells/)).toBeTruthy();
    expect(screen.getByText(/Time trend.*Revenue by month/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Actionable follow-ups' })).toBeTruthy();
    expect(screen.getByText(/Decide how to handle these values/)).toBeTruthy();
    expect(screen.getAllByText('North').length).toBeGreaterThan(0);
    expect(screen.getByText('Verified answer for: What is the total Revenue?')).toBeTruthy();
    expect(screen.getAllByText('Sum valid numeric values in Revenue.')).toHaveLength(4);
    expect(api.post).toHaveBeenCalledTimes(4);
    expect(api.post).toHaveBeenCalledWith(
      '/datasets/dataset-1/ask',
      { question: 'Which Region has the lowest Revenue?' },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(api.post).toHaveBeenCalledWith(
      '/datasets/dataset-1/ask',
      { question: 'What is the total Revenue?' },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('uses browser print and authenticated CSV export actions', async () => {
    const print = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:report');
    const revokeObjectURL = vi.fn();
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    window.print = print;
    Object.defineProperty(window.URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(window.URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });

    renderReport();
    await screen.findByRole('heading', { name: 'Sales sample' });
    fireEvent.click(screen.getByRole('button', { name: 'Print / Save as PDF' }));
    expect(print).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Download original dataset CSV' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(
      '/datasets/dataset-1/export',
      expect.objectContaining({ params: { format: 'csv' }, responseType: 'blob' }),
    ));
    await waitFor(() => expect(anchorClick).toHaveBeenCalledOnce());
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:report');
  });

  it('applies a selected date column and range to dashboard analytics', async () => {
    renderReport();
    await screen.findByRole('heading', { name: 'Sales sample' });
    fireEvent.change(screen.getByLabelText('Date column'), { target: { value: 'Order Date' } });
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply dates' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(
      '/datasets/dataset-1/dashboard',
      expect.objectContaining({ params: { startDate: '2026-01-01', endDate: '2026-01-31', dateColumn: 'Order Date' } }),
    ));
  });

  it('downloads the authenticated Excel analysis workbook', async () => {
    const createObjectURL = vi.fn(() => 'blob:workbook');
    const revokeObjectURL = vi.fn();
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    Object.defineProperty(window.URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(window.URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    renderReport();
    await screen.findByRole('heading', { name: 'Sales sample' });
    fireEvent.click(screen.getByRole('button', { name: 'Download Excel report' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(
      '/datasets/dataset-1/report.xlsx',
      expect.objectContaining({ params: { period: 'month' }, responseType: 'blob' }),
    ));
    await waitFor(() => expect(anchorClick).toHaveBeenCalledOnce());
    expect(createObjectURL).toHaveBeenCalledOnce();
  });

  it('renders an explicit empty dataset state and unavailable analytics', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') return Promise.resolve({
        data: { dataset: { ...dataset, rowCount: 0, suggestedQuestions: [] } },
      });
      if (path === '/datasets/dataset-1/profile') return Promise.resolve({
        data: { profile: { ...profile, summary: { ...profile.summary, totalRows: 0, totalCells: 0, totalMissingCells: 0 } } },
      });
      if (path === '/datasets/dataset-1/dashboard') return Promise.resolve({
        data: {
          data: {
            ...dashboard,
            kpis: { ...dashboard.kpis, total: null, average: null, recordCount: 0, totalDatasetRows: 0, topCategory: null },
            categoryBreakdown: [],
            timeTrend: [],
            emptyStates: { category: 'No usable categories.', timeTrend: 'No dates are available.' },
          },
        },
      });
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderReport();
    expect(await screen.findByText(/This dataset contains no records/)).toBeTruthy();
    expect(screen.getByText('No usable categories.')).toBeTruthy();
    expect(screen.getByText('No dates are available.')).toBeTruthy();
  });

  it('provides a report error state and verifies print stylesheet rules', async () => {
    api.get.mockRejectedValue({ response: { data: { message: 'Dataset profile is unavailable.' } } });
    renderReport();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry report' })).toBeTruthy();
    expect(styles).toMatch(/@media print/);
    expect(styles).toMatch(/\.report-actions\s*\{\s*display:\s*none\s*!important/);
  });
});
