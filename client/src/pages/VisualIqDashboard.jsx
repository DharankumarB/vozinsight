import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts';
import api from '../services/api.js';

const chartColors = ['#d6bd67', '#a88dc2', '#8eaa78', '#d28f73', '#7ca8b5', '#bc9ba9', '#c4a765', '#8795bb', '#a0a0a0', '#756e7e'];
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

function formatNumber(value) {
  return value === null || value === undefined ? '—' : numberFormat.format(value);
}

function SelectControl({ label, value, options, onChange, noneLabel }) {
  return (
    <label className="visualiq-control">
      <span>{label}</span>
      <select value={value || 'none'} onChange={(event) => onChange(event.target.value)}>
        <option value="none">{noneLabel}</option>
        {options.map((option) => <option value={option} key={option}>{option}</option>)}
      </select>
    </label>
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

export default function VisualIqDashboard() {
  const { datasetId } = useParams();
  const [dashboard, setDashboard] = useState(null);
  const [options, setOptions] = useState({ metric: '', category: '', dateColumn: '', period: 'month', filterValue: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);

  const fetchDashboard = useCallback(async (signal) => {
    const params = {};
    ['metric', 'category', 'dateColumn', 'period', 'filterValue'].forEach((key) => {
      if (options[key]) params[key] = options[key];
    });
    const response = await api.get(`/datasets/${datasetId}/dashboard`, { params, signal, timeout: 60000 });
    return response.data.data;
  }, [datasetId, options]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetchDashboard(controller.signal)
      .then(setDashboard)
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
    }));
  }

  const data = dashboard;
  const selected = data?.selectedColumns || {};
  const kpis = data?.kpis || {};
  const effectiveMetric = options.metric || selected.metric || 'none';
  const effectiveCategory = options.category || selected.category || 'none';
  const effectiveDate = options.dateColumn || selected.dateColumn || 'none';
  const effectivePeriod = options.period || selected.period || 'month';

  if (loading) {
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

  if (!data) return null;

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
          <button className="secondary-button" type="button" disabled={loading} onClick={() => setRefreshVersion((value) => value + 1)}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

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
        {options.filterValue && (
          <button type="button" className="visualiq-clear-filter" onClick={() => updateOption('filterValue', '')}>Clear filter</button>
        )}
      </section>

      {error && <p className="visualiq-inline-error" role="alert">{error}</p>}
      {data.filters.value && (
        <div className="visualiq-active-filter">
          Filtered to <strong>{data.filters.category}: {data.filters.value}</strong>
          <button type="button" onClick={() => updateOption('filterValue', '')}>Clear</button>
        </div>
      )}

      <section className="visualiq-kpis" aria-label="Dataset KPIs">
        <article className="visualiq-kpi"><span>Total · {kpis.metricName || 'No metric'}</span><strong>{formatNumber(kpis.total)}</strong><small>{kpis.metricValueCount?.toLocaleString() || 0} valid metric values</small></article>
        <article className="visualiq-kpi"><span>Record count</span><strong>{kpis.recordCount.toLocaleString()}</strong><small>of {kpis.totalDatasetRows.toLocaleString()} dataset rows</small></article>
        <article className="visualiq-kpi"><span>Average · {kpis.metricName || 'No metric'}</span><strong>{formatNumber(kpis.average)}</strong><small>{kpis.metricValueCount?.toLocaleString() || 0} valid metric values</small></article>
        <article className="visualiq-kpi"><span>Top category</span><strong className="visualiq-kpi-category">{kpis.topCategory?.value ?? '—'}</strong><small>{kpis.topCategory ? `${kpis.topCategory.count.toLocaleString()} records · ${selected.category}` : 'No category values'}</small></article>
      </section>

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
                  <CartesianGrid stroke="#302b35" vertical={false} />
                  <XAxis dataKey="value" tick={{ fill: '#aaa3af', fontSize: 10 }} axisLine={{ stroke: '#49414e' }} tickLine={false} interval={0} angle={-20} textAnchor="end" />
                  <YAxis allowDecimals={false} tick={{ fill: '#938c99', fontSize: 9 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip valueName="Records" />} cursor={{ fill: '#ffffff08' }} />
                  <Bar dataKey="count" name="Records" radius={[4, 4, 0, 0]} maxBarSize={54}>
                    {data.categoryBreakdown.map((item, index) => <Cell key={item.value} fill={chartColors[index % chartColors.length]} />)}
                  </Bar>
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
                  <CartesianGrid stroke="#302b35" vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: '#aaa3af', fontSize: 9 }} axisLine={{ stroke: '#49414e' }} tickLine={false} />
                  <YAxis tick={{ fill: '#938c99', fontSize: 9 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip valueName="Total" />} />
                  <Line type="monotone" dataKey="sum" name="Total" stroke="#d6bd67" strokeWidth={2} dot={{ r: 3, fill: '#d6bd67', stroke: '#17151b' }} activeDot={{ r: 5 }} />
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
            <div className="visualiq-chart">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Tooltip />
                  <Pie data={data.categoryBreakdown} dataKey="count" nameKey="value" innerRadius="42%" outerRadius="76%" paddingAngle={2}>
                    {data.categoryBreakdown.map((item, index) => <Cell key={item.value} fill={chartColors[index % chartColors.length]} />)}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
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
                  <CartesianGrid stroke="#302b35" vertical={false} />
                  <XAxis dataKey="from" tickFormatter={formatNumber} tick={{ fill: '#aaa3af', fontSize: 9 }} axisLine={{ stroke: '#49414e' }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: '#938c99', fontSize: 9 }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Bar dataKey="count" name="Values" fill="#a88dc2" radius={[4, 4, 0, 0]} />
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
                  <CartesianGrid stroke="#302b35" vertical={false} />
                  <XAxis dataKey="value" tick={{ fill: '#aaa3af', fontSize: 10 }} axisLine={{ stroke: '#49414e' }} tickLine={false} interval={0} angle={-20} textAnchor="end" />
                  <YAxis tick={{ fill: '#938c99', fontSize: 9 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip valueName={selected.metric || 'Total'} />} />
                  <Bar dataKey="sum" name={selected.metric || 'Total'} fill="#d6bd67" radius={[4, 4, 0, 0]} />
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
                  <CartesianGrid stroke="#302b35" />
                  <XAxis type="number" dataKey="x" name={data.scatterComparison.xName} tick={{ fill: '#aaa3af', fontSize: 9 }} />
                  <YAxis type="number" dataKey="y" name={data.scatterComparison.yName} tick={{ fill: '#938c99', fontSize: 9 }} />
                  <Tooltip content={<ScatterTooltip xName={data.scatterComparison.xName} yName={data.scatterComparison.yName} />} />
                  <Scatter data={data.scatterComparison.points} fill="#7ca8b5" />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          ) : <ChartEmpty>A scatter plot requires two numeric columns with paired values.</ChartEmpty>}
        </article>
      </section>
    </div>
  );
}
