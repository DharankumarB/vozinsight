import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_MERGE_RANGES,
  MergeError,
  affectedCells,
  anchorOf,
  buildMergeLookup,
  coveredCells,
  mergeKey,
  parseMergeRange,
  parseMergeRanges,
  rangesOverlap,
  sameMergeRange,
  sanitizeStoredRanges,
} from '../src/services/cellMerge.js';

/**
 * A merge is presentation, but it is still untrusted input: a rectangle that
 * named a column the worksheet does not have, or that overlapped another merge,
 * would make "which value is drawn here" ambiguous. These tests pin the
 * validation and the geometry the grid and the XLSX writer both rely on.
 */
const COLUMNS = ['Region', 'Country', 'City', 'Amount'];
const CONTEXT = { columns: COLUMNS, rowCount: 10 };

describe('merged cells', () => {
  it('accepts a well-formed rectangle and normalises its types', () => {
    assert.deepEqual(parseMergeRange({
      startRow: '2',
      endRow: 4,
      startColumn: 'Country',
      endColumn: 'City',
    }, { list: COLUMNS, index: new Map(COLUMNS.map((column, position) => [column, position])) }, 10), {
      startRow: 2,
      endRow: 4,
      startColumn: 'Country',
      endColumn: 'City',
    });
  });

  it('rejects a rectangle that names a column the worksheet does not have', () => {
    const order = { list: COLUMNS, index: new Map(COLUMNS.map((column, position) => [column, position])) };
    assert.throws(() => parseMergeRange({ startRow: 0, endRow: 1, startColumn: 'Nope', endColumn: 'City' }, order, 10), MergeError);
    assert.throws(() => parseMergeRange({ startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Nope' }, order, 10), MergeError);
  });

  it('rejects a rectangle whose rows or columns run backwards', () => {
    const order = { list: COLUMNS, index: new Map(COLUMNS.map((column, position) => [column, position])) };
    assert.throws(() => parseMergeRange({ startRow: 4, endRow: 2, startColumn: 'Region', endColumn: 'City' }, order, 10), /before startRow/);
    assert.throws(() => parseMergeRange({ startRow: 0, endRow: 1, startColumn: 'City', endColumn: 'Region' }, order, 10), /before startColumn/);
  });

  it('rejects a rectangle that reaches past the last row', () => {
    const order = { list: COLUMNS, index: new Map(COLUMNS.map((column, position) => [column, position])) };
    assert.throws(() => parseMergeRange({ startRow: 0, endRow: 10, startColumn: 'Region', endColumn: 'City' }, order, 10), /outside this worksheet/);
    assert.throws(() => parseMergeRange({ startRow: -1, endRow: 1, startColumn: 'Region', endColumn: 'City' }, order, 10), /non-negative/);
    assert.throws(() => parseMergeRange({ startRow: 0.5, endRow: 1, startColumn: 'Region', endColumn: 'City' }, order, 10), /whole number/);
  });

  it('rejects two rectangles that share a cell', () => {
    assert.throws(() => parseMergeRanges([
      { startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Country' },
      { startRow: 1, endRow: 2, startColumn: 'Country', endColumn: 'City' },
    ], CONTEXT), /cannot overlap/);
    // Touching edges are fine; only shared cells are a conflict.
    assert.deepEqual(parseMergeRanges([
      { startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Country' },
      { startRow: 2, endRow: 3, startColumn: 'Country', endColumn: 'City' },
    ], CONTEXT).length, 2);
  });

  it('compares columns by position, never by name', () => {
    const index = new Map(COLUMNS.map((column, position) => [column, position]));
    // "Region" sorts after "Amount" as text but sits before it on screen, so
    // these two single-cell ranges are disjoint.
    assert.equal(rangesOverlap(
      { startRow: 0, endRow: 0, startColumn: 'Region', endColumn: 'Region' },
      { startRow: 0, endRow: 0, startColumn: 'Amount', endColumn: 'Amount' },
      index,
    ), false);
    // A name comparison would have called these two overlapping.
    assert.equal(rangesOverlap(
      { startRow: 0, endRow: 0, startColumn: 'Region', endColumn: 'Amount' },
      { startRow: 0, endRow: 0, startColumn: 'Country', endColumn: 'City' },
      index,
    ), true);
  });

  it('rejects more merges than a worksheet may hold', () => {
    const many = Array.from({ length: MAX_MERGE_RANGES + 1 }, (_, position) => ({
      startRow: 0,
      endRow: 0,
      startColumn: 'Region',
      endColumn: 'Region',
      // each one has to be disjoint, so vary the row
    }));
    assert.throws(() => parseMergeRanges(many, CONTEXT), new RegExp(`at most ${MAX_MERGE_RANGES}`));
  });

  it('treats an absent or empty list as no merges', () => {
    assert.deepEqual(parseMergeRanges(undefined, CONTEXT), []);
    assert.deepEqual(parseMergeRanges(null, CONTEXT), []);
    assert.deepEqual(parseMergeRanges([], CONTEXT), []);
  });

  it('rejects a list that is not a list of rectangles', () => {
    assert.throws(() => parseMergeRanges('nope', CONTEXT), /must be an array/);
    assert.throws(() => parseMergeRanges([null], CONTEXT), MergeError);
    assert.throws(() => parseMergeRanges([{ startRow: 0, endRow: 0, startColumn: 'Region', endColumn: 'Region', extra: 1 }], CONTEXT), MergeError);
  });

  it('maps every covered cell to the rectangle that owns it', () => {
    const range = { startRow: 1, endRow: 3, startColumn: 'Country', endColumn: 'City' };
    const lookup = buildMergeLookup([range], COLUMNS);
    assert.equal(lookup.get(mergeKey(1, 'Country')).covered, false);
    assert.equal(lookup.get(mergeKey(1, 'Country')).rowSpan, 3);
    assert.equal(lookup.get(mergeKey(1, 'Country')).colSpan, 2);
    assert.equal(lookup.get(mergeKey(3, 'City')).covered, true);
    assert.equal(lookup.get(mergeKey(3, 'City')).anchor.column, 'Country');
    // Cells outside the rectangle are untouched.
    assert.equal(lookup.get(mergeKey(1, 'Region')), undefined);
    assert.equal(lookup.get(mergeKey(4, 'Country')), undefined);
  });

  it('reports the anchor as the only cell whose value a merge draws', () => {
    assert.deepEqual(anchorOf({ startRow: 2, endRow: 5, startColumn: 'City', endColumn: 'Amount' }), {
      rowIndex: 2,
      column: 'City',
    });
  });

  it('lists the covered cells, anchor excluded', () => {
    const range = { startRow: 0, endRow: 1, startColumn: 'Country', endColumn: 'City' };
    assert.deepEqual(coveredCells(range, {
      list: COLUMNS,
      index: new Map(COLUMNS.map((column, position) => [column, position])),
    }), [
      { rowIndex: 0, column: 'City' },
      { rowIndex: 1, column: 'Country' },
      { rowIndex: 1, column: 'City' },
    ]);
  });

  it('reports only the covered cells that actually hold something', () => {
    const range = { startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Amount' };
    const rows = new Map([
      [0, { rowData: { Region: 'anchor', Country: 'kept', City: '', Amount: null }, formulas: {} }],
      [1, { rowData: { Region: '', Country: '', City: 'x' }, formulas: { Amount: '=SUM(A1:A2)' } }],
    ]);
    const affected = affectedCells(range, CONTEXT, rows);
    assert.deepEqual(affected, [
      { rowIndex: 0, column: 'Country', value: 'kept', formula: null },
      { rowIndex: 1, column: 'City', value: 'x', formula: null },
      { rowIndex: 1, column: 'Amount', value: null, formula: '=SUM(A1:A2)' },
    ]);
  });

  it('reports nothing when the rectangle covers only empty cells', () => {
    const rows = new Map([[0, { rowData: { Region: 'anchor', Country: '', City: null }, formulas: {} }]]);
    assert.deepEqual(affectedCells(
      { startRow: 0, endRow: 0, startColumn: 'Region', endColumn: 'City' },
      CONTEXT,
      rows,
    ), []);
  });

  it('compares rectangles by their four corners', () => {
    const range = { startRow: 1, endRow: 2, startColumn: 'Country', endColumn: 'City' };
    assert.equal(sameMergeRange(range, { ...range }), true);
    assert.equal(sameMergeRange(range, { ...range, endRow: 3 }), false);
    assert.equal(sameMergeRange(range, null), false);
  });

  it('drops stored ranges that no longer validate instead of rendering them', () => {
    const stored = [
      { startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Country' },
      { startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Country' }, // duplicate
      { startRow: 0, endRow: 1, startColumn: 'Gone', endColumn: 'Country' }, // unknown column
      { startRow: 0, endRow: 99, startColumn: 'Region', endColumn: 'Country' }, // past the last row
      { startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Country', rogue: true }, // unreadable
      null,
      'nope',
    ];
    assert.deepEqual(sanitizeStoredRanges(stored, CONTEXT), [
      { startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Country' },
    ]);
    assert.deepEqual(sanitizeStoredRanges(undefined, CONTEXT), []);
  });
});
