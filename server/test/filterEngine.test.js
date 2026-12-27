import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createFilterPredicate,
  createRefComparator,
  createRowComparator,
  createSearchPredicate,
  describeCondition,
  getOperatorsForType,
  inferColumnType,
  isFilterSpecActive,
  parseFilterSpec,
  parseSortSpec,
  resolveColumnTypes,
  validateFilterSpecForDataset,
} from '../src/services/filterEngine.js';

const columns = ['name', 'amount', 'recorded', 'active'];
const metadata = [
  { name: 'name', type: 'string' },
  { name: 'amount', type: 'number' },
  { name: 'recorded', type: 'date' },
  { name: 'active', type: 'boolean' },
];

function typesFor(rows = []) {
  return resolveColumnTypes({ columns, columnMetadata: metadata }, rows);
}

function predicate(spec, rows = []) {
  const columnTypes = typesFor(rows);
  validateFilterSpecForDataset(spec, columnTypes);
  return createFilterPredicate({ columnTypes, spec });
}

const rows = [
  { name: 'North', amount: '100', recorded: '2024-01-05', active: 'true' },
  { name: 'South', amount: '250.5', recorded: '2024-02-15', active: 'false' },
  { name: 'north east', amount: '', recorded: '2024-03-01', active: 'TRUE' },
  { name: 'East', amount: 'not numeric', recorded: 'not-a-date', active: '' },
  { name: null, amount: '0', recorded: '', active: 'false' },
];

test('exposes the required operators for each detected data type', () => {
  assert.deepEqual(getOperatorsForType('string').map((entry) => entry.value), [
    'equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'endsWith',
    'doesNotBeginWith', 'doesNotEndWith',
    'in', 'notIn', 'isBlank', 'isNotBlank',
  ]);
  // The dataset-relative operators (Top 10, above average, ...) were added for
  // Excel-style number filtering; they resolve to a whole-column threshold.
  assert.deepEqual(getOperatorsForType('number').map((entry) => entry.value), [
    'equals', 'notEquals', 'greaterThan', 'greaterThanOrEqual', 'lessThan',
    'lessThanOrEqual', 'between', 'topN', 'bottomN', 'topPercent', 'bottomPercent',
    'aboveAverage', 'belowAverage', 'in', 'notIn', 'isBlank', 'isNotBlank',
  ]);
  // Relative date presets (today, this week, last month, ...) were added for
  // Excel-style date filtering.
  assert.deepEqual(getOperatorsForType('date').map((entry) => entry.value), [
    'equals', 'notEquals', 'before', 'after', 'between', 'today', 'yesterday',
    'tomorrow', 'thisWeek', 'lastWeek', 'nextWeek', 'thisMonth', 'lastMonth',
    'nextMonth', 'thisQuarter', 'lastQuarter', 'thisYear', 'lastYear', 'in',
    'notIn', 'isBlank', 'isNotBlank',
  ]);
  assert.deepEqual(getOperatorsForType('boolean').map((entry) => entry.value), [
    'isTrue', 'isFalse', 'isBlank', 'isNotBlank',
  ]);
});

test('applies text operators case-insensitively and treats blanks consistently', () => {
  const equalsNorth = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'equals', value: 'north' }] });
  assert.deepEqual(rows.filter(equalsNorth).map((row) => row.name), ['North']);
  const containsNorth = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'contains', value: 'NORTH' }] });
  assert.deepEqual(rows.filter(containsNorth).map((row) => row.name), ['North', 'north east']);
  const notContains = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'notContains', value: 'north' }] });
  assert.deepEqual(rows.filter(notContains).map((row) => row.name), ['South', 'East']);
  const startsWith = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'startsWith', value: 'ea' }] });
  assert.deepEqual(rows.filter(startsWith).map((row) => row.name), ['East']);
  const endsWith = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'endsWith', value: 'TH' }] });
  assert.deepEqual(rows.filter(endsWith).map((row) => row.name), ['North', 'South']);
  const notEquals = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'notEquals', value: 'North' }] });
  assert.deepEqual(rows.filter(notEquals).map((row) => row.name), ['South', 'north east', 'East']);
  const blank = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'isBlank' }] });
  assert.deepEqual(rows.filter(blank).map((row) => row.name), [null]);
  const notBlank = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'isNotBlank' }] });
  assert.equal(rows.filter(notBlank).length, 4);
});

test('applies numeric comparisons, ranges, blank handling, and invalid values', () => {
  const greater = predicate({ logic: 'and', conditions: [{ column: 'amount', operator: 'greaterThan', value: '100' }] });
  assert.deepEqual(rows.filter(greater).map((row) => row.amount), ['250.5']);
  const gte = predicate({ logic: 'and', conditions: [{ column: 'amount', operator: 'greaterThanOrEqual', value: '100' }] });
  assert.deepEqual(rows.filter(gte).map((row) => row.amount), ['100', '250.5']);
  const less = predicate({ logic: 'and', conditions: [{ column: 'amount', operator: 'lessThan', value: '100' }] });
  assert.deepEqual(rows.filter(less).map((row) => row.amount), ['0']);
  const between = predicate({ logic: 'and', conditions: [{ column: 'amount', operator: 'between', value: '0', value2: '100' }] });
  assert.deepEqual(rows.filter(between).map((row) => row.amount), ['100', '0']);
  const blank = predicate({ logic: 'and', conditions: [{ column: 'amount', operator: 'isBlank' }] });
  assert.deepEqual(rows.filter(blank).map((row) => row.amount), ['']);
  const notBlank = predicate({ logic: 'and', conditions: [{ column: 'amount', operator: 'isNotBlank' }] });
  assert.deepEqual(rows.filter(notBlank).map((row) => row.amount), ['100', '250.5', 'not numeric', '0']);
});

test('applies date equality, before/after, ranges, and normalized calendar days', () => {
  const equals = predicate({ logic: 'and', conditions: [{ column: 'recorded', operator: 'equals', value: '2024-01-05' }] });
  assert.deepEqual(rows.filter(equals).map((row) => row.recorded), ['2024-01-05']);
  const before = predicate({ logic: 'and', conditions: [{ column: 'recorded', operator: 'before', value: '2024-02-01' }] });
  assert.deepEqual(rows.filter(before).map((row) => row.recorded), ['2024-01-05']);
  const after = predicate({ logic: 'and', conditions: [{ column: 'recorded', operator: 'after', value: '2024-02-01' }] });
  assert.deepEqual(rows.filter(after).map((row) => row.recorded), ['2024-02-15', '2024-03-01']);
  const between = predicate({ logic: 'and', conditions: [{ column: 'recorded', operator: 'between', value: '2024-01-01', value2: '2024-02-28' }] });
  assert.deepEqual(rows.filter(between).map((row) => row.recorded), ['2024-01-05', '2024-02-15']);
  const blank = predicate({ logic: 'and', conditions: [{ column: 'recorded', operator: 'isBlank' }] });
  assert.deepEqual(rows.filter(blank).map((row) => row.recorded), ['']);
});

test('applies boolean true/false and multi-value selections', () => {
  const trueRows = predicate({ logic: 'and', conditions: [{ column: 'active', operator: 'isTrue' }] });
  assert.deepEqual(rows.filter(trueRows).map((row) => row.active), ['true', 'TRUE']);
  const falseRows = predicate({ logic: 'and', conditions: [{ column: 'active', operator: 'isFalse' }] });
  assert.deepEqual(rows.filter(falseRows).map((row) => row.active), ['false', 'false']);
  const inValues = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'in', values: ['North', 'East'] }] });
  assert.deepEqual(rows.filter(inValues).map((row) => row.name), ['North', 'East']);
  const notInValues = predicate({ logic: 'and', conditions: [{ column: 'name', operator: 'notIn', values: ['North', 'East'] }] });
  assert.deepEqual(rows.filter(notInValues).map((row) => row.name), ['South', 'north east']);
  const numberIn = predicate({ logic: 'and', conditions: [{ column: 'amount', operator: 'in', values: ['100', '0'] }] });
  assert.deepEqual(rows.filter(numberIn).map((row) => row.amount), ['100', '0']);
});

test('combines multiple conditions with AND and OR', () => {
  const andSpec = {
    logic: 'and',
    conditions: [
      { column: 'name', operator: 'contains', value: 'north' },
      { column: 'amount', operator: 'greaterThan', value: '0' },
    ],
  };
  const andPredicate = predicate(andSpec);
  assert.deepEqual(rows.filter(andPredicate).map((row) => row.name), ['North']);
  const orSpec = {
    logic: 'or',
    conditions: [
      { column: 'name', operator: 'equals', value: 'East' },
      { column: 'amount', operator: 'greaterThan', value: '200' },
    ],
  };
  const orPredicate = predicate(orSpec);
  assert.deepEqual(rows.filter(orPredicate).map((row) => row.name), ['South', 'East']);
});

test('sorts numerically, by date, alphabetically, and across multiple columns with blanks last', () => {
  const columnTypes = typesFor();
  const wrapped = rows.map((row, index) => ({ id: String(index), rowIndex: index, rowData: row }));
  const numeric = [...wrapped].sort(createRowComparator({ columnTypes, sort: [{ column: 'amount', direction: 'asc' }] }));
  assert.deepEqual(numeric.map((row) => row.rowData.amount), ['0', '100', '250.5', 'not numeric', '']);
  const numericDesc = [...wrapped].sort(createRowComparator({ columnTypes, sort: [{ column: 'amount', direction: 'desc' }] }));
  assert.deepEqual(numericDesc.map((row) => row.rowData.amount), ['250.5', '100', '0', 'not numeric', '']);
  const dates = [...wrapped].sort(createRowComparator({ columnTypes, sort: [{ column: 'recorded', direction: 'asc' }] }));
  assert.deepEqual(dates.map((row) => row.rowData.recorded), ['2024-01-05', '2024-02-15', '2024-03-01', 'not-a-date', '']);
  const text = [...wrapped].sort(createRowComparator({ columnTypes, sort: [{ column: 'name', direction: 'asc' }] }));
  assert.deepEqual(text.map((row) => row.rowData.name), ['East', 'North', 'north east', 'South', null]);
  const multi = [...wrapped].sort(createRowComparator({
    columnTypes,
    sort: [{ column: 'active', direction: 'asc' }, { column: 'name', direction: 'desc' }],
  }));
  assert.deepEqual(multi.map((row) => row.rowData.active), ['false', 'false', 'TRUE', 'true', '']);
});

test('sorts row references using only the requested sort values', () => {
  const columnTypes = typesFor();
  const refs = [
    { id: 'a', rowIndex: 2, sortValues: { amount: '20' } },
    { id: 'b', rowIndex: 0, sortValues: { amount: '100' } },
    { id: 'c', rowIndex: 1, sortValues: { amount: '' } },
  ];
  const sorted = [...refs].sort(createRefComparator({ columnTypes, sort: [{ column: 'amount', direction: 'desc' }] }));
  assert.deepEqual(sorted.map((ref) => ref.id), ['b', 'a', 'c']);
});

test('parses and validates filter and sort specifications', () => {
  assert.deepEqual(parseFilterSpec(''), { logic: 'and', conditions: [] });
  assert.deepEqual(parseFilterSpec('{"logic":"or","conditions":[{"column":"name","operator":"contains","value":"a"}]}'), {
    logic: 'or',
    conditions: [{ column: 'name', operator: 'contains', value: 'a', value2: '', values: [], caseSensitive: false }],
  });
  // `caseSensitive` is a user choice and must survive parsing; the parser used to
  // rebuild each condition and drop it, so the setting was silently ignored.
  assert.deepEqual(parseFilterSpec('{"logic":"and","conditions":[{"column":"name","operator":"contains","value":"a","caseSensitive":true}]}'), {
    logic: 'and',
    conditions: [{ column: 'name', operator: 'contains', value: 'a', value2: '', values: [], caseSensitive: true }],
  });
  // Anything that is not literally `true` must not switch folding off.
  assert.equal(
    parseFilterSpec('{"logic":"and","conditions":[{"column":"name","operator":"contains","value":"a","caseSensitive":"yes"}]}')
      .conditions[0].caseSensitive,
    false,
  );
  assert.throws(() => parseFilterSpec('{bad json'), /valid JSON/);
  assert.throws(() => parseFilterSpec('{"conditions":"nope"}'), /must be an array/);
  const columnTypes = typesFor();
  assert.throws(
    () => validateFilterSpecForDataset({ logic: 'and', conditions: [{ column: 'missing', operator: 'equals', value: 'x' }] }, columnTypes),
    /not part of this dataset/,
  );
  assert.throws(
    () => validateFilterSpecForDataset({ logic: 'and', conditions: [{ column: 'amount', operator: 'contains', value: 'x' }] }, columnTypes),
    /not supported for number/,
  );
  assert.throws(
    () => validateFilterSpecForDataset({ logic: 'and', conditions: [{ column: 'amount', operator: 'between', value: '10', value2: '5' }] }, columnTypes),
    /on or before the end/,
  );
  assert.throws(
    () => validateFilterSpecForDataset({ logic: 'and', conditions: [{ column: 'recorded', operator: 'after', value: 'not-a-date' }] }, columnTypes),
    /not a valid date/,
  );
  assert.throws(
    () => parseSortSpec([{ column: 'missing', direction: 'asc' }], columns),
    /not part of this dataset/,
  );
  assert.throws(
    () => parseSortSpec([{ column: 'amount', direction: 'sideways' }], columns),
    /must be "asc" or "desc"/,
  );
  assert.equal(isFilterSpecActive({ logic: 'and', conditions: [] }), false);
  assert.equal(isFilterSpecActive({ logic: 'and', conditions: [{ column: 'name', operator: 'isBlank' }] }), true);
});

test('describes conditions and infers column types from samples', () => {
  const columnTypes = typesFor();
  assert.equal(describeCondition({ column: 'name', operator: 'contains', value: 'North' }, columnTypes.get('name')), 'name contains North');
  assert.equal(describeCondition({ column: 'amount', operator: 'between', value: '1', value2: '5' }, 'number'), 'amount between 1 and 5');
  assert.equal(describeCondition({ column: 'name', operator: 'in', values: ['A', 'B', 'C', 'D', 'E'] }, 'string'), 'name is any of A, B, C, D +1 more');
  assert.equal(describeCondition({ column: 'active', operator: 'isTrue' }, 'boolean'), 'active true');
  assert.equal(inferColumnType(['1', '2', '3']), 'number');
  assert.equal(inferColumnType(['2024-01-01', '2024-02-01']), 'date');
  assert.equal(inferColumnType(['true', 'false']), 'boolean');
  assert.equal(inferColumnType(['North', 'South']), 'string');
  assert.equal(inferColumnType(['', null]), 'empty');
  assert.equal(inferColumnType(['1', 'North']), 'mixed');
});

test('search predicates match every term across all columns', () => {
  const search = createSearchPredicate(columns, 'north 2024');
  assert.equal(search({ name: 'North', recorded: '2024-01-05' }), true);
  assert.equal(search({ name: 'South', recorded: '2024-01-05' }), false);
  assert.equal(createSearchPredicate(columns, '')({ name: 'anything' }), true);
});

test('matches duplicate values in every duplicate row', () => {
  const duplicateRows = [
    { name: 'North', amount: '10', recorded: '2024-01-01', active: 'true' },
    { name: 'North', amount: '10', recorded: '2024-01-01', active: 'true' },
    { name: 'South', amount: '20', recorded: '2024-01-02', active: 'false' },
  ];
  const columnTypes = typesFor(duplicateRows);
  const equals = createFilterPredicate({
    columnTypes,
    spec: { logic: 'and', conditions: [{ column: 'name', operator: 'equals', value: 'north' }] },
  });
  assert.equal(duplicateRows.filter(equals).length, 2);
  const inValues = createFilterPredicate({
    columnTypes,
    spec: { logic: 'and', conditions: [{ column: 'amount', operator: 'in', values: ['10'] }] },
  });
  assert.equal(duplicateRows.filter(inValues).length, 2);
  const facets = duplicateRows.reduce((counts, row) => {
    counts.set(row.name, (counts.get(row.name) || 0) + 1);
    return counts;
  }, new Map());
  assert.equal(facets.get('North'), 2);
});
