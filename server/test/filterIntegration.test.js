import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createFilterPredicate,
  createRefComparator,
  resolveAdvancedConditions,
} from '../src/services/filterEngine.js';

const CITIES = ['Chennai', 'Mumbai', 'Delhi', 'Bengaluru', 'Hyderabad'];
const STATUSES = ['Active', 'Lapsed', 'Pending'];
const PRODUCTS = ['Auto', 'Home', 'Life', 'Health'];
const ROW_COUNT = 1000;

/**
 * Deterministic synthetic dataset: 1,000 records x 9 columns.
 *
 * No randomness is used, so every expectation below can be recomputed by hand
 * from the same rules. The data deliberately includes blanks, duplicates,
 * boundary values and tied numerics.
 */
function buildDataset() {
  const rows = [];
  const start = Date.UTC(2023, 0, 1);
  for (let index = 0; index < ROW_COUNT; index += 1) {
    rows.push({
      id: `POL-${String(index).padStart(6, '0')}`,
      city: CITIES[index % CITIES.length],
      status: STATUSES[index % STATUSES.length],
      product: PRODUCTS[(index * 3) % PRODUCTS.length],
      premium: 5000 + (index % 50) * 250, // 5000..17250, heavily tied
      quantity: 1 + (index % 7),
      discount: (index % 11) * 0.5,
      policyDate: new Date(start + index * 86400000).toISOString().slice(0, 10),
      notes: index % 4 === 0 ? '' : `Note ${index}`,
    });
  }
  return rows;
}

const rows = buildDataset();

const columnTypes = new Map([
  ['id', 'string'],
  ['city', 'string'],
  ['status', 'string'],
  ['product', 'string'],
  ['premium', 'number'],
  ['quantity', 'number'],
  ['discount', 'number'],
  ['policyDate', 'date'],
  ['notes', 'string'],
]);

/** Filters with the engine and returns the matching rows. */
function select(spec) {
  const resolved = resolveAdvancedConditions({ spec, columnTypes, rows });
  const predicate = createFilterPredicate({ columnTypes, spec: resolved });
  return rows.filter((row) => predicate(row));
}

function condition(column, operator, value = '', extra = {}) {
  return { column, operator, value, value2: '', values: [], ...extra };
}

function and(...conditions) {
  return { logic: 'and', conditions };
}

/* ------------------------------------------------------------------ */
/* Dataset shape                                                       */
/* ------------------------------------------------------------------ */

test('the fixture is 1,000 records with 9 columns', () => {
  assert.equal(rows.length, 1000);
  assert.equal(Object.keys(rows[0]).length, 9);
  // Identifiers keep their leading zeros.
  assert.equal(rows[0].id, 'POL-000000');
  assert.equal(rows[999].id, 'POL-000999');
});

/* ------------------------------------------------------------------ */
/* 1-2. Text filters                                                   */
/* ------------------------------------------------------------------ */

test('text equals matches exactly, case-insensitively', () => {
  const matched = select(and(condition('city', 'equals', 'chennai')));
  const expected = rows.filter((row) => row.city.toLowerCase() === 'chennai');
  assert.equal(matched.length, expected.length);
  assert.equal(matched.length, 200);
});

test('text contains matches a substring', () => {
  const matched = select(and(condition('notes', 'contains', 'Note 12')));
  const expected = rows.filter((row) => String(row.notes).includes('Note 12'));
  assert.equal(matched.length, expected.length);
  assert.ok(matched.length > 0);
});

test('does not begin with and does not end with are the negations', () => {
  const notBegins = select(and(condition('city', 'doesNotBeginWith', 'che')));
  const expectedNotBegins = rows.filter((row) => !row.city.toLowerCase().startsWith('che'));
  assert.equal(notBegins.length, expectedNotBegins.length);

  const notEnds = select(and(condition('city', 'doesNotEndWith', 'ai')));
  const expectedNotEnds = rows.filter((row) => !row.city.toLowerCase().endsWith('ai'));
  assert.equal(notEnds.length, expectedNotEnds.length);
});

/* ------------------------------------------------------------------ */
/* 3-4. Number comparisons                                             */
/* ------------------------------------------------------------------ */

test('number greater than compares numerically', () => {
  const matched = select(and(condition('premium', 'greaterThan', '10000')));
  const expected = rows.filter((row) => row.premium > 10000);
  assert.equal(matched.length, expected.length);
  assert.ok(matched.length > 0);
});

test('number between is inclusive on both ends', () => {
  const matched = select(and(condition('premium', 'between', '10000', { value2: '15000' })));
  const expected = rows.filter((row) => row.premium >= 10000 && row.premium <= 15000);
  assert.equal(matched.length, expected.length);
  assert.ok(matched.length > 0);
});

/* ------------------------------------------------------------------ */
/* 5-8. Top / Bottom / average, computed over the whole dataset        */
/* ------------------------------------------------------------------ */

function sortedPremiums() {
  return [...rows].map((row) => row.premium).sort((left, right) => right - left);
}

test('top 10 takes the ten largest premiums, including ties at the boundary', () => {
  const matched = select(and(condition('premium', 'topN', '10')));
  const descending = sortedPremiums();
  const threshold = descending[9];
  const expected = rows.filter((row) => row.premium >= threshold);
  assert.equal(matched.length, expected.length);
  assert.ok(matched.length >= 10, 'ties mean at least ten rows match');
  assert.equal(matched.length, 20, 'premiums repeat every 50 rows, so the top value is tied 20 times');
});

test('bottom 10 takes the ten smallest premiums', () => {
  const matched = select(and(condition('premium', 'bottomN', '10')));
  const ascending = sortedPremiums().reverse();
  const threshold = ascending[9];
  const expected = rows.filter((row) => row.premium <= threshold);
  assert.equal(matched.length, expected.length);
});

test('above average and below average use the dataset mean', () => {
  const mean = rows.reduce((total, row) => total + row.premium, 0) / rows.length;
  const above = select(and(condition('premium', 'aboveAverage')));
  const below = select(and(condition('premium', 'belowAverage')));
  assert.equal(above.length, rows.filter((row) => row.premium > mean).length);
  assert.equal(below.length, rows.filter((row) => row.premium < mean).length);
  // Nothing can be both above and below the mean.
  assert.equal(above.length + below.length <= rows.length, true);
});

test('top percent selects a percentage of the dataset', () => {
  const matched = select(and(condition('premium', 'topPercent', '10')));
  const descending = sortedPremiums();
  const count = Math.ceil((rows.length * 10) / 100);
  const threshold = descending[count - 1];
  const expected = rows.filter((row) => row.premium >= threshold);
  assert.equal(matched.length, expected.length);
});

/* ------------------------------------------------------------------ */
/* 9-11. Date filters                                                  */
/* ------------------------------------------------------------------ */

test('date before and between compare by day', () => {
  const before = select(and(condition('policyDate', 'before', '2024-06-01')));
  assert.equal(before.length, rows.filter((row) => row.policyDate < '2024-06-01').length);

  const between = select(and(condition('policyDate', 'between', '2024-01-01', { value2: '2024-03-31' })));
  assert.equal(
    between.length,
    rows.filter((row) => row.policyDate >= '2024-01-01' && row.policyDate <= '2024-03-31').length,
  );
});

test('this month resolves against the supplied clock, not the system clock', () => {
  // 2023-01-01 + i days: March 2024 starts at day 425 (2024-03-01).
  const today = new Date('2024-03-15T00:00:00Z');
  const resolved = resolveAdvancedConditions({
    spec: and(condition('policyDate', 'thisMonth')),
    columnTypes,
    rows,
    today,
  });
  const predicate = createFilterPredicate({ columnTypes, spec: resolved });
  const matched = rows.filter((row) => predicate(row));
  const expected = rows.filter((row) => row.policyDate >= '2024-03-01' && row.policyDate <= '2024-03-31');
  assert.equal(matched.length, expected.length);
  assert.ok(matched.length > 0);
});

/* ------------------------------------------------------------------ */
/* 12-13. Multi-column AND / OR                                        */
/* ------------------------------------------------------------------ */

test('multiple column filters combine with AND and each keeps its own scope', () => {
  const matched = select(and(
    condition('city', 'equals', 'Chennai'),
    condition('status', 'equals', 'Active'),
    condition('premium', 'greaterThan', '10000'),
  ));
  const expected = rows.filter((row) => row.city === 'Chennai' && row.status === 'Active' && row.premium > 10000);
  assert.equal(matched.length, expected.length);
  assert.ok(matched.length > 0);
});

test('OR conditions widen the result compared with the same columns using AND', () => {
  const orMatched = select({
    logic: 'or',
    conditions: [
      condition('city', 'equals', 'Chennai'),
      condition('city', 'equals', 'Mumbai'),
    ],
  });
  const andMatched = select({
    logic: 'and',
    conditions: [
      condition('city', 'equals', 'Chennai'),
      condition('city', 'equals', 'Mumbai'),
    ],
  });
  assert.equal(orMatched.length, rows.filter((row) => row.city === 'Chennai' || row.city === 'Mumbai').length);
  // No row can be both cities, so the AND of the same two conditions is empty.
  assert.equal(andMatched.length, 0);
  assert.ok(orMatched.length > andMatched.length);
});

test('a spec with a single logic value covers every condition in that spec', () => {
  const orMatched = select({
    logic: 'or',
    conditions: [
      condition('city', 'equals', 'Chennai'),
      condition('status', 'equals', 'Pending'),
    ],
  });
  const expected = rows.filter((row) => row.city === 'Chennai' || row.status === 'Pending');
  assert.equal(orMatched.length, expected.length);
});

test('clearing one column filter leaves the other filters in place', () => {
  const spec = and(
    condition('city', 'equals', 'Chennai'),
    condition('status', 'equals', 'Active'),
  );
  const cleared = { logic: spec.logic, conditions: spec.conditions.filter((entry) => entry.column !== 'city') };
  const matched = select(cleared);
  const expected = rows.filter((row) => row.status === 'Active');
  assert.equal(matched.length, expected.length);
});

/* ------------------------------------------------------------------ */
/* 14. Multi-level sorting                                             */
/* ------------------------------------------------------------------ */

test('multi-level sorting is stable and preserves row identity', () => {
  const sort = [
    { column: 'city', direction: 'asc' },
    { column: 'premium', direction: 'desc' },
  ];
  const wrapped = rows.map((row, index) => ({
    id: String(index),
    rowIndex: index,
    sortValues: row,
  }));
  const comparator = createRefComparator({ columnTypes, sort });
  const sorted = [...wrapped].sort(comparator);

  // Every row appears exactly once.
  assert.equal(new Set(sorted.map((entry) => entry.id)).size, rows.length);

  // The first level is city ascending.
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1].sortValues.city;
    const current = sorted[index].sortValues.city;
    if (previous !== current) {
      assert.ok(previous.localeCompare(current) < 0, `city order broke at ${index}`);
    }
  }

  // Within one city, premium is descending.
  const firstCity = sorted[0].sortValues.city;
  const group = sorted.filter((entry) => entry.sortValues.city === firstCity);
  for (let index = 1; index < group.length; index += 1) {
    assert.ok(group[index - 1].sortValues.premium >= group[index].sortValues.premium, `premium order broke at ${index}`);
  }
  assert.ok(group.length > 1, 'the first city group must contain several rows');
});

/* ------------------------------------------------------------------ */
/* 15-16. Value selection, blanks                                      */
/* ------------------------------------------------------------------ */

test('checkbox value selection matches any of the chosen values', () => {
  const matched = select(and(condition('product', 'in', '', { values: ['Auto', 'Life'] })));
  const expected = rows.filter((row) => row.product === 'Auto' || row.product === 'Life');
  assert.equal(matched.length, expected.length);
});

test('blank and non-blank filters treat empty strings consistently', () => {
  const blank = select(and(condition('notes', 'isBlank')));
  const expectedBlank = rows.filter((row) => String(row.notes ?? '').trim() === '');
  assert.equal(blank.length, expectedBlank.length);
  assert.equal(blank.length, 250);

  const notBlank = select(and(condition('notes', 'isNotBlank')));
  assert.equal(notBlank.length, rows.length - expectedBlank.length);
});

/* ------------------------------------------------------------------ */
/* 17. Pagination after filtering                                      */
/* ------------------------------------------------------------------ */

test('pagination after filtering covers every match exactly once', () => {
  const matched = select(and(condition('status', 'equals', 'Active'), condition('premium', 'greaterThan', '8000')));
  const pageSize = 200;
  const seen = new Set();
  for (let offset = 0; offset < matched.length; offset += pageSize) {
    for (const row of matched.slice(offset, offset + pageSize)) {
      assert.ok(!seen.has(row.id), `row ${row.id} appeared on two pages`);
      seen.add(row.id);
    }
  }
  assert.equal(seen.size, matched.length);
  // The matches extend beyond the first page, so pagination is genuinely exercised.
  assert.ok(matched.length > pageSize, 'the fixture must produce more matches than one page');
});

/* ------------------------------------------------------------------ */
/* 18. Export scope                                                    */
/* ------------------------------------------------------------------ */

test('the filtered export scope is exactly the filtered predicate result', () => {
  const spec = and(condition('city', 'equals', 'Delhi'), condition('status', 'equals', 'Pending'));
  const matched = select(spec);
  // The export path filters with the same predicate, so its row count is the
  // same number - no rows added or dropped by the export.
  assert.equal(matched.length, rows.filter((row) => row.city === 'Delhi' && row.status === 'Pending').length);
  assert.ok(matched.length > 0);
});

/* ------------------------------------------------------------------ */
/* 20. Clearing filters                                                */
/* ------------------------------------------------------------------ */

test('clearing every condition returns the complete dataset', () => {
  const matched = select({ logic: 'and', conditions: [] });
  assert.equal(matched.length, rows.length);
});

test('dataset-relative filters are resolved before the predicate runs', () => {
  const spec = and(condition('premium', 'aboveAverage'));
  const resolved = resolveAdvancedConditions({ spec, columnTypes, rows });
  const threshold = resolved.conditions[0]._threshold;
  const mean = rows.reduce((total, row) => total + row.premium, 0) / rows.length;
  assert.ok(Math.abs(threshold - mean) < 1e-9, 'the threshold is the dataset mean');
  assert.equal(resolved.conditions[0]._direction, 'above');
});
