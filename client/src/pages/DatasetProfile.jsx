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

function ScoreBreakdown({ scoreBreakdown }) {
  const items = [
    { key: 'completeness', label: 'Completeness' },
    { key: 'uniqueness', label: 'Uniqueness' },
    { key: 'validity', label: 'Validity' },
    { key: 'consistency', label: 'Consistency' },
  ];

  return (
    <div className="score-breakdown">
      {items.map((item) => {
        const metric = scoreBreakdown.metrics?.[item.key];
        return (
        <div className="score-breakdown-row" key={item.key}>
          <span>{item.label}</span>
          <span>{metric?.available ? `${formatValue(metric.score)} / 100` : 'Unavailable'}</span>
          <small>
            Weight {metric?.weight ?? scoreBreakdown.weights[item.key]} · {metric?.affected ?? '—'} / {metric?.total ?? '—'} affected
            {metric?.method ? ` · ${metric.method}` : ''}
          </small>
        </div>
        );
      })}
    </div>
  );
}

function qualityCsvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = /^[\s\u0000-\u001f\u007f-\u009f\ufeff]*[=+\-@]/u.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function downloadQualityIssuesCsv(datasetName, issues) {
  const rows = [
    ['Issue category', 'Column', 'Affected records', 'Affected record IDs', 'Example values', 'Explanation', 'Recommended action'],
    ...issues.map((issue) => [
      issue.type,
      issue.column || 'Dataset',
      issue.affectedRecordCount,
      (issue.affectedRows || []).map((row) => row.recordId || (row.rowIndex === null ? '' : `row-${row.rowIndex + 1}`)).join('; '),
      (issue.exampleValues || []).join('; '),
      issue.explanation,
      issue.recommendation,
    ]),
  ];
  const csv = `\uFEFF${rows.map((row) => row.map(qualityCsvCell).join(',')).join('\r\n')}\r\n`;
  const url = window.URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${String(datasetName || 'dataset').replace(/[^A-Za-z0-9._-]/g, '_')}-quality-report.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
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
  const [qualityRecord, setQualityRecord] = useState(null);
  const [qualityRecordError, setQualityRecordError] = useState('');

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

  async function inspectQualityRecord(recordId) {
    setQualityRecord(null);
    setQualityRecordError('');
    try {
      const { data } = await api.get(`/datasets/${datasetId}/rows/${recordId}`);
      if (data.row?.datasetId !== datasetId || data.row?.id !== recordId) {
        throw new Error('The affected record does not belong to this dataset.');
      }
      setQualityRecord(data.row);
    } catch (requestError) {
      setQualityRecordError(requestError.response?.data?.message || requestError.message || 'Could not load the affected record.');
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
  const qualityIssues = profile.qualityIssues || [];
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
          <button className="secondary-button no-print" type="button" onClick={() => downloadQualityIssuesCsv(dataset.name, qualityIssues)}>
            Download quality issues CSV
          </button>
          <button className="secondary-button no-print" type="button" onClick={() => window.print()}>
            Print quality report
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
              placeholder="Search here..."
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
          <div className="health-score-number">{healthScore ?? 'Unavailable'}{healthScore !== null && <span>/100</span>}</div>
          <div
            className="health-progress"
            role="progressbar"
            aria-label="Data Health Score"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={healthScore ?? undefined}
          >
            {healthScore !== null && <span style={{ width: `${healthScore}%` }} />}
          </div>
          <p>{summary.overallMissingPercentage}% of cells are missing</p>
        </div>
        <div className="health-breakdown-block">
          <h2>How this score is calculated</h2>
          <p className="formula-copy">
            Score = weighted average of available completeness, uniqueness, validity, and consistency scores.
          </p>
          <p className="formula-copy">
            Each metric is 100 × (1 − affected / eligible); available metric weights are normalized to their available total.
          </p>
          <ScoreBreakdown scoreBreakdown={scoreBreakdown} />
          <p className="weight-note">
            Weights: completeness {scoreBreakdown.weights.completeness}, uniqueness {scoreBreakdown.weights.uniqueness},
            validity {scoreBreakdown.weights.validity}, consistency {scoreBreakdown.weights.consistency}.
            Unavailable metrics are listed, not treated as perfect scores.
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

      <article className="profile-section quality-section quality-report-section">
        <div className="profile-section-heading quality-report-heading">
          <div>
            <div className="eyebrow">DATA QUALITY REPORT</div>
            <h2>{dataset.name} · Issue details</h2>
            <p>Generated {new Date(profile.profiledAt).toLocaleString()}. Source records remain unchanged; recommendations are advisory.</p>
          </div>
          <span>{qualityIssues.length.toLocaleString()} issue group(s)</span>
        </div>
        <div className="quality-issue-score">
          <strong>Overall quality score: {healthScore ?? 'Unavailable'}{healthScore !== null ? '/100' : ''}</strong>
          <span>Completeness, uniqueness, validity, and consistency are weighted {scoreBreakdown.weights.completeness}/{scoreBreakdown.weights.uniqueness}/{scoreBreakdown.weights.validity}/{scoreBreakdown.weights.consistency}.</span>
        </div>
        {qualityIssues.length === 0 ? (
          <p className="quality-clear">No measured data-quality issues were detected.</p>
        ) : (
          <div className="quality-issue-list">
            {qualityIssues.map((issue, index) => (
              <details className="quality-issue quality-issue-detail" key={`${issue.type}-${issue.column || 'dataset'}-${index}`}>
                <summary>
                  <strong>{issue.type.replace(/_/g, ' ')}{issue.column ? ` · ${issue.column}` : ''}</strong>
                  <span>{issue.affectedRecordCount.toLocaleString()} affected record(s)</span>
                </summary>
                <p>{issue.explanation}</p>
                {issue.exampleValues?.length > 0 && <p><strong>Source examples:</strong> {issue.exampleValues.join(', ')}</p>}
                <p><strong>Suggested action:</strong> {issue.recommendation}</p>
                {issue.affectedRows?.length > 0 && (
                  <div className="quality-affected-records">
                    <strong>Sample affected rows</strong>
                    <div>
                      {issue.affectedRows.map((row) => row.recordId ? (
                        <button className="secondary-button" type="button" key={row.recordId} onClick={() => inspectQualityRecord(row.recordId)}>
                          Inspect row {row.rowIndex + 1} · {row.recordId}
                        </button>
                      ) : (
                        <span key={`${row.rowIndex}-${String(row.value)}`}>Row identifier unavailable</span>
                      ))}
                    </div>
                  </div>
                )}
              </details>
            ))}
          </div>
        )}
        {qualityRecordError && <p className="dataset-message dataset-message-error" role="alert">{qualityRecordError}</p>}
        {qualityRecord && (
          <section className="quality-record-inspection" aria-label="Affected source record">
            <h3>Source record · Row {qualityRecord.rowIndex + 1}</h3>
            <div className="visualiq-individual-fields">
              {dataset.columns.map((column) => (
                <div key={column}>
                  <small>{column}</small>
                  <strong>{qualityRecord.rowData?.[column] === null || qualityRecord.rowData?.[column] === undefined || qualityRecord.rowData?.[column] === ''
                    ? 'Unavailable'
                    : String(qualityRecord.rowData[column])}</strong>
                </div>
              ))}
            </div>
          </section>
        )}
      </article>
    </section>
  );
}
