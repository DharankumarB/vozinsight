import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import {
  writeCsvExport,
  writePdfExport,
  writeXlsxExport,
} from '../src/services/exportWriters.js';

async function withTempFile(extension, run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'vozinsight-writer-'));
  const filePath = path.join(directory, `export.${extension}`);
  try {
    await run(filePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function* rowsOf(rows) {
  for (const row of rows) {
    yield {
      id: String(row.index),
      rowIndex: row.index,
      rowData: row,
      // `formatting` sits beside `rowData` on a stored document, exactly as it
      // does for the formatting, merge and number-format exports.
      formatting: row.formatting,
    };
  }
}

const columnTypes = new Map([
  ['name', 'string'],
  ['amount', 'number'],
  ['recorded', 'date'],
  ['active', 'boolean'],
]);

const sampleRows = [
  { index: 0, name: 'North', amount: '100.25', recorded: '2024-01-05', active: 'true' },
  { index: 1, name: '=1+1', amount: '', recorded: '', active: 'false' },
];

test('writes a typed CSV export with readable dates and formula protection', async () => {
  await withTempFile('csv', async (filePath) => {
    await writeCsvExport({
      filePath,
      columns: ['name', 'amount', 'recorded', 'active'],
      columnTypes,
      rows: rowsOf(sampleRows),
    });
    const content = await readFile(filePath, 'utf8');
    assert.equal(content,
      'name,amount,recorded,active\r\n'
      + "North,100.25,05/01/2024,true\r\n"
      + "'=1+1,,,false\r\n");
  });
});

test('writes an XLSX export that preserves numbers, dates, booleans, and text safety', async () => {
  await withTempFile('xlsx', async (filePath) => {
    await writeXlsxExport({
      filePath,
      columns: ['name', 'amount', 'recorded', 'active'],
      columnTypes,
      rows: rowsOf(sampleRows),
      meta: { generatedAt: '2026-01-01T00:00:00.000Z' },
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.getWorksheet('Data');
    assert.equal(sheet.getRow(1).getCell(1).value, 'name');
    const amount = sheet.getRow(2).getCell(2);
    assert.equal(amount.type, ExcelJS.ValueType.Number);
    assert.equal(amount.value, 100.25);
    const recorded = sheet.getRow(2).getCell(3);
    assert.equal(recorded.type, ExcelJS.ValueType.Date);
    assert.equal(recorded.numFmt, 'yyyy-mm-dd');
    assert.equal(sheet.getRow(2).getCell(4).value, true);
    const formula = sheet.getRow(3).getCell(1);
    assert.equal(formula.type, ExcelJS.ValueType.String);
    assert.equal(formula.value, '=1+1');
    assert.equal(formula.numFmt, '@');
  });
});

test('writes a professional PDF export with a valid document structure', async () => {
  await withTempFile('pdf', async (filePath) => {
    await writePdfExport({
      filePath,
      columns: ['name', 'amount'],
      columnTypes,
      rows: rowsOf(sampleRows),
      meta: {
        datasetName: 'Inventory',
        scopeLabel: 'Filtered records',
        filterSummary: ['amount greater than 50'],
        exportedRows: 2,
        totalRows: 10,
        generatedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    const buffer = await readFile(filePath);
    assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.ok(buffer.length > 1000);
  });
});


test('writes merged rectangles, column widths and row heights into the workbook', async () => {
  await withTempFile('xlsx', async (filePath) => {
    const rows = [];
    for (let index = 0; index < 6; index += 1) {
      rows.push({ index, name: `name-${index}`, amount: String(index), recorded: '', active: 'true' });
    }
    await writeXlsxExport({
      filePath,
      columns: ['name', 'amount', 'recorded', 'active'],
      columnTypes,
      rows: rowsOf(rows),
      meta: {
        sheetLayout: {
          merges: [
            { startRow: 0, endRow: 1, startColumn: 'name', endColumn: 'amount' },
            { startRow: 3, endRow: 3, startColumn: 'amount', endColumn: 'recorded' },
          ],
          columnWidths: { name: 210, amount: 70 },
          rowHeights: { 0: 40, 1: 56 },
        },
      },
    });

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.getWorksheet('Data');
    // Header occupies row 1, so a merge anchored on rowIndex 0 starts at row 2.
    assert.deepEqual(sheet.model.merges, ['A2:B3', 'B5:C5']);
    assert.equal(sheet.getColumn(1).width, 30);
    assert.equal(sheet.getColumn(2).width, 10);
    assert.equal(sheet.getRow(2).height, 30);
    assert.equal(sheet.getRow(3).height, 42);
    // The anchor's value is what the rectangle displays.
    assert.equal(sheet.getCell('A2').value, 'name-0');
  });
});

test('writes alignment, wrapping and indentation into the workbook', async () => {
  await withTempFile('xlsx', async (filePath) => {
    const formatting = {
      0: { name: { horizontalAlign: 'center', verticalAlign: 'middle', wrap: 'wrap', indent: 2 } },
      1: { name: { horizontalAlign: 'right', verticalAlign: 'bottom' } },
    };
    async function* formatted() {
      let index = 0;
      for (const row of [{ name: 'North', amount: '1', recorded: '', active: 'true' }, { name: 'South', amount: '2', recorded: '', active: 'false' }]) {
        yield { id: String(index), rowIndex: index, rowData: row, formulas: {}, formatting: formatting[index] };
        index += 1;
      }
    }
    await writeXlsxExport({
      filePath,
      columns: ['name', 'amount', 'recorded', 'active'],
      columnTypes,
      rows: formatted(),
    });

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.getWorksheet('Data');
    assert.deepEqual(sheet.getCell('A2').alignment, {
      horizontal: 'center',
      vertical: 'middle',
      wrapText: true,
      indent: 2,
    });
    assert.deepEqual(sheet.getCell('A3').alignment, { horizontal: 'right', vertical: 'bottom' });
    // An unformatted cell carries no alignment at all.
    assert.equal(sheet.getCell('B2').alignment, undefined);
  });
});

test('skips a merge whose columns are not part of the export', async () => {
  await withTempFile('xlsx', async (filePath) => {
    await writeXlsxExport({
      filePath,
      columns: ['name', 'amount'],
      columnTypes,
      rows: rowsOf([{ index: 0, name: 'North', amount: '1', recorded: '', active: 'true' }]),
      meta: {
        sheetLayout: {
          merges: [{ startRow: 0, endRow: 0, startColumn: 'recorded', endColumn: 'active' }],
        },
      },
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    assert.deepEqual(workbook.getWorksheet('Data').model.merges, []);
  });
});

test('writes no merges when the worksheet has none', async () => {
  await withTempFile('xlsx', async (filePath) => {
    await writeXlsxExport({
      filePath,
      columns: ['name'],
      columnTypes,
      rows: rowsOf([{ index: 0, name: 'North', amount: '1', recorded: '', active: 'true' }]),
      meta: { sheetLayout: {} },
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    assert.deepEqual(workbook.getWorksheet('Data').model.merges, []);
    assert.equal(workbook.getWorksheet('Data').getCell('A2').value, 'North');
  });
});

test('writes a number format as a numFmt without changing the stored value', async () => {
  await withTempFile('xlsx', async (filePath) => {
    const rows = [];
    for await (const row of rowsOf([
      {
        index: 0,
        name: 'North',
        amount: '1234567.89',
        recorded: '2024-12-31',
        active: 'true',
        formatting: {
          amount: { numberFormat: { category: 'currency', currency: 'INR', decimals: 2 } },
          recorded: { numberFormat: { category: 'date', pattern: 'dd/mm/yyyy' } },
        },
      },
    ])) rows.push(row);

    await writeXlsxExport({
      filePath,
      columns: ['name', 'amount', 'recorded', 'active'],
      columnTypes,
      rows,
    });

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.getWorksheet('Data');

    // The value written is the stored number, untouched.
    assert.equal(sheet.getCell('B2').value, 1234567.89);
    // The format is Excel's, so the workbook opens as the grid showed it.
    assert.equal(sheet.getCell('B2').numFmt, '₹#,##0.00;-₹#,##0.00');
    assert.equal(sheet.getCell('C2').numFmt, 'dd/mm/yyyy');

    // A cell with no number format keeps the type default ExcelJS derived, so
    // a format written on one cell never leaks to its neighbours.
    assert.equal(sheet.getCell('A2').numFmt, '@');
  });
});

test('leaves a cell unformatted when its stored number format is invalid', async () => {
  await withTempFile('xlsx', async (filePath) => {
    const rows = [];
    for await (const row of rowsOf([
      {
        index: 0,
        name: 'North',
        amount: '100.25',
        recorded: '',
        active: 'false',
        // An unknown currency must not reach a workbook: sanitizeStoredStyle
        // drops it, and the cell keeps the type default.
        formatting: { amount: { numberFormat: { category: 'currency', currency: 'XYZ' } } },
      },
    ])) rows.push(row);

    await writeXlsxExport({
      filePath,
      columns: ['name', 'amount', 'active'],
      columnTypes,
      rows,
    });

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.getWorksheet('Data');
    assert.equal(sheet.getCell('B2').value, 100.25);
    // No numFmt is written for the cell at all: an invalid stored format is
    // dropped, so the workbook shows the number in its natural form.
    assert.equal(sheet.getCell('B2').numFmt, undefined);
  });
});
