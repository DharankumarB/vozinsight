import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import DialogShell from '../components/spreadsheet/DialogShell.jsx';
import Tooltip from '../components/ui/Tooltip.jsx';
import { Skeleton } from '../components/ui/Feedback.jsx';
import api from '../services/api.js';

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function Dashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  const [apiStatus, setApiStatus] = useState('checking');
  const [datasets, setDatasets] = useState([]);
  const [datasetLoading, setDatasetLoading] = useState(true);
  const [datasetError, setDatasetError] = useState('');
  const [datasetMessage, setDatasetMessage] = useState(null);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [order, setOrder] = useState('desc');
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, pages: 0 });
  const [datasetToDelete, setDatasetToDelete] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const [workbookSelection, setWorkbookSelection] = useState(null);
  const fileInput = useRef(null);

  useEffect(() => {
    let active = true;

    api.get('/health')
      .then(({ data }) => {
        if (active) setApiStatus(data.status === 'ok' ? 'online' : 'unavailable');
      })
      .catch(() => {
        if (active) setApiStatus('unavailable');
      });

    return () => {
      active = false;
    };
  }, []);

  const loadDatasets = useCallback(async () => {
    setDatasetLoading(true);
    setDatasetError('');
    try {
      const { data } = await api.get('/datasets', {
        params: { page, limit: 10, search, sortBy, order },
      });
      setDatasets(data.datasets);
      setPagination(data.pagination);
    } catch (error) {
      setDatasetError(error.response?.data?.message || 'Could not load your datasets.');
    } finally {
      setDatasetLoading(false);
    }
  }, [order, page, search, sortBy]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    loadDatasets();
  }, [loadDatasets]);

  async function createDatasetFromFile(file, worksheet) {
    const formData = new FormData();
    formData.append('file', file);
    if (worksheet) formData.append('worksheet', worksheet);

    const { data } = await api.post('/datasets', formData, { timeout: 120000 });
    setSearchInput('');
    setSearch('');
    setSortBy('createdAt');
    setOrder('desc');
    setPage(1);
    setWorkbookSelection(null);
    setDatasetMessage({
      type: 'success',
      text: `Analyzed ${data.dataset.name}: ${data.upload.rowCount.toLocaleString()} rows, ${data.upload.columnCount} columns, and a data quality score of ${data.upload.healthScore}/100.`,
    });
    if (data?.dataset?.id) navigate(`/datasets/${data.dataset.id}`);
  }

  function uploadErrorMessage(error) {
    const fallbackMessage = error.code === 'ECONNABORTED'
      ? 'Processing took too long. Please try a smaller file or try again.'
      : !error.response
        ? 'Network error while processing the file. Please check your connection and try again.'
        : 'Could not process this file. Please try again.';
    return error.response?.data?.message || fallbackMessage;
  }

  async function handleUpload(event) {
    const file = event.target.files?.[0];
    if (!file || uploading) return;

    setDatasetMessage(null);
    setUploading(true);
    try {
      if (/\.xlsx?$/i.test(file.name)) {
        const formData = new FormData();
        formData.append('file', file);
        const { data } = await api.post('/datasets/workbook-sheets', formData, { timeout: 60000 });
        setWorkbookSelection({ file, sheets: data.sheets, selected: data.sheets[0] || '' });
      } else {
        await createDatasetFromFile(file);
      }
    } catch (error) {
      setDatasetMessage({
        type: 'error',
        text: uploadErrorMessage(error),
      });
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  }

  async function handleWorkbookUpload() {
    if (!workbookSelection || !workbookSelection.selected || uploading) return;
    setDatasetMessage(null);
    setUploading(true);
    try {
      await createDatasetFromFile(workbookSelection.file, workbookSelection.selected);
    } catch (error) {
      setDatasetMessage({ type: 'error', text: uploadErrorMessage(error) });
    } finally {
      setUploading(false);
    }
  }

  async function confirmDelete() {
    const dataset = datasetToDelete;
    if (!dataset) return;
    setDatasetMessage(null);
    setDeletingId(dataset.id);
    try {
      await api.delete(`/datasets/${dataset.id}`);
      setDatasetToDelete(null);
      if (datasets.length === 1 && page > 1) setPage((current) => current - 1);
      else await loadDatasets();
      setDatasetMessage({ type: 'success', text: `${dataset.name} was deleted.` });
    } catch (error) {
      setDatasetMessage({
        type: 'error',
        text: error.response?.data?.message || 'Could not delete this dataset. Please try again.',
      });
    } finally {
      setDeletingId('');
    }
  }

  const pageRows = datasets.reduce((total, dataset) => total + dataset.rowCount, 0);
  const profiledDatasets = datasets.filter((dataset) => dataset.profiledAt && Number.isFinite(dataset.healthScore)).length;

  return (
    <>
      {location.state?.notice && <p className="auth-notice" role="status">{location.state.notice}</p>}
      <section className="welcome-row">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> YOUR DATA, IN FOCUS</div>
          <h1>Good to have you here.</h1>
          <p className="welcome-copy">A clearer view of your business starts with your data.</p>
        </div>
        <div className={`api-status api-status-${apiStatus}`} role="status">
          <span className="status-dot" />
          {apiStatus === 'checking' ? 'Connecting to API' : apiStatus === 'online' ? 'API connected' : 'API unavailable'}
        </div>
      </section>

      <section className="metrics-grid" aria-label="Workspace summary">
        <article className="metric-card">
          <div className="metric-label">DATASETS</div>
          <div className="metric-value">{datasetLoading
            ? <Skeleton width={62} height={30} radius={7} />
            : pagination.total.toLocaleString()}</div>
          <div className="metric-note">In your workspace</div>
          <span className="metric-decoration decoration-violet" aria-hidden="true" />
        </article>
        <article className="metric-card">
          <div className="metric-label">ROWS ON THIS PAGE</div>
          <div className="metric-value">{datasetLoading
            ? <Skeleton width={78} height={30} radius={7} />
            : pageRows.toLocaleString()}</div>
          <div className="metric-note">Across the current dataset page</div>
          <span className="metric-decoration decoration-gold" aria-hidden="true" />
        </article>
        <article className="metric-card">
          <div className="metric-label">PROFILES READY</div>
          <div className="metric-value">{datasetLoading
            ? <Skeleton width={48} height={30} radius={7} />
            : profiledDatasets.toLocaleString()}</div>
          <div className="metric-note">Backend-generated dataset profiles</div>
          <span className="metric-decoration decoration-soft" aria-hidden="true" />
        </article>
      </section>

      <section className="dataset-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">YOUR WORKSPACE</div>
            <h2>Datasets</h2>
          </div>
          <div className="dataset-actions">
            <span className="dataset-count">{pagination.total} {pagination.total === 1 ? 'dataset' : 'datasets'}</span>
            <input
              ref={fileInput}
              className="visually-hidden"
              type="file"
              accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-label="Choose a CSV or Excel file"
              onChange={handleUpload}
              disabled={uploading}
            />
            <button
              className="primary-button upload-button"
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={uploading}
            >
              <span aria-hidden="true">＋</span> {uploading ? 'Analyzing…' : 'Upload CSV / Excel'}
            </button>
          </div>
        </div>
          <div className="dataset-toolbar">
            <label className="dataset-search">
              <span className="visually-hidden">Search datasets by name</span>
              <span aria-hidden="true">⌕</span>
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search datasets"
                maxLength={100}
              />
            </label>
            <label className="dataset-sort">
              <span>Sort by</span>
              <select
                value={`${sortBy}:${order}`}
                onChange={(event) => {
                  const [nextSortBy, nextOrder] = event.target.value.split(':');
                  setSortBy(nextSortBy);
                  setOrder(nextOrder);
                  setPage(1);
                }}
              >
                <option value="createdAt:desc">Newest first</option>
                <option value="createdAt:asc">Oldest first</option>
                <option value="name:asc">Name A–Z</option>
                <option value="name:desc">Name Z–A</option>
              </select>
            </label>
          </div>
        {datasetMessage && (
          <p className={`dataset-message dataset-message-${datasetMessage.type}`} role={datasetMessage.type === 'error' ? 'alert' : 'status'}>
            {datasetMessage.text}
          </p>
        )}
        {datasetLoading ? (
          <div className="dataset-skeleton-list" role="status" aria-label="Loading datasets">
            {Array.from({ length: 4 }, (_, index) => <div className="dataset-skeleton" key={index} />)}
          </div>
        ) : datasetError ? (
          <div className="dataset-feedback dataset-error-state">
            <span role="alert">{datasetError}</span>
            <button className="secondary-button" type="button" onClick={loadDatasets}>Retry</button>
          </div>
        ) : datasets.length === 0 ? (
          <div className="empty-state">
            <div className="empty-art" aria-hidden="true">
              <div className="file-shape">
                <span className="file-fold" />
                <span className="file-row file-row-one" />
                <span className="file-row file-row-two" />
                <span className="file-row file-row-three" />
              </div>
              <span className="empty-spark spark-one">✦</span>
              <span className="empty-spark spark-two">✧</span>
            </div>
            <h3>{search ? 'No matching datasets.' : 'Your next insight starts here.'}</h3>
            <p>{search
              ? 'Try another name or clear your search to see all datasets.'
              : 'Upload a CSV, .xls, or .xlsx file to analyze a dataset in your private workspace.'}</p>
            <button
              className="primary-button upload-button"
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={uploading}
            >
              <span aria-hidden="true">＋</span> {uploading ? 'Analyzing…' : search ? 'Upload CSV / Excel' : 'Choose a CSV or Excel file'}
            </button>
          </div>
        ) : (
          <div className="dataset-list">
            {datasets.map((dataset) => (
              <article className="dataset-item" key={dataset.id}>
                <div className="dataset-file-icon" aria-hidden="true">CSV</div>
                {/*
                  Both of these are truncated with `text-overflow: ellipsis`, so a
                  long dataset name or upload filename was unreadable in full. The
                  `block` variant keeps each element's own box, which is what
                  `ellipsis` needs — an `inline-flex` wrapper would shrink-wrap the
                  child and drop the truncation.
                */}
                <div className="dataset-item-info">
                  <Tooltip label={dataset.name} block>
                    <h3>{dataset.name}</h3>
                  </Tooltip>
                  <Tooltip label={dataset.originalFileName} block>
                    <p>{dataset.originalFileName}</p>
                  </Tooltip>
                </div>
                <div className="dataset-item-meta">
                  <span>{dataset.rowCount.toLocaleString()} rows</span>
                  <span>{dataset.columns.length} columns</span>
                  <span>Health {Number.isFinite(dataset.healthScore) ? `${dataset.healthScore}/100` : 'Pending'}</span>
                  <span>{formatDate(dataset.createdAt)}</span>
                </div>
                <span className="dataset-status">{dataset.status}</span>
                <Link className="dataset-profile-link" to={`/datasets/${dataset.id}`}>View profile</Link>
                <button
                  className="dataset-delete"
                  type="button"
                  aria-label={`Delete ${dataset.name}`}
                  onClick={() => setDatasetToDelete(dataset)}
                  disabled={deletingId === dataset.id}
                >
                  {deletingId === dataset.id ? 'Deleting…' : 'Delete'}
                </button>
              </article>
            ))}
          </div>
        )}
        {!datasetLoading && !datasetError && pagination.pages > 0 && (
          <div className="dataset-pagination" aria-label="Dataset pagination">
            <span>
              Showing {(page - 1) * pagination.limit + 1}–{Math.min(page * pagination.limit, pagination.total)} of {pagination.total}
            </span>
            <div>
              <button type="button" className="secondary-button" onClick={() => setPage((current) => current - 1)} disabled={page <= 1}>Previous</button>
              <span>Page {page} of {pagination.pages}</span>
              <button type="button" className="secondary-button" onClick={() => setPage((current) => current + 1)} disabled={page >= pagination.pages}>Next</button>
            </div>
          </div>
        )}
      </section>

      {/*
        Both dialogs below use the shared DialogShell rather than their own
        markup. They were the only two in the app still hand-rolled, and neither
        trapped Tab, restored focus on close, or answered Escape — a keyboard user
        could tab out of an open delete confirmation into the page behind it, and
        after dismissing it land at the top of the document.

        `busy` carries the one behaviour that must not be lost in translation: a
        deletion in flight cannot be dismissed. The old markup guarded only the
        backdrop click and the two buttons; Escape had no handler at all, so it
        could not have closed it either. The shell now blocks all three routes
        through one guarded close.
      */}
      {datasetToDelete && (
        <DialogShell
          title="Delete this dataset?"
          eyebrow="DATASET MANAGEMENT"
          description={<><strong>{datasetToDelete.name}</strong> and all its stored rows will be permanently deleted.</>}
          submitLabel={deletingId ? 'Deleting…' : 'Delete dataset'}
          submitVariant="danger"
          size="compact"
          busy={Boolean(deletingId)}
          onClose={() => setDatasetToDelete(null)}
          onSubmit={confirmDelete}
        />
      )}

      {workbookSelection && (
        <DialogShell
          title="Choose a worksheet"
          eyebrow="EXCEL WORKBOOK"
          description={<>{workbookSelection.file.name} contains {workbookSelection.sheets.length} worksheets. Select one to analyze.</>}
          submitLabel={uploading ? 'Analyzing…' : 'Analyze worksheet'}
          submitDisabled={uploading || !workbookSelection.selected}
          submitDisabledReason="Select a worksheet to analyze"
          /* Restores the modifier the inline markup had: the gold hover and the
             `cursor: wait` that tell the user an upload is running. */
          submitClassName="upload-button"
          size="compact"
          busy={uploading}
          onClose={() => setWorkbookSelection(null)}
          onSubmit={handleWorkbookUpload}
        >
          {/*
            The select owns Enter: picking a worksheet with the keyboard and then
            pressing Enter must not submit the dialog from inside the dropdown.
            DialogShell already excludes `select` from its Enter handling.
          */}
          <label className="dataset-sort workbook-sheet-select">
            <span>Worksheet</span>
            <select
              value={workbookSelection.selected}
              onChange={(event) => setWorkbookSelection((current) => ({ ...current, selected: event.target.value }))}
              disabled={uploading}
            >
              {workbookSelection.sheets.map((sheet) => <option key={sheet} value={sheet}>{sheet}</option>)}
            </select>
          </label>
        </DialogShell>
      )}

      <footer className="page-footer">
        <span>VOZINSIGHT <span className="footer-separator">/</span> DATA ANALYTICS PLATFORM</span>
        <span>Turn Data Into Decisions.</span>
      </footer>
    </>
  );
}
