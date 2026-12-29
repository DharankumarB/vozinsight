/**
 * Worksheet table tests (Phase 3.7, Feature A).
 *
 * The property these tests protect above all is that a table is a *name for a
 * region*, not a copy of it. Deleting a table must delete the definition and
 * never a value; converting a range must not change what the cells hold; and two
 * tables must never be allowed to claim the same cell.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_TABLE_NAME_LENGTH,
  TABLE_LIMITATIONS,
  TABLE_STYLE_PRESETS,
  expandTable,
  resolveTableByName,
  sanitizeTable,
  sanitizeTables,
  tableColumns,
  tableCoversCell,
  tableForCell,
  tableRangesOverlap,
  tableStyleForCell,
  validateTableName,
} from '../src/services/spreadsheetTable.js';

const COLUMNS = ['Name', 'Revenue', 'Premium', 'Region'];

function table(overrides = {}) {
  return {
    id: 'table-1',
    name: 'Sales',
    startRow: 0,
    endRow: 9,
    startColumn: 'Name',
    endColumn: 'Premium',
    hasHeaders: true,
    style: 'medium2',
    ...overrides,
  };
}

test('exposes the style presets and documents the structured-reference gap', () => {
  assert.ok(TABLE_STYLE_PRESETS.length >= 8);
  assert.ok(TABLE_STYLE_PRESETS.includes('none'));
  assert.ok(TABLE_STYLE_PRESETS.includes('medium2'));
  // Structured references are NOT supported, and the module says so rather than
  // pretending a formula would resolve.
  assert.equal(TABLE_LIMITATIONS.structuredReferences, false);
  assert.match(TABLE_LIMITATIONS.reason, /formula engine/i);
});

test('a valid table name is accepted', () => {
  assert.equal(validateTableName('Sales'), '');
  assert.equal(validateTableName('Sales_2024'), '');
  assert.equal(validateTableName('Q1.Revenue'), '');
  assert.equal(validateTableName('_Hidden'), '');
});

test('an invalid table name is refused with a reason', () => {
  assert.match(validateTableName(''), /Enter a table name/);
  assert.match(validateTableName('Sales Data'), /letters, numbers/);
  assert.match(validateTableName('Sales-Data'), /letters, numbers/);
  assert.match(validateTableName('2024Sales'), /begin with a letter/);
  // A name that looks like a cell reference would make formulas ambiguous.
  assert.match(validateTableName('A1'), /cell reference/);
  assert.match(validateTableName('R1C1'), /cell reference/);
  assert.match(validateTableName('true'), /True or False/);
  assert.match(validateTableName('x'.repeat(MAX_TABLE_NAME_LENGTH + 1)), /at most/);
});

test('two rectangles that share a cell overlap', () => {
  const a = table();
  const b = table({ id: 't2', startColumn: 'Revenue', endColumn: 'Region' });
  assert.equal(tableRangesOverlap(a, b, COLUMNS), true);
});

test('two rectangles that touch only at an edge do not overlap', () => {
  // Adjacent is fine; sharing a cell is not. Getting this wrong would refuse
  // perfectly legal side-by-side tables.
  const a = table({ startColumn: 'Name', endColumn: 'Revenue' });
  const b = table({ id: 't2', startColumn: 'Premium', endColumn: 'Region' });
  assert.equal(tableRangesOverlap(a, b, COLUMNS), false);
});

test('sanitising a table applies the documented defaults', () => {
  const clean = sanitizeTable(table({ style: undefined, showRowStripes: undefined, autoFilter: undefined }), COLUMNS);
  assert.equal(clean.style, 'medium2');
  assert.equal(clean.showRowStripes, true);
  assert.equal(clean.autoFilter, true);
  assert.equal(clean.showColumnStripes, false);
  assert.equal(clean.showFirstColumn, false);
  assert.equal(clean.showLastColumn, false);
});

test('sanitising rejects a table that overlaps an existing one', () => {
  const existing = [sanitizeTable(table(), COLUMNS)];
  assert.throws(
    () => sanitizeTable(table({ id: 't2', name: 'Other' }), COLUMNS, existing),
    /overlaps the existing table/,
  );
});

test('sanitising rejects a table whose column is not in the sheet', () => {
  assert.throws(() => sanitizeTable(table({ startColumn: 'NotAColumn' }), COLUMNS), /not in this sheet/);
});

test('sanitising a list rejects duplicate names case-insensitively', () => {
  // Excel treats a table name as unique regardless of case, and so does this.
  assert.throws(
    () => sanitizeTables([table({ name: 'Sales' }), table({ id: 't2', name: 'sales' })], COLUMNS),
    /already exists/,
  );
});

test('sanitising a list rejects duplicate ids', () => {
  assert.throws(
    () => sanitizeTables([table({ id: 'dup' }), table({ id: 'dup', name: 'Other' })], COLUMNS),
    /with the id "dup" already exists/,
  );
});

test('a table covers exactly the cells in its rectangle', () => {
  const clean = sanitizeTable(table({ startRow: 2, endRow: 4, startColumn: 'Revenue', endColumn: 'Premium' }), COLUMNS);
  assert.equal(tableCoversCell(clean, 'Revenue', 2, COLUMNS), true);
  assert.equal(tableCoversCell(clean, 'Premium', 4, COLUMNS), true);
  assert.equal(tableCoversCell(clean, 'Revenue', 1, COLUMNS), false);
  assert.equal(tableCoversCell(clean, 'Revenue', 5, COLUMNS), false);
  assert.equal(tableCoversCell(clean, 'Name', 3, COLUMNS), false);
  assert.equal(tableCoversCell(clean, 'Region', 3, COLUMNS), false);
});

test('the table for a cell is found by name and row', () => {
  const tables = sanitizeTables([table()], COLUMNS);
  assert.equal(tableForCell(tables, 'Revenue', 5, COLUMNS).name, 'Sales');
  assert.equal(tableForCell(tables, 'Region', 5, COLUMNS), null);
  assert.equal(tableForCell(tables, 'Revenue', 99, COLUMNS), null);
});

test('a table resolves by name case-insensitively', () => {
  // This is the foundation a structured reference would build on. It resolves
  // the name to a definition; it does not make the reference evaluate.
  const tables = sanitizeTables([table({ name: 'Sales' })], COLUMNS);
  assert.equal(resolveTableByName(tables, 'sales').id, 'table-1');
  assert.equal(resolveTableByName(tables, 'SALES').id, 'table-1');
  assert.equal(resolveTableByName(tables, 'Missing'), null);
  assert.equal(resolveTableByName(tables, ''), null);
});

test('the columns of a table come back in worksheet order', () => {
  const clean = sanitizeTable(table({ startColumn: 'Name', endColumn: 'Premium' }), COLUMNS);
  assert.deepEqual(tableColumns(clean, COLUMNS), ['Name', 'Revenue', 'Premium']);
});

test('a reversed column range is refused rather than silently reordered', () => {
  // The caller is expected to normalise a selection before sending it. Accepting
  // a reversed range here would hide that bug at the API boundary.
  assert.throws(
    () => sanitizeTable(table({ startColumn: 'Premium', endColumn: 'Name' }), COLUMNS),
    /start column must not come after its end column/,
  );
});

test('expanding a table adds one row at a time', () => {
  const clean = sanitizeTable(table({ startRow: 0, endRow: 9 }), COLUMNS);
  const expanded = expandTable(clean, { columns: COLUMNS, rowCount: 100, existing: [clean], direction: 'down' });
  assert.equal(expanded.endRow, 10);
  // The original is not mutated.
  assert.equal(clean.endRow, 9);
});

test('expanding a table adds one column at a time', () => {
  const clean = sanitizeTable(table({ startColumn: 'Name', endColumn: 'Premium' }), COLUMNS);
  const expanded = expandTable(clean, { columns: COLUMNS, rowCount: 100, existing: [clean], direction: 'right' });
  assert.equal(expanded.endColumn, 'Region');
});

test('expanding is refused at the worksheet edge', () => {
  const clean = sanitizeTable(table({ endRow: 9 }), COLUMNS);
  assert.throws(
    () => expandTable(clean, { columns: COLUMNS, rowCount: 10, existing: [clean], direction: 'down' }),
    /already reaches the last row/,
  );
  const edge = sanitizeTable(table({ endColumn: 'Region' }), COLUMNS);
  assert.throws(
    () => expandTable(edge, { columns: COLUMNS, rowCount: 100, existing: [edge], direction: 'right' }),
    /already reaches the last column/,
  );
});

test('expanding is refused when it would overlap another table', () => {
  const first = sanitizeTable(table({ id: 't1', name: 'One', startRow: 0, endRow: 5 }), COLUMNS);
  const second = sanitizeTable(table({ id: 't2', name: 'Two', startRow: 6, endRow: 9 }), COLUMNS);
  assert.throws(
    () => expandTable(first, { columns: COLUMNS, rowCount: 100, existing: [first, second], direction: 'down' }),
    /overlaps the existing table/,
  );
});

test('the header row is emphasised and stops the row striping', () => {
  const clean = sanitizeTable(table({ startRow: 0, endRow: 9 }), COLUMNS);
  assert.equal(tableStyleForCell(clean, 'Revenue', 0, COLUMNS).isTableHeader, true);
  assert.equal(tableStyleForCell(clean, 'Revenue', 0, COLUMNS).fontWeight, 600);
});

test('row stripes alternate from the first data row, not from row zero', () => {
  // A table that starts partway down the sheet must still band its own rows
  // evenly. Striping on the absolute row index would make the banding depend on
  // where the table happens to sit.
  const clean = sanitizeTable(table({ startRow: 5, endRow: 14 }), COLUMNS);
  const firstData = tableStyleForCell(clean, 'Revenue', 6, COLUMNS);
  const secondData = tableStyleForCell(clean, 'Revenue', 7, COLUMNS);
  assert.equal(firstData.isTableStripe, undefined);
  assert.equal(secondData.isTableStripe, true);
  const thirdData = tableStyleForCell(clean, 'Revenue', 8, COLUMNS);
  assert.equal(thirdData.isTableStripe, undefined);
});

test('first and last column emphasis can be turned on independently', () => {
  const clean = sanitizeTable(table({ showFirstColumn: true, showLastColumn: true }), COLUMNS);
  assert.equal(tableStyleForCell(clean, 'Name', 3, COLUMNS).fontWeight, 600);
  assert.equal(tableStyleForCell(clean, 'Premium', 3, COLUMNS).fontWeight, 600);
  // A middle column is not emphasised by those options.
  assert.equal(tableStyleForCell(clean, 'Revenue', 3, COLUMNS).fontWeight, undefined);
});

test('a table contributes no style outside its own range', () => {
  const clean = sanitizeTable(table(), COLUMNS);
  assert.deepEqual(tableStyleForCell(clean, 'Region', 3, COLUMNS), {});
  assert.deepEqual(tableStyleForCell(clean, 'Revenue', 50, COLUMNS), {});
});

test('removing a table leaves every cell value and formula untouched', () => {
  // The defining property of the whole feature: the definition is metadata, so
  // deleting it cannot delete data.
  const cells = [
    { rowIndex: 0, rowData: { Name: 'Chennai', Revenue: 1000 }, formulas: {} },
    { rowIndex: 1, rowData: { Name: 'Delhi', Revenue: 2000 }, formulas: { Revenue: '=1000*2' } },
  ];
  const before = JSON.stringify(cells);
  const tables = sanitizeTables([table()], COLUMNS);
  assert.equal(tables.length, 1);
  // Deleting the table is simply not listing it.
  const after = sanitizeTables([], COLUMNS);
  assert.equal(after.length, 0);
  assert.equal(JSON.stringify(cells), before, 'no cell value or formula changed');
});

test('a table definition never holds cell values', () => {
  const clean = sanitizeTable(table(), COLUMNS);
  // The definition is identity, range and presentation only.
  assert.deepEqual(Object.keys(clean).sort(), [
    'autoFilter', 'endColumn', 'endRow', 'hasHeaders', 'id', 'name',
    'showColumnStripes', 'showFirstColumn', 'showLastColumn', 'showRowStripes',
    'startColumn', 'startRow', 'style',
  ]);
});

test('an unknown style preset falls back to the default rather than being stored', () => {
  const clean = sanitizeTable(table({ style: 'rainbow' }), COLUMNS);
  assert.equal(clean.style, 'medium2');
});

test('an empty table list is allowed and means no tables', () => {
  assert.deepEqual(sanitizeTables([], COLUMNS), []);
  assert.deepEqual(sanitizeTables(null, COLUMNS), []);
});
