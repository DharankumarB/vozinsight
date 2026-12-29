import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import {
  CURRENCIES,
  DATE_PRESETS,
  FRACTION_PRESETS,
  SCIENTIFIC_PRESETS,
  TIME_PRESETS,
  formatValue,
  numberFormatToXlsx,
  sanitizeStoredNumberFormat,
  xlsxToNumberFormat,
} from '../src/services/numberFormat.js';
import { parseDatasetFile } from '../src/services/dataset.service.js';
import { writeXlsxExport } from '../src/services/exportWriters.js';

/**
 * Phase 3.6 — the import direction of the number-format pipeline.
 *
 * Phase 3.5 built `numberFormatToXlsx`, so a formatted cell could be written
 * into a workbook. Nothing built the inverse, so a workbook came back with its
 * formats thrown away: an exported `₹1,23,456.78` was re-imported as a bare
 * `1234567.89`. These tests pin the inverse and the round trip that depends on
 * it.
 */

function workbookFile(buffer, name = 'fixture.xlsx') {
  return { buffer: Buffer.from(buffer), size: buffer.length, originalname: name };
}

/** Builds a one-sheet workbook whose second row carries the given numFmts. */
async function buildWorkbook(numFmts, values = [1234567.89, 0.125, 2.5, -42.5, 'Chennai']) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Data');
  worksheet.addRow(['A', 'B', 'C', 'D', 'E']);
  const row = worksheet.addRow(values.slice(0, numFmts.length));
  numFmts.forEach((numFmt, index) => {
    if (numFmt) row.getCell(index + 1).numFmt = numFmt;
  });
  return workbook.xlsx.writeBuffer();
}

test('classifies every supported category from its Excel numFmt', () => {
  const cases = [
    ['#,##0.00', { category: 'number', decimals: 2, grouping: 'western' }],
    ['0.00', { category: 'number', decimals: 2, grouping: 'none' }],
    ['#,##0', { category: 'number', decimals: 0, grouping: 'western' }],
    ['0', { category: 'number', decimals: 0, grouping: 'none' }],
    ['0.00%', { category: 'percentage', decimals: 2 }],
    ['0%', { category: 'percentage', decimals: 0 }],
    ['dd/mm/yyyy', { category: 'date', pattern: 'dd/mm/yyyy' }],
    ['yyyy-mm-dd', { category: 'date', pattern: 'yyyy-mm-dd' }],
    ['hh:mm:ss', { category: 'time', pattern: 'hh:mm:ss' }],
    ['0.00E+00', { category: 'scientific', pattern: '0.00E+00' }],
    ['# ??/??', { category: 'fraction', pattern: '# ??/??' }],
    ['# ?/?', { category: 'fraction', pattern: '# ?/?' }],
  ];
  for (const [numFmt, expected] of cases) {
    assert.deepEqual(xlsxToNumberFormat(numFmt), expected, `numFmt ${numFmt}`);
  }
});

test('classifies a currency and keeps its native grouping', () => {
  assert.deepEqual(xlsxToNumberFormat('₹#,##0.00;-₹#,##0.00'), {
    category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian',
  });
  assert.deepEqual(xlsxToNumberFormat('$#,##0.00;-$#,##0.00'), {
    category: 'currency', currency: 'USD', decimals: 2, grouping: 'western',
  });
  // A suffix currency is still a currency; the symbol position is not lost.
  assert.equal(xlsxToNumberFormat('kr#,##0.00').currency, 'SEK');
  assert.equal(xlsxToNumberFormat('CHF#,##0.00').currency, 'CHF');
});

test('reads a locale-tagged currency symbol that sits inside a bracket', () => {
  // Excel writes `[$₹-en-IN]#,##0.00`. The symbol is inside the marker, so a
  // mapping that strips brackets first would lose the currency entirely.
  assert.deepEqual(xlsxToNumberFormat('[$₹-en-IN]#,##0.00'), {
    category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian',
  });
  assert.equal(xlsxToNumberFormat('[$€-x-euro2]#,##0.00').currency, 'EUR');
  // A locale marker with no symbol is not a currency.
  assert.equal(xlsxToNumberFormat('[$-en-IN]#,##0.00').category, 'number');
});

test('never mistakes a colour or condition bracket for a currency symbol', () => {
  // `[Red]` contains the letter R, which is the ZAR symbol. A naive substring
  // search would import every red number as South African Rand.
  assert.equal(xlsxToNumberFormat('[Red]#,##0.00').category, 'number');
  assert.equal(xlsxToNumberFormat('[Blue]0.00').category, 'number');
  assert.equal(xlsxToNumberFormat('[>=100]#,##0.00').category, 'number');
});

test('returns null for a format that carries no information', () => {
  for (const numFmt of ['General', 'general', 'GENERAL', '@', '', '   ', null, undefined, 42, {}, []]) {
    assert.equal(xlsxToNumberFormat(numFmt), null, `numFmt ${JSON.stringify(numFmt)}`);
  }
});

test('refuses a trailing-comma scale instead of guessing at it', () => {
  // `#,##0,` means "divide by a thousand". This engine refuses that on export,
  // so importing it must not silently store a number the cell will not draw.
  assert.equal(xlsxToNumberFormat('#,##0,'), null);
  assert.equal(xlsxToNumberFormat('#,##0.0,'), null);
});

test('returns null rather than approximating a pattern it cannot draw', () => {
  // `m/d/yy` is not one of the supported date presets. Approximating it with
  // `mm/dd/yyyy` would change the drawn string while claiming to preserve it.
  assert.equal(xlsxToNumberFormat('m/d/yy'), null);
  assert.equal(xlsxToNumberFormat('d-mmm-yy'), null);
  // A string that is not a format at all is refused too.
  assert.equal(xlsxToNumberFormat('###['), null);
  assert.equal(xlsxToNumberFormat('not a real format ['), null);
});

test('ignores the negative, zero and text sections when classifying', () => {
  // Only the first section says what the number is; the rest say how a
  // particular value is drawn.
  assert.deepEqual(xlsxToNumberFormat('#,##0.00;[Red]-#,##0.00;"zero";@'), {
    category: 'number', decimals: 2, grouping: 'western',
  });
});

test('strips printer-era placeholders before classifying, but keeps literals', () => {
  // `_x` is a width placeholder and `*x` a repeat-to-fill; neither is data, so
  // both are dropped before the category is decided.
  assert.deepEqual(xlsxToNumberFormat('_(#,##0_)'), {
    category: 'number', decimals: 0, grouping: 'western',
  });
  // A quoted literal is different: it is presentation the presets cannot carry,
  // so the whole pattern is preserved rather than stripped. Asserted in full in
  // the 3.6.1 review tests below.
  assert.equal(xlsxToNumberFormat('#,##0.00 "kg"').category, 'custom');
});

test('every format the export direction can produce round-trips exactly', () => {
  const exported = [
    '#,##0.00', '0', '#,##0',
    '₹#,##0.00;-₹#,##0.00', '$#,##0.00;-$#,##0.00',
    '0.00%', '0%',
    ...Object.keys(DATE_PRESETS),
    ...Object.keys(TIME_PRESETS),
    ...Object.keys(SCIENTIFIC_PRESETS),
    ...Object.keys(FRACTION_PRESETS),
  ];
  assert.ok(exported.length > 10, 'the export vocabulary must be non-trivial');
  for (const numFmt of exported) {
    const internal = xlsxToNumberFormat(numFmt);
    assert.ok(internal, `numFmt ${numFmt} must map to a format`);
    const back = numberFormatToXlsx(internal);
    assert.equal(back, numFmt, `numFmt ${numFmt} must survive a round trip`);
  }
});

test('every currency this engine knows round-trips through its symbol', () => {
  for (const [code, info] of Object.entries(CURRENCIES)) {
    const numFmt = `${info.symbol}#,##0.00`;
    const internal = xlsxToNumberFormat(numFmt);
    assert.ok(internal, `${code} must be recognised from its symbol`);
    assert.equal(internal.category, 'currency');
    // The symbol may be shared (`kr`), so the code is not asserted — but the
    // drawn symbol must be the one the workbook asked for.
    assert.equal(CURRENCIES[internal.currency].symbol, info.symbol, `${code} symbol`);
  }
});

test('an imported format is accepted by the stored-format sanitiser', () => {
  const numFmts = ['#,##0.00', '0.00%', 'dd/mm/yyyy', 'hh:mm', '0.00E+00', '# ??/??', '₹#,##0.00;-₹#,##0.00'];
  for (const numFmt of numFmts) {
    const internal = xlsxToNumberFormat(numFmt);
    assert.ok(internal, numFmt);
    assert.deepEqual(sanitizeStoredNumberFormat(internal), internal, `${numFmt} must be storable as-is`);
  }
});

test('a workbook import captures a number format per cell, aligned with its value', async () => {
  // The date column carries a real Date. A *number* carrying a date numFmt is
  // converted to a Date by the importer, which is the correct reading of an
  // Excel date cell — so the fixture must not put a plain number there.
  const buffer = await buildWorkbook(
    ['#,##0.00', '0.00%', 'dd/mm/yyyy', '# ??/??', 'General'],
    [1234567.89, 0.125, new Date(Date.UTC(2024, 11, 31)), 2.5, 'Chennai'],
  );
  const { columns, rows, formats } = await parseDatasetFile(workbookFile(buffer));
  assert.deepEqual(columns, ['A', 'B', 'C', 'D', 'E']);
  // The raw values are untouched by the formats that were read beside them.
  assert.equal(rows[0][0], 1234567.89);
  assert.equal(rows[0][1], 0.125);
  assert.equal(rows[0][2].toISOString(), '2024-12-31T00:00:00.000Z');
  assert.equal(rows[0][4], 'Chennai');
  assert.deepEqual(formats[0][0], { category: 'number', decimals: 2, grouping: 'western' });
  assert.deepEqual(formats[0][1], { category: 'percentage', decimals: 2 });
  assert.deepEqual(formats[0][2], { category: 'date', pattern: 'dd/mm/yyyy' });
  assert.deepEqual(formats[0][3], { category: 'fraction', pattern: '# ??/??' });
  // A General cell carries no format, and says so with null rather than a guess.
  assert.equal(formats[0][4], null);
});

test('an unformatted workbook yields no format matrix at all', async () => {
  const buffer = await buildWorkbook([null, null, null, null, null]);
  const { formats } = await parseDatasetFile(workbookFile(buffer));
  assert.equal(formats, null);
});

test('a CSV import carries no formats, because a CSV has no styling', async () => {
  const csv = Buffer.from('A,B\n1,2\n3,4\n');
  const { columns, rows, formats } = await parseDatasetFile({
    buffer: csv, size: csv.length, originalname: 'plain.csv',
  });
  assert.deepEqual(columns, ['A', 'B']);
  assert.equal(rows.length, 2);
  assert.equal(formats, null);
});

test('a malformed numFmt is dropped, never thrown, and the value survives', async () => {
  // ExcelJS accepts an arbitrary string here. The import must not fail, and the
  // cell must keep its value even though it loses its presentation.
  //
  // The fixture deliberately contains no y/m/d/h/M/s/b letter: ExcelJS's own
  // reader treats any of those as a date marker and converts the number before
  // this code sees it, which is a property of the reader, not of the mapping.
  const buffer = await buildWorkbook(['###[', '#,##0.00']);
  const { rows, formats } = await parseDatasetFile(workbookFile(buffer));
  assert.equal(rows[0][0], 1234567.89);
  assert.equal(formats[0][0], null);
  assert.deepEqual(formats[0][1], { category: 'number', decimals: 2, grouping: 'western' });
});

test('a numFmt containing date letters is refused when it is not a real format', () => {
  // The mapping itself is robust to this even though ExcelJS is not: a string
  // that merely *contains* an `m` is not a date pattern.
  assert.equal(xlsxToNumberFormat('not a real format ['), null);
  assert.equal(xlsxToNumberFormat('###['), null);
  assert.equal(xlsxToNumberFormat('0.00 "amount" ['), null);
});

test('an exported workbook re-imports with its values and formats intact', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'vozinsight-p36-'));
  const filePath = path.join(directory, 'roundtrip.xlsx');
  try {
    const columns = ['Amount', 'Rate', 'When', 'Name'];
    const columnTypes = new Map([['Amount', 'number'], ['Rate', 'number'], ['When', 'date'], ['Name', 'string']]);
    const formatting = {
      Amount: { numberFormat: { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' } },
      Rate: { numberFormat: { category: 'percentage', decimals: 1 } },
      When: { numberFormat: { category: 'date', pattern: 'dd/mm/yyyy' } },
    };
    async function* rows() {
      yield {
        id: 'row-0', rowIndex: 0,
        rowData: { Amount: 1234567.89, Rate: 0.125, When: '2024-12-31', Name: 'Chennai' },
        formulas: {}, formatting,
      };
      yield {
        id: 'row-1', rowIndex: 1,
        rowData: { Amount: -42.5, Rate: 0.5, When: '2025-01-15', Name: 'Mumbai' },
        formulas: {}, formatting,
      };
    }
    await writeXlsxExport({ filePath, columns, columnTypes, rows: rows(), meta: {} });

    const buffer = await (await import('node:fs/promises')).readFile(filePath);
    const imported = await parseDatasetFile(workbookFile(buffer));
    assert.deepEqual(imported.columns, columns);

    // Values survive as numbers, never as drawn strings.
    assert.equal(imported.rows[0][0], 1234567.89);
    assert.equal(imported.rows[1][0], -42.5);
    assert.equal(imported.rows[0][3], 'Chennai');

    // And the formats come back with them.
    assert.deepEqual(imported.formats[0][0], {
      category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian',
    });
    assert.deepEqual(imported.formats[0][1], { category: 'percentage', decimals: 1 });
    assert.deepEqual(imported.formats[0][2], { category: 'date', pattern: 'dd/mm/yyyy' });
    assert.equal(imported.formats[0][3], null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a formula survives the export/import round trip as an expression', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'vozinsight-p36-'));
  const filePath = path.join(directory, 'formula.xlsx');
  try {
    const columns = ['Qty', 'Price', 'Total'];
    const columnTypes = new Map([['Qty', 'number'], ['Price', 'number'], ['Total', 'number']]);
    async function* rows() {
      yield {
        id: 'row-0', rowIndex: 0,
        rowData: { Qty: 3, Price: 12.5, Total: 37.5 },
        formulas: { Total: '=A2*B2' },
        formatting: { Total: { numberFormat: { category: 'currency', currency: 'USD', decimals: 2 } } },
      };
    }
    await writeXlsxExport({
      filePath, columns, columnTypes, rows: rows(), meta: {},
      formulaValues: { 'row-0': { Total: 37.5 } },
    });
    const buffer = await (await import('node:fs/promises')).readFile(filePath);
    const imported = await parseDatasetFile(workbookFile(buffer));
    // The stored value is the calculated result, not the expression text.
    assert.equal(imported.rows[0][2], 37.5);
    assert.equal(typeof imported.rows[0][2], 'number');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Phase 3.6.1 review findings
//
// The round-trip verification run during the production review found three
// problems that the phase's own tests had not covered, because they tested the
// mapping rather than the two directions against each other.
// ---------------------------------------------------------------------------

test('accounting exports a shape the workbook can draw, not the currency shape', () => {
  const accounting = numberFormatToXlsx({ category: 'accounting', currency: 'USD', decimals: 2 });
  const currency = numberFormatToXlsx({ category: 'currency', currency: 'USD', decimals: 2 });
  // These used to be identical. The grid draws accounting negatives in
  // parentheses and zero as a dash, so a currency-shaped numFmt made the file
  // disagree with the screen and made the two categories indistinguishable on
  // re-import.
  assert.notEqual(accounting, currency);
  assert.equal(accounting, '$#,##0.00;($#,##0.00);"–"');
  // Three sections: positive, parenthesised negative, dash zero.
  assert.equal(accounting.split(';').length, 3);
});

test('accounting survives a full export/import round trip', () => {
  const original = { category: 'accounting', currency: 'USD', decimals: 2, grouping: 'western' };
  const recovered = xlsxToNumberFormat(numberFormatToXlsx(original));
  assert.deepEqual(recovered, original);
  // And it draws the way accounting draws, not the way currency draws.
  assert.equal(formatValue(-1234.5, 'number', recovered), '($1,234.50)');
  assert.equal(formatValue(0, 'number', recovered), '–');
  assert.equal(formatValue(1234.5, 'number', recovered), '$1,234.50');
});

test('accounting round-trips for a currency whose native grouping is Indian', () => {
  const original = { category: 'accounting', currency: 'INR', decimals: 2, grouping: 'indian' };
  const recovered = xlsxToNumberFormat(numberFormatToXlsx(original));
  assert.equal(recovered.category, 'accounting');
  assert.equal(recovered.currency, 'INR');
  assert.equal(recovered.grouping, 'indian');
  assert.equal(formatValue(-1234567.89, 'number', recovered), '(₹12,34,567.89)');
});

test('a currency with a parenthesised negative is still a currency, not accounting', () => {
  // The negative section alone does not make a format accounting: the zero
  // section does, and a currency has none.
  const currency = { category: 'currency', currency: 'USD', decimals: 2, negative: 'paren', grouping: 'western' };
  const recovered = xlsxToNumberFormat(numberFormatToXlsx(currency));
  assert.equal(recovered.category, 'currency');
  assert.equal(recovered.negative, 'paren');
});

test('a pattern carrying quoted literal text is preserved, not stripped', () => {
  // `#,##0.00 "kg"` used to import as a plain number, which silently dropped the
  // unit: the cell drew `1,234.50` where the workbook drew `1,234.50 kg`.
  const recovered = xlsxToNumberFormat('#,##0.00 "kg"');
  assert.equal(recovered.category, 'custom');
  assert.equal(recovered.pattern, '#,##0.00 "kg"');
  assert.equal(formatValue(1234.5, 'number', recovered), '1,234.50 kg');
  // And it re-exports to exactly the pattern the workbook had.
  assert.equal(numberFormatToXlsx(recovered), '#,##0.00 "kg"');
});

test('a leading literal is preserved too', () => {
  const recovered = xlsxToNumberFormat('"ID-"0000');
  assert.equal(recovered.category, 'custom');
  assert.equal(recovered.pattern, '"ID-"0000');
});

test('a fixed-denominator fraction is preserved as a custom pattern', () => {
  // `# ?/8` is not one of the three fraction presets, but it is a valid custom
  // pattern, so it is kept rather than dropped.
  const recovered = xlsxToNumberFormat('# ?/8');
  assert.equal(recovered.category, 'custom');
  assert.equal(recovered.pattern, '# ?/8');
  assert.equal(formatValue(0.375, 'number', recovered), '3/8');
});

test('a date pattern this engine cannot draw is still refused, not made custom', () => {
  // The custom renderer cannot draw a date, so preserving `m/d/yy` verbatim
  // would make the cell draw `2024-12-31` instead of `12/31/24`. Refusing is
  // the honest outcome: the raw value is kept and no format is applied.
  assert.equal(xlsxToNumberFormat('m/d/yy'), null);
  assert.equal(xlsxToNumberFormat('d-mmm-yy'), null);
});

test('Indian grouping degrades to western, because Excel cannot express it', () => {
  // Excel's numFmt grammar has no grouping-width concept, so 3-2-2 grouping is
  // a display-layer feature a workbook cannot carry. This is a documented
  // limitation, asserted here so a future change cannot claim otherwise.
  const indian = { category: 'number', decimals: 0, grouping: 'indian' };
  const numFmt = numberFormatToXlsx(indian);
  assert.equal(numFmt, '#,##0');
  assert.equal(formatValue(1234567, 'number', indian), '12,34,567');
  const recovered = xlsxToNumberFormat(numFmt);
  assert.equal(recovered.grouping, 'western');
  assert.equal(formatValue(1234567, 'number', recovered), '1,234,567');
});
