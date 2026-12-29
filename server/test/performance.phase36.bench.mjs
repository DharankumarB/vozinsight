/**
 * Phase 3.6 formatting performance harness.
 *
 * IMPORTANT — read this before trusting any number below.
 *
 * This measures the pure-JavaScript work that scales with cell count:
 *
 *   1. `formatValue`      — drawing one cell. The grid calls this once per
 *                           visible cell, so it is the hottest path in the
 *                           product.
 *   2. `parseCellStyle` + `applyStylePatch` — applying a formatting change,
 *                           which is what every formatting request does once
 *                           per cell.
 *   3. `sanitizeStoredNumberFormat` — reading a stored format back, which every
 *                           render does before it can draw.
 *   4. `writeXlsxExport` / `writeCsvExport` — the real writers, end to end.
 *   5. sort and filter over typed values — the comparison work the query layer
 *                           does per row.
 *
 * It does NOT measure MongoDB I/O, network latency, index behaviour or the
 * Express layer, because no MongoDB server is available in this sandbox. The
 * real-MongoDB persistence behaviour is covered by
 * `server/test/mongoFormatting.test.js`, which runs in CI against a pinned
 * `mongo` service.
 *
 * It also does NOT measure browser rendering or scrolling. Those need a real
 * Chromium and are covered by `client/e2e/`.
 *
 * Run with: node server/test/performance.phase36.bench.mjs
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyStylePatch, parseCellStyle, sanitizeStoredStyle } from '../src/services/cellFormat.js';
import {
  formatValue,
  sanitizeStoredNumberFormat,
} from '../src/services/numberFormat.js';
import { writeCsvExport, writeXlsxExport } from '../src/services/exportWriters.js';

const SIZES = [1000, 5000, 10000, 20000];
const COLUMNS = ['City', 'Status', 'Premium', 'Rate', 'PolicyDate', 'Notes'];
const COLUMN_TYPES = new Map([
  ['City', 'string'],
  ['Status', 'string'],
  ['Premium', 'number'],
  ['Rate', 'number'],
  ['PolicyDate', 'date'],
  ['Notes', 'string'],
]);
const CITIES = ['Chennai', 'Mumbai', 'Delhi', 'Bengaluru', 'Hyderabad'];
const STATUSES = ['Active', 'Lapsed', 'Pending'];

const CURRENCY_INR = { category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' };
const PERCENTAGE = { category: 'percentage', decimals: 1 };
const DATE_DMY = { category: 'date', pattern: 'dd/mm/yyyy' };
const CUSTOM = { category: 'custom', pattern: '#,##0.00' };

function makeRows(count) {
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({
      id: `row-${index}`,
      rowIndex: index,
      rowData: {
        City: CITIES[index % CITIES.length],
        Status: STATUSES[index % STATUSES.length],
        Premium: Math.round((index % 5000) * 1234.5678 * 100) / 100,
        Rate: Math.round((index % 100) * 0.001234 * 1e6) / 1e6,
        PolicyDate: `2024-${String((index % 12) + 1).padStart(2, '0')}-${String((index % 28) + 1).padStart(2, '0')}`,
        Notes: `note ${index}`,
      },
      formulas: {},
      formatting: {
        Premium: { numberFormat: CURRENCY_INR },
        Rate: { numberFormat: PERCENTAGE },
        PolicyDate: { numberFormat: DATE_DMY },
      },
    });
  }
  return rows;
}

function time(label, run) {
  const started = process.hrtime.bigint();
  const result = run();
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
  return { label, ms: elapsed, result };
}

function ms(value) {
  return `${value.toFixed(1)} ms`;
}

/** Throughput in cells per second, which is the number that predicts UI feel. */
function cellsPerSecond(cells, elapsedMs) {
  if (elapsedMs <= 0) return Infinity;
  return Math.round((cells / elapsedMs) * 1000);
}

console.log('Phase 3.6 formatting performance');
console.log('================================');
console.log(`Node ${process.version}, ${process.arch}, ${process.platform}`);
console.log('Pure JavaScript only — no MongoDB, no browser. See the header.\n');

const summary = [];

for (const size of SIZES) {
  const rows = makeRows(size);
  const cellCount = rows.length * COLUMNS.length;
  console.log(`--- ${size.toLocaleString('en-US')} rows (${cellCount.toLocaleString('en-US')} cells) ---`);

  // 1. Rendering: the grid's hot path.
  const render = time('formatValue', () => {
    let checksum = 0;
    for (const row of rows) {
      for (const column of COLUMNS) {
        const value = row.rowData[column];
        const format = row.formatting?.[column]?.numberFormat;
        if (!format) continue;
        const drawn = formatValue(value, COLUMN_TYPES.get(column), format);
        checksum += drawn.length;
      }
    }
    return checksum;
  });
  const renderCells = rows.length * 3; // Premium, Rate, PolicyDate carry formats
  console.log(`  render (3 formatted columns)   ${ms(render.ms)}  ${cellsPerSecond(renderCells, render.ms).toLocaleString('en-US')} cells/s`);

  // 2. Applying a formatting change to every cell.
  const apply = time('parseCellStyle+applyStylePatch', () => {
    let checksum = 0;
    for (const row of rows) {
      for (const column of COLUMNS) {
        const parsed = parseCellStyle({ numberFormat: CUSTOM, bold: true });
        const merged = applyStylePatch(row.formatting?.[column], parsed);
        checksum += Object.keys(merged).length;
      }
    }
    return checksum;
  });
  console.log(`  apply format to every cell     ${ms(apply.ms)}  ${cellsPerSecond(cellCount, apply.ms).toLocaleString('en-US')} cells/s`);

  // 3. Reading a stored format back, which every render does first.
  const read = time('sanitizeStoredNumberFormat', () => {
    let checksum = 0;
    for (const row of rows) {
      for (const column of COLUMNS) {
        const stored = sanitizeStoredNumberFormat(row.formatting?.[column]?.numberFormat);
        checksum += stored ? 1 : 0;
      }
    }
    return checksum;
  });
  console.log(`  read stored format per cell    ${ms(read.ms)}  ${cellsPerSecond(cellCount, read.ms).toLocaleString('en-US')} cells/s`);

  // 4. Sanitising a whole style map, which the export path does per cell.
  const sanitize = time('sanitizeStoredStyle', () => {
    let checksum = 0;
    for (const row of rows) {
      for (const column of COLUMNS) {
        const safe = sanitizeStoredStyle(row.formatting?.[column]);
        checksum += Object.keys(safe).length;
      }
    }
    return checksum;
  });
  console.log(`  sanitise style per cell        ${ms(sanitize.ms)}  ${cellsPerSecond(cellCount, sanitize.ms).toLocaleString('en-US')} cells/s`);

  // 5. Sorting and filtering over typed values.
  const sort = time('sort by typed value', () => {
    const copy = rows.slice();
    copy.sort((left, right) => left.rowData.Premium - right.rowData.Premium);
    return copy[0].rowData.Premium;
  });
  const filter = time('filter by typed value', () => {
    let count = 0;
    for (const row of rows) {
      if (row.rowData.Premium > 1000 && row.rowData.Status === 'Active') count += 1;
    }
    return count;
  });
  console.log(`  sort ascending by value        ${ms(sort.ms)}`);
  console.log(`  filter (>1000 and Active)      ${ms(filter.ms)}`);

  summary.push({ size, cellCount, render: render.ms, apply: apply.ms, read: read.ms, sanitize: sanitize.ms, sort: sort.ms, filter: filter.ms });
  console.log('');
}

// 6. Real writers, end to end.
console.log('--- real export writers ---');
for (const size of SIZES) {
  const rows = makeRows(size);
  const directory = await mkdtemp(path.join(tmpdir(), 'vozinsight-p36-bench-'));
  try {
    const xlsxPath = path.join(directory, 'out.xlsx');
    async function* xlsxRows() {
      for (const row of rows) yield row;
    }
    const xlsxStart = process.hrtime.bigint();
    await writeXlsxExport({
      filePath: xlsxPath, columns: COLUMNS, columnTypes: COLUMN_TYPES, rows: xlsxRows(), meta: {},
    });
    const xlsxMs = Number(process.hrtime.bigint() - xlsxStart) / 1e6;

    const csvPath = path.join(directory, 'out.csv');
    async function* csvRows() {
      for (const row of rows) yield row;
    }
    const csvStart = process.hrtime.bigint();
    await writeCsvExport({
      filePath: csvPath, columns: COLUMNS, columnTypes: COLUMN_TYPES, rows: csvRows(),
    });
    const csvMs = Number(process.hrtime.bigint() - csvStart) / 1e6;

    console.log(`  ${String(size).padStart(6)} rows  xlsx ${ms(xlsxMs).padStart(12)}   csv ${ms(csvMs).padStart(12)}`);
    summary.find((entry) => entry.size === size).xlsx = xlsxMs;
    summary.find((entry) => entry.size === size).csv = csvMs;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

console.log('\nSummary (ms)');
console.log('rows     cells    render   apply    read     sanitise sort     filter   xlsx     csv');
for (const entry of summary) {
  const pad = (value, width) => String(value === undefined ? '-' : value.toFixed(1)).padStart(width);
  console.log(
    String(entry.size).padStart(6)
    + String(entry.cellCount).padStart(9)
    + pad(entry.render, 9)
    + pad(entry.apply, 9)
    + pad(entry.read, 9)
    + pad(entry.sanitize, 9)
    + pad(entry.sort, 9)
    + pad(entry.filter, 9)
    + pad(entry.xlsx, 9)
    + pad(entry.csv, 9),
  );
}

// Scaling check: the work is linear in cell count, so doubling the rows should
// roughly double the time. A super-linear jump would be a real finding.
// The render loop only draws the three formatted columns, so the denominator is
// the formatted-cell count, not the total cell count.
console.log('\nScaling (render time per 1,000 formatted cells)');
for (const entry of summary) {
  const formatted = entry.size * 3;
  const perThousand = (entry.render / formatted) * 1000;
  console.log(`  ${String(entry.size).padStart(6)} rows: ${perThousand.toFixed(3)} ms per 1,000 formatted cells`);
}
