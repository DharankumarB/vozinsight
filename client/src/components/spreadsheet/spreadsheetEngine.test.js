import { describe, expect, it } from 'vitest';
import {
  applyPaste,
  buildFindMatches,
  cellDisplayValue,
  inferColumnType,
  isFormulaInput,
  buildReplaceUpdates,
  buildSafeReplaceUpdates,
  escapeRegExp,
  previousMatchIndex,
  clampSelection,
  columnIndex,
    columnLabel,
    displayDateOnly,
    displayValue,
  isCellSelected,
  nextSelection,
  normalizeSelection,
  parseClipboard,
  rangeAddress,
  selectionMatrix,
  serializeClipboard,
  typedValue,
} from './spreadsheetEngine.js';

describe('spreadsheet engine', () => {
  it('converts between column labels and indexes', () => {
    expect(columnLabel(0)).toBe('A');
    expect(columnLabel(25)).toBe('Z');
    expect(columnLabel(26)).toBe('AA');
    expect(columnLabel(701)).toBe('ZZ');
    expect(columnLabel(702)).toBe('AAA');
    expect(columnIndex('A')).toBe(0);
    expect(columnIndex('Z')).toBe(25);
    expect(columnIndex('AA')).toBe(26);
    expect(columnIndex('AAA')).toBe(702);
    expect(columnIndex('1')).toBe(-1);
  });

  it('round-trips tab-separated clipboard data', () => {
    const matrix = [['Name', 'Premium'], ['Asha', '120000'], ['Ravi', '95000']];
    const text = serializeClipboard(matrix);
    expect(text).toBe('Name\tPremium\nAsha\t120000\nRavi\t95000');
    expect(parseClipboard(text)).toEqual(matrix);
    expect(parseClipboard('a\tb\r\nc\td')).toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('detects typed cell values', () => {
    expect(typedValue('')).toEqual({ value: '', kind: 'blank' });
    expect(typedValue('42')).toEqual({ value: 42, kind: 'number' });
    expect(typedValue('-3.5')).toEqual({ value: -3.5, kind: 'number' });
    expect(typedValue('true')).toEqual({ value: true, kind: 'boolean' });
    expect(typedValue('FALSE')).toEqual({ value: false, kind: 'boolean' });
    expect(typedValue('2024-01-05').kind).toBe('date');
    expect(typedValue('North').kind).toBe('string');
    expect(displayValue(120000.5)).toBe('120000.5');
    expect(displayValue(true)).toBe('TRUE');
    expect(displayValue('')).toBe('');
  });

  it('normalizes, clamps, and tests selections', () => {
    const selection = normalizeSelection({ row: 4, column: 3 }, { row: 1, column: 0 });
    expect(selection).toEqual({ startRow: 1, startColumn: 0, endRow: 4, endColumn: 3 });
    expect(isCellSelected(selection, 2, 2)).toBe(true);
    expect(isCellSelected(selection, 0, 0)).toBe(false);
    expect(clampSelection(selection, 3, 2)).toEqual({ startRow: 1, startColumn: 0, endRow: 2, endColumn: 1 });
    expect(rangeAddress(selection, ['Name', 'Premium', 'Plan', 'Date'])).toBe('A2:D5');
  });

  it('finds matches across rows and columns', () => {
    const rows = [
      { id: '1', rowIndex: 0, rowData: { name: 'Asha', plan: 'Gold' } },
      { id: '2', rowIndex: 1, rowData: { name: 'Ravi', plan: 'Silver' } },
      { id: '3', rowIndex: 2, rowData: { name: 'Asha Rao', plan: 'Gold' } },
    ];
    const columns = ['name', 'plan'];
    expect(buildFindMatches(rows, columns, 'asha')).toHaveLength(2);
    expect(buildFindMatches(rows, columns, 'Asha', { caseSensitive: true })).toHaveLength(2);
    expect(buildFindMatches(rows, columns, 'Gold', { wholeCell: true })).toHaveLength(2);
    expect(buildFindMatches(rows, columns, 'missing')).toHaveLength(0);
    const matches = buildFindMatches(rows, columns, 'Gold');
    expect(buildReplaceUpdates(matches, 'Platinum')).toEqual([
      { rowId: '1', rowIndex: 0, column: 'plan', columnIndex: 1, value: 'Platinum' },
      { rowId: '3', rowIndex: 2, column: 'plan', columnIndex: 1, value: 'Platinum' },
    ]);
  });

  it('copies and pastes selected ranges', () => {
    const rows = [
      { id: '1', rowIndex: 0, rowData: { name: 'Asha', premium: 120000 } },
      { id: '2', rowIndex: 1, rowData: { name: 'Ravi', premium: 95000 } },
    ];
    const columns = ['name', 'premium'];
    const selection = { startRow: 0, startColumn: 0, endRow: 1, endColumn: 1 };
    expect(selectionMatrix(selection, rows, columns)).toEqual([['Asha', '120000'], ['Ravi', '95000']]);
    const updates = applyPaste({ startRow: 0, startColumn: 0, endRow: 1, endColumn: 1 }, [['X', '1'], ['Y', '2']], rows, columns);
    expect(updates).toEqual([
      { rowId: '1', rowIndex: 0, column: 'name', columnIndex: 0, value: 'X' },
      { rowId: '1', rowIndex: 0, column: 'premium', columnIndex: 1, value: '1' },
      { rowId: '2', rowIndex: 1, column: 'name', columnIndex: 0, value: 'Y' },
      { rowId: '2', rowIndex: 1, column: 'premium', columnIndex: 1, value: '2' },
    ]);
    expect(applyPaste(selection, [], rows, columns)).toEqual([]);
  });

  it('moves selections within grid bounds', () => {
    const selection = { startRow: 1, startColumn: 1, endRow: 1, endColumn: 1 };
    expect(nextSelection(selection, 1, 0, 3, 3)).toEqual({ startRow: 1, startColumn: 1, endRow: 2, endColumn: 1 });
    expect(nextSelection(selection, -5, 0, 3, 3)).toEqual({ startRow: 1, startColumn: 1, endRow: 0, endColumn: 1 });
    expect(nextSelection(selection, 0, 5, 3, 3)).toEqual({ startRow: 1, startColumn: 1, endRow: 1, endColumn: 2 });
  });
});

describe('formula cells', () => {
  it('treats only a leading equals sign as a formula', () => {
    expect(isFormulaInput('=SUM(A1:A3)')).toBe(true);
    expect(isFormulaInput('SUM(A1:A3)')).toBe(false);
    expect(isFormulaInput('=')).toBe(false);
    expect(isFormulaInput('001234')).toBe(false);
    expect(isFormulaInput(42)).toBe(false);
  });

  it('displays the calculated result for a formula cell', () => {
    const row = { id: 'r1', rowData: { total: 999 }, formulas: { total: '=A1*B1' } };
    expect(cellDisplayValue(row, 'total', { r1: { total: 42 } })).toBe('42');
  });

  it('never falls back to the raw value when a formula result is missing', () => {
    const row = { id: 'r1', rowData: { total: 999 }, formulas: { total: '=A1*B1' } };
    // The raw 999 must not be shown as if it were the formula result.
    expect(cellDisplayValue(row, 'total', {})).toBe('');
  });

  it('shows the raw value for a cell without a formula', () => {
    const row = { id: 'r1', rowData: { name: 'Asha' }, formulas: {} };
    expect(cellDisplayValue(row, 'name', {})).toBe('Asha');
  });
});

describe('date-only cell display', () => {
  const rowOf = (value) => ({ id: 'r1', rowData: { d: value }, formulas: {} });

  it('draws an imported ISO timestamp as a clean DD-MM-YYYY date', () => {
    expect(cellDisplayValue(rowOf('1968-02-08T00:00:00.000Z'), 'd', {})).toBe('08-02-1968');
    expect(cellDisplayValue(rowOf('2021-08-09T00:00:00.000Z'), 'd', {})).toBe('09-08-2021');
    expect(cellDisplayValue(rowOf('2021-08-03T00:00:00.000Z'), 'd', {})).toBe('03-08-2021');
  });

  it('draws a YYYY-MM-DD value as DD-MM-YYYY', () => {
    expect(cellDisplayValue(rowOf('2024-12-31'), 'd', {})).toBe('31-12-2024');
  });

  it('leaves a value carrying a genuine time alone', () => {
    // Collapsing it to a date would throw the time away.
    expect(cellDisplayValue(rowOf('2021-08-09T14:30:00.000Z'), 'd', {})).toBe(
      '2021-08-09T14:30:00.000Z',
    );
  });

  it('leaves text, numbers and booleans exactly as they were', () => {
    expect(cellDisplayValue(rowOf('Asha'), 'd', {})).toBe('Asha');
    expect(cellDisplayValue(rowOf(42), 'd', {})).toBe('42');
    expect(cellDisplayValue(rowOf(0.5), 'd', {})).toBe('0.5');
    expect(cellDisplayValue(rowOf(true), 'd', {})).toBe('TRUE');
    expect(cellDisplayValue(rowOf(null), 'd', {})).toBe('');
    // A number is never mistaken for an Excel serial date.
    expect(cellDisplayValue(rowOf(44421), 'd', {})).toBe('44421');
  });

  it('leaves an invalid date alone rather than inventing one', () => {
    expect(cellDisplayValue(rowOf('2021-02-30'), 'd', {})).toBe('2021-02-30');
    expect(cellDisplayValue(rowOf('not a date'), 'd', {})).toBe('not a date');
  });

  it('draws a date result from a formula as a date', () => {
    const formulaRow = { id: 'r1', rowData: { d: '' }, formulas: { d: '=DATE(2021,8,9)' } };
    expect(cellDisplayValue(formulaRow, 'd', { r1: { d: '2021-08-09T00:00:00.000Z' } })).toBe(
      '09-08-2021',
    );
  });

  it('keeps the raw stored value for the formula bar, the editor and the clipboard', () => {
    // `displayValue` is what those paths read. It must stay raw: reformatting there
    // would rewrite the stored value the moment a user committed an edit.
    const row = rowOf('1968-02-08T00:00:00.000Z');
    expect(displayValue(row.rowData.d)).toBe('1968-02-08T00:00:00.000Z');
  });

  it('copies the stored date, not the drawn one, so a paste cannot lose the value', () => {
    // The clipboard is not a display path: it carries what is stored. Drawing the
    // formatted date here would turn a copy into a destructive conversion.
    const rows = [
      { id: 'r1', rowIndex: 0, rowData: { d: '1968-02-08T00:00:00.000Z' }, formulas: {} },
    ];
    const matrix = selectionMatrix(
      { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 },
      rows,
      ['d'],
    );
    expect(matrix).toEqual([['1968-02-08T00:00:00.000Z']]);
  });

  it('never mutates the stored value', () => {
    const row = rowOf('1968-02-08T00:00:00.000Z');
    expect(cellDisplayValue(row, 'd', {})).toBe('08-02-1968');
    expect(row.rowData.d).toBe('1968-02-08T00:00:00.000Z');
  });

  it('exposes the same rendering through displayDateOnly', () => {
    expect(displayDateOnly('1968-02-08T00:00:00.000Z')).toBe('08-02-1968');
    expect(displayDateOnly('Asha')).toBe('Asha');
    expect(displayDateOnly(undefined)).toBe('');
  });
});

describe('pasting formulas', () => {
  const rows = [
    { id: 'r1', rowIndex: 0, rowData: { A: 'x' } },
    { id: 'r2', rowIndex: 1, rowData: { A: 'y' } },
  ];
  const columns = ['A', 'B'];

  it('attaches the source coordinates so relative references can be shifted', () => {
    const source = { startRow: 0, startColumn: 1, endRow: 0, endColumn: 1 };
    const target = { startRow: 1, startColumn: 1, endRow: 1, endColumn: 1 };
    const updates = applyPaste(target, [['=A1*2']], rows, columns, source);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      rowId: 'r2',
      column: 'B',
      columnIndex: 1,
      formula: '=A1*2',
      sourceRowIndex: 0,
      sourceColumnIndex: 1,
    });
  });

  it('does not treat a literal as a formula when pasting', () => {
    const updates = applyPaste(
      { startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 },
      [['001234']],
      rows,
      columns,
      { startRow: 1, startColumn: 0, endRow: 1, endColumn: 0 },
    );
    expect(updates[0].formula).toBeUndefined();
    expect(updates[0].value).toBe('001234');
  });
});

describe('inferColumnType', () => {
  it('detects numbers, dates, booleans and text from loaded rows', () => {
    const rows = [
      { rowData: { premium: 5000, date: '2024-01-15', flag: true, name: 'Chennai' } },
      { rowData: { premium: 7500.5, date: '2024-02-01', flag: false, name: 'Delhi' } },
    ];
    expect(inferColumnType(rows, 'premium')).toBe('number');
    expect(inferColumnType(rows, 'date')).toBe('date');
    expect(inferColumnType(rows, 'flag')).toBe('boolean');
    expect(inferColumnType(rows, 'name')).toBe('string');
  });

  it('ignores blanks and falls back to string for mixed columns', () => {
    const rows = [
      { rowData: { mixed: 42 } },
      { rowData: { mixed: '' } },
      { rowData: { mixed: null } },
      { rowData: { mixed: 'text' } },
    ];
    expect(inferColumnType(rows, 'mixed')).toBe('string');
    expect(inferColumnType([{ rowData: { blank: '' } }], 'blank')).toBe('string');
    expect(inferColumnType([], 'empty')).toBe('string');
  });
});

/**
 * Phase 3.7 Feature D — find and replace.
 *
 * The tests below exist because the shipped Find & Replace had a data-integrity
 * defect: replacing a matched cell sent a value with no formula field, and the
 * server responded by removing the formula. The value looked fine afterwards, so
 * nothing failed — the formula was simply gone.
 */
describe('find and replace — Phase 3.7', () => {
  const rows = [
    { id: 'r0', rowIndex: 0, rowData: { Name: 'Asha', Revenue: 1000 }, formulas: {} },
    { id: 'r1', rowIndex: 1, rowData: { Name: 'Asha Kumar', Revenue: 2000 }, formulas: { Revenue: '=1000*2' } },
    { id: 'r2', rowIndex: 2, rowData: { Name: 'Bala', Revenue: 3000 }, formulas: { Revenue: '=SUM(A1:A4)' } },
    { id: 'r3', rowIndex: 3, rowData: { Name: 'asha', Revenue: 4000 }, formulas: {} },
  ];
  const columns = ['Name', 'Revenue'];

  it('finds values by default and reports whether a match holds a formula', () => {
    const matches = buildFindMatches(rows, columns, 'Asha');
    expect(matches).toHaveLength(3);
    expect(matches.every((match) => match.hasFormula === false)).toBe(true);
  });

  it('searches the formula expression when asked', () => {
    const matches = buildFindMatches(rows, columns, 'SUM', { searchIn: 'formula' });
    expect(matches).toHaveLength(1);
    expect(matches[0].rowIndex).toBe(2);
    expect(matches[0].column).toBe('Revenue');
    expect(matches[0].hasFormula).toBe(true);
    // A plain value search must not find the same text inside a formula.
    expect(buildFindMatches(rows, columns, 'SUM')).toHaveLength(0);
  });

  it('searches the displayed form when asked', () => {
    const formatDisplayed = (column, value) => (typeof value === 'number' ? `₹${value}` : String(value ?? ''));
    const matches = buildFindMatches(rows, columns, '₹2000', { searchIn: 'displayed', formatDisplayed });
    expect(matches).toHaveLength(1);
    expect(matches[0].rowIndex).toBe(1);
  });

  it('skips formula cells rather than destroying their formula', () => {
    // This is the defect. Row 1 matches "Asha" in Name (no formula) and its
    // Revenue holds a formula, so a broad replace must not touch Revenue.
    const matches = buildFindMatches(rows, columns, 'Asha');
    const { updates, skipped } = buildSafeReplaceUpdates(matches, 'Replaced');
    expect(updates).toHaveLength(3);
    expect(skipped).toHaveLength(0);
    // No update may carry a formula-stripping write to a formula cell.
    expect(updates.every((update) => update.formula === undefined)).toBe(true);
  });

  it('refuses to replace a value in a cell that holds a formula', () => {
    // Row 1 Revenue is 2000 with a formula. Searching for 2000 finds it.
    const matches = buildFindMatches(rows, columns, '2000');
    expect(matches).toHaveLength(1);
    expect(matches[0].hasFormula).toBe(true);

    const { updates, skipped } = buildSafeReplaceUpdates(matches, '9999');
    expect(updates).toHaveLength(0);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toMatch(/formula/i);
    // The old, unsafe builder would have produced a write here; asserting that
    // the new one does not is the regression guard.
    expect(buildReplaceUpdates(matches, '9999')).toHaveLength(1);
  });

  it('replaces inside a formula when formula search is the mode', () => {
    const matches = buildFindMatches(rows, columns, 'SUM', { searchIn: 'formula' });
    const { updates, skipped } = buildSafeReplaceUpdates(matches, 'AVERAGE', {
      searchIn: 'formula',
      query: 'SUM',
    });
    expect(skipped).toHaveLength(0);
    expect(updates).toHaveLength(1);
    expect(updates[0].formula).toBe('=AVERAGE(A1:A4)');
    // The displayed value is carried through so the local row stays consistent.
    expect(updates[0].value).toBe('=SUM(A1:A4)');
  });

  it('never replaces in a formula cell when the mode is value', () => {
    const matches = buildFindMatches(rows, columns, 'SUM', { searchIn: 'formula' });
    const { updates } = buildSafeReplaceUpdates(matches, 'X', { searchIn: 'value' });
    expect(updates).toHaveLength(0);
  });

  it('respects hidden rows', () => {
    const hiddenRows = new Set([1]);
    const matches = buildFindMatches(rows, columns, 'Asha', { hiddenRows });
    expect(matches.map((match) => match.rowIndex)).toEqual([0, 3]);
  });

  it('respects rows a filter has excluded', () => {
    const filteredOut = new Set([3]);
    const matches = buildFindMatches(rows, columns, 'asha', { filteredOut });
    expect(matches.map((match) => match.rowIndex)).toEqual([0, 1]);
  });

  it('honours match case and whole cell together', () => {
    // Case-sensitive: only the lowercase "asha" in row 3.
    expect(buildFindMatches(rows, columns, 'asha', { caseSensitive: true })).toHaveLength(1);
    // Whole cell, case-insensitive: "Asha" and "asha" are the same cell content,
    // but "Asha Kumar" is not a whole-cell match.
    expect(buildFindMatches(rows, columns, 'Asha', { wholeCell: true })).toHaveLength(2);
    // Both together narrows it to the one exact match.
    expect(buildFindMatches(rows, columns, 'Asha', { wholeCell: true, caseSensitive: true })).toHaveLength(1);
  });

  it('wraps to the previous match', () => {
    expect(previousMatchIndex(0, 3)).toBe(2);
    expect(previousMatchIndex(2, 3)).toBe(1);
    expect(previousMatchIndex(1, 3)).toBe(0);
  });

  it('reports no previous match when there are no matches', () => {
    expect(previousMatchIndex(0, 0)).toBe(-1);
    expect(previousMatchIndex(0, -1)).toBe(-1);
  });

  it('escapes a literal query so a regex metacharacter cannot change the search', () => {
    // A query of "a.b" must match the literal text, not "axb".
    const escaped = escapeRegExp('a.b');
    expect(escaped).toBe('a\\.b');
    expect(escapeRegExp('1+1')).toBe('1\\+1');
  });
});
