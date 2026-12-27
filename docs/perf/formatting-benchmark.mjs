/**
 * Formatting performance for large worksheets.
 *
 * Measures the client work the formatting feature adds to a worksheet:
 *   1. `styleToCss` for every rendered cell (the grid calls it per cell per render),
 *      both cold (first render after data arrives) and warm (later renders),
 *   2. `buildFormattingUpdates` for a range the size of the API's 2000-cell limit,
 *   3. `selectionStyleMatrix` for the same range,
 *   4. `parseCellStyle` — the server's per-cell validation, 2000 cells.
 *
 * Run: node docs/perf/formatting-benchmark.mjs
 */
import { performance } from 'node:perf_hooks';
import { parseCellStyle } from '../../server/src/services/cellFormat.js';
import {
  buildFormattingUpdates,
  selectionStyleMatrix,
  styleToCss,
} from '../../client/src/components/spreadsheet/cellStyle.js';

const ROWS = Number(process.env.ROWS || 5000);
const ITERATIONS = Number(process.env.ITERATIONS || 20);
const COLUMNS = Array.from({ length: 12 }, (_, index) => `Column ${index + 1}`);
const STYLES = [
  { bold: true },
  { italic: true, fontColor: '#e8b64c' },
  { fillColor: '#2a1b4d', fontSize: 14 },
  { fontFamily: 'consolas', underline: true },
  { strike: true },
];

function makeRows() {
  const rows = [];
  for (let row = 0; row < ROWS; row += 1) {
    const formatting = {};
    // Roughly one formatted cell in eleven, matching a real imported sheet.
    for (let column = 0; column < COLUMNS.length; column += 1) {
      if ((row * 7 + column * 3) % 11 === 0) {
        formatting[COLUMNS[column]] = STYLES[(row + column) % STYLES.length];
      }
    }
    rows.push({ id: `row-${row}`, rowIndex: row, rowData: {}, formatting });
  }
  return rows;
}

function time(label, fn) {
  for (let i = 0; i < 3; i += 1) fn(); // warm the JIT
  const start = performance.now();
  for (let i = 0; i < ITERATIONS; i += 1) fn();
  const perCall = (performance.now() - start) / ITERATIONS;
  console.log(`${label.padEnd(56)} ${perCall.toFixed(3)} ms`);
  return perCall;
}

const rows = makeRows();
const cells = rows.length * COLUMNS.length;
const formatted = rows.reduce((sum, row) => sum + Object.keys(row.formatting).length, 0);

console.log(`Worksheet: ${ROWS} rows x ${COLUMNS.length} columns = ${cells} cells (${formatted} formatted)`);
console.log(`Iterations per measurement: ${ITERATIONS}`);
console.log('');

// 1. styleToCss over every cell: warm (later renders) and cold (new data).
time('styleToCss — all cells, warm cache (later render)', () => {
  for (const row of rows) {
    for (const column of COLUMNS) styleToCss(row.formatting[column]);
  }
});
time('styleToCss — all cells, cold cache (new data)', () => {
  // Fresh style objects defeat the WeakMap, which is what a re-fetched page does.
  const fresh = rows.map((row) => ({
    ...row,
    formatting: Object.fromEntries(
      Object.entries(row.formatting).map(([column, style]) => [column, { ...style }]),
    ),
  }));
  for (const row of fresh) {
    for (const column of COLUMNS) styleToCss(row.formatting[column]);
  }
});

// 2. A range the size of the API's 2000-cell limit.
const selection = { startRow: 0, startColumn: 0, endRow: 166, endColumn: 11 };
const selected = 167 * COLUMNS.length;
time(`buildFormattingUpdates — ${selected} cell range`, () => {
  buildFormattingUpdates(rows, COLUMNS, selection, { bold: true });
});
time(`selectionStyleMatrix — ${selected} cell range`, () => {
  selectionStyleMatrix(rows, COLUMNS, selection);
});

// 3. Server-side validation of a full 2000-cell batch.
const batch = Array.from({ length: 2000 }, (_, index) => ({
  rowId: `row-${index % 500}`,
  column: COLUMNS[index % COLUMNS.length],
  style: index % 3 === 0 ? { bold: true, fillColor: '#2a1b4d' } : { fontSize: 14, fontColor: '#e8b64c' },
}));
time('parseCellStyle — 2000 cell batch (server validation)', () => {
  for (const update of batch) parseCellStyle(update.style);
});
