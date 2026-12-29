import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  NUMBER_CATEGORIES,
  compileCustomPattern,
  formatValue,
  numberFormatToXlsx,
  parseNumberFormat,
  sanitizeStoredNumberFormat,
} from '../src/services/numberFormat.js';
import { parseDatasetFile } from '../src/services/dataset.service.js';
import { serializeCsvRow, sanitizeCsvCell } from '../src/services/csvExport.service.js';
import { exportCellValue, writeCsvExport, writeXlsxExport } from '../src/services/exportWriters.js';

/**
 * Phase 3.6 — formatting consistency, CSV safety, formula interaction and the
 * security properties the phase depends on.
 *
 * The theme of the phase is that formatting is presentation and must stay
 * presentation: one engine, one interpretation, and no path from a format to a
 * stored value.
 */

function csvFile(text, name = 'fixture.csv') {
  const buffer = Buffer.from(text, 'utf8');
  return { buffer, size: buffer.length, originalname: name };
}

async function withTempDirectory(run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'vozinsight-p36c-'));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 1. One engine, one interpretation
// ---------------------------------------------------------------------------

test('every category renders through the single shared engine', () => {
  const samples = {
    general: 1234.5,
    number: 1234.5,
    currency: 1234.5,
    accounting: 1234.5,
    percentage: 0.1234,
    date: '2024-12-31',
    time: '2024-12-31T14:30:00Z',
    scientific: 1234.5,
    fraction: 2.5,
    custom: 1234.5,
  };
  for (const category of NUMBER_CATEGORIES) {
    const numberFormat = category === 'custom'
      ? { category: 'custom', pattern: '#,##0.00' }
      : { category, decimals: 2 };
    const rendered = formatValue(samples[category], 'auto', numberFormat);
    assert.equal(typeof rendered, 'string', `${category} must render a string`);
    assert.ok(rendered.length > 0, `${category} must render something`);
  }
});

test('a format never changes the value it is applied to', () => {
  const value = 1234567.891234;
  const snapshot = value;
  const numberFormat = { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' };
  const rendered = formatValue(value, 'number', numberFormat);
  assert.equal(rendered, '₹12,34,567.89');
  // The primitive is unchanged; a format has no channel to the stored value.
  assert.equal(value, snapshot);
  // And re-rendering is stable, so the screen cannot drift between reads.
  assert.equal(formatValue(value, 'number', numberFormat), rendered);
});

test('an object value is not mutated by formatting', () => {
  const rowData = { Amount: 1234567.891234, Name: 'Chennai' };
  const before = JSON.stringify(rowData);
  const numberFormat = { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' };
  formatValue(rowData.Amount, 'number', numberFormat);
  assert.equal(JSON.stringify(rowData), before);
});

test('a custom format string is parsed as text, never evaluated', () => {
  // The grammar is a token grammar: an unrecognised run of letters becomes
  // literal text. A string that would be code if evaluated is therefore drawn as
  // characters, and nothing in the module ever evaluates a pattern.
  const hostile = 'globalThis.x=1';
  const rendered = formatValue(1234.5, 'number', { category: 'custom', pattern: hostile });
  assert.equal(typeof rendered, 'string');
  assert.equal(globalThis.x, undefined, 'the pattern must not have been executed');
  assert.equal(typeof globalThis.__p36_canary, 'undefined');

  // A pattern carrying an exponent marker that is not an exponent is refused
  // outright, because it is not a format at all.
  for (const malformed of ['alert(1)', 'require("fs")', 'process.exit(1)', 'hello world']) {
    assert.throws(
      () => compileCustomPattern(malformed),
      (error) => error && error.name === 'NumberFormatError',
      `${malformed} must be refused as an invalid pattern`,
    );
  }
});

test('the number-format module contains no dynamic evaluation', async () => {
  // A source-level assertion, because "we never call eval" is only a property
  // if nobody adds one later. Comments are stripped first: the module documents
  // that it does not use `new Function`, and that sentence must not fail the
  // check that exists to prove it.
  const source = await readFile(
    new URL('../src/services/numberFormat.js', import.meta.url),
    'utf8',
  );
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  for (const forbidden of ['eval(', 'new Function', 'Function(', 'globalThis[', 'setTimeout(', 'setInterval(']) {
    assert.ok(
      !code.includes(forbidden),
      `numberFormat.js must not contain ${forbidden}`,
    );
  }
});

test('an invalid format is rejected at the boundary and dropped on read', () => {
  assert.throws(() => parseNumberFormat({ category: 'currency', currency: 'XYZ' }));
  assert.throws(() => parseNumberFormat({ category: 'number', decimals: 99 }));
  assert.throws(() => parseNumberFormat({ category: 'number', bogus: true }));
  assert.throws(() => parseNumberFormat({ category: 'nonsense' }));
  // A stored value that no longer validates is dropped, never rendered.
  assert.equal(sanitizeStoredNumberFormat({ category: 'currency', currency: 'XYZ' }), null);
  assert.equal(sanitizeStoredNumberFormat('not an object'), null);
  assert.equal(sanitizeStoredNumberFormat(null), null);
});

test('a general format removes itself rather than storing a no-op', () => {
  assert.equal(sanitizeStoredNumberFormat({ category: 'general' }), null);
  assert.equal(numberFormatToXlsx({ category: 'general' }), null);
  assert.equal(numberFormatToXlsx(null), null);
});

// ---------------------------------------------------------------------------
// 2. Formula and number-format interaction
// ---------------------------------------------------------------------------

test('a formula result keeps full precision under a currency format', () => {
  const result = 1234567.891234;
  const rendered = formatValue(result, 'number', {
    category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian',
  });
  assert.equal(rendered, '₹12,34,567.89');
  // The drawn string is rounded; the result the formula produced is not.
  assert.equal(result, 1234567.891234);
});

test('a formula result renders correctly in every presentation category', () => {
  const cases = [
    [{ category: 'percentage', decimals: 2 }, 0.1234, '12.34%'],
    [{ category: 'scientific', decimals: 2 }, 1234.5, '1.23E+03'],
    [{ category: 'number', decimals: 0, grouping: 'western' }, 1234.5, '1,235'],
  ];
  for (const [numberFormat, value, expected] of cases) {
    assert.equal(formatValue(value, 'number', numberFormat), expected);
  }
});

test('a recalculated formula result re-renders without touching the expression', () => {
  const formulas = { Total: '=A2*B2' };
  const expression = formulas.Total;
  const first = formatValue(3 * 12.5, 'number', { category: 'currency', currency: 'USD', decimals: 2 });
  const second = formatValue(4 * 12.5, 'number', { category: 'currency', currency: 'USD', decimals: 2 });
  assert.equal(first, '$37.50');
  assert.equal(second, '$50.00');
  // The expression is data; a recalculation changes the result, never the text.
  assert.equal(formulas.Total, expression);
});

test('a formula cell exports its calculated result, not a stale stored value', () => {
  const row = {
    id: 'row-0',
    rowData: { Total: 0 },
    formulas: { Total: '=A2*B2' },
  };
  const withResult = exportCellValue(row, 'Total', { 'row-0': { Total: 37.5 } });
  assert.equal(withResult.value, 37.5);
  assert.equal(withResult.isFormula, true);
  // An unknown result is reported, never exported as something else.
  const withoutResult = exportCellValue(row, 'Total', {});
  assert.equal(withoutResult.missing, true);
  assert.equal(withoutResult.value, undefined);
});

test('a formula cell exports as an expression with a cached result', async () => {
  await withTempDirectory(async (directory) => {
    const filePath = path.join(directory, 'formula.xlsx');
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
    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const cell = workbook.getWorksheet('Data').getCell('C2');
    assert.equal(cell.value.formula, 'A2*B2');
    assert.equal(cell.value.result, 37.5);
    // The format is presentation and travels beside the expression.
    assert.equal(cell.numFmt, '$#,##0.00;-$#,##0.00');
  });
});

// ---------------------------------------------------------------------------
// 3. CSV import
// ---------------------------------------------------------------------------

test('CSV import preserves quoted commas, escaped quotes and multiline fields', async () => {
  const text = 'Name,Note\r\n"Chennai, TN","He said ""hello"""\r\n"Mumbai","line one\nline two"\r\n';
  const { columns, rows } = await parseDatasetFile(csvFile(text));
  assert.deepEqual(columns, ['Name', 'Note']);
  assert.equal(rows[0][0], 'Chennai, TN');
  assert.equal(rows[0][1], 'He said "hello"');
  assert.equal(rows[1][1], 'line one\nline two');
});

test('CSV import preserves UTF-8 content and both line endings', async () => {
  for (const newline of ['\n', '\r\n']) {
    const text = `City,Amount${newline}Chennai,100${newline}मुंबई,200${newline}`;
    const { columns, rows } = await parseDatasetFile(csvFile(text));
    assert.deepEqual(columns, ['City', 'Amount']);
    assert.equal(rows[0][0], 'Chennai');
    assert.equal(rows[1][0], 'मुंबई');
  }
});

test('CSV import handles empty cells without shifting the columns', async () => {
  const { rows } = await parseDatasetFile(csvFile('A,B,C\n1,,3\n,2,\n'));
  assert.deepEqual(rows[0], ['1', '', '3']);
  assert.deepEqual(rows[1], ['', '2', '']);
});

test('CSV import does not lose precision on large or high-precision values', async () => {
  const text = 'Big,Precise\n123456789012345678,0.123456789012345\n';
  const { rows } = await parseDatasetFile(csvFile(text));
  // The parser keeps the literal text; a number is only formed when a consumer
  // asks for one, so a 18-digit value is never silently rounded on the way in.
  assert.equal(rows[0][0], '123456789012345678');
  assert.equal(rows[0][1], '0.123456789012345');
});

test('CSV import refuses a malformed file rather than guessing at it', async () => {
  await assert.rejects(
    () => parseDatasetFile(csvFile('A,B\n"unterminated\n')),
    /malformed/i,
  );
});

// ---------------------------------------------------------------------------
// 4. CSV export
// ---------------------------------------------------------------------------

test('CSV export writes raw values, never display-formatted ones', () => {
  // A currency format draws `₹12,34,567.89`; the CSV must carry the number.
  assert.equal(sanitizeCsvCell(1234567.89), '1234567.89');
  assert.equal(sanitizeCsvCell(0.125), '0.125');
  assert.equal(sanitizeCsvCell('Chennai'), 'Chennai');
});

test('CSV export escapes commas, quotes and newlines', () => {
  assert.equal(serializeCsvRow(['a,b']), '"a,b"');
  assert.equal(serializeCsvRow(['he said "hi"']), '"he said ""hi"""');
  assert.equal(serializeCsvRow(['line one\nline two']), '"line one\nline two"');
  assert.equal(serializeCsvRow(['plain', 'value']), 'plain,value');
});

test('CSV export preserves Unicode content', () => {
  assert.equal(serializeCsvRow(['मुंबई', '₹']), 'मुंबई,₹');
});

test('CSV export prefixes a formula-like cell so a spreadsheet cannot reinterpret it', () => {
  // Without the prefix, opening the file in Excel would evaluate the cell.
  for (const hostile of ['=1+1', '+1+1', '-1+1', '@SUM(A1)']) {
    const exported = sanitizeCsvCell(hostile);
    assert.equal(exported, `'${hostile}`, `${hostile} must be neutralised`);
  }
  // A number that merely looks numeric is exported as the number.
  assert.equal(sanitizeCsvCell('-42.5'), '-42.5');
});

test('CSV export carries no styling metadata at all', async () => {
  await withTempDirectory(async (directory) => {
    const filePath = path.join(directory, 'plain.csv');
    const columns = ['Amount', 'Name'];
    const columnTypes = new Map([['Amount', 'number'], ['Name', 'string']]);
    async function* rows() {
      yield {
        id: 'row-0', rowIndex: 0,
        rowData: { Amount: 1234567.89, Name: 'Chennai' },
        formulas: {},
        formatting: { Amount: { numberFormat: { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' } } },
      };
    }
    await writeCsvExport({ filePath, columns, columnTypes, rows: rows() });
    const text = await readFile(filePath, 'utf8');
    assert.equal(text.trim(), 'Amount,Name\r\n1234567.89,Chennai');
    // No symbol, no grouping, no format code — values only.
    assert.ok(!text.includes('₹'));
    assert.ok(!text.includes('#,##'));
  });
});

test('a CSV round trip returns the same raw values', async () => {
  await withTempDirectory(async (directory) => {
    const filePath = path.join(directory, 'roundtrip.csv');
    const columns = ['Amount', 'Name'];
    const columnTypes = new Map([['Amount', 'number'], ['Name', 'string']]);
    async function* rows() {
      yield { id: 'row-0', rowIndex: 0, rowData: { Amount: 1234567.89, Name: 'Chennai, TN' }, formulas: {}, formatting: {} };
      yield { id: 'row-1', rowIndex: 1, rowData: { Amount: -42.5, Name: 'He said "hi"' }, formulas: {}, formatting: {} };
    }
    await writeCsvExport({ filePath, columns, columnTypes, rows: rows() });
    const text = await readFile(filePath, 'utf8');
    const { rows: imported } = await parseDatasetFile(csvFile(text));
    assert.equal(imported[0][0], '1234567.89');
    assert.equal(imported[0][1], 'Chennai, TN');
    assert.equal(imported[1][0], '-42.5');
    assert.equal(imported[1][1], 'He said "hi"');
  });
});

// ---------------------------------------------------------------------------
// 5. Data integrity across the whole pipeline
// ---------------------------------------------------------------------------

test('a number format is stored beside the value and never inside it', () => {
  const numberFormat = { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' };
  const rowData = { Amount: 1234567.89 };
  const formatting = { Amount: { numberFormat } };
  // The two live in different fields, so neither can overwrite the other.
  assert.equal(rowData.Amount, 1234567.89);
  assert.deepEqual(formatting.Amount.numberFormat, numberFormat);
  assert.equal(typeof rowData.Amount, 'number');
});

test('sorting reads the typed value, never the drawn string', () => {
  const values = [9, 10, 100, 1000];
  const numberFormat = { category: 'currency', currency: 'USD', decimals: 2 };
  const drawn = values.map((value) => formatValue(value, 'number', numberFormat));
  assert.deepEqual(drawn, ['$9.00', '$10.00', '$100.00', '$1,000.00']);
  // Sorting the drawn strings would give 9, 10, 100, 1,000 — wrong order.
  assert.deepEqual([...values].sort((a, b) => a - b), [9, 10, 100, 1000]);
  assert.deepEqual([...drawn].sort(), ['$1,000.00', '$10.00', '$100.00', '$9.00']);
  assert.notDeepEqual([...drawn].sort(), drawn);
});

// ---------------------------------------------------------------------------
// 6. Performance regression guard
// ---------------------------------------------------------------------------

/**
 * Measures the cost of drawing `calls` cells.
 *
 * A ratio rather than an absolute bound, because absolute timings move with the
 * machine. What must not move is the *shape* of the cost: a date cell used to
 * cost roughly a hundred times a currency cell, because `renderDateTime` built
 * four `Intl.DateTimeFormat` instances per call. Constructing one resolves
 * locale data; formatting with one does not. The formatters are now built once.
 */
function measurePerCall(calls, run) {
  // Warm up, so a one-off JIT cost is not charged to the measurement.
  for (let index = 0; index < 100; index += 1) run(index);
  const started = process.hrtime.bigint();
  let checksum = 0;
  for (let index = 0; index < calls; index += 1) checksum += run(index).length;
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(checksum > 0);
  return elapsedMs / calls;
}

test('drawing a date cell is not an order of magnitude slower than a number cell', () => {
  const calls = 5000;
  const dateCost = measurePerCall(calls, (index) => formatValue(
    `2024-12-${String((index % 28) + 1).padStart(2, '0')}`,
    'date',
    { category: 'date', pattern: 'dd/mm/yyyy' },
  ));
  const numberCost = measurePerCall(calls, (index) => formatValue(
    index * 1.5,
    'number',
    { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' },
  ));
  // Generous bound: the defect being guarded against was ~100x. Anything under
  // 20x means the formatters are being reused rather than rebuilt.
  assert.ok(
    dateCost < numberCost * 20,
    `a date cell costs ${dateCost.toFixed(2)}us against ${numberCost.toFixed(2)}us for a currency cell; `
    + 'the Intl.DateTimeFormat instances are probably being constructed per call again',
  );
});

test('drawing a date with a month name is still cheap', () => {
  // A name needs an `Intl` formatter, but only one, and only once per pattern.
  const calls = 5000;
  const cost = measurePerCall(calls, (index) => formatValue(
    `2024-${String((index % 12) + 1).padStart(2, '0')}-15`,
    'date',
    { category: 'date', pattern: 'dd-mmm-yyyy' },
  ));
  const numberCost = measurePerCall(calls, (index) => formatValue(
    index * 1.5,
    'number',
    { category: 'number', decimals: 2 },
  ));
  assert.ok(
    cost < numberCost * 30,
    `a named date cell costs ${cost.toFixed(2)}us against ${numberCost.toFixed(2)}us for a number cell`,
  );
});
