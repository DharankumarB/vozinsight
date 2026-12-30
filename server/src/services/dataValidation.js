import { normalizeDateValue } from './filterEngine.js';
import { ruleError } from './ruleError.js';

/**
 * Data validation rules.
 *
 * A validation rule is a constraint on what may be *entered* into a cell. It is
 * metadata about a range of the worksheet, held beside the rules themselves and
 * never merged into `rowData`: a value stays a value, and a rule says whether a
 * new value is acceptable.
 *
 * The engine is deliberately small and total. Every function returns a result
 * rather than throwing for an ordinary bad value, because the caller needs to
 * distinguish "this value is wrong" from "this request is malformed". Only a
 * malformed *rule* throws, and only from the sanitising entry points.
 *
 * Nothing here evaluates a formula. A custom-formula validation would need the
 * formula engine to resolve relative references against the live grid, which it
 * does not expose; see `CUSTOM_FORMULA_VALIDATION` for the documented blocker.
 */

export const VALIDATION_TYPES = Object.freeze([
  'any',
  'whole',
  'decimal',
  'date',
  'textLength',
  'list',
]);

export const VALIDATION_OPERATORS = Object.freeze([
  'greaterThan',
  'lessThan',
  'equalTo',
  'notEqualTo',
  'between',
  'notBetween',
]);

export const ERROR_STYLES = Object.freeze(['stop', 'warning', 'information']);

/** A rule whose error style is `stop` rejects the write; the others only warn. */
export const BLOCKING_ERROR_STYLES = Object.freeze(['stop']);

export const MAX_RULES_PER_SHEET = 200;
export const MAX_LIST_VALUES = 255;
export const MAX_MESSAGE_LENGTH = 225;
export const MAX_RULE_RANGE_CELLS = 200000;

/** Documented blocker, surfaced by the API so the UI can explain it. */
export const CUSTOM_FORMULA_VALIDATION = Object.freeze({
  supported: false,
  reason: 'A custom-formula validation rule would have to evaluate an expression relative to the cell being edited. '
    + 'The formula engine resolves references against a single worksheet\'s stored values and does not expose per-cell relative evaluation, '
    + 'so such a rule could not be evaluated on the server where it must be enforced. It is therefore not offered rather than shipped half-working.',
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBlankValue(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/**
 * Reads a number from a value without ever inventing one.
 *
 * A string that looks numeric is accepted only if it parses completely, so
 * `"12abc"` is not silently treated as `12`.
 */
function asNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Reads a date as a UTC day number.
 *
 * Dates are compared as instants reduced to a day, which is how the rest of the
 * product treats them: filtering, sorting and display all use the day number.
 */
function asDayNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  // Reuse the product's own date normaliser so a validation rule compares a
  // date the same way filtering, sorting and display already do.
  const day = normalizeDateValue(value, { allowSerial: true });
  return day === null || day === undefined ? null : day;
}

/** Text comparison is case-insensitive, which is what a spreadsheet does. */
function sameText(left, right) {
  return String(left ?? '').trim().toLowerCase() === String(right ?? '').trim().toLowerCase();
}

/**
 * Compares two values using a rule operator.
 *
 * The comparison domain is decided by the rule type, not by the operands, so a
 * number rule cannot accidentally compare strings and a date rule cannot compare
 * raw instants against a day number.
 *
 * @param {string} operator
 * @param {*} left
 * @param {*} right
 * @param {string} domain 'number' | 'day' | 'text'
 * @returns {boolean}
 */
function compare(operator, left, right, domain) {
  let a = left;
  let b = right;
  if (domain === 'number') {
    a = asNumber(left);
    b = asNumber(right);
    if (a === null || b === null) return false;
  } else if (domain === 'day') {
    a = asDayNumber(left);
    b = asDayNumber(right);
    if (a === null || b === null) return false;
  } else {
    a = String(left ?? '').toLowerCase();
    b = String(right ?? '').toLowerCase();
  }
  switch (operator) {
    case 'greaterThan': return a > b;
    case 'lessThan': return a < b;
    case 'equalTo': return a === b;
    case 'notEqualTo': return a !== b;
    case 'between': return a >= b && a <= b; // replaced below by the two-operand path
    case 'notBetween': return a < b || a > b; // replaced below by the two-operand path
    default: return false;
  }
}

/**
 * Evaluates one rule against one value.
 *
 * @param {object} rule A sanitised rule.
 * @param {*} value The value being entered.
 * @returns {{valid: boolean, message: string|null}}
 */
export function evaluateValidationRule(rule, value) {
  if (!isPlainObject(rule)) return { valid: false, message: 'Validation rule is malformed.' };

  const blank = isBlankValue(value);
  if (blank) {
    // An empty cell is acceptable when the rule allows blanks; that is the
    // documented meaning of "ignore blank".
    return { valid: rule.allowBlank !== false, message: null };
  }

  const fail = (message) => ({ valid: false, message });

  switch (rule.type) {
    case 'any':
      return { valid: true, message: null };

    case 'whole':
    case 'decimal': {
      const number = asNumber(value);
      if (number === null) return fail('Enter a number.');
      if (rule.type === 'whole' && !Number.isInteger(number)) return fail('Enter a whole number.');
      const operator = rule.operator || 'between';
      if (operator === 'between' || operator === 'notBetween') {
        const low = asNumber(rule.value1);
        const high = asNumber(rule.value2);
        if (low === null || high === null) return fail('The rule is missing a bound.');
        const inside = number >= Math.min(low, high) && number <= Math.max(low, high);
        return { valid: operator === 'between' ? inside : !inside, message: null };
      }
      const bound = asNumber(rule.value1);
      if (bound === null) return fail('The rule is missing a bound.');
      return { valid: compare(operator, number, bound, 'number'), message: null };
    }

    case 'date': {
      const day = asDayNumber(value);
      if (day === null) return fail('Enter a date.');
      const operator = rule.operator || 'between';
      if (operator === 'between' || operator === 'notBetween') {
        const low = asDayNumber(rule.value1);
        const high = asDayNumber(rule.value2);
        if (low === null || high === null) return fail('The rule is missing a bound.');
        const inside = day >= Math.min(low, high) && day <= Math.max(low, high);
        return { valid: operator === 'between' ? inside : !inside, message: null };
      }
      const bound = asDayNumber(rule.value1);
      if (bound === null) return fail('The rule is missing a bound.');
      return { valid: compare(operator, day, bound, 'day'), message: null };
    }

    case 'textLength': {
      const text = String(value ?? '');
      const length = text.length;
      const operator = rule.operator || 'between';
      if (operator === 'between' || operator === 'notBetween') {
        const low = asNumber(rule.value1);
        const high = asNumber(rule.value2);
        if (low === null || high === null) return fail('The rule is missing a bound.');
        const inside = length >= Math.min(low, high) && length <= Math.max(low, high);
        return { valid: operator === 'between' ? inside : !inside, message: null };
      }
      const bound = asNumber(rule.value1);
      if (bound === null) return fail('The rule is missing a bound.');
      return { valid: compare(operator, length, bound, 'number'), message: null };
    }

    case 'list': {
      const values = Array.isArray(rule.listValues) ? rule.listValues : [];
      if (values.length === 0) return fail('The rule has no list values.');
      const matched = values.some((candidate) => sameText(candidate, value));
      return matched
        ? { valid: true, message: null }
        : fail(`Choose one of: ${values.join(', ')}.`);
    }

    default:
      return fail('Unsupported validation type.');
  }
}

/**
 * Decides whether a rule covers a cell.
 *
 * The range is addressed by column *name* and by the row's immutable
 * `rowIndex` — the same two identifiers `formatting`, `mergedRanges` and
 * `hiddenRows` already use, so a rule cannot drift when rows are sorted.
 *
 * @param {object} rule
 * @param {string} column
 * @param {number} rowIndex
 * @param {string[]} columns The sheet's column order.
 * @returns {boolean}
 */
export function validationRuleCovers(rule, column, rowIndex, columns = []) {
  if (!isPlainObject(rule)) return false;
  if (!Number.isInteger(rowIndex)) return false;
  if (rowIndex < rule.startRow || rowIndex > rule.endRow) return false;
  const from = columns.indexOf(rule.startColumn);
  const to = columns.indexOf(rule.endColumn);
  const at = columns.indexOf(column);
  if (from === -1 || to === -1 || at === -1) return false;
  return at >= Math.min(from, to) && at <= Math.max(from, to);
}

/**
 * Returns the rules that cover a cell, most specific first.
 *
 * Precedence is deterministic and documented: a narrower range wins over a
 * wider one, and a `stop` rule is evaluated before a warning so a blocking rule
 * is never masked by a permissive one on the same cell.
 */
export function matchingValidationRules(rules, column, rowIndex, columns = []) {
  if (!Array.isArray(rules)) return [];
  return rules
    .filter((rule) => validationRuleCovers(rule, column, rowIndex, columns))
    .sort((left, right) => {
      const leftWidth = Math.max(0, columns.indexOf(left.endColumn) - columns.indexOf(left.startColumn));
      const rightWidth = Math.max(0, columns.indexOf(right.endColumn) - columns.indexOf(right.startColumn));
      if (leftWidth !== rightWidth) return leftWidth - rightWidth;
      const leftStop = left.errorStyle === 'stop' ? 0 : 1;
      const rightStop = right.errorStyle === 'stop' ? 0 : 1;
      if (leftStop !== rightStop) return leftStop - rightStop;
      return String(left.id).localeCompare(String(right.id));
    });
}

/**
 * Sanitises and validates a rule definition.
 *
 * Throws with a message suitable for a 400 response when the rule is malformed.
 *
 * @param {object} rule
 * @param {string[]} columns
 * @returns {object} A clean rule, with defaults applied.
 */
export function sanitizeValidationRule(rule, columns = []) {
  if (!isPlainObject(rule)) throw ruleError('A validation rule must be an object.');
  const id = typeof rule.id === 'string' && rule.id.trim() !== '' ? rule.id.trim() : null;
  if (!id) throw ruleError('A validation rule needs an id.');
  if (id.length > 64) throw ruleError('A validation rule id may be at most 64 characters.');

  if (!VALIDATION_TYPES.includes(rule.type)) {
    throw ruleError(`Validation type must be one of: ${VALIDATION_TYPES.join(', ')}.`);
  }

  const startRow = Number(rule.startRow);
  const endRow = Number(rule.endRow);
  if (!Number.isInteger(startRow) || !Number.isInteger(endRow) || startRow < 0 || endRow < startRow) {
    throw ruleError('A validation rule needs a valid row range.');
  }
  if (typeof rule.startColumn !== 'string' || typeof rule.endColumn !== 'string') {
    throw ruleError('A validation rule needs a column range.');
  }
  const from = columns.indexOf(rule.startColumn);
  const to = columns.indexOf(rule.endColumn);
  if (from === -1 || to === -1) throw ruleError('A validation rule refers to a column that is not in this sheet.');
  if (from > to) throw ruleError('A validation rule start column must not come after its end column.');
  if ((endRow - startRow + 1) * (to - from + 1) > MAX_RULE_RANGE_CELLS) {
    throw ruleError(`A validation rule may cover at most ${MAX_RULE_RANGE_CELLS} cells.`);
  }

  const clean = {
    id,
    startRow,
    endRow,
    startColumn: rule.startColumn,
    endColumn: rule.endColumn,
    type: rule.type,
    allowBlank: rule.allowBlank !== false,
    errorStyle: ERROR_STYLES.includes(rule.errorStyle) ? rule.errorStyle : 'stop',
  };

  if (rule.type === 'list') {
    const values = Array.isArray(rule.listValues)
      ? rule.listValues.filter((value) => value !== null && value !== undefined).map((value) => String(value))
      : [];
    if (values.length === 0) throw ruleError('A list validation rule needs at least one value.');
    if (values.length > MAX_LIST_VALUES) throw ruleError(`A list validation rule may have at most ${MAX_LIST_VALUES} values.`);
    clean.listValues = values;
  } else if (rule.type !== 'any') {
    if (!VALIDATION_OPERATORS.includes(rule.operator)) {
      throw ruleError(`Validation operator must be one of: ${VALIDATION_OPERATORS.join(', ')}.`);
    }
    clean.operator = rule.operator;
    clean.value1 = rule.value1 ?? null;
    if (rule.operator === 'between' || rule.operator === 'notBetween') {
      clean.value2 = rule.value2 ?? null;
    }
  }

  const message = typeof rule.errorMessage === 'string' ? rule.errorMessage.trim() : '';
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw ruleError(`An error message may be at most ${MAX_MESSAGE_LENGTH} characters.`);
  }
  clean.errorMessage = message || null;
  const input = typeof rule.inputMessage === 'string' ? rule.inputMessage.trim() : '';
  if (input.length > MAX_MESSAGE_LENGTH) {
    throw ruleError(`An input message may be at most ${MAX_MESSAGE_LENGTH} characters.`);
  }
  clean.inputMessage = input || null;

  return clean;
}

/**
 * Sanitises a whole rule list.
 *
 * Duplicate ids are rejected rather than silently overwritten: two rules with
 * the same id would make the list impossible to edit.
 */
export function sanitizeValidationRules(rules, columns = []) {
  if (rules === null || rules === undefined) return [];
  if (!Array.isArray(rules)) throw ruleError('Validation rules must be a list.');
  if (rules.length > MAX_RULES_PER_SHEET) {
    throw ruleError(`At most ${MAX_RULES_PER_SHEET} validation rules may be defined on one worksheet.`);
  }
  const seen = new Set();
  const clean = [];
  for (const rule of rules) {
    const normalised = sanitizeValidationRule(rule, columns);
    if (seen.has(normalised.id)) throw ruleError(`A validation rule with the id "${normalised.id}" already exists.`);
    seen.add(normalised.id);
    clean.push(normalised);
  }
  return clean;
}

/**
 * Checks a batch of cell writes against the worksheet's rules.
 *
 * This is the mandatory server-side gate. The client validates for feedback,
 * but it is never trusted: a request that bypasses the UI is rejected here.
 *
 * @param {object} input
 * @param {Array} input.rules The sanitised rules on the worksheet.
 * @param {Array<{column:string,rowIndex:number,value:*}>} input.writes
 * @param {string[]} input.columns The sheet's column order.
 * @returns {{accepted: Array, violations: Array<{column:string,rowIndex:number,ruleId:string,style:string,message:string}>}}
 */
export function validateCellWrites({ rules = [], writes = [], columns = [] }) {
  const accepted = [];
  const violations = [];
  for (const write of writes) {
    const applicable = matchingValidationRules(rules, write.column, write.rowIndex, columns);
    let blocked = false;
    let firstViolation = null;
    for (const rule of applicable) {
      const result = evaluateValidationRule(rule, write.value);
      if (result.valid) continue;
      const violation = {
        column: write.column,
        rowIndex: write.rowIndex,
        ruleId: rule.id,
        style: rule.errorStyle,
        message: rule.errorMessage || result.message || 'The value does not meet the validation rule.',
      };
      if (rule.errorStyle === 'stop') {
        blocked = true;
        firstViolation = violation;
        break;
      }
      if (!firstViolation) firstViolation = violation;
    }
    if (blocked) {
      violations.push(firstViolation);
    } else {
      accepted.push(write);
    }
  }
  return { accepted, violations };
}

/**
 * Reports existing values that already violate a rule.
 *
 * Adding a rule must not corrupt data that is already stored. The caller is
 * told how many existing cells break the new rule so the user can decide,
 * rather than having the rule silently ignore them or the cells silently
 * rewritten.
 *
 * @param {object} rule A sanitised rule.
 * @param {Array<{rowIndex:number,rowData:object}>} rows
 * @returns {{count:number, samples: Array<{rowIndex:number,value:*}>}}
 */
export function countExistingViolations(rule, rows = []) {
  let count = 0;
  const samples = [];
  for (const row of rows) {
    if (row.rowIndex < rule.startRow || row.rowIndex > rule.endRow) continue;
    const value = row.rowData ? row.rowData[rule.startColumn] : null;
    // Only the first column of the rule's range is scanned here; the caller
    // repeats this per column when it needs the full picture.
    const result = evaluateValidationRule(rule, value);
    if (result.valid) continue;
    count += 1;
    if (samples.length < 5) samples.push({ rowIndex: row.rowIndex, value });
  }
  return { count, samples };
}
