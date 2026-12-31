import { describe, expect, it } from 'vitest';
import {
  MAX_COLUMN_WIDTH,
  MAX_ROW_HEIGHT,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  autoFitColumnWidth,
  autoFitRowHeight,
  buildRowHeightUpdates,
  wrappedLineCount,
} from './autoFit.js';

const COLUMNS = ['Name', 'Note'];

function row(rowIndex, data, formatting = {}) {
  return { id: `row-${rowIndex}`, rowIndex, rowData: data, formulas: {}, formatting };
}

describe('auto-fitting', () => {
  it('counts wrapped lines from the width the text has to fit into', () => {
    // 150px column, 16px padding, ~20 characters per line.
    expect(wrappedLineCount('', 150)).toBe(1);
    expect(wrappedLineCount('short', 150)).toBe(1);
    expect(wrappedLineCount('a'.repeat(40), 150)).toBe(2);
    expect(wrappedLineCount('a'.repeat(80), 150)).toBe(4);
    expect(wrappedLineCount('one\ntwo', 150)).toBe(2);
    expect(wrappedLineCount('a'.repeat(40), 40)).toBeGreaterThan(4);
  });

  it('never returns a row shorter than the grid minimum', () => {
    const target = row(0, { Name: 'x', Note: 'y' });
    expect(autoFitRowHeight(target, COLUMNS, { Name: 150, Note: 150 })).toBe(MIN_ROW_HEIGHT);
  });

  it('grows a row only for cells set to wrap', () => {
    const long = 'word '.repeat(40).trim();
    const unwrapped = row(0, { Name: long, Note: '' });
    expect(autoFitRowHeight(unwrapped, COLUMNS, { Name: 150, Note: 150 })).toBe(MIN_ROW_HEIGHT);

    const wrapped = row(0, { Name: long, Note: '' }, { Name: { wrap: 'wrap' } });
    expect(autoFitRowHeight(wrapped, COLUMNS, { Name: 150, Note: 150 })).toBeGreaterThan(MIN_ROW_HEIGHT);
  });

  it('clamps a very long wrapped value to the row height limit', () => {
    const huge = 'word '.repeat(4000).trim();
    const target = row(0, { Name: huge, Note: '' }, { Name: { wrap: 'wrap' } });
    expect(autoFitRowHeight(target, COLUMNS, { Name: 150, Note: 150 })).toBe(MAX_ROW_HEIGHT);
  });

  it('accounts for indentation, which leaves less room for the text', () => {
    const text = 'a'.repeat(60);
    const plain = row(0, { Name: text, Note: '' }, { Name: { wrap: 'wrap' } });
    const indented = row(0, { Name: text, Note: '' }, { Name: { wrap: 'wrap', indent: 5 } });
    expect(autoFitRowHeight(indented, COLUMNS, { Name: 150, Note: 150 }))
      .toBeGreaterThan(autoFitRowHeight(plain, COLUMNS, { Name: 150, Note: 150 }));
  });

  it('measures a formula cell by its calculated result', () => {
    const target = {
      id: 'r1', rowIndex: 0, rowData: { Name: 'stale', Note: '' },
      formulas: { Name: '=A1' }, formatting: { Name: { wrap: 'wrap' } },
    };
    const wide = 'word '.repeat(30).trim();
    const withResult = autoFitRowHeight(target, COLUMNS, { Name: 150, Note: 150 }, { r1: { Name: wide } });
    expect(withResult).toBeGreaterThan(MIN_ROW_HEIGHT);
    // Without a calculated result the formula text itself is what fits.
    const withoutResult = autoFitRowHeight(target, COLUMNS, { Name: 150, Note: 150 });
    expect(withoutResult).toBe(MIN_ROW_HEIGHT);
  });

  it('fits a column to its longest value and never below the minimum', () => {
    const rows = [row(0, { Name: 'a', Note: 'a much longer note value' }), row(1, { Name: 'bb', Note: 'x' })];
    const width = autoFitColumnWidth('Note', rows);
    expect(width).toBeGreaterThan(MIN_COLUMN_WIDTH);
    expect(width).toBeLessThan(MAX_COLUMN_WIDTH);
    expect(autoFitColumnWidth('Name', rows)).toBeLessThan(width);
    // The column's own header is part of what has to fit, so an empty column is
    // still as wide as its name — never narrower than the grid minimum.
    const empty = autoFitColumnWidth('Name', [row(0, { Name: '', Note: '' })]);
    expect(empty).toBeGreaterThanOrEqual(MIN_COLUMN_WIDTH);
    expect(empty).toBeLessThan(width);
  });

  it('measures a date column by the date the grid draws, not the stored ISO string', () => {
    // The grid shows `08-02-1968`; sizing the column against the 24-character ISO
    // string it is stored as would leave it needlessly wide.
    const rows = [row(0, { Name: '1968-02-08T00:00:00.000Z', Note: '' })];
    const fromStored = autoFitColumnWidth('Name', rows);
    const fromDrawn = autoFitColumnWidth('Name', [row(0, { Name: '08-02-1968', Note: '' })]);
    expect(fromStored).toBe(fromDrawn);
    // A value carrying a genuine time is not a date, so it is measured as stored.
    const timed = autoFitColumnWidth('Name', [row(0, { Name: '2021-08-09T14:30:00.000Z', Note: '' })]);
    expect(timed).toBeGreaterThan(fromStored);
  });

  it('measures a wrapped column by its longest word, not its longest line', () => {
    const rows = [row(0, { Name: 'a very long unwrapped value here', Note: '' }, { Name: { wrap: 'wrap' } })];
    const wrapped = autoFitColumnWidth('Name', rows);
    const unwrapped = autoFitColumnWidth('Name', [row(1, { Name: 'a very long unwrapped value here', Note: '' })]);
    expect(wrapped).toBeLessThan(unwrapped);
  });

  it('only reports rows whose height actually changes', () => {
    const rows = [row(0, { Name: 'short', Note: '' }), row(1, { Name: 'x', Note: '' })];
    const updates = buildRowHeightUpdates(rows, COLUMNS, { Name: 150, Note: 150 }, { 0: MIN_ROW_HEIGHT });
    expect(updates).toEqual({ 1: MIN_ROW_HEIGHT });
    expect(buildRowHeightUpdates(rows, COLUMNS, { Name: 150, Note: 150 }, { 0: MIN_ROW_HEIGHT, 1: MIN_ROW_HEIGHT })).toEqual({});
    expect(buildRowHeightUpdates([], COLUMNS, {})).toEqual({});
  });
});
