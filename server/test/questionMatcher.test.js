import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildQuestionSuggestions,
  matchQuestion,
  normalizeQuestion,
  SUPPORTED_QUESTION_PATTERNS,
} from '../src/services/questionMatcher.js';

function dataset(columns = ['Region', 'Revenue', 'Order Date']) {
  const typeByColumn = { Region: 'string', Revenue: 'number', 'Order Date': 'date' };
  return {
    columns,
    columnMetadata: columns.map((name) => ({
      name,
      type: typeByColumn[name] || 'number',
      uniqueCount: 3,
    })),
  };
}

test('matches all six fixed question patterns and resolves schema column case-insensitively', () => {
  const schema = dataset();
  assert.deepEqual(matchQuestion('Which region has the highest revenue?', schema), {
    operation: 'highestCategory',
    categoryColumn: 'Region',
    metricColumn: 'Revenue',
  });
  assert.deepEqual(matchQuestion('which REGION has the lowest REVENUE?', schema), {
    operation: 'lowestCategory',
    categoryColumn: 'Region',
    metricColumn: 'Revenue',
  });
  assert.deepEqual(matchQuestion('What is the total revenue?', schema), {
    operation: 'total',
    metricColumn: 'Revenue',
  });
  assert.deepEqual(matchQuestion('What is the average revenue?', schema), {
    operation: 'average',
    metricColumn: 'Revenue',
  });
  assert.deepEqual(matchQuestion('What are the top 5 region by revenue?', schema), {
    operation: 'topCategories',
    categoryColumn: 'Region',
    metricColumn: 'Revenue',
  });
  assert.deepEqual(matchQuestion('Which month had the lowest revenue?', schema), {
    operation: 'lowestPeriod',
    period: 'month',
    metricColumn: 'Revenue',
    dateColumn: 'Order Date',
  });
});

test('normalizes whitespace but only accepts the supported grammar', () => {
  assert.equal(normalizeQuestion('  WHAT   IS  THE total\nRevenue?  '), 'WHAT IS THE total Revenue?');
  assert.deepEqual(
    matchQuestion('  WHICH   region  HAS THE HIGHEST  revenue? ', dataset()),
    { operation: 'highestCategory', categoryColumn: 'Region', metricColumn: 'Revenue' },
  );
  assert.throws(
    () => matchQuestion('Show revenue by region', dataset()),
    (error) => error.statusCode === 400
      && error.details.supportedPatterns.length === SUPPORTED_QUESTION_PATTERNS.length,
  );
});

test('rejects unknown, ambiguous, or incorrectly typed column names', () => {
  assert.throws(
    () => matchQuestion('What is the total profit?', dataset()),
    /Column "profit" was not found/,
  );
  assert.throws(
    () => matchQuestion('Which department has the highest revenue?', dataset()),
    /Column "department" was not found/,
  );
  assert.throws(
    () => matchQuestion('What is the total region?', dataset()),
    /must be a numeric column/,
  );
  assert.throws(
    () => matchQuestion('Which revenue has the highest revenue?', dataset()),
    /must be a categorical/,
  );
  assert.throws(
    () => matchQuestion('Which region has the highest revenue?', dataset(['Region', 'region', 'Revenue'])),
    /is ambiguous/,
  );
});

test('requires one profiled date column for a lowest-period question', () => {
  assert.throws(
    () => matchQuestion('Which year had the lowest revenue?', dataset(['Region', 'Revenue'])),
    /needs a profiled date column/,
  );
  const twoDates = dataset(['Region', 'Revenue', 'Order Date', 'Created Date']);
  twoDates.columnMetadata.push({ name: 'Created Date', type: 'date', uniqueCount: 2 });
  assert.throws(
    () => matchQuestion('Which year had the lowest revenue?', twoDates),
    /multiple date columns/,
  );
});

test('only suggests patterns supported by the available profiled column types', () => {
  const suggestions = buildQuestionSuggestions(dataset().columnMetadata);
  assert.ok(suggestions.includes('What is the total Revenue?'));
  assert.ok(suggestions.includes('Which Region has the highest Revenue?'));
  assert.ok(suggestions.includes('Which month had the lowest Revenue?'));
  assert.ok(!suggestions.includes('What is the total Region?'));
  assert.ok(!suggestions.includes('Which day had the lowest Region?'));
});

test('supports dynamic natural-language operations beyond fixed templates', () => {
  const sales = dataset();
  assert.deepEqual(matchQuestion('What is the maximum Revenue?', sales), {
    operation: 'maximum',
    metricColumn: 'Revenue',
  });
  assert.deepEqual(matchQuestion('Find records matching North', sales), {
    operation: 'findRecords',
    searchTerm: 'North',
  });
  assert.deepEqual(matchQuestion('How many records are in this dataset?', sales), {
    operation: 'countRecords',
  });
  assert.deepEqual(matchQuestion('Show records Revenue above 50', sales), {
    operation: 'filterNumeric',
    metricColumn: 'Revenue',
    operator: 'gt',
    threshold: 50,
  });
  assert.deepEqual(matchQuestion('Compare Revenue across Region', sales), {
    operation: 'compareCategories',
    categoryColumn: 'Region',
    metricColumn: 'Revenue',
  });
});
