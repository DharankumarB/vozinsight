/**
 * Worksheet chart tests (Phase 3.7, Feature E).
 *
 * The property these tests protect is that a chart reads the worksheet and never
 * invents a value. A chart that drew a blank cell as zero would be lying about
 * the data, and a chart that cached a snapshot would drift away from its source.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHART_LIMITATIONS,
  CHART_TYPES,
  MAX_CHART_SERIES,
  extractChartPoints,
  sanitizeChart,
  sanitizeCharts,
} from '../src/services/worksheetChart.js';

const COLUMNS = ['City', 'Revenue', 'Premium', 'Target'];

function chart(overrides = {}) {
  return {
    id: 'chart-1',
    type: 'column',
    title: 'Revenue by city',
    startRow: 0,
    endRow: 9,
    startColumn: 'City',
    endColumn: 'Target',
    categoryColumn: 'City',
    valueColumns: ['Revenue'],
    ...overrides,
  };
}

const rows = [
  { rowIndex: 0, rowData: { City: 'Chennai', Revenue: 1000, Premium: 200, Target: 1200 } },
  { rowIndex: 1, rowData: { City: 'Delhi', Revenue: 2000, Premium: 400, Target: 1800 } },
  { rowIndex: 2, rowData: { City: 'Mumbai', Revenue: 3000, Premium: 600, Target: 2800 } },
];

test('exposes the six required chart types', () => {
  assert.deepEqual(CHART_TYPES, ['column', 'bar', 'line', 'pie', 'area', 'scatter']);
});

test('a valid chart definition sanitises to the documented shape', () => {
  const clean = sanitizeChart(chart(), COLUMNS);
  assert.equal(clean.type, 'column');
  assert.equal(clean.categoryColumn, 'City');
  assert.deepEqual(clean.valueColumns, ['Revenue']);
  assert.equal(clean.showLegend, true);
  // Defaults for anything the caller left out.
  assert.ok(clean.width >= 160 && clean.width <= 4000);
  assert.ok(clean.height >= 120 && clean.height <= 3000);
});

test('an unknown chart type is refused', () => {
  assert.throws(() => sanitizeChart(chart({ type: 'radar' }), COLUMNS), /chart type must be one of/);
});

test('a chart needs a category column inside its own range', () => {
  assert.throws(() => sanitizeChart(chart({ categoryColumn: '' }), COLUMNS), /needs a category column/);
  // A category outside the range would read a column the chart does not claim.
  assert.throws(
    () => sanitizeChart(chart({ startColumn: 'Revenue', endColumn: 'Target', categoryColumn: 'City' }), COLUMNS),
    /inside its own range/,
  );
});

test('a chart needs at least one value column, and not too many', () => {
  assert.throws(() => sanitizeChart(chart({ valueColumns: [] }), COLUMNS), /at least one value column/);
  const many = COLUMNS.concat(Array.from({ length: MAX_CHART_SERIES }, (_, index) => `C${index}`));
  assert.throws(
    () => sanitizeChart(chart({ valueColumns: Array.from({ length: MAX_CHART_SERIES + 1 }, () => 'Revenue') }), COLUMNS),
    /at most/,
  );
});

test('a series cannot be its own category column', () => {
  // That would plot a city name as a number.
  assert.throws(
    () => sanitizeChart(chart({ categoryColumn: 'Revenue', valueColumns: ['Revenue'] }), COLUMNS),
    /cannot be its own category column/,
  );
});

test('duplicate series are collapsed so the legend cannot lie', () => {
  const clean = sanitizeChart(chart({ valueColumns: ['Revenue', 'Revenue', 'Premium'] }), COLUMNS);
  assert.deepEqual(clean.valueColumns, ['Revenue', 'Premium']);
});

test('a series outside the chart range is refused', () => {
  assert.throws(
    () => sanitizeChart(chart({ startColumn: 'City', endColumn: 'Revenue', valueColumns: ['Target'] }), COLUMNS),
    /must be inside its own range/,
  );
});

test('a chart whose column is not in the sheet is refused', () => {
  assert.throws(() => sanitizeChart(chart({ startColumn: 'NotAColumn' }), COLUMNS), /not in this sheet/);
});

test('a reversed column range is refused rather than reordered', () => {
  assert.throws(
    () => sanitizeChart(chart({ startColumn: 'Target', endColumn: 'City' }), COLUMNS),
    /start column must not come after its end column/,
  );
});

test('an over-long title is refused', () => {
  assert.throws(() => sanitizeChart(chart({ title: 'x'.repeat(121) }), COLUMNS), /title may be at most/);
});

test('dimensions are clamped rather than trusted', () => {
  const huge = sanitizeChart(chart({ width: 999999, height: -50 }), COLUMNS);
  assert.equal(huge.width, 4000);
  assert.equal(huge.height, 120);
  const tiny = sanitizeChart(chart({ width: 1, height: 2 }), COLUMNS);
  assert.equal(tiny.width, 160);
  assert.equal(tiny.height, 120);
});

test('extracting points reads real values from the worksheet rows', () => {
  const clean = sanitizeChart(chart(), COLUMNS);
  const { points, skipped, total } = extractChartPoints({ chart: clean, rows });
  assert.equal(total, 3);
  assert.equal(skipped, 0);
  assert.deepEqual(points.map((point) => point.category), ['Chennai', 'Delhi', 'Mumbai']);
  assert.equal(points[0].values.Revenue, 1000);
});

test('a blank cell is skipped, never drawn as zero', () => {
  // This is the property that matters most: a chart must not invent a value the
  // user never typed.
  const withBlank = [
    ...rows,
    { rowIndex: 3, rowData: { City: 'Pune', Revenue: null, Premium: null, Target: null } },
    { rowIndex: 4, rowData: { City: 'Goa', Revenue: '', Premium: '', Target: '' } },
  ];
  const clean = sanitizeChart(chart({ endRow: 9 }), COLUMNS);
  const { points, skipped, total } = extractChartPoints({ chart: clean, rows: withBlank });
  assert.equal(total, 5);
  assert.equal(skipped, 2, 'both blank rows are counted as skipped');
  assert.equal(points.length, 3);
  assert.equal(points.every((point) => point.values.Revenue !== 0), true);
});

test('a non-numeric value is not coerced into a number', () => {
  const withText = [{ rowIndex: 0, rowData: { City: 'Chennai', Revenue: 'N/A', Premium: null, Target: null } }];
  const clean = sanitizeChart(chart(), COLUMNS);
  const { points, skipped } = extractChartPoints({ chart: clean, rows: withText });
  assert.equal(skipped, 1);
  assert.equal(points.length, 0);
});

test('a numeric string is accepted, but only if it parses completely', () => {
  const mixed = [
    { rowIndex: 0, rowData: { City: 'A', Revenue: '1234', Premium: null, Target: null } },
    { rowIndex: 1, rowData: { City: 'B', Revenue: '12abc', Premium: null, Target: null } },
  ];
  const clean = sanitizeChart(chart(), COLUMNS);
  const { points, skipped } = extractChartPoints({ chart: clean, rows: mixed });
  assert.equal(points.length, 1);
  assert.equal(points[0].values.Revenue, 1234);
  assert.equal(skipped, 1);
});

test('rows outside the chart range are not plotted', () => {
  const outside = [
    { rowIndex: 0, rowData: { City: 'Inside', Revenue: 10, Premium: null, Target: null } },
    { rowIndex: 50, rowData: { City: 'Outside', Revenue: 999, Premium: null, Target: null } },
  ];
  const clean = sanitizeChart(chart({ endRow: 9 }), COLUMNS);
  const { points } = extractChartPoints({ chart: clean, rows: outside });
  assert.equal(points.length, 1);
  assert.equal(points[0].category, 'Inside');
});

test('a chart with multiple series reads each one', () => {
  const clean = sanitizeChart(chart({ valueColumns: ['Revenue', 'Premium'] }), COLUMNS);
  const { points } = extractChartPoints({ chart: clean, rows });
  assert.deepEqual(points[1].values, { Revenue: 2000, Premium: 400 });
});

test('a chart definition stores no data at all', () => {
  const clean = sanitizeChart(chart(), COLUMNS);
  assert.deepEqual(Object.keys(clean).sort(), [
    'anchorColumn', 'anchorRow', 'categoryColumn', 'endColumn', 'endRow',
    'height', 'id', 'showLegend', 'startColumn', 'startRow', 'title', 'type',
    'valueColumns', 'width',
  ]);
  // There is no field that could hold a snapshot of the values.
  assert.equal(JSON.stringify(clean).includes('Chennai'), false);
  assert.equal(JSON.stringify(clean).includes('1000'), false);
});

test('deleting a chart leaves every cell value untouched', () => {
  const before = JSON.stringify(rows);
  const charts = sanitizeCharts([chart()], COLUMNS);
  assert.equal(charts.length, 1);
  assert.deepEqual(sanitizeCharts([], COLUMNS), []);
  assert.equal(JSON.stringify(rows), before);
});

test('a chart list rejects duplicate ids', () => {
  assert.throws(
    () => sanitizeCharts([chart({ id: 'dup' }), chart({ id: 'dup', title: 'Other' })], COLUMNS),
    /already exists/,
  );
});

test('an empty chart list is allowed and means no charts', () => {
  assert.deepEqual(sanitizeCharts([], COLUMNS), []);
  assert.deepEqual(sanitizeCharts(null, COLUMNS), []);
});

test('the limitations are stated rather than implied', () => {
  assert.equal(CHART_LIMITATIONS.staticDefinitionsOnly, true);
  assert.match(CHART_LIMITATIONS.reason, /recharts/);
  assert.match(CHART_LIMITATIONS.reason, /dashboard/);
});
