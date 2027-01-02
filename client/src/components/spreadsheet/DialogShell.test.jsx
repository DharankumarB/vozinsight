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
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

  it('uses the wide variant when asked', () => {
    renderDialog({ wide: true });
    expect(screen.getByRole('dialog').className).toContain('sheet-dialog-wide');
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
