import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import Dashboard from './Dashboard.jsx';

vi.mock('../services/api.js', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

const dataset = {
  id: 'dataset-1',
  name: 'Quarterly report',
  originalFileName: 'q4.csv',
  rowCount: 20,
  columns: ['amount', 'region'],
  healthScore: 98.5,
  status: 'ready',
  createdAt: '2026-12-15T00:00:00.000Z',
  profiledAt: '2026-12-15T00:00:00.000Z',
};

function renderDashboard() {
  return render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>,
  );
}

describe('Dashboard dataset explorer', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path, config) => {
      if (path === '/health') return Promise.resolve({ data: { status: 'ok' } });
      if (path === '/datasets') {
        const page = config.params.page;
        return Promise.resolve({
          data: {
            datasets: page === 2 ? [] : [dataset],
            pagination: { page, limit: 10, total: 11, pages: 2 },
          },
        });
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
  });

  it('displays dataset metadata and sends backend search and sort parameters', async () => {
    renderDashboard();
    expect(await screen.findByText('Quarterly report')).toBeTruthy();
    expect(screen.getByText(/Health 98\.5\/100/)).toBeTruthy();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search datasets by name' }), {
      target: { value: 'quarterly' },
    });
    await waitFor(() => {
      expect(api.get.mock.calls.some(([path, config]) =>
        path === '/datasets' && config.params.search === 'quarterly')).toBe(true);
    });

    fireEvent.change(screen.getByLabelText('Sort by'), {
      target: { value: 'name:asc' },
    });
    await waitFor(() => {
      expect(api.get.mock.calls.some(([path, config]) =>
        path === '/datasets' && config.params.sortBy === 'name' && config.params.order === 'asc')).toBe(true);
    });
  });

  it('requests the next dataset page from the backend', async () => {
    renderDashboard();
    expect(await screen.findByText('Quarterly report')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(api.get.mock.calls.some(([path, config]) =>
        path === '/datasets' && config.params.page === 2)).toBe(true);
    });
    expect(await screen.findByText('Your next insight starts here.')).toBeTruthy();
  });

  it('asks for confirmation before deleting a dataset', async () => {
    api.delete.mockResolvedValue({ data: { success: true } });
    renderDashboard();
    expect(await screen.findByText('Quarterly report')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Quarterly report' }));

    expect(screen.getByRole('dialog', { name: 'Delete this dataset?' })).toBeTruthy();
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete dataset' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/datasets/dataset-1'));
  });
});
