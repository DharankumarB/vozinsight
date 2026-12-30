import { useCallback, useEffect, useMemo, useState } from 'react';

import DialogShell from './DialogShell.jsx';
import {
  CHART_TYPES,
  describeCellOrRange,
  describeChartCoverage,
  extractChartPoints,
  newRuleId,
  validateChart,
} from './worksheetMetadata.js';

/**
 * The worksheet chart dialog.
 *
 * A chart definition stores **no data**: it names a range, a category column and
 * some series, and reads the worksheet's own rows every time it is drawn. That is
 * what makes a chart impossible to disagree with its source cells, and what makes
 * "update charts when source data changes" automatic rather than a synchronisation
 * problem to get wrong.
 *
 * The live preview uses the same reader as the server's chart extraction, so the
 * numbers the dialog shows are the numbers the chart will draw — including the rule
 * that a blank cell is skipped and counted, never plotted as zero.
 */

export function newChartDraft(range, columns, id) {
  const from = Math.max(0, columns.indexOf(range?.startColumn));
  const to = columns.indexOf(range?.endColumn);
  const inRange = columns.slice(from, (to === -1 ? columns.length - 1 : to) + 1);
  return {
    id,
    type: 'column',
    title: '',
    startRow: range?.startRow ?? 0,
    endRow: range?.endRow ?? 0,
    startColumn: range?.startColumn || columns[0] || '',
    endColumn: range?.endColumn || columns[columns.length - 1] || '',
    categoryColumn: inRange[0] || '',
    valueColumns: inRange.slice(1, 2),
    showLegend: true,
    width: 640,
    height: 360,
    anchorRow: (range?.endRow ?? 0) + 2,
    anchorColumn: 0,
  };
}

export default function ChartDialog({
  charts = [],
  columns = [],
  rows = [],
  selectionRange = null,
  onCreate,
  onUpdate,
  onDelete,
  onClose,
  busy = false,
  serverError = '',
}) {
  const [mode, setMode] = useState(charts.length === 0 ? 'create' : 'view');
  const [selectedId, setSelectedId] = useState(charts[0]?.id || '');
  const [draft, setDraft] = useState(() => (charts[0]
    ? { ...charts[0] }
    : newChartDraft(selectionRange, columns, newRuleId('chart'))));
  const [error, setError] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const selected = charts.find((chart) => chart.id === selectedId) || null;

  useEffect(() => {
    if (selected && mode === 'view') setDraft({ ...selected });
  }, [selected, mode]);

  // The columns inside the chosen range, which is what a series may use.
  const rangeColumns = useMemo(() => {
    const from = columns.indexOf(draft.startColumn);
    const to = columns.indexOf(draft.endColumn);
    if (from === -1 || to === -1 || from > to) return [];
    return columns.slice(from, to + 1);
  }, [columns, draft.startColumn, draft.endColumn]);

  const coverage = useMemo(() => describeChartCoverage(draft, rows), [draft, rows]);
  const preview = useMemo(() => extractChartPoints(draft, rows), [draft, rows]);

  const startCreate = useCallback(() => {
    setMode('create');
    setSelectedId('');
    setConfirmingDelete(false);
    setError('');
    setDraft(newChartDraft(selectionRange, columns, newRuleId('chart')));
  }, [selectionRange, columns]);

  const submit = useCallback(() => {
    const validation = validateChart(draft);
    if (!validation.ok) { setError(validation.message); return; }
    setError('');
    if (mode === 'create') onCreate(draft);
    else onUpdate(draft);
  }, [draft, mode, onCreate, onUpdate]);

  const toggleSeries = useCallback((column) => {
    setDraft((current) => {
      const has = current.valueColumns.includes(column);
      // A series cannot be the category column: it would plot the label as a number.
      if (!has && column === current.categoryColumn) return current;
      return {
        ...current,
        valueColumns: has
          ? current.valueColumns.filter((entry) => entry !== column)
          : [...current.valueColumns, column],
      };
    });
    setError('');
  }, []);

  return (
    <DialogShell
      title={mode === 'create' ? 'Insert chart' : 'Charts'}
      description="A chart reads this worksheet's own cells every time it is drawn. Editing the data updates the chart; there is no separate copy to fall out of step."
      onClose={onClose}
      onSubmit={submit}
      submitLabel={mode === 'create' ? 'Insert chart' : 'Save chart'}
      submitDisabled={busy}
      wide
    >
      {charts.length > 0 ? (
        <label className="sheet-dialog-field">
          <span>Worksheet charts</span>
          <select
            className="sheet-dialog-input"
            value={mode === 'create' ? '' : selectedId}
            onChange={(event) => {
              const id = event.target.value;
              setConfirmingDelete(false);
              setError('');
              if (id === '') startCreate();
              else { setMode('view'); setSelectedId(id); }
            }}
          >
            {mode !== 'create' ? <option value="">— choose a chart —</option> : null}
            {charts.map((chart) => (
              <option key={chart.id} value={chart.id}>
                {chart.type} · {chart.title || describeCellOrRange(chart)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {mode === 'view' && !selected ? (
        <p>Select a chart above, or choose “— choose a chart —” to create a new one.</p>
      ) : (
        <div className="chart-editor">
          <label className="sheet-dialog-field">
            <span>Chart type</span>
            <select
              className="sheet-dialog-input"
              value={draft.type}
              onChange={(event) => setDraft({ ...draft, type: event.target.value })}
            >
              {CHART_TYPES.map((entry) => (
                <option key={entry.value} value={entry.value}>{entry.label}</option>
              ))}
            </select>
          </label>

          <label className="sheet-dialog-field">
            <span>Title</span>
            <input
              type="text"
              className="sheet-dialog-input"
              value={draft.title}
              data-testid="chart-title"
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
          </label>

          <label className="sheet-dialog-field">
            <span>Source range</span>
            <input
              type="text"
              className="sheet-dialog-input"
              value={describeCellOrRange(draft)}
              readOnly
              aria-readonly="true"
              data-testid="chart-range"
            />
          </label>
          <div className="sheet-dialog-row">
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                if (!selectionRange) { setError('Select a range of cells in the grid first.'); return; }
                const from = columns.indexOf(selectionRange.startColumn);
                const to = columns.indexOf(selectionRange.endColumn);
                const inRange = from === -1 || to === -1 ? columns : columns.slice(Math.min(from, to), Math.max(from, to) + 1);
                setDraft({
                  ...draft,
                  ...selectionRange,
                  categoryColumn: inRange[0] || draft.categoryColumn,
                  valueColumns: inRange.slice(1, 2),
                });
                setError('');
              }}
              disabled={!selectionRange}
            >
              Use current selection
            </button>
          </div>

          <label className="sheet-dialog-field">
            <span>Category axis</span>
            <select
              className="sheet-dialog-input"
              value={draft.categoryColumn}
              onChange={(event) => {
                const categoryColumn = event.target.value;
                setDraft({
                  ...draft,
                  categoryColumn,
                  // Drop a series that is now the category column.
                  valueColumns: draft.valueColumns.filter((column) => column !== categoryColumn),
                });
                setError('');
              }}
            >
              {rangeColumns.map((column) => (
                <option key={column} value={column}>{column}</option>
              ))}
            </select>
          </label>

          <fieldset className="sheet-dialog-fieldset">
            <legend>Value series</legend>
            {rangeColumns.length === 0 ? (
              <p>The source range must contain at least two columns.</p>
            ) : (
              rangeColumns.map((column) => (
                <label key={column} className="sheet-dialog-row">
                  <input
                    type="checkbox"
                    checked={draft.valueColumns.includes(column)}
                    disabled={column === draft.categoryColumn}
                    onChange={() => toggleSeries(column)}
                  />
                  <span>{column}{column === draft.categoryColumn ? ' (category axis)' : ''}</span>
                </label>
              ))
            )}
          </fieldset>

          <label className="sheet-dialog-row">
            <input
              type="checkbox"
              checked={draft.showLegend !== false}
              onChange={(event) => setDraft({ ...draft, showLegend: event.target.checked })}
            />
            <span>Show legend</span>
          </label>

          <div className="chart-size">
            <label className="sheet-dialog-field">
              <span>Width</span>
              <input
                type="range"
                min={160}
                max={1200}
                step={20}
                value={draft.width}
                aria-label="Chart width"
                onChange={(event) => setDraft({ ...draft, width: Number(event.target.value) })}
              />
              <span className="chart-size-value">{draft.width}px</span>
            </label>
            <label className="sheet-dialog-field">
              <span>Height</span>
              <input
                type="range"
                min={120}
                max={800}
                step={20}
                value={draft.height}
                aria-label="Chart height"
                onChange={(event) => setDraft({ ...draft, height: Number(event.target.value) })}
              />
              <span className="chart-size-value">{draft.height}px</span>
            </label>
          </div>

          <div className="chart-preview" data-testid="chart-preview">
            <span className="chart-preview-label">{coverage}</span>
            {preview.points.slice(0, 3).map((point) => (
              <span key={point.rowIndex} className="chart-preview-point">
                {point.category}: {draft.valueColumns.map((column) => point.values[column]).join(', ')}
              </span>
            ))}
            {preview.points.length > 3 ? (
              <span className="chart-preview-more">+{preview.points.length - 3} more rows</span>
            ) : null}
          </div>
        </div>
      )}

      {error ? <p className="sheet-modal-error" role="alert">{error}</p> : null}
      {serverError ? <p className="sheet-modal-error" role="alert">{serverError}</p> : null}

      {mode === 'view' && selected ? (
        <div className="table-delete">
          {confirmingDelete ? (
            <div className="table-delete-confirm">
              <p>Delete this chart? The cells it reads are untouched — only the chart definition is removed.</p>
              <div className="sheet-dialog-row">
                <button type="button" className="danger-button" onClick={() => { onDelete(selected); setConfirmingDelete(false); }} disabled={busy}>
                  Delete chart
                </button>
                <button type="button" className="secondary-button" onClick={() => setConfirmingDelete(false)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="danger-button" onClick={() => setConfirmingDelete(true)} disabled={busy}>
              Delete chart…
            </button>
          )}
        </div>
      ) : null}
    </DialogShell>
  );
}
