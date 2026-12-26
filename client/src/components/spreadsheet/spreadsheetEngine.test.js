import { describe, expect, it } from 'vitest';
import {
  applyPaste,
  buildFindMatches,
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
