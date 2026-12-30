import { useCallback, useEffect, useMemo, useState } from 'react';

import DialogShell from './DialogShell.jsx';
import {
  BETWEEN_OPERATORS,
  describeCellOrRange,
  newRuleId,
  splitListValues,
  VALIDATION_ERROR_STYLES,
  VALIDATION_OPERATORS,
  VALIDATION_TYPES,
  validateValidationRule,
} from './worksheetMetadata.js';

/**
 * The data validation manager.
 *
 * A validation rule is a constraint on what a cell may hold, and the server is the
 * authority: `updateSheetCells` runs the gate before it writes anything, so a value
 * that fails a `stop` rule never reaches the row. The client checks first only to
 * give an immediate answer — it must never be the only check, and this dialog never
 * claims to have validated anything the server has not.
 *
 * There is deliberately no custom-formula field. The backend has no such rule type,
 * because evaluating one safely would need a capability the formula engine does not
 * have. Offering the input would be a control that cannot work, and the dialog says
 * so instead of pretending.
 */

export function newValidationDraft(range, id) {
  return {
    id,
    type: 'whole',
    operator: 'between',
    value1: '',
    value2: '',
    listSource: '',
    allowBlank: true,
    errorStyle: 'stop',
    errorMessage: '',
    inputMessage: '',
    startRow: range?.startRow ?? 0,
    endRow: range?.endRow ?? 0,
    startColumn: range?.startColumn ?? '',
    endColumn: range?.endColumn ?? '',
  };
}

/** Turns a stored rule into the dialog's editable shape. */
export function ruleToDraft(rule) {
  return {
    ...rule,
    value1: rule.value1 ?? '',
    value2: rule.value2 ?? '',
    listSource: Array.isArray(rule.listValues) ? rule.listValues.join(', ') : '',
    errorMessage: rule.errorMessage || '',
    inputMessage: rule.inputMessage || '',
  };
}

/** Turns the dialog's editable shape back into the server's contract. */
export function draftToRule(draft) {
  const rule = {
    id: draft.id,
    startRow: draft.startRow,
    endRow: draft.endRow,
    startColumn: draft.startColumn,
    endColumn: draft.endColumn,
    type: draft.type,
    allowBlank: draft.allowBlank !== false,
    errorStyle: draft.errorStyle,
    errorMessage: draft.errorMessage?.trim() || null,
    inputMessage: draft.inputMessage?.trim() || null,
  };
  if (draft.type === 'list') {
    rule.listValues = splitListValues(draft.listSource);
    return rule;
  }
  if (draft.type === 'any') {
    return rule;
  }
  rule.operator = draft.operator;
  rule.value1 = draft.value1;
  if (BETWEEN_OPERATORS.includes(draft.operator)) rule.value2 = draft.value2;
  return rule;
}

export default function DataValidationDialog({
  rules = [],
  columns = [],
  selectionRange = null,
  onCreate,
  onUpdate,
  onDelete,
  onClose,
  busy = false,
  serverError = '',
}) {
  const ordered = useMemo(() => [...rules], [rules]);
  const [mode, setMode] = useState(ordered.length === 0 ? 'create' : 'view');
  const [selectedId, setSelectedId] = useState(ordered[0]?.id || '');
  const [draft, setDraft] = useState(() => (ordered[0]
    ? ruleToDraft(ordered[0])
    : newValidationDraft(selectionRange, newRuleId('dv'))));
  const [error, setError] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const selected = rules.find((rule) => rule.id === selectedId) || null;
  const typeEntry = VALIDATION_TYPES.find((entry) => entry.value === draft.type);
  const needsBounds = typeEntry?.needsOperand && BETWEEN_OPERATORS.includes(draft.operator);
  const listPreview = splitListValues(draft.listSource);

  useEffect(() => {
    if (selected && mode === 'view') setDraft(ruleToDraft(selected));
  }, [selected, mode]);

  const startCreate = useCallback(() => {
    setMode('create');
    setSelectedId('');
    setConfirmingDelete(false);
    setError('');
    setDraft(newValidationDraft(selectionRange, newRuleId('dv')));
  }, [selectionRange]);

  const submit = useCallback(() => {
    const validation = validateValidationRule(draft);
    if (!validation.ok) { setError(validation.message); return; }
    setError('');
    const payload = draftToRule(draft);
    if (mode === 'create') onCreate(payload);
    else onUpdate(payload);
  }, [draft, mode, onCreate, onUpdate]);

  const inputKind = typeEntry?.operandKind === 'date' ? 'date' : typeEntry?.operandKind === 'number' ? 'number' : 'text';

  return (
    <DialogShell
      title={mode === 'create' ? 'New validation rule' : 'Data validation'}
      description="Validation constrains what a cell may hold. The server enforces it on every write, so a rejected value is never stored."
      onClose={onClose}
      onSubmit={submit}
      submitLabel={mode === 'create' ? 'Create rule' : 'Save rule'}
      submitDisabled={busy}
      wide
    >
      {ordered.length > 0 ? (
        <label className="sheet-dialog-field">
          <span>Validation rules</span>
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
            {mode !== 'create' ? <option value="">— choose a rule —</option> : null}
            {ordered.map((rule) => (
              <option key={rule.id} value={rule.id}>
                {rule.type} · {describeCellOrRange(rule)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {mode === 'view' && !selected ? (
        <p>Select a rule above, or choose “— choose a rule —” to create a new one.</p>
      ) : (
        <div className="validation-editor">
          <label className="sheet-dialog-field">
            <span>Range</span>
            <input
              type="text"
              className="sheet-dialog-input"
              value={describeCellOrRange(draft)}
              readOnly
              aria-readonly="true"
              data-testid="validation-range"
            />
          </label>
          <div className="sheet-dialog-row">
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                if (!selectionRange) { setError('Select a range of cells in the grid first.'); return; }
                setDraft({ ...draft, ...selectionRange });
                setError('');
              }}
              disabled={!selectionRange}
            >
              Use current selection
            </button>
          </div>

          <label className="sheet-dialog-field">
            <span>Allow</span>
            <select
              className="sheet-dialog-input"
              value={draft.type}
              onChange={(event) => {
                const type = event.target.value;
                const next = VALIDATION_TYPES.find((entry) => entry.value === type);
                setDraft({
                  ...draft,
                  type,
                  // A list rule carries no operator, and an any-value rule carries
                  // no operand at all. Carrying a stale operator into a saved rule
                  // would make the server reject it.
                  operator: next?.operandKind === 'list' ? '' : (draft.operator || 'between'),
                  value1: next?.operandKind === 'list' || !next?.needsOperand ? '' : draft.value1,
                  value2: next?.operandKind === 'list' || !next?.needsOperand ? '' : draft.value2,
                });
                setError('');
              }}
            >
              {VALIDATION_TYPES.map((entry) => (
                <option key={entry.value} value={entry.value}>{entry.label}</option>
              ))}
            </select>
          </label>

          {typeEntry?.needsOperand && typeEntry.operandKind !== 'list' ? (
            <>
              <label className="sheet-dialog-field">
                <span>Data</span>
                <select
                  className="sheet-dialog-input"
                  value={draft.operator}
                  onChange={(event) => { setDraft({ ...draft, operator: event.target.value }); setError(''); }}
                >
                  {VALIDATION_OPERATORS.map((entry) => (
                    <option key={entry.value} value={entry.value}>{entry.label}</option>
                  ))}
                </select>
              </label>
              <div className="sheet-dialog-field">
                <span>{needsBounds ? 'Between / And' : 'Value'}</span>
                <div className="sheet-dialog-row">
                  <input
                    type={inputKind}
                    className="sheet-dialog-input"
                    value={draft.value1 ?? ''}
                    aria-label={needsBounds ? 'Lower bound' : 'Value'}
                    onChange={(event) => setDraft({ ...draft, value1: event.target.value })}
                  />
                  {needsBounds ? (
                    <input
                      type={inputKind}
                      className="sheet-dialog-input"
                      value={draft.value2 ?? ''}
                      aria-label="Upper bound"
                      onChange={(event) => setDraft({ ...draft, value2: event.target.value })}
                    />
                  ) : null}
                </div>
              </div>
            </>
          ) : null}

          {typeEntry?.operandKind === 'list' ? (
            <>
              <label className="sheet-dialog-field">
                <span>List values (comma separated)</span>
                <input
                  type="text"
                  className="sheet-dialog-input"
                  value={draft.listSource}
                  data-testid="validation-list-source"
                  onChange={(event) => { setDraft({ ...draft, listSource: event.target.value }); setError(''); }}
                />
              </label>
              {listPreview.length > 0 ? (
                <p className="sheet-dialog-note">
                  Dropdown: {listPreview.slice(0, 6).join(' · ')}{listPreview.length > 6 ? ` · +${listPreview.length - 6} more` : ''}
                </p>
              ) : null}
            </>
          ) : null}

          <label className="sheet-dialog-row">
            <input
              type="checkbox"
              checked={draft.allowBlank !== false}
              onChange={(event) => setDraft({ ...draft, allowBlank: event.target.checked })}
            />
            <span>Ignore blank cells</span>
          </label>

          <label className="sheet-dialog-field">
            <span>Input message</span>
            <input
              type="text"
              className="sheet-dialog-input"
              value={draft.inputMessage}
              data-testid="validation-input-message"
              onChange={(event) => setDraft({ ...draft, inputMessage: event.target.value })}
            />
          </label>

          <label className="sheet-dialog-field">
            <span>Error message</span>
            <input
              type="text"
              className="sheet-dialog-input"
              value={draft.errorMessage}
              data-testid="validation-error-message"
              onChange={(event) => setDraft({ ...draft, errorMessage: event.target.value })}
            />
          </label>

          <fieldset className="sheet-dialog-fieldset">
            <legend>When the value is invalid</legend>
            {VALIDATION_ERROR_STYLES.map((entry) => (
              <label key={entry.value} className="sheet-dialog-row">
                <input
                  type="radio"
                  name="validation-error-style"
                  checked={draft.errorStyle === entry.value}
                  onChange={() => setDraft({ ...draft, errorStyle: entry.value })}
                />
                <span>{entry.label} — {entry.description}</span>
              </label>
            ))}
          </fieldset>

          <p className="sheet-dialog-note">
            Custom formula validation is not available. It would have to be enforced on the server, where the formula
            engine cannot evaluate a per-cell expression, so a rule that could not be enforced is not offered.
          </p>
        </div>
      )}

      {error ? <p className="sheet-modal-error" role="alert">{error}</p> : null}
      {serverError ? <p className="sheet-modal-error" role="alert">{serverError}</p> : null}

      {mode === 'view' && selected ? (
        <div className="table-delete">
          {confirmingDelete ? (
            <div className="table-delete-confirm">
              <p>
                Delete this rule? Existing values are untouched — the rule only affects future writes.
              </p>
              <div className="sheet-dialog-row">
                <button type="button" className="danger-button" onClick={() => { onDelete(selected); setConfirmingDelete(false); }} disabled={busy}>
                  Delete rule
                </button>
                <button type="button" className="secondary-button" onClick={() => setConfirmingDelete(false)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="danger-button" onClick={() => setConfirmingDelete(true)} disabled={busy}>
              Delete rule…
            </button>
          )}
        </div>
      ) : null}
    </DialogShell>
  );
}
