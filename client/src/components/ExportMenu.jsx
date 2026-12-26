import { useEffect, useRef, useState } from 'react';
import { Check, Download, LoaderCircle, X } from 'lucide-react';
import { downloadExportJob, runExportWithProgress } from '../services/exportJobs.js';
import { isFilterSpecActive } from './filterEngine.js';

const SCOPES = [
  { value: 'filtered', label: 'Filtered records', description: 'Apply the active filters and sort' },
  { value: 'selected', label: 'Selected records', description: 'Only the records you selected' },
  { value: 'all', label: 'Complete dataset', description: 'Every stored record, ignoring filters' },
  { value: 'visible', label: 'Current visible table', description: 'The current page of the preview' },
];

const FORMATS = [
  { value: 'csv', label: 'CSV', description: 'Spreadsheet-ready text' },
  { value: 'xlsx', label: 'XLSX', description: 'Typed Excel workbook' },
  { value: 'pdf', label: 'PDF', description: 'Professional report' },
];

export default function ExportMenu({
  datasetId,
  filters,
  sort = [],
  columns = [],
  visiblePage = null,
  selectedRowIds = [],
  disabled = false,
  label = 'Export',
  sheetId = null,
}) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState('filtered');
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [downloaded, setDownloaded] = useState('');
  const containerRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    function handlePointer(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) setOpen(false);
    }
    function handleKey(event) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
      abortRef.current?.abort();
    };
  }, []);

  async function start(format) {
    if (running) return;
    setError('');
    setDownloaded('');
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const completed = await runExportWithProgress(datasetId, {
        format,
        scope,
        columns,
        filters,
        sort,
        rowIds: selectedRowIds,
        page: visiblePage?.page,
        limit: visiblePage?.limit,
        sheetId,
      }, {
        signal: controller.signal,
        onProgress: (next) => setJob(next),
      });
      setJob(completed);
      const filename = await downloadExportJob(datasetId, completed.id, completed.filename);
      setDownloaded(filename);
    } catch (requestError) {
      if (requestError.name !== 'AbortError') {
        setError(requestError.response?.data?.message || requestError.message || 'The export could not be completed.');
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  const progress = job?.progress || 0;
  const activeScope = SCOPES.find((entry) => entry.value === scope);

  return (
    <div className="export-menu" ref={containerRef}>
      <button
        type="button"
        className="secondary-button export-menu-trigger"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={disabled}
      >
        <Download size={14} aria-hidden="true" />
        {running ? 'Preparing…' : label}
      </button>
      {open && (
        <div className="export-menu-panel" role="menu" aria-label="Export options">
          <div className="export-menu-heading">
            <div><div className="eyebrow">EXPORT</div><strong>Choose records and format</strong></div>
            <button type="button" aria-label="Close export menu" onClick={() => setOpen(false)}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="export-menu-scopes">
            {SCOPES.map((entry) => {
              const unavailable = (entry.value === 'selected' && selectedRowIds.length === 0)
                || (entry.value === 'visible' && !visiblePage);
              return (
                <button
                  type="button"
                  key={entry.value}
                  className={scope === entry.value ? 'active' : ''}
                  onClick={() => setScope(entry.value)}
                  disabled={unavailable || running}
                  role="menuitemradio"
                  aria-checked={scope === entry.value}
                >
                  <span><strong>{entry.label}</strong><small>{unavailable ? 'Not available in this view' : entry.description}</small></span>
                  {scope === entry.value && <Check size={14} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <p className="export-menu-scope-note">
            {scope === 'all'
              ? 'Complete dataset exports ignore active filters.'
              : scope === 'filtered' && !isFilterSpecActive(filters)
                ? 'No filters are active, so this exports the complete dataset.'
                : `${activeScope?.label || 'Export'} uses backend data${columns.length ? ` and ${columns.length} selected column${columns.length === 1 ? '' : 's'}` : ''}.`}
          </p>
          <div className="export-menu-formats">
            {FORMATS.map((format) => (
              <button
                type="button"
                key={format.value}
                onClick={() => start(format.value)}
                disabled={running || (scope === 'selected' && selectedRowIds.length === 0)}
              >
                {running ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
                <span><strong>{format.label}</strong><small>{format.description}</small></span>
              </button>
            ))}
          </div>
          {(running || job) && (
            <div className="export-progress" role="status" aria-live="polite">
              <div className="export-progress-heading">
                <span>{running ? 'Preparing export…' : downloaded ? 'Download ready' : 'Export status'}</span>
                <strong>{progress}%</strong>
              </div>
              <div className="export-progress-track">
                <i style={{ width: `${Math.max(progress, running ? 4 : 0)}%` }} />
              </div>
              <p>
                {job
                  ? `${Number(job.processedRows || 0).toLocaleString()} of ${Number(job.totalRows || 0).toLocaleString()} rows processed${job.filename ? ` · ${job.filename}` : ''}`
                  : 'Starting background export…'}
              </p>
              {downloaded && <p className="export-progress-success">Downloaded {downloaded}.</p>}
            </div>
          )}
          {error && <p className="export-menu-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
