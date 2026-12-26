import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADVANCED_NUMERIC_OPERATORS,
  DATE_PRESET_OPERATORS,
  OPERATORS_BY_TYPE,
  resolveDatePresetRange,
  resolveNumericThreshold,
} from '../src/services/filterEngine.js';

const DAY = 86400000;

function utc(...parts) {
  return Date.UTC(...parts);
}

/* ------------------------------------------------------------------ */
/* Operator catalogue                                                  */
/* ------------------------------------------------------------------ */

test('the number operator catalogue exposes the Excel Top/Bottom and average rules', () => {
  const values = OPERATORS_BY_TYPE.number.map((operator) => operator.value);
  for (const operator of ADVANCED_NUMERIC_OPERATORS) {
    assert.ok(values.includes(operator), `number operators should include ${operator}`);
  }
});

test('the date operator catalogue exposes the relative date presets', () => {
  const values = OPERATORS_BY_TYPE.date.map((operator) => operator.value);
  for (const operator of DATE_PRESET_OPERATORS) {
    assert.ok(values.includes(operator), `date operators should include ${operator}`);
  }
});

/* ------------------------------------------------------------------ */
/* Top N / Bottom N                                                    */
/* ------------------------------------------------------------------ */

test('topN takes the Nth largest value as the inclusive threshold', () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  const resolved = resolveNumericThreshold('topN', values, 3);
  assert.equal(resolved.threshold, 80);
  assert.equal(resolved.inclusive, true);

  const qualifying = values.filter((value) => value >= resolved.threshold);
  assert.deepEqual(qualifying, [80, 90, 100]);
});

test('bottomN takes the Nth smallest value as the inclusive threshold', () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  const resolved = resolveNumericThreshold('bottomN', values, 2);
  assert.equal(resolved.threshold, 20);

  const qualifying = values.filter((value) => value <= resolved.threshold);
  assert.deepEqual(qualifying, [10, 20]);
});

test('topN includes ties at the boundary, as Excel does', () => {
  const values = [5, 5, 5, 1];
  const resolved = resolveNumericThreshold('topN', values, 2);
  assert.equal(resolved.threshold, 5);
  assert.equal(values.filter((value) => value >= resolved.threshold).length, 3);
});

test('topN clamps a request larger than the dataset', () => {
  const values = [1, 2, 3];
  const resolved = resolveNumericThreshold('topN', values, 99);
  assert.equal(resolved.threshold, 1);
});

test('numeric strings and blanks are handled', () => {
  const resolved = resolveNumericThreshold('topN', ['10', '20', '', null, '30'], 1);
  assert.equal(resolved.threshold, 30);
});

/* ------------------------------------------------------------------ */
/* Top / Bottom percent                                                */
/* ------------------------------------------------------------------ */

test('topPercent rounds the qualifying count up', () => {
  const values = Array.from({ length: 10 }, (_, index) => (index + 1) * 10); // 10..100
  const resolved = resolveNumericThreshold('topPercent', values, 10);
  assert.equal(resolved.threshold, 100);

  const twenty = resolveNumericThreshold('topPercent', values, 20);
  assert.equal(twenty.threshold, 90);
});

test('bottomPercent selects the lowest slice', () => {
  const values = Array.from({ length: 10 }, (_, index) => (index + 1) * 10);
  const resolved = resolveNumericThreshold('bottomPercent', values, 30);
  assert.equal(resolved.threshold, 30);
});

/* ------------------------------------------------------------------ */
/* Above / below average                                               */
/* ------------------------------------------------------------------ */

test('aboveAverage and belowAverage use the column mean and exclude it', () => {
  const values = [10, 20, 30, 40, 50];
  const above = resolveNumericThreshold('aboveAverage', values);
  const below = resolveNumericThreshold('belowAverage', values);

  assert.equal(above.threshold, 30);
  assert.equal(above.inclusive, false);
  assert.deepEqual(values.filter((value) => value > above.threshold), [40, 50]);
  assert.deepEqual(values.filter((value) => value < below.threshold), [10, 20]);
});

test('a dataset-relative operator returns null without numeric values', () => {
  assert.equal(resolveNumericThreshold('topN', [], 3), null);
  assert.equal(resolveNumericThreshold('aboveAverage', ['', null], 3), null);
});

test('a plain operator is left to the normal predicate path', () => {
  assert.equal(resolveNumericThreshold('greaterThan', [1, 2, 3], 2), null);
});

/* ------------------------------------------------------------------ */
/* Date presets                                                        */
/* ------------------------------------------------------------------ */

// 2024-06-15 is a Saturday; the ISO week starts on Monday 2024-06-10.
const today = new Date('2024-06-15T09:30:00Z');

test('today covers the whole current day', () => {
  const range = resolveDatePresetRange('today', today);
  assert.equal(range.start, utc(2024, 5, 15));
  assert.equal(range.end, utc(2024, 5, 15) + DAY - 1);
});

test('yesterday and tomorrow shift by exactly one day', () => {
  const yesterday = resolveDatePresetRange('yesterday', today);
  const tomorrow = resolveDatePresetRange('tomorrow', today);
  assert.equal(yesterday.start, utc(2024, 5, 14));
  assert.equal(yesterday.end, utc(2024, 5, 15) - 1);
  assert.equal(tomorrow.start, utc(2024, 5, 16));
  assert.equal(tomorrow.end, utc(2024, 5, 17) - 1);
});

test('thisWeek runs Monday to Sunday', () => {
  const range = resolveDatePresetRange('thisWeek', today);
  assert.equal(range.start, utc(2024, 5, 10));
  assert.equal(range.end, utc(2024, 5, 16) + DAY - 1);
});

test('lastWeek is the seven days before this week', () => {
  const range = resolveDatePresetRange('lastWeek', today);
  assert.equal(range.start, utc(2024, 5, 3));
  assert.equal(range.end, utc(2024, 5, 9) + DAY - 1);
});

test('thisMonth and lastMonth respect month lengths', () => {
  const thisMonth = resolveDatePresetRange('thisMonth', today);
  assert.equal(thisMonth.start, utc(2024, 5, 1));
  assert.equal(thisMonth.end, utc(2024, 6, 1) - 1);

  const lastMonth = resolveDatePresetRange('lastMonth', today);
  assert.equal(lastMonth.start, utc(2024, 4, 1));
  assert.equal(lastMonth.end, utc(2024, 5, 1) - 1);
});

test('thisQuarter covers April to June for a June date', () => {
  const range = resolveDatePresetRange('thisQuarter', today);
  assert.equal(range.start, utc(2024, 3, 1));
  assert.equal(range.end, utc(2024, 6, 1) - 1);
});

test('thisYear and lastYear cover whole calendar years', () => {
  const thisYear = resolveDatePresetRange('thisYear', today);
  assert.equal(thisYear.start, utc(2024, 0, 1));
  assert.equal(thisYear.end, utc(2025, 0, 1) - 1);

  const lastYear = resolveDatePresetRange('lastYear', today);
  assert.equal(lastYear.start, utc(2023, 0, 1));
  assert.equal(lastYear.end, utc(2024, 0, 1) - 1);
});

test('an unknown date operator returns null', () => {
  assert.equal(resolveDatePresetRange('nextCentury', today), null);
});
