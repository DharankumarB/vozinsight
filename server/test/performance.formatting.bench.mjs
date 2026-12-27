/**
 * Phase 3.3 formatting performance harness.
 *
 * IMPORTANT — read this before trusting any number below.
 *
 * Borders are a nested object (`borders.<side>.<property>`), so a border patch
 * costs more work than a flat property patch: the merge has to copy one level
 * deeper and the XLSX mapping has to translate four edges. This measures the
 * three pieces of that work that Phase 3.3 added and that scale with cell count:
 *
 *   1. `applyStylePatch` — merging a border patch into an existing style, which
 *      is what every formatting request does once per cell.
 *   2. `styleToXlsx` — mapping a border map onto the ExcelJS shape, which every
 *      exported cell with a border goes through.
 *   3. `writeXlsxExport` — the real writer, over a dataset whose cells carry
 *      borders, so the end-to-end cost of the feature is visible.
 *
 * It does NOT measure MongoDB I/O, because no MongoDB server is available in
 * this sandbox. The real-MongoDB persistence behaviour is covered by
 * `server/test/mongoFormatting.test.js`, which runs in CI against a pinned
 * `mongo` service.
 *
 * Run with: node server/test/performance.formatting.bench.mjs
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyStylePatch, parseCellStyle, styleToXlsx } from '../src/services/cellFormat.js';
import { writeXlsxExport } from '../src/services/exportWriters.js';

const COLUMNS = ['City', 'Status', 'Premium', 'PolicyDate', 'Region', 'Notes'];
const CITIES = ['Chennai', 'Mumbai', 'Delhi', 'Bengaluru', 'Hyderabad'];
const STATUSES = ['Active', 'Lapsed', 'Pending'];
const REGIONS = ['North', 'South', 'East', 'West'];

/** A fully bordered style, the most expensive shape the merge handles. */
const BORDERED_STYLE = Object.freeze({
  bold: true,
  fillColor: '#efe4ff',
  fontColor: '#1f6feb',
  borders: {
    top: { style: 'solid', color: '#1f6feb', width: 1 },
    bottom: { style: 'dotted', color: '#e8b64c', width: 3 },
    left: { style: 'dashed', color: '#3ddc97', width: 2 },
    right: { style: 'solid', color: '#ff7a7a', width: 1 },
  },
});

function bench(label, iterations, run) {
  // Warm up so the first JIT-unoptimised pass is not the number reported.
  for (let index = 0; index < Math.min(iterations, 1000); index += 1) run(index);
  const start = process.hrtime.bigint();
  for (let index = 0; index < iterations; index += 1) run(index);
  const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  const perOperation = elapsed / iterations;
  console.log(
    `  ${label.padEnd(52)} ${iterations.toLocaleString('en-US').padStart(9)} ops  `
    + `${elapsed.toFixed(1).padStart(9)} ms  ${(perOperation * 1000).toFixed(3).padStart(9)} us/op  `
    + `${Math.round(iterations / (elapsed / 1000)).toLocaleString('en-US').padStart(12)} ops/s`,
  );
  return { iterations, elapsed, perOperation };
}

function buildRows(count, withBorders) {
  const rows = [];
  const start = Date.UTC(2023, 0, 1);
  for (let index = 0; index < count; index += 1) {
    const formatting = {};
    if (withBorders) {
      // Every other row carries a border on every column, so the writer has to
      // map a real border map for a substantial share of the cells.
      if (index % 2 === 0) {
        for (const column of COLUMNS) formatting[column] = BORDERED_STYLE;
      }
    }
    rows.push({
      id: `row-${index}`,
      rowIndex: index,
      rowData: {
        City: CITIES[index % CITIES.length],
        Status: STATUSES[index % STATUSES.length],
        Premium: 1000 + (index % 100) * 100,
        PolicyDate: new Date(start + (index % 365) * 86400000).toISOString().slice(0, 10),
        Region: REGIONS[index % REGIONS.length],
        Notes: index % 4 === 0 ? '' : `Note ${index}`,
      },
      formulas: {},
      formatting,
    });
  }
  return rows;
}

async function main() {
  console.log('Phase 3.3 formatting performance');
  console.log(`Node ${process.version}, ${process.arch}, ${process.platform}`);
  console.log('');

  console.log('1. Border patch merge (applyStylePatch)');
  const parsedPatch = parseCellStyle({ borders: { top: { color: '#ff7a7a' } } });
  bench('  merge one edge into a bordered style', 200_000, () => {
    applyStylePatch(BORDERED_STYLE, parsedPatch);
  });
  const parsedFlatPatch = parseCellStyle({ fontColor: '#ff7a7a' });
  bench('  merge one flat property (baseline)', 200_000, () => {
    applyStylePatch(BORDERED_STYLE, parsedFlatPatch);
  });
  bench('  clear every edge (four null sides)', 200_000, () => {
    applyStylePatch(BORDERED_STYLE, parseCellStyle({ borders: { top: null, bottom: null, left: null, right: null } }));
  });
  console.log('');

  console.log('2. Border to ExcelJS mapping (styleToXlsx)');
  bench('  map a fully bordered style', 200_000, () => {
    styleToXlsx(BORDERED_STYLE);
  });
  bench('  map a style with no borders (baseline)', 200_000, () => {
    styleToXlsx({ bold: true, fillColor: '#efe4ff' });
  });
  console.log('');

  console.log('3. Real XLSX export with borders');
  const directory = await mkdtemp(path.join(tmpdir(), 'vozinsight-bench-'));
  try {
    for (const count of [1000, 5000, 20000]) {
      const rows = buildRows(count, true);
      const filePath = path.join(directory, `bordered-${count}.xlsx`);
      const start = process.hrtime.bigint();
      await writeXlsxExport({
        filePath,
        columns: COLUMNS,
        columnTypes: new Map(COLUMNS.map((column) => [column, column === 'Premium' ? 'number' : 'string'])),
        rows,
        meta: { generatedAt: new Date('2026-01-01T00:00:00Z') },
      });
      const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
      const cells = count * COLUMNS.length;
      console.log(
        `  ${count.toLocaleString('en-US').padStart(6)} rows (${cells.toLocaleString('en-US').padStart(7)} cells)`
        + `  ${elapsed.toFixed(1).padStart(9)} ms  ${Math.round(cells / (elapsed / 1000)).toLocaleString('en-US').padStart(12)} cells/s`,
      );
    }

    // The same export with no formatting at all, so the border cost is visible
    // as a delta rather than as a single number.
    for (const count of [5000, 20000]) {
      const rows = buildRows(count, false);
      const filePath = path.join(directory, `plain-${count}.xlsx`);
      const start = process.hrtime.bigint();
      await writeXlsxExport({
        filePath,
        columns: COLUMNS,
        columnTypes: new Map(COLUMNS.map((column) => [column, column === 'Premium' ? 'number' : 'string'])),
        rows,
        meta: { generatedAt: new Date('2026-01-01T00:00:00Z') },
      });
      const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
      const cells = count * COLUMNS.length;
      console.log(
        `  ${count.toLocaleString('en-US').padStart(6)} rows (${cells.toLocaleString('en-US').padStart(7)} cells) unformatted`
        + `  ${elapsed.toFixed(1).padStart(9)} ms  ${Math.round(cells / (elapsed / 1000)).toLocaleString('en-US').padStart(12)} cells/s`,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
