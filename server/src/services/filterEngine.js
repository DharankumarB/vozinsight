import { parseDateValue } from '../utils/date.js';

/**
 * Shared, backend-side filtering and sorting engine.
 *
 * The same predicates and comparators are used by Dataset Preview, VisualIQ,
 * InsightAI, CSV/XLSX/PDF exports, and reports. Filtering always happens before
 * sorting and pagination, and always on stored backend rows.
 */

export const COLUMN_TYPES = ['string', 'number', 'date', 'boolean', 'mixed', 'empty'];

export const OPERATORS_BY_TYPE = Object.freeze({
  string: [
    { value: 'equals', label: 'Equals', arity: 'one' },
    { value: 'notEquals', label: 'Does not equal', arity: 'one' },
    { value: 'contains', label: 'Contains', arity: 'one' },
    { value: 'notContains', label: 'Does not contain', arity: 'one' },
    { value: 'startsWith', label: 'Starts with', arity: 'one' },
    { value: 'endsWith', label: 'Ends with', arity: 'one' },
    { value: 'doesNotBeginWith', label: 'Does not begin with', arity: 'one' },
    { value: 'doesNotEndWith', label: 'Does not end with', arity: 'one' },
    { value: 'in', label: 'Is any of', arity: 'list' },
    { value: 'notIn', label: 'Is none of', arity: 'list' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  number: [
    { value: 'equals', label: 'Equals', arity: 'one' },
    { value: 'notEquals', label: 'Does not equal', arity: 'one' },
    { value: 'greaterThan', label: 'Greater than', arity: 'one' },
    { value: 'greaterThanOrEqual', label: 'Greater than or equal', arity: 'one' },
    { value: 'lessThan', label: 'Less than', arity: 'one' },
    { value: 'lessThanOrEqual', label: 'Less than or equal', arity: 'one' },
    { value: 'between', label: 'Between', arity: 'two' },
    { value: 'topN', label: 'Top 10', arity: 'amount' },
    { value: 'bottomN', label: 'Bottom 10', arity: 'amount' },
    { value: 'topPercent', label: 'Top 10 percent', arity: 'amount' },
    { value: 'bottomPercent', label: 'Bottom 10 percent', arity: 'amount' },
    { value: 'aboveAverage', label: 'Above average', arity: 'none' },
    { value: 'belowAverage', label: 'Below average', arity: 'none' },
    { value: 'in', label: 'Is any of', arity: 'list' },
    { value: 'notIn', label: 'Is none of', arity: 'list' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  date: [
    { value: 'equals', label: 'Equals', arity: 'one' },
    { value: 'notEquals', label: 'Does not equal', arity: 'one' },
    { value: 'before', label: 'Before', arity: 'one' },
    { value: 'after', label: 'After', arity: 'one' },
    { value: 'between', label: 'Between dates', arity: 'two' },
    { value: 'today', label: 'Today', arity: 'none' },
    { value: 'yesterday', label: 'Yesterday', arity: 'none' },
    { value: 'tomorrow', label: 'Tomorrow', arity: 'none' },
    { value: 'thisWeek', label: 'This week', arity: 'none' },
    { value: 'lastWeek', label: 'Last week', arity: 'none' },
    { value: 'nextWeek', label: 'Next week', arity: 'none' },
    { value: 'thisMonth', label: 'This month', arity: 'none' },
    { value: 'lastMonth', label: 'Last month', arity: 'none' },
    { value: 'nextMonth', label: 'Next month', arity: 'none' },
    { value: 'thisQuarter', label: 'This quarter', arity: 'none' },
    { value: 'lastQuarter', label: 'Last quarter', arity: 'none' },
    { value: 'thisYear', label: 'This year', arity: 'none' },
    { value: 'lastYear', label: 'Last year', arity: 'none' },
    { value: 'in', label: 'Is any of', arity: 'list' },
    { value: 'notIn', label: 'Is none of', arity: 'list' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  boolean: [
    { value: 'isTrue', label: 'True', arity: 'none' },
    { value: 'isFalse', label: 'False', arity: 'none' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  mixed: [
    { value: 'equals', label: 'Equals', arity: 'one' },
    { value: 'notEquals', label: 'Does not equal', arity: 'one' },
    { value: 'contains', label: 'Contains', arity: 'one' },
    { value: 'notContains', label: 'Does not contain', arity: 'one' },
    { value: 'startsWith', label: 'Starts with', arity: 'one' },
    { value: 'endsWith', label: 'Ends with', arity: 'one' },
    { value: 'doesNotBeginWith', label: 'Does not begin with', arity: 'one' },
    { value: 'doesNotEndWith', label: 'Does not end with', arity: 'one' },
    { value: 'in', label: 'Is any of', arity: 'list' },
    { value: 'notIn', label: 'Is none of', arity: 'list' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  empty: [
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
});

export const MAX_FILTER_CONDITIONS = 50;
export const MAX_FILTER_VALUES = 1000;
export const MAX_SORT_COLUMNS = 5;

const NUMERIC_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const TEXT_OPERATORS = new Set([
  'equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'endsWith', 'in', 'notIn',
]);

function requestError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function dateRangeToFilterSpec({ dateColumn, startDate, endDate }) {
  if (!dateColumn || (!startDate && !endDate)) return { logic: 'and', conditions: [] };
  if (startDate && endDate) {
    return {
      logic: 'and',
      conditions: [{
        column: dateColumn,
        operator: 'between',
        value: startDate,
        value2: endDate,
        values: [],
      }],
    };
  }
  return {
    logic: 'and',
    conditions: [{
      column: dateColumn,
      operator: startDate ? 'after' : 'before',
      value: startDate || endDate,
      value2: '',
      values: [],
    }],
  };
}

export function normalizeColumnType(type) {
  if (type === 'string' || type === 'number' || type === 'date' || type === 'boolean') return type;
  if (type === 'mixed') return 'mixed';
  if (type === 'empty') return 'empty';
  return 'string';
}

export const ADVANCED_NUMERIC_OPERATORS = Object.freeze([
  'aboveAverage', 'belowAverage', 'topN', 'bottomN', 'topPercent', 'bottomPercent',
]);

export const DATE_PRESET_OPERATORS = Object.freeze([
  'today', 'yesterday', 'tomorrow', 'thisWeek', 'lastWeek', 'nextWeek',
  'thisMonth', 'lastMonth', 'nextMonth', 'thisQuarter', 'lastQuarter',
  'thisYear', 'lastYear',
]);

/**
 * Resolves a dataset-relative numeric filter (Top 10, above average, ...) into a
 * concrete threshold.
 *
 * These operators cannot be evaluated per row: the threshold depends on every
 * value in the column. Resolving it here means the same threshold can be applied
 * across the whole dataset (including rows the browser has not loaded) instead of
 * only the current viewport.
 *
 * Returns null for operators that are not dataset-relative, or when the column
 * holds no numeric values.
 */
export function resolveNumericThreshold(operator, values, amount = 10) {
  const numbers = [];
  for (const value of values || []) {
    if (isMissingValue(value)) continue;
    const parsed = parseNumericValue(value);
    if (parsed !== null) numbers.push(parsed);
  }
  if (numbers.length === 0) return null;

  if (operator === 'aboveAverage' || operator === 'belowAverage') {
    const mean = numbers.reduce((total, value) => total + value, 0) / numbers.length;
    return {
      threshold: mean,
      inclusive: false,
      direction: operator === 'aboveAverage' ? 'above' : 'below',
      matchedBy: operator,
    };
  }

  const isTop = operator === 'topN' || operator === 'topPercent';
  if (!isTop && operator !== 'bottomN' && operator !== 'bottomPercent') return null;

  let count;
  if (operator === 'topN' || operator === 'bottomN') {
    count = Math.max(1, Math.trunc(Number(amount) || 0));
  } else {
    const percent = Math.max(0, Math.min(100, Number(amount) || 0));
    count = Math.max(1, Math.ceil((numbers.length * percent) / 100));
  }

  // Sort in the direction that puts the qualifying values first, then take the
  // value at the boundary. Comparing inclusively keeps Excel's tie behaviour:
  // values equal to the boundary are included.
  const sorted = [...numbers].sort((left, right) => (isTop ? right - left : left - right));
  return {
    threshold: sorted[Math.min(count, sorted.length) - 1],
    inclusive: true,
    direction: isTop ? 'above' : 'below',
    matchedBy: operator,
  };
}

/**
 * Resolves a relative date preset into an inclusive [start, end] range of UTC
 * milliseconds. Returns null for operators that are not date presets.
 */
export function resolveDatePresetRange(operator, today = new Date()) {
  const DAY = 86400000;
  const startOf = (date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const base = startOf(today);
  const monthStart = (year, month) => Date.UTC(year, month, 1);

  switch (operator) {
    case 'today':
      return { start: base, end: base + DAY - 1 };
    case 'yesterday':
      return { start: base - DAY, end: base - 1 };
    case 'tomorrow':
      return { start: base + DAY, end: base + 2 * DAY - 1 };
    case 'thisWeek': {
      const weekday = (today.getUTCDay() + 6) % 7; // Monday = 0
      const weekStart = base - weekday * DAY;
      return { start: weekStart, end: weekStart + 7 * DAY - 1 };
    }
    case 'lastWeek': {
      const weekday = (today.getUTCDay() + 6) % 7;
      const weekStart = base - weekday * DAY - 7 * DAY;
      return { start: weekStart, end: weekStart + 7 * DAY - 1 };
    }
    case 'nextWeek': {
      const weekday = (today.getUTCDay() + 6) % 7;
      const weekStart = base - weekday * DAY + 7 * DAY;
      return { start: weekStart, end: weekStart + 7 * DAY - 1 };
    }
    case 'thisMonth':
      return { start: monthStart(today.getUTCFullYear(), today.getUTCMonth()), end: monthStart(today.getUTCFullYear(), today.getUTCMonth() + 1) - 1 };
    case 'nextMonth':
      return { start: monthStart(today.getUTCFullYear(), today.getUTCMonth() + 1), end: monthStart(today.getUTCFullYear(), today.getUTCMonth() + 2) - 1 };
    case 'lastMonth':
      return { start: monthStart(today.getUTCFullYear(), today.getUTCMonth() - 1), end: monthStart(today.getUTCFullYear(), today.getUTCMonth()) - 1 };
    case 'thisQuarter': {
      const quarter = Math.floor(today.getUTCMonth() / 3);
      return { start: monthStart(today.getUTCFullYear(), quarter * 3), end: monthStart(today.getUTCFullYear(), quarter * 3 + 3) - 1 };
    }
    case 'lastQuarter': {
      const quarter = Math.floor(today.getUTCMonth() / 3) - 1;
      return { start: monthStart(today.getUTCFullYear(), quarter * 3), end: monthStart(today.getUTCFullYear(), quarter * 3 + 3) - 1 };
    }
    case 'thisYear':
      return { start: monthStart(today.getUTCFullYear(), 0), end: monthStart(today.getUTCFullYear() + 1, 0) - 1 };
    case 'lastYear':
      return { start: monthStart(today.getUTCFullYear() - 1, 0), end: monthStart(today.getUTCFullYear(), 0) - 1 };
    default:
      return null;
  }
}

export function getOperatorsForType(type) {
  return OPERATORS_BY_TYPE[normalizeColumnType(type)] || OPERATORS_BY_TYPE.string;
}

export function getOperatorDefinition(type, operator) {
  return getOperatorsForType(type).find((definition) => definition.value === operator) || null;
}

export function isMissingValue(value) {
  return value === null
    || value === undefined
    || (typeof value === 'string' && value.trim() === '');
}

export function parseNumericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!NUMERIC_PATTERN.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseBooleanValue(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return null;
  const text = value.trim().toLocaleLowerCase('en-US');
  if (['true', '1', 'yes', 'y'].includes(text)) return true;
  if (['false', '0', 'no', 'n'].includes(text)) return false;
  return null;
}

export function normalizeDateValue(value, options = null) {
  const date = parseDateValue(value, {
    allowSerial: true,
    dayFirst: options?.dayFirst === true,
  });
  if (!date) return null;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function valueForDisplay(value, type, options = null) {
  if (isMissingValue(value)) return '';
  if (normalizeColumnType(type) === 'date') {
    const day = normalizeDateValue(value, options);
    if (day === null) return String(value);
    return new Date(day).toISOString().slice(0, 10);
  }
  if (normalizeColumnType(type) === 'boolean') {
    const parsed = parseBooleanValue(value);
    if (parsed !== null) return parsed ? 'true' : 'false';
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}

function textValue(value, caseSensitive = false) {
  const text = String(value ?? '').trim();
  return caseSensitive ? text : text.toLocaleLowerCase('en-US');
}

function matchesListValue(value, type, candidate, options = null, caseSensitive = false) {
  const normalized = normalizeColumnType(type);
  if (isMissingValue(value)) return false;
  if (normalized === 'number') {
    const numeric = parseNumericValue(value);
    const target = parseNumericValue(candidate);
    return numeric !== null && target !== null && numeric === target;
  }
  if (normalized === 'date') {
    const date = normalizeDateValue(value, options);
    const target = normalizeDateValue(candidate, options);
    return date !== null && target !== null && date === target;
  }
  if (normalized === 'boolean') {
    const parsed = parseBooleanValue(value);
    const target = parseBooleanValue(candidate);
    return parsed !== null && target !== null && parsed === target;
  }
  return textValue(value, caseSensitive) === textValue(candidate, caseSensitive);
}

function matchesConditionValue(value, type, condition, options = null) {
  const normalized = normalizeColumnType(type);
  const missing = isMissingValue(value);
  const operator = condition.operator;
  // `caseSensitive` is an explicit user choice: when it is set, text comparisons
  // must not fold case. It is threaded through every text operator below.
  const caseSensitive = condition.caseSensitive === true;

  if (operator === 'isBlank') return missing;
  if (operator === 'isNotBlank') return !missing;
  if (missing) return false;

  if (operator === 'in') {
    return condition.values.some((candidate) => matchesListValue(value, normalized, candidate, options, caseSensitive));
  }
  if (operator === 'notIn') {
    return !condition.values.some((candidate) => matchesListValue(value, normalized, candidate, options, caseSensitive));
  }
  if (operator === 'isTrue') return parseBooleanValue(value) === true;
  if (operator === 'isFalse') return parseBooleanValue(value) === false;

  if (normalized === 'number') {
    const numeric = parseNumericValue(value);
    const target = parseNumericValue(condition.value);

    // Top/Bottom N, Top/Bottom percent and above/below average compare against a
    // threshold resolved from the whole matching dataset, never from the page.
    if (ADVANCED_NUMERIC_OPERATORS.includes(operator)) {
      if (numeric === null) return false;
      const threshold = condition._threshold;
      if (typeof threshold !== 'number' || !Number.isFinite(threshold)) return false;
      const above = condition._direction === 'above';
      if (condition._inclusive) return above ? numeric >= threshold : numeric <= threshold;
      return above ? numeric > threshold : numeric < threshold;
    }

    if (operator === 'between') {
      const upper = parseNumericValue(condition.value2);
      return numeric !== null && target !== null && upper !== null
        && numeric >= target && numeric <= upper;
    }
    if (numeric === null || target === null) return false;
    switch (operator) {
      case 'equals': return numeric === target;
      case 'notEquals': return numeric !== target;
      case 'greaterThan': return numeric > target;
      case 'greaterThanOrEqual': return numeric >= target;
      case 'lessThan': return numeric < target;
      case 'lessThanOrEqual': return numeric <= target;
      default: return false;
    }
  }

  if (normalized === 'date') {
    const date = normalizeDateValue(value, options);

    if (DATE_PRESET_OPERATORS.includes(operator)) {
      if (date === null || !condition._dateRange) return false;
      return date >= condition._dateRange.start && date <= condition._dateRange.end;
    }

    const target = normalizeDateValue(condition.value, options);
    if (operator === 'between') {
      const upper = normalizeDateValue(condition.value2, options);
      return date !== null && target !== null && upper !== null
        && date >= target && date <= upper;
    }
    if (date === null || target === null) return false;
    switch (operator) {
      case 'equals': return date === target;
      case 'notEquals': return date !== target;
      case 'before': return date < target;
      case 'after': return date > target;
      default: return false;
    }
  }

  if (normalized === 'boolean') {
    const parsed = parseBooleanValue(value);
    const target = parseBooleanValue(condition.value);
    if (parsed === null || target === null) return false;
    return operator === 'equals' ? parsed === target : parsed !== target;
  }

  const text = textValue(value, caseSensitive);
  const target = textValue(condition.value, caseSensitive);
  switch (operator) {
    case 'equals': return text === target;
    case 'notEquals': return text !== target;
    case 'contains': return target.length > 0 && text.includes(target);
    case 'notContains': return target.length === 0 || !text.includes(target);
    case 'startsWith': return text.startsWith(target);
    case 'endsWith': return text.endsWith(target);
    case 'doesNotBeginWith': return !text.startsWith(target);
    case 'doesNotEndWith': return !text.endsWith(target);
    default: return false;
  }
}

/**
 * Resolves dataset-relative conditions against the rows that already match every
 * other condition.
 *
 * Top N, Top percent, above/below average and the relative date presets cannot be
 * evaluated per row: their boundary depends on the whole matching dataset. This
 * function attaches a concrete threshold (or date range) to each such condition so
 * the normal predicate can then evaluate it row by row, and so the same boundary
 * applies to every page rather than only the rows currently loaded.
 *
 * @param {object} input
 * @param {object} input.spec      Filter spec.
 * @param {Map<string,string>} input.columnTypes  Column name -> detected type.
 * @param {Array<object>} input.rows  Rows matching every non-relative condition.
 * @returns {object} A new spec with `_threshold` / `_direction` / `_dateRange`.
 */
export function resolveAdvancedConditions({ spec, columnTypes, rows = [], today = new Date() }) {
  const conditions = spec?.conditions || [];
  const isRelative = (condition) => ADVANCED_NUMERIC_OPERATORS.includes(condition.operator)
    || DATE_PRESET_OPERATORS.includes(condition.operator);
  if (!conditions.some(isRelative)) return spec;

  const relativeIndexes = new Set(
    conditions.map((condition, index) => (isRelative(condition) ? index : -1)).filter((index) => index >= 0),
  );

  const logic = spec.logic === 'or' ? 'or' : 'and';
  const typeOf = (condition) => normalizeColumnType(columnTypes?.get?.(condition.column) || condition.type || 'string');

  /**
   * Rows a relative condition is resolved against.
   *
   * AND: rows that pass every other non-relative condition - "Top 10 of the rows
   * that pass the other filters", which is Excel's behaviour.
   * OR:  each branch stands alone, so the candidate set is the whole dataset.
   * Using the AND set inside an OR spec would compute a threshold from rows that
   * the OR would otherwise include, silently excluding them.
   */
  const candidatesFor = (index) => {
    if (logic === 'or') return rows;
    return rows.filter((row) => conditions.every((condition, otherIndex) => {
      if (otherIndex === index) return true;
      if (relativeIndexes.has(otherIndex)) return true;
      return matchesConditionValue(row?.[condition.column], typeOf(condition), condition, {});
    }));
  };

  const resolved = conditions.map((condition, index) => {
    if (!relativeIndexes.has(index)) return { ...condition };
    if (ADVANCED_NUMERIC_OPERATORS.includes(condition.operator)) {
      const candidateRows = candidatesFor(index);
      const threshold = resolveNumericThreshold(
        condition.operator,
        candidateRows.map((row) => row?.[condition.column]),
        condition.value,
      );
      return {
        ...condition,
        _threshold: threshold ? threshold.threshold : null,
        _inclusive: threshold ? threshold.inclusive : false,
        _direction: threshold ? threshold.direction : 'above',
      };
    }
    return { ...condition, _dateRange: resolveDatePresetRange(condition.operator, today) };
  });

  return { logic, conditions: resolved };
}

export function createFilterPredicate({ columnTypes, spec, dayFirst = false }) {
  const conditions = (spec?.conditions || []).map((condition) => ({
    // Spread first so resolved fields survive: `_threshold` / `_direction` /
    // `_inclusive` (dataset-relative numeric operators) and `_dateRange`
    // (relative date presets) are attached by resolveAdvancedConditions and
    // must reach the row-by-row evaluation below.
    ...condition,
    column: condition.column,
    operator: condition.operator,
    value: condition.value,
    value2: condition.value2,
    values: condition.values || [],
    type: normalizeColumnType(columnTypes?.get(condition.column) || 'string'),
  }));
  const logic = spec?.logic === 'or' ? 'or' : 'and';
  if (conditions.length === 0) return () => true;
  const compiled = conditions.map((condition) => (row) => matchesConditionValue(
    row?.[condition.column],
    condition.type,
    condition,
    { dayFirst },
  ));
  return (row) => (logic === 'or'
    ? compiled.some((test) => test(row))
    : compiled.every((test) => test(row)));
}

export function createSearchPredicate(columns, search = '') {
  const terms = String(search || '').split(/\s+/).filter(Boolean).slice(0, 20)
    .map((term) => term.toLocaleLowerCase('en-US'));
  if (terms.length === 0) return () => true;
  return (row) => {
    const searchable = columns
      .map((column) => String(row?.[column] ?? '').replace(/\s+/g, ' ').trim())
      .join(' ')
      .toLocaleLowerCase('en-US');
    return terms.every((term) => searchable.includes(term));
  };
}

function comparableValue(value, type, options = null) {
  const normalized = normalizeColumnType(type);
  if (isMissingValue(value)) return { missing: true, kind: 'missing', value: null };
  if (normalized === 'number') {
    const numeric = parseNumericValue(value);
    return numeric === null
      ? { missing: false, kind: 'string', value: textValue(value) }
      : { missing: false, kind: 'number', value: numeric };
  }
  if (normalized === 'date') {
    const date = normalizeDateValue(value, options);
    return date === null
      ? { missing: false, kind: 'string', value: textValue(value) }
      : { missing: false, kind: 'date', value: date };
  }
  if (normalized === 'boolean') {
    const parsed = parseBooleanValue(value);
    return parsed === null
      ? { missing: false, kind: 'string', value: textValue(value) }
      : { missing: false, kind: 'boolean', value: parsed };
  }
  return { missing: false, kind: 'string', value: textValue(value) };
}

const KIND_ORDER = { number: 0, date: 1, boolean: 2, string: 3, missing: 4 };

/** Shared collator: identical semantics to `localeCompare(x, 'en', { sensitivity: 'base' })`. */
const TEXT_COLLATOR = new Intl.Collator('en', { sensitivity: 'base' });

function compareComparable(left, right) {
  if (left.missing && right.missing) return 0;
  if (left.missing) return 1;
  if (right.missing) return -1;
  if (left.kind !== right.kind) return KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
  if (left.kind === 'number' || left.kind === 'date') {
    if (left.value === right.value) return 0;
    return left.value < right.value ? -1 : 1;
  }
  if (left.kind === 'boolean') {
    if (left.value === right.value) return 0;
    return left.value ? 1 : -1;
  }
  const compared = TEXT_COLLATOR.compare(left.value, right.value);
  if (compared !== 0) return compared;
  if (left.value === right.value) return 0;
  return left.value < right.value ? -1 : 1;
}

export function createRowComparator({ columnTypes, sort = [], dayFirst = false }) {
  const sorts = sort.length > 0 ? sort : [{ column: '__rowIndex', direction: 'asc' }];
  return (left, right) => {
    for (const entry of sorts) {
      if (entry.column === '__rowIndex') {
        if (left.rowIndex !== right.rowIndex) return left.rowIndex - right.rowIndex;
        continue;
      }
      const type = normalizeColumnType(columnTypes?.get(entry.column) || 'string');
      const leftValue = comparableValue(left.rowData?.[entry.column], type, { dayFirst });
      const rightValue = comparableValue(right.rowData?.[entry.column], type, { dayFirst });
      if (leftValue.missing !== rightValue.missing) return leftValue.missing ? 1 : -1;
      if (leftValue.kind !== rightValue.kind) return KIND_ORDER[leftValue.kind] - KIND_ORDER[rightValue.kind];
      const compared = compareComparable(leftValue, rightValue);
      if (compared !== 0) return entry.direction === 'desc' ? -compared : compared;
    }
    if (left.rowIndex !== right.rowIndex) return left.rowIndex - right.rowIndex;
    return TEXT_COLLATOR.compare(String(left.id || ''), String(right.id || ''));
  };
}

export function createRefComparator({ columnTypes, sort = [], dayFirst = false }) {
  const sorts = sort.length > 0 ? sort : [{ column: '__rowIndex', direction: 'asc' }];
  return (left, right) => {
    for (const entry of sorts) {
      if (entry.column === '__rowIndex') {
        if (left.rowIndex !== right.rowIndex) return left.rowIndex - right.rowIndex;
        continue;
      }
      const type = normalizeColumnType(columnTypes?.get(entry.column) || 'string');
      const leftValue = comparableValue(left.sortValues?.[entry.column], type, { dayFirst });
      const rightValue = comparableValue(right.sortValues?.[entry.column], type, { dayFirst });
      if (leftValue.missing !== rightValue.missing) return leftValue.missing ? 1 : -1;
      if (leftValue.kind !== rightValue.kind) return KIND_ORDER[leftValue.kind] - KIND_ORDER[rightValue.kind];
      const compared = compareComparable(leftValue, rightValue);
      if (compared !== 0) return entry.direction === 'desc' ? -compared : compared;
    }
    if (left.rowIndex !== right.rowIndex) return left.rowIndex - right.rowIndex;
    return TEXT_COLLATOR.compare(String(left.id || ''), String(right.id || ''));
  };
}

export function inferColumnType(values) {
  const meaningful = values.filter((value) => !isMissingValue(value));
  if (meaningful.length === 0) return 'empty';
  const kinds = new Set();
  for (const value of meaningful) {
    const isBooleanText = typeof value === 'boolean'
      || (typeof value === 'string' && /^(true|false)$/i.test(value.trim()));
    if (isBooleanText) kinds.add('boolean');
    else if (parseNumericValue(value) !== null) kinds.add('number');
    else if (normalizeDateValue(value) !== null) kinds.add('date');
    else kinds.add('string');
  }
  if (kinds.size > 1) return 'mixed';
  return [...kinds][0];
}

export function resolveColumnTypes(dataset, sampleRows = []) {
  const metadata = new Map(
    (Array.isArray(dataset?.columnMetadata) ? dataset.columnMetadata : [])
      .filter((column) => column && typeof column.name === 'string')
      .map((column) => [column.name, column]),
  );
  const types = new Map();
  for (const column of dataset?.columns || []) {
    const meta = metadata.get(column);
    if (meta?.type) {
      types.set(column, normalizeColumnType(meta.type));
      continue;
    }
    types.set(column, inferColumnType(sampleRows.map((row) => row?.[column])));
  }
  return types;
}

export function isCategoricalColumn(metadata) {
  if (!metadata || metadata.type === 'empty') return false;
  if (metadata.semanticType === 'text') return false;
  return Number(metadata.uniqueCount || 0) > 0
    && Number(metadata.uniqueCount || 0) <= 1000;
}

function normalizeValue(value) {
  if (value === null || value === undefined) return '';
  return String(value);
}

export function parseFilterSpec(raw) {
  if (raw === null || raw === undefined || raw === '') return { logic: 'and', conditions: [] };
  let spec = raw;
  if (typeof raw === 'string') {
    try {
      spec = JSON.parse(raw);
    } catch {
      throw requestError('Filter definition must be valid JSON.');
    }
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw requestError('Filter definition must be an object.');
  }
  const logic = spec.logic === 'or' ? 'or' : 'and';
  const rawConditions = spec.conditions === undefined ? [] : spec.conditions;
  if (!Array.isArray(rawConditions)) throw requestError('Filter conditions must be an array.');
  if (rawConditions.length > MAX_FILTER_CONDITIONS) {
    throw requestError(`A maximum of ${MAX_FILTER_CONDITIONS} filter conditions is supported.`);
  }
  const conditions = rawConditions.map((condition, index) => {
    if (!condition || typeof condition !== 'object' || Array.isArray(condition)) {
      throw requestError(`Filter condition ${index + 1} must be an object.`);
    }
    if (typeof condition.column !== 'string' || condition.column.trim() === '') {
      throw requestError(`Filter condition ${index + 1} needs a column.`);
    }
    if (typeof condition.operator !== 'string' || condition.operator.trim() === '') {
      throw requestError(`Filter condition ${index + 1} needs an operator.`);
    }
    const normalized = {
      column: condition.column.trim(),
      operator: condition.operator.trim(),
      value: normalizeValue(condition.value),
      value2: normalizeValue(condition.value2),
      values: Array.isArray(condition.values)
        ? condition.values.slice(0, MAX_FILTER_VALUES).map(normalizeValue)
        : [],
      // Coerced to a strict boolean: a missing, null or truthy non-boolean value
      // must never silently enable or disable case folding.
      caseSensitive: condition.caseSensitive === true,
    };
    return normalized;
  });
  return { logic, conditions };
}

export function validateFilterSpecForDataset(spec, columnTypes) {
  for (const condition of spec.conditions) {
    if (!columnTypes.has(condition.column)) {
      throw requestError(`Filter column "${condition.column}" is not part of this dataset.`);
    }
    const type = normalizeColumnType(columnTypes.get(condition.column));
    const definition = getOperatorDefinition(type, condition.operator);
    if (!definition) {
      throw requestError(`Operator "${condition.operator}" is not supported for ${type} column "${condition.column}".`);
    }
    if (definition.arity === 'one') {
      if (condition.value === '') throw requestError(`Enter a value for the ${condition.column} filter.`);
      validateTypedValue(type, condition.value, condition.column);
    }
    if (definition.arity === 'two') {
      if (condition.value === '' || condition.value2 === '') {
        throw requestError(`Enter both values for the ${condition.column} filter.`);
      }
      validateTypedValue(type, condition.value, condition.column);
      validateTypedValue(type, condition.value2, condition.column);
      const lower = comparableForRange(type, condition.value);
      const upper = comparableForRange(type, condition.value2);
      if (lower !== null && upper !== null && lower > upper) {
        throw requestError(`The ${condition.column} range start must be on or before the end.`);
      }
    }
    if (definition.arity === 'list') {
      if (condition.values.length === 0) {
        throw requestError(`Select at least one value for the ${condition.column} filter.`);
      }
      for (const value of condition.values) validateTypedValue(type, value, condition.column);
    }
  }
  return spec;
}

function validateTypedValue(type, value, column) {
  if (type === 'number' && parseNumericValue(value) === null) {
    throw requestError(`"${value}" is not a valid number for column "${column}".`);
  }
  if (type === 'date' && normalizeDateValue(value) === null) {
    throw requestError(`"${value}" is not a valid date for column "${column}".`);
  }
  if (type === 'boolean' && parseBooleanValue(value) === null) {
    throw requestError(`"${value}" is not a valid boolean for column "${column}".`);
  }
}

function comparableForRange(type, value) {
  if (type === 'number') return parseNumericValue(value);
  if (type === 'date') return normalizeDateValue(value);
  return textValue(value);
}

export function parseSortSpec(raw, columns = []) {
  if (raw === null || raw === undefined || raw === '') return [];
  let sort = raw;
  if (typeof raw === 'string') {
    try {
      sort = JSON.parse(raw);
    } catch {
      throw requestError('Sort definition must be valid JSON.');
    }
  }
  if (!Array.isArray(sort)) throw requestError('Sort definition must be an array.');
  if (sort.length > MAX_SORT_COLUMNS) {
    throw requestError(`A maximum of ${MAX_SORT_COLUMNS} sort columns is supported.`);
  }
  return sort.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || typeof entry.column !== 'string') {
      throw requestError(`Sort entry ${index + 1} must include a column.`);
    }
    if (columns.length > 0 && !columns.includes(entry.column)) {
      throw requestError(`Sort column "${entry.column}" is not part of this dataset.`);
    }
    if (entry.direction !== 'asc' && entry.direction !== 'desc') {
      throw requestError(`Sort direction must be "asc" or "desc" for column "${entry.column}".`);
    }
    return { column: entry.column, direction: entry.direction };
  });
}

export function isFilterSpecActive(spec) {
  return Boolean(spec && Array.isArray(spec.conditions) && spec.conditions.length > 0);
}

export function describeCondition(condition, type) {
  const normalized = normalizeColumnType(type);
  const definition = getOperatorDefinition(normalized, condition.operator);
  const label = definition?.label || condition.operator;
  const column = condition.column;
  if (definition?.arity === 'none') return `${column} ${label.toLocaleLowerCase('en-US')}`;
  if (definition?.arity === 'list') {
    const values = condition.values.length > 4
      ? `${condition.values.slice(0, 4).join(', ')} +${condition.values.length - 4} more`
      : condition.values.join(', ');
    return `${column} ${label.toLocaleLowerCase('en-US')} ${values}`;
  }
  if (definition?.arity === 'two') return `${column} ${label.toLocaleLowerCase('en-US')} ${condition.value} and ${condition.value2}`;
  return `${column} ${label.toLocaleLowerCase('en-US')} ${condition.value}`;
}

export function describeFilterSpec(spec, columnTypes) {
  if (!isFilterSpecActive(spec)) return [];
  return spec.conditions.map((condition) => describeCondition(
    condition,
    columnTypes?.get(condition.column) || 'string',
  ));
}

export function filtersForColumn(spec, column) {
  if (!isFilterSpecActive(spec)) return [];
  return spec.conditions.filter((condition) => condition.column === column);
}

export function specWithoutColumn(spec, column) {
  if (!isFilterSpecActive(spec)) return { logic: 'and', conditions: [] };
  return {
    logic: spec.logic,
    conditions: spec.conditions.filter((condition) => condition.column !== column),
  };
}

export function conditionSummary(condition) {
  if (!condition) return '';
  if (Array.isArray(condition.values) && condition.values.length > 0) {
    return condition.values.join(', ');
  }
  if (condition.value2) return `${condition.value} – ${condition.value2}`;
  return condition.value || '';
}

export function operatorLabel(type, operator) {
  return getOperatorDefinition(normalizeColumnType(type), operator)?.label || operator;
}

export { TEXT_OPERATORS };
