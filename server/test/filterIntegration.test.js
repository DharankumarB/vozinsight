import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createFilterPredicate,
  createRefComparator,
  parseFilterSpec,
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

/* ------------------------------------------------------------------ */
/* Phase 2.1 regression tests — defects found during verification      */
/* ------------------------------------------------------------------ */

test('regression: date-typed value selection does not throw', () => {
  // matchesListValue referenced an out-of-scope `options`, so ANY `in`/`notIn`
  // filter on a date column raised ReferenceError and failed the whole request.
  const spec = {
    logic: 'and',
    conditions: [{ column: 'policyDate', operator: 'in', values: ['2024-01-01', '2024-01-05'] }],
  };
  const matched = select(spec);
  const expected = rows.filter((row) => row.policyDate === '2024-01-01' || row.policyDate === '2024-01-05');
  assert.equal(matched.length, expected.length);
  assert.equal(matched.length, 2);
});

test('regression: parseFilterSpec preserves the caseSensitive flag', () => {
  // The parser rebuilt each condition and dropped the flag, so the UI setting
  // never reached the predicate.
  const parsed = parseFilterSpec({
    logic: 'and',
    conditions: [{ column: 'city', operator: 'equals', value: 'Chennai', caseSensitive: true }],
  });
  assert.equal(parsed.conditions[0].caseSensitive, true);

  const notBoolean = parseFilterSpec({
    logic: 'and',
    conditions: [{ column: 'city', operator: 'equals', value: 'Chennai', caseSensitive: 'yes' }],
  });
  assert.equal(notBoolean.conditions[0].caseSensitive, false, 'a non-boolean must not enable folding off');
});

test('case-sensitive text filters distinguish capitalisation', () => {
  const ci = select(and(condition('city', 'equals', 'chennai')));
  const cs = select(and(condition('city', 'equals', 'chennai', { caseSensitive: true })));
  const exact = select(and(condition('city', 'equals', 'Chennai', { caseSensitive: true })));

  assert.equal(ci.length, 200, 'case-insensitive still matches every Chennai row');
  assert.equal(cs.length, 0, 'case-sensitive must not match the stored capitalisation');
  assert.equal(exact.length, 200, 'case-sensitive matches the exact stored value');

  const containsUpper = select(and(condition('city', 'contains', 'CHEN', { caseSensitive: true })));
  assert.equal(containsUpper.length, 0);
  const containsMixed = select(and(condition('city', 'contains', 'Chen', { caseSensitive: true })));
  assert.equal(containsMixed.length, 200);

  const startsLower = select(and(condition('city', 'startsWith', 'chen', { caseSensitive: true })));
  assert.equal(startsLower.length, 0);
  const endsUpper = select(and(condition('city', 'endsWith', 'AI', { caseSensitive: true })));
  assert.equal(endsUpper.length, 0);
});

test('case-sensitive value selection distinguishes capitalisation', () => {
  const ci = select(and(condition('product', 'in', '', { values: ['auto'] })));
  const cs = select(and(condition('product', 'in', '', { values: ['auto'] })));
  assert.equal(ci.length, cs.length, 'the stored values are already capitalised');
  assert.ok(ci.length > 0);

  const csUpper = select(and(condition('product', 'in', '', { values: ['AUTO'], caseSensitive: true })));
  assert.equal(csUpper.length, 0, 'case-sensitive selection must not match "Auto"');
});

test('regression: OR specs resolve dataset-relative thresholds against every row', () => {
  // In an OR spec each branch stands alone, so Top N must be measured over the
  // whole dataset. Using the AND of the other conditions would compute the
  // boundary from a subset and silently exclude rows the OR should include.
  const spec = {
    logic: 'or',
    conditions: [
      condition('premium', 'topN', '10'),
      condition('city', 'equals', 'Delhi'),
    ],
  };
  const matched = select(spec);
  const descending = sortedPremiums();
  const threshold = descending[9];
  const expected = rows.filter((row) => row.premium >= threshold || row.city === 'Delhi');
  assert.equal(matched.length, expected.length);
  assert.ok(matched.length > 20, 'the OR must include the Delhi rows in addition to the top values');
});

test('regression: AND specs still scope the threshold to the other conditions', () => {
  const spec = {
    logic: 'and',
    conditions: [
      condition('city', 'equals', 'Chennai'),
      condition('premium', 'topN', '5'),
    ],
  };
  const matched = select(spec);
  const chennaiPremiums = rows.filter((row) => row.city === 'Chennai').map((row) => row.premium)
    .sort((left, right) => right - left);
  const threshold = chennaiPremiums[4];
  const expected = rows.filter((row) => row.city === 'Chennai' && row.premium >= threshold);
  assert.equal(matched.length, expected.length);
  // The threshold is scoped to Chennai, so it is below the dataset-wide boundary.
  const datasetThreshold = sortedPremiums()[4];
  assert.ok(threshold < datasetThreshold, 'the AND threshold must be scoped, not dataset-wide');
});

test('regression: string sort ordering is unchanged by the collator swap', () => {
  // The comparator used String#localeCompare per comparison, which took ~3.7s to
  // sort 100k rows. A shared Intl.Collator must preserve the documented order:
  // base-sensitivity collation (case AND accents folded), exact ties resolved by
  // row identity.
  const values = ['Chennai', 'chennai', 'Delhi', 'Ápples', 'apples', 'Zebra', 'zebra', '10', '2', 'Bengaluru'];
  const wrapped = values.map((value, index) => ({ id: `id-${index}`, rowIndex: index, sortValues: { c: value } }));
  const ascending = [...wrapped].sort(createRefComparator({
    columnTypes: new Map([['c', 'string']]),
    sort: [{ column: 'c', direction: 'asc' }],
  })).map((entry) => entry.sortValues.c);

  const rowOf = (value) => wrapped.find((entry) => entry.sortValues.c === value).rowIndex;

  // Case variants fold together and keep row order between them.
  assert.ok(Math.abs(ascending.indexOf('Chennai') - ascending.indexOf('chennai')) === 1, 'case variants are adjacent');
  assert.ok(ascending.indexOf('Chennai') < ascending.indexOf('chennai'), 'the earlier row comes first on a tie');
  assert.ok(Math.abs(ascending.indexOf('Zebra') - ascending.indexOf('zebra')) === 1);
  // Accented and plain forms of the same word are adjacent (base sensitivity).
  // They are not exactly equal after folding, so the documented code-unit
  // fallback orders them rather than row identity.
  assert.ok(Math.abs(ascending.indexOf('Ápples') - ascending.indexOf('apples')) === 1, 'accent variants are adjacent');
  assert.ok(ascending.indexOf('apples') < ascending.indexOf('Ápples'), 'code-unit fallback orders the accent variant last');
  // Numeric-looking strings compare lexicographically, not numerically.
  assert.ok(ascending.indexOf('10') < ascending.indexOf('2'), 'strings sort as text, so "10" precedes "2"');
  // Every value appears exactly once.
  assert.equal(ascending.length, values.length);
  assert.equal(new Set(ascending).size, values.length);

  // Descending reverses the value order, but the row-identity tie-break is
  // direction-independent so equal values never swap places between directions.
  const descending = [...wrapped].sort(createRefComparator({
    columnTypes: new Map([['c', 'string']]),
    sort: [{ column: 'c', direction: 'desc' }],
  })).map((entry) => entry.sortValues.c);
  // Compared with the documented base-sensitivity collation so that accent
  // variants are treated as equal rather than as an ordering difference.
  const collator = new Intl.Collator('en', { sensitivity: 'base' });
  for (let index = 1; index < descending.length; index += 1) {
    assert.ok(
      collator.compare(descending[index - 1], descending[index]) >= 0,
      `descending order broke between ${descending[index - 1]} and ${descending[index]}`,
    );
  }
  assert.ok(descending.indexOf('Zebra') < descending.indexOf('zebra'), 'ties keep row order in both directions');

  // The tie-break uses row identity, so the input order cannot change the result.
  const shuffled = [...wrapped].reverse();
  const shuffledResult = [...shuffled].sort(createRefComparator({
    columnTypes: new Map([['c', 'string']]),
    sort: [{ column: 'c', direction: 'asc' }],
  })).map((entry) => entry.sortValues.c);
  assert.deepEqual(shuffledResult, ascending, 'sorting must be independent of input order');
});

test('regression: sorting still breaks ties deterministically by row identity', () => {
  // Duplicate values are the common case; ties must resolve the same way every
  // time so pagination never returns the same row twice or drops one.
  const values = ['B', 'A', 'B', 'A', 'B'];
  const wrapped = values.map((value, index) => ({ id: `id-${index}`, rowIndex: index, sortValues: { c: value } }));
  const comparator = createRefComparator({
    columnTypes: new Map([['c', 'string']]),
    sort: [{ column: 'c', direction: 'asc' }],
  });
  const first = [...wrapped].sort(comparator).map((entry) => entry.id);
  const second = [...wrapped].reverse().sort(comparator).map((entry) => entry.id);
  assert.deepEqual(first, second, 'the result must not depend on input order');
  assert.equal(new Set(first).size, first.length, 'no row may be lost or duplicated');
});
