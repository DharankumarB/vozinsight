import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import Dashboard from './Dashboard.jsx';
import { ToastProvider } from '../components/ui/Toast.jsx';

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

/**
 * The dashboard is rendered inside a `ToastProvider` because it calls
 * `useToast()`.
 *
 * The hook throws outside a provider on purpose: a silent no-op fallback would
 * mean a forgotten wrapper shows no feedback and raises no error, so neither the
 * user nor the developer learns anything. The cost is that every test harness
 * must supply the provider — which is the point. `main.jsx` mounts it above the
 * router, so the real application always has one.
 */
function renderDashboard() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <Dashboard />
      </ToastProvider>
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

  it('lets users select a worksheet before analyzing an Excel workbook', async () => {
    api.post
      .mockResolvedValueOnce({ data: { sheets: ['Overview', 'Transactions'] } })
      .mockResolvedValueOnce({
        data: {
          dataset: { ...dataset, id: 'analyzed-dataset' },
          upload: { rowCount: 20, columnCount: 2, healthScore: 98.5 },
        },
      });
    renderDashboard();
    await screen.findByText('Quarterly report');
    const file = new File(['workbook content'], 'transactions.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('Choose a CSV or Excel file'), {
      target: { files: [file] },
    });

    expect(await screen.findByRole('dialog', { name: 'Choose a worksheet' })).toBeTruthy();
    const sheetSelect = screen.getByLabelText('Worksheet');
    fireEvent.change(sheetSelect, { target: { value: 'Transactions' } });
    /*
      The submit handler reads the selection from its render closure, so clicking
      before React has re-rendered uploads the previous worksheet. Assert the
      select has actually taken the new value first; without this the test races
      the state update and passes or fails depending on flush timing. It has failed
      in CI twice now, on commits where the same test passed locally and in a
      second CI run — the signature of a race rather than a defect.

      The timeout is 5s rather than `waitFor`'s 1s default. The assertion is
      unchanged; only its patience is. On a loaded runner the whole 37-file suite
      shares one event loop, and a flush that takes 40ms locally can take longer
      under contention. A guard that gives up before the thing it guards can
      happen is not a guard.
    */
    await waitFor(() => expect(sheetSelect.value).toBe('Transactions'), { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Analyze worksheet' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    const uploadForm = api.post.mock.calls[1][1];
    expect(api.post.mock.calls[1][0]).toBe('/datasets');
    expect(uploadForm.get('worksheet')).toBe('Transactions');
    expect(uploadForm.get('file')).toBe(file);
  });
});
