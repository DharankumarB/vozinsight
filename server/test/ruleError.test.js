/**
 * The HTTP contract for a malformed rule definition (Phase 3.7).
 *
 * The real-Chromium suite caught this: an overlapping table and a chart series
 * outside its range both came back as HTTP 500 with "An unexpected error
 * occurred". The rule engines throw plain Errors because they know nothing about
 * HTTP, and the error middleware defaults anything without a status code to 500.
 *
 * A user who overlaps two tables did something wrong; that is a 400 with an
 * explanation, not a server fault. The fix is an explicit marker rather than
 * "any error without a status code is a 400", because the latter would silently
 * reclassify a genuine bug — a TypeError, a null dereference — as user error and
 * hide it forever.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { isRuleError, ruleError } from '../src/services/ruleError.js';
import { sanitizeTables } from '../src/services/spreadsheetTable.js';
import { sanitizeCharts } from '../src/services/worksheetChart.js';
import { sanitizeConditionalRules } from '../src/services/conditionalFormatting.js';
import { sanitizeValidationRules } from '../src/services/dataValidation.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const COLUMNS = ['City', 'Revenue', 'Premium'];

test('a rule error carries the 400 status a bad request deserves', () => {
  const error = ruleError('The table overlaps another table.');
  assert.equal(error.statusCode, 400);
  assert.equal(error.code, 'RULE_INVALID');
  assert.equal(error.message, 'The table overlaps another table.');
  assert.ok(error instanceof Error);
});

test('isRuleError recognises only the errors this module raised', () => {
  assert.equal(isRuleError(ruleError('x')), true);
  assert.equal(isRuleError(new Error('x')), false);
  assert.equal(isRuleError(null), false);
  assert.equal(isRuleError(undefined), false);
  // An error that happens to carry a status code is not a rule error.
  const httpError = new Error('x');
  httpError.statusCode = 400;
  assert.equal(isRuleError(httpError), false);
});

test('an overlapping table is a 400, not a 500', () => {
  assert.throws(
    () => sanitizeTables([
      { id: 'a', name: 'One', startRow: 0, endRow: 5, startColumn: 'City', endColumn: 'Revenue' },
      { id: 'b', name: 'Two', startRow: 0, endRow: 5, startColumn: 'Revenue', endColumn: 'Premium' },
    ], COLUMNS),
    (error) => isRuleError(error) && /overlaps/i.test(error.message),
  );
});

test('a chart series outside its range is a 400, not a 500', () => {
  assert.throws(
    () => sanitizeCharts([{
      id: 'c', type: 'line', startRow: 0, endRow: 5,
      startColumn: 'City', endColumn: 'Revenue',
      categoryColumn: 'City', valueColumns: ['Premium'],
    }], COLUMNS),
    (error) => isRuleError(error) && /inside its own range/i.test(error.message),
  );
});

test('an invalid conditional rule is a 400, not a 500', () => {
  assert.throws(
    () => sanitizeConditionalRules([{
      id: 'r', startRow: 0, endRow: 5, startColumn: 'City', endColumn: 'Revenue',
      type: 'magic', style: { bold: true },
    }], COLUMNS),
    (error) => isRuleError(error),
  );
});

test('an invalid validation rule is a 400, not a 500', () => {
  assert.throws(
    () => sanitizeValidationRules([{
      id: 'r', startRow: 0, endRow: 5, startColumn: 'City', endColumn: 'Revenue',
      type: 'whole', operator: 'between', value1: 1, value2: 5,
    }], ['NotAColumn']),
    (error) => isRuleError(error),
  );
});

test('the error middleware turns a rule error into a 400 with the real message', () => {
  const error = ruleError('A table name cannot look like a cell reference, such as A1.');
  let status = null;
  let body = null;
  const response = {
    status(code) { status = code; return this; },
    json(payload) { body = payload; },
  };
  errorHandler(error, {}, response, () => {});
  assert.equal(status, 400);
  assert.equal(body.success, false);
  // The user sees the reason, not "An unexpected error occurred".
  assert.equal(body.message, 'A table name cannot look like a cell reference, such as A1.');
});

test('a genuine server fault is still a 500 and is not disguised as user error', () => {
  // The whole point of an explicit marker: a TypeError must not be reclassified
  // as a 400, or a real bug would be reported as the user's mistake forever.
  const error = new TypeError("Cannot read properties of undefined (reading 'x')");
  let status = null;
  let body = null;
  const response = {
    status(code) { status = code; return this; },
    json(payload) { body = payload; },
  };
  errorHandler(error, {}, response, () => {});
  assert.equal(status, 500);
  assert.equal(body.message, 'An unexpected error occurred.');
});
