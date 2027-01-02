/**
 * DialogShell's keyboard behaviour.
 *
 * This shell already handled the two details that are easy to get wrong — Escape
 * on the document rather than on the dialog element, and Enter only from inside
 * the dialog — and both were found by tests rather than by reading. What it did
 * not have was a focus trap or focus restoration, so a keyboard user could tab
 * straight out of an open modal into the page behind it, and after dismissing the
 * dialog land back at the top of the document instead of on the control that
 * opened it.
 *
 * These tests cover the behaviours that were added, and re-assert the ones that
 * were already there so that adding a trap cannot quietly break Escape or Enter.
 */
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import DialogShell from './DialogShell.jsx';

afterEach(cleanup);

function renderDialog(overrides = {}) {
  const props = {
    title: 'Edit table',
    onClose: vi.fn(),
    onSubmit: vi.fn(),
    children: <input aria-label="Table name" />,
    ...overrides,
  };
  return { props, ...render(<DialogShell {...props} />) };
}

describe('focus management', () => {
  it('moves focus into the dialog when it opens', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
  });

  it('restores focus to the element that opened the dialog', async () => {
    /**
     * The dialog has to unmount on its own, leaving the opener in the tree.
     *
     * Calling `unmount()` on the whole render removes the button too, so the
     * restore correctly does nothing — the opener is detached, and focusing a
     * detached node is exactly the case the `isConnected` guard exists for. A
     * stateful wrapper reproduces what the application actually does: the dialog
     * closes, the page stays.
     */
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open dialog</button>
          {open && (
            <DialogShell title="Edit table" onClose={() => setOpen(false)} onSubmit={() => setOpen(false)}>
              <input aria-label="Table name" />
            </DialogShell>
          )}
        </>
      );
    }

    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open dialog' });
    opener.focus();
    expect(document.activeElement).toBe(opener);

    // Open, then close the way a user would.
    await userEvent.click(opener);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    // Focus goes back to the opener rather than being lost to <body>.
    expect(document.activeElement).toBe(opener);
  });

  it('does not throw when the opener was removed from the DOM while open', () => {
    // Deleting the row that opened a dialog is a normal thing to do. Focusing a
    // detached node throws in some browsers, so the restore has to check first.
    const { rerender } = render(
      <>
        <button type="button">Open dialog</button>
        <DialogShell title="Edit table" onClose={() => {}} onSubmit={() => {}}>
          <input aria-label="Table name" />
        </DialogShell>
      </>,
    );
    screen.getByRole('button', { name: 'Open dialog' }).focus();

    expect(() => {
      rerender(
        <DialogShell title="Edit table" onClose={() => {}} onSubmit={() => {}}>
          <input aria-label="Table name" />
        </DialogShell>,
      );
    }).not.toThrow();
  });
});

describe('the focus trap', () => {
  it('wraps forward from the last control to the first', async () => {
    const user = userEvent.setup();
    renderDialog();

    const dialog = screen.getByRole('dialog');
    const nameInput = screen.getByLabelText('Table name');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    const apply = screen.getByRole('button', { name: 'Apply' });

    // Walk to the last focusable control the way a user would.
    nameInput.focus();
    await user.tab();
    expect(document.activeElement).toBe(cancel);
    await user.tab();
    expect(document.activeElement).toBe(apply);

    // One more tab must not escape behind the backdrop.
    await user.tab();
    expect(document.activeElement).toBe(nameInput);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('wraps backward from the first control to the last', async () => {
    const user = userEvent.setup();
    renderDialog();

    const nameInput = screen.getByLabelText('Table name');
    const apply = screen.getByRole('button', { name: 'Apply' });

    nameInput.focus();
    await user.tab({ shift: true });

    expect(document.activeElement).toBe(apply);
  });

  it('keeps focus inside when tabbing from the dialog element itself', async () => {
    const user = userEvent.setup();
    renderDialog();

    // The dialog opens with focus on the dialog element, which is tabIndex -1 and
    // therefore not part of the tab order. Tabbing from there must land inside.
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    await user.tab();
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('never lets focus land outside the dialog', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Behind the modal</button>
        <DialogShell title="Edit table" onClose={() => {}} onSubmit={() => {}}>
          <input aria-label="Table name" />
        </DialogShell>
      </>,
    );

    const dialog = screen.getByRole('dialog');
    // Twelve tabs is more than enough to walk off the end and come back around.
    for (let i = 0; i < 12; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });
});

describe('the behaviours that must survive the trap', () => {
  it('still closes on Escape from anywhere, including outside the dialog', () => {
    const { props } = renderDialog();

    // Escape is handled on the document, not the dialog: a modal opened from a
    // ribbon button leaves focus on that button, and a dialog-scoped handler would
    // ignore the one key every user reaches for first.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('still submits on Enter from inside the dialog', () => {
    const { props } = renderDialog();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' });
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('still ignores Enter from outside the dialog', () => {
    // A keystroke meant for the grid must not confirm a dialog the user has not
    // looked at.
    const { props } = renderDialog();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('still lets a textarea own Enter', () => {
    const { props } = renderDialog({ children: <textarea aria-label="Notes" /> });
    fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'Enter' });
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('still closes on a backdrop click but not on a click inside the dialog', () => {
    const { props } = renderDialog();
    fireEvent.click(screen.getByRole('dialog'));
    expect(props.onClose).not.toHaveBeenCalled();

    fireEvent.click(document.querySelector('.sheet-dialog-backdrop'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('still does not submit when the primary action is disabled', () => {
    const { props } = renderDialog({ submitDisabled: true });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Apply' }).disabled).toBe(true);
  });
});

describe('the dialog surface', () => {
  it('is exposed as a modal dialog labelled by its title', () => {
    renderDialog({ title: 'Number format' });
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBe('Number format');
  });

  it('renders the optional description', () => {
    renderDialog({ description: 'Choose how numbers are displayed.' });
    expect(screen.getByText('Choose how numbers are displayed.')).toBeTruthy();
  });

  it('uses the wide size when asked', () => {
    renderDialog({ size: 'wide' });
    expect(screen.getByRole('dialog').className).toContain('sheet-dialog-wide');
  });

  it('uses the compact size for a confirmation', () => {
    renderDialog({ size: 'compact' });
    expect(screen.getByRole('dialog').className).toContain('sheet-dialog-compact');
  });

  it('carries no size modifier by default, so the five form dialogs are unchanged', () => {
    renderDialog({});
    const cls = screen.getByRole('dialog').className;
    expect(cls).toContain('sheet-dialog');
    expect(cls).not.toContain('sheet-dialog-wide');
    expect(cls).not.toContain('sheet-dialog-compact');
  });

  it('renders extra actions before the standard ones', () => {
    renderDialog({ extraActions: <button type="button">Reset</button> });
    const buttons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(buttons).toEqual(['Reset', 'Cancel', 'Apply']);
  });

  it('explains a disabled submit through its title', () => {
    renderDialog({ submitDisabled: true, submitDisabledReason: 'Enter a valid pattern' });
    expect(screen.getByRole('button', { name: 'Apply' }).getAttribute('title')).toBe('Enter a valid pattern');
  });
});

describe('DialogShell while an operation is in flight (busy)', () => {
  function busyHarness({ busy = true, label = 'Delete dataset' } = {}) {
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    const view = render(
      <DialogShell
        title="Delete this dataset?"
        description={<span><strong>Quarterly</strong> and its rows will be deleted.</span>}
        eyebrow="DATASET MANAGEMENT"
        submitLabel={label}
        submitVariant="danger"
        busy={busy}
        onClose={onClose}
        onSubmit={onSubmit}
      />,
    );
    return { ...view, onSubmit, onClose };
  }

  it('blocks Escape, because a deletion must not be dismissible mid-request', async () => {
    const { onClose } = busyHarness();
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('blocks the backdrop click', async () => {
    const { onClose } = busyHarness();
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    fireEvent.click(document.querySelector('.sheet-dialog-backdrop'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('disables Cancel, the third way out', async () => {
    busyHarness();
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    expect(screen.getByRole('button', { name: 'Cancel' }).disabled).toBe(true);
  });

  it('disables the destructive submit and keeps its busy label', async () => {
    const { onSubmit } = busyHarness({ label: 'Deleting…' });
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    const submit = screen.getByRole('button', { name: 'Deleting…' });
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    fireEvent.keyDown(document.querySelector('.sheet-dialog'), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('still swallows Escape while busy, so the page behind does not react', async () => {
    busyHarness();
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('allows every dismissal route once the operation finishes', async () => {
    const { rerender, onClose, onSubmit } = busyHarness({ busy: false });
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);

    expect(screen.getByRole('button', { name: 'Cancel' }).disabled).toBe(false);
    fireEvent.click(document.querySelector('.sheet-dialog-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete dataset' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    rerender(null);
  });

  it('renders the eyebrow and the danger variant', async () => {
    busyHarness({ busy: false });
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    expect(dialog.querySelector('.eyebrow').textContent).toBe('DATASET MANAGEMENT');
    const submit = screen.getByRole('button', { name: 'Delete dataset' });
    expect(submit.className).toContain('danger-button');
    expect(submit.className).not.toContain('primary-button');
  });

  it('accepts a description that is markup, not just a string', async () => {
    busyHarness({ busy: false });
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    expect(document.querySelector('.sheet-dialog').textContent).toContain('Quarterly');
  });

  it('appends extra submit classes without losing the variant skin', async () => {
    render(
      <DialogShell
        title="Choose a worksheet"
        submitLabel="Analyze worksheet"
        submitClassName="upload-button"
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    const submit = screen.getByRole('button', { name: 'Analyze worksheet' });
    // Both must be present: the variant is the skin, the modifier is the
    // behaviour on top of it. Dropping either is silent.
    expect(submit.className).toContain('primary-button');
    expect(submit.className).toContain('upload-button');
  });

  it('adds no trailing modifier class when none is given', async () => {
    renderDialog({});
    const submit = screen.getByRole('button', { name: 'Apply' });
    expect(submit.className.split(/\s+/)).toEqual(['primary-button']);
  });

  it('defaults to the primary variant and no eyebrow, as the five existing callers expect', async () => {
    render(
      <DialogShell title="Insert chart" description="Pick a range." submitLabel="Insert" onClose={vi.fn()} onSubmit={vi.fn()} />,
    );
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    expect(screen.getByRole('button', { name: 'Insert' }).className).toContain('primary-button');
    expect(document.querySelector('.sheet-dialog .eyebrow')).toBeNull();
  });
});
