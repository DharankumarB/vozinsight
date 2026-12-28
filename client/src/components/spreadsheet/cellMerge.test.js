import { describe, expect, it } from 'vitest';
import {
  buildMergeLookup,
  columnIndex,
  isSingleCellRange,
  mergeAt,
  mergeKey,
  overlappingRanges,
  rangesOverlap,
  sameMergeRange,
  selectionMergeRange,
  visibleColumnSpan,
} from './cellMerge.js';

const COLUMNS = ['Region', 'Country', 'City', 'Amount'];

const RANGE = { startRow: 2, endRow: 4, startColumn: 'Country', endColumn: 'City' };

describe('merge geometry', () => {
  it('keys every cell a merge covers to the rectangle that owns it', () => {
    const lookup = buildMergeLookup([RANGE], COLUMNS);
    expect(mergeAt(lookup, 2, 'Country')).toMatchObject({
      anchor: { rowIndex: 2, column: 'Country' },
      rowSpan: 3,
      colSpan: 2,
      covered: false,
    });
    // The anchor is not covered; every other cell in the rectangle is.
    expect(mergeAt(lookup, 2, 'City').covered).toBe(true);
    expect(mergeAt(lookup, 4, 'Country').covered).toBe(true);
    expect(mergeAt(lookup, 4, 'City').covered).toBe(true);
    expect(mergeAt(lookup, 5, 'Country')).toBeNull();
    expect(mergeAt(lookup, 2, 'Region')).toBeNull();
    expect(mergeAt(lookup, 2, 'Amount')).toBeNull();
  });

  it('ignores a range that names a column the worksheet does not have', () => {
    expect(buildMergeLookup([{ startRow: 0, endRow: 1, startColumn: 'Nope', endColumn: 'City' }], COLUMNS).size).toBe(0);
    expect(buildMergeLookup([{ startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Nope' }], COLUMNS).size).toBe(0);
  });

  it('ignores a range whose rows run backwards', () => {
    expect(buildMergeLookup([{ startRow: 4, endRow: 2, startColumn: 'Region', endColumn: 'City' }], COLUMNS).size).toBe(0);
  });

  it('tolerates a missing or malformed list', () => {
    expect(buildMergeLookup(undefined, COLUMNS).size).toBe(0);
    expect(buildMergeLookup(null, COLUMNS).size).toBe(0);
    expect(buildMergeLookup([null, 4, 'x'], COLUMNS).size).toBe(0);
    expect(buildMergeLookup([RANGE], undefined).size).toBe(0);
  });

  it('counts only the columns the grid actually draws', () => {
    expect(visibleColumnSpan(RANGE, COLUMNS, COLUMNS)).toBe(2);
    // A hidden column inside the rectangle must not leave a gap.
    expect(visibleColumnSpan(RANGE, COLUMNS, ['Region', 'Country', 'Amount'])).toBe(1);
    expect(visibleColumnSpan(RANGE, COLUMNS, ['Region', 'Amount'])).toBe(1);
    expect(visibleColumnSpan(RANGE, COLUMNS, [])).toBe(1);
  });

  it('detects overlap by shared cells, not by touching edges', () => {
    const index = columnIndex(COLUMNS);
    expect(rangesOverlap(RANGE, { startRow: 0, endRow: 1, startColumn: 'Country', endColumn: 'City' }, index)).toBe(false);
    expect(rangesOverlap(RANGE, { startRow: 1, endRow: 2, startColumn: 'Country', endColumn: 'City' }, index)).toBe(true);
    expect(rangesOverlap(RANGE, { startRow: 2, endRow: 4, startColumn: 'Region', endColumn: 'Country' }, index)).toBe(true);
    expect(rangesOverlap(RANGE, { startRow: 2, endRow: 4, startColumn: 'City', endColumn: 'Amount' }, index)).toBe(true);
    expect(rangesOverlap(RANGE, { startRow: 2, endRow: 4, startColumn: 'Region', endColumn: 'Region' }, index)).toBe(false);
    expect(rangesOverlap(RANGE, { startRow: 5, endRow: 6, startColumn: 'Region', endColumn: 'Amount' }, index)).toBe(false);
    // Names are compared by position, never alphabetically: "Region" sorts after
    // "Amount" as text but sits before it on screen, so these two ranges do not
    // overlap even though the name comparison would say they do.
    expect(rangesOverlap(
      { startRow: 0, endRow: 0, startColumn: 'Region', endColumn: 'Region' },
      { startRow: 0, endRow: 0, startColumn: 'Amount', endColumn: 'Amount' },
      index,
    )).toBe(false);
  });

  it('compares rectangles by their four corners', () => {
    expect(sameMergeRange(RANGE, { ...RANGE })).toBe(true);
    expect(sameMergeRange(RANGE, { ...RANGE, endRow: 5 })).toBe(false);
    expect(sameMergeRange(RANGE, null)).toBe(false);
    expect(sameMergeRange(null, RANGE)).toBe(false);
  });

  it('finds the existing merges a new rectangle would collide with', () => {
    const existing = [
      { startRow: 0, endRow: 1, startColumn: 'Region', endColumn: 'Region' },
      { startRow: 4, endRow: 5, startColumn: 'City', endColumn: 'Amount' },
    ];
    expect(overlappingRanges(existing, RANGE, COLUMNS)).toEqual([existing[1]]);
    expect(overlappingRanges(existing, { startRow: 8, endRow: 9, startColumn: 'Region', endColumn: 'Amount' }, COLUMNS)).toEqual([]);
    expect(overlappingRanges(null, RANGE, COLUMNS)).toEqual([]);
  });

  it('rejects a single cell, which has nothing to merge with', () => {
    expect(isSingleCellRange({ startRow: 1, endRow: 1, startColumn: 'Region', endColumn: 'Region' })).toBe(true);
    expect(isSingleCellRange({ startRow: 1, endRow: 1, startColumn: 'Region', endColumn: 'City' })).toBe(false);
    expect(isSingleCellRange({ startRow: 1, endRow: 2, startColumn: 'Region', endColumn: 'Region' })).toBe(false);
    expect(isSingleCellRange(null)).toBe(true);
  });

  it('turns a selection into a range addressed by rowIndex and column name', () => {
    const rows = [
      { id: 'a', rowIndex: 7, rowData: {} },
      { id: 'b', rowIndex: 8, rowData: {} },
      { id: 'c', rowIndex: 9, rowData: {} },
    ];
    const selection = { startRow: 0, startColumn: 1, endRow: 2, endColumn: 2 };
    expect(selectionMergeRange(selection, rows, COLUMNS)).toEqual({
      startRow: 7,
      endRow: 9,
      startColumn: 'Country',
      endColumn: 'City',
    });
    // A selection dragged backwards still describes the same rectangle.
    expect(selectionMergeRange({ startRow: 2, startColumn: 2, endRow: 0, endColumn: 1 }, rows, COLUMNS))
      .toEqual({ startRow: 7, endRow: 9, startColumn: 'Country', endColumn: 'City' });
  });

  it('returns no range when the selection falls outside the loaded rows', () => {
    expect(selectionMergeRange({ startRow: 0, startColumn: 0, endRow: 9, endColumn: 0 }, [], COLUMNS)).toBeNull();
    expect(selectionMergeRange(null, [{ rowIndex: 0 }], COLUMNS)).toBeNull();
    expect(selectionMergeRange({ startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 }, [{ rowIndex: 0 }], [])).toBeNull();
  });

  it('builds a lookup key that cannot collide between rows and columns', () => {
    expect(mergeKey(3, 'Region')).toBe('3|Region');
    expect(mergeKey(3, 'Region')).not.toBe(mergeKey(3, 'Regio'));
  });
});
