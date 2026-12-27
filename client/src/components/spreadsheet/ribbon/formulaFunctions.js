/**
 * The formula function library offered by the Formulas tab.
 *
 * This module does NOT implement a formula engine and must never be treated as
 * one. It is a curated list of *names* that the ribbon can insert into the
 * formula bar; the server's formula engine (`server/src/services/formulaEngine.js`)
 * remains the single authority on what a formula means and evaluates every
 * result. A unit test asserts that every name here exists in that engine's
 * `SUPPORTED_FUNCTIONS` list, so the ribbon can never offer a function the
 * engine would reject with `#NAME?`.
 */

export const FUNCTION_CATEGORIES = Object.freeze([
  {
    id: 'math',
    label: 'Math & Trig',
    functions: ['SUM', 'PRODUCT', 'ABS', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'INT', 'MOD', 'POWER', 'SQRT'],
  },
  {
    id: 'statistical',
    label: 'Statistical',
    functions: [
      'AVERAGE', 'MEDIAN', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'COUNTBLANK', 'STDEV', 'VAR',
      'LARGE', 'SMALL', 'RANK', 'AVERAGEIF', 'AVERAGEIFS', 'COUNTIF', 'COUNTIFS', 'SUMIF', 'SUMIFS',
    ],
  },
  {
    id: 'logical',
    label: 'Logical',
    functions: ['IF', 'IFS', 'IFERROR', 'IFNA', 'SWITCH', 'AND', 'OR', 'NOT'],
  },
  {
    id: 'text',
    label: 'Text',
    functions: [
      'LEFT', 'RIGHT', 'MID', 'LEN', 'TRIM', 'CONCAT', 'CONCATENATE', 'TEXTJOIN', 'UPPER',
      'LOWER', 'PROPER', 'SUBSTITUTE', 'REPLACE', 'FIND', 'SEARCH', 'TEXT', 'VALUE', 'CLEAN',
    ],
  },
  {
    id: 'lookup',
    label: 'Lookup & Reference',
    functions: [
      'VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'INDEX', 'MATCH', 'CHOOSE', 'ROW', 'COLUMN', 'ROWS',
      'COLUMNS', 'UNIQUE', 'FILTER', 'SORT', 'SORTBY', 'SEQUENCE',
    ],
  },
  {
    id: 'date',
    label: 'Date & Time',
    functions: [
      'TODAY', 'NOW', 'DATE', 'TIME', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND',
      'EOMONTH', 'EDATE', 'WEEKDAY', 'WEEKNUM', 'DATEDIF', 'NETWORKDAYS', 'WORKDAY',
    ],
  },
  {
    id: 'financial',
    label: 'Financial',
    functions: ['PMT', 'PV', 'FV', 'NPER', 'RATE'],
  },
]);

/** Short list surfaced by the "Insert Function" dropdown. */
export const MOST_USED_FUNCTIONS = Object.freeze([
  'SUM', 'AVERAGE', 'COUNT', 'IF', 'IFERROR', 'VLOOKUP', 'XLOOKUP', 'MAX', 'MIN', 'ROUND', 'TEXT', 'DATE',
]);

/** Every function name the ribbon can offer, de-duplicated. */
export const ALL_LIBRARY_FUNCTIONS = Object.freeze(
  Array.from(new Set(FUNCTION_CATEGORIES.flatMap((category) => category.functions))),
);

/** How many recently used functions the ribbon remembers. */
export const RECENT_FUNCTION_LIMIT = 8;

/** The text inserted into the formula bar for `name`. */
export function formulaInsertText(name) {
  return `=${name}(`;
}

/**
 * Moves `name` to the front of a recently-used list, de-duplicating and capping
 * the length. Pure, so the ribbon's recency behaviour is unit-testable.
 */
export function pushRecentFunction(list, name) {
  const next = [name, ...list.filter((entry) => entry !== name)];
  return next.slice(0, RECENT_FUNCTION_LIMIT);
}

export default FUNCTION_CATEGORIES;
