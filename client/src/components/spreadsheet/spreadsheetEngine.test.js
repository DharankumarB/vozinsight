import { describe, expect, it } from 'vitest';
import {
  applyPaste,
  buildFindMatches,
  cellDisplayValue,
  inferColumnType,
  isFormulaInput,
  buildReplaceUpdates,
  clampSelection,
  columnIndex,
  columnLabel,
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
