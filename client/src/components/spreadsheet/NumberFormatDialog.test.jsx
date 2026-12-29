/**
 * The custom number format dialog.
 *
 * These tests exist because the dialog once threw while rendering and never
 * appeared at all: `SUPPORTED_TOKENS` is a keyed object, and mapping it as an
 * array raised `SUPPORTED_TOKENS.map is not a function`. A browser test noticed
 * the symptom (the dialog never opened) but could not name the cause, and it cost
 * a CI round trip. Rendering the component in jsdom names it immediately.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import NumberFormatDialog from './NumberFormatDialog.jsx';

// Without this each test would render on top of the last one, and every
// `getByRole` below would find several elements and fail for the wrong reason.
afterEach(() => {
  cleanup();
});

function setup(overrides = {}) {
  const onApply = vi.fn();
  const onCancel = vi.fn();
  render(
    <NumberFormatDialog
      dialog={{ pattern: '#,##0.00', negative: 'minus', zero: 'zero', locale: 'en-IN', position: 'prefix' }}
      onApply={onApply}
      onCancel={onCancel}
      {...overrides}
    />,
  );
  return { onApply, onCancel };
}

describe('the custom number format dialog', () => {
  it('renders at all, and lists every supported token', () => {
    setup();
    const dialog = screen.getByRole('dialog', { name: 'Custom number format' });
    expect(dialog).toBeTruthy();
    // The token list is the part that crashed: every kind must be present.
    const tokens = screen.getAllByRole('listitem', { hidden: true })
      .map((item) => item.querySelector('code')?.textContent);
    for (const kind of ['digit', 'decimal', 'group', 'percent', 'scientific', 'currency', 'date', 'time', 'colour', 'locale', 'condition', 'literal']) {
      expect(tokens, `the token list must show ${kind}`).toContain(kind);
    }
  });

  it('names the pattern field and starts from the pattern it was given', () => {
    setup();
    const input = screen.getByRole('textbox', { name: 'Custom number format pattern' });
    expect(input.value).toBe('#,##0.00');
  });

  it('offers a label for every locale, so no option is blank', () => {
    setup();
    const locale = screen.getByRole('combobox', { name: 'Number format locale' });
    const options = Array.from(locale.querySelectorAll('option'));
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      expect(option.textContent.trim(), `the option for ${option.value} must not be blank`).not.toBe('');
    }
    expect(locale.querySelector('option[value="en-IN"]').textContent).toBe('English (India)');
  });

  it('disables Apply and explains the refusal while the pattern is invalid', async () => {
    const user = userEvent.setup();
    setup();
    const input = screen.getByRole('textbox', { name: 'Custom number format pattern' });
    const apply = screen.getByRole('button', { name: 'Apply' });

    await user.clear(input);
    await user.type(input, '#,##0,');

    expect(apply.disabled).toBe(true);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/trailing comma/i);
  });

  it('re-enables Apply and shows a preview for a valid pattern', async () => {
    const user = userEvent.setup();
    setup();
    const input = screen.getByRole('textbox', { name: 'Custom number format pattern' });
    const apply = screen.getByRole('button', { name: 'Apply' });

    await user.clear(input);
    await user.type(input, '#,##0.00');

    expect(apply.disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    // The preview shows what the sample values will really look like.
    const preview = document.querySelector('.number-format-preview-list');
    expect(preview, 'a valid pattern must show a preview').not.toBeNull();
    expect(preview.textContent).toContain('12,34,567.89');
    // Zero and text are part of the preview: they are the cases a format gets wrong.
    expect(preview.textContent).toContain('0.00');
    expect(preview.textContent).toContain('text');
  });

  it('applies a custom format carrying only the properties that were chosen', async () => {
    const user = userEvent.setup();
    const { onApply } = setup();
    await user.click(screen.getByRole('button', { name: 'Apply' }));

    expect(onApply).toHaveBeenCalledTimes(1);
    // Defaults are not written: storing `locale: 'en-IN'` on every custom format
    // would make a later change to the default impossible to roll out.
    expect(onApply.mock.calls[0][0]).toEqual({ category: 'custom', pattern: '#,##0.00' });
  });

  it('carries a non-default negative style, zero style, locale and position', async () => {
    const user = userEvent.setup();
    const { onApply } = setup();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Negative number style' }), 'paren');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Zero number style' }), 'dash');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Number format locale' }), 'en-US');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Currency symbol position' }), 'suffix');
    await user.click(screen.getByRole('button', { name: 'Apply' }));

    expect(onApply.mock.calls[0][0]).toEqual({
      category: 'custom',
      pattern: '#,##0.00',
      negative: 'paren',
      zero: 'dash',
      locale: 'en-US',
      position: 'suffix',
    });
  });

  it('does not apply an invalid pattern', async () => {
    const user = userEvent.setup();
    const { onApply } = setup();
    const input = screen.getByRole('textbox', { name: 'Custom number format pattern' });
    await user.clear(input);
    await user.type(input, '"unterminated');

    expect(screen.getByRole('button', { name: 'Apply' }).disabled).toBe(true);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('cancels without applying', async () => {
    const user = userEvent.setup();
    const { onApply, onCancel } = setup();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('starts from the values it was given', () => {
    setup({
      dialog: { pattern: '#,##0.00;[Red]-#,##0.00', negative: 'redparen', zero: 'blank', locale: 'de-DE', position: 'suffix' },
    });
    expect(screen.getByRole('textbox', { name: 'Custom number format pattern' }).value).toBe('#,##0.00;[Red]-#,##0.00');
    expect(screen.getByRole('combobox', { name: 'Negative number style' }).value).toBe('redparen');
    expect(screen.getByRole('combobox', { name: 'Zero number style' }).value).toBe('blank');
    expect(screen.getByRole('combobox', { name: 'Number format locale' }).value).toBe('de-DE');
    expect(screen.getByRole('combobox', { name: 'Currency symbol position' }).value).toBe('suffix');
  });
});
