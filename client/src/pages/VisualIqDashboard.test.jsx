import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import VisualIqDashboard, { chartChrome, chartColors } from './VisualIqDashboard.jsx';

vi.mock('../services/api.js', () => ({
  default: { get: vi.fn() },
}));

vi.mock('recharts', () => {
  const Mock = ({ children }) => <div>{children}</div>;
  // `Cell` carries the opacity the highlight depends on, so the mock has to keep
  // its props. A generic wrapper would silently drop them and the dimming
  // assertions would pass against nothing.
  const CellMock = (props) => <div data-cell-fill-opacity={props.fillOpacity ?? '1'} />;
  return {
    Bar: Mock, BarChart: Mock, CartesianGrid: Mock, Cell: CellMock, Line: Mock,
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

/**
 * The chart palette.
 *
 * A chart is where colour carries meaning, so a palette that belongs to no design
 * system is worse there than anywhere else on the page. These assertions tie the
 * constants back to `styles.css` and then check the property that actually
 * matters — that neighbouring segments can be told apart.
 */

const CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'styles.css');
const rawCss = readFileSync(CSS_PATH, 'utf8');

/** Every literal colour declared anywhere in the stylesheet. */
function tokenColors() {
  const found = new Set();
  for (const match of rawCss.matchAll(/--[a-z0-9-]+:\s*(#[0-9a-fA-F]{3,8})/g)) {
    found.add(match[1].toLowerCase());
  }
  return found;
}

/** sRGB to CIE Lab, so "distinguishable" can be measured rather than asserted. */
function toLab(hex) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => parseInt(value.substr(offset, 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const [r, g, b] = linear;
  const X = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const Z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const [fx, fy, fz] = [f(X), f(Y), f(Z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function deltaE(a, b) {
  const [l1, a1, b1] = toLab(a);
  const [l2, a2, b2] = toLab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

describe('the VisualIQ chart palette', () => {
  it('uses only colours that already exist as design tokens', () => {
    const tokens = tokenColors();
    for (const colour of chartColors) {
      expect(tokens.has(colour.toLowerCase()), `${colour} is not a token in styles.css`).toBe(true);
    }
  });

  it('covers every chart colour the dashboard previously invented', () => {
    // The old set was a muted ramp belonging to no system. If any of it survives
    // in the palette, the redesign did not happen.
    for (const old of ['#d6bd67', '#a88dc2', '#8eaa78', '#d28f73', '#7ca8b5', '#bc9ba9', '#c4a765', '#8795bb', '#a0a0a0', '#756e7e']) {
      expect(chartColors.map((c) => c.toLowerCase()), `${old} is still in the palette`).not.toContain(old);
    }
  });

  it('keeps neighbouring segments clearly distinguishable', () => {
    // A pie draws its entries in order, so the pairs that matter are the adjacent
    // ones. 40 is well above the ~2.3 just-noticeable difference and above the
    // ~10 at which two colours are reliably told apart at a glance.
    for (let i = 0; i < chartColors.length; i += 1) {
      const next = (i + 1) % chartColors.length;
      const distance = deltaE(chartColors[i], chartColors[next]);
      expect(distance, `entries ${i} and ${next} (${chartColors[i]} / ${chartColors[next]}) are too close`).toBeGreaterThanOrEqual(40);
    }
  });

  it('never repeats a colour, and keeps every pair apart at all', () => {
    expect(new Set(chartColors).size).toBe(chartColors.length);
    let closest = Infinity;
    let at = '';
    for (let i = 0; i < chartColors.length; i += 1) {
      for (let j = i + 1; j < chartColors.length; j += 1) {
        const distance = deltaE(chartColors[i], chartColors[j]);
        if (distance < closest) { closest = distance; at = `${chartColors[i]} vs ${chartColors[j]}`; }
      }
    }
    // The closest pair overall is the cyan / light-cyan step at about 6.7. That is
    // above "identical" but below "clearly different", which is exactly why the
    // ordering puts those two eight positions apart rather than next to each
    // other. This floor exists so nothing drifts down to genuinely identical.
    expect(closest, `closest pair: ${at}`).toBeGreaterThanOrEqual(6);
  });

  it('mirrors the surface and text tokens for the chart chrome', () => {
    const tokens = tokenColors();
    for (const [name, value] of Object.entries(chartChrome)) {
      if (!value.startsWith('#')) continue;
      expect(tokens.has(value.toLowerCase()), `chartChrome.${name} = ${value} is not a token`).toBe(true);
    }
  });
});

/**
 * The category-share pie.
 *
 * It drew up to ten segments and labelled none of them. This covers the legend
 * that now names them, and the highlight that joins the two.
 */

function cellOpacities(container) {
  return [...container.querySelectorAll('[data-cell-fill-opacity]')]
    .map((cell) => cell.getAttribute('data-cell-fill-opacity'));
}

describe('the category-share legend', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockImplementation((path) => {
      if (path.endsWith('/dashboard')) return Promise.resolve({ data: { data: dashboard } });
      return Promise.resolve({ data: { rows: [], pagination: { total: 0, pages: 0 } } });
    });
  });

  it('names every category with its count, so the pie can be read without colour alone', async () => {
    const { container } = renderDashboard();
    await screen.findByText('region record count');

    const rows = container.querySelectorAll('.visualiq-legend-row');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('North');
    expect(rows[0].textContent).toContain('2');
    expect(rows[1].textContent).toContain('South');
    expect(rows[1].textContent).toContain('1');
  });

  it('gives each legend row its own swatch from the shared palette', async () => {
    const { container } = renderDashboard();
    await screen.findByText('region record count');

    const swatches = [...container.querySelectorAll('.visualiq-legend-swatch')];
    expect(swatches).toHaveLength(2);
    // The first two entries of the palette, in order — the legend and the pie read
    // the same array, so they cannot drift apart.
    //
    // jsdom normalises a hex assignment to `rgb(...)`, so the comparison converts
    // the expected value the same way rather than comparing the raw strings.
    const asRgb = (hex) => {
      const value = hex.replace('#', '');
      return `rgb(${parseInt(value.substr(0, 2), 16)}, ${parseInt(value.substr(2, 2), 16)}, ${parseInt(value.substr(4, 2), 16)})`;
    };
    expect(swatches[0].style.background).toBe(asRgb(chartColors[0]));
    expect(swatches[1].style.background).toBe(asRgb(chartColors[1]));
  });

  it('dims every segment except the highlighted one, leaving the geometry intact', async () => {
    const { container } = renderDashboard();
    await screen.findByText('region record count');

    const rows = container.querySelectorAll('.visualiq-legend-row');
    // Highlight the second: the first dims, the second does not.
    fireEvent.mouseEnter(rows[1]);

    const opacities = cellOpacities(container);
    expect(opacities).toEqual(['0.3', '1']);
  });

  it('clears the highlight when the pointer leaves', async () => {
    const { container } = renderDashboard();
    await screen.findByText('region record count');

    const rows = container.querySelectorAll('.visualiq-legend-row');
    fireEvent.mouseEnter(rows[1]);
    expect(cellOpacities(container)).toEqual(['0.3', '1']);

    fireEvent.mouseLeave(rows[1]);
    expect(cellOpacities(container)).toEqual(['1', '1']);
  });

  it('highlights on keyboard focus, not only on hover', async () => {
    const { container } = renderDashboard();
    await screen.findByText('region record count');

    const rows = container.querySelectorAll('.visualiq-legend-row');
    fireEvent.focus(rows[1]);
    expect(cellOpacities(container)).toEqual(['0.3', '1']);

    fireEvent.blur(rows[1]);
    expect(cellOpacities(container)).toEqual(['1', '1']);
  });

  it('pins a segment on click and unpins it on a second click', async () => {
    const { container } = renderDashboard();
    await screen.findByText('region record count');

    const rows = container.querySelectorAll('.visualiq-legend-row');
    fireEvent.click(rows[0]);
    expect(rows[0].getAttribute('aria-pressed')).toBe('true');
    // The pin persists after the pointer leaves, unlike hover.
    fireEvent.mouseLeave(rows[0]);
    expect(cellOpacities(container)).toEqual(['1', '0.3']);

    fireEvent.click(rows[0]);
    expect(rows[0].getAttribute('aria-pressed')).toBe('false');
    expect(cellOpacities(container)).toEqual(['1', '1']);
  });

  it('lets a transient hover outrank the pin without clearing it', async () => {
    const { container } = renderDashboard();
    await screen.findByText('region record count');

    const rows = container.querySelectorAll('.visualiq-legend-row');
    fireEvent.click(rows[0]);
    expect(rows[0].getAttribute('aria-pressed')).toBe('true');

    // Hovering a different row reads as transient; the pin is untouched.
    fireEvent.mouseEnter(rows[1]);
    expect(cellOpacities(container)).toEqual(['0.3', '1']);

    fireEvent.mouseLeave(rows[1]);
    expect(cellOpacities(container)).toEqual(['1', '0.3']);
  });
});

/**
 * Date-range selection.
 *
 * The API has accepted `startDate` and `endDate` for a long time and validated,
 * applied and reported them. The client never sent them. These assertions pin the
 * request that is now made, and the feedback that tells a reader whether their
 * range matched anything.
 */
describe('the date-range controls', () => {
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

  /**
   * The most recent dashboard request.
   *
   * Every control change refetches, so there is more than one call and the first
   * one is the initial load — reading it would report the parameters from before
   * the interaction under test.
   */
  function dashboardParams() {
    const calls = api.get.mock.calls.filter(([path]) => path.endsWith('/dashboard'));
    const call = calls[calls.length - 1];
    return call ? call[1]?.params || {} : {};
  }

  it('sends the chosen range to the endpoint that already supports it', async () => {
    renderDashboard();
    await screen.findByText('region record count');

    // Re-query between changes: the first change re-renders and React may replace
    // the input nodes, so a reference captured earlier is detached and firing on
    // it would not reach the component.
    const from = () => document.querySelectorAll('input[type="date"]')[0];
    const to = () => document.querySelectorAll('input[type="date"]')[1];
    expect(document.querySelectorAll('input[type="date"]').length).toBe(2);
    fireEvent.change(from(), { target: { value: '2024-01-01' } });
    fireEvent.change(to(), { target: { value: '2024-01-31' } });

    await waitFor(() => {
      const params = dashboardParams();
      expect(params.startDate).toBe('2024-01-01');
      expect(params.endDate).toBe('2024-01-31');
    });
  });

  it('disables the range without a date column, because the API rejects that pair', async () => {
    const withoutDate = {
      ...dashboard,
      selectedColumns: { ...dashboard.selectedColumns, dateColumn: '', dateOptions: [] },
    };
    api.get.mockImplementation((path) => {
      if (path.endsWith('/dashboard')) return Promise.resolve({ data: { data: withoutDate } });
      return Promise.resolve({ data: { rows: [], pagination: { total: 0, pages: 0 } } });
    });
    renderDashboard();
    await screen.findByText('region record count');

    for (const input of document.querySelectorAll('input[type="date"]')) {
      expect(input.disabled).toBe(true);
    }
  });

  it('drops the range when the date column changes, so no request is sent that the API will reject', async () => {
    renderDashboard();
    await screen.findByText('region record count');

    const dates = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: '2024-01-01' } });
    await waitFor(() => expect(dashboardParams().startDate).toBe('2024-01-01'));

    // "No date column" is the state where a surviving range is invalid.
    fireEvent.change(screen.getByLabelText('Date column'), { target: { value: 'none' } });
    await waitFor(() => {
      const params = dashboardParams();
      expect(params.startDate).toBeUndefined();
      expect(params.endDate).toBeUndefined();
    });
  });

  it('reports how many rows the range excluded, because an unexplained empty chart is indistinguishable from a broken one', async () => {
    const ranged = {
      ...dashboard,
      selectedColumns: {
        ...dashboard.selectedColumns,
        startDate: '2024-01-01',
        endDate: '2024-01-31',
        dateRangeApplied: true,
        dateRangeExcludedCount: 12,
      },
    };
    api.get.mockImplementation((path) => {
      if (path.endsWith('/dashboard')) return Promise.resolve({ data: { data: ranged } });
      return Promise.resolve({ data: { rows: [], pagination: { total: 0, pages: 0 } } });
    });
    renderDashboard();
    await screen.findByText('region record count');

    const note = screen.getByRole('status');
    expect(note.textContent).toContain('12 rows outside the range excluded');
    expect(note.textContent).toContain('date');
  });

  it('keeps the controls mounted during a refetch, so a two-field range can be completed', async () => {
    renderDashboard();
    await screen.findByText('region record count');

    // A refetch is in flight after this change; the controls must survive it.
    fireEvent.change(document.querySelectorAll('input[type="date"]')[0], { target: { value: '2024-01-01' } });

    // The "To" input is still there to be filled in.
    await waitFor(() => expect(document.querySelectorAll('input[type="date"]').length).toBe(2));
    fireEvent.change(document.querySelectorAll('input[type="date"]')[1], { target: { value: '2024-01-31' } });

    await waitFor(() => {
      const params = dashboardParams();
      expect(params.startDate).toBe('2024-01-01');
      expect(params.endDate).toBe('2024-01-31');
    });
  });

  it('clears the range from its own button without touching the other filters', async () => {
    renderDashboard();
    await screen.findByText('region record count');

    const dates = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dates[0], { target: { value: '2024-01-01' } });
    await waitFor(() => expect(dashboardParams().startDate).toBe('2024-01-01'));

    fireEvent.click(screen.getByRole('button', { name: /clear dates/i }));
    await waitFor(() => {
      expect(dashboardParams().startDate).toBeUndefined();
      expect(dashboardParams().endDate).toBeUndefined();
    });
  });
});
