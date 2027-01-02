import { useCallback, useEffect, useRef } from 'react';

/**
 * The elements a keyboard user can tab to, in document order.
 *
 * Mirrors the browser's own tab order closely enough to be useful: links with an
 * href, enabled form controls, and anything explicitly made focusable. Elements
 * hidden with `display: none` or `visibility: hidden` are excluded because the
 * browser skips them too, and a trap that cycles onto an invisible control strands
 * focus where the user cannot see it.
 */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableWithin(node) {
  return [...node.querySelectorAll(FOCUSABLE)].filter((el) => {
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

/**
 * The common shell for a Phase 3.7 worksheet dialog.
 *
 * Five dialogs would otherwise each repeat the backdrop, the dialog element, the
 * title, the footer and the Escape handling, and they would drift apart. This owns
 * that once.
 *
 * Two details matter and both were found by tests rather than by reading:
 *
 * **Escape is handled on the document, not on the dialog element.** A keydown
 * handler on the dialog only fires when focus is already inside it, and a modal
 * opened from the ribbon leaves focus on the ribbon button. The result is a dialog
 * that ignores Escape — the one key every user reaches for first. Listening on the
 * document fixes it without trapping focus elsewhere.
 *
 * **Enter is still handled on the dialog.** Submitting on Enter from anywhere on the
 * page would let a keystroke meant for the grid confirm a dialog the user has not
 * looked at, so Enter only counts when the event came from inside the dialog.
 *
 * The backdrop closes only on a click that lands on the backdrop itself, never on
 * the dialog: a dialog whose body is wider than its content would otherwise close
 * when a user drags a text selection past the edge and releases outside.
 */
export default function DialogShell({
  title,
  description,
  /** Rendered above the title as a section marker, e.g. "DATASET MANAGEMENT". */
  eyebrow,
  onClose,
  onSubmit,
  submitLabel = 'Apply',
  submitDisabled = false,
  submitDisabledReason = '',
  /** `danger` for a destructive confirmation; `primary` for everything else. */
  submitVariant = 'primary',
  /**
   * Extra classes for the submit button, for modifiers that are not variants.
   *
   * `submitVariant` picks the skin; this appends to it. Migrating the dashboard's
   * worksheet picker dropped `.upload-button` in the first pass, which silently
   * cost that button its gold hover and its `cursor: wait` while analyzing — the
   * kind of loss that no test catches because the button still works.
   */
  submitClassName = '',
  /**
   * An operation is in flight, so the dialog must not be dismissed.
   *
   * This is a safety property, not a styling one. Deleting a dataset is not
   * reversible, and a dialog that could be closed mid-request would leave the
   * user unsure whether the deletion completed. `busy` therefore blocks Escape
   * and the backdrop click as well as disabling both buttons — all three routes
   * out of the dialog, so there is no way to dismiss it that bypasses the guard.
   */
  busy = false,
  extraActions = null,
  /**
   * How wide the dialog is: `compact` for a two-line confirmation, `default` for
   * a form, `wide` for a form with a table in it.
   *
   * These were three separate rules scattered across two stylesheets — the
   * dashboard's confirmations were 400px, the sheet dialogs 520px and 660px —
   * expressed as a boolean that could only reach one of them. Naming the three
   * sizes makes the choice explicit at the call site and keeps a confirmation
   * from inheriting the width of a chart editor.
   */
  size = 'default',
  children,
}) {
  /**
   * The single guarded close.
   *
   * Every dismissal route goes through this rather than calling `onClose`
   * directly, so the busy guard cannot be forgotten at one of them.
   */
  const requestClose = useCallback(() => {
    if (busy) return;
    onClose();
  }, [busy, onClose]);
  const dialogRef = useRef(null);

  // Focus moves into the dialog when it opens. Without this the first keystroke
  // still goes to whatever was focused underneath, which is how a modal stops being
  // modal from the keyboard's point of view.
  //
  // The element that had focus is remembered so it can be handed back on close.
  // Restoring focus is what makes Escape feel like "undo" rather than "jump": a
  // keyboard user who opens a dialog from a ribbon button and dismisses it should
  // land back on that button, ready to try again, not at the top of the document.
  useEffect(() => {
    const opener = document.activeElement;
    const node = dialogRef.current;
    if (node && typeof node.focus === 'function') {
      try {
        node.focus({ preventScroll: true });
      } catch {
        node.focus();
      }
    }
    return () => {
      // The opener may have been removed from the DOM while the dialog was open —
      // a row deleted, a menu closed. Focusing a detached node throws in some
      // browsers and silently does nothing in others, so check first.
      if (opener && opener.isConnected && typeof opener.focus === 'function') {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  // Tab is trapped inside the dialog.
  //
  // Without this, tabbing past the last control moves focus to whatever sits
  // behind the backdrop — a modal that a keyboard user can tab out of is not
  // modal. The trap only intervenes at the boundaries, so normal tab order inside
  // the dialog is untouched.
  useEffect(() => {
    const handleTab = (event) => {
      if (event.key !== 'Tab') return;
      const node = dialogRef.current;
      if (!node) return;

      const focusable = focusableWithin(node);
      if (focusable.length === 0) {
        // Nothing to move to: keep focus on the dialog itself rather than letting
        // it escape behind the backdrop.
        event.preventDefault();
        node.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        // Shift+Tab from the first control wraps to the last. Also wrap when focus
        // is on the dialog element itself, which is where it starts.
        if (active === first || active === node || !node.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || active === node || !node.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleTab);
    return () => document.removeEventListener('keydown', handleTab);
  }, []);

  // Escape belongs to the modal, wherever the user's focus currently is.
  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        // preventDefault still runs while busy: the keystroke belongs to the
        // dialog either way, it just must not dismiss it.
        requestClose();
      }
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [requestClose]);

  const handleKeyDown = useCallback((event) => {
    if (event.key !== 'Enter') return;
    const target = event.target;
    const tag = target?.tagName?.toLowerCase();
    // A textarea or a select owns Enter. So does an input that has explicitly opted
    // out by stopping propagation, which the list field does.
    if (tag === 'textarea' || tag === 'select') return;
    if (target?.dataset?.enterClaimed === 'true') return;
    event.preventDefault();
    if (!submitDisabled && !busy) onSubmit();
  }, [onSubmit, submitDisabled, busy]);

  return (
    <div className="sheet-dialog-backdrop" role="presentation" onClick={requestClose}>
      <div
        ref={dialogRef}
        className={['sheet-dialog', size === 'default' ? '' : `sheet-dialog-${size}`].filter(Boolean).join(' ')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
        {children}
        <div className="sheet-dialog-actions">
          {extraActions}
          <button type="button" className="secondary-button" onClick={requestClose} disabled={busy}>Cancel</button>
          <button
            type="button"
            className={[
              submitVariant === 'danger' ? 'danger-button' : 'primary-button',
              submitClassName,
            ].filter(Boolean).join(' ')}
            onClick={onSubmit}
            disabled={submitDisabled || busy}
            title={submitDisabled && submitDisabledReason ? submitDisabledReason : submitLabel}
          >
            {submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
