import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ERROR_CODES,
  evaluateFormula,
  isFormulaError,
} from '../src/services/formulaEngine.js';

/** Builds a getCell callback from a 2-D array of literals. */
function sheet(rows) {
  return (row, col) => {
    const value = rows[row]?.[col];
    return value === undefined ? '' : value;
  };
}

function evaluate(formula, rows = [], extra = {}) {
  return evaluateFormula(formula, { getCell: sheet(rows), ...extra });
}

/** Asserts a numeric result within a tolerance. */
function closeTo(actual, expected, tolerance = 1e-9) {
  assert.equal(typeof actual, 'number', `expected a number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ~${expected}, got ${actual}`);
}

/* ------------------------------------------------------------------ */
/* Mathematical                                                        */
/* ------------------------------------------------------------------ */

test('PRODUCT multiplies every numeric argument', () => {
  assert.equal(evaluate('PRODUCT(1,2,3,4)'), 24);
  assert.equal(evaluate('PRODUCT(A1:A3)', [[2], [3], [4]]), 24);
});

test('ABS, INT, POWER and SQRT match arithmetic', () => {
  assert.equal(evaluate('ABS(-7.5)'), 7.5);
  assert.equal(evaluate('ABS(7.5)'), 7.5);
  assert.equal(evaluate('INT(-3.7)'), -4);
  assert.equal(evaluate('INT(3.7)'), 3);
  assert.equal(evaluate('POWER(2,10)'), 1024);
  assert.equal(evaluate('SQRT(144)'), 12);
});

test('SQRT rejects a negative input with #NUM!', () => {
  const result = evaluate('SQRT(-1)');
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NUM);
});

test('ROUNDUP and ROUNDDOWN round away from and toward zero', () => {
  assert.equal(evaluate('ROUNDUP(3.14159,2)'), 3.15);
  assert.equal(evaluate('ROUNDDOWN(3.14159,2)'), 3.14);
  assert.equal(evaluate('ROUNDUP(-3.14159,2)'), -3.15);
  assert.equal(evaluate('ROUNDDOWN(-3.14159,2)'), -3.14);
});

test('MOD keeps the sign of the divisor, as Excel does', () => {
  assert.equal(evaluate('MOD(10,3)'), 1);
  assert.equal(evaluate('MOD(-10,3)'), 2);
  assert.equal(evaluate('MOD(10,-3)'), -2);
});

test('MOD by zero is #DIV/0!', () => {
  const result = evaluate('MOD(5,0)');
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.DIV_ZERO);
});

test('SUBTOTAL covers the documented function numbers', () => {
  const rows = [[2], [4], [6]];
  assert.equal(evaluate('SUBTOTAL(9,A1:A3)', rows), 12); // SUM
  assert.equal(evaluate('SUBTOTAL(1,A1:A3)', rows), 4); // AVERAGE
  assert.equal(evaluate('SUBTOTAL(2,A1:A3)', rows), 3); // COUNT
  assert.equal(evaluate('SUBTOTAL(4,A1:A3)', rows), 6); // MAX
  assert.equal(evaluate('SUBTOTAL(5,A1:A3)', rows), 2); // MIN
  assert.equal(evaluate('SUBTOTAL(6,A1:A3)', rows), 48); // PRODUCT
});

test('SUBTOTAL rejects an unknown function number', () => {
  const result = evaluate('SUBTOTAL(99,A1:A3)', [[2], [4], [6]]);
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NUM);
});

/* ------------------------------------------------------------------ */
/* Statistical                                                         */
/* ------------------------------------------------------------------ */

test('MEDIAN handles odd and even counts', () => {
  assert.equal(evaluate('MEDIAN(1,3,5)'), 3);
  assert.equal(evaluate('MEDIAN(1,2,3,4)'), 2.5);
});

test('MODE returns the most frequent value and #N/A when none repeats', () => {
  assert.equal(evaluate('MODE(1,2,2,3,3)'), 2);
  const result = evaluate('MODE(1,2,3)');
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NA);
});

test('STDEV and VAR use the n-1 denominator', () => {
  // 2,4,4,4,5,5,7,9 -> mean 5, squared deviations 9+1+1+1+0+0+4+16 = 32
  const rows = [[2], [4], [4], [4], [5], [5], [7], [9]];
  closeTo(evaluate('VAR(A1:A8)', rows), 32 / 7, 1e-12);
  closeTo(evaluate('STDEV(A1:A8)', rows), Math.sqrt(32 / 7), 1e-12);
});

test('STDEV with fewer than two numbers is #DIV/0!', () => {
  const result = evaluate('STDEV(5)');
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.DIV_ZERO);
});

test('LARGE and SMALL rank a range', () => {
  const rows = [[3], [1], [4], [1], [5]];
  assert.equal(evaluate('LARGE(A1:A5,2)', rows), 4);
  assert.equal(evaluate('SMALL(A1:A5,2)', rows), 1);
});

test('LARGE with an out-of-range index is #NUM!', () => {
  const result = evaluate('LARGE(A1:A3,9)', [[1], [2], [3]]);
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NUM);
});

test('RANK counts values above (descending) or below (ascending)', () => {
  const rows = [[5], [3], [8]];
  assert.equal(evaluate('RANK(3,A1:A3)', rows), 3);
  assert.equal(evaluate('RANK(3,A1:A3,1)', rows), 1);
});

test('AVERAGEIF and AVERAGEIFS average only matching rows', () => {
  const rows = [
    ['east', 10],
    ['west', 20],
    ['east', 30],
  ];
  assert.equal(evaluate('AVERAGEIF(A1:A3,"east",B1:B3)', rows), 20);
  const rows2 = [
    ['east', 'q1', 10],
    ['east', 'q2', 30],
    ['west', 'q1', 99],
  ];
  assert.equal(evaluate('AVERAGEIFS(C1:C3,A1:A3,"east",B1:B3,"q1")', rows2), 10);
});

test('COUNTBLANK counts empty cells', () => {
  const rows = [[1], [''], [null], [3]];
  assert.equal(evaluate('COUNTBLANK(A1:A4)', rows), 2);
});

/* ------------------------------------------------------------------ */
/* Logical                                                             */
/* ------------------------------------------------------------------ */

test('IFS returns the first true branch and never evaluates the others', () => {
  assert.equal(evaluate('IFS(1=2,"no",1=1,"yes")'), 'yes');
  // The untaken branch divides by zero; a correct implementation never runs it.
  assert.equal(evaluate('IFS(1=1,"ok",1/0=0,"bad")'), 'ok');
});

test('IFS with no true condition is #N/A', () => {
  const result = evaluate('IFS(1=2,"a",3=4,"b")');
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NA);
});

test('IFNA replaces only #N/A', () => {
  assert.equal(evaluate('IFNA(VLOOKUP("zzz",A1:B2,2,0),"fallback")', [['a', 1], ['b', 2]]), 'fallback');
  const divZero = evaluate('IFNA(1/0,"fallback")');
  assert.ok(isFormulaError(divZero));
  assert.equal(divZero.code, ERROR_CODES.DIV_ZERO);
});

test('SWITCH matches a value or falls through to the default', () => {
  assert.equal(evaluate('SWITCH(2,1,"one",2,"two","other")'), 'two');
  assert.equal(evaluate('SWITCH(9,1,"one",2,"two","other")'), 'other');
});

test('SWITCH with no match and no default is #N/A', () => {
  const result = evaluate('SWITCH(9,1,"one")');
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NA);
});

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

test('CLEAN strips control characters', () => {
  assert.equal(evaluate('CLEAN("a\u0007b")'), 'ab');
});

test('TEXTJOIN joins with a delimiter and can skip empties', () => {
  assert.equal(evaluate('TEXTJOIN("-",TRUE,"a","","b")'), 'a-b');
  assert.equal(evaluate('TEXTJOIN("-",FALSE,"a","","b")'), 'a--b');
});

test('UPPER, LOWER and PROPER transform case', () => {
  assert.equal(evaluate('UPPER("aBc")'), 'ABC');
  assert.equal(evaluate('LOWER("aBc")'), 'abc');
  assert.equal(evaluate('PROPER("hello wORLD")'), 'Hello World');
});

test('SUBSTITUTE replaces all occurrences or a chosen instance', () => {
  assert.equal(evaluate('SUBSTITUTE("banana","a","o")'), 'bonono');
  // "banana" -> b a n a n a; the second "a" sits at index 3.
  assert.equal(evaluate('SUBSTITUTE("banana","a","o",2)'), 'banona');
});

test('REPLACE swaps characters by position', () => {
  assert.equal(evaluate('REPLACE("abcdef",2,3,"XY")'), 'aXYef');
});

test('FIND is case-sensitive and SEARCH is not', () => {
  assert.equal(evaluate('FIND("a","banana")'), 2);
  assert.equal(evaluate('SEARCH("A","banana")'), 2);
  const result = evaluate('FIND("A","banana")');
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.VALUE);
});

test('TEXT applies the documented number and date formats', () => {
  assert.equal(evaluate('TEXT(1234.5,"#,##0.00")'), '1,234.50');
  assert.equal(evaluate('TEXT(0.25,"0.00%")'), '25.00%');
  assert.equal(evaluate('TEXT(DATE(2024,3,5),"yyyy-mm-dd")'), '2024-03-05');
  assert.equal(evaluate('TEXT(1234.5,"0.0")'), '1234.5');
});

test('VALUE parses a formatted number', () => {
  assert.equal(evaluate('VALUE("1,234")'), 1234);
  assert.equal(evaluate('VALUE("  42 ")'), 42);
});

test('CONCATENATE joins arguments', () => {
  assert.equal(evaluate('CONCATENATE("a","b","c")'), 'abc');
});

/* ------------------------------------------------------------------ */
/* Lookup and reference                                                */
/* ------------------------------------------------------------------ */

test('HLOOKUP finds a column by its first row', () => {
  const rows = [
    ['a', 'b', 'c'],
    [1, 2, 3],
  ];
  assert.equal(evaluate('HLOOKUP("b",A1:C2,2,0)', rows), 2);
  const result = evaluate('HLOOKUP("zzz",A1:C2,2,0)', rows);
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NA);
});

test('CHOOSE picks by one-based index', () => {
  assert.equal(evaluate('CHOOSE(2,"a","b","c")'), 'b');
});

test('ROW, COLUMN, ROWS and COLUMNS read reference geometry', () => {
  const rows = [[1, 2], [3, 4]];
  assert.equal(evaluate('ROW(A1:B2)', rows), 1);
  assert.equal(evaluate('COLUMN(A1:B2)', rows), 1);
  assert.equal(evaluate('ROWS(A1:B2)', rows), 2);
  assert.equal(evaluate('COLUMNS(A1:B2)', rows), 2);
});

/* ------------------------------------------------------------------ */
/* Date and time                                                       */
/* ------------------------------------------------------------------ */

test('DATE, TIME, HOUR, MINUTE and SECOND build and read a timestamp', () => {
  assert.equal(evaluate('YEAR(DATE(2024,2,29))'), 2024);
  assert.equal(evaluate('DAY(DATE(2024,2,29))'), 29);
  assert.equal(evaluate('HOUR(TIME(13,30,15))'), 13);
  assert.equal(evaluate('MINUTE(TIME(13,30,15))'), 30);
  assert.equal(evaluate('SECOND(TIME(13,30,15))'), 15);
});

test('EOMONTH and EDATE clamp to the month length', () => {
  assert.equal(evaluate('DAY(EOMONTH(DATE(2024,2,15),0))'), 29);
  assert.equal(evaluate('DAY(EDATE(DATE(2024,1,31),1))'), 29);
  assert.equal(evaluate('MONTH(EDATE(DATE(2024,1,31),1))'), 2);
});

test('WEEKDAY honours its numbering type', () => {
  // 2024-06-15 is a Saturday.
  assert.equal(evaluate('WEEKDAY(DATE(2024,6,15))'), 7);
  assert.equal(evaluate('WEEKDAY(DATE(2024,6,15),2)'), 6);
  assert.equal(evaluate('WEEKDAY(DATE(2024,6,15),3)'), 5);
});

test('WEEKNUM returns 1 for 1 January and supports ISO weeks', () => {
  assert.equal(evaluate('WEEKNUM(DATE(2024,1,1))'), 1);
  assert.equal(evaluate('WEEKNUM(DATE(2024,1,1),21)'), 1);
  assert.equal(evaluate('WEEKNUM(DATE(2024,12,30),21)'), 1);
});

test('NETWORKDAYS counts Monday to Friday inclusive', () => {
  assert.equal(evaluate('NETWORKDAYS(DATE(2024,6,10),DATE(2024,6,14))'), 5);
  assert.equal(evaluate('NETWORKDAYS(DATE(2024,6,15),DATE(2024,6,16))'), 0);
});

test('WORKDAY advances past the weekend', () => {
  const result = evaluate('WORKDAY(DATE(2024,6,14),1)');
  assert.equal(result.getUTCDay(), 1);
  assert.equal(result.getUTCDate(), 17);
});

test('NOW reflects the supplied clock', () => {
  const result = evaluate('NOW()', [], { now: new Date('2024-06-15T08:30:00Z') });
  assert.equal(result.toISOString(), '2024-06-15T08:30:00.000Z');
});

/* ------------------------------------------------------------------ */
/* Financial                                                           */
/* ------------------------------------------------------------------ */

test('PMT matches the standard annuity formula', () => {
  // 10,000 at 5% nominal over 60 monthly payments.
  closeTo(evaluate('PMT(0.05/12,60,10000)'), -188.7124, 1e-4);
});

test('PMT, PV, FV and NPER round-trip', () => {
  const payment = evaluate('PMT(0.05/12,60,10000)');
  closeTo(evaluate(`PV(0.05/12,60,${payment})`), 10000, 1e-6);
  closeTo(evaluate(`FV(0.05/12,60,${payment},10000)`), 0, 1e-6);
  closeTo(evaluate(`NPER(0.05/12,${payment},10000)`), 60, 1e-6);
});

test('RATE recovers the interest rate', () => {
  const payment = evaluate('PMT(0.05/12,60,10000)');
  closeTo(evaluate(`RATE(60,${payment},10000)`), 0.05 / 12, 1e-9);
});

test('a zero rate falls back to simple division', () => {
  assert.equal(evaluate('PMT(0,12,1200)'), -100);
  assert.equal(evaluate('PV(0,12,-100)'), 1200);
  assert.equal(evaluate('NPER(0,-100,1200)'), 12);
});

/* ------------------------------------------------------------------ */
/* Dynamic arrays                                                      */
/* ------------------------------------------------------------------ */

test('UNIQUE keeps first occurrences in order', () => {
  assert.deepEqual(evaluate('UNIQUE(A1:A5)', [['a'], ['b'], ['a'], ['c'], ['b']]), ['a', 'b', 'c']);
});

test('SEQUENCE builds a numeric series', () => {
  assert.deepEqual(evaluate('SEQUENCE(4)'), [1, 2, 3, 4]);
  assert.deepEqual(evaluate('SEQUENCE(3,1,5,-2)'), [5, 3, 1]);
});

test('FILTER keeps rows whose flag is true', () => {
  const rows = [
    ['a', true],
    ['b', false],
    ['c', true],
  ];
  assert.deepEqual(evaluate('FILTER(A1:A3,B1:B3)', rows), ['a', 'c']);
});

test('FILTER with no matches returns the fallback', () => {
  const rows = [['a', false]];
  assert.equal(evaluate('FILTER(A1:A1,B1:B1,"none")', rows), 'none');
});

test('SORT orders values ascending and descending', () => {
  const rows = [[3], [1], [2]];
  assert.deepEqual(evaluate('SORT(A1:A3)', rows), [1, 2, 3]);
  assert.deepEqual(evaluate('SORT(A1:A3,1,-1)', rows), [3, 2, 1]);
});

test('SORTBY orders by a parallel key', () => {
  const rows = [
    ['b', 2],
    ['a', 1],
    ['c', 3],
  ];
  assert.deepEqual(evaluate('SORTBY(A1:A3,B1:B3,1)', rows), ['a', 'b', 'c']);
  assert.deepEqual(evaluate('SORTBY(A1:A3,B1:B3,-1)', rows), ['c', 'b', 'a']);
});

/* ------------------------------------------------------------------ */
/* Errors must never be fabricated as numbers                          */
/* ------------------------------------------------------------------ */

test('an unknown function is #NAME?', () => {
  const result = evaluate('NOPE(1)');
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NAME);
});

test('wrong argument counts are rejected', () => {
  for (const formula of ['ABS()', 'ABS(1,2)', 'POWER(2)', 'MEDIAN()']) {
    const result = evaluate(formula);
    assert.ok(isFormulaError(result), `${formula} should fail`);
  }
});
