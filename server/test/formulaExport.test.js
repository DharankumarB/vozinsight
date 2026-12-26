import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { writeCsvExport, writeXlsxExport } from '../src/services/exportWriters.js';
import { calculateWorksheetFormulas } from '../src/services/formulaCalculator.js';

const TODAY = new Date('2024-06-15T00:00:00Z');

/**
 * A worksheet whose formula cells deliberately hold a WRONG raw value (999 /
 * "RAW"). Any export that leaks the raw value instead of the calculated result
 * fails these tests.
 */
function fixture() {
  const columns = ['key', 'qty', 'price', 'total', 'flag'];
  const rows = [
    {
      id: 'r1', rowIndex: 0,
      rowData: { key: 'a', qty: 2, price: 5, total: 999, flag: 'RAW' },
      formulas: { total: '=B1*C1', flag: '=IF(D1>10,"high","low")' },
    },
    {
      id: 'r2', rowIndex: 1,
      rowData: { key: 'b', qty: 3, price: 7, total: 999, flag: 'RAW' },
      formulas: { total: '=B2*C2', flag: '=IF(D2>10,"high","low")' },
    },
    {
      id: 'r3', rowIndex: 2,
      rowData: { key: 'c', qty: 4, price: 9, total: 999, flag: 'RAW' },
      formulas: { total: '=SUM(D1:D2)', flag: '=VLOOKUP("b",A1:C2,2,0)' },
    },
    {
      id: 'r4', rowIndex: 3,
      rowData: { key: 'd', qty: 0, price: 0, total: 999, flag: 'RAW' },
      formulas: { total: '=PMT(0.05/12,60,10000)', flag: '=XLOOKUP("a",A1:A2,B1:B2)' },
    },
    {
      id: 'r5', rowIndex: 4,
      rowData: { key: 'e', qty: 1, price: 1, total: 999, flag: 'RAW' },
      formulas: { total: '=YEAR(DATE(2024,3,5))', flag: '=CONCATENATE(A1,A2)' },
    },
  ];

  const { results } = calculateWorksheetFormulas({ columns, rows, today: TODAY });
  const formulaValues = Object.fromEntries(
    [...results.entries()].map(([rowIndex, values]) => [
      rows.find((row) => row.rowIndex === rowIndex).id,
      Object.fromEntries(values),
    ]),
  );
  return { columns, rows, formulaValues };
}

const columnTypes = new Map([
  ['key', 'string'],
  ['qty', 'number'],
  ['price', 'number'],
  ['total', 'number'],
  ['flag', 'string'],
]);

function tempPath(suffix) {
  return path.join(tmpdir(), `vozgrid-formula-export-${Date.now()}-${Math.random().toString(16).slice(2)}${suffix}`);
}

async function* iterate(rows) {
  for (const row of rows) yield row;
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

test('CSV export contains calculated results, never the raw stored values', async () => {
  const { columns, rows, formulaValues } = fixture();
  const filePath = tempPath('.csv');
  try {
    await writeCsvExport({ filePath, columns, columnTypes, rows: iterate(rows), formulaValues });
    const text = await readFile(filePath, 'utf8');
    const lines = text.trim().split(/\r?\n/);

    assert.deepEqual(lines[0], 'key,qty,price,total,flag');
    // Row 1: 2 * 5 = 10, IF -> low
    assert.deepEqual(lines[1].split(','), ['a', '2', '5', '10', 'low']);
    // Row 2: 3 * 7 = 21, IF -> high
    assert.deepEqual(lines[2].split(','), ['b', '3', '7', '21', 'high']);
    // Row 3: SUM of the two results above = 31, VLOOKUP -> 3
    assert.deepEqual(lines[3].split(','), ['c', '4', '9', '31', '3']);
    // Row 5: YEAR(DATE(2024,3,5)) = 2024, CONCATENATE -> ab
    assert.deepEqual(lines[5].split(','), ['e', '1', '1', '2024', 'ab']);
    // The financial result keeps full precision and is not the raw 999.
    const financialRow = lines[4].split(',');
    assert.ok(
      Math.abs(Number(financialRow[3]) - -188.7123364401099) < 1e-9,
      `expected full precision, got ${financialRow[3]}`,
    );
    assert.ok(!text.includes('999'), 'no raw formula value may leak into the export');
    assert.ok(!text.includes('RAW'), 'no raw placeholder may leak into the export');
  } finally {
    await rm(filePath, { force: true });
  }
});

test('a CSV export refuses to write a formula cell whose result is unknown', async () => {
  const { columns, rows } = fixture();
  const filePath = tempPath('.csv');
  try {
    await assert.rejects(
      () => writeCsvExport({ filePath, columns, columnTypes, rows: iterate(rows), formulaValues: {} }),
      /formula result is not available/i,
    );
  } finally {
    await rm(filePath, { force: true });
  }
});

/* ------------------------------------------------------------------ */
/* XLSX                                                                */
/* ------------------------------------------------------------------ */

test('XLSX export preserves the formula AND caches its calculated result', async () => {
  const { columns, rows, formulaValues } = fixture();
  const filePath = tempPath('.xlsx');
  try {
    await writeXlsxExport({ filePath, columns, columnTypes, rows: iterate(rows), formulaValues });

    // Reopen the workbook independently with ExcelJS and inspect the cells.
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.getWorksheet('Data');
    assert.ok(sheet, 'the Data worksheet exists');

    const expectations = [
      { row: 2, formula: 'B1*C1', result: 10 },
      { row: 3, formula: 'B2*C2', result: 21 },
      { row: 4, formula: 'SUM(D1:D2)', result: 31 },
      { row: 6, formula: 'YEAR(DATE(2024,3,5))', result: 2024 },
    ];

    for (const expectation of expectations) {
      const cell = sheet.getCell(expectation.row, 4); // column D = total
      assert.equal(cell.value.formula, expectation.formula, `row ${expectation.row} keeps its formula`);
      assert.equal(cell.value.result, expectation.result, `row ${expectation.row} caches its result`);
    }

    // Text results from IF / VLOOKUP / XLOOKUP / CONCATENATE.
    assert.deepEqual(sheet.getCell(2, 5).value, { formula: 'IF(D1>10,"high","low")', result: 'low' });
    assert.deepEqual(sheet.getCell(3, 5).value, { formula: 'IF(D2>10,"high","low")', result: 'high' });
    assert.deepEqual(sheet.getCell(4, 5).value, { formula: 'VLOOKUP("b",A1:C2,2,0)', result: 3 });
    assert.deepEqual(sheet.getCell(5, 5).value, { formula: 'XLOOKUP("a",A1:A2,B1:B2)', result: 2 });
    assert.deepEqual(sheet.getCell(6, 5).value, { formula: 'CONCATENATE(A1,A2)', result: 'ab' });

    // The financial formula is cached with full precision, not rounded.
    const financial = sheet.getCell(5, 4).value;
    assert.equal(financial.formula, 'PMT(0.05/12,60,10000)');
    assert.ok(Math.abs(financial.result - -188.7124) < 1e-4, `got ${financial.result}`);

    // Non-formula columns keep their original values and types.
    assert.equal(sheet.getCell(2, 1).value, 'a');
    assert.equal(sheet.getCell(2, 2).value, 2);
    assert.equal(sheet.getCell(2, 3).value, 5);
  } finally {
    await rm(filePath, { force: true });
  }
});

test('an XLSX export with no calculated result still writes the formula alone', async () => {
  const { columns, rows } = fixture();
  const filePath = tempPath('.xlsx');
  try {
    await writeXlsxExport({ filePath, columns, columnTypes, rows: iterate(rows), formulaValues: {} });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const cell = workbook.getWorksheet('Data').getCell(2, 4);
    assert.equal(cell.value.formula, 'B1*C1');
    // No fabricated cached value: the spreadsheet application calculates it.
    assert.equal(cell.value.result, undefined);
  } finally {
    await rm(filePath, { force: true });
  }
});

test('an error result is exported as a formula without a bogus cached value', async () => {
  const columns = ['qty', 'ratio'];
  const rows = [{
    id: 'r1', rowIndex: 0,
    rowData: { qty: 5, ratio: 999 },
    formulas: { ratio: '=A1/0' },
  }];
  const { results } = calculateWorksheetFormulas({ columns, rows, today: TODAY });
  const formulaValues = { r1: Object.fromEntries(results.get(0)) };
  const filePath = tempPath('.xlsx');
  try {
    await writeXlsxExport({ filePath, columns, columnTypes: new Map([['qty', 'number'], ['ratio', 'number']]), rows: iterate(rows), formulaValues });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const cell = workbook.getWorksheet('Data').getCell(2, 2);
    assert.equal(cell.value.formula, 'A1/0');
    assert.equal(cell.value.result, undefined, 'an error code must not be cached as a value');
  } finally {
    await rm(filePath, { force: true });
  }
});
