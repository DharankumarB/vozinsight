import { describe, expect, it } from 'vitest';
import {
  NUMBER_CATEGORIES,
  displayFormatted,
  formatValue,
  numberFormatOf,
  numberFormatPatch,
  sanitizeStoredNumberFormat,
} from './numberFormat.js';
import {
  buildPasteFormattingUpdates,
  replaceStylePatch,
  selectionStyleMatrix,
} from './cellStyle.js';

/**
 * Phase 3.6 — the client side of formatting consistency.
 *
 * The grid and the format dialog must draw the same string from the same value
 * and format, and a format must travel with a copy, replace exactly on a paste,
 * and restore exactly on an undo. These are the properties the phase is named
 * for; each one is asserted here rather than assumed.
 */

const CURRENCY_INR = { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' };

describe('one renderer, one interpretation', () => {
  it('draws the same string as the shared engine for every category', () => {
    const samples = {
      general: 1234.5,
      number: 1234.5,
      currency: 1234.5,
      accounting: 1234.5,
      percentage: 0.1234,
      date: '2024-12-31',
      time: '2024-12-31T14:30:00Z',
      scientific: 1234.5,
      fraction: 2.5,
      custom: 1234.5,
    };
    for (const category of NUMBER_CATEGORIES) {
      const numberFormat = category === 'custom'
        ? { category: 'custom', pattern: '#,##0.00' }
        : { category, decimals: 2 };
      // `displayFormatted` is the grid's path; `formatValue` is the engine's.
      // They are the same function underneath, and this asserts they stay that
      // way — a second renderer would fail here.
      expect(displayFormatted(samples[category], numberFormat))
        .toBe(formatValue(samples[category], 'auto', numberFormat));
    }
  });

  it('draws an Indian-grouped currency the way the engine does', () => {
    expect(displayFormatted(1234567.89, CURRENCY_INR)).toBe('₹12,34,567.89');
    expect(displayFormatted(1234567.89, CURRENCY_INR))
      .toBe(formatValue(1234567.89, 'auto', CURRENCY_INR));
  });

  it('falls back to the plain value when a cell carries no format', () => {
    expect(displayFormatted(1234567.89, null)).toBe('1234567.89');
    expect(displayFormatted('Chennai', null)).toBe('Chennai');
    expect(displayFormatted(true, null)).toBe('TRUE');
    expect(displayFormatted('', null)).toBe('');
    expect(displayFormatted(null, null)).toBe('');
    expect(displayFormatted(undefined, null)).toBe('');
  });

  it('falls back to the plain value when a stored format no longer validates', () => {
    // A document written by an older build must not put an unreadable format on
    // screen; it loses presentation and keeps the value.
    expect(displayFormatted(1234567.89, { category: 'currency', currency: 'XYZ' }))
      .toBe('1234567.89');
  });

  it('never mutates the value it is asked to draw', () => {
    const value = 1234567.891234;
    displayFormatted(value, CURRENCY_INR);
    expect(value).toBe(1234567.891234);
    const rowData = { Amount: 1234567.891234, Name: 'Chennai' };
    const before = JSON.stringify(rowData);
    displayFormatted(rowData.Amount, CURRENCY_INR);
    expect(JSON.stringify(rowData)).toBe(before);
  });

  it('reads a format back off a cell style, and refuses one that is invalid', () => {
    expect(numberFormatOf({ numberFormat: CURRENCY_INR })).toEqual(CURRENCY_INR);
    expect(numberFormatOf({})).toBeNull();
    expect(numberFormatOf(null)).toBeNull();
    expect(numberFormatOf({ numberFormat: { category: 'currency', currency: 'XYZ' } })).toBeNull();
  });

  it('builds a patch that carries the whole format, never a partial one', () => {
    // decimals, currency and grouping only mean something together.
    expect(numberFormatPatch(CURRENCY_INR)).toEqual({ numberFormat: CURRENCY_INR });
    // General removes the format rather than storing a no-op.
    expect(numberFormatPatch({ category: 'general' })).toEqual({ numberFormat: null });
    expect(numberFormatPatch(null)).toEqual({ numberFormat: null });
  });
});

describe('copy and paste carry formatting', () => {
  const rows = [
    { id: 'row-0', rowIndex: 0, formatting: { Amount: { bold: true, numberFormat: CURRENCY_INR } } },
    { id: 'row-1', rowIndex: 1, formatting: { Amount: { fillColor: '#fff3cd' } } },
  ];
  const columns = ['Amount', 'Name'];
  const selection = { startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 };

  it('copies the number format of every selected cell', () => {
    const matrix = selectionStyleMatrix(selection, rows, columns);
    expect(matrix).toHaveLength(2);
    expect(matrix[0][0].numberFormat).toEqual(CURRENCY_INR);
    expect(matrix[0][0].bold).toBe(true);
    // The second cell has no number format, and the matrix says so with an
    // empty object rather than inventing one.
    expect(matrix[1][0].numberFormat).toBeUndefined();
  });

  it('pastes the copied format onto the target range', () => {
    const matrix = selectionStyleMatrix(selection, rows, columns);
    const target = {
      startRow: 0, endRow: 1, startColumn: 0, endColumn: 0,
    };
    const updates = buildPasteFormattingUpdates(target, matrix, rows, columns);
    expect(updates).toHaveLength(2);
    expect(updates[0].column).toBe('Amount');
    expect(updates[0].style.numberFormat).toEqual(CURRENCY_INR);
    // The patch is a *replace*, so a property the source lacks is cleared
    // rather than left behind on the destination.
    expect(updates[0].style.bold).toBe(true);
    expect(updates[1].style.numberFormat).toBeNull();
  });

  it('clears the destination format when the source has none', () => {
    // Pasting plain text over a formatted cell must not leave the old format
    // behind, or the grid would show a number the user never chose.
    const matrix = [[{}], [{}]];
    const updates = buildPasteFormattingUpdates(selection, matrix, rows, columns);
    expect(updates[0].style.numberFormat).toBeNull();
    expect(updates[0].style.bold).toBeNull();
    expect(updates[1].style.fillColor).toBeNull();
  });

  it('pastes a format without touching the stored value', () => {
    // A formatting update carries no value field, so a paste of formatting can
    // never rewrite a cell's number.
    const matrix = selectionStyleMatrix(selection, rows, columns);
    const updates = buildPasteFormattingUpdates(selection, matrix, rows, columns);
    for (const update of updates) {
      expect(update).not.toHaveProperty('value');
      expect(update).not.toHaveProperty('formula');
    }
  });
});

describe('undo and redo restore the exact previous format', () => {
  it('builds an inverse that restores a format that was added', () => {
    const existing = { bold: true };
    const inverse = replaceStylePatch(existing);
    expect(inverse.numberFormat).toBeNull();
    expect(inverse.bold).toBe(true);
    // Applying the inverse removes the number format the change added.
    expect(inverse.numberFormat).toBeNull();
  });

  it('builds an inverse that removes a property the change had added', () => {
    // The inverse is a replace patch, not a copy of the old object, so a
    // property the change introduced is explicitly cleared.
    const existing = {};
    const inverse = replaceStylePatch(existing);
    for (const key of Object.keys(inverse)) {
      if (key === 'borders') continue;
      expect(inverse[key]).toBeNull();
    }
  });

  it('restores a nested border map exactly, side by side', () => {
    const existing = {
      borders: { top: { style: 'solid', color: '#1f6feb', width: 1 } },
    };
    const inverse = replaceStylePatch(existing);
    // A side the source does not carry is explicitly null, so the server's
    // border merge cannot leave a stale edge behind.
    expect(inverse.borders.top).toEqual({ style: 'solid', color: '#1f6feb', width: 1 });
    expect(inverse.borders.bottom).toBeNull();
    expect(inverse.borders.left).toBeNull();
    expect(inverse.borders.right).toBeNull();
  });

  it('round-trips a format through the sanitiser unchanged', () => {
    const stored = sanitizeStoredNumberFormat(CURRENCY_INR);
    expect(stored).toEqual(CURRENCY_INR);
    // And a format that fails validation is dropped, never partially kept.
    expect(sanitizeStoredNumberFormat({ category: 'currency', currency: 'INR', decimals: 99 }))
      .toBeNull();
  });
});
