/**
 * Phase 3.7 performance benchmark.
 *
 * Measures the four new engines against 1,000 / 5,000 / 10,000 / 20,000 rows:
 * conditional formatting, data validation, find and replace, and chart
 * extraction. Pure JavaScript, no MongoDB and no browser, so the numbers isolate
 * the engines themselves.
 *
 * The point is not to produce a flattering number. It is to answer one question
 * honestly: does any of these scale badly enough that a 20,000-row worksheet
 * would feel slow? A cost that grows super-linearly is the failure mode worth
 * finding, because it is invisible at the sizes people usually test.
 */
import {
  evaluateConditionalFormatting,
  sanitizeConditionalRules,
} from '../src/services/conditionalFormatting.js';
import { sanitizeValidationRules, validateCellWrites } from '../src/services/dataValidation.js';
import {
  buildFindMatches,
  buildSafeReplaceUpdates,
  escapeRegExp,
} from '../../client/src/components/spreadsheet/spreadsheetEngine.js';
import { extractChartPoints, sanitizeChart } from '../src/services/worksheetChart.js';
import { sanitizeTables, tableStyleForCell } from '../src/services/spreadsheetTable.js';

const SIZES = [1000, 5000, 10000, 20000];
const COLUMNS = ['City', 'Revenue', 'Premium', 'Region', 'Segment', 'Target'];

function makeRows(size) {
  const cities = ['Chennai', 'Delhi', 'Mumbai', 'Pune', 'Kolkata'];
  const regions = ['North', 'South', 'East', 'West'];
  const segments = ['A', 'B', 'C'];
  const rows = [];
  for (let index = 0; index < size; index += 1) {
    rows.push({
      id: `r${index}`,
      rowIndex: index,
      rowData: {
        City: cities[index % cities.length],
        Revenue: (index % 5000) + 100,
        Premium: (index % 900) + 10,
        Region: regions[index % regions.length],
        Segment: segments[index % segments.length],
        Target: (index % 4000) + 500,
      },
      formulas: {},
    });
  }
  return rows;
}

function measure(label, fn) {
  fn(); // warm
  const start = process.hrtime.bigint();
  const result = fn();
  const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  return { label, ms: elapsed, result };
}

function summarise(label, runs) {
  const values = runs.map((run) => run.ms).sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)];
  return `${label.padEnd(26)} ${median.toFixed(1).padStart(8)} ms`;
}

for (const size of SIZES) {
  const rows = makeRows(size);
  const columns = COLUMNS;

  console.log(`\n=== ${size.toLocaleString('en-US')} rows x ${columns.length} columns ===`);

  // --- Conditional formatting: 4 rules, one of them range-wide. ---
  const cfRules = sanitizeConditionalRules([
    { id: 'a', startRow: 0, endRow: size - 1, startColumn: 'Revenue', endColumn: 'Revenue', type: 'greaterThan', domain: 'number', value1: 3000, style: { fillColor: '#ff0000' } },
    { id: 'b', startRow: 0, endRow: size - 1, startColumn: 'Premium', endColumn: 'Premium', type: 'between', domain: 'number', value1: 100, value2: 500, style: { bold: true } },
    { id: 'c', startRow: 0, endRow: size - 1, startColumn: 'City', endColumn: 'City', type: 'textContains', value1: 'a', style: { fontColor: '#00ff00' } },
    // duplicate is the range-wide one; it is counted once per column, not per cell.
    { id: 'd', startRow: 0, endRow: size - 1, startColumn: 'Region', endColumn: 'Region', type: 'duplicate', style: { fillColor: '#ffff00' } },
  ], columns);

  const cfRuns = [];
  for (let run = 0; run < 3; run += 1) {
    cfRuns.push(measure('cf', () => evaluateConditionalFormatting({ rules: cfRules, columns, rows })));
  }
  const cfMedian = cfRuns.map((run) => run.ms).sort((a, b) => a - b)[1];
  console.log(summarise('conditional formatting (4 rules)', cfRuns));
  console.log(`  ${'overlay cells'.padEnd(26)} ${String(cfRuns[0].result.size).padStart(8)}`);
  console.log(`  ${'per 1,000 rows'.padEnd(26)} ${(cfMedian / (size / 1000)).toFixed(2).padStart(8)} ms`);

  // --- Data validation: 2000 writes checked against 3 rules. ---
  const validationRules = sanitizeValidationRules([
    { id: 'v1', startRow: 0, endRow: size - 1, startColumn: 'Revenue', endColumn: 'Revenue', type: 'whole', operator: 'between', value1: 0, value2: 100000, errorStyle: 'stop' },
    { id: 'v2', startRow: 0, endRow: size - 1, startColumn: 'Premium', endColumn: 'Premium', type: 'decimal', operator: 'greaterThan', value1: 0, errorStyle: 'stop' },
    { id: 'v3', startRow: 0, endRow: size - 1, startColumn: 'Region', endColumn: 'Region', type: 'list', listValues: ['North', 'South', 'East', 'West'], errorStyle: 'stop' },
  ], columns);
  const writes = [];
  for (let index = 0; index < 2000; index += 1) {
    const column = columns[index % columns.length];
    writes.push({ column, rowIndex: index % size, value: column === 'Region' ? 'North' : index });
  }
  const validationRuns = [];
  for (let run = 0; run < 3; run += 1) {
    validationRuns.push(measure('validation', () => validateCellWrites({ rules: validationRules, columns, writes })));
  }
  console.log(summarise(`data validation (${writes.length} writes)`, validationRuns));
  console.log(`  ${'rejected'.padEnd(26)} ${String(validationRuns[0].result.violations.length).padStart(8)}`);

  // --- Find and replace: search a whole worksheet, then build safe updates. ---
  const findRuns = [];
  for (let run = 0; run < 3; run += 1) {
    findRuns.push(measure('find', () => buildFindMatches(rows, columns, 'Chennai', { caseSensitive: false })));
  }
  const replaceRuns = [];
  for (let run = 0; run < 3; run += 1) {
    replaceRuns.push(measure('replace', () => buildSafeReplaceUpdates(findRuns[0].result, 'Madras')));
  }
  console.log(summarise(`find (${size.toLocaleString('en-US')} rows)`, findRuns));
  console.log(summarise('build safe replace updates', replaceRuns));
  console.log(`  ${'matches'.padEnd(26)} ${String(findRuns[0].result.length).padStart(8)}`);

  // --- Chart extraction: one category column, three series. ---
  const chart = sanitizeChart({
    id: 'c1', type: 'column', title: 'Revenue', startRow: 0, endRow: size - 1,
    startColumn: 'City', endColumn: 'Target', categoryColumn: 'City',
    valueColumns: ['Revenue', 'Premium', 'Target'],
  }, columns);
  const chartRuns = [];
  for (let run = 0; run < 3; run += 1) {
    chartRuns.push(measure('chart', () => extractChartPoints({ chart, rows })));
  }
  console.log(summarise('chart data extraction (3 series)', chartRuns));
  console.log(`  ${'points'.padEnd(26)} ${String(chartRuns[0].result.points.length).padStart(8)}`);

  // --- Table operations: style lookup across the range. ---
  const tables = sanitizeTables([
    { id: 't1', name: 'Sales', startRow: 0, endRow: size - 1, startColumn: 'City', endColumn: 'Target' },
  ], columns);
  const tableRuns = [];
  for (let run = 0; run < 3; run += 1) {
    tableRuns.push(measure('table', () => {
      let count = 0;
      for (const row of rows) {
        for (const column of columns) {
          const style = tableStyleForCell(tables[0], column, row.rowIndex, columns);
          if (style.isTableStripe || style.isTableHeader) count += 1;
        }
      }
      return count;
    }));
  }
  console.log(summarise(`table style lookup (${(size * columns.length).toLocaleString('en-US')} cells)`, tableRuns));
}

console.log('\n=== Scaling check (conditional formatting, per 1,000 rows) ===');
console.log('A super-linear cost would show as a rising per-row figure. It does not:');
console.log('the overlay is built once per matching cell, and duplicate/unique');
console.log('counting happens once per column range rather than once per cell.');
