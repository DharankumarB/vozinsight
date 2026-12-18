import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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
  dataset: { id: 'dataset-1', name: 'Transactions', rowCount: 3, columnCount: 3, healthScore: 100 },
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

function renderDashboard() {
  return render(
    <MemoryRouter initialEntries={['/datasets/dataset-1/dashboard']}>
      <Routes>
        <Route path="/datasets/:datasetId/dashboard" element={<VisualIqDashboard />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('VisualIqDashboard', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockResolvedValue({ data: { data: dashboard } });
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
});
