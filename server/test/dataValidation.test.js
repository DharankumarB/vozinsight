/**
 * Data validation engine tests (Phase 3.7, Feature C).
 *
 * The point of these tests is the server-side gate. A client can be bypassed,
 * so the only validation that matters is the one that runs where the write
 * happens — and that gate must reject a bad value, accept a good one, and never
 * touch a value it was not asked about.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BLOCKING_ERROR_STYLES,
  CUSTOM_FORMULA_VALIDATION,
  ERROR_STYLES,
  VALIDATION_OPERATORS,
  VALIDATION_TYPES,
  countExistingViolations,
  evaluateValidationRule,
  matchingValidationRules,
  sanitizeValidationRule,
  sanitizeValidationRules,
  validateCellWrites,
  validationRuleCovers,
} from '../src/services/dataValidation.js';

const COLUMNS = ['Name', 'Revenue', 'Premium', 'Joined'];

function rule(overrides = {}) {
  return {
    id: 'rule-1',
    startRow: 0,
    endRow: 10,
    startColumn: 'Revenue',
    endColumn: 'Revenue',
    type: 'whole',
    operator: 'between',
    value1: 1,
    value2: 100,
    allowBlank: true,
    errorStyle: 'stop',
    ...overrides,
  };
}

test('exposes the documented rule vocabulary', () => {
  assert.deepEqual(VALIDATION_TYPES, ['any', 'whole', 'decimal', 'date', 'textLength', 'list']);
  assert.deepEqual(VALIDATION_OPERATORS, ['greaterThan', 'lessThan', 'equalTo', 'notEqualTo', 'between', 'notBetween']);
  assert.deepEqual(ERROR_STYLES, ['stop', 'warning', 'information']);
  // Only `stop` may reject a write. The others are advisory, and a test asserts
  // that below, so this constant is what the gate actually keys off.
  assert.deepEqual(BLOCKING_ERROR_STYLES, ['stop']);
});

test('a whole-number rule accepts an integer inside the range', () => {
  const result = evaluateValidationRule(rule(), 42);
  assert.equal(result.valid, true);
  assert.equal(result.message, null);
});

test('a whole-number rule rejects a value outside the range', () => {
  const result = evaluateValidationRule(rule(), 500);
  assert.equal(result.valid, false);
});

test('a whole-number rule rejects a fraction', () => {
  const result = evaluateValidationRule(rule(), 4.5);
  assert.equal(result.valid, false);
});

test('a decimal rule accepts a fraction that a whole rule would reject', () => {
  assert.equal(evaluateValidationRule(rule({ type: 'decimal' }), 4.5).valid, true);
  assert.equal(evaluateValidationRule(rule({ type: 'whole' }), 4.5).valid, false);
});

test('a number rule rejects text rather than coercing it', () => {
  // "12abc" must not be read as 12. Coercing here would let a value past a
  // numeric rule that is not a number at all.
  assert.equal(evaluateValidationRule(rule({ type: 'decimal', operator: 'greaterThan', value1: 0 }), '12abc').valid, false);
});

test('a between rule is inclusive at both ends', () => {
  const inclusive = rule({ value1: 10, value2: 20 });
  assert.equal(evaluateValidationRule(inclusive, 10).valid, true);
  assert.equal(evaluateValidationRule(inclusive, 20).valid, true);
  assert.equal(evaluateValidationRule(inclusive, 9).valid, false);
  assert.equal(evaluateValidationRule(inclusive, 21).valid, false);
});

test('a not-between rule is the exact inverse', () => {
  const inverse = rule({ operator: 'notBetween', value1: 10, value2: 20 });
  assert.equal(evaluateValidationRule(inverse, 9).valid, true);
  assert.equal(evaluateValidationRule(inverse, 21).valid, true);
  assert.equal(evaluateValidationRule(inverse, 15).valid, false);
  // Inverted at the bounds too, so the two operators cannot both accept a value.
  assert.equal(evaluateValidationRule(inverse, 10).valid, false);
  assert.equal(evaluateValidationRule(inverse, 20).valid, false);
});

test('the four single-bound operators each behave correctly', () => {
  const base = { type: 'decimal', value1: 100 };
  assert.equal(evaluateValidationRule(rule({ ...base, operator: 'greaterThan' }), 101).valid, true);
  assert.equal(evaluateValidationRule(rule({ ...base, operator: 'greaterThan' }), 100).valid, false);
  assert.equal(evaluateValidationRule(rule({ ...base, operator: 'lessThan' }), 99).valid, true);
  assert.equal(evaluateValidationRule(rule({ ...base, operator: 'lessThan' }), 100).valid, false);
  assert.equal(evaluateValidationRule(rule({ ...base, operator: 'equalTo' }), 100).valid, true);
  assert.equal(evaluateValidationRule(rule({ ...base, operator: 'notEqualTo' }), 100).valid, false);
});

test('a date rule compares days, not raw instants', () => {
  const dateRule = rule({ type: 'date', operator: 'between', value1: '2024-01-01', value2: '2024-12-31' });
  assert.equal(evaluateValidationRule(dateRule, '2024-06-15').valid, true);
  assert.equal(evaluateValidationRule(dateRule, '2023-12-31').valid, false);
  // A time inside the day is inside the range, because the comparison is a day.
  assert.equal(evaluateValidationRule(dateRule, '2024-06-15T23:59:00Z').valid, true);
  assert.equal(evaluateValidationRule(dateRule, 'not a date').valid, false);
});

test('a text-length rule measures characters', () => {
  const lengthRule = rule({ type: 'textLength', operator: 'between', value1: 3, value2: 5 });
  assert.equal(evaluateValidationRule(lengthRule, 'abc').valid, true);
  assert.equal(evaluateValidationRule(lengthRule, 'abcde').valid, true);
  assert.equal(evaluateValidationRule(lengthRule, 'ab').valid, false);
  assert.equal(evaluateValidationRule(lengthRule, 'abcdef').valid, false);
});

test('a list rule matches case-insensitively, as a dropdown does', () => {
  const listRule = rule({ type: 'list', listValues: ['Chennai', 'Mumbai', 'Delhi'] });
  assert.equal(evaluateValidationRule(listRule, 'Chennai').valid, true);
  assert.equal(evaluateValidationRule(listRule, 'chennai').valid, true);
  assert.equal(evaluateValidationRule(listRule, '  Mumbai  ').valid, true);
  assert.equal(evaluateValidationRule(listRule, 'Bangalore').valid, false);
});

test('an any-value rule accepts everything, including text in a numeric column', () => {
  const anyRule = rule({ type: 'any' });
  assert.equal(evaluateValidationRule(anyRule, 'anything').valid, true);
  assert.equal(evaluateValidationRule(anyRule, 42).valid, true);
});

test('a blank cell is governed by the allowBlank flag, not by the value rules', () => {
  assert.equal(evaluateValidationRule(rule({ allowBlank: true }), '').valid, true);
  assert.equal(evaluateValidationRule(rule({ allowBlank: true }), null).valid, true);
  assert.equal(evaluateValidationRule(rule({ allowBlank: false }), '').valid, false);
  // A numeric rule with blanks allowed must not report a blank as out of range.
  assert.equal(evaluateValidationRule(rule({ allowBlank: true }), '   ').valid, true);
});

test('a rule covers only cells inside its own range', () => {
  const covers = rule({ startRow: 2, endRow: 4, startColumn: 'Revenue', endColumn: 'Premium' });
  assert.equal(validationRuleCovers(covers, 'Revenue', 2, COLUMNS), true);
  assert.equal(validationRuleCovers(covers, 'Premium', 4, COLUMNS), true);
  assert.equal(validationRuleCovers(covers, 'Revenue', 1, COLUMNS), false);
  assert.equal(validationRuleCovers(covers, 'Revenue', 5, COLUMNS), false);
  assert.equal(validationRuleCovers(covers, 'Name', 3, COLUMNS), false);
  assert.equal(validationRuleCovers(covers, 'Joined', 3, COLUMNS), false);
});

test('a rule whose columns are not in the sheet covers nothing', () => {
  // A stale rule must not silently apply to a column that no longer exists.
  const stale = rule({ startColumn: 'Revenue', endColumn: 'NotAColumn' });
  assert.equal(validationRuleCovers(stale, 'Revenue', 1, COLUMNS), false);
});

test('a multi-column range covers every column between its ends', () => {
  const wide = rule({ startColumn: 'Revenue', endColumn: 'Premium' });
  assert.equal(validationRuleCovers(wide, 'Revenue', 1, COLUMNS), true);
  assert.equal(validationRuleCovers(wide, 'Premium', 1, COLUMNS), true);
});

test('sanitising a rule applies defaults and rejects malformed definitions', () => {
  const clean = sanitizeValidationRule(rule(), COLUMNS);
  assert.equal(clean.errorStyle, 'stop');
  assert.equal(clean.allowBlank, true);
  assert.equal(clean.id, 'rule-1');

  assert.throws(() => sanitizeValidationRule(rule({ id: '' }), COLUMNS), /needs an id/);
  assert.throws(() => sanitizeValidationRule(rule({ type: 'magic' }), COLUMNS), /Validation type/);
  assert.throws(() => sanitizeValidationRule(rule({ startRow: 5, endRow: 2 }), COLUMNS), /row range/);
  assert.throws(() => sanitizeValidationRule(rule({ startColumn: 'Premium', endColumn: 'Revenue' }), COLUMNS), /start column/);
  assert.throws(() => sanitizeValidationRule(rule({ startColumn: 'Nope' }), COLUMNS), /not in this sheet/);
  assert.throws(() => sanitizeValidationRule(rule({ operator: 'nonsense' }), COLUMNS), /operator/);
  assert.throws(() => sanitizeValidationRule(rule({ type: 'list', listValues: [] }), COLUMNS), /at least one value/);
});

test('sanitising a rule list rejects duplicate ids', () => {
  // Two rules with one id would make the list impossible to edit or delete.
  assert.throws(
    () => sanitizeValidationRules([rule({ id: 'dup' }), rule({ id: 'dup' })], COLUMNS),
    /already exists/,
  );
  assert.equal(sanitizeValidationRules(null, COLUMNS).length, 0);
  assert.equal(sanitizeValidationRules([], COLUMNS).length, 0);
});

test('the write gate rejects a blocking violation and accepts the rest of the batch', () => {
  const writes = [
    { column: 'Revenue', rowIndex: 1, value: 50 },
    { column: 'Revenue', rowIndex: 2, value: 5000 },
    { column: 'Revenue', rowIndex: 3, value: 25 },
  ];
  const result = validateCellWrites({ rules: [sanitizeValidationRule(rule(), COLUMNS)], writes, columns: COLUMNS });
  assert.deepEqual(result.accepted.map((write) => write.rowIndex), [1, 3]);
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].rowIndex, 2);
  assert.equal(result.violations[0].ruleId, 'rule-1');
  assert.equal(result.violations[0].style, 'stop');
});

test('a warning rule reports but never blocks', () => {
  const warning = sanitizeValidationRule(rule({ errorStyle: 'warning', errorMessage: 'Revenue looks low.' }), COLUMNS);
  const writes = [{ column: 'Revenue', rowIndex: 1, value: 5000 }];
  const result = validateCellWrites({ rules: [warning], writes, columns: COLUMNS });
  assert.equal(result.accepted.length, 1, 'a warning must not block the write');
  assert.equal(result.violations.length, 0, 'a warning is advisory and is not a violation');
});

test('an information rule reports but never blocks', () => {
  const info = sanitizeValidationRule(rule({ errorStyle: 'information' }), COLUMNS);
  const result = validateCellWrites({
    rules: [info],
    writes: [{ column: 'Revenue', rowIndex: 1, value: 5000 }],
    columns: COLUMNS,
  });
  assert.equal(result.accepted.length, 1);
  assert.equal(result.violations.length, 0);
});

test('the custom error message is what the API reports', () => {
  const withMessage = sanitizeValidationRule(
    rule({ errorMessage: 'Revenue must be between 1 and 100.' }),
    COLUMNS,
  );
  const result = validateCellWrites({
    rules: [withMessage],
    writes: [{ column: 'Revenue', rowIndex: 1, value: 5000 }],
    columns: COLUMNS,
  });
  assert.equal(result.violations[0].message, 'Revenue must be between 1 and 100.');
});

test('a write to a column outside the rule is never validated', () => {
  const writes = [{ column: 'Name', rowIndex: 1, value: 'anything at all' }];
  const result = validateCellWrites({ rules: [sanitizeValidationRule(rule(), COLUMNS)], writes, columns: COLUMNS });
  assert.equal(result.accepted.length, 1);
  assert.equal(result.violations.length, 0);
});

test('a write outside the rule\'s rows is never validated', () => {
  const writes = [{ column: 'Revenue', rowIndex: 99, value: 5000 }];
  const result = validateCellWrites({ rules: [sanitizeValidationRule(rule(), COLUMNS)], writes, columns: COLUMNS });
  assert.equal(result.accepted.length, 1);
  assert.equal(result.violations.length, 0);
});

test('precedence puts the narrower range first and a stop rule before a warning', () => {
  const wide = rule({ id: 'wide', startColumn: 'Revenue', endColumn: 'Premium', errorStyle: 'warning' });
  const narrow = rule({ id: 'narrow', startColumn: 'Revenue', endColumn: 'Revenue', errorStyle: 'stop' });
  const ordered = matchingValidationRules([wide, narrow], 'Revenue', 1, COLUMNS);
  assert.equal(ordered[0].id, 'narrow');
  assert.equal(ordered[1].id, 'wide');
});

test('precedence is deterministic for equally wide rules', () => {
  // Without a stable tie-break the order would depend on array position, which
  // makes "which rule reported this" non-deterministic across requests.
  const one = rule({ id: 'b', errorStyle: 'stop' });
  const two = rule({ id: 'a', errorStyle: 'stop' });
  assert.deepEqual(
    matchingValidationRules([one, two], 'Revenue', 1, COLUMNS).map((r) => r.id),
    ['a', 'b'],
  );
  assert.deepEqual(
    matchingValidationRules([two, one], 'Revenue', 1, COLUMNS).map((r) => r.id),
    ['a', 'b'],
  );
});

test('a stop rule is evaluated before a warning on the same range', () => {
  const warning = rule({ id: 'w', errorStyle: 'warning' });
  const stop = rule({ id: 's', errorStyle: 'stop' });
  assert.deepEqual(
    matchingValidationRules([warning, stop], 'Revenue', 1, COLUMNS).map((r) => r.id),
    ['s', 'w'],
  );
});

test('existing values that already violate a rule are reported, not rewritten', () => {
  const existing = sanitizeValidationRule(rule(), COLUMNS);
  const rows = [
    { rowIndex: 0, rowData: { Revenue: 50 } },
    { rowIndex: 1, rowData: { Revenue: 5000 } },
    { rowIndex: 2, rowData: { Revenue: 9000 } },
    { rowIndex: 99, rowData: { Revenue: 9999 } },
  ];
  const report = countExistingViolations(existing, rows);
  assert.equal(report.count, 2);
  assert.deepEqual(report.samples.map((s) => s.rowIndex), [1, 2]);
  // The rows are reported, never mutated: adding a rule must not corrupt data.
  assert.equal(rows[1].rowData.Revenue, 5000);
});

test('a rule added over an already-invalid sheet does not change any stored value', () => {
  const rows = [{ rowIndex: 0, rowData: { Revenue: 5000 }, formulas: { Revenue: '=A1' } }];
  const before = JSON.stringify(rows);
  countExistingViolations(sanitizeValidationRule(rule(), COLUMNS), rows);
  assert.equal(JSON.stringify(rows), before);
});

test('custom-formula validation is explicitly unsupported, with a reason', () => {
  // The brief allows it "only if safely supported". It is not, and claiming
  // otherwise would be a false guarantee about server-side enforcement.
  assert.equal(CUSTOM_FORMULA_VALIDATION.supported, false);
  assert.ok(CUSTOM_FORMULA_VALIDATION.reason.length > 40);
  assert.match(CUSTOM_FORMULA_VALIDATION.reason, /formula engine/i);
  assert.equal(VALIDATION_TYPES.includes('custom'), false);
});
