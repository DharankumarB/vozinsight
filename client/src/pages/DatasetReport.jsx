import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import api from '../services/api.js';
import { downloadAnalysisCsv, downloadAnalysisWorkbook, downloadDatasetCsv } from '../services/datasetExport.js';
import { fetchDatasetColumns } from '../services/filterApi.js';
import { createEmptyFilterSpec, filtersToQuery, isFilterSpecActive } from '../components/filterEngine.js';
import FilterBar from '../components/FilterBar.jsx';
import ExportMenu from '../components/ExportMenu.jsx';

const TREND_PREVIEW_LIMIT = 20;

function formatNumber(value, maximumFractionDigits = 2) {
  return value === null || value === undefined
    ? 'Unavailable'
    : Number(value).toLocaleString(undefined, { maximumFractionDigits });
}

function buildInsightQuestions(dashboard) {
  const metric = dashboard.selectedColumns.metric;
  if (!metric) return [];

  const questions = [
    `What is the total ${metric}?`,
    `What is the average ${metric}?`,
  ];
  const category = dashboard.selectedColumns.category;
  if (category) {
    questions.push(
      `Which ${category} has the highest ${metric}?`,
      `Which ${category} has the lowest ${metric}?`,
    );
  }
  return questions;
}

function buildQualityFollowUps(profile) {
  const followUps = [];
  for (const column of profile.columns || []) {
    if (column.missingCount > 0) {
      followUps.push({
        title: `Review missing values in ${column.name}`,
        detail: `${column.missingCount} of ${profile.summary.totalRows} rows (${column.missingPercentage}%) are missing a value. Decide how to handle these values for analyses that require complete observations.`,
        column: column.name,
      });
    }
    if (column.invalidValueCount > 0) {
      followUps.push({
        title: `Review inconsistent values in ${column.name}`,
        detail: `${column.invalidValueCount} values differ from the predominant inferred type (${column.type}); compare them with the intended format. No external schema was supplied.`,
        column: column.name,
      });
    }
    if (column.numericStatistics?.outlierCount > 0) {
      followUps.push({
        title: `Review potential outliers in ${column.name}`,
        detail: `${column.numericStatistics.outlierCount} values fall outside the 1.5×IQR bounds; review them in context before treating them as errors.`,
        column: column.name,
      });
    }
  }
  if (profile.summary.duplicateRowCount > 0) {
    followUps.push({
      title: 'Review duplicate records',
      detail: `${profile.summary.duplicateRowCount} rows repeat a previous complete record. Confirm repeated records are unexpected before removing any.`,
      column: 'Dataset',
    });
  }
  return followUps;
}

function ScoreBreakdown({ profile }) {
  const { summary, scoreBreakdown } = profile;
  const rows = [
    { key: 'missing', label: 'Missing cells', numerator: summary.totalMissingCells, denominator: summary.totalCells },
    { key: 'duplicates', label: 'Duplicate rows', numerator: summary.duplicateRowCount, denominator: summary.totalRows },
    { key: 'mixedTypes', label: 'Mixed-type columns', numerator: summary.mixedTypeColumnCount, denominator: summary.totalColumns },
  ];

  return (
    <div className="report-table-scroll">
      <table className="report-table report-score-table">
        <thead><tr><th>Quality factor</th><th>Observed</th><th>Weight</th><th>Penalty</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              <td>{row.numerator.toLocaleString()} / {row.denominator.toLocaleString()}</td>
              <td>{scoreBreakdown.weights[row.key]} points</td>
              <td>{formatNumber(scoreBreakdown.penalties[row.key])} points</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InsightResult({ result }) {
  if (result === null || result === undefined) return <p className="report-muted">No valid values were available.</p>;
  if (!Array.isArray(result)) return <strong className="report-insight-number">{formatNumber(result, 6)}</strong>;
  if (result.length === 0) return <p className="report-muted">No comparable values were found.</p>;
  return (
    <ul className="report-insight-results">
      {result.map((item, index) => (
        <li key={`${item.category ?? item.period ?? 'result'}-${index}`}>
          <span>{item.category ?? item.period ?? `Result ${index + 1}`}</span>
          {item.total !== undefined && <strong>{formatNumber(item.total, 6)}</strong>}
        </li>
      ))}
    </ul>
  );
}

function ReportSkeleton() {
  return (
    <div className="report-feedback" role="status" aria-label="Loading dataset report">
      <div className="report-skeleton-line" />
      <div className="report-skeleton-grid"><i /><i /><i /><i /></div>
      <div className="report-skeleton-block" />
      <span>Preparing report from saved dataset analytics…</span>
    </div>
  );
}

export default function DatasetReport() {
  const { datasetId } = useParams();
  const [searchParams] = useSearchParams();
  const sheetId = searchParams.get('sheetId') || null;
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [retryVersion, setRetryVersion] = useState(0);
  const [dateDraft, setDateDraft] = useState({ startDate: '', endDate: '', dateColumn: '' });
  const [dateFilter, setDateFilter] = useState(null);
  const [columns, setColumns] = useState([]);
  const [columnsError, setColumnsError] = useState('');
  const [filters, setFilters] = useState(createEmptyFilterSpec());

  const effectiveFilters = dateFilter
    ? {
        logic: 'and',
        conditions: [
          ...(filters?.conditions || []),
          {
            column: dateFilter.dateColumn,
            operator: 'between',
            value: dateFilter.startDate || '0001-01-01',
            value2: dateFilter.endDate || '9999-12-31',
          },
        ],
      }
    : filters;

  const loadReport = useCallback(async (signal) => {
    const dashboardParams = dateFilter ? {
      ...(dateFilter.startDate ? { startDate: dateFilter.startDate } : {}),
      ...(dateFilter.endDate ? { endDate: dateFilter.endDate } : {}),
      ...(dateFilter.dateColumn ? { dateColumn: dateFilter.dateColumn } : {}),
    } : {};
    const serializedFilters = filtersToQuery(filters);
    if (serializedFilters) dashboardParams.filters = serializedFilters;
    if (sheetId) dashboardParams.sheetId = sheetId;
    const [datasetResponse, profileResponse, dashboardResponse] = await Promise.all([
      api.get(`/datasets/${datasetId}`, { signal }),
      api.get(`/datasets/${datasetId}/profile`, { signal }),
      api.get(`/datasets/${datasetId}/dashboard`, { signal, timeout: 60000, params: dashboardParams }),
    ]);
    const dataset = datasetResponse.data.dataset;
    const profile = profileResponse.data.profile;
    const dashboard = dashboardResponse.data.data;
    const questions = buildInsightQuestions(dashboard);
    const insights = await Promise.all(questions.map(async (question) => {
      const { data } = await api.post(`/datasets/${datasetId}/ask`, {
        question,
        ...(isFilterSpecActive(effectiveFilters) ? { filters: effectiveFilters } : {}),
        ...(sheetId ? { sheetId } : {}),
      }, { signal, timeout: 60000 });
      return data.data;
    }));

    return {
      dataset,
      profile,
      dashboard,
      insights,
      generatedAt: new Date().toISOString(),
    };
  }, [datasetId, sheetId, dateFilter, filters]);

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
    const controller = new AbortController();
    setLoading(true);
    setError('');
    loadReport(controller.signal)
      .then(setReport)
      .catch((requestError) => {
        if (requestError.name !== 'CanceledError' && requestError.code !== 'ERR_CANCELED') {
          setError(requestError.response?.data?.message || 'Could not generate this report.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadReport, retryVersion]);

  async function handleExport() {
    setExporting(true);
    setExportError('');
    try {
      await downloadDatasetCsv(datasetId);
    } catch (requestError) {
      setExportError(requestError.response?.data?.message || 'Could not export this dataset.');
    } finally {
      setExporting(false);
    }
  }

  async function handleFilteredExport() {
    if (!dateFilter) return;
    setExporting(true);
    setExportError('');
    try {
      await downloadDatasetCsv(datasetId, dateFilter);
    } catch (requestError) {
      setExportError(requestError.response?.data?.message || 'Could not export the selected date range.');
    } finally {
      setExporting(false);
    }
  }

  async function handleWorkbookExport() {
    setExporting(true);
    setExportError('');
    try {
      await downloadAnalysisWorkbook(datasetId, report.dashboard, effectiveFilters, sheetId);
    } catch (requestError) {
      setExportError(requestError.response?.data?.message || 'Could not generate the Excel report.');
    } finally {
      setExporting(false);
    }
  }

  function applyDateFilter(event) {
    event.preventDefault();
    if (dateDraft.startDate && dateDraft.endDate && dateDraft.startDate > dateDraft.endDate) {
      setExportError('Start date must be on or before end date.');
      return;
    }
    if ((dateDraft.startDate || dateDraft.endDate) && !dateDraft.dateColumn) {
      setExportError('Choose a date column before applying a date range.');
      return;
    }
    setExportError('');
    setDateFilter(dateDraft.startDate || dateDraft.endDate ? { ...dateDraft } : null);
  }

  if (loading) return <ReportSkeleton />;
  if (error || !report) {
    return (
      <section className="report-feedback report-error" role="alert">
        <h1>Report unavailable</h1>
        <p>{error || 'No report data was returned.'}</p>
        <button type="button" className="secondary-button" onClick={() => setRetryVersion((value) => value + 1)}>Retry report</button>
        <Link className="back-link" to="/">Back to datasets</Link>
      </section>
    );
  }

  const { dataset, profile, dashboard, insights, generatedAt } = report;
  const summary = profile.summary;
  const qualityFollowUps = buildQualityFollowUps(profile);
  const score = profile.healthScore;
  const chartMaximum = Math.max(1, ...dashboard.categoryBreakdown.map((item) => item.count));
  const trendPreview = dashboard.timeTrend.slice(0, TREND_PREVIEW_LIMIT);
  const numericColumns = profile.columns.filter((column) => column.type === 'number' && !column.isIdentifier);
  const histogramColumn = numericColumns.find((column) => Array.isArray(column.numericStatistics?.distribution));
  const histogramMaximum = histogramColumn
    ? Math.max(1, ...histogramColumn.numericStatistics.distribution.map((item) => item.count))
    : 1;

  return (
    <div className="report-page">
      <div className="report-actions no-print">
        <Link className="back-link" to={`/datasets/${datasetId}`}>← Dataset overview</Link>
        <div>
          <button type="button" className="secondary-button" onClick={handleExport} disabled={exporting}>
            {exporting ? 'Preparing CSV…' : 'Download original dataset CSV'}
          </button>
          {dateFilter && (
            <button type="button" className="secondary-button" onClick={handleFilteredExport} disabled={exporting}>
              {exporting ? 'Preparing CSV…' : 'Download filtered data CSV'}
            </button>
          )}
          <ExportMenu
            datasetId={datasetId}
            filters={effectiveFilters}
            sort={[]}
            columns={dataset.columns || []}
            sheetId={sheetId}
          />
          <button type="button" className="secondary-button" onClick={() => downloadAnalysisCsv(report)}>Download processed analysis CSV</button>
          <button type="button" className="secondary-button" onClick={handleWorkbookExport} disabled={exporting}>{exporting ? 'Preparing report…' : 'Download Excel report'}</button>
          <button type="button" className="primary-button report-print-button" onClick={() => window.print()}>Print / Save as PDF</button>
        </div>
      </div>
      {exportError && <p className="report-export-error no-print" role="alert">{exportError}</p>}

      <FilterBar
        columns={columns}
        filters={filters}
        onChange={(next) => setFilters(next)}
        onClear={() => setFilters(createEmptyFilterSpec())}
      />
      {columnsError && <p className="report-export-error" role="alert">{columnsError}</p>}

      <form className="report-date-controls report-card no-print" onSubmit={applyDateFilter}>
        <div>
          <div className="eyebrow">REPORTING PERIOD</div>
          <p>Filter dashboard analytics by a date column from the dataset.</p>
        </div>
        <label><span>Date column</span>
          <select value={dateDraft.dateColumn} onChange={(event) => setDateDraft((draft) => ({ ...draft, dateColumn: event.target.value }))}>
            <option value="">Select a date column</option>
            {(report?.dashboard.selectedColumns.dateOptions || []).map((column) => <option key={column} value={column}>{column}</option>)}
          </select>
        </label>
        <label><span>Start date</span><input type="date" value={dateDraft.startDate} onChange={(event) => setDateDraft((draft) => ({ ...draft, startDate: event.target.value }))} /></label>
        <label><span>End date</span><input type="date" value={dateDraft.endDate} onChange={(event) => setDateDraft((draft) => ({ ...draft, endDate: event.target.value }))} /></label>
        <button className="secondary-button" type="submit" disabled={!report?.dashboard.selectedColumns.dateOptions?.length}>Apply dates</button>
        {report && !report.dashboard.selectedColumns.dateOptions?.length && <span className="report-muted">No suitable date column is available for filtering.</span>}
      </form>

      <header className="report-cover report-card">
        <div className="report-brand-row">
          <img className="report-brand-logo" src="/vozinsight-logo.png" alt="VOZINSIGHT" />
          <span className="report-company"><img src="/vozlook-studios-logo.png" alt="" />A VozLook Studios Product</span>
        </div>
        <div className="eyebrow report-eyebrow">DATA INTELLIGENCE REPORT</div>
        <h1>{dataset.name}</h1>
        <p className="report-source-name">Source file: {dataset.originalFileName}</p>
        <div className="report-date-row">
          <span>Generated <strong>{new Date(generatedAt).toLocaleString()}</strong></span>
          <span>Dataset created <strong>{new Date(dataset.createdAt).toLocaleString()}</strong></span>
        </div>
      <p className="report-tagline">Imagine. Design. Build. Impact.</p>
      </header>

      {dataset.rowCount === 0 && (
        <div className="report-empty-data" role="status">
          This dataset contains no records. Row-based analytics are unavailable; the report shows its saved profile and metadata only.
        </div>
      )}

      <section className="report-section">
        <div className="report-section-title"><div className="eyebrow">01 · DATASET OVERVIEW</div><h2>At a glance</h2></div>
        <div className="report-overview-grid">
          <article className="report-stat"><span>Total records</span><strong>{summary.totalRows.toLocaleString()}</strong></article>
          <article className="report-stat"><span>Total columns</span><strong>{summary.totalColumns.toLocaleString()}</strong></article>
          <article className="report-stat"><span>Data Health Score</span><strong>{formatNumber(score)}<small> / 100</small></strong></article>
          <article className="report-stat"><span>Created</span><strong className="report-stat-date">{new Date(dataset.createdAt).toLocaleDateString()}</strong></article>
        </div>
      </section>

      <section className="report-section report-quality-section">
        <div className="report-section-title"><div className="eyebrow">02 · DATA QUALITY</div><h2>Health and quality findings</h2></div>
        <p className="report-method-note">Profile and data quality metrics describe the complete uploaded dataset.</p>
        <div className="report-quality-grid">
          <div className="report-health-card">
            <span>DATA HEALTH SCORE</span>
            <strong>{formatNumber(score)}<small> / 100</small></strong>
            <p>{summary.totalMissingCells.toLocaleString()} missing cells · {formatNumber(summary.overallMissingPercentage)}% of {summary.totalCells.toLocaleString()} cells</p>
          </div>
          <div className="report-quality-facts">
            <div><span>Duplicate rows</span><strong>{summary.duplicateRowCount.toLocaleString()}</strong></div>
            <div><span>Mixed-type columns</span><strong>{summary.mixedTypeColumnCount.toLocaleString()}</strong></div>
            <div><span>Type-inconsistent values</span><strong>{(summary.totalInvalidValues || 0).toLocaleString()}</strong></div>
            <div><span>Potential IQR outliers</span><strong>{(summary.totalOutlierValues || 0).toLocaleString()}</strong></div>
          </div>
        </div>
        <ScoreBreakdown profile={profile} />
        <div className="report-formula">
          <h3>Score methodology</h3>
          <p>Health score = 100 − missing penalty − duplicate penalty − mixed-type penalty, clamped to 0–100 and rounded to two decimals.</p>
          <p>Each penalty is its configured weight multiplied by the corresponding affected count divided by total cells, total rows, or total columns. A zero denominator contributes no penalty.</p>
        </div>
      </section>

      <section className="report-section">
        <div className="report-section-title"><div className="eyebrow">03 · VISUALIQ ANALYTICS</div><h2>Analytics summary</h2></div>
        <p className="report-method-note">Backend-calculated from actual stored rows. Metric: {dashboard.selectedColumns.metric || 'No eligible numeric metric'}.</p>
        {dashboard.scope?.filtered && (
          <div className="report-scope-banner">
            <strong>Filtered view: {dashboard.scope.filteredRows.toLocaleString()} of {dashboard.scope.totalRows.toLocaleString()} rows</strong>
            <span>{dashboard.scope.filterSummary?.join(' · ') || 'Date range applied'}</span>
          </div>
        )}
        {dashboard.selectedColumns.startDate || dashboard.selectedColumns.endDate ? <p className="report-method-note">Period: {dashboard.selectedColumns.startDate || 'Earliest available'} to {dashboard.selectedColumns.endDate || 'Latest available'} using {dashboard.selectedColumns.dateColumn}. Excluded {dashboard.selectedColumns.dateRangeExcludedCount.toLocaleString()} rows with missing or out-of-range dates.</p> : null}
        <div className="report-overview-grid report-analytics-grid">
          <article className="report-stat"><span>Total {dashboard.kpis.metricName || 'metric'}</span><strong>{formatNumber(dashboard.kpis.total)}</strong></article>
          <article className="report-stat"><span>Average {dashboard.kpis.metricName || 'metric'}</span><strong>{formatNumber(dashboard.kpis.average)}</strong></article>
          <article className="report-stat"><span>Records included</span><strong>{dashboard.kpis.recordCount.toLocaleString()}<small> / {dashboard.kpis.totalDatasetRows.toLocaleString()}</small></strong></article>
          <article className="report-stat"><span>Top category · {dashboard.selectedColumns.category || 'Unavailable'}</span><strong className="report-stat-category">{dashboard.kpis.topCategory?.value ?? 'Unavailable'}</strong></article>
        </div>

        <div className="report-analytics-grid-panels">
          <article className="report-subsection">
            <h3>Category breakdown · record count</h3>
            {dashboard.categoryBreakdown.length ? (
              <div className="report-bars">
                {dashboard.categoryBreakdown.map((item) => (
                  <div className="report-bar-row" key={item.value}>
                    <span title={item.value}>{item.value}</span>
                    <div className="report-bar-track"><i style={{ width: `${(item.count / chartMaximum) * 100}%` }} /></div>
                    <strong>{item.count.toLocaleString()}</strong>
                  </div>
                ))}
              </div>
            ) : <p className="report-muted">{dashboard.emptyStates.category || 'No category values are available.'}</p>}
          </article>
          <article className="report-subsection">
            <h3>Time trend · {dashboard.timeTrendTitle || 'unavailable'}</h3>
            {dashboard.timeTrend.length ? (
              <>
                <div className="report-table-scroll">
                  <table className="report-table">
                    <thead><tr><th>Period</th><th>Total</th></tr></thead>
                    <tbody>{trendPreview.map((item) => <tr key={item.period}><td>{item.period}</td><td>{formatNumber(item.sum, 6)}</td></tr>)}</tbody>
                  </table>
                </div>
                {dashboard.timeTrend.length > TREND_PREVIEW_LIMIT && (
                  <p className="report-muted">Showing the first {TREND_PREVIEW_LIMIT} of {dashboard.timeTrend.length.toLocaleString()} chronological periods.</p>
                )}
              </>
            ) : <p className="report-muted">{dashboard.emptyStates.timeTrend || 'No valid date and metric values are available.'}</p>}
          </article>
          {histogramColumn && (
            <article className="report-subsection">
              <h3>Numeric distribution · {histogramColumn.name}</h3>
              <p className="report-method-note">Histogram of {histogramColumn.numericStatistics.count.toLocaleString()} valid values.</p>
              <div className="report-bars" role="img" aria-label={`Histogram of ${histogramColumn.name}`}>
                {histogramColumn.numericStatistics.distribution.map((bin, index) => (
                  <div className="report-bar-row" key={`${bin.from}-${bin.to}-${index}`}>
                    <span title={`${formatNumber(bin.from, 6)} to ${formatNumber(bin.to, 6)}`}>{formatNumber(bin.from, 4)}–{formatNumber(bin.to, 4)}</span>
                    <div className="report-bar-track"><i style={{ width: `${(bin.count / histogramMaximum) * 100}%` }} /></div>
                    <strong>{bin.count.toLocaleString()}</strong>
                  </div>
                ))}
              </div>
            </article>
          )}
        </div>
      </section>

      <section className="report-section report-insights-section">
        <div className="report-section-title"><div className="eyebrow">04 · COLUMN ANALYSIS</div><h2>Statistical detail</h2></div>
        {numericColumns.length > 0 && (
          <div className="report-subsection">
            <h3>Numeric analysis</h3>
            <div className="report-table-scroll">
              <table className="report-table">
                <thead><tr><th>Column</th><th>Valid</th><th>Sum</th><th>Mean</th><th>Median</th><th>Min</th><th>Max</th><th>Std. dev.</th><th>IQR outliers</th></tr></thead>
                <tbody>
                  {numericColumns.map((column) => {
                    const stats = column.numericStatistics || {};
                    return <tr key={column.name}><th scope="row">{column.name}</th><td>{formatNumber(stats.count, 0)}</td><td>{formatNumber(stats.sum, 6)}</td><td>{formatNumber(stats.mean, 6)}</td><td>{formatNumber(stats.median, 6)}</td><td>{formatNumber(stats.minimum, 6)}</td><td>{formatNumber(stats.maximum, 6)}</td><td>{formatNumber(stats.standardDeviation, 6)}</td><td>{formatNumber(stats.outlierCount, 0)}</td></tr>;
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {profile.columns.some((column) => column.categoricalSummary) && (
          <div className="report-subsection">
            <h3>Categorical analysis</h3>
            <div className="report-table-scroll">
              <table className="report-table">
                <thead><tr><th>Column</th><th>Value</th><th>Count</th><th>Share</th></tr></thead>
                <tbody>
                  {profile.columns.flatMap((column) => (column.categoricalSummary?.frequencies
                    || column.categoricalSummary?.topValues || []).map((item) => (
                    <tr key={`${column.name}-${item.value}`}><td>{column.name}</td><td>{item.value}</td><td>{item.count.toLocaleString()}</td><td>{item.percentage === undefined ? 'Unavailable' : `${item.percentage}%`}</td></tr>
                  )))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {profile.columns.some((column) => column.dateStatistics) && (
          <div className="report-subsection">
            <h3>Date analysis</h3>
            <div className="report-table-scroll">
              <table className="report-table">
                <thead><tr><th>Column</th><th>Valid dates</th><th>Earliest</th><th>Latest</th><th>Daily periods</th><th>Weekly periods</th><th>Monthly periods</th></tr></thead>
                <tbody>
                  {profile.columns.filter((column) => column.dateStatistics).map((column) => (
                    <tr key={column.name}><th scope="row">{column.name}</th><td>{column.dateStatistics.validCount.toLocaleString()}</td><td>{column.dateStatistics.minimum?.slice(0, 10) || 'Unavailable'}</td><td>{column.dateStatistics.maximum?.slice(0, 10) || 'Unavailable'}</td><td>{column.dateStatistics.dailyTrend?.periods?.length ?? 'Unavailable'}</td><td>{column.dateStatistics.weeklyTrend?.periods?.length ?? 'Unavailable'}</td><td>{column.dateStatistics.monthlyTrend?.periods?.length ?? 'Unavailable'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <section className="report-section report-insights-section">
        <div className="report-section-title"><div className="eyebrow">05 · INSIGHTAI</div><h2>Key insights</h2></div>
        <p className="report-method-note">These answers are requested from the deterministic question engine. Active filters are applied to InsightAI rows before calculation; saved data-quality profiles describe the complete dataset.</p>
        {insights.length ? (
          <div className="report-insights">
            {insights.map((insight, index) => (
              <article className="report-insight-card" key={`${insight.question}-${index}`}>
                <div className="report-insight-question">{insight.question}</div>
                <p className="report-insight-answer">{insight.answer}</p>
                <p className="report-insight-method"><strong>Method:</strong> {insight.calculation.description}</p>
                <div className="report-insight-meta">
                  <span><strong>Columns:</strong> {insight.columnsUsed.join(', ')}</span>
                  <span><strong>Rows scanned:</strong> {insight.rowCount.toLocaleString()}</span>
                  <span><strong>Rows included:</strong> {insight.calculation.rowsIncluded.toLocaleString()}</span>
                </div>
                <InsightResult result={insight.result} />
              </article>
            ))}
          </div>
        ) : (
          <p className="report-muted">No supported deterministic key-insight questions can be formed from this dataset's profiled columns.</p>
        )}
        {profile.insights?.some((item) => item.type !== 'quality') && (
          <div className="report-insights">
            {profile.insights.filter((item) => item.type !== 'quality').map((item, index) => (
              <article className="report-insight-card" key={`${item.title}-${index}`}>
                <div className="report-insight-question">{item.title}</div>
                <p className="report-insight-answer">{item.detail}</p>
                {item.column && <p className="report-insight-meta"><strong>Column:</strong> {item.column}</p>}
                {item.columns?.length > 0 && <p className="report-insight-meta"><strong>Columns:</strong> {item.columns.join(', ')}</p>}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="report-section">
        <div className="report-section-title"><div className="eyebrow">06 · DATA QUALITY FOLLOW-UPS</div><h2>Actionable follow-ups</h2></div>
        {qualityFollowUps.length ? (
          <div className="report-insights">
            {qualityFollowUps.map((item, index) => (
              <article className="report-insight-card" key={`${item.title}-${index}`}>
                <div className="report-insight-question">{item.title}</div>
                <p className="report-insight-answer">{item.detail}</p>
                {item.column && <p className="report-insight-meta"><strong>Column:</strong> {item.column}</p>}
              </article>
            ))}
          </div>
        ) : <p className="report-muted">No automated data-quality follow-up was indicated by the measured checks.</p>}
      </section>

      <section className="report-section">
        <div className="report-section-title"><div className="eyebrow">07 · SCOPE & LIMITATIONS</div><h2>How to interpret this report</h2></div>
        <ul className="report-insight-results">
          <li><span>Column types are inferred from observed values; no external data dictionary or business validation rules were supplied.</span></li>
          <li><span>Type inconsistencies and IQR outliers are review flags, not proof that records are invalid.</span></li>
          <li><span>Numeric correlations are descriptive associations and do not establish causation.</span></li>
          <li><span>Date filters apply to VisualIQ metrics, trends, and filtered CSV/Excel row exports. Saved quality profiles and InsightAI answers use the full dataset.</span></li>
        </ul>
      </section>

      <footer className="report-footer">
        <span>VOZINSIGHT · Turn Data Into Decisions.</span>
        <span>© 2026 VozLook Studios. All rights reserved.</span>
      </footer>
    </div>
  );
}
