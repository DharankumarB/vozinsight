import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, Funnel, Search, X } from 'lucide-react';
import api from '../services/api.js';
import { buildRowsParams, fetchDatasetColumns } from '../services/filterApi.js';
import {
  createEmptyFilterSpec,
  nextSortState,
  sortDirection,
} from '../components/filterEngine.js';
import FilterBar from '../components/FilterBar.jsx';
import ColumnFilterMenu from '../components/ColumnFilterMenu.jsx';
import StatCard from '../components/ui/StatCard.jsx';
import ExportMenu from '../components/ExportMenu.jsx';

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
      {items.map((item) => {
        const penalty = penalties[item.key];
        const weight = weights[item.key];
        // How much of this penalty's allowance was used. A weight of zero means
        // the factor is switched off, and dividing by it would give Infinity —
        // so the bar is simply not drawn.
        const used = weight > 0 ? Math.min(100, Math.max(0, (penalty / weight) * 100)) : null;
        return (
          <div className="score-breakdown-row" key={item.key}>
            <span>{item.label}</span>
            <span>{formatValue(penalty)} point penalty</span>
            {used !== null && (
              <span className="score-breakdown-bar" aria-hidden="true">
                <i style={{ width: `${used}%` }} />
              </span>
            )}
            <small>
              Weight {weight} · {summary[item.numerator].toLocaleString()} / {summary[item.denominator].toLocaleString()}
            </small>
          </div>
        );
      })}
    </div>
  );
}

function NumericStatistics({ statistics }) {
  return (
    <div className="profile-stat-block">
      <NumericRangeBar statistics={statistics} />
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
          {/*
            `percentage` comes from the element already in hand. It used to be
            re-found with `topValues.find((item) => item.value === value)` inside
            the map — an O(n^2) search for a value the destructuring had just
            given up, and one that silently rendered 0% if a duplicate label ever
            made `find` return the wrong row.
          */}
          {summary.topValues.map(({ value, count, percentage }) => (
            <li className="category-row" key={value}>
              <span className="category-name">{value}</span>
              <span className="category-bar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }} />
              </span>
              <strong>{count.toLocaleString()} · {percentage}%</strong>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * The band a health score falls into.
 *
 * The thresholds are the ones `DatasetCard` already uses for the meter on the
 * dashboard. They are restated here rather than imported, and
 * `DatasetProfile.test.jsx` asserts the three boundaries so the two cannot drift
 * apart: the same number reading "good" on the dashboard and "fair" on the
 * profile page would be a defect, and nothing else in the codebase checks it.
 */
export function healthBand(score) {
  if (score === null || score === undefined || Number.isNaN(score)) return 'none';
  if (score >= 80) return 'good';
  if (score >= 60) return 'fair';
  return 'poor';
}

const BAND_LABEL = {
  good: 'Healthy',
  fair: 'Needs attention',
  poor: 'At risk',
  none: 'Not scored',
};

/**
 * Where a value sits between two bounds, as a percentage.
 *
 * Guards the three ways this arithmetic goes wrong on real data: an empty or
 * inverted range (`max <= min`), a non-finite value, and a value outside the
 * range. All three return `null`, and the caller draws no marker rather than a
 * marker at a meaningless position.
 */
function positionWithin(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (typeof min !== 'number' || typeof max !== 'number') return null;
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
  const ratio = (value - min) / (max - min);
  if (ratio < 0 || ratio > 1) return null;
  return ratio * 100;
}

/**
 * A numeric column's spread, drawn to scale.
 *
 * Eight label/value pairs give a reader the numbers but not the shape. This draws
 * the range as a track with the mean and the median marked on it, so a skewed
 * distribution is visible before it is read: when the two markers sit apart, the
 * mean is being pulled by the tail. Every position comes from the profile's own
 * `minimum`, `maximum`, `mean` and `median`.
 *
 * The markers are `aria-hidden`. The figures beside them are the accessible
 * content, and announcing a position as well would repeat the same fact.
 */
function NumericRangeBar({ statistics }) {
  const { minimum, maximum, mean, median } = statistics;
  const meanPosition = positionWithin(mean, minimum, maximum);
  const medianPosition = positionWithin(median, minimum, maximum);
  if (meanPosition === null && medianPosition === null) return null;

  return (
    <div className="numeric-range" aria-hidden="true">
      <div className="numeric-range-track">
        {meanPosition !== null && <span className="numeric-range-marker numeric-range-mean" style={{ left: `${meanPosition}%` }} />}
        {medianPosition !== null && <span className="numeric-range-marker numeric-range-median" style={{ left: `${medianPosition}%` }} />}
      </div>
      <div className="numeric-range-ends">
        <span>{formatValue(minimum)}</span>
        <span>{formatValue(maximum)}</span>
      </div>
    </div>
  );
}

/**
 * Missing values, column by column.
 *
 * The quality section reported this as a comma-joined string inside one list
 * item — a count followed by `"amount (4), region (12)"`. That is a number and a
 * sentence, and neither answers the question a reader actually has, which is
 * *where* the gaps are and *how bad* each one is. This draws one bar per affected
 * column, sorted worst first, on the profile's own `missingCount` and
 * `missingPercentage`.
 *
 * Columns with no missing values are not drawn. A bar of zero width is not
 * information, and listing every clean column would bury the ones that matter.
 */
function MissingValueAnalysis({ columns, totalCells, totalMissingCells }) {
  const affected = columns
    .filter((column) => column.missingCount > 0)
    .slice()
    .sort((a, b) => b.missingPercentage - a.missingPercentage || b.missingCount - a.missingCount);

  if (totalMissingCells === 0) {
    return <p className="completeness-clear">No missing values were detected in any column.</p>;
  }

  return (
    <div className="completeness">
      <div className="completeness-summary">
        <strong>{totalMissingCells.toLocaleString()}</strong>
        <span>
          of {totalCells.toLocaleString()} cells missing
          {' '}({totalCells > 0 ? ((totalMissingCells / totalCells) * 100).toFixed(2) : '0.00'}%)
        </span>
      </div>
      <ul className="completeness-list">
        {affected.map((column) => (
          <li className="completeness-row" key={column.name}>
            <span className="completeness-name">{column.name}</span>
            <span className="completeness-bar" aria-hidden="true">
              <i style={{ width: `${Math.min(100, Math.max(0, column.missingPercentage))}%` }} />
            </span>
            <span className="completeness-value">
              {column.missingCount.toLocaleString()}
              <small>{column.missingPercentage}%</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="completeness-note">
        {affected.length} of {columns.length} columns contain missing values.
        {affected.length < columns.length && ` The remaining ${columns.length - affected.length} are complete.`}
      </p>
    </div>
  );
}

/**
 * Duplicate rows, as a proportion of the dataset.
 *
 * The wording matters and is kept from the original: these are *additional*
 * occurrences of fully matching rows, and the source rows are preserved. A reader
 * who takes "duplicate rows" to mean "rows that were removed" would be wrong
 * about what the profile did.
 */
function DuplicateAnalysis({ duplicateRowCount, totalRows }) {
  const percentage = totalRows > 0 ? (duplicateRowCount / totalRows) * 100 : 0;
  const width = Math.min(100, Math.max(0, percentage));

  return (
    <div className="duplicate-analysis">
      <div className="duplicate-figure">
        <strong>{duplicateRowCount.toLocaleString()}</strong>
        <span>of {totalRows.toLocaleString()} rows</span>
      </div>
      <div className="duplicate-track" aria-hidden="true">
        <i style={{ width: `${width}%` }} />
      </div>
      <p className="duplicate-note">
        {percentage.toFixed(2)}% of rows are additional occurrences of a fully matching row.
        Source rows are preserved; nothing was removed.
      </p>
    </div>
  );
}

/**
 * The loading state.
 *
 * It was a single line of text — "Loading dataset profile…" — where a hero, six
 * cards, a column grid and a table render. The page collapsed to a sentence and
 * then jumped to full height, which is the one thing a skeleton exists to
 * prevent.
 *
 * The blocks are shaped like what replaces them. `role="status"` and the label
 * carry the meaning for assistive technology; the blocks are decoration.
 */
function ProfileSkeleton() {
  return (
    <div className="profile-page" role="status" aria-label="Loading dataset profile">
      <div className="profile-skeleton-heading" aria-hidden="true"><span /><i /><b /></div>
      <div className="profile-skeleton-hero" aria-hidden="true" />
      <div className="profile-skeleton-grid" aria-hidden="true">
        {[1, 2, 3, 4, 5, 6].map((item) => <span key={item} />)}
      </div>
      <div className="profile-skeleton-columns" aria-hidden="true">
        {[1, 2, 3, 4].map((item) => <span key={item} />)}
      </div>
    </div>
  );
}

export default function DatasetProfile() {
  const { datasetId } = useParams();
  const [searchParams] = useSearchParams();
  const sheetId = searchParams.get('sheetId') || null;
  const [dataset, setDataset] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState([]);
  const [rowsLoading, setRowsLoading] = useState(true);
  const [rowsError, setRowsError] = useState('');
  const [rowPage, setRowPage] = useState(1);
  const [rowPagination, setRowPagination] = useState({ page: 1, limit: 20, total: 0, pages: 0 });
  const [profiling, setProfiling] = useState(false);
  const [error, setError] = useState('');
  const [needsProfile, setNeedsProfile] = useState(false);
  const [rowSearch, setRowSearch] = useState('');
  const [debouncedRowSearch, setDebouncedRowSearch] = useState('');
  const [columns, setColumns] = useState([]);
  const [columnsError, setColumnsError] = useState('');
  const [filters, setFilters] = useState(createEmptyFilterSpec());
  const [sort, setSort] = useState([]);
  /* Column-profile controls. Client-side over the profile the API already
     returned — no new request, no new calculation, and nothing that can disagree
     with the server. */
  const [columnQuery, setColumnQuery] = useState('');
  const [columnType, setColumnType] = useState('all');
  const [columnSort, setColumnSort] = useState('profile');
  const [visibleColumns, setVisibleColumns] = useState([]);
  const [selectedRowIds, setSelectedRowIds] = useState([]);
  const [openFilterColumn, setOpenFilterColumn] = useState(null);
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);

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

  useEffect(() => {
    let cancelled = false;
    setColumnsError('');
    fetchDatasetColumns(datasetId, sheetId)
      .then((nextColumns) => {
        if (cancelled) return;
        setColumns(nextColumns);
        setVisibleColumns(nextColumns.map((column) => column.name));
      })
      .catch((requestError) => {
        if (cancelled) return;
        setColumnsError(requestError.response?.data?.message || 'Could not load column filter options.');
      });
    return () => { cancelled = true; };
  }, [datasetId, sheetId]);

  const loadRows = useCallback(async () => {
    setRowsLoading(true);
    setRowsError('');
    try {
      const { data } = await api.get(`/datasets/${datasetId}/rows`, {
        params: buildRowsParams({
          page: rowPage,
          limit: 20,
          search: debouncedRowSearch,
          filters,
          sort,
          sheetId,
        }),
      });
      setRows(data.rows);
      setRowPagination(data.pagination);
    } catch (requestError) {
      setRowsError(requestError.response?.data?.message || 'Could not load preview rows.');
    } finally {
      setRowsLoading(false);
    }
  }, [datasetId, sheetId, rowPage, debouncedRowSearch, filters, sort]);

  useEffect(() => {
    setSelectedRowIds([]);
  }, [datasetId, sheetId, rowPage, debouncedRowSearch, filters, sort]);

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

  const columnsByName = useMemo(
    () => Object.fromEntries(columns.map((column) => [column.name, column])),
    [columns],
  );
  const tableColumns = visibleColumns.length > 0 ? visibleColumns : (dataset?.columns || []);

  if (loading) {
    return <ProfileSkeleton />;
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

  const { summary, columns: profileColumns, scoreBreakdown, healthScore } = profile;
  const missingColumns = profileColumns.filter((column) => column.missingCount > 0);
  const band = healthBand(healthScore);
  const columnTypes = [...new Set(profileColumns.map((column) => column.type))].sort();
  /*
    The default sort is the profile's own order, not alphabetical, so the first
    render is identical to what it was before these controls existed. The
    redesign adds a way to *find* a column without silently reshuffling the page.
  */
  const shownColumns = profileColumns
    .filter((column) => columnType === 'all' || column.type === columnType)
    .filter((column) => {
      const query = columnQuery.trim().toLowerCase();
      return query === '' || column.name.toLowerCase().includes(query);
    })
    .slice()
    .sort((a, b) => {
      if (columnSort === 'missing') return b.missingPercentage - a.missingPercentage || a.name.localeCompare(b.name);
      if (columnSort === 'unique') return b.uniqueCount - a.uniqueCount || a.name.localeCompare(b.name);
      if (columnSort === 'name') return a.name.localeCompare(b.name);
      return 0;
    });
  const totalPages = Math.max(rowPagination.pages, 1);

  return (
    <section className="profile-page">
      <div className="profile-page-heading">
        <div>
          <Link className="back-link" to="/">← All datasets</Link>
          <div className="eyebrow profile-eyebrow">DATACORE PROFILE</div>
          <h1>{dataset?.name || profile.dataset.name}</h1>
          <p>{dataset?.originalFileName || profile.dataset.originalFileName} · Profiled {new Date(profile.profiledAt).toLocaleString()}</p>
          {profile.stale && (
            <p className="profile-stale-notice" role="status">
              This profile is out of date because the data changed after it was computed.
              Rerun the profile to refresh the health score and column statistics.
            </p>
          )}
        </div>
        <div className="profile-heading-actions">
          <Link className="secondary-button" to={`/datasets/${datasetId}/ask`}>Ask InsightAI</Link>
          <Link className="secondary-button" to={`/datasets/${datasetId}/report`}>Dataset report</Link>
          <Link className="secondary-button" to={`/datasets/${datasetId}/spreadsheet`}>VozGrid</Link>
          <ExportMenu
            datasetId={datasetId}
            filters={filters}
            sort={sort}
            columns={tableColumns}
            visiblePage={{ page: rowPage, limit: 20 }}
            selectedRowIds={selectedRowIds}
            sheetId={sheetId}
          />
          <Link className="primary-button upload-button" to={`/datasets/${datasetId}/dashboard`}>Open VisualIQ</Link>
          <button className="secondary-button" type="button" onClick={handleProfile} disabled={profiling}>
            {profiling ? 'Reprofiling…' : 'Rerun profile'}
          </button>
        </div>
      </div>
      {error && <p className="dataset-message dataset-message-error" role="alert">{error}</p>}

      <article className={`profile-hero profile-hero-${band}`}>
        <div className="profile-hero-score">
          <div className="eyebrow">DATA HEALTH SCORE</div>
          <div className="profile-hero-value">
            {healthScore}<span>/100</span>
          </div>
          <span className={`profile-hero-band profile-hero-band-${band}`}>{BAND_LABEL[band]}</span>
          <div
            className="health-progress"
            role="progressbar"
            aria-label="Data Health Score"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={healthScore}
            aria-valuetext={`${healthScore} out of 100 — ${BAND_LABEL[band]}`}
          >
            <span style={{ width: `${healthScore}%` }} />
          </div>
          <p>{summary.overallMissingPercentage}% of cells are missing</p>
        </div>
        <div className="profile-hero-breakdown">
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

      <div className="profile-overview-grid">
        <StatCard label="Total rows" value={summary.totalRows.toLocaleString()} />
        <StatCard label="Total columns" value={summary.totalColumns.toLocaleString()} />
        <StatCard label="Missing cells" value={summary.totalMissingCells.toLocaleString()} />
        <StatCard label="Duplicate rows" value={summary.duplicateRowCount.toLocaleString()} />
        {/*
          The health score is not repeated here. It is the hero directly above, at
          four times the size, and a second copy in a row of smaller numbers would
          compete with it rather than support it. The slot goes to type-inconsistent
          values, which was previously only reachable by scrolling to the bottom.
        */}
        <StatCard label="Type-inconsistent" value={(summary.totalInvalidValues || 0).toLocaleString()} />
        <StatCard label="Uploaded" value={new Date(dataset?.createdAt).toLocaleDateString()} variant="date" />
      </div>

      <article className="profile-section completeness-section">
        <div className="profile-section-heading">
          <div><div className="eyebrow">COMPLETENESS</div><h2>Missing values and duplicates</h2></div>
          <span>{missingColumns.length} of {summary.totalColumns} columns affected</span>
        </div>
        {/*
          This section and the quality section below both cover missing values and
          duplicates, deliberately. One is the picture — where the gaps are and how
          bad each one is. The other is the canonical list of every detected issue
          with its explanation, and it is what the "all clear" message describes.
          Collapsing them would lose one of the two.
        */}
        <div className="completeness-grid">
          <div className="completeness-block">
            <h3>Missing values</h3>
            <MissingValueAnalysis
              columns={profileColumns}
              totalCells={summary.totalCells}
              totalMissingCells={summary.totalMissingCells}
            />
          </div>
          <div className="completeness-block">
            <h3>Duplicate rows</h3>
            <DuplicateAnalysis
              duplicateRowCount={summary.duplicateRowCount}
              totalRows={summary.totalRows}
            />
          </div>
        </div>
      </article>


      

      

      <article className="profile-section">
        <div className="profile-section-heading">
          <div><div className="eyebrow">COLUMN-BY-COLUMN</div><h2>Column profile</h2></div>
          <span>
            {shownColumns.length === profileColumns.length
              ? `${profileColumns.length} columns`
              : `${shownColumns.length} of ${profileColumns.length} columns`}
          </span>
        </div>
        {/*
          Forty columns in a flat grid is a long scroll with no way to find the one
          you came for. These three controls are the finding mechanism, and they
          are the only thing on this page that narrows what you are looking at.
        */}
        <div className="column-profile-controls">
          <div className="column-profile-search">
            <Search size={15} aria-hidden="true" />
            <label htmlFor="column-profile-query">Find a column</label>
            <input
              id="column-profile-query"
              type="search"
              value={columnQuery}
              onChange={(event) => setColumnQuery(event.target.value)}
              placeholder="Column name"
              maxLength={100}
            />
          </div>
          <label className="column-profile-control">
            <span>Type</span>
            <select value={columnType} onChange={(event) => setColumnType(event.target.value)}>
              <option value="all">All types</option>
              {columnTypes.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </label>
          <label className="column-profile-control">
            <span>Sort</span>
            <select value={columnSort} onChange={(event) => setColumnSort(event.target.value)}>
              <option value="profile">Profile order</option>
              <option value="name">Name</option>
              <option value="missing">Most missing</option>
              <option value="unique">Most unique</option>
            </select>
          </label>
          {(columnQuery || columnType !== 'all' || columnSort !== 'profile') && (
            <button
              type="button"
              className="text-button"
              onClick={() => { setColumnQuery(''); setColumnType('all'); setColumnSort('profile'); }}
            >
              Reset
            </button>
          )}
        </div>
        {shownColumns.length === 0 ? (
          <p className="column-profile-empty" role="status">
            No column matches {columnQuery ? `"${columnQuery}"` : 'the selected filters'}.
          </p>
        ) : (
        <div className="profile-column-list">
          {shownColumns.map((column) => (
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
        )}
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

<article className="profile-section preview-section">
        <div className="profile-section-heading">
          <div><div className="eyebrow">SOURCE RECORDS</div><h2>Dataset preview</h2></div>
          <span>
            {rowPagination.total.toLocaleString()} {rowPagination.filtered ? 'filtered' : 'total'} rows
            {rowPagination.filtered && ` of ${dataset.rowCount.toLocaleString()}`}
          </span>
        </div>

        <div className="preview-toolbar">
          <FilterBar
            columns={columns}
            filters={filters}
            onChange={(next) => { setFilters(next); setRowPage(1); }}
            onClear={() => { setFilters(createEmptyFilterSpec()); setRowPage(1); }}
          />
          <div className="preview-toolbar-actions">
            <div className="column-menu-anchor">
              <button type="button" className="secondary-button" onClick={() => setColumnMenuOpen((current) => !current)} aria-expanded={columnMenuOpen}>
                <Columns3 size={14} aria-hidden="true" /> Columns ({visibleColumns.length})
              </button>
              {columnMenuOpen && (
                <div className="column-menu-panel">
                  <div className="column-menu-heading"><strong>Visible columns</strong><button type="button" aria-label="Close columns menu" onClick={() => setColumnMenuOpen(false)}><X size={13} /></button></div>
                  <div className="column-menu-list">
                    {columns.map((column) => (
                      <label key={column.name}>
                        <input
                          type="checkbox"
                          checked={visibleColumns.includes(column.name)}
                          disabled={visibleColumns.length === 1 && visibleColumns.includes(column.name)}
                          onChange={(event) => setVisibleColumns((current) => (
                            event.target.checked
                              ? [...current, column.name]
                              : current.filter((name) => name !== column.name)
                          ))}
                        />
                        <span>{column.name}</span>
                        <small className={`type-badge type-${column.type}`}>{column.type}</small>
                      </label>
                    ))}
                  </div>
                  <div className="column-menu-actions">
                    <button type="button" className="text-button" onClick={() => setVisibleColumns(columns.map((column) => column.name))}>Select all</button>
                    <button type="button" className="text-button" onClick={() => setVisibleColumns(columns.length ? [columns[0].name] : [])}>Minimum</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {columnsError && <p className="preview-error" role="alert">{columnsError}</p>}

        <div className="dataset-search-bar" role="search">
          <label htmlFor="dataset-preview-search">Search uploaded records</label>
          <div className="dataset-search-input-row">
            <Search size={15} aria-hidden="true" />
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
                    <th scope="col" className="preview-select-cell">
                      {/* Wrapped in a label so the whole cell is the target. A bare
                          13px checkbox is below the 24px minimum; the cell is 30px
                          wide and a full row tall, and the label expands into the
                          cell's padding to claim all of it. */}
                      <label className="preview-select-label">
                      <input
                        type="checkbox"
                        aria-label="Select all visible records"
                        checked={rows.length > 0 && rows.every((row) => selectedRowIds.includes(row.id))}
                        onChange={(event) => setSelectedRowIds(event.target.checked
                          ? [...new Set([...selectedRowIds, ...rows.map((row) => row.id)])]
                          : selectedRowIds.filter((id) => !rows.some((row) => row.id === id)))}
                      />
                      </label>
                    </th>
                    <th scope="col">#</th>
                    {tableColumns.map((column) => {
                      const metadata = columnsByName[column];
                      const direction = sortDirection(sort, column);
                      const sortIndex = sort.findIndex((entry) => entry.column === column);
                      const applied = (filters.conditions || []).some((condition) => condition.column === column);
                      return (
                        <th scope="col" key={column} className="preview-th">
                          <div className="preview-th-inner">
                            <button type="button" className="preview-sort-button" onClick={() => setSort(nextSortState(sort, column))} title={`Sort by ${column}`}>
                              <span>{column}</span>
                              {direction === 'asc' ? <ArrowUp size={12} aria-hidden="true" /> : direction === 'desc' ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUpDown size={12} className="sort-idle" aria-hidden="true" />}
                              {sortIndex >= 0 && <small className="sort-order">{sortIndex + 1}</small>}
                            </button>
                            <button
                              type="button"
                              className={`column-filter-trigger${applied ? ' active' : ''}`}
                              aria-label={`Filter ${column}`}
                              aria-expanded={openFilterColumn === column}
                              onClick={() => setOpenFilterColumn(openFilterColumn === column ? null : column)}
                            >
                              <Funnel size={12} aria-hidden="true" />
                            </button>
                            {openFilterColumn === column && metadata && (
                              <ColumnFilterMenu
                                datasetId={datasetId}
                                column={metadata}
                                filters={filters}
                                onApply={(next) => { setFilters(next); setOpenFilterColumn(null); setRowPage(1); }}
                                onClose={() => setOpenFilterColumn(null)}
                                sheetId={sheetId}
                              />
                            )}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr><td className="preview-empty" colSpan={tableColumns.length + 2}>
                      {debouncedRowSearch || rowPagination.filtered
                        ? 'No records match the active search and filters.'
                        : 'No stored rows are available.'}
                    </td></tr>
                  ) : rows.map((row) => (
                    <tr key={row.rowIndex} className={selectedRowIds.includes(row.id) ? 'selected' : ''}>
                      <td className="preview-select-cell">
                        <label className="preview-select-label">
                        <input
                          type="checkbox"
                          aria-label={`Select record ${row.rowIndex + 1}`}
                          checked={selectedRowIds.includes(row.id)}
                          onChange={() => setSelectedRowIds((current) => (
                            current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]
                          ))}
                        />
                        </label>
                      </td>
                      <td className="preview-row-index">{row.rowIndex + 1}</td>
                      {tableColumns.map((column) => {
                        const value = row.rowData?.[column];
                        const missing = value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
                        const isDateColumn = columnsByName[column]?.type === 'date';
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
                {selectedRowIds.length > 0 && ` · ${selectedRowIds.length} selected`}
              </span>
              <div>
                {selectedRowIds.length > 0 && (
                  <button className="secondary-button" type="button" onClick={() => setSelectedRowIds([])}>Clear selection</button>
                )}
                <button className="secondary-button" type="button" onClick={() => setRowPage((current) => current - 1)} disabled={rowPage <= 1 || rowsLoading}>Previous</button>
                <span>Page {rowPage} of {totalPages}</span>
                <button className="secondary-button" type="button" onClick={() => setRowPage((current) => current + 1)} disabled={rowPage >= totalPages || rowsLoading}>Next</button>
              </div>
            </div>
          </>
        )}
      </article>
    </section>
  );
}
