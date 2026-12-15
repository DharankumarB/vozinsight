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
  assert.ok(Math.abs(column.numericStatistics.mean - (11.5 / 3)) < 1e-12);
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
  assert.deepEqual(column.categoricalSummary, {
    uniqueValueCount: 2,
    topValues: [
      { value: 'true', count: 2 },
      { value: 'false', count: 1 },
    ],
  });
});

test('detects ordinary text columns as strings', () => {
  assert.equal(profileColumn('region', ['North', 'South']).type, 'string');
});

test('detects mixed value types and reports their constituent types', () => {
  const column = profileColumn('amount', ['12', 'unknown', '18']);
  assert.equal(column.type, 'mixed');
  assert.deepEqual(column.detectedTypes, ['number', 'string']);
  assert.deepEqual(column.numericStatistics, {
    minimum: 12,
    maximum: 18,
    sum: 30,
    mean: 15,
    count: 2,
  });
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
    { value: 'red', count: 3 },
    { value: 'blue', count: 2 },
    { value: 'black', count: 1 },
    { value: 'green', count: 1 },
    { value: 'white', count: 1 },
  ]);
});

test('assigns a perfect health score to complete, unique, unmixed data', () => {
  const result = profileDataset({
    columns: ['amount'],
    rows: [{ amount: '10' }, { amount: '20' }],
  });
  assert.equal(result.healthScore, 100);
  assert.deepEqual(result.scoreBreakdown, {
    score: 100,
    penalties: { missing: 0, duplicates: 0, mixedTypes: 0 },
    weights: { missing: 40, duplicates: 30, mixedTypes: 30 },
  });
});

test('applies the missing-value health penalty using total cells', () => {
  const result = profileDataset({
    columns: ['amount'],
    rows: [{ amount: '10' }, { amount: '' }],
  });
  assert.equal(result.scoreBreakdown.penalties.missing, 20);
  assert.equal(result.healthScore, 80);
});

test('applies the duplicate-row health penalty using total rows', () => {
  const result = profileDataset({
    columns: ['value'],
    rows: ['A', 'B', 'A'].map((value) => ({ value })),
  });
  assert.equal(result.scoreBreakdown.penalties.duplicates, 10);
  assert.equal(result.healthScore, 90);
});

test('applies the mixed-type health penalty using total columns', () => {
  const result = profileDataset({
    columns: ['value'],
    rows: [{ value: '1' }, { value: 'not numeric' }],
  });
  assert.equal(result.summary.mixedTypeColumnCount, 1);
  assert.equal(result.scoreBreakdown.penalties.mixedTypes, 30);
  assert.equal(result.healthScore, 70);
});

test('handles empty datasets and overflow without NaN or Infinity', () => {
  const noColumns = profileDataset({ columns: [], rows: [] });
  assert.equal(noColumns.summary.totalCells, 0);
  assert.equal(noColumns.summary.overallMissingPercentage, 0);
  assert.equal(noColumns.healthScore, 100);

  const emptyColumn = profileDataset({ columns: ['value'], rows: [] });
  assert.equal(emptyColumn.columns[0].type, 'empty');
  assert.deepEqual(emptyColumn.columns[0].categoricalSummary, {
    uniqueValueCount: 0,
    topValues: [],
  });
  assert.equal(emptyColumn.healthScore, 100);

  const overflow = profileColumn('large', ['1e308', '1e308']);
  assert.equal(overflow.numericStatistics.sum, null);
  assert.equal(overflow.numericStatistics.mean, 1e308);
  assert.doesNotMatch(JSON.stringify(overflow), /NaN|Infinity/);
});
