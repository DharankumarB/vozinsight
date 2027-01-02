import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import { downloadDatasetCsv } from '../services/datasetExport.js';
import DatasetProfile, { healthBand } from './DatasetProfile.jsx';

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
    // Three places, deliberately: the overview card, the completeness block
    // heading, and the quality list item. One is the number, one is the picture,
    // one is the explanation.
    expect(screen.getAllByText('Duplicate rows')).toHaveLength(3);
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

/**
 * The DataCore redesign.
 *
 * These cover the parts that are new rather than restyled: the health hero and
 * its band, the completeness visualisation, the column-finding controls, and the
 * numeric range bar. Every value asserted here comes from the mock profile, which
 * mirrors the shape the profiling service returns.
 */
describe('DatasetProfile health hero', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') return Promise.resolve({ data: { dataset } });
      if (path === '/datasets/dataset-1/profile') return Promise.resolve({ data: { profile } });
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

  it('states the band in words as well as colour', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    // 70 is "fair" — the same threshold DatasetCard uses for its meter.
    expect(screen.getByText('Needs attention')).toBeTruthy();
    expect(document.querySelector('.profile-hero').className).toContain('profile-hero-fair');
  });

  it('announces the band to assistive technology, not only visually', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    const bar = screen.getByRole('progressbar', { name: 'Data Health Score' });
    expect(bar.getAttribute('aria-valuenow')).toBe('70');
    expect(bar.getAttribute('aria-valuetext')).toContain('Needs attention');
  });

  it('shows how much of each penalty allowance was used', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    // missing 10/40 = 25%, duplicates 0/30 = 0%, mixedTypes 20/30 = 66.7%.
    const fills = [...document.querySelectorAll('.score-breakdown-bar i')];
    expect(fills).toHaveLength(3);
    expect(fills[0].style.width).toBe('25%');
    expect(fills[2].style.width.startsWith('66.6')).toBe(true);
  });
});

describe('healthBand', () => {
  it('matches the DatasetCard meter thresholds exactly', () => {
    // The card uses >= 80 good, >= 60 fair, else poor. If these two ever
    // disagree, the same score reads as two different verdicts on two pages.
    expect(healthBand(100)).toBe('good');
    expect(healthBand(80)).toBe('good');
    expect(healthBand(79.99)).toBe('fair');
    expect(healthBand(60)).toBe('fair');
    expect(healthBand(59.99)).toBe('poor');
    expect(healthBand(0)).toBe('poor');
  });

  it('treats a missing or unparseable score as unscored, not as poor', async () => {
    // "At risk" is a claim about the data. An absent score is not evidence of
    // one, and rendering the worst band for it would invent a problem.
    expect(healthBand(null)).toBe('none');
    expect(healthBand(undefined)).toBe('none');
    expect(healthBand(Number.NaN)).toBe('none');
  });
});

describe('DatasetProfile completeness', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') return Promise.resolve({ data: { dataset } });
      if (path === '/datasets/dataset-1/profile') return Promise.resolve({ data: { profile } });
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
      if (path === '/datasets/dataset-1/rows') {
        return Promise.resolve({
          data: {
            rows: [],
            pagination: { page: 1, limit: 20, total: 0, pages: 0 },
          },
        });
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
  });

  it('lists only the columns that actually have gaps', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    const rows = document.querySelectorAll('.completeness-row');
    // `amount` is 50% missing; `quantity` is complete and must not be drawn.
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('.completeness-name').textContent).toBe('amount');
    expect(rows[0].querySelector('.completeness-value small').textContent).toBe('50%');
  });

  it('draws the bar against a 100% track, not against the worst column', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    const fill = document.querySelector('.completeness-bar i');
    // 50% missing must be a half-width bar. Scaling to the maximum would make a
    // small gap look like the whole dataset.
    expect(fill.style.width).toBe('50%');
  });

  it('says plainly when nothing is missing', async () => {
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') return Promise.resolve({ data: { dataset } });
      if (path === '/datasets/dataset-1/profile') {
        return Promise.resolve({
          data: { profile: { ...profile, summary: { ...profile.summary, totalMissingCells: 0 } } },
        });
      }
      if (path === '/datasets/dataset-1/columns') {
        return Promise.resolve({ data: { columns: [] } });
      }
      if (path === '/datasets/dataset-1/rows') {
        return Promise.resolve({ data: { rows: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 } } });
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    expect(screen.getByText('No missing values were detected in any column.')).toBeTruthy();
    expect(document.querySelectorAll('.completeness-row')).toHaveLength(0);
  });
});

/**
 * The column-finding controls and the numeric spread.
 *
 * Forty columns in a flat grid is a long scroll with no way to find the one you
 * came for. These assert the controls actually narrow the list, and that the
 * default render is unchanged — the redesign must not silently reshuffle the page.
 */
describe('DatasetProfile column profile controls', () => {
  const columns = [
    { name: 'quantity', type: 'number', uniqueCount: 2, missingCount: 0 },
    { name: 'amount', type: 'mixed', uniqueCount: 1, missingCount: 1 },
    { name: 'region', type: 'string', uniqueCount: 2, missingCount: 2 },
  ];

  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') return Promise.resolve({ data: { dataset } });
      if (path === '/datasets/dataset-1/profile') return Promise.resolve({ data: { profile } });
      if (path === '/datasets/dataset-1/columns') return Promise.resolve({ data: { columns } });
      if (path === '/datasets/dataset-1/rows') {
        return Promise.resolve({ data: { rows: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 } } });
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
  });
  afterEach(cleanup);

  const renderedNames = () => [...document.querySelectorAll('.profile-column-heading h3')]
    .map((el) => el.textContent);

  it('renders every column in profile order by default', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    // Profile order, not alphabetical: the default must match what shipped before
    // the controls existed.
    expect(renderedNames()).toEqual(['quantity', 'amount']);
    expect(screen.getByText('2 columns')).toBeTruthy();
  });

  it('narrows the list by column name', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    fireEvent.change(screen.getByLabelText('Find a column'), { target: { value: 'amou' } });
    expect(renderedNames()).toEqual(['amount']);
    expect(screen.getByText('1 of 2 columns')).toBeTruthy();
  });

  it('narrows the list by detected type', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'mixed' } });
    expect(renderedNames()).toEqual(['amount']);
  });

  it('sorts by how much is missing when asked', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'missing' } });
    // `amount` is 50% missing, `quantity` is complete.
    expect(renderedNames()).toEqual(['amount', 'quantity']);
  });

  it('says so when nothing matches, rather than showing an empty grid', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    fireEvent.change(screen.getByLabelText('Find a column'), { target: { value: 'nonexistent' } });
    expect(screen.getByRole('status').textContent).toContain('No column matches "nonexistent"');
    expect(renderedNames()).toEqual([]);
  });

  it('resets every control at once', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    fireEvent.change(screen.getByLabelText('Find a column'), { target: { value: 'amou' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(renderedNames()).toEqual(['quantity', 'amount']);
    expect(screen.getByLabelText('Find a column').value).toBe('');
  });
});

describe('DatasetProfile numeric spread', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') return Promise.resolve({ data: { dataset } });
      if (path === '/datasets/dataset-1/profile') return Promise.resolve({ data: { profile } });
      if (path === '/datasets/dataset-1/columns') {
        return Promise.resolve({ data: { columns: [{ name: 'quantity', type: 'number' }] } });
      }
      if (path === '/datasets/dataset-1/rows') {
        return Promise.resolve({ data: { rows: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 } } });
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
  });
  afterEach(cleanup);

  it('marks the mean inside the range it belongs to', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    // `quantity` runs 1..3 with a mean of 2, so the marker sits at 50%.
    const mean = document.querySelector('.numeric-range-mean');
    expect(mean, 'quantity has a real range, so its mean must be marked').toBeTruthy();
    expect(mean.style.left).toBe('50%');
  });

  it('draws no marker when the range is empty, rather than one at a guessed position', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    // `amount` has minimum === maximum === 5. A percentage of a zero-width range
    // is not a position, and drawing one anyway would put the marker somewhere
    // that means nothing.
    const amountCard = [...document.querySelectorAll('.profile-column')]
      .find((card) => card.querySelector('h3').textContent === 'amount');
    expect(amountCard.querySelector('.numeric-range-marker')).toBeNull();
  });

  it('hides the markers from assistive technology, since the figures carry the meaning', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    const range = document.querySelector('.numeric-range');
    expect(range.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('DatasetProfile section order', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path === '/datasets/dataset-1') return Promise.resolve({ data: { dataset } });
      if (path === '/datasets/dataset-1/profile') return Promise.resolve({ data: { profile } });
      if (path === '/datasets/dataset-1/columns') {
        return Promise.resolve({ data: { columns: [{ name: 'quantity', type: 'number' }] } });
      }
      if (path === '/datasets/dataset-1/rows') {
        return Promise.resolve({ data: { rows: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 } } });
      }
      throw new Error(`Unexpected API path: ${path}`);
    });
  });
  afterEach(cleanup);

  it('leads with the verdict and ends with the rows', async () => {
    renderProfilePage();
    await screen.findByRole('heading', { name: 'Inventory' });
    // The health score used to sit *below* a twenty-row table, so the one number
    // the page exists to explain was three screens down. The order is now
    // assessment first, evidence last.
    const text = document.querySelector('.profile-page').textContent;
    const at = (needle) => text.indexOf(needle);
    const order = [
      at('DATA HEALTH SCORE'),
      at('COMPLETENESS'),
      at('COLUMN-BY-COLUMN'),
      at('DATA QUALITY'),
      at('SOURCE RECORDS'),
    ];
    expect(order.every((position) => position >= 0), `a heading is missing: ${order}`).toBe(true);
    expect([...order].sort((a, b) => a - b), `out of order: ${order}`).toEqual(order);
  });
});
