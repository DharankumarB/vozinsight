import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { writeCsvExport, writeXlsxExport } from '../src/services/exportWriters.js';

/**
 * Formatting must survive into an XLSX workbook and must never leak into CSV.
 *
 * CSV has no cell styling, so the only correct behaviour is to export the clean
 * values and say so — injecting style metadata would corrupt the file.
 */
async function withTempFile(extension, run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'vozinsight-format-'));
  const filePath = path.join(directory, `export.${extension}`);
  try {
    await run(filePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const columns = ['City', 'Premium'];

function* formattedRows() {
  yield {
    id: 'row-0',
    rowIndex: 0,
    rowData: { City: 'Chennai', Premium: 1000 },
    formulas: {},
    formatting: {
      City: { bold: true, fontFamily: 'consolas', fontSize: 14, fontColor: '#1f6feb' },
      Premium: { fillColor: '#123456', italic: true },
    },
  };
  yield {
    id: 'row-1',
    rowIndex: 1,
    rowData: { City: 'Delhi', Premium: 2000 },
    formulas: {},
    formatting: {},
  };
}

async function readWorkbook(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  return workbook.getWorksheet('Data');
}

test('XLSX export applies font and fill formatting to the right cells', async () => {
  await withTempFile('xlsx', async (filePath) => {
    await writeXlsxExport({
      filePath,
      columns,
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      rows: formattedRows(),
      meta: { generatedAt: new Date('2026-01-01T00:00:00Z'), subject: 'formatting test' },
    });

    const sheet = await readWorkbook(filePath);
    // Header is row 1; data starts at row 2.
    const city = sheet.getCell('A2');
    assert.equal(city.font.bold, true);
    assert.equal(city.font.italic, undefined);
    assert.equal(city.font.name, 'Consolas');
    assert.equal(city.font.size, 14);
    assert.equal(city.font.color.argb, 'FF1F6FEB');
    // ExcelJS reports a default `pattern: none` fill for an unfilled cell.
    assert.notEqual(city.fill?.pattern, 'solid');

    const premium = sheet.getCell('B2');
    assert.equal(premium.font.bold, undefined);
    assert.equal(premium.font.italic, true);
    assert.equal(premium.fill.pattern, 'solid');
    assert.equal(premium.fill.fgColor.argb, 'FF123456');

    // The unformatted row must not inherit anything from the row above it.
    const plain = sheet.getCell('A3');
    assert.equal(plain.font?.bold, undefined);
    assert.notEqual(plain.fill?.pattern, 'solid');
  });
});

test('XLSX export keeps a formula result and its formatting together', async () => {
  await withTempFile('xlsx', async (filePath) => {
    async function* rows() {
      yield {
        id: 'row-0',
        rowIndex: 0,
        rowData: { City: 'Chennai', Premium: 1000 },
        formulas: { Premium: '=1000*2' },
        formatting: { Premium: { bold: true, fillColor: '#abcdef' } },
      };
    }
    await writeXlsxExport({
      filePath,
      columns,
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      rows: rows(),
      formulaValues: { 'row-0': { Premium: 2000 } },
      meta: { generatedAt: new Date('2026-01-01T00:00:00Z') },
    });

    const sheet = await readWorkbook(filePath);
    const premium = sheet.getCell('B2');
    assert.equal(premium.value.formula, '1000*2');
    assert.equal(premium.value.result, 2000);
    assert.equal(premium.font.bold, true);
    assert.equal(premium.fill.fgColor.argb, 'FFABCDEF');
  });
});

test('CSV export stays clean: values only, no formatting metadata', async () => {
  await withTempFile('csv', async (filePath) => {
    await writeCsvExport({
      filePath,
      columns,
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      rows: formattedRows(),
    });
    const csv = await readFile(filePath, 'utf8');
    assert.equal(csv.replace(/\r\n/g, '\n').trim(), 'City,Premium\nChennai,1000\nDelhi,2000');
    // No style vocabulary may appear anywhere in the file.
    for (const token of ['bold', 'fillColor', 'fontColor', '#123456', '#1f6feb', 'formatting']) {
      assert.equal(csv.includes(token), false, `CSV must not contain "${token}"`);
    }
  });
});

test('an unreadable stored style is dropped from the export rather than written', async () => {
  await withTempFile('xlsx', async (filePath) => {
    async function* rows() {
      yield {
        id: 'row-0',
        rowIndex: 0,
        rowData: { City: 'Chennai', Premium: 1000 },
        formulas: {},
        formatting: {
          // A value that no longer validates (an older build, a hand edit).
          City: { fontColor: 'red', fontSize: 999 },
        },
      };
    }
    await writeXlsxExport({
      filePath,
      columns,
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      rows: rows(),
      meta: { generatedAt: new Date('2026-01-01T00:00:00Z') },
    });
    const sheet = await readWorkbook(filePath);
    const city = sheet.getCell('A2');
    // No explicit colour or size was written; ExcelJS reports only its own
    // defaults (`theme` colour, default size).
    assert.equal(city.font?.color?.argb, undefined);
    assert.notEqual(city.font?.size, 999);
  });
});

test('XLSX export writes borders onto the cells that carry them', async () => {
  await withTempFile('xlsx', async (filePath) => {
    async function* rows() {
      yield {
        id: 'row-0',
        rowIndex: 0,
        rowData: { City: 'Chennai', Premium: 1000 },
        formulas: {},
        formatting: {
          City: {
            borders: {
              top: { style: 'solid', color: '#1f6feb', width: 1 },
              bottom: { style: 'solid', color: '#e8b64c', width: 3 },
              left: { style: 'dashed', color: '#3ddc97', width: 2 },
              right: { style: 'dotted', color: '#ff7a7a', width: 1 },
            },
          },
        },
      };
      yield {
        id: 'row-1',
        rowIndex: 1,
        rowData: { City: 'Delhi', Premium: 2000 },
        formulas: {},
        formatting: {},
      };
    }
    await writeXlsxExport({
      filePath,
      columns,
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      rows: rows(),
      meta: { generatedAt: new Date('2026-01-01T00:00:00Z') },
    });

    const sheet = await readWorkbook(filePath);
    const city = sheet.getCell('A2');
    assert.equal(city.border.top.style, 'thin');
    assert.equal(city.border.top.color.argb, 'FF1F6FEB');
    assert.equal(city.border.bottom.style, 'thick');
    assert.equal(city.border.bottom.color.argb, 'FFE8B64C');
    assert.equal(city.border.left.style, 'mediumDashed');
    assert.equal(city.border.left.color.argb, 'FF3DDC97');
    assert.equal(city.border.right.style, 'dotted');
    assert.equal(city.border.right.color.argb, 'FFFF7A7A');

    // An unformatted cell must not inherit the border of the row above it.
    // ExcelJS reports a bare object for a cell with no border at all.
    const plain = sheet.getCell('A3');
    assert.deepEqual(plain.border, {});
  });
});

test('XLSX export keeps a border and a fill on the same cell', async () => {
  await withTempFile('xlsx', async (filePath) => {
    async function* rows() {
      yield {
        id: 'row-0',
        rowIndex: 0,
        rowData: { City: 'Chennai', Premium: 1000 },
        formulas: {},
        formatting: {
          Premium: {
            fillColor: '#efe4ff',
            fontColor: '#1f6feb',
            bold: true,
            borders: { top: { style: 'solid', color: '#7a4cff', width: 2 } },
          },
        },
      };
    }
    await writeXlsxExport({
      filePath,
      columns,
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      rows: rows(),
      meta: { generatedAt: new Date('2026-01-01T00:00:00Z') },
    });
    const sheet = await readWorkbook(filePath);
    const premium = sheet.getCell('B2');
    assert.equal(premium.fill.fgColor.argb, 'FFEFE4FF');
    assert.equal(premium.font.color.argb, 'FF1F6FEB');
    assert.equal(premium.font.bold, true);
    assert.equal(premium.border.top.style, 'medium');
    assert.equal(premium.border.top.color.argb, 'FF7A4CFF');
  });
});

test('XLSX export drops a border whose style is not supported', async () => {
  await withTempFile('xlsx', async (filePath) => {
    async function* rows() {
      yield {
        id: 'row-0',
        rowIndex: 0,
        rowData: { City: 'Chennai', Premium: 1000 },
        formulas: {},
        formatting: {
          City: { borders: { top: { style: 'wavy', color: '#1f6feb' } } },
        },
      };
    }
    await writeXlsxExport({
      filePath,
      columns,
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      rows: rows(),
      meta: { generatedAt: new Date('2026-01-01T00:00:00Z') },
    });
    const sheet = await readWorkbook(filePath);
    assert.deepEqual(sheet.getCell('A2').border, {});
  });
});

test('CSV export stays values-only even when cells carry borders', async () => {
  await withTempFile('csv', async (filePath) => {
    async function* rows() {
      yield {
        id: 'row-0',
        rowIndex: 0,
        rowData: { City: 'Chennai', Premium: 1000 },
        formulas: {},
        formatting: {
          City: {
            borders: { top: { style: 'solid', color: '#1f6feb', width: 1 } },
            fillColor: '#123456',
          },
        },
      };
    }
    await writeCsvExport({
      filePath,
      columns,
      columnTypes: new Map([['City', 'string'], ['Premium', 'number']]),
      rows: rows(),
    });
    const csv = await readFile(filePath, 'utf8');
    assert.equal(csv.replace(/\r\n/g, '\n').trim(), 'City,Premium\nChennai,1000');
    for (const token of ['borders', 'solid', '1f6feb', 'border']) {
      assert.equal(csv.includes(token), false, `CSV must not contain "${token}"`);
    }
  });
});
