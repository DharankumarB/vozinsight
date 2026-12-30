import { useCallback, useEffect, useMemo, useState } from 'react';

import DialogShell from './DialogShell.jsx';
import {
  CONDITIONAL_DOMAINS,
  CONDITIONAL_RULE_TYPES,
  conditionalRuleGroup,
  conditionalStylePayload,
  conditionalStyleLabel,
  describeCellOrRange,
  emptyConditionalStyle,
  newRuleId,
  validateConditionalRule,
} from './worksheetMetadata.js';

/**
 * The conditional formatting manager.
 *
 * One dialog lists the rules, creates them, edits them, reorders their priority and
 * deletes them. It does **not** evaluate anything: the server computes which cells
 * match and returns them per row, so the grid is the preview. Reimplementing
 * matching here would mean two engines that could disagree, and the user would be
 * shown a highlight that then did not appear — or did not appear and then did.
 *
 * The style preview is therefore only a preview of *appearance*, which needs no
 * evaluation at all: it is a swatch painted with the chosen colours.
 */

const STYLE_TOGGLES = [
  { key: 'bold', label: 'Bold' },
  { key: 'italic', label: 'Italic' },
  { key: 'underline', label: 'Underline' },
  { key: 'strikethrough', label: 'Strikethrough' },
];

export function newConditionalDraft(range, priority, id) {
  return {
    id,
    type: 'greaterThan',
    domain: 'number',
    value1: '',
    value2: '',
    style: emptyConditionalStyle(),
    stopIfTrue: false,
    priority,
    startRow: range?.startRow ?? 0,
    endRow: range?.endRow ?? 0,
    startColumn: range?.startColumn ?? '',
    endColumn: range?.endColumn ?? '',
  };
}

/** The swatch painted for the style preview. */
export function stylePreviewCss(style) {
  const css = {};
  if (style?.fillColor) css.background = style.fillColor;
  if (style?.fontColor) css.color = style.fontColor;
  if (style?.bold) css.fontWeight = 700;
  if (style?.italic) css.fontStyle = 'italic';
  const decorations = [];
  if (style?.underline) decorations.push('underline');
  if (style?.strikethrough) decorations.push('line-through');
  if (decorations.length) css.textDecoration = decorations.join(' ');
  return css;
}

export default function ConditionalFormattingDialog({
  rules = [],
  columns = [],
  selectionRange = null,
  onCreate,
  onUpdate,
  onDelete,
  onReorder,
  onClose,
  busy = false,
  serverError = '',
}) {
  // Rules are shown highest priority first, which is the order they are applied in.
  const ordered = useMemo(
    () => [...rules].sort((left, right) => (left.priority ?? 0) - (right.priority ?? 0)),
    [rules],
  );

  const [mode, setMode] = useState(rules.length === 0 ? 'create' : 'view');
  const [selectedId, setSelectedId] = useState(ordered[0]?.id || '');
  const [draft, setDraft] = useState(() => (ordered[0]
    ? { ...ordered[0], style: { ...emptyConditionalStyle(), ...(ordered[0].style || {}) } }
    : newConditionalDraft(selectionRange, rules.length, 'rule-1')));
  const [error, setError] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const selected = rules.find((rule) => rule.id === selectedId) || null;

  useEffect(() => {
    if (selected && mode === 'view') {
      setDraft({ ...selected, style: { ...emptyConditionalStyle(), ...(selected.style || {}) } });
    }
  }, [selected, mode]);

  const group = conditionalRuleGroup(draft.type);

  const startCreate = useCallback(() => {
    setMode('create');
    setSelectedId('');
    setConfirmingDelete(false);
    setError('');
    setDraft(newConditionalDraft(selectionRange, rules.length, newRuleId('cf')));
  }, [selectionRange, rules.length]);

  const submit = useCallback(() => {
    const validation = validateConditionalRule(draft);
    if (!validation.ok) { setError(validation.message); return; }
    setError('');
    const payload = {
      ...draft,
      style: conditionalStylePayload(draft.style),
    };
    // The domain only applies to comparison rules; sending it on a text rule would
    // be meaningless, and sending it on a unary rule would be noise.
    if (group !== 'comparison') {
      delete payload.domain;
      delete payload.value1;
      delete payload.value2;
    } else if (draft.type !== 'between') {
      delete payload.value2;
    }
    if (mode === 'create') onCreate(payload);
    else onUpdate(payload);
  }, [draft, group, mode, onCreate, onUpdate]);

  const move = useCallback((direction) => {
    const index = ordered.findIndex((rule) => rule.id === selectedId);
    if (index === -1) return;
    const target = index + direction;
    if (target < 0 || target >= ordered.length) return;
    const next = [...ordered];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onReorder(next.map((rule) => rule.id));
  }, [ordered, selectedId, onReorder]);

  const position = ordered.findIndex((rule) => rule.id === selectedId);

  return (
    <DialogShell
      title={mode === 'create' ? 'New conditional rule' : 'Conditional formatting'}
      description="Rules highlight cells that match. The worksheet itself is the preview: matching is computed by the server and shown in the grid, so what you see is what the server evaluated."
      onClose={onClose}
      onSubmit={submit}
      submitLabel={mode === 'create' ? 'Create rule' : 'Save rule'}
      submitDisabled={busy}
      wide
    >
      {ordered.length > 0 ? (
        <>
          <label className="sheet-dialog-field">
            <span>Rules (highest priority first)</span>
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

          <div className="sheet-dialog-row">
            <button
              type="button"
              className="secondary-button"
              onClick={() => move(-1)}
              disabled={mode !== 'view' || position <= 0 || busy}
              title="Move this rule higher in priority"
            >
              Raise priority
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => move(1)}
              disabled={mode !== 'view' || position === -1 || position >= ordered.length - 1 || busy}
              title="Move this rule lower in priority"
            >
              Lower priority
            </button>
          </div>
        </>
      ) : null}

      {mode === 'view' && !selected ? (
        <p>Select a rule above, or choose “— choose a rule —” to create a new one.</p>
      ) : (
        <div className="rule-editor">
          <label className="sheet-dialog-field">
            <span>Range</span>
            <input
              type="text"
              className="sheet-dialog-input"
              value={describeCellOrRange(draft)}
              readOnly
              aria-readonly="true"
              data-testid="rule-range"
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
            <span>Rule type</span>
            <select
              className="sheet-dialog-input"
              value={draft.type}
              onChange={(event) => {
                const type = event.target.value;
                const nextGroup = conditionalRuleGroup(type);
                setDraft({
                  ...draft,
                  type,
                  // A between rule needs a second bound; the others do not use one.
                  value2: nextGroup === 'comparison' && type === 'between' ? draft.value2 : '',
                });
                setError('');
              }}
            >
              {CONDITIONAL_RULE_TYPES.map((entry) => (
                <option key={entry.value} value={entry.value}>{entry.label}</option>
              ))}
            </select>
          </label>

          {group === 'comparison' ? (
            <>
              <label className="sheet-dialog-field">
                <span>Compare as</span>
                <select
                  className="sheet-dialog-input"
                  value={draft.domain}
                  onChange={(event) => setDraft({ ...draft, domain: event.target.value })}
                >
                  {CONDITIONAL_DOMAINS.map((entry) => (
                    <option key={entry.value} value={entry.value}>{entry.label}</option>
                  ))}
                </select>
              </label>
              <div className="sheet-dialog-field">
                <span>{draft.type === 'between' ? 'Between / And' : 'Value'}</span>
                <div className="sheet-dialog-row">
                  <input
                    type={draft.domain === 'date' ? 'date' : draft.domain === 'number' ? 'number' : 'text'}
                    className="sheet-dialog-input"
                    value={draft.value1 ?? ''}
                    aria-label={draft.type === 'between' ? 'Lower bound' : 'Value'}
                    onChange={(event) => setDraft({ ...draft, value1: event.target.value })}
                  />
                  {draft.type === 'between' ? (
                    <input
                      type={draft.domain === 'date' ? 'date' : draft.domain === 'number' ? 'number' : 'text'}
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

          {group === 'text' ? (
            <label className="sheet-dialog-field">
              <span>Text</span>
              <input
                type="text"
                className="sheet-dialog-input"
                value={draft.value1 ?? ''}
                onChange={(event) => setDraft({ ...draft, value1: event.target.value })}
              />
            </label>
          ) : null}

          <fieldset className="sheet-dialog-fieldset">
            <legend>Format</legend>
            <div className="sheet-dialog-row">
              <label className="sheet-dialog-row">
                <span>Fill</span>
                <input
                  type="color"
                  value={draft.style.fillColor || '#000000'}
                  aria-label="Background colour"
                  onChange={(event) => setDraft({
                    ...draft,
                    style: { ...draft.style, fillColor: event.target.value },
                  })}
                />
              </label>
              <label className="sheet-dialog-row">
                <span>Text colour</span>
                <input
                  type="color"
                  value={draft.style.fontColor || '#000000'}
                  aria-label="Text colour"
                  onChange={(event) => setDraft({
                    ...draft,
                    style: { ...draft.style, fontColor: event.target.value },
                  })}
                />
              </label>
            </div>
            {STYLE_TOGGLES.map((toggle) => (
              <label key={toggle.key} className="sheet-dialog-row">
                <input
                  type="checkbox"
                  checked={draft.style[toggle.key] === true}
                  onChange={(event) => setDraft({
                    ...draft,
                    style: { ...draft.style, [toggle.key]: event.target.checked },
                  })}
                />
                <span>{toggle.label}</span>
              </label>
            ))}
          </fieldset>

          <div className="rule-preview" data-testid="rule-preview">
            <span className="rule-preview-label">Preview</span>
            <span className="rule-preview-sample" style={stylePreviewCss(draft.style)}>
              {conditionalStyleLabel(draft.style)}
            </span>
          </div>

          <label className="sheet-dialog-row">
            <input
              type="checkbox"
              checked={draft.stopIfTrue === true}
              onChange={(event) => setDraft({ ...draft, stopIfTrue: event.target.checked })}
            />
            <span>Stop processing further rules for a matching cell</span>
          </label>
        </div>
      )}

      {error ? <p className="sheet-modal-error" role="alert">{error}</p> : null}
      {serverError ? <p className="sheet-modal-error" role="alert">{serverError}</p> : null}

      {mode === 'view' && selected ? (
        <div className="table-delete">
          {confirmingDelete ? (
            <div className="table-delete-confirm">
              <p>
                Delete this rule? Cells keep their values and their permanent formatting — only the rule is removed.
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
