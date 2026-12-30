import { useCallback, useEffect, useState } from 'react';

import DialogShell from './DialogShell.jsx';

/**
 * Worksheet reordering.
 *
 * Move-up / move-down buttons rather than drag-and-drop. Drag-and-drop is a poor
 * fit here for three reasons that all matter: it is unusable from the keyboard, it
 * is unreliable on a touch screen, and a dropped element can land in a position the
 * user did not intend with no way to tell. Two buttons are unambiguous, and they
 * work for every input device.
 *
 * The whole ordered list is sent, not a single move. That matches the server
 * contract — one atomic write — and means a failed request cannot leave the
 * workbook half-reordered.
 */
export default function SheetReorderDialog({ sheets = [], onReorder, onClose, busy = false, serverError = '' }) {
  const [order, setOrder] = useState(() => sheets.map((sheet) => sheet.id));
  const [error, setError] = useState('');

  // The server is the source of truth for membership. If a sheet is created or
  // deleted while the dialog is open, the stale list would produce a reorder that
  // the server refuses, so it is reconciled here rather than surfaced as an error.
  useEffect(() => {
    setOrder((current) => {
      const known = new Set(sheets.map((sheet) => sheet.id));
      const kept = current.filter((id) => known.has(id));
      const added = sheets.map((sheet) => sheet.id).filter((id) => !kept.includes(id));
      return [...kept, ...added];
    });
  }, [sheets]);

  const move = useCallback((index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= order.length) return;
    setOrder((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setError('');
  }, [order.length]);

  const submit = useCallback(() => {
    if (order.length === 0) {
      setError('A workbook needs at least one worksheet.');
      return;
    }
    onReorder(order);
  }, [order, onReorder]);

  const byId = new Map(sheets.map((sheet) => [sheet.id, sheet]));
  const changed = order.join(',') !== sheets.map((sheet) => sheet.id).join(',');

  return (
    <DialogShell
      title="Reorder worksheets"
      description="The order here is the order of the worksheet tabs. It is stored, so it survives a reload."
      onClose={onClose}
      onSubmit={submit}
      submitLabel="Save order"
      submitDisabled={busy || order.length === 0}
      wide
    >
      {order.length <= 1 ? (
        <p>A workbook with one worksheet has nothing to reorder.</p>
      ) : (
        <ol className="sheet-reorder-list" data-testid="sheet-reorder-list">
          {order.map((id, index) => {
            const sheet = byId.get(id);
            return (
              <li key={id} className="sheet-reorder-item" data-testid={`sheet-reorder-item-${index}`}>
                <span className="sheet-reorder-name">
                  {sheet?.name || id}
                  {sheet?.isDefault ? <small>default</small> : null}
                </span>
                <span className="sheet-reorder-controls">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => move(index, -1)}
                    disabled={index === 0 || busy}
                    aria-label={`Move ${sheet?.name || id} earlier`}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => move(index, 1)}
                    disabled={index === order.length - 1 || busy}
                    aria-label={`Move ${sheet?.name || id} later`}
                  >
                    ↓
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {!changed && order.length > 1 ? (
        <p className="sheet-dialog-note">The order is unchanged.</p>
      ) : null}
      {error ? <p className="sheet-modal-error" role="alert">{error}</p> : null}
      {serverError ? <p className="sheet-modal-error" role="alert">{serverError}</p> : null}
    </DialogShell>
  );
}
