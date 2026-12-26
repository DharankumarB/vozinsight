import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ERROR_CODES,
  shiftCellReference,
  shiftFormulaReferences,
} from '../src/services/formulaEngine.js';
import {
  MAX_FORMULA_ROWS,
  calculateWorksheetFormulas,
  collectReferencedColumns,
  formulaCacheKey,
  getCachedWorksheetFormulas,
  isFormulaExpression,
  normalizeFormulaMap,
  setCachedWorksheetFormulas,
  toFormulaValuePayload,
} from '../src/services/formulaCalculator.js';

const TODAY = new Date('2024-06-15T00:00:00Z');

/* ------------------------------------------------------------------ */
/* Reference shifting (copy/paste)                                     */
/* ------------------------------------------------------------------ */

test('relative references shift on both axes when a formula is copied', () => {
  assert.equal(shiftFormulaReferences('=SUM(A1:A3)', { rowDelta: 1, colDelta: 1 }), '=SUM(B2:B4)');
  assert.equal(shiftFormulaReferences('=A1+B2', { rowDelta: 2, colDelta: 0 }), '=A3+B4');
});

test('absolute references never move', () => {
  assert.equal(
    shiftFormulaReferences('=SUM($A$1:$A$3)', { rowDelta: 5, colDelta: 5 }),
    '=SUM($A$1:$A$3)',
  );
});

test('mixed references move on exactly one axis', () => {
  assert.equal(
    shiftFormulaReferences('=$A1+A$1', { rowDelta: 1, colDelta: 1 }),
    '=$A2+B$1',
  );
});

test('string literals and function names are left alone', () => {
  assert.equal(
    shiftFormulaReferences('=IF(A1="A1",LOG10(A1),0)', { rowDelta: 1, colDelta: 1 }),
    '=IF(B2="A1",LOG10(B2),0)',
  );
});

test('a shift that leaves the sheet yields #REF!', () => {
  assert.equal(shiftFormulaReferences('=A1', { rowDelta: -1, colDelta: 0 }), '=#REF!');
  assert.equal(shiftCellReference('A1', { rowDelta: 0, colDelta: -1 }), '#REF!');
});

test('a zero shift returns the formula unchanged', () => {
  assert.equal(shiftFormulaReferences('=SUM(A1:A3)', { rowDelta: 0, colDelta: 0 }), '=SUM(A1:A3)');
});

/* ------------------------------------------------------------------ */
/* Worksheet calculation                                               */
/* ------------------------------------------------------------------ */

function worksheet() {
  return {
    columns: ['product', 'qty', 'price', 'total'],
    rows: [
      { rowIndex: 0, rowData: { product: 'A', qty: 2, price: 5, total: 0 }, formulas: { total: '=B1*C1' } },
      { rowIndex: 1, rowData: { product: 'B', qty: 3, price: 7, total: 0 }, formulas: { total: '=B2*C2' } },
      { rowIndex: 2, rowData: { product: 'C', qty: 4, price: 9, total: 0 }, formulas: { total: '=SUM(D1:D2)+B3*C3' } },
    ],
  };
}

test('formula cells evaluate against the worksheet stored values', () => {
  const { results } = calculateWorksheetFormulas({ ...worksheet(), today: TODAY });
  assert.equal(results.get(0).get('total'), 10);
  assert.equal(results.get(1).get('total'), 21);
  // D3 = SUM(D1:D2) + B3*C3 = 31 + 36 = 67, exercising a cross-row dependency.
  assert.equal(results.get(2).get('total'), 67);
});

test('results are returned per formula cell only', () => {
  const { results } = calculateWorksheetFormulas({ ...worksheet(), today: TODAY });
  assert.equal(results.size, 3);
  assert.deepEqual([...results.get(0).keys()], ['total']);
});

test('the stored raw value is never overwritten by a computed result', () => {
  const input = worksheet();
  const before = JSON.stringify(input.rows);
  calculateWorksheetFormulas({ ...input, today: TODAY });
  assert.equal(JSON.stringify(input.rows), before, 'the calculator must not mutate input rows');
  assert.equal(input.rows[0].rowData.total, 0, 'rowData keeps the uploaded value');
});

test('a formula that divides by zero reports #DIV/0! rather than a number', () => {
  const { results, errors } = calculateWorksheetFormulas({
    columns: ['qty', 'price', 'ratio'],
    rows: [{
      rowIndex: 0,
      rowData: { qty: 5, price: 0, ratio: 0 },
      formulas: { ratio: '=A1/B1' },
    }],
    today: TODAY,
  });
  assert.equal(results.get(0).get('ratio'), ERROR_CODES.DIV_ZERO);
  assert.equal(errors.get('0,2'), ERROR_CODES.DIV_ZERO);
});

test('a circular reference is reported as #CIRC! and does not hang', () => {
  const { results, errors } = calculateWorksheetFormulas({
    columns: ['a', 'b'],
    rows: [{
      rowIndex: 0,
      rowData: { a: 1, b: 2 },
      formulas: { a: '=B1', b: '=A1' },
    }],
    today: TODAY,
  });
  assert.equal(results.get(0).get('a'), ERROR_CODES.CIRC);
  assert.equal(results.get(0).get('b'), ERROR_CODES.CIRC);
  assert.equal(errors.get('0,0'), ERROR_CODES.CIRC);
});

test('an unknown function is reported as #NAME?', () => {
  const { results } = calculateWorksheetFormulas({
    columns: ['v', 'out'],
    rows: [{ rowIndex: 0, rowData: { v: 1, out: 0 }, formulas: { out: '=NOPE(A1)' } }],
    today: TODAY,
  });
  assert.equal(results.get(0).get('out'), ERROR_CODES.NAME);
});

test('a worksheet with no formulas returns no results', () => {
  const { results, skipped, formulaCells } = calculateWorksheetFormulas({
    columns: ['a'],
    rows: [{ rowIndex: 0, rowData: { a: 1 }, formulas: {} }],
    today: TODAY,
  });
  assert.equal(results.size, 0);
  assert.equal(skipped, false);
  assert.equal(formulaCells, 0);
});

test('an oversized worksheet is skipped with a reason instead of a partial answer', () => {
  const rows = Array.from({ length: MAX_FORMULA_ROWS + 1 }, (_, index) => ({
    rowIndex: index,
    rowData: { a: 1 },
    formulas: { a: '=1+1' },
  }));
  const { results, skipped, reason } = calculateWorksheetFormulas({
    columns: ['a'],
    rows,
    today: TODAY,
  });
  assert.equal(skipped, true);
  assert.equal(results.size, 0);
  assert.match(reason, /formulas are evaluated on read only up to/);
});

test('column order determines which column a reference points at', () => {
  const { results } = calculateWorksheetFormulas({
    columns: ['second', 'first', 'out'],
    rows: [{
      rowIndex: 0,
      rowData: { second: 'x', first: 7, out: 0 },
      formulas: { out: '=B1' },
    }],
    today: TODAY,
  });
  assert.equal(results.get(0).get('out'), 7);
});

test('a formula that fails to parse shows the error code, never an empty cell', () => {
  const { results } = calculateWorksheetFormulas({
    columns: ['out'],
    rows: [{ rowIndex: 0, rowData: { out: 'placeholder' }, formulas: { out: '=SUM(A1' } }],
    today: TODAY,
  });
  assert.notEqual(results.get(0).get('out'), '');
  assert.match(String(results.get(0).get('out')), /^#/);
});

/* ------------------------------------------------------------------ */
/* Payload and helper contracts                                        */
/* ------------------------------------------------------------------ */

test('toFormulaValuePayload maps row indexes to row ids', () => {
  const { results } = calculateWorksheetFormulas({ ...worksheet(), today: TODAY });
  const rowsById = new Map([[0, 'row-a'], [1, 'row-b'], [2, 'row-c']]);
  assert.deepEqual(toFormulaValuePayload(results, rowsById), {
    'row-a': { total: 10 },
    'row-b': { total: 21 },
    'row-c': { total: 67 },
  });
});

test('isFormulaExpression only treats a leading equals sign as a formula', () => {
  assert.equal(isFormulaExpression('=SUM(A1:A3)'), true);
  assert.equal(isFormulaExpression('SUM(A1:A3)'), false);
  assert.equal(isFormulaExpression('001234'), false);
  assert.equal(isFormulaExpression(''), false);
});

test('normalizeFormulaMap drops empty entries and adds the equals sign', () => {
  assert.deepEqual(
    normalizeFormulaMap({ a: 'SUM(A1:A3)', b: '', c: '=', d: '=A1', e: 5 }),
    { a: '=SUM(A1:A3)', d: '=A1' },
  );
  assert.deepEqual(normalizeFormulaMap(null), {});
});

/* ------------------------------------------------------------------ */
/* Column pruning and the calculation cache                            */
/* ------------------------------------------------------------------ */

test('collectReferencedColumns reports only the columns formulas actually read', () => {
  const referenced = collectReferencedColumns({
    columns: ['a', 'b', 'c', 'd'],
    rows: [
      { rowIndex: 0, rowData: {}, formulas: { c: '=A1+B1' } },
      { rowIndex: 1, rowData: {}, formulas: { d: '=SUM(A1:A2)' } },
    ],
  });
  assert.deepEqual([...referenced].sort((left, right) => left - right), [0, 1]);
});

test('collectReferencedColumns falls back to a full read when formulas cover every column', () => {
  const referenced = collectReferencedColumns({
    columns: ['a', 'b'],
    rows: [{ rowIndex: 0, rowData: {}, formulas: { a: '=A1+B1' } }],
  });
  assert.equal(referenced, null);
});

test('collectReferencedColumns falls back to a full read when a formula cannot be parsed', () => {
  const referenced = collectReferencedColumns({
    columns: ['a', 'b', 'c'],
    rows: [{ rowIndex: 0, rowData: {}, formulas: { a: '=SUM(A1' } }],
  });
  assert.equal(referenced, null);
});

test('collectReferencedColumns returns an empty set when there are no formulas', () => {
  const referenced = collectReferencedColumns({
    columns: ['a', 'b'],
    rows: [{ rowIndex: 0, rowData: {}, formulas: {} }],
  });
  assert.deepEqual([...referenced], []);
});

test('the calculation cache is keyed by dataset, worksheet and data version', () => {
  const key = formulaCacheKey({ datasetId: 'd1', sheetId: 's1', dataVersion: 7 });
  assert.equal(formulaCacheKey({ datasetId: 'd1', sheetId: 's1', dataVersion: 8 }), 'd1:s1:8');
  assert.equal(formulaCacheKey({ datasetId: 'd1', sheetId: null, dataVersion: 0 }), 'd1:default:0');

  const payload = { values: { r1: { a: 1 } }, skipped: false, reason: null, formulaCells: 1 };
  setCachedWorksheetFormulas(key, payload);
  assert.equal(getCachedWorksheetFormulas(key), payload);
  assert.equal(getCachedWorksheetFormulas('d1:s1:8'), null, 'a new data version must not reuse the old result');
});
