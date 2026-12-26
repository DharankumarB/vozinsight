import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ERROR_CODES,
  SUPPORTED_FUNCTIONS,
  columnIndexToLetter,
  columnLetterToIndex,
  evaluateFormula,
  extractReferences,
  isFormulaError,
  matchCriteria,
  parseFormula,
  tokenizeFormula,
} from '../src/services/formulaEngine.js';

/** Builds a getCell callback from a 2-D array of literals. */
function sheet(rows) {
  return (row, col) => {
    const value = rows[row]?.[col];
    return value === undefined ? '' : value;
  };
}

function evaluate(formula, rows = []) {
  return evaluateFormula(formula, { getCell: sheet(rows) });
}

function evaluateWith(formula, getCell, today = new Date('2024-06-15T00:00:00Z')) {
  return evaluateFormula(formula, { getCell, today });
}

/* ------------------------------------------------------------------ */
/* Tokeniser and parser                                                */
/* ------------------------------------------------------------------ */

test('tokenises numbers, strings, booleans, cells, ranges and operators', () => {
  const tokens = tokenizeFormula('A1+$B$2-SUM(1,2)<>3.5e2');
  assert.deepEqual(tokens.map((token) => token.type), [
    'cell', 'operator', 'cell', 'operator', 'ident', 'lparen',
    'number', 'comma', 'number', 'rparen', 'operator', 'number',
  ]);
  assert.equal(tokens[0].row, 0);
  assert.equal(tokens[0].col, 0);
  assert.equal(tokens[2].row, 1);
  assert.equal(tokens[2].col, 1);
});

test('treats a letter-digit name followed by a paren as a function, not a cell', () => {
  const tokens = tokenizeFormula('LOG10(100)');
  assert.equal(tokens[0].type, 'ident');
  assert.equal(tokens[0].value, 'LOG10');
});

test('converts between column letters and indexes', () => {
  assert.equal(columnLetterToIndex('A'), 0);
  assert.equal(columnLetterToIndex('Z'), 25);
  assert.equal(columnLetterToIndex('AA'), 26);
  assert.equal(columnLetterToIndex('AB'), 27);
  assert.equal(columnIndexToLetter(0), 'A');
  assert.equal(columnIndexToLetter(26), 'AA');
  assert.equal(columnIndexToLetter(701), 'ZZ');
});

test('parses with correct operator precedence', () => {
  // 2 + 3 * 4 = 14, not 20
  assert.equal(evaluate('=2+3*4'), 14);
  // (2 + 3) * 4 = 20
  assert.equal(evaluate('=(2+3)*4'), 20);
  // exponentiation binds tighter than multiplication
  assert.equal(evaluate('=2*3^2'), 18);
  // unary minus
  assert.equal(evaluate('=-2^2'), -4);
  // percent postfix
  assert.equal(evaluate('=50%'), 0.5);
});

test('handles string escapes, concatenation and comparisons', () => {
  assert.equal(evaluate('="a""b"'), 'a"b');
  assert.equal(evaluate('="x"&"y"'), 'xy');
  assert.equal(evaluate('="5"&5'), '55');
  assert.equal(evaluate('=1=1'), true);
  assert.equal(evaluate('=1<>2'), true);
  assert.equal(evaluate('="a"<"b"'), true);
});

test('rejects malformed formulas with a value error', () => {
  for (const formula of ['=', '=1+', '=(1', '=1)', '=A1:', '=1 2', '=SUM(1,2']) {
    const result = evaluate(formula);
    assert.ok(isFormulaError(result), `${formula} should be an error, got ${result}`);
  }
});

/* ------------------------------------------------------------------ */
/* Cell references and ranges                                          */
/* ------------------------------------------------------------------ */

test('reads cell references relative to the sheet', () => {
  const rows = [['Asha', 120000], ['Ravi', 95000]];
  assert.equal(evaluate('=A1', rows), 'Asha');
  assert.equal(evaluate('=B2', rows), 95000);
  assert.equal(evaluate('=B1-B2', rows), 25000);
  assert.equal(evaluate('=Z99', rows), '');
});

test('reads rectangular ranges in row-major order', () => {
  const rows = [[1, 2], [3, 4]];
  const getCell = sheet(rows);
  const result = evaluateFormula('=SUM(A1:B2)', { getCell });
  assert.equal(result, 10);
});

test('rejects ranges larger than the configured maximum', () => {
  const result = evaluateFormula('=SUM(A1:ZZ1000000)', { getCell: sheet([]) });
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.NUM);
});

/* ------------------------------------------------------------------ */
/* Aggregate functions                                                 */
/* ------------------------------------------------------------------ */

test('SUM, AVERAGE, MIN, MAX, COUNT and COUNTA ignore text and blanks', () => {
  const rows = [[10, 'ten', null, 20, true]];
  const getCell = sheet(rows);
  assert.equal(evaluateFormula('=SUM(A1:E1)', { getCell }), 30);
  assert.equal(evaluateFormula('=AVERAGE(A1:E1)', { getCell }), 15);
  assert.equal(evaluateFormula('=MIN(A1:E1)', { getCell }), 10);
  assert.equal(evaluateFormula('=MAX(A1:E1)', { getCell }), 20);
  assert.equal(evaluateFormula('=COUNT(A1:E1)', { getCell }), 2);
  assert.equal(evaluateFormula('=COUNTA(A1:E1)', { getCell }), 4);
});

test('AVERAGE of no numbers returns #DIV/0!', () => {
  const result = evaluateFormula('=AVERAGE(A1:A3)', { getCell: sheet([['x'], ['y'], ['z']]) });
  assert.equal(result.code, ERROR_CODES.DIV_ZERO);
});

test('MIN and MAX of an empty range return zero', () => {
  const getCell = sheet([['x']]);
  assert.equal(evaluateFormula('=MIN(A1:A1)', { getCell }), 0);
  assert.equal(evaluateFormula('=MAX(A1:A1)', { getCell }), 0);
});

/* ------------------------------------------------------------------ */
/* Conditional aggregation                                             */
/* ------------------------------------------------------------------ */

test('COUNTIF, SUMIF, COUNTIFS and SUMIFS apply criteria', () => {
  const rows = [
    ['Asha', 'Gold', 120000],
    ['Ravi', 'Silver', 95000],
    ['Meera', 'Gold', 150000],
    ['Arun', 'Silver', 0],
  ];
  const getCell = sheet(rows);
  assert.equal(evaluateFormula('=COUNTIF(B1:B4,"Gold")', { getCell }), 2);
  assert.equal(evaluateFormula('=SUMIF(B1:B4,"Gold",C1:C4)', { getCell }), 270000);
  assert.equal(evaluateFormula('=COUNTIF(C1:C4,">100000")', { getCell }), 2);
  assert.equal(evaluateFormula('=SUMIFS(C1:C4,B1:B4,"Silver",C1:C4,">0")', { getCell }), 95000);
  assert.equal(evaluateFormula('=COUNTIFS(B1:B4,"Silver",C1:C4,">0")', { getCell }), 1);
});

test('criteria support comparison operators, wildcards and blanks', () => {
  assert.equal(matchCriteria(5, '>3'), true);
  assert.equal(matchCriteria(5, '<>5'), false);
  assert.equal(matchCriteria('apple', '*pp*'), true);
  assert.equal(matchCriteria('apple', 'a?ple'), true);
  assert.equal(matchCriteria('', ''), true);
  assert.equal(matchCriteria('x', ''), false);
  assert.equal(matchCriteria('Gold', 'gold'), true);
});

test('conditional aggregation rejects mismatched range sizes', () => {
  const rows = [[1], [2], [3]];
  const getCell = sheet(rows);
  const result = evaluateFormula('=SUMIF(A1:A2,"x",A1:A3)', { getCell });
  assert.ok(isFormulaError(result));
  assert.equal(result.code, ERROR_CODES.VALUE);
});

/* ------------------------------------------------------------------ */
/* Logical functions                                                   */
/* ------------------------------------------------------------------ */

test('IF, AND, OR and NOT behave like spreadsheet logic', () => {
  const rows = [[5]];
  const getCell = sheet(rows);
  assert.equal(evaluateFormula('=IF(A1>3,"big","small")', { getCell }), 'big');
  assert.equal(evaluateFormula('=IF(A1>10,"big","small")', { getCell }), 'small');
  assert.equal(evaluateFormula('=IF(A1>3,1)', { getCell }), 1);
  assert.equal(evaluateFormula('=AND(1,1,1)', { getCell }), true);
  assert.equal(evaluateFormula('=AND(1,0)', { getCell }), false);
  assert.equal(evaluateFormula('=OR(0,0,1)', { getCell }), true);
  assert.equal(evaluateFormula('=OR(0,0)', { getCell }), false);
  assert.equal(evaluateFormula('=NOT(1=1)', { getCell }), false);
});

test('IFERROR substitutes a fallback for any error', () => {
  const getCell = sheet([['x']]);
  assert.equal(evaluateFormula('=IFERROR(1/0,"safe")', { getCell }), 'safe');
  assert.equal(evaluateFormula('=IFERROR(A1+1,0)', { getCell }), 0);
  assert.equal(evaluateFormula('=IFERROR(1+1,"safe")', { getCell }), 2);
});

/* ------------------------------------------------------------------ */
/* Text functions                                                      */
/* ------------------------------------------------------------------ */

test('LEFT, RIGHT, MID, LEN, TRIM and CONCAT work on text', () => {
  const padded = sheet([['  Hello World  ']]);
  assert.equal(evaluateFormula('=LEN(A1)', { getCell: padded }), 15);
  assert.equal(evaluateFormula('=TRIM(A1)', { getCell: padded }), 'Hello World');
  assert.equal(evaluateFormula('=LEFT(A1,5)', { getCell: padded }), '  Hel');
  // The two trailing spaces are real characters, so RIGHT sees them.
  assert.equal(evaluateFormula('=RIGHT(A1,2)', { getCell: padded }), '  ');

  const plain = sheet([['Hello World']]);
  assert.equal(evaluateFormula('=RIGHT(A1,5)', { getCell: plain }), 'World');
  assert.equal(evaluateFormula('=MID(A1,7,5)', { getCell: plain }), 'World');
  assert.equal(evaluateFormula('=CONCAT("a","b",1)', { getCell: plain }), 'ab1');
});

test('text functions reject invalid arguments', () => {
  assert.equal(evaluate('=LEFT("abc",-1)').code, ERROR_CODES.VALUE);
  assert.equal(evaluate('=MID("abc",0,2)').code, ERROR_CODES.VALUE);
  assert.equal(evaluate('=LEN()').code, ERROR_CODES.VALUE);
});

/* ------------------------------------------------------------------ */
/* Lookup functions                                                    */
/* ------------------------------------------------------------------ */

test('VLOOKUP finds exact matches and reports misses', () => {
  const rows = [
    ['P-1001', 'Asha', 120000],
    ['P-1002', 'Ravi', 95000],
    ['P-1003', 'Meera', 150000],
  ];
  const getCell = sheet(rows);
  assert.equal(evaluateFormula('=VLOOKUP("P-1002",A1:C3,2)', { getCell }), 'Ravi');
  assert.equal(evaluateFormula('=VLOOKUP("P-1002",A1:C3,3)', { getCell }), 95000);
  assert.equal(evaluateFormula('=VLOOKUP("p-1002",A1:C3,2)', { getCell }), 'Ravi');
  const missing = evaluateFormula('=VLOOKUP("P-9999",A1:C3,2)', { getCell });
  assert.equal(missing.code, ERROR_CODES.NA);
});

test('VLOOKUP rejects an out-of-range column index', () => {
  const getCell = sheet([['a', 1]]);
  const result = evaluateFormula('=VLOOKUP("a",A1:B1,5)', { getCell });
  assert.equal(result.code, ERROR_CODES.REF);
});

test('XLOOKUP returns from a parallel range and honours the fallback', () => {
  const rows = [
    ['P-1001', 'Asha'],
    ['P-1002', 'Ravi'],
  ];
  const getCell = sheet(rows);
  assert.equal(evaluateFormula('=XLOOKUP("P-1002",A1:A2,B1:B2)', { getCell }), 'Ravi');
  assert.equal(
    evaluateFormula('=XLOOKUP("P-9999",A1:A2,B1:B2,"not found")', { getCell }),
    'not found',
  );
  assert.equal(evaluateFormula('=XLOOKUP("P-9999",A1:A2,B1:B2)', { getCell }).code, ERROR_CODES.NA);
});

test('INDEX and MATCH address cells and positions', () => {
  const rows = [
    ['Asha', 120000],
    ['Ravi', 95000],
    ['Meera', 150000],
  ];
  const getCell = sheet(rows);
  assert.equal(evaluateFormula('=INDEX(A1:B3,2,2)', { getCell }), 95000);
  assert.equal(evaluateFormula('=MATCH("Meera",A1:A3,0)', { getCell }), 3);
  assert.equal(evaluateFormula('=INDEX(A1:B3,99,1)', { getCell }).code, ERROR_CODES.REF);
  assert.equal(evaluateFormula('=MATCH("nobody",A1:A3,0)', { getCell }).code, ERROR_CODES.NA);
});

/* ------------------------------------------------------------------ */
/* Date functions                                                      */
/* ------------------------------------------------------------------ */

test('TODAY, YEAR, MONTH and DAY read the evaluation date', () => {
  const today = new Date('2024-06-15T00:00:00Z');
  assert.equal(evaluateWith('=TODAY()', sheet([]), today).toISOString().slice(0, 10), '2024-06-15');
  assert.equal(evaluateWith('=YEAR("2024-03-04")', sheet([]), today), 2024);
  assert.equal(evaluateWith('=MONTH("2024-03-04")', sheet([]), today), 3);
  assert.equal(evaluateWith('=DAY("2024-03-04")', sheet([]), today), 4);
  assert.equal(evaluateWith('=YEAR(45355)', sheet([]), today), 2024);
});

test('ROUND rounds half away from zero', () => {
  assert.equal(evaluate('=ROUND(2.5)'), 3);
  assert.equal(evaluate('=ROUND(-2.5)'), -3);
  assert.equal(evaluate('=ROUND(3.14159,2)'), 3.14);
  assert.equal(evaluate('=ROUND(1234.5678,-2)'), 1200);
});

test('DATEDIF computes whole days, months and years', () => {
  const getCell = sheet([]);
  assert.equal(evaluateWith('=DATEDIF("2024-01-01","2024-01-31","D")', getCell), 30);
  assert.equal(evaluateWith('=DATEDIF("2024-01-01","2024-07-01","M")', getCell), 6);
  assert.equal(evaluateWith('=DATEDIF("2020-03-15","2024-03-14","Y")', getCell), 3);
  assert.equal(evaluateWith('=DATEDIF("2024-01-31","2024-02-29","MD")', getCell), 29);
  assert.equal(evaluateWith('=DATEDIF("2024-01-31","2024-02-29","YM")', getCell), 0);
  assert.equal(
    evaluateWith('=DATEDIF("2024-02-01","2024-01-01","D")', getCell).code,
    ERROR_CODES.NUM,
  );
  assert.equal(
    evaluateWith('=DATEDIF("2024-01-01","2024-02-01","Q")', getCell).code,
    ERROR_CODES.NUM,
  );
});

/* ------------------------------------------------------------------ */
/* Error handling                                                      */
/* ------------------------------------------------------------------ */

test('produces spreadsheet error values instead of throwing', () => {
  assert.equal(evaluate('=1/0').code, ERROR_CODES.DIV_ZERO);
  assert.equal(evaluate('="a"+1').code, ERROR_CODES.VALUE);
  assert.equal(evaluate('=NOPE(1)').code, ERROR_CODES.NAME);
  assert.equal(evaluate('=1/0+1').code, ERROR_CODES.DIV_ZERO);
  assert.equal(evaluate('=SUM(1/0,2)').code, ERROR_CODES.DIV_ZERO);
  assert.equal(evaluate('').code, ERROR_CODES.VALUE);
});

test('never executes arbitrary code', () => {
  for (const formula of [
    '=require("fs")',
    '=process.exit(1)',
    '=globalThis.x=1',
    '=this.constructor',
    '=eval("1+1")',
  ]) {
    const result = evaluate(formula);
    assert.ok(isFormulaError(result), `${formula} must not evaluate, got ${result}`);
    assert.equal(result.code, ERROR_CODES.NAME);
  }
});

test('exposes a stable list of supported functions', () => {
  for (const name of [
    'SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'COUNTIF', 'COUNTIFS',
    'SUMIF', 'SUMIFS', 'IF', 'AND', 'OR', 'NOT', 'IFERROR', 'LEFT', 'RIGHT',
    'MID', 'LEN', 'TRIM', 'CONCAT', 'VLOOKUP', 'XLOOKUP', 'INDEX', 'MATCH',
    'TODAY', 'YEAR', 'MONTH', 'DAY', 'ROUND', 'DATEDIF',
  ]) {
    assert.ok(SUPPORTED_FUNCTIONS.includes(name), `${name} should be supported`);
  }
});

/* ------------------------------------------------------------------ */
/* Dependency tracking and recalculation                               */
/* ------------------------------------------------------------------ */

test('extracts referenced cells and ranges for dependency tracking', () => {
  const ast = parseFormula('=A1+SUM(B1:C2)*D5');
  const { cells, ranges } = extractReferences(ast);
  assert.deepEqual(ranges, [{ top: 0, bottom: 1, left: 1, right: 2 }]);
  assert.ok(cells.includes('0,0'));
  assert.ok(cells.includes('1,2'));
  assert.ok(cells.includes('4,3'));
  assert.equal(cells.length, 6);
});

test('calculateWorkbook evaluates in dependency order', async () => {
  const { calculateWorkbook } = await import('../src/services/formulaEngine.js');
  const cells = new Map([
    ['0,0', { value: 10 }],
    ['0,1', { value: 20 }],
    ['0,2', { formula: '=A1+B1' }],
    ['0,3', { formula: '=C1*2' }],
  ]);
  const { values, errors } = calculateWorkbook({ cells });
  assert.equal(values.get('0,2'), 30);
  assert.equal(values.get('0,3'), 60);
  assert.equal(errors.size, 0);
});

test('calculateWorkbook detects circular references', async () => {
  const { calculateWorkbook } = await import('../src/services/formulaEngine.js');
  const cells = new Map([
    ['0,0', { formula: '=B1' }],
    ['0,1', { formula: '=A1' }],
    ['0,2', { formula: '=C1+1' }],
  ]);
  const { errors } = calculateWorkbook({ cells });
  assert.equal(errors.get('0,0'), ERROR_CODES.CIRC);
  assert.equal(errors.get('0,1'), ERROR_CODES.CIRC);
  assert.equal(errors.get('0,2'), ERROR_CODES.CIRC);
});

test('calculateWorkbook reports parse errors per cell', async () => {
  const { calculateWorkbook } = await import('../src/services/formulaEngine.js');
  const cells = new Map([
    ['0,0', { formula: '=1+' }],
    ['0,1', { formula: '=1+1' }],
  ]);
  const { values, errors } = calculateWorkbook({ cells });
  assert.equal(errors.get('0,0'), ERROR_CODES.VALUE);
  assert.equal(values.get('0,1'), 2);
});

test('resolves absolute references and mixed ranges', () => {
  const rows = [['base', 100], ['rate', 0.2]];
  const getCell = sheet(rows);
  assert.equal(evaluateFormula('=$B$1*$B$2', { getCell }), 20);
  assert.equal(evaluateFormula('=B$1', { getCell }), 100);
  assert.equal(evaluateFormula('=$A1', { getCell }), 'base');
});

test('IF does not evaluate the branch it does not take', () => {
  const getCell = sheet([]);
  // The untaken branch divides by zero; lazy evaluation must skip it.
  assert.equal(evaluateFormula('=IF(FALSE,1/0,"skipped")', { getCell }), 'skipped');
  assert.equal(evaluateFormula('=IF(TRUE,1/0,"skipped")').code, ERROR_CODES.DIV_ZERO);
  assert.equal(evaluateFormula('=IFERROR(1/0,"safe")', { getCell }), 'safe');
});

test('AND, OR and SUMIFS accept a variable number of arguments', () => {
  const getCell = sheet([['a'], ['a'], ['b']]);
  assert.equal(evaluateFormula('=AND(1,1,1,1,1)', { getCell }), true);
  assert.equal(evaluateFormula('=OR(0,0,0,1)', { getCell }), true);
  assert.equal(
    evaluateFormula('=SUMIFS(A1:A3,A1:A3,"a",A1:A3,"<>b")', { getCell }),
    0,
  );
});
