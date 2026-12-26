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
  for (const row of rows) yield { id: String(row.index), rowIndex: row.index, rowData: row };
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
