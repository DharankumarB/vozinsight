import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  safeCsvFilename,
  sanitizeCsvCell,
  serializeCsvRow,
} from '../src/services/csvExport.service.js';

test('neutralizes formula prefixes after whitespace and controls but preserves valid numbers and plain text', () => {
  for (const value of ['=1+1', '+CMD', '-CMD', '@SUM(A1:A2)', ' \t=1+1', '\r\n@SUM(A1:A2)']) {
    assert.equal(sanitizeCsvCell(value), `'${value}`);
  }
  for (const value of ['-12', '+4.5e2', ' .25 ', 'ordinary text', '']) {
    assert.equal(sanitizeCsvCell(value), value);
  }
  assert.equal(sanitizeCsvCell(42), '42');
  assert.equal(sanitizeCsvCell(-42), '-42');
});

test('escapes CSV commas, quotes, and embedded newlines', () => {
  assert.equal(
    serializeCsvRow(['North, East', 'A "quote"', 'line one\nline two']),
    '"North, East","A ""quote""","line one\nline two"',
  );
});

test('creates a safe basename with a CSV extension', () => {
  assert.equal(safeCsvFilename('../sales_sample.csv', 'unused'), 'sales_sample.csv');
  assert.equal(safeCsvFilename('C:\\private\\sales report.csv', 'unused'), 'sales_report.csv');
  assert.equal(safeCsvFilename('"\r\nInjected: value', 'dataset'), '_Injected__value.csv');
});
