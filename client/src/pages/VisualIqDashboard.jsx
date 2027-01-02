import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts';
import api from '../services/api.js';
import { fetchDatasetColumns } from '../services/filterApi.js';
import { createEmptyFilterSpec, filtersToQuery } from '../components/filterEngine.js';
import FilterBar from '../components/FilterBar.jsx';
import ExportMenu from '../components/ExportMenu.jsx';

/**
 * The categorical palette, built only from the approved signature tokens.
 *
 * The previous set — `#d6bd67`, `#a88dc2`, `#8eaa78`, … — was a muted ten-colour
 * ramp that matched nothing in the design system. A chart is where colour carries
 * meaning, so a palette that belongs to no system is worse there than anywhere.
 *
 * Every entry below is a token that already exists in `styles.css`, and
 * `VisualIqDashboard.test.jsx` parses the stylesheet to assert the two still
 * agree, so this cannot drift into being a second palette.
 *
 * The ORDER is not alphabetical. Adjacent entries are the ones a pie chart draws
 * next to each other, and they are placed to maximise the distance between
 * neighbours: the closest adjacent pair in CIE Lab is ΔE ≈ 71, against a
 * just-noticeable difference of about 2.3.
 *
 * One caveat, stated rather than hidden: `cyan` and `cyanHover` are the closest
 * pair overall (ΔE ≈ 6.7) and are deliberately eight positions apart, so they are
 * never neighbouring segments. The test asserts both the adjacent floor and the
 * all-pairs floor.
 */
export const chartColors = [
  '#8B5CF6', // --accent-primary
  '#22D3EE', // --accent-analytics
  '#D4AF37', // --accent-brand
  '#34D399', // --success
  '#F87171', // --error
  '#9D74F8', // --accent-primary-hover
  '#5AE0F5', // --accent-analytics-hover
  '#FBBF24', // --warning
  '#7C4DEE', // --accent-primary-solid
  '#E3C463', // --accent-brand-hover
];

/**
 * Chart chrome, mirroring the surface and text tokens.
 *
 * Recharts takes colours as SVG presentation attributes, and `var(--token)` does
 * not resolve there — a CSS custom property in a presentation attribute is
 * invalid, so the charts used a second set of hand-picked greys (`#302b35`,
 * `#49414e`, `#aaa3af`, `#938c99`, `#17151b`) that belonged to neither the
 * Obsidian/Graphite surfaces nor the Platinum text ramp.
 *
 * These are the token values, and the same test asserts they match. The rule for
 * series colour is the palette's own: **cyan is analytical information**, so every
 * single-series chart uses it, and the categorical ramp is reserved for the one
 * chart where colour actually encodes the category.
 */
export const chartChrome = {
  grid: '#2C3243',                    // --surface-4
  axisLine: 'rgba(255, 255, 255, 0.10)', // --border-default
  axisTick: '#A7ADBC',                // --text-secondary
  axisTickMuted: '#7E8698',           // --text-tertiary
  dotHalo: '#131720',                 // --surface-1
  cursor: 'rgba(139, 92, 246, 0.12)', // --accent-primary-subtle
  series: '#22D3EE',                  // --accent-analytics
  seriesSoft: '#5AE0F5',              // --accent-analytics-hover
};
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

function formatNumber(value) {
  return value === null || value === undefined ? '—' : numberFormat.format(value);
}

function SelectControl({ label, value, options, onChange, noneLabel }) {
  // `data-active` is presentation only: it tells the stylesheet that this
  // control is doing something, so an applied filter is visible at a glance
  // instead of being indistinguishable from the empty state. The `value` prop,
  // the `value` attribute and the onChange handler are untouched — the same
  // `'none'` sentinel still drives the component.
  const active = Boolean(value) && value !== 'none';
  return (
    <label className="visualiq-control" data-active={active ? 'true' : 'false'}>
      <span>{label}</span>
      <select value={value || 'none'} onChange={(event) => onChange(event.target.value)}>
        <option value="none">{noneLabel}</option>
        {options.map((option) => <option value={option} key={option}>{option}</option>)}
      </select>
    </label>
  );
}

/**
 * The category-share legend.
 *
 * The pie drew up to ten segments and labelled none of them. Colour was the only
 * thing distinguishing them, and colour alone is not a label — it fails for
 * anyone with a colour-vision deficiency, and it fails for everyone when the
 * palette's two closest entries land next to each other.
 *
 * A row highlights its own segment on hover and on focus, so the mapping can be
 * read by pointing at it or by tabbing through it. Clicking pins the highlight,
 * which is the one thing hover cannot do: hold a segment still while you look at
 * something else. There is no click-through to a drill-down, because there is no
 * drill-down to go to.
 */
function ChartLegend({ items, highlightedIndex, pinnedIndex, onPin, onHover }) {
  return (
    <ul className="visualiq-legend">
      {items.map((item, index) => {
        const highlighted = highlightedIndex === index;
        return (
          <li key={item.value}>
            <button
              type="button"
              className={`visualiq-legend-row${highlighted ? ' active' : ''}`}
              aria-pressed={pinnedIndex === index}
              onClick={() => onPin(pinnedIndex === index ? null : index)}
              /* Hover and focus are the same affordance for different input
                 devices, so both drive the transient highlight. The pin is
                 separate and survives either ending. */
              onMouseEnter={() => onHover(index)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(index)}
              onBlur={() => onHover(null)}
            >
              <span
                className="visualiq-legend-swatch"
                style={{ background: chartColors[index % chartColors.length] }}
                aria-hidden="true"
              />
              <span className="visualiq-legend-name">{item.value}</span>
              <span className="visualiq-legend-value">{item.count.toLocaleString()}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function ChartEmpty({ children }) {
  return <div className="visualiq-chart-empty">{children}</div>;
}

function DashboardSkeleton() {
  return (
    <div className="visualiq-page" role="status" aria-label="Loading VisualIQ dashboard">
      <div className="visualiq-skeleton-heading"><span /><i /></div>
      <div className="visualiq-skeleton-kpis">
        {[1, 2, 3, 4].map((item) => <div className="visualiq-skeleton-block" key={item} />)}
      </div>
      <div className="visualiq-skeleton-charts">
        {[1, 2].map((item) => <div className="visualiq-skeleton-block" key={item} />)}
      </div>
    </div>
  );
}

function ChartTooltip({ active, payload, label, valueName }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="visualiq-tooltip">
      <strong>{label}</strong>
      <span>{valueName}: {formatNumber(payload[0].value)}</span>
    </div>
  );
}

function ScatterTooltip({ active, payload, xName, yName }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="visualiq-tooltip">
      <strong>{xName}: {formatNumber(point.x)}</strong>
      <span>{yName}: {formatNumber(point.y)}</span>
    </div>
  );
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = /^[\s\u0000-\u001f\u007f-\u009f\ufeff]*[=+\-@]/u.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  })[character]);
}

function readableFieldLabel(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (character) => character.toLocaleUpperCase());
}

function reportValue(value) {
  if (value === null || value === undefined || value === '') return 'Unavailable';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(value);
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:[T ][0-2]\d:[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-][0-2]\d:[0-5]\d)?)?$/.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      const hasTime = value.includes('T') || value.includes(' ');
      return new Intl.DateTimeFormat(undefined, hasTime
        ? { dateStyle: 'medium', timeStyle: 'short' }
        : { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
    }
  }
  return String(value);
}

export default function VisualIqDashboard() {
  const { datasetId } = useParams();
  const [searchParams] = useSearchParams();
  const sheetId = searchParams.get('sheetId') || null;
  const [dashboard, setDashboard] = useState(null);
  const [dashboardDatasetId, setDashboardDatasetId] = useState(null);
  const [options, setOptions] = useState({ metric: '', category: '', dateColumn: '', period: 'month', filterValue: '', startDate: '', endDate: '' });
  /* The category-share pie's highlight. `pinned` survives the pointer leaving;
     `hovered` is transient. The two are separate because a click that merely
     re-fires hover would be a control that does nothing. */
  const [pinnedSegment, setPinnedSegment] = useState(null);
  const [hoveredSegment, setHoveredSegment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [recordSearch, setRecordSearch] = useState('');
  const [recordResults, setRecordResults] = useState([]);
  const [recordPagination, setRecordPagination] = useState({ total: 0, pages: 0 });
  const [recordLoading, setRecordLoading] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [recordError, setRecordError] = useState('');
  const [recordPage, setRecordPage] = useState(1);
  const [selectionLoading, setSelectionLoading] = useState(false);
  const [columns, setColumns] = useState([]);
  const [columnsError, setColumnsError] = useState('');
  const [filters, setFilters] = useState(createEmptyFilterSpec());
  const selectionRequestId = useRef(0);
  const activeDatasetId = useRef(datasetId);

  useEffect(() => {
    const datasetChanged = activeDatasetId.current !== datasetId;
    activeDatasetId.current = datasetId;
    selectionRequestId.current += 1;
    setSelectedRecord(null);
    setSelectionLoading(false);
    setRecordSearch('');
    setRecordPage(1);
    setRecordResults([]);
    setRecordPagination({ total: 0, pages: 0 });
    setRecordError('');
    if (datasetChanged) {
      setOptions({ metric: '', category: '', dateColumn: '', period: 'month', filterValue: '', startDate: '', endDate: '' });
      setFilters(createEmptyFilterSpec());
    }
  }, [datasetId]);

  useEffect(() => {
    let cancelled = false;
    setColumnsError('');
    fetchDatasetColumns(datasetId, sheetId)
      .then((nextColumns) => { if (!cancelled) setColumns(nextColumns); })
      .catch((requestError) => {
        if (!cancelled) setColumnsError(requestError.response?.data?.message || 'Could not load column filter options.');
      });
    return () => { cancelled = true; };
  }, [datasetId, sheetId]);

  useEffect(() => {
    if (!recordSearch.trim()) {
      setRecordResults([]);
      setRecordPagination({ total: 0, pages: 0 });
      setRecordLoading(false);
      setRecordError('');
      return undefined;
    }
    const controller = new AbortController();
    setRecordLoading(true);
    setRecordError('');
    setRecordResults([]);
    setRecordPagination({ total: 0, pages: 0 });
    const timer = window.setTimeout(async () => {
      try {
        const params = { page: recordPage, limit: 20, search: recordSearch.trim() };
        if (sheetId) params.sheetId = sheetId;
        const serializedFilters = filtersToQuery(filters);
        if (serializedFilters) params.filters = serializedFilters;
        const { data } = await api.get(`/datasets/${datasetId}/rows`, {
          params,
          signal: controller.signal,
        });
        setRecordResults(data.rows || []);
        setRecordPagination(data.pagination || { total: 0, pages: 0 });
      } catch (requestError) {
        if (requestError.name !== 'CanceledError' && requestError.code !== 'ERR_CANCELED') {
          setRecordError(requestError.response?.data?.message || 'Could not search this dataset.');
        }
      } finally {
        if (!controller.signal.aborted) setRecordLoading(false);
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [datasetId, sheetId, recordSearch, recordPage, filters]);

  const fetchDashboard = useCallback(async (signal) => {
    const params = {};
    ['metric', 'category', 'dateColumn', 'period', 'filterValue', 'startDate', 'endDate'].forEach((key) => {
      if (options[key]) params[key] = options[key];
    });
    const serializedFilters = filtersToQuery(filters);
    if (serializedFilters) params.filters = serializedFilters;
    if (sheetId) params.sheetId = sheetId;
    const response = await api.get(`/datasets/${datasetId}/dashboard`, { params, signal, timeout: 60000 });
    return response.data.data;
  }, [datasetId, sheetId, options, filters]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetchDashboard(controller.signal)
      .then((responseData) => {
        setDashboard(responseData);
        setDashboardDatasetId(datasetId);
      })
      .catch((requestError) => {
        if (requestError.name !== 'CanceledError' && requestError.code !== 'ERR_CANCELED') {
          const fallbackMessage = requestError.code === 'ECONNABORTED'
            ? 'Loading the dashboard timed out. Please try again.'
            : !requestError.response
              ? 'Network error while loading the dashboard. Please check your connection and try again.'
              : 'Could not load this dashboard. Please try again.';
          setError(requestError.response?.data?.message || fallbackMessage);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [fetchDashboard, refreshVersion]);

  function updateOption(key, value) {
    setOptions((current) => ({
      ...current,
      [key]: value,
      ...(key === 'category' ? { filterValue: '' } : {}),
      /*
        A date range is meaningless without a date column, and the API rejects the
        pair with a 400 rather than guessing. Clearing the dates when the column
        changes — especially to "none" — keeps the client from sending a request
        it knows will fail.
      */
      ...(key === 'dateColumn' ? { startDate: '', endDate: '' } : {}),
    }));
  }

  async function selectRecord(result) {
    const requestId = selectionRequestId.current + 1;
    selectionRequestId.current = requestId;
    setSelectedRecord(null);
    if (!result?.id || result.datasetId !== datasetId) {
      setSelectionLoading(false);
      setRecordError('The selected record does not belong to the active dataset.');
      return;
    }
    setSelectionLoading(true);
    setRecordError('');
    try {
      const { data: response } = await api.get(`/datasets/${datasetId}/rows/${result.id}`);
      const row = response.row;
      if (selectionRequestId.current !== requestId) return;
      if (row?.id !== result.id || row?.datasetId !== datasetId) {
        throw new Error('The selected record does not belong to the active dataset.');
      }
      setSelectedRecord(row);
    } catch (requestError) {
      if (selectionRequestId.current === requestId) {
        setRecordError(requestError.response?.data?.message || requestError.message || 'Could not load the selected record.');
      }
    } finally {
      if (selectionRequestId.current === requestId) setSelectionLoading(false);
    }
  }

  function exportSelectedRecord() {
    if (!activeSelectedRecord) return;
    const columns = data.dataset.columns || Object.keys(activeSelectedRecord.rowData || {});
    const content = `\uFEFF${[columns.map(csvCell).join(','), columns.map((column) => csvCell(activeSelectedRecord.rowData?.[column])).join(',')].join('\r\n')}\r\n`;
    const url = window.URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    const datasetName = String(data.dataset.name || 'dataset')
      .normalize('NFKD')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'dataset';
    anchor.download = `${datasetName}-record-${activeSelectedRecord.rowIndex + 1}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
  }

  function printSelectedRecord() {
    if (!activeSelectedRecord) return;
    const columns = data.dataset.columns || Object.keys(activeSelectedRecord.rowData || {});
    const rows = columns.map((column) => {
      const display = reportValue(activeSelectedRecord.rowData?.[column]);
      return `<tr><th scope="row">${escapeHtml(readableFieldLabel(column))}</th><td>${escapeHtml(display)}</td></tr>`;
    }).join('');
    const reportWindow = window.open('', '_blank');
    if (!reportWindow) {
      setRecordError('Allow pop-ups to print this selected record.');
      return;
    }
    const generatedAt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
    reportWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(data.dataset.name)} - selected record</title><style>@page{margin:16mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#172033;margin:0 auto;max-width:900px;line-height:1.45}h1{font-size:22px;margin:0 0 6px}.meta{color:#4b5563;font-size:12px;margin:0 0 20px}.meta span{display:inline-block;margin-right:18px}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #d5dbe5;padding:8px 10px;text-align:left;vertical-align:top;overflow-wrap:anywhere;word-break:break-word}th{width:32%;background:#f1f4f8;font-weight:600}tr{break-inside:avoid;page-break-inside:avoid}thead{display:table-header-group}@media print{body{max-width:none}}</style></head><body><h1>Selected dataset record</h1><p class="meta"><span>Dataset: ${escapeHtml(data.dataset.name)}</span><span>Record: ${activeSelectedRecord.rowIndex + 1}</span><span>Generated: ${escapeHtml(generatedAt)}</span></p><table><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
    reportWindow.document.close();
    window.setTimeout(() => {
      reportWindow.focus();
      reportWindow.print();
    }, 0);
  }

  const data = dashboardDatasetId === datasetId ? dashboard : null;
  const activeSelectedRecord = selectedRecord?.datasetId === datasetId ? selectedRecord : null;
  const selected = data?.selectedColumns || {};
  const kpis = data?.kpis || {};
  const effectiveMetric = options.metric || selected.metric || 'none';
  const effectiveCategory = options.category || selected.category || 'none';
  const effectiveDate = options.dateColumn || selected.dateColumn || 'none';
  const effectivePeriod = options.period || selected.period || 'month';
  /* Hover wins over a pin, so moving the pointer over the pie's neighbours
     reads as transient and the pin stays where it was. */
  const highlightedSegment = hoveredSegment !== null ? hoveredSegment : pinnedSegment;

  /*
    The full-page skeleton is for the *first* load, when there is nothing yet to
    show. Once data exists, a refetch keeps the workspace and its controls mounted:
    replacing the whole page on every keystroke blanked the filters the reader was
    in the middle of using, and a two-field date range could never be completed
    because setting "From" tore the "To" input out of the DOM. The Refresh button
    already signals activity, and each chart keeps its own empty state.
  */
  if (loading && !data) {
    return <DashboardSkeleton />;
  }

  if (error && !data) {
    return (
      <section className="visualiq-feedback visualiq-error" role="alert">
        <h1>Dashboard unavailable</h1>
        <p>{error}</p>
        <button className="secondary-button" type="button" onClick={() => setRefreshVersion((value) => value + 1)}>Retry</button>
      </section>
    );
  }

  if (!data) return <DashboardSkeleton />;

  return (
    <div className="visualiq-page">
      <header className="visualiq-heading">
        <div>
          <Link className="back-link" to={`/datasets/${datasetId}`}>← Dataset overview</Link>
          <div className="eyebrow visualiq-eyebrow">VISUALIQ ANALYTICS</div>
          <h1>{data.dataset.name}</h1>
          <p>{data.dataset.rowCount.toLocaleString()} dataset rows · {data.dataset.columnCount} columns · Health {formatNumber(data.dataset.healthScore)}/100</p>
        </div>
        <div className="visualiq-heading-actions">
          <Link className="secondary-button" to={`/datasets/${datasetId}/ask`}>Ask InsightAI</Link>
          <Link className="secondary-button" to={`/datasets/${datasetId}/report`}>Report</Link>
          <ExportMenu
            datasetId={datasetId}
            filters={filters}
            sort={[]}
            columns={data.dataset.columns || []}
            selectedRowIds={activeSelectedRecord ? [activeSelectedRecord.id] : []}
            sheetId={sheetId}
          />
          <button className="secondary-button" type="button" disabled={loading} onClick={() => setRefreshVersion((value) => value + 1)}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      <section className="visualiq-kpis" aria-label="Dataset KPIs">
        <article className="visualiq-kpi"><span>Total · {kpis.metricName || 'No metric'}</span><strong>{formatNumber(kpis.total)}</strong><small>{kpis.metricValueCount?.toLocaleString() || 0} valid metric values</small></article>
        <article className="visualiq-kpi"><span>Record count{data.scope?.filtered ? ' · filtered' : ''}</span><strong>{kpis.recordCount.toLocaleString()}</strong><small>{data.scope?.filtered ? 'Matching rows · ' : ''}of {kpis.totalDatasetRows.toLocaleString()} dataset rows</small></article>
        <article className="visualiq-kpi"><span>Average · {kpis.metricName || 'No metric'}</span><strong>{formatNumber(kpis.average)}</strong><small>{kpis.metricValueCount?.toLocaleString() || 0} valid metric values</small></article>
        <article className="visualiq-kpi"><span>Top category</span><strong className="visualiq-kpi-category">{kpis.topCategory?.value ?? '—'}</strong><small>{kpis.topCategory ? `${kpis.topCategory.count.toLocaleString()} records · ${selected.category}` : 'No category values'}</small></article>
      </section>

      <FilterBar
        columns={columns}
        filters={filters}
        onChange={(next) => setFilters(next)}
        onClear={() => setFilters(createEmptyFilterSpec())}
      />
      {columnsError && <p className="visualiq-inline-error" role="alert">{columnsError}</p>}

      <section className="visualiq-controls" aria-label="Dashboard controls">
        <SelectControl label="Numeric metric" value={effectiveMetric} options={selected.metricOptions || []} noneLabel="No metric" onChange={(value) => updateOption('metric', value)} />
        <SelectControl label="Category" value={effectiveCategory} options={selected.categoryOptions || []} noneLabel="No category" onChange={(value) => updateOption('category', value)} />
        <SelectControl label="Date column" value={effectiveDate} options={selected.dateOptions || []} noneLabel="No date column" onChange={(value) => updateOption('dateColumn', value)} />
        <label className="visualiq-control">
          <span>Trend period</span>
          <select value={effectivePeriod} onChange={(event) => updateOption('period', event.target.value)}>
            <option value="day">Day</option><option value="month">Month</option><option value="year">Year</option>
          </select>
        </label>
        <label className="visualiq-control">
          <span>Category filter</span>
          <select
            value={options.filterValue}
            onChange={(event) => updateOption('filterValue', event.target.value)}
            disabled={!selected.category || !(data.filters.availableValues || []).length}
          >
            <option value="">All categories</option>
            {(data.filters.availableValues || []).map(({ value }) => <option value={value} key={value}>{value}</option>)}
          </select>
        </label>
        {/*
          Date-range selection.

          The API has accepted `startDate` and `endDate` for a long time, validated
          them, applied them row by row and reported `dateRangeApplied` and
          `dateRangeExcludedCount` back — and the client never sent them. This is
          not a new capability; it is the one the server already had, surfaced.

          The inputs are disabled without a date column because the server rejects
          the pair with a 400 rather than guessing which column to filter on.
        */}
        <div className="visualiq-date-range" role="group" aria-label="Date range">
          <label className="visualiq-control">
            <span>From</span>
            <input
              type="date"
              value={options.startDate}
              disabled={!effectiveDate || effectiveDate === 'none'}
              onChange={(event) => updateOption('startDate', event.target.value)}
            />
          </label>
          <label className="visualiq-control">
            <span>To</span>
            <input
              type="date"
              value={options.endDate}
              disabled={!effectiveDate || effectiveDate === 'none'}
              onChange={(event) => updateOption('endDate', event.target.value)}
            />
          </label>
          {(options.startDate || options.endDate) && (
            <button
              type="button"
              className="visualiq-clear-filter"
              onClick={() => { updateOption('startDate', ''); updateOption('endDate', ''); }}
            >
              Clear dates
            </button>
          )}
        </div>
        {options.filterValue && (
          <button type="button" className="visualiq-clear-filter" onClick={() => updateOption('filterValue', '')}>Clear filter</button>
        )}
      </section>

      {/*
        What the range actually did. The server reports how many rows it excluded,
        and that number is the only thing that tells a reader whether their filter
        matched anything — an empty chart with no explanation is indistinguishable
        from a broken one.
      */}
      {selected.dateRangeApplied && (
        <p className="visualiq-range-note" role="status">
          Date range applied on <strong>{selected.dateColumn}</strong>
          {selected.startDate ? ` from ${selected.startDate}` : ''}
          {selected.endDate ? ` to ${selected.endDate}` : ''}
          {' · '}{(selected.dateRangeExcludedCount || 0).toLocaleString()} rows outside the range excluded.
        </p>
      )}

      {error && <p className="visualiq-inline-error" role="alert">{error}</p>}
      {data.filters.value && (
        <div className="visualiq-active-filter">
          Filtered to <strong>{data.filters.category}: {data.filters.value}</strong>
          <button type="button" onClick={() => updateOption('filterValue', '')}>Clear</button>
        </div>
      )}

      {data.scope && (
        <section className={`visualiq-scope-banner${data.scope.filtered ? ' filtered' : ''}`} aria-label="Statistics scope">
          <div>
            <span className="eyebrow">{data.scope.filtered ? 'FILTERED VIEW' : 'COMPLETE DATASET'}</span>
            <strong>{data.scope.filteredRows.toLocaleString()} of {data.scope.totalRows.toLocaleString()} rows included</strong>
            <p>{data.scope.filterSummary?.length
              ? data.scope.filterSummary.join(' · ')
              : 'All stored rows are included in these statistics.'}</p>
          </div>
          {data.scope.filtered && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setFilters(createEmptyFilterSpec());
                updateOption('filterValue', '');
                updateOption('startDate', '');
                updateOption('endDate', '');
              }}
            >
              Clear filters
            </button>
          )}
        </section>
      )}

      {data.statistics && (
        <section className="profile-section visualiq-stat-compare">
          <div className="profile-section-heading">
            <div><div className="eyebrow">SCOPE COMPARISON</div><h2>Filtered vs complete statistics</h2></div>
            <span>{data.statistics.filtered.metricName || 'No metric'}</span>
          </div>
          <div className="report-table-scroll">
            <table className="report-table">
              <thead><tr><th>Measure</th><th>Filtered view</th><th>Complete dataset</th></tr></thead>
              <tbody>
                <tr><th scope="row">Rows</th><td>{formatNumber(data.statistics.filtered.rowCount)}</td><td>{formatNumber(data.statistics.complete.rowCount)}</td></tr>
                <tr><th scope="row">Total</th><td>{formatNumber(data.statistics.filtered.total)}</td><td>{formatNumber(data.statistics.complete.total)}</td></tr>
                <tr><th scope="row">Average</th><td>{formatNumber(data.statistics.filtered.average)}</td><td>{formatNumber(data.statistics.complete.average)}</td></tr>
                <tr><th scope="row">Minimum</th><td>{formatNumber(data.statistics.filtered.minimum)}</td><td>{formatNumber(data.statistics.complete.minimum)}</td></tr>
                <tr><th scope="row">Maximum</th><td>{formatNumber(data.statistics.filtered.maximum)}</td><td>{formatNumber(data.statistics.complete.maximum)}</td></tr>
                <tr><th scope="row">Valid metric values</th><td>{formatNumber(data.statistics.filtered.validMetricValues)}</td><td>{formatNumber(data.statistics.complete.validMetricValues)}</td></tr>
              </tbody>
            </table>
          </div>
          <p className="report-method-note">Filtered statistics are calculated from the rows matching the active filters. Complete-dataset statistics come from the saved profile and do not change with filters.</p>
        </section>
      )}

      

      <section className="visualiq-chart-grid">
        <article className="profile-section visualiq-chart-card">
          <div className="profile-section-heading">
            <div><div className="eyebrow">CATEGORY DISTRIBUTION</div><h2>{data.categoryBreakdownTitle || 'Record count by category'}</h2></div>
            <span>Top 10 groups</span>
          </div>
          {data.categoryBreakdown.length ? (
            <div className="visualiq-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.categoryBreakdown} margin={{ top: 14, right: 12, left: 0, bottom: 36 }}>
                  <CartesianGrid stroke={chartChrome.grid} vertical={false} />
                  <XAxis dataKey="value" tick={{ fill: chartChrome.axisTick, fontSize: 10 }} axisLine={{ stroke: chartChrome.axisLine }} tickLine={false} interval={0} angle={-20} textAnchor="end" />
                  <YAxis allowDecimals={false} tick={{ fill: chartChrome.axisTickMuted, fontSize: 9 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip valueName="Records" />} cursor={{ fill: chartChrome.cursor }} />
                  {/*
                    One colour, not ten. The x-axis already names every category, so
                    painting each bar a different hue encoded nothing the reader
                    could not already read from the label — it was decoration that
                    made ten unrelated bars look like ten unrelated series.
                    Cyan is the palette's analytical colour.
                  */}
                  <Bar dataKey="count" name="Records" fill={chartChrome.series} radius={[4, 4, 0, 0]} maxBarSize={54} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <ChartEmpty>{data.emptyStates.category || 'No category values are available for this dataset.'}</ChartEmpty>}
        </article>

        <article className="profile-section visualiq-chart-card">
          <div className="profile-section-heading">
            <div><div className="eyebrow">TIME TREND</div><h2>{data.timeTrendTitle || 'Metric over time'}</h2></div>
            <span>{selected.period}</span>
          </div>
          {data.timeTrend.length ? (
            <div className="visualiq-chart">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.timeTrend} margin={{ top: 14, right: 18, left: 0, bottom: 8 }}>
                  <CartesianGrid stroke={chartChrome.grid} vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: chartChrome.axisTick, fontSize: 9 }} axisLine={{ stroke: chartChrome.axisLine }} tickLine={false} />
                  <YAxis tick={{ fill: chartChrome.axisTickMuted, fontSize: 9 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip valueName="Total" />} />
                  <Line type="monotone" dataKey="sum" name="Total" stroke={chartChrome.series} strokeWidth={2} dot={{ r: 3, fill: chartChrome.series, stroke: chartChrome.dotHalo }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : <ChartEmpty>{data.emptyStates.timeTrend || 'No valid date and metric values are available for a trend.'}</ChartEmpty>}
        </article>

        <article className="profile-section visualiq-chart-card">
          <div className="profile-section-heading">
            <div><div className="eyebrow">CATEGORY SHARE</div><h2>Records by category</h2></div>
            <span>Top groups</span>
          </div>
          {data.categoryBreakdown.length ? (
            <div className="visualiq-chart-with-legend">
              <div className="visualiq-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip content={<ChartTooltip valueName="Records" />} />
                    <Pie data={data.categoryBreakdown} dataKey="count" nameKey="value" innerRadius="42%" outerRadius="76%" paddingAngle={2}>
                      {/*
                        The legend row dims the segments it is not about, rather than
                        enlarging the one it is. Enlarging changes the geometry the
                        reader is comparing; dimming leaves every angle intact.
                      */}
                      {data.categoryBreakdown.map((item, index) => {
                        const dimmed = highlightedSegment !== null && highlightedSegment !== index;
                        return (
                          <Cell
                            key={item.value}
                            fill={chartColors[index % chartColors.length]}
                            fillOpacity={dimmed ? 0.3 : 1}
                          />
                        );
                      })}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ChartLegend
                items={data.categoryBreakdown}
                highlightedIndex={highlightedSegment}
                pinnedIndex={pinnedSegment}
                onPin={setPinnedSegment}
                onHover={setHoveredSegment}
              />
            </div>
          ) : <ChartEmpty>No category values are available for a proportional chart.</ChartEmpty>}
        </article>

        <article className="profile-section visualiq-chart-card">
          <div className="profile-section-heading">
            <div><div className="eyebrow">NUMERIC DISTRIBUTION</div><h2>{selected.metric || 'No numeric metric selected'}</h2></div>
            <span>Histogram</span>
          </div>
          {data.metricDistribution?.length ? (
            <div className="visualiq-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.metricDistribution} margin={{ top: 14, right: 12, left: 0, bottom: 8 }}>
                  <CartesianGrid stroke={chartChrome.grid} vertical={false} />
                  <XAxis dataKey="from" tickFormatter={formatNumber} tick={{ fill: chartChrome.axisTick, fontSize: 9 }} axisLine={{ stroke: chartChrome.axisLine }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: chartChrome.axisTickMuted, fontSize: 9 }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Bar dataKey="count" name="Values" fill={chartChrome.series} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <ChartEmpty>No valid numeric distribution is available for this dataset.</ChartEmpty>}
        </article>

        <article className="profile-section visualiq-chart-card">
          <div className="profile-section-heading">
            <div><div className="eyebrow">CATEGORY COMPARISON</div><h2>{data.categoryMetricBreakdownTitle || 'Metric by category'}</h2></div>
            <span>Sum</span>
          </div>
          {data.categoryMetricBreakdown?.length ? (
            <div className="visualiq-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.categoryMetricBreakdown.filter((item) => item.sum !== null)} margin={{ top: 14, right: 12, left: 0, bottom: 36 }}>
                  <CartesianGrid stroke={chartChrome.grid} vertical={false} />
                  <XAxis dataKey="value" tick={{ fill: chartChrome.axisTick, fontSize: 10 }} axisLine={{ stroke: chartChrome.axisLine }} tickLine={false} interval={0} angle={-20} textAnchor="end" />
                  <YAxis tick={{ fill: chartChrome.axisTickMuted, fontSize: 9 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip valueName={selected.metric || 'Total'} />} />
                  <Bar dataKey="sum" name={selected.metric || 'Total'} fill={chartChrome.series} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <ChartEmpty>Select a numeric metric and category to compare totals.</ChartEmpty>}
        </article>

        <article className="profile-section visualiq-chart-card">
          <div className="profile-section-heading">
            <div><div className="eyebrow">NUMERIC RELATIONSHIP</div><h2>{data.scatterComparison ? `${data.scatterComparison.xName} vs ${data.scatterComparison.yName}` : 'Scatter comparison'}</h2></div>
            <span>{data.scatterComparison?.pointsSampled ? 'Sampled points' : 'Paired values'}</span>
          </div>
          {data.scatterComparison?.points.length ? (
            <div className="visualiq-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 14, right: 18, left: 0, bottom: 8 }}>
                  <CartesianGrid stroke={chartChrome.grid} />
                  <XAxis type="number" dataKey="x" name={data.scatterComparison.xName} tick={{ fill: chartChrome.axisTick, fontSize: 9 }} />
                  <YAxis type="number" dataKey="y" name={data.scatterComparison.yName} tick={{ fill: chartChrome.axisTickMuted, fontSize: 9 }} />
                  <Tooltip content={<ScatterTooltip xName={data.scatterComparison.xName} yName={data.scatterComparison.yName} />} />
                  <Scatter data={data.scatterComparison.points} fill={chartChrome.series} />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          ) : <ChartEmpty>A scatter plot requires two numeric columns with paired values.</ChartEmpty>}
        </article>
      </section>

      <section className="visualiq-record-search" aria-label="Dataset record search">
        <div className="visualiq-record-search-heading">
          <div><div className="eyebrow">DATASET RECORDS</div><h2>Search dataset records</h2></div>
          {recordSearch && <span>{recordPagination.total?.toLocaleString() || 0} match(es)</span>}
        </div>
        <div className="visualiq-record-search-row" role="search">
          <input
            type="search"
            value={recordSearch}
            onChange={(event) => {
              selectionRequestId.current += 1;
              setRecordSearch(event.target.value);
              setRecordPage(1);
              setSelectedRecord(null);
              setSelectionLoading(false);
            }}
            placeholder="Search here..."
            maxLength={300}
            aria-label="Search dataset records"
          />
          {recordSearch && (
            <button type="button" className="secondary-button" onClick={() => {
              selectionRequestId.current += 1;
              setRecordSearch('');
              setSelectedRecord(null);
              setSelectionLoading(false);
              setRecordPage(1);
            }}>
              Clear search
            </button>
          )}
        </div>
        {recordLoading && <p className="visualiq-record-status" role="status">Searching records…</p>}
        {selectionLoading && <p className="visualiq-record-status" role="status">Loading selected record…</p>}
        {recordError && <p className="visualiq-inline-error" role="alert">{recordError}</p>}
        {recordSearch && !recordLoading && recordResults.length === 0 && (
          <div className="visualiq-record-empty">No records match "{recordSearch}".</div>
        )}
        {recordResults.length > 0 && (
          <div className="visualiq-record-results">
            {recordResults.filter((result) => result.datasetId === datasetId).map((result) => (
              <button
                type="button"
                className={`visualiq-record-result${activeSelectedRecord?.id === result.id ? ' selected' : ''}`}
                key={result.id}
                onClick={() => selectRecord(result)}
              >
                <span><small>Record</small><strong>Row {result.rowIndex + 1}</strong></span>
                {(data.dataset.columns || Object.keys(result.rowData || {})).map((column) => (
                  <span key={column}><small>{column}</small><strong>{result.rowData?.[column] === null || result.rowData?.[column] === undefined || result.rowData?.[column] === '' ? 'Unavailable' : String(result.rowData?.[column])}</strong></span>
                ))}
              </button>
            ))}
          </div>
        )}
        {activeSelectedRecord && (
          <article className="visualiq-individual-profile" aria-label="Selected record profile">
            <div className="visualiq-individual-heading">
              <div><div className="eyebrow">SELECTED RECORD · ROW {activeSelectedRecord.rowIndex + 1}</div><h3>Record profile</h3></div>
              <div className="visualiq-individual-actions">
                <button type="button" className="secondary-button" disabled={!activeSelectedRecord || selectionLoading} onClick={exportSelectedRecord}>Export CSV</button>
                <button type="button" className="secondary-button" disabled={!activeSelectedRecord || selectionLoading} onClick={printSelectedRecord}>Print / PDF</button>
              </div>
            </div>
            <div className="visualiq-individual-fields">
              {(data.dataset.columns || Object.keys(activeSelectedRecord.rowData || {})).map((column) => (
                <div key={column}><small>{readableFieldLabel(column)}</small><strong>{activeSelectedRecord.rowData?.[column] === null || activeSelectedRecord.rowData?.[column] === undefined || activeSelectedRecord.rowData?.[column] === '' ? 'Unavailable' : String(activeSelectedRecord.rowData?.[column])}</strong></div>
              ))}
            </div>
          </article>
        )}
      </section>
    </div>
  );
}
