import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  excelSerialToUtcDate,
  formatDateDdMmYyyy,
  parseDateValue,
  validCalendarDate,
} from '../src/utils/date.js';
import { normalizeDateValue } from '../src/services/filterEngine.js';

function iso(date) {
  return date ? date.toISOString().slice(0, 10) : null;
}

test('parses ISO, slash-separated, and month-name dates', () => {
  assert.equal(iso(parseDateValue('2024-03-04')), '2024-03-04');
  assert.equal(iso(parseDateValue('2024-03-04T09:30:00Z')), '2024-03-04');
  assert.equal(iso(parseDateValue('2024/03/04')), '2024-03-04');
  assert.equal(iso(parseDateValue('March 4, 2024')), '2024-03-04');
  assert.equal(iso(parseDateValue('4 March 2024')), '2024-03-04');
});

test('never guesses ambiguous day/month values', () => {
  // 03/04/2024 could be 3 April or 4 March.
  assert.equal(parseDateValue('03/04/2024'), null);
  assert.equal(parseDateValue('12/12/2024'), null);
  assert.equal(normalizeDateValue('03/04/2024'), null);
});

test('honours an explicit day-first preference', () => {
  assert.equal(iso(parseDateValue('03/04/2024', { dayFirst: true })), '2024-04-03');
  assert.equal(iso(normalizeDateValue('03/04/2024', { dayFirst: true }) && new Date(normalizeDateValue('03/04/2024', { dayFirst: true }))), '2024-04-03');
});

test('resolves unambiguous values regardless of preference', () => {
  // 25/04/2024 can only be day-first.
  assert.equal(iso(parseDateValue('25/04/2024')), '2024-04-25');
  // 04/25/2024 can only be month-first.
  assert.equal(iso(parseDateValue('04/25/2024')), '2024-04-25');
});

test('rejects impossible calendar dates', () => {
  assert.equal(parseDateValue('2024-02-31'), null);
  assert.equal(parseDateValue('2023-02-29'), null);
  assert.equal(validCalendarDate(2024, 2, 29), true);
  assert.equal(validCalendarDate(2023, 2, 29), false);
  assert.equal(parseDateValue('not a date'), null);
  assert.equal(parseDateValue(''), null);
  assert.equal(parseDateValue(null), null);
});

test('converts Excel serial dates only when explicitly allowed', () => {
  assert.equal(parseDateValue(45355), null);
  assert.equal(iso(excelSerialToUtcDate(45355)), '2024-03-04');
  assert.equal(excelSerialToUtcDate(0), null);
  assert.equal(excelSerialToUtcDate(2958466), null);
});

test('formats dates as DD/MM/YYYY', () => {
  assert.equal(formatDateDdMmYyyy('2024-03-04'), '04/03/2024');
  assert.equal(formatDateDdMmYyyy('03/04/2024'), null);
  assert.equal(formatDateDdMmYyyy('not a date'), null);
});
