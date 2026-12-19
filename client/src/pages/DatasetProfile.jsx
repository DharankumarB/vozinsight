import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../services/api.js';
import { downloadDatasetCsv } from '../services/datasetExport.js';

function formatValue(value) {
  if (value === null || value === undefined) return 'Unavailable';
  if (typeof value === 'string') {
    const isoDate = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/.exec(value.trim());
    if (isoDate) {
      const year = Number(isoDate[1]);
      const month = Number(isoDate[2]);
      const day = Number(isoDate[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
      }
    }
  }
  return typeof value === 'number'
    ? value.toLocaleString(undefined, { maximumFractionDigits: 4 })
    : String(value);
}

function ScoreBreakdown({ scoreBreakdown, summary }) {
  const { penalties, weights } = scoreBreakdown;
  const items = [
    { key: 'missing', label: 'Missing values', numerator: 'totalMissingCells', denominator: 'totalCells' },
    { key: 'duplicates', label: 'Duplicate rows', numerator: 'duplicateRowCount', denominator: 'totalRows' },
    { key: 'mixedTypes', label: 'Mixed-type columns', numerator: 'mixedTypeColumnCount', denominator: 'totalColumns' },
  ];

  return (
    <div className="score-breakdown">
      {items.map((item) => (
        <div className="score-breakdown-row" key={item.key}>
          <span>{item.label}</span>
          <span>{formatValue(penalties[item.key])} point penalty</span>
          <small>
            Weight {weights[item.key]} · {summary[item.numerator]} / {summary[item.denominator]}
          </small>
        </div>
      ))}
    </div>
  );
}

function NumericStatistics({ statistics }) {
  return (
    <div className="profile-stat-list">
      <span>Min <strong>{formatValue(statistics.minimum)}</strong></span>
      <span>Max <strong>{formatValue(statistics.maximum)}</strong></span>
      <span>Sum <strong>{formatValue(statistics.sum)}</strong></span>
      <span>Mean <strong>{formatValue(statistics.mean)}</strong></span>
      <span>Median <strong>{formatValue(statistics.median)}</strong></span>
      <span>Std. dev. <strong>{formatValue(statistics.standardDeviation)}</strong></span>
      <span>IQR outliers <strong>{formatValue(statistics.outlierCount)}</strong></span>
      <span>Valid <strong>{formatValue(statistics.count)}</strong></span>
    </div>
  );
}

function DateSummary({ statistics }) {
  return (
    <div className="profile-stat-list">
      <span>Earliest <strong>{statistics.minimum?.slice(0, 10) || 'Unavailable'}</strong></span>
      <span>Latest <strong>{statistics.maximum?.slice(0, 10) || 'Unavailable'}</strong></span>
      <span>Valid dates <strong>{formatValue(statistics.validCount)}</strong></span>
      <span>Daily periods <strong>{formatValue(statistics.dailyTrend?.periods?.length)}</strong></span>
      <span>Weekly periods <strong>{formatValue(statistics.weeklyTrend?.periods?.length)}</strong></span>
      <span>Monthly periods <strong>{formatValue(statistics.monthlyTrend?.periods?.length)}</strong></span>
    </div>
  );
}

function CategoricalSummary({ summary }) {
  return (
    <div className="category-summary">
      <span>{summary.uniqueValueCount.toLocaleString()} unique values</span>
      {summary.topValues.length > 0 && (
        <ol>
          {summary.topValues.map(({ value, count }) => (
            <li key={value}><span>{value}</span><strong>{count.toLocaleString()} · {summary.topValues.find((item) => item.value === value)?.percentage ?? 0}%</strong></li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function DatasetProfile() {
  const { datasetId } = useParams();
  const [dataset, setDataset] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState([]);
  const [rowsLoading, setRowsLoading] = useState(true);
  const [rowsError, setRowsError] = useState('');
  const [rowPage, setRowPage] = useState(1);
  const [rowPagination, setRowPagination] = useState({ page: 1, limit: 20, total: 0, pages: 0 });
  const [profiling, setProfiling] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [error, setError] = useState('');
  const [needsProfile, setNeedsProfile] = useState(false);
  const [rowSearch, setRowSearch] = useState('');
  const [debouncedRowSearch, setDebouncedRowSearch] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedRowSearch(rowSearch.trim());
      setRowPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [rowSearch]);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError('');
    setNeedsProfile(false);
    try {
      const { data: datasetResponse } = await api.get(`/datasets/${datasetId}`);
      setDataset(datasetResponse.dataset);
      try {
        const { data } = await api.get(`/datasets/${datasetId}/profile`);
        setProfile(data.profile);
      } catch (profileError) {
        if (profileError.response?.status === 409) {
          setProfile(null);
          setNeedsProfile(true);
        } else {
          throw profileError;
        }
      }
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not load this dataset profile.');
    } finally {
      setLoading(false);
    }
  }, [datasetId]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const loadRows = useCallback(async () => {
    setRowsLoading(true);
    setRowsError('');
    try {
      const { data } = await api.get(`/datasets/${datasetId}/rows`, {
        params: { page: rowPage, limit: 20, ...(debouncedRowSearch ? { search: debouncedRowSearch } : {}) },
      });
      setRows(data.rows);
      setRowPagination(data.pagination);
    } catch (requestError) {
      setRowsError(requestError.response?.data?.message || 'Could not load preview rows.');
    } finally {
      setRowsLoading(false);
    }
  }, [datasetId, rowPage, debouncedRowSearch]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  async function handleProfile() {
    setProfiling(true);
    setError('');
    try {
      const { data } = await api.post(`/datasets/${datasetId}/profile`);
      setProfile(data.profile);
      setNeedsProfile(false);
      setDataset((current) => ({
        ...current,
        healthScore: data.profile.healthScore,
        profiledAt: data.profile.profiledAt,
      }));
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not profile this dataset.');
    } finally {
      setProfiling(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    setExportError('');
    try {
      if (debouncedRowSearch) await downloadDatasetCsv(datasetId, { search: debouncedRowSearch });
      else await downloadDatasetCsv(datasetId);
    } catch (requestError) {
      setExportError(requestError.response?.data?.message || 'Could not export this dataset.');
    } finally {
      setExporting(false);
    }
  }

  if (loading) {
    return <div className="profile-feedback" role="status">Loading dataset profile…</div>;
  }

  if (error && !dataset) {
    return (
      <section className="profile-page">
        <Link className="back-link" to="/">← Back to datasets</Link>
        <div className="profile-feedback profile-error" role="alert">{error}</div>
      </section>
    );
  }

  if (error && dataset && !profile && !needsProfile) {
    return (
      <section className="profile-page">
        <Link className="back-link" to="/">← Back to datasets</Link>
        <div className="profile-feedback profile-error" role="alert">{error}</div>
        <button className="secondary-button" type="button" onClick={loadProfile}>Try again</button>
      </section>
    );
  }

  if (needsProfile || !profile) {
    return (
      <section className="profile-page">
        <Link className="back-link" to="/">← Back to datasets</Link>
        <div className="profile-empty">
          <div className="eyebrow">DATASET PROFILE</div>
          <h1>{dataset?.name || 'Profile unavailable'}</h1>
          <p>This dataset has not been profiled yet.</p>
          {error && <p className="profile-error" role="alert">{error}</p>}
          <button className="primary-button upload-button" type="button" onClick={handleProfile} disabled={profiling}>
            {profiling ? 'Profiling…' : 'Generate profile'}
          </button>
        </div>
      </section>
    );
  }

  const { summary, columns, scoreBreakdown, healthScore } = profile;
  const missingColumns = columns.filter((column) => column.missingCount > 0);
  const totalPages = Math.max(rowPagination.pages, 1);

  return (
    <section className="profile-page">
      <div className="profile-page-heading">
        <div>
          <Link className="back-link" to="/">← All datasets</Link>
          <div className="eyebrow profile-eyebrow">DATACORE PROFILE</div>
          <h1>{dataset?.name || profile.dataset.name}</h1>
          <p>{dataset?.originalFileName || profile.dataset.originalFileName} · Profiled {new Date(profile.profiledAt).toLocaleString()}</p>
        </div>
        <div className="profile-heading-actions">
          <Link className="secondary-button" to={`/datasets/${datasetId}/ask`}>Ask InsightAI</Link>
          <Link className="secondary-button" to={`/datasets/${datasetId}/report`}>Dataset report</Link>
          <button className="secondary-button" type="button" onClick={handleExport} disabled={exporting}>
            {exporting ? 'Preparing CSV…' : 'Export CSV'}
          </button>
          <Link className="primary-button upload-button" to={`/datasets/${datasetId}/dashboard`}>Open VisualIQ</Link>
          <button className="secondary-button" type="button" onClick={handleProfile} disabled={profiling}>
            {profiling ? 'Reprofiling…' : 'Rerun profile'}
          </button>
        </div>
      </div>
      {exportError && <p className="dataset-message dataset-message-error" role="alert">{exportError}</p>}
      {error && <p className="dataset-message dataset-message-error" role="alert">{error}</p>}

      <div className="profile-overview-grid">
        <article className="profile-overview-card">
          <span>Total rows</span><strong>{summary.totalRows.toLocaleString()}</strong>
        </article>
        <article className="profile-overview-card">
          <span>Total columns</span><strong>{summary.totalColumns.toLocaleString()}</strong>
        </article>
        <article className="profile-overview-card">
          <span>Missing cells</span><strong>{summary.totalMissingCells.toLocaleString()}</strong>
        </article>
        <article className="profile-overview-card">
          <span>Duplicate rows</span><strong>{summary.duplicateRowCount.toLocaleString()}</strong>
        </article>
        <article className="profile-overview-card">
          <span>Health score</span><strong>{healthScore}<small>/100</small></strong>
        </article>
        <article className="profile-overview-card">
          <span>Uploaded</span><strong className="overview-date">{new Date(dataset?.createdAt).toLocaleDateString()}</strong>
        </article>
      </div>

      <article className="profile-section preview-section">
        <div className="profile-section-heading">
          <div><div className="eyebrow">SOURCE RECORDS</div><h2>Dataset preview</h2></div>
          <span>{rowPagination.total.toLocaleString()} {debouncedRowSearch ? 'matching rows' : 'total rows'}</span>
        </div>
        <div className="dataset-search-bar" role="search">
          <label htmlFor="dataset-preview-search">Search uploaded records</label>
          <div className="dataset-search-input-row">
            <input
              id="dataset-preview-search"
              type="search"
              value={rowSearch}
              onChange={(event) => setRowSearch(event.target.value)}
              placeholder="Search name, policy number, member ID..."
              maxLength={300}
            />
            {rowSearch && (
              <button type="button" className="secondary-button" onClick={() => { setRowSearch(''); setRowPage(1); }}>
                Clear
              </button>
            )}
          </div>
          {debouncedRowSearch && (
            <p className="dataset-search-status">
              {rowPagination.total.toLocaleString()} match{rowPagination.total === 1 ? '' : 'es'} for "{debouncedRowSearch}"
            </p>
          )}
        </div>
        {rowsError && (
          <div className="preview-error" role="alert">
            <span>{rowsError}</span>
            <button type="button" className="secondary-button" onClick={loadRows}>Retry</button>
          </div>
        )}
        {rowsLoading ? (
          <div className="preview-loading" role="status">Loading preview rows…</div>
        ) : rowsError ? (
          <div className="preview-loading">Preview could not be loaded.</div>
        ) : (
          <>
            <div className="preview-table-scroll">
              <table className="preview-table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    {dataset.columns.map((column) => <th scope="col" key={column}>{column}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr><td className="preview-empty" colSpan={dataset.columns.length + 1}>
                      {debouncedRowSearch ? `No records match "${debouncedRowSearch}". Try a different name or identifier.` : 'No stored rows are available.'}
                    </td></tr>
                  ) : rows.map((row) => (
                    <tr key={row.rowIndex}>
                      <td className="preview-row-index">{row.rowIndex + 1}</td>
                      {dataset.columns.map((column) => {
                        const value = row.rowData?.[column];
                        const missing = value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
                        const isDateColumn = profile?.columns?.find((item) => item.name === column)?.type === 'date';
                        return (
                          <td key={column} title={missing ? 'Missing value' : String(value)}>
                            {missing ? <span className="missing-cell">—</span> : (isDateColumn ? formatValue(value) : String(value))}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="preview-pagination">
              <span>
                {rowPagination.total === 0
                  ? 'No rows'
                  : `Showing ${(rowPage - 1) * rowPagination.limit + 1}–${Math.min(rowPage * rowPagination.limit, rowPagination.total)} of ${rowPagination.total}`}
              </span>
              <div>
                <button className="secondary-button" type="button" onClick={() => setRowPage((current) => current - 1)} disabled={rowPage <= 1 || rowsLoading}>Previous</button>
                <span>Page {rowPage} of {totalPages}</span>
                <button className="secondary-button" type="button" onClick={() => setRowPage((current) => current + 1)} disabled={rowPage >= totalPages || rowsLoading}>Next</button>
              </div>
            </div>
          </>
        )}
      </article>

      <article className="health-panel">
        <div className="health-score-block">
          <div className="eyebrow">DATA HEALTH SCORE</div>
          <div className="health-score-number">{healthScore}<span>/100</span></div>
          <div
            className="health-progress"
            role="progressbar"
            aria-label="Data Health Score"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={healthScore}
          >
            <span style={{ width: `${healthScore}%` }} />
          </div>
          <p>{summary.overallMissingPercentage}% of cells are missing</p>
        </div>
        <div className="health-breakdown-block">
          <h2>How this score is calculated</h2>
          <p className="formula-copy">
            Score = 100 − missing penalty − duplicate penalty − mixed-type penalty
          </p>
          <p className="formula-copy">
            Each penalty = configured weight × affected count ÷ total cells, rows, or columns.
          </p>
          <ScoreBreakdown scoreBreakdown={scoreBreakdown} summary={summary} />
          <p className="weight-note">
            Default weights: missing {scoreBreakdown.weights.missing}, duplicates {scoreBreakdown.weights.duplicates},
            mixed types {scoreBreakdown.weights.mixedTypes}. The result is clamped to 0–100 and rounded to two decimals.
          </p>
        </div>
      </article>

      <article className="profile-section">
        <div className="profile-section-heading">
          <div><div className="eyebrow">COLUMN-BY-COLUMN</div><h2>Column profile</h2></div>
          <span>{columns.length} columns</span>
        </div>
        <div className="profile-column-list">
          {columns.map((column) => (
            <section className="profile-column" key={column.name}>
              <div className="profile-column-heading">
                <h3>{column.name}</h3>
                <span className={`type-badge type-${column.type}`}>{column.type}</span>
                {column.isIdentifier && <span className="identifier-note">identifier-like</span>}
              </div>
              {column.type === 'mixed' && (
                <p className="column-detected-types">Contains {column.detectedTypes.join(' and ')} values.</p>
              )}
              <div className="profile-column-meta">
                <span>Missing <strong>{column.missingCount.toLocaleString()}</strong> ({column.missingPercentage}%)</span>
                <span>Unique <strong>{column.uniqueCount.toLocaleString()}</strong></span>
              </div>
              {column.numericStatistics && <NumericStatistics statistics={column.numericStatistics} />}
              {column.dateStatistics && <DateSummary statistics={column.dateStatistics} />}
              {column.categoricalSummary && <CategoricalSummary summary={column.categoricalSummary} />}
            </section>
          ))}
        </div>
      </article>

      <article className="profile-section quality-section">
        <div className="profile-section-heading">
          <div><div className="eyebrow">DATA QUALITY</div><h2>Quality issues</h2></div>
        </div>
        {summary.totalMissingCells === 0 && summary.duplicateRowCount === 0 && summary.mixedTypeColumnCount === 0
          && (summary.totalInvalidValues || 0) === 0 && (summary.totalOutlierValues || 0) === 0 ? (
          <p className="quality-clear">No missing values, duplicate rows, type inconsistencies, or IQR outliers were detected.</p>
        ) : (
          <div className="quality-issue-list">
            <div className="quality-issue">
              <strong>{summary.totalMissingCells.toLocaleString()} missing cells</strong>
              <span>{missingColumns.length === 0
                ? 'No column-level missing values.'
                : missingColumns.map((column) => `${column.name} (${column.missingCount})`).join(', ')}</span>
            </div>
            <div className="quality-issue">
              <strong>{summary.duplicateRowCount.toLocaleString()} duplicate rows</strong>
              <span>Additional occurrences of fully matching rows; source rows are preserved.</span>
            </div>
            <div className="quality-issue">
              <strong>{summary.mixedTypeColumnCount.toLocaleString()} mixed-type columns</strong>
              <span>{summary.mixedTypeColumns.length === 0
                ? 'No mixed-type columns.'
                : summary.mixedTypeColumns.map((column) => `${column.name} (${column.types.join(', ')})`).join('; ')}</span>
            </div>
            <div className="quality-issue">
              <strong>{(summary.totalInvalidValues || 0).toLocaleString()} type-inconsistent values</strong>
              <span>Counts values that differ from their column's predominant inferred type; no source schema or business rules were provided.</span>
            </div>
            <div className="quality-issue">
              <strong>{(summary.totalOutlierValues || 0).toLocaleString()} potential IQR outliers</strong>
              <span>Values outside 1.5×IQR bounds are flagged for review, not assumed to be errors.</span>
            </div>
          </div>
        )}
      </article>
    </section>
  );
}
