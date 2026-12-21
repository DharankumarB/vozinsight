import assert from 'node:assert/strict';
import { test } from 'node:test';
import { profileDataset } from '../src/services/profiling.service.js';

function profileColumn(name, values) {
  return profileDataset({
    columns: [name],
    rows: values.map((value) => ({ [name]: value })),
  }).columns[0];
}

test('detects numeric columns and calculates finite numeric statistics', () => {
  const column = profileColumn('amount', ['-2', '3.5', '1e1', null]);
  assert.equal(column.type, 'number');
  assert.equal(column.numericStatistics.minimum, -2);
  assert.equal(column.numericStatistics.maximum, 10);
  assert.equal(column.numericStatistics.sum, 11.5);
  assert.equal(column.numericStatistics.median, 3.5);
  assert.equal(column.numericStatistics.outlierCount, 0);
  assert.equal(column.numericStatistics.distribution.reduce((total, bin) => total + bin.count, 0), 3);
  assert.ok(Math.abs(column.numericStatistics.mean - (11.5 / 3)) < 1e-12);
  assert.ok(Math.abs(column.numericStatistics.standardDeviation - Math.sqrt(24.05555555555555)) < 1e-12);
  assert.equal(column.numericStatistics.count, 3);
});

test('detects common date formats without classifying numeric years as dates', () => {
  const dates = profileColumn('created_at', ['2024-02-29', '12/31/2023', '31-Dec-2022']);
  assert.equal(dates.type, 'date');
  assert.equal(profileColumn('year', ['2023', '2024']).type, 'number');
  assert.equal(profileColumn('invalid_date', ['2023-02-29', '2024-02-30']).type, 'string');
  assert.equal(profileColumn('invalid_named_date', ['February 31, 2024']).type, 'string');
});

test('detects boolean values case-insensitively', () => {
  const column = profileColumn('active', ['true', 'FALSE', ' True ']);
  assert.equal(column.type, 'boolean');
  assert.equal(column.categoricalSummary.uniqueValueCount, 2);
  assert.deepEqual(column.categoricalSummary.topValues, [
    { value: 'true', count: 2, percentage: 66.67 },
    { value: 'false', count: 1, percentage: 33.33 },
  ]);
});

test('detects ordinary text columns as strings', () => {
  const column = profileColumn('region', ['North', 'South']);
  assert.equal(column.type, 'string');
  assert.equal(column.semanticType, 'categorical');
});

test('distinguishes high-cardinality long-form text from categorical strings', () => {
  const column = profileColumn('comment', [
    'A sufficiently long first comment describing the observation in detail.',
    'A sufficiently long second comment describing a different observation.',
    'A sufficiently long third comment describing another distinct observation.',
  ]);
  assert.equal(column.type, 'string');
  assert.equal(column.semanticType, 'text');
});

test('detects mixed value types and reports their constituent types', () => {
  const column = profileColumn('amount', ['12', 'unknown', '18']);
  assert.equal(column.type, 'mixed');
  assert.deepEqual(column.detectedTypes, ['number', 'string']);
  assert.equal(column.numericStatistics.minimum, 12);
  assert.equal(column.numericStatistics.maximum, 18);
  assert.equal(column.numericStatistics.sum, 30);
  assert.equal(column.numericStatistics.mean, 15);
  assert.equal(column.numericStatistics.median, 15);
  assert.equal(column.numericStatistics.standardDeviation, 3);
  assert.equal(column.numericStatistics.outlierCount, 0);
});

test('keeps likely numeric identifiers categorical instead of treating them as metrics', () => {
  const column = profileColumn('customerId', ['0012', '0013']);
  assert.equal(column.type, 'string');
  assert.equal(column.isIdentifier, true);
  assert.equal(column.numericStatistics, undefined);
});

test('counts null, undefined, empty, and whitespace-only values as missing', () => {
  const result = profileDataset({
    columns: ['first', 'second'],
    rows: [
      { first: '', second: null },
      { first: '  ', second: 'present' },
      { first: undefined, second: '\t' },
    ],
  });
  assert.equal(result.summary.totalMissingCells, 5);
  assert.equal(result.summary.overallMissingPercentage, 83.33);
  assert.equal(result.columns[0].missingCount, 3);
  assert.equal(result.columns[0].missingPercentage, 100);
  assert.equal(result.columns[1].missingCount, 2);
});

test('counts additional duplicate row occurrences without removing data', () => {
  const result = profileDataset({
    columns: ['value'],
    rows: ['A', 'B', 'A', 'C', 'B'].map((value) => ({ value })),
  });
  assert.equal(result.summary.duplicateRowCount, 2);
  assert.equal(result.summary.totalRows, 5);
});

test('calculates numeric statistics while excluding missing and invalid values', () => {
  const column = profileColumn('measurement', ['-4', '2.5', '', 'invalid', '3.5']);
  assert.equal(column.type, 'mixed');
  assert.equal(column.numericStatistics.minimum, -4);
  assert.equal(column.numericStatistics.maximum, 3.5);
  assert.equal(column.numericStatistics.sum, 2);
  assert.ok(Math.abs(column.numericStatistics.mean - (2 / 3)) < 1e-12);
  assert.equal(column.numericStatistics.count, 3);
});

test('returns the five most frequent categorical values with stable tie ordering', () => {
  const column = profileColumn('color', ['red', 'blue', 'red', 'green', 'blue', 'red', 'yellow', 'black', 'white']);
  assert.equal(column.type, 'string');
  assert.equal(column.categoricalSummary.uniqueValueCount, 6);
  assert.deepEqual(column.categoricalSummary.topValues, [
    { value: 'red', count: 3, percentage: 33.33 },
    { value: 'blue', count: 2, percentage: 22.22 },
    { value: 'black', count: 1, percentage: 11.11 },
    { value: 'green', count: 1, percentage: 11.11 },
    { value: 'white', count: 1, percentage: 11.11 },
  ]);
  assert.equal(column.categoricalSummary.frequencies[0].percentage, 33.33);
});

test('assigns a perfect health score to complete, unique, unmixed data', () => {
  const result = profileDataset({
    columns: ['amount'],
    rows: [{ amount: '10' }, { amount: '20' }],
  });
  assert.equal(result.healthScore, 100);
  assert.deepEqual(result.scoreBreakdown, {
    score: 100,
    metrics: {
      completeness: { score: 100, affected: 0, total: 2, weight: 40, available: true, method: 'Non-missing cells / total cells' },
      uniqueness: { score: 100, affected: 0, total: 2, weight: 25, available: true, method: 'Duplicate occurrences of complete rows' },
      validity: { score: 100, affected: 0, total: 2, weight: 25, available: true, method: 'Values matching the predominant inferred type and valid inferred dates / non-missing cells' },
      consistency: { score: null, affected: 0, total: 0, weight: 10, available: false, method: 'Categorical values in formatting-variant groups / non-missing categorical values' },
    },
    weights: { completeness: 40, uniqueness: 25, validity: 25, consistency: 10 },
    availableWeight: 90,
    unavailableMetrics: ['consistency'],
  });
});

test('applies the missing-value health penalty using total cells', () => {
  const result = profileDataset({
    columns: ['amount'],
    rows: [{ amount: '10' }, { amount: '' }],
  });
  assert.equal(result.scoreBreakdown.metrics.completeness.score, 50);
  assert.equal(result.healthScore, 77.78);
});

test('applies the duplicate-row health penalty using total rows', () => {
  const result = profileDataset({
    columns: ['value'],
    rows: ['A', 'B', 'A'].map((value) => ({ value })),
  });
  assert.equal(result.scoreBreakdown.metrics.uniqueness.score, 66.67);
  assert.equal(result.healthScore, 91.67);
});

test('applies the mixed-type health penalty using total columns', () => {
  const result = profileDataset({
    columns: ['value'],
    rows: [{ value: '1' }, { value: 'not numeric' }],
  });
  assert.equal(result.summary.mixedTypeColumnCount, 1);
  assert.equal(result.scoreBreakdown.metrics.validity.score, 50);
  assert.equal(result.healthScore, 86.11);
});

test('computes independently checkable four-part quality metrics and identifies affected records', () => {
  const columns = ['customerId', 'amount', 'recorded', 'region'];
  const sourceRows = [
    { customerId: 'A', amount: '10', recorded: '2024-01-01', region: 'North' },
    { customerId: 'B', amount: 'bad', recorded: '2024-02-31', region: 'north' },
    { customerId: 'B', amount: '20', recorded: '2024-03-01', region: 'South' },
    { customerId: 'D', amount: '', recorded: '2024-04-01', region: 'South' },
  ];
  const result = profileDataset({
    columns,
    rows: sourceRows.map((rowData, rowIndex) => ({
      __recordId: `source-record-${rowIndex + 1}`,
      __rowIndex: rowIndex,
      rowData,
    })),
  });

  assert.equal(result.summary.totalMissingCells, 1);
  assert.equal(result.summary.duplicateIdentifierCount, 1);
  assert.equal(result.summary.totalInvalidValues, 2);
  assert.equal(result.summary.totalFormatInconsistencies, 2);
  assert.equal(result.scoreBreakdown.metrics.completeness.score, 93.75);
  assert.equal(result.scoreBreakdown.metrics.uniqueness.score, 75);
  assert.equal(result.scoreBreakdown.metrics.validity.score, 86.67);
  assert.equal(result.scoreBreakdown.metrics.consistency.score, 50);
  assert.equal(result.healthScore, 82.92);
  assert.equal(
    result.healthScore,
    Math.round(((93.75 * 40 + 75 * 25 + (13 / 15 * 100) * 25 + 50 * 10) / 100 + Number.EPSILON) * 100) / 100,
  );
  assert.equal(result.qualityIssues.find((issue) => issue.type === 'duplicate_identifier').affectedRows[0].recordId, 'source-record-3');
  assert.equal(result.qualityIssues.find((issue) => issue.type === 'invalid_dates').affectedRows[0].recordId, 'source-record-2');
  assert.equal(result.qualityIssues.find((issue) => issue.type === 'format_inconsistency').affectedRecordCount, 2);
});

test('handles empty datasets and overflow without NaN or Infinity', () => {
  const noColumns = profileDataset({ columns: [], rows: [] });
  assert.equal(noColumns.summary.totalCells, 0);
  assert.equal(noColumns.summary.overallMissingPercentage, 0);
  assert.equal(noColumns.healthScore, null);

  const emptyColumn = profileDataset({ columns: ['value'], rows: [] });
  assert.equal(emptyColumn.columns[0].type, 'empty');
  assert.deepEqual(emptyColumn.columns[0].categoricalSummary, {
    uniqueValueCount: 0,
    topValues: [],
    frequencies: [],
    frequenciesTruncated: false,
  });
  assert.equal(emptyColumn.healthScore, null);

  const overflow = profileColumn('large', ['1e308', '1e308']);
  assert.equal(overflow.numericStatistics.sum, null);
  assert.equal(overflow.numericStatistics.mean, 1e308);
  assert.doesNotMatch(JSON.stringify(overflow), /NaN|Infinity/);
  const extremeRange = profileColumn('extreme', ['-1e308', '1e308']);
  assert.doesNotMatch(JSON.stringify(extremeRange), /NaN|Infinity/);
});

test('profiles Excel date cells, date ranges, and daily, weekly, and monthly distributions', () => {
  const result = profileDataset({
    columns: ['recorded'],
    rows: [
      { recorded: new Date('2024-01-01T00:00:00.000Z') },
      { recorded: new Date('2024-01-01T12:00:00.000Z') },
      { recorded: new Date('2024-02-01T00:00:00.000Z') },
    ],
  });
  assert.equal(result.columns[0].type, 'date');
  assert.equal(result.columns[0].dateStatistics.validCount, 3);
  assert.deepEqual(result.columns[0].dateStatistics.dailyTrend.periods, [
    { period: '2024-01-01', count: 2 },
    { period: '2024-02-01', count: 1 },
  ]);
  assert.deepEqual(result.columns[0].dateStatistics.monthlyTrend.periods, [
    { period: '2024-01', count: 2 },
    { period: '2024-02', count: 1 },
  ]);
});

test('builds factual findings from category frequency, numeric statistics, and quality metrics', () => {
  const result = profileDataset({
    columns: ['group', 'score'],
    rows: [
      { group: 'A', score: '10' },
      { group: 'A', score: '100' },
      { group: 'B', score: '' },
      { group: 'A', score: '10' },
    ],
  });
  assert.ok(result.insights.some((insight) => insight.title === 'Most frequent value in group'
    && insight.count === 3 && insight.percentage === 75));
  assert.ok(result.insights.some((insight) => insight.title === 'Missing values in score'
    && insight.detail.includes('Review how these values should be handled')));
  assert.ok(result.insights.some((insight) => insight.title === 'Duplicate records detected'
    && insight.detail.includes('Confirm repeated records are unexpected')));
});

test('reports strong numeric associations only from paired values', () => {
  const result = profileDataset({
    columns: ['x', 'y', 'inverse'],
    rows: [
      { x: '1', y: '2', inverse: '8' },
      { x: '2', y: '4', inverse: '6' },
      { x: '3', y: '6', inverse: '4' },
      { x: '4', y: '8', inverse: '2' },
    ],
  });
  assert.deepEqual(result.relationships[0], {
    left: 'inverse',
    right: 'x',
    correlation: -1,
    sampleCount: 4,
  });
  assert.ok(result.insights.some((insight) => insight.type === 'relationship'
    && insight.sampleCount === 4 && insight.correlation === -1));
});
