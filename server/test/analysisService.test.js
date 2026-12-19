import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateAnalysis } from '../src/services/analysisService.js';
import { matchQuestion } from '../src/services/questionMatcher.js';

const dataset = {
  columns: ['Region', 'Revenue', 'Order Date'],
  columnMetadata: [
    { name: 'Region', type: 'string', uniqueCount: 4 },
    { name: 'Revenue', type: 'number', uniqueCount: 7 },
    { name: 'Order Date', type: 'date', uniqueCount: 8 },
  ],
};

const rows = [
  { Region: 'North', Revenue: '100', 'Order Date': '2024-01-03' },
  { Region: 'South', Revenue: '50', 'Order Date': '2024-01-10' },
  { Region: 'North', Revenue: '25', 'Order Date': '2024-02-01' },
  { Region: 'South', Revenue: '75', 'Order Date': '2024-02-01' },
  { Region: 'East', Revenue: '25', 'Order Date': '2024-03-04' },
  { Region: 'East', Revenue: '25', 'Order Date': '2024-02-01' },
  { Region: '  ', Revenue: '8', 'Order Date': '2024-01-05' },
  { Region: 'West', Revenue: '', 'Order Date': '2024-01-01' },
  { Region: 'East', Revenue: 'not numeric', 'Order Date': 'not-a-date' },
  { Region: 'West', Revenue: '4', 'Order Date': '2023-12-01' },
];

async function ask(question) {
  const intent = matchQuestion(question, dataset);
  return calculateAnalysis({ question, intent, rows });
}

test('calculates total and average from finite numeric values and explains exclusions', async () => {
  const total = await ask('What is the total revenue?');
  assert.equal(total.result, 312);
  assert.equal(total.rowCount, 10);
  assert.equal(total.calculation.rowsIncluded, 8);
  assert.equal(total.calculation.missingMetricValuesExcluded, 1);
  assert.equal(total.calculation.invalidMetricValuesExcluded, 1);
  assert.deepEqual(total.columnsUsed, ['Revenue']);

  const average = await ask('What is the average revenue?');
  assert.equal(average.result, 39);
  assert.equal(average.calculation.validMetricValues, 8);
  assert.match(average.calculation.description, /arithmetic mean/);
});

test('returns highest and lowest category totals, including all deterministic ties', async () => {
  const highest = await ask('Which region has the highest revenue?');
  assert.deepEqual(highest.result, [
    { category: 'North', total: 125 },
    { category: 'South', total: 125 },
  ]);
  assert.match(highest.answer, /tied/);

  const lowest = await ask('Which region has the lowest revenue?');
  assert.deepEqual(lowest.result, [{ category: 'West', total: 4 }]);
  assert.equal(lowest.calculation.missingCategoryValuesExcluded, 1);
  assert.equal(lowest.calculation.rowsIncluded, 7);
});

test('returns the top five category sums in descending order with stable ties', async () => {
  const response = await ask('What are the top 5 region by revenue?');
  assert.deepEqual(response.result, [
    { category: 'North', total: 125 },
    { category: 'South', total: 125 },
    { category: 'East', total: 50 },
    { category: 'West', total: 4 },
  ]);
  assert.deepEqual(response.columnsUsed, ['Region', 'Revenue']);
});

test('groups lowest-period calculations by UTC day, month, and year', async () => {
  const month = await ask('Which month had the lowest revenue?');
  assert.deepEqual(month.result, [{ period: '2023-12', total: 4 }]);
  assert.equal(month.calculation.invalidDateValuesExcluded, 1);
  assert.deepEqual(month.columnsUsed, ['Revenue', 'Order Date']);

  const dayIntent = matchQuestion('Which day had the lowest revenue?', dataset);
  const day = await calculateAnalysis({ question: 'Which day had the lowest revenue?', intent: dayIntent, rows });
  assert.deepEqual(day.result, [{ period: '2023-12-01', total: 4 }]);

  const yearIntent = matchQuestion('Which year had the lowest revenue?', dataset);
  const year = await calculateAnalysis({ question: 'Which year had the lowest revenue?', intent: yearIntent, rows });
  assert.deepEqual(year.result, [{ period: '2023', total: 4 }]);

  const rowsWithMissingDate = [
    ...rows,
    { Region: 'East', Revenue: '1000', 'Order Date': '   ' },
  ];
  const missingDate = await calculateAnalysis({
    question: 'Which month had the lowest revenue?',
    intent: matchQuestion('Which month had the lowest revenue?', dataset),
    rows: rowsWithMissingDate,
  });
  assert.equal(missingDate.calculation.missingDateValuesExcluded, 1);
  assert.deepEqual(missingDate.result, [{ period: '2023-12', total: 4 }]);
});

test('returns a clear empty result for a dataset with no rows or valid metric values', async () => {
  const intent = matchQuestion('What is the average revenue?', dataset);
  const empty = await calculateAnalysis({ question: 'What is the average revenue?', intent, rows: [] });
  assert.equal(empty.result, null);
  assert.equal(empty.rowCount, 0);
  assert.match(empty.answer, /No valid numeric values/);
});

test('supports dynamic search, min, max, and category comparisons', async () => {
  const maximum = await calculateAnalysis({
    question: 'What is the maximum Revenue?',
    intent: matchQuestion('What is the maximum Revenue?', dataset),
    rows,
  });
  assert.equal(maximum.result, 100);

  const search = await calculateAnalysis({
    question: 'Find records matching North',
    intent: matchQuestion('Find records matching North', dataset),
    rows,
  });
  assert.equal(search.result.length, 2);

  const compare = await calculateAnalysis({
    question: 'Compare Revenue across Region',
    intent: matchQuestion('Compare Revenue across Region', dataset),
    rows,
  });
  assert.deepEqual(compare.result, [
    { category: 'North', total: 125 },
    { category: 'South', total: 125 },
    { category: 'East', total: 50 },
    { category: 'West', total: 4 },
  ]);
});

test('rejects totals that exceed finite numeric range instead of returning Infinity', async () => {
  const intent = matchQuestion('What is the total revenue?', dataset);
  await assert.rejects(
    calculateAnalysis({
      question: 'What is the total revenue?',
      intent,
      rows: [
        { Region: 'N', Revenue: '1e308', 'Order Date': '2024-01-01' },
        { Region: 'N', Revenue: '1e308', 'Order Date': '2024-01-02' },
      ],
    }),
    (error) => error.statusCode === 422,
  );
});
