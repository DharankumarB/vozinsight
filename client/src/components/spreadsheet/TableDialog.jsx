import { useCallback, useEffect, useMemo, useState } from 'react';

import DialogShell from './DialogShell.jsx';
import { describeCellOrRange, TABLE_STYLES, validateTable } from './worksheetMetadata.js';

/**
 * The worksheet table dialog.
 *
 * A table is identity + range + presentation only. It stores no values, so creating
 * one, resizing it and deleting it never touches a cell — the values underneath are
 * exactly the same before and after. That is the property the tests assert, and it
 * is why the range editor is allowed to be generous: nothing it does can lose data.
 *
 * The dialog owns the whole list and sends it back, matching the server contract
 * where a PUT replaces everything. Deleting a table is therefore omitting it.
 */

const STRIPE_OPTIONS = [
  { key: 'showRowStripes', label: 'Banded rows' },
  { key: 'showColumnStripes', label: 'Banded columns' },
  { key: 'showFirstColumn', label: 'Emphasise first column' },
  { key: 'showLastColumn', label: 'Emphasise last column' },
];

/** Builds a blank table definition from a range. */
export function newTableDraft(range, id) {
  return {
    id,
    name: 'Table1',
    startRow: range?.startRow ?? 0,
    endRow: range?.endRow ?? 0,
    startColumn: range?.startColumn ?? '',
    endColumn: range?.endColumn ?? '',
    hasHeaders: true,
    style: 'medium2',
    showRowStripes: true,
    showColumnStripes: false,
    showFirstColumn: false,
    showLastColumn: false,
  };
}

export default function TableDialog({
  tables = [],
  columns = [],
  selectionRange = null,
  onCreate,
  onUpdate,
  onDelete,
  onClose,
  busy = false,
  serverError = '',
}) {
  const [selectedId, setSelectedId] = useState(tables[0]?.id || '');
  const [mode, setMode] = useState(tables.length === 0 ? 'create' : 'view');
  const [draft, setDraft] = useState(() => (tables[0]
    ? { ...tables[0] }
    : newTableDraft(selectionRange, 'table-1')));
  const [error, setError] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const selected = tables.find((table) => table.id === selectedId) || null;

  // Selecting a different table in the list must move the editor to it, otherwise
  // the form would keep showing the previous table's values while the list
  // highlighted another one.
  useEffect(() => {
    if (selected && mode === 'view') setDraft({ ...selected });
  }, [selected, mode]);

  const rangeLabel = useMemo(
    () => describeCellOrRange(draft),
    [draft.startRow, draft.endRow, draft.startColumn, draft.endColumn],
  );

  const startCreate = useCallback(() => {
    setMode('create');
    setSelectedId('');
    setError('');
    setConfirmingDelete(false);
    setDraft(newTableDraft(selectionRange, `table-${Date.now().toString(36)}`));
  }, [selectionRange]);

  const useSelection = useCallback(() => {
    if (!selectionRange) {
      setError('Select a range of cells in the grid first.');
      return;
    }
    setDraft((current) => ({ ...current, ...selectionRange }));
    setError('');
  }, [selectionRange]);

  const submit = useCallback(() => {
    const validation = validateTable(draft);
    if (!validation.ok) {
      setError(validation.message);
      return;
    }
    setError('');
    if (mode === 'create') onCreate(draft);
    else onUpdate(draft);
  }, [draft, mode, onCreate, onUpdate]);

  const confirmDelete = useCallback(() => {
    if (!selected) return;
    onDelete(selected);
    setConfirmingDelete(false);
  }, [selected, onDelete]);

  return (
    <DialogShell
      title={mode === 'create' ? 'Create table' : 'Tables'}
      description="A table is a named region of this worksheet. It stores no values, so creating, resizing or deleting one never changes a cell."
      onClose={onClose}
      onSubmit={submit}
      submitLabel={mode === 'create' ? 'Create table' : 'Save table'}
      submitDisabled={busy}
      wide
    >
      {tables.length > 0 ? (
        <label className="sheet-dialog-field">
          <span>Worksheet tables</span>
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
            {mode !== 'create' ? <option value="">— choose a table —</option> : null}
            {tables.map((table) => (
              <option key={table.id} value={table.id}>
                {table.name} · {describeCellOrRange(table)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {mode === 'create' && tables.length > 0 ? (
        <p className="sheet-dialog-note">
          {tables.length} table{tables.length === 1 ? '' : 's'} on this worksheet. A new table must not overlap an
          existing one.
        </p>
      ) : null}

      {mode === 'view' && !selected ? (
        <p>Select a table above, or choose “— choose a table —” to create a new one.</p>
      ) : (
        <div className="table-editor">
          <label className="sheet-dialog-field">
            <span>Table name</span>
            <input
              type="text"
              className="sheet-dialog-input"
              value={draft.name}
              onChange={(event) => { setDraft({ ...draft, name: event.target.value }); setError(''); }}
            />
          </label>

          <label className="sheet-dialog-field">
            <span>Range</span>
            <input
              type="text"
              className="sheet-dialog-input"
              value={rangeLabel}
              readOnly
              aria-readonly="true"
              data-testid="table-range"
            />
          </label>

          <div className="sheet-dialog-row">
            <button type="button" className="secondary-button" onClick={useSelection} disabled={!selectionRange}>
              Use current selection
            </button>
          </div>

          <label className="sheet-dialog-row">
            <input
              type="checkbox"
              checked={draft.hasHeaders !== false}
              onChange={(event) => setDraft({ ...draft, hasHeaders: event.target.checked })}
            />
            <span>The range has a header row</span>
          </label>

          <label className="sheet-dialog-field">
            <span>Style</span>
            <select
              className="sheet-dialog-input"
              value={draft.style}
              onChange={(event) => setDraft({ ...draft, style: event.target.value })}
            >
              {TABLE_STYLES.map((preset) => (
                <option key={preset.value} value={preset.value}>{preset.label}</option>
              ))}
            </select>
          </label>

          <fieldset className="sheet-dialog-fieldset">
            <legend>Table options</legend>
            {STRIPE_OPTIONS.map((option) => (
              <label key={option.key} className="sheet-dialog-row">
                <input
                  type="checkbox"
                  checked={draft[option.key] === true}
                  onChange={(event) => setDraft({ ...draft, [option.key]: event.target.checked })}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>

          {columns.length > 0 ? (
            <p className="sheet-dialog-note">
              Columns: {columns.slice(0, 8).join(', ')}{columns.length > 8 ? `, +${columns.length - 8} more` : ''}
            </p>
          ) : null}
        </div>
      )}

      {error ? <p className="sheet-modal-error" role="alert">{error}</p> : null}
      {serverError ? <p className="sheet-modal-error" role="alert">{serverError}</p> : null}

      {mode === 'view' && selected ? (
        <div className="table-delete">
          {confirmingDelete ? (
            <div className="table-delete-confirm">
              <p>
                Delete the table “{selected.name}”? The cells keep their values and their formatting — only the table
                definition is removed.
              </p>
              <div className="sheet-dialog-row">
                <button type="button" className="danger-button" onClick={confirmDelete} disabled={busy}>
                  Delete table
                </button>
                <button type="button" className="secondary-button" onClick={() => setConfirmingDelete(false)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="danger-button" onClick={() => setConfirmingDelete(true)} disabled={busy}>
              Delete table…
            </button>
          )}
        </div>
      ) : null}
    </DialogShell>
  );
}
