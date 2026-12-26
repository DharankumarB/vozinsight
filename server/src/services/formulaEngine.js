/**
 * Safe spreadsheet formula engine.
 *
 * Formulas are tokenised, parsed into an AST and evaluated by an explicit
 * interpreter. `eval`, `Function` and any other dynamic code execution are
 * never used, so a formula can only ever call functions registered here.
 *
 * Supported syntax:
 *   numbers, strings, TRUE/FALSE, cell refs (A1, $A$1), ranges (A1:B3),
 *   + - * / ^ % &, comparisons (= <> < > <= >=), parentheses,
 *   unary minus, and function calls.
 */

import { excelSerialToUtcDate, parseDateValue } from '../utils/date.js';

const MAX_FORMULA_LENGTH = 8192;
const MAX_PARSE_DEPTH = 64;
const MAX_RANGE_CELLS = 100000;
const MAX_FUNCTION_ARGS = 255;

export class FormulaError extends Error {
  constructor(code, detail = '') {
    super(detail || code);
    this.name = 'FormulaError';
    this.code = code;
    this.detail = detail;
  }

  toString() {
    return this.code;
  }
}

export const ERROR_CODES = Object.freeze({
  DIV_ZERO: '#DIV/0!',
  VALUE: '#VALUE!',
  REF: '#REF!',
  NAME: '#NAME?',
  NUM: '#NUM!',
  NA: '#N/A',
  CIRC: '#CIRC!',
});

export function isFormulaError(value) {
  return value instanceof FormulaError;
}

function fail(code, detail = '') {
  return new FormulaError(code, detail);
}

/* ------------------------------------------------------------------ */
/* Tokeniser                                                           */
/* ------------------------------------------------------------------ */

const NUMBER_RE = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/;
const STRING_RE = /^"(?:[^"]|"")*"/;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_.]*/;
const CELL_SHAPE_RE = /^\$?([A-Za-z]{1,3})\$?(\d+)$/;
const CELL_TOKEN_RE = /^\$?[A-Za-z]{1,3}\$?\d+/;
const OPERATOR_RE = /^(?:<=|>=|<>|[+\-*/^&=<>%])/;

export function tokenizeFormula(source) {
  // Formulas are entered with a leading "=" in every spreadsheet UI.
  const text = String(source ?? '').trim().replace(/^=/, '').trim();
  if (!text) throw fail(ERROR_CODES.VALUE, 'Empty formula.');
  if (text.length > MAX_FORMULA_LENGTH) throw fail(ERROR_CODES.VALUE, 'Formula is too long.');

  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);

    if (/^\s+/.test(rest)) {
      index += rest.match(/^\s+/)[0].length;
      continue;
    }

    let match = rest.match(NUMBER_RE);
    if (match) {
      tokens.push({ type: 'number', value: Number(match[0]) });
      index += match[0].length;
      continue;
    }

    match = rest.match(STRING_RE);
    if (match) {
      tokens.push({ type: 'string', value: match[0].slice(1, -1).replace(/""/g, '"') });
      index += match[0].length;
      continue;
    }

    // Cell references may be absolute ($B$2), which the plain identifier
    // pattern cannot match. A name that looks like a cell but is followed by
    // "(" is a function call (LOG10, SUM, ...).
    match = rest.match(CELL_TOKEN_RE);
    if (match) {
      const word = match[0];
      const after = text.slice(index + word.length);
      if (/^\s*\(/.test(after)) {
        tokens.push({ type: 'ident', value: word });
      } else {
        const shape = CELL_SHAPE_RE.exec(word);
        tokens.push({
          type: 'cell',
          row: Number(shape[2]) - 1,
          col: columnLetterToIndex(shape[1]),
        });
      }
      index += word.length;
      continue;
    }

    match = rest.match(IDENT_RE);
    if (match) {
      tokens.push({ type: 'ident', value: match[0] });
      index += match[0].length;
      continue;
    }

    match = rest.match(OPERATOR_RE);
    if (match) {
      tokens.push({ type: 'operator', value: match[0] });
      index += match[0].length;
      continue;
    }

    const char = rest[0];
    if (char === '(') { tokens.push({ type: 'lparen' }); index += 1; continue; }
    if (char === ')') { tokens.push({ type: 'rparen' }); index += 1; continue; }
    if (char === ',') { tokens.push({ type: 'comma' }); index += 1; continue; }
    if (char === ':') { tokens.push({ type: 'colon' }); index += 1; continue; }

    throw fail(ERROR_CODES.VALUE, `Unexpected character "${char}".`);
  }

  return tokens;
}

export function columnLetterToIndex(letters) {
  let index = 0;
  for (const char of String(letters).toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index - 1;
}

export function columnIndexToLetter(index) {
  let value = Number(index) + 1;
  let letters = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

/* ------------------------------------------------------------------ */
/* Parser (recursive descent, precedence climbing)                     */
/* ------------------------------------------------------------------ */

export function parseFormula(source) {
  const tokens = tokenizeFormula(source);
  let position = 0;
  let depth = 0;

  const peek = () => tokens[position];
  const next = () => tokens[position++];

  function enter() {
    depth += 1;
    if (depth > MAX_PARSE_DEPTH) throw fail(ERROR_CODES.VALUE, 'Formula is nested too deeply.');
  }

  function leave() {
    depth -= 1;
  }

  function parseExpression() {
    return parseComparison();
  }

  function parseComparison() {
    let left = parseConcat();
    for (;;) {
      const token = peek();
      if (token?.type !== 'operator') break;
      if (!['=', '<>', '<', '>', '<=', '>='].includes(token.value)) break;
      next();
      left = { type: 'binary', op: token.value, left, right: parseConcat() };
    }
    return left;
  }

  function parseConcat() {
    let left = parseAdditive();
    while (peek()?.type === 'operator' && peek().value === '&') {
      next();
      left = { type: 'binary', op: '&', left, right: parseAdditive() };
    }
    return left;
  }

  function parseAdditive() {
    let left = parseMultiplicative();
    while (peek()?.type === 'operator' && ['+', '-'].includes(peek().value)) {
      const op = next().value;
      left = { type: 'binary', op, left, right: parseMultiplicative() };
    }
    return left;
  }

  function parseMultiplicative() {
    let left = parseUnary();
    while (peek()?.type === 'operator' && ['*', '/'].includes(peek().value)) {
      const op = next().value;
      left = { type: 'binary', op, left, right: parseUnary() };
    }
    return left;
  }

  function parseUnary() {
    const token = peek();
    if (token?.type === 'operator' && ['-', '+'].includes(token.value)) {
      next();
      return { type: 'unary', op: token.value, operand: parseUnary() };
    }
    return parsePower();
  }

  function parsePower() {
    const base = parsePostfix();
    if (peek()?.type === 'operator' && peek().value === '^') {
      next();
      return { type: 'binary', op: '^', left: base, right: parseUnary() };
    }
    return base;
  }

  function parsePostfix() {
    let node = parsePrimary();
    while (peek()?.type === 'operator' && peek().value === '%') {
      next();
      node = { type: 'percent', operand: node };
    }
    return node;
  }

  function parsePrimary() {
    enter();
    try {
      const token = next();
      if (!token) throw fail(ERROR_CODES.VALUE, 'Unexpected end of formula.');

      if (token.type === 'number') return { type: 'number', value: token.value };
      if (token.type === 'string') return { type: 'string', value: token.value };

      if (token.type === 'lparen') {
        const inner = parseExpression();
        if (peek()?.type !== 'rparen') throw fail(ERROR_CODES.VALUE, 'Missing closing parenthesis.');
        next();
        return inner;
      }

      if (token.type === 'cell') {
        if (peek()?.type === 'colon') {
          next();
          const end = next();
          if (end?.type !== 'cell') throw fail(ERROR_CODES.REF, 'Range end must be a cell reference.');
          return {
            type: 'range',
            start: { row: token.row, col: token.col },
            end: { row: end.row, col: end.col },
          };
        }
        return { type: 'cell', row: token.row, col: token.col };
      }

      if (token.type === 'ident') {
        const upper = token.value.toUpperCase();
        if (upper === 'TRUE') return { type: 'boolean', value: true };
        if (upper === 'FALSE') return { type: 'boolean', value: false };

        if (peek()?.type !== 'lparen') {
          throw fail(ERROR_CODES.NAME, `Unknown name "${token.value}".`);
        }
        next();
        const args = [];
        if (peek()?.type !== 'rparen') {
          args.push(parseExpression());
          while (peek()?.type === 'comma') {
            next();
            args.push(parseExpression());
          }
        }
        if (peek()?.type !== 'rparen') throw fail(ERROR_CODES.VALUE, 'Missing closing parenthesis.');
        next();
        if (args.length > MAX_FUNCTION_ARGS) throw fail(ERROR_CODES.VALUE, 'Too many arguments.');
        return { type: 'call', name: upper, args };
      }

      throw fail(ERROR_CODES.VALUE, `Unexpected token "${token.value ?? token.type}".`);
    } finally {
      leave();
    }
  }

  const ast = parseExpression();
  if (position < tokens.length) {
    throw fail(ERROR_CODES.VALUE, 'Unexpected trailing tokens in formula.');
  }
  return ast;
}

/* ------------------------------------------------------------------ */
/* Reference extraction (dependency tracking)                          */
/* ------------------------------------------------------------------ */

export function extractReferences(ast, { maxCells = MAX_RANGE_CELLS } = {}) {
  const cells = new Set();
  const ranges = [];
  const seen = new Set();

  const visit = (node) => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (node.type === 'cell') {
      cells.add(`${node.row},${node.col}`);
    } else if (node.type === 'range') {
      const top = Math.min(node.start.row, node.end.row);
      const bottom = Math.max(node.start.row, node.end.row);
      const left = Math.min(node.start.col, node.end.col);
      const right = Math.max(node.start.col, node.end.col);
      const size = (bottom - top + 1) * (right - left + 1);
      if (size > maxCells) throw fail(ERROR_CODES.NUM, 'Range is too large.');
      ranges.push({ top, bottom, left, right });
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) {
          cells.add(`${row},${col}`);
        }
      }
    } else if (node.type === 'binary') {
      visit(node.left);
      visit(node.right);
    } else if (node.type === 'unary' || node.type === 'percent') {
      visit(node.operand);
    } else if (node.type === 'call') {
      for (const arg of node.args) visit(arg);
    }
  };

  visit(ast);
  return { cells: [...cells], ranges };
}

/* ------------------------------------------------------------------ */
/* Copy/paste reference adjustment                                     */
/* ------------------------------------------------------------------ */

const CELL_REF_TOKEN_RE = /^\$?([A-Za-z]{1,3})\$?(\d+)/;

function isIdentifierChar(char) {
  return char !== undefined && /[A-Za-z0-9_.]/.test(char);
}

/**
 * Shifts one cell reference token by a row/column delta, honouring the `$`
 * anchors exactly as a spreadsheet does when a formula is copied.
 *
 * Absolute parts (`$A$1`) never move; relative parts (`A1`) always move; mixed
 * parts (`$A1`, `A$1`) move on one axis only. A shift that would leave the sheet
 * yields `#REF!`, matching spreadsheet behaviour.
 */
export function shiftCellReference(token, { rowDelta = 0, colDelta = 0 } = {}) {
  const match = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(String(token));
  if (!match) return token;
  const [, colAnchor, letters, rowAnchor, digits] = match;
  const columnIndex = columnLetterToIndex(letters) + (colAnchor ? 0 : colDelta);
  const rowIndex = Number(digits) - 1 + (rowAnchor ? 0 : rowDelta);
  if (!Number.isFinite(columnIndex) || !Number.isFinite(rowIndex) || columnIndex < 0 || rowIndex < 0) {
    return '#REF!';
  }
  return `${colAnchor}${columnIndexToLetter(columnIndex)}${rowAnchor}${rowIndex + 1}`;
}

/**
 * Shifts every cell reference in a formula by a row/column delta.
 *
 * Used when a formula cell is copied or pasted to a different position, so that
 * `=SUM(A1:A3)` copied one column right becomes `=SUM(B1:B3)` while
 * `=SUM($A$1:$A$3)` stays put. String literals are copied through untouched, and
 * function names that merely look like cell references (`LOG10`) are not
 * rewritten because they are followed by `(`.
 */
export function shiftFormulaReferences(formula, { rowDelta = 0, colDelta = 0 } = {}) {
  const source = String(formula ?? '');
  if (!source) return source;
  if (!Number.isFinite(rowDelta) || !Number.isFinite(colDelta)) return source;
  if (rowDelta === 0 && colDelta === 0) return source;

  let output = '';
  let index = 0;
  while (index < source.length) {
    const char = source[index];

    // Copy string literals verbatim, including doubled quotes.
    if (char === '"') {
      let end = index + 1;
      while (end < source.length) {
        if (source[end] === '"' && source[end + 1] === '"') { end += 2; continue; }
        if (source[end] === '"') { end += 1; break; }
        end += 1;
      }
      output += source.slice(index, end);
      index = end;
      continue;
    }

    const match = source.slice(index).match(CELL_REF_TOKEN_RE);
    if (match) {
      const before = index === 0 ? '' : source[index - 1];
      const after = source[index + match[0].length] ?? '';
      const isFunctionName = /^\s*\(/.test(source.slice(index + match[0].length));
      if (!isIdentifierChar(before) && !isIdentifierChar(after) && !isFunctionName) {
        output += shiftCellReference(match[0], { rowDelta, colDelta });
        index += match[0].length;
        continue;
      }
    }

    output += char;
    index += 1;
  }
  return output;
}

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

class RangeValue {
  constructor(cells, width = 1, height = cells.length, start = null, end = null) {
    this.cells = cells;
    this.width = width;
    this.height = height;
    this.start = start;
    this.end = end;
  }
}

function isRange(value) {
  return value instanceof RangeValue;
}

function isBlank(value) {
  return value === null || value === undefined || value === '';
}

function toNumber(value) {
  if (isFormulaError(value)) return value;
  if (isBlank(value)) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : fail(ERROR_CODES.VALUE, `"${value}" is not a number.`);
  }
  return fail(ERROR_CODES.VALUE);
}

function toText(value) {
  if (isFormulaError(value)) return value;
  if (isBlank(value)) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}

function toBoolean(value) {
  if (isFormulaError(value)) return value;
  if (typeof value === 'boolean') return value;
  if (isBlank(value)) return false;
  if (typeof value === 'number') return value !== 0;
  const text = String(value).trim().toUpperCase();
  if (text === 'TRUE') return true;
  if (text === 'FALSE') return false;
  return fail(ERROR_CODES.VALUE, `"${value}" is not a boolean.`);
}

function toDate(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  if (typeof value === 'number') return excelSerialToUtcDate(value);
  if (typeof value === 'string') return parseDateValue(value, { allowSerial: false });
  return null;
}

/** Flattens arguments (including ranges) into a list of scalar values. */
function flatten(args) {
  const values = [];
  for (const arg of args) {
    if (isRange(arg)) values.push(...arg.cells);
    else values.push(arg);
  }
  return values;
}

/** Numeric values only, propagating any error found. */
function numericValues(args) {
  const numbers = [];
  for (const value of flatten(args)) {
    if (isFormulaError(value)) return value;
    if (isBlank(value)) continue;
    if (typeof value === 'number') { numbers.push(value); continue; }
    if (typeof value === 'boolean') continue;
    const parsed = Number(String(value).trim());
    if (Number.isFinite(parsed) && String(value).trim() !== '') numbers.push(parsed);
  }
  return numbers;
}

/** Mean of a numeric list (0 when empty). */
function meanOf(numbers) {
  return numbers.length === 0 ? 0 : numbers.reduce((a, b) => a + b, 0) / numbers.length;
}

/** Sample variance (n-1 denominator). */
function sampleVariance(numbers) {
  if (numbers.length < 2) return fail(ERROR_CODES.DIV_ZERO, 'STDEV/VAR need at least two numbers.');
  const mean = meanOf(numbers);
  return numbers.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (numbers.length - 1);
}

/** Population variance (n denominator). */
function populationVariance(numbers) {
  if (numbers.length === 0) return fail(ERROR_CODES.DIV_ZERO, 'STDEVP/VARP need at least one number.');
  const mean = meanOf(numbers);
  return numbers.reduce((sum, value) => sum + (value - mean) ** 2, 0) / numbers.length;
}

function sampleDeviation(numbers) {
  const variance = sampleVariance(numbers);
  return isFormulaError(variance) ? variance : Math.sqrt(variance);
}

function populationDeviation(numbers) {
  const variance = populationVariance(numbers);
  return isFormulaError(variance) ? variance : Math.sqrt(variance);
}

/**
 * Formats a value with a small, documented subset of spreadsheet number formats:
 * decimal places, thousands separators, percentages and yyyy-mm-dd style dates.
 */
function formatValue(value, format) {
  const date = toDate(value);
  if (date && /[ymd]/i.test(format)) {
    const year = date.getUTCFullYear();
    return format
      .replace(/yyyy/gi, String(year))
      .replace(/yy/gi, String(year).slice(-2))
      .replace(/mm/gi, String(date.getUTCMonth() + 1).padStart(2, '0'))
      .replace(/dd/gi, String(date.getUTCDate()).padStart(2, '0'))
      .replace(/m/gi, String(date.getUTCMonth() + 1))
      .replace(/d/gi, String(date.getUTCDate()));
  }
  const number = toNumber(value);
  if (isFormulaError(number)) return number;
  const percent = format.includes('%');
  const decimalMatch = format.match(/0?\.(0+)/);
  const decimals = decimalMatch ? decimalMatch[1].length : 0;
  const grouping = format.includes(',');
  let text = (percent ? number * 100 : number).toFixed(decimals);
  if (grouping) {
    const [whole, fraction] = text.split('.');
    text = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? `.${fraction}` : '');
  }
  return percent ? `${text}%` : text;
}

/** ISO-8601 week number. */
function isoWeekNumber(date) {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNumber = (target.getUTCDay() + 6) % 7; // Monday = 0
  target.setUTCDate(target.getUTCDate() - dayNumber + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstDayNumber = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNumber + 3);
  return 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86400000));
}

/** Collects holiday dates from a range or scalar into a Set of UTC timestamps. */
function holidaySet(value) {
  const raw = isRange(value) ? value.cells : [value];
  const set = new Set();
  for (const entry of raw) {
    const date = toDate(entry);
    if (date) set.add(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }
  return set;
}

/** Case-insensitive comparison used by lookup functions. */
function sameLookupValue(left, right) {
  if (isFormulaError(left) || isFormulaError(right)) return false;
  if (isBlank(left) && isBlank(right)) return true;
  if (typeof left === 'number' && typeof right === 'number') return left === right;
  return String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
}

function wildcardToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

/** Excel-style criteria: ">5", "<>x", ">=2024-01-01", wildcards, or a plain value. */
export function matchCriteria(value, criteria) {
  if (isFormulaError(value)) return false;
  if (isRange(criteria) || isFormulaError(criteria)) return false;

  if (typeof criteria === 'number' || typeof criteria === 'boolean') {
    return sameLookupValue(value, criteria);
  }
  if (criteria instanceof Date) {
    const date = toDate(value);
    return date !== null && date.getTime() === criteria.getTime();
  }

  const text = String(criteria ?? '').trim();
  if (text === '') return isBlank(value);

  const operatorMatch = /^(<=|>=|<>|<|>|=)(.*)$/.exec(text);
  if (operatorMatch) {
    const operator = operatorMatch[1];
    const operand = operatorMatch[2].trim();
    const numericValue = typeof value === 'number' ? value : Number(String(value).trim());
    const numericOperand = Number(operand);
    const bothNumeric = Number.isFinite(numericValue) && Number.isFinite(numericOperand)
      && String(value).trim() !== '' && operand !== '';

    if (bothNumeric) {
      switch (operator) {
        case '=': return numericValue === numericOperand;
        case '<>': return numericValue !== numericOperand;
        case '<': return numericValue < numericOperand;
        case '>': return numericValue > numericOperand;
        case '<=': return numericValue <= numericOperand;
        case '>=': return numericValue >= numericOperand;
        default: return false;
      }
    }

    const left = String(value ?? '').trim();
    switch (operator) {
      case '=': return left.toLowerCase() === operand.toLowerCase();
      case '<>': return left.toLowerCase() !== operand.toLowerCase();
      case '<': return left.toLowerCase() < operand.toLowerCase();
      case '>': return left.toLowerCase() > operand.toLowerCase();
      case '<=': return left.toLowerCase() <= operand.toLowerCase();
      case '>=': return left.toLowerCase() >= operand.toLowerCase();
      default: return false;
    }
  }

  if (text.includes('*') || text.includes('?')) {
    return wildcardToRegExp(text).test(String(value ?? '').trim());
  }
  return sameLookupValue(value, text);
}

function compareValues(left, right) {
  if (isFormulaError(left)) return left;
  if (isFormulaError(right)) return right;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime();
  const leftText = String(left ?? '').toLowerCase();
  const rightText = String(right ?? '').toLowerCase();
  if (leftText === rightText) return 0;
  return leftText < rightText ? -1 : 1;
}

function compareForOperator(left, right, operator) {
  if (operator === '=') return sameLookupValue(left, right);
  if (operator === '<>') return !sameLookupValue(left, right);
  const order = compareValues(left, right);
  if (isFormulaError(order)) return order;
  switch (operator) {
    case '<': return order < 0;
    case '>': return order > 0;
    case '<=': return order <= 0;
    case '>=': return order >= 0;
    default: return false;
  }
}

/* ------------------------------------------------------------------ */
/* Function library                                                    */
/* ------------------------------------------------------------------ */

function requireArgs(name, args, minimum, maximum = Infinity) {
  if (args.length < minimum || args.length > maximum) {
    throw fail(ERROR_CODES.VALUE, `${name} expects between ${minimum} and ${maximum} arguments.`);
  }
}

function firstError(values) {
  return values.find((value) => isFormulaError(value)) || null;
}

const FUNCTIONS = {
  SUM({ args }) {
    const numbers = numericValues(args);
    if (isFormulaError(numbers)) return numbers;
    return numbers.reduce((total, value) => total + value, 0);
  },

  AVERAGE({ args }) {
    const numbers = numericValues(args);
    if (isFormulaError(numbers)) return numbers;
    if (numbers.length === 0) return fail(ERROR_CODES.DIV_ZERO, 'AVERAGE has no numeric values.');
    return numbers.reduce((total, value) => total + value, 0) / numbers.length;
  },

  MIN({ args }) {
    const numbers = numericValues(args);
    if (isFormulaError(numbers)) return numbers;
    return numbers.length === 0 ? 0 : Math.min(...numbers);
  },

  MAX({ args }) {
    const numbers = numericValues(args);
    if (isFormulaError(numbers)) return numbers;
    return numbers.length === 0 ? 0 : Math.max(...numbers);
  },

  COUNT({ args }) {
    const numbers = numericValues(args);
    if (isFormulaError(numbers)) return numbers;
    return numbers.length;
  },

  COUNTA({ args }) {
    const values = flatten(args);
    const error = firstError(values);
    if (error) return error;
    return values.filter((value) => !isBlank(value)).length;
  },

  COUNTIF({ args }) {
    requireArgs('COUNTIF', args, 2, 2);
    const range = args[0];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'COUNTIF expects a range.');
    return range.cells.filter((value) => matchCriteria(value, args[1])).length;
  },

  COUNTIFS({ args }) {
    requireArgs('COUNTIFS', args, 2);
    if (args.length % 2 !== 0) throw fail(ERROR_CODES.VALUE, 'COUNTIFS expects range/criteria pairs.');
    let size = null;
    for (let index = 0; index < args.length; index += 2) {
      const range = args[index];
      if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'COUNTIFS expects ranges.');
      if (size === null) size = range.cells.length;
      else if (range.cells.length !== size) {
        return fail(ERROR_CODES.VALUE, 'COUNTIFS ranges must be the same size.');
      }
    }
    let matches = 0;
    for (let row = 0; row < size; row += 1) {
      let allMatch = true;
      for (let index = 0; index < args.length; index += 2) {
        if (!matchCriteria(args[index].cells[row], args[index + 1])) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) matches += 1;
    }
    return matches;
  },

  SUMIF({ args }) {
    requireArgs('SUMIF', args, 2, 3);
    const range = args[0];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'SUMIF expects a range.');
    const sumRange = args[2] !== undefined ? args[2] : range;
    if (!isRange(sumRange)) return fail(ERROR_CODES.VALUE, 'SUMIF expects a range.');
    if (sumRange.cells.length !== range.cells.length) {
      return fail(ERROR_CODES.VALUE, 'SUMIF ranges must be the same size.');
    }
    let total = 0;
    for (let index = 0; index < range.cells.length; index += 1) {
      if (!matchCriteria(range.cells[index], args[1])) continue;
      const value = sumRange.cells[index];
      if (isFormulaError(value)) return value;
      if (typeof value === 'number') total += value;
      else if (!isBlank(value) && Number.isFinite(Number(String(value).trim()))) {
        total += Number(String(value).trim());
      }
    }
    return total;
  },

  SUMIFS({ args }) {
    requireArgs('SUMIFS', args, 3);
    const sumRange = args[0];
    if (!isRange(sumRange)) return fail(ERROR_CODES.VALUE, 'SUMIFS expects a range.');
    if ((args.length - 1) % 2 !== 0) throw fail(ERROR_CODES.VALUE, 'SUMIFS expects range/criteria pairs.');
    for (let index = 1; index < args.length; index += 2) {
      const range = args[index];
      if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'SUMIFS expects ranges.');
      if (range.cells.length !== sumRange.cells.length) {
        return fail(ERROR_CODES.VALUE, 'SUMIFS ranges must be the same size.');
      }
    }
    let total = 0;
    for (let row = 0; row < sumRange.cells.length; row += 1) {
      let allMatch = true;
      for (let index = 1; index < args.length; index += 2) {
        if (!matchCriteria(args[index].cells[row], args[index + 1])) {
          allMatch = false;
          break;
        }
      }
      if (!allMatch) continue;
      const value = sumRange.cells[row];
      if (isFormulaError(value)) return value;
      if (typeof value === 'number') total += value;
      else if (!isBlank(value) && Number.isFinite(Number(String(value).trim()))) {
        total += Number(String(value).trim());
      }
    }
    return total;
  },

  IF: Object.assign(
    function IF({ evaluate, node }) {
      const condition = toBoolean(evaluate(node.args[0]));
      if (isFormulaError(condition)) return condition;
      if (condition) return evaluate(node.args[1]);
      return node.args[2] ? evaluate(node.args[2]) : false;
    },
    { lazy: true },
  ),

  AND({ args }) {
    requireArgs('AND', args, 1);
    for (const value of flatten(args)) {
      const boolean = toBoolean(value);
      if (isFormulaError(boolean)) return boolean;
      if (!boolean) return false;
    }
    return true;
  },

  OR({ args }) {
    requireArgs('OR', args, 1);
    for (const value of flatten(args)) {
      const boolean = toBoolean(value);
      if (isFormulaError(boolean)) return boolean;
      if (boolean) return true;
    }
    return false;
  },

  NOT({ args }) {
    requireArgs('NOT', args, 1, 1);
    const boolean = toBoolean(args[0]);
    if (isFormulaError(boolean)) return boolean;
    return !boolean;
  },

  IFERROR: Object.assign(
    function IFERROR({ evaluate, node }) {
      if (node.args.length !== 2) throw fail(ERROR_CODES.VALUE, 'IFERROR expects 2 arguments.');
      const value = evaluate(node.args[0]);
      return isFormulaError(value) ? evaluate(node.args[1]) : value;
    },
    { lazy: true },
  ),

  LEFT({ args }) {
    requireArgs('LEFT', args, 1, 2);
    const text = toText(args[0]);
    if (isFormulaError(text)) return text;
    const count = args.length > 1 ? toNumber(args[1]) : 1;
    if (isFormulaError(count)) return count;
    if (count < 0) return fail(ERROR_CODES.VALUE, 'LEFT count cannot be negative.');
    return text.slice(0, Math.trunc(count));
  },

  RIGHT({ args }) {
    requireArgs('RIGHT', args, 1, 2);
    const text = toText(args[0]);
    if (isFormulaError(text)) return text;
    const count = args.length > 1 ? toNumber(args[1]) : 1;
    if (isFormulaError(count)) return count;
    if (count < 0) return fail(ERROR_CODES.VALUE, 'RIGHT count cannot be negative.');
    return count === 0 ? '' : text.slice(-Math.trunc(count));
  },

  MID({ args }) {
    requireArgs('MID', args, 3, 3);
    const text = toText(args[0]);
    if (isFormulaError(text)) return text;
    const start = toNumber(args[1]);
    const length = toNumber(args[2]);
    if (isFormulaError(start)) return start;
    if (isFormulaError(length)) return length;
    if (start < 1 || length < 0) return fail(ERROR_CODES.VALUE, 'MID arguments are out of range.');
    return text.slice(Math.trunc(start) - 1, Math.trunc(start) - 1 + Math.trunc(length));
  },

  LEN({ args }) {
    requireArgs('LEN', args, 1, 1);
    const text = toText(args[0]);
    return isFormulaError(text) ? text : text.length;
  },

  TRIM({ args }) {
    requireArgs('TRIM', args, 1, 1);
    const text = toText(args[0]);
    if (isFormulaError(text)) return text;
    return text.replace(/\s+/g, ' ').trim();
  },

  CONCAT({ args }) {
    const values = flatten(args);
    const error = firstError(values);
    if (error) return error;
    return values.map(toText).join('');
  },

  VLOOKUP({ args }) {
    requireArgs('VLOOKUP', args, 3, 4);
    const range = args[1];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'VLOOKUP expects a range.');
    const columnIndex = toNumber(args[2]);
    if (isFormulaError(columnIndex)) return columnIndex;
    if (columnIndex < 1) return fail(ERROR_CODES.VALUE, 'VLOOKUP column index must be at least 1.');
    // Excel's range_lookup: FALSE (or omitted here) means exact match.
    const rangeLookup = args.length > 3 ? toBoolean(args[3]) : false;
    if (isFormulaError(rangeLookup)) return rangeLookup;
    if (rangeLookup) throw fail(ERROR_CODES.VALUE, 'Only exact VLOOKUP matches are supported.');

    const { width, cells } = range;
    const targetColumn = Math.trunc(columnIndex) - 1;
    if (targetColumn >= width) return fail(ERROR_CODES.REF, 'VLOOKUP column index exceeds the range.');

    for (let offset = 0; offset < cells.length; offset += width) {
      if (sameLookupValue(cells[offset], args[0])) {
        const value = cells[offset + targetColumn];
        return isFormulaError(value) ? value : (isBlank(value) ? '' : value);
      }
    }
    return fail(ERROR_CODES.NA, 'VLOOKUP found no match.');
  },

  XLOOKUP({ args }) {
    requireArgs('XLOOKUP', args, 3, 5);
    const lookupRange = args[1];
    const returnRange = args[2];
    if (!isRange(lookupRange) || !isRange(returnRange)) {
      return fail(ERROR_CODES.VALUE, 'XLOOKUP expects ranges.');
    }
    if (lookupRange.cells.length !== returnRange.cells.length) {
      return fail(ERROR_CODES.VALUE, 'XLOOKUP ranges must be the same size.');
    }
    for (let index = 0; index < lookupRange.cells.length; index += 1) {
      if (sameLookupValue(lookupRange.cells[index], args[0])) {
        const value = returnRange.cells[index];
        return isFormulaError(value) ? value : (isBlank(value) ? '' : value);
      }
    }
    return args[3] !== undefined ? args[3] : fail(ERROR_CODES.NA, 'XLOOKUP found no match.');
  },

  INDEX({ args }) {
    requireArgs('INDEX', args, 2, 3);
    const range = args[0];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'INDEX expects a range.');
    const row = toNumber(args[1]);
    if (isFormulaError(row)) return row;
    const column = args.length > 2 ? toNumber(args[2]) : 1;
    if (isFormulaError(column)) return column;
    const rowIndex = Math.trunc(row) - 1;
    const columnIndex = Math.trunc(column) - 1;
    if (rowIndex < 0 || columnIndex < 0 || rowIndex >= range.height || columnIndex >= range.width) {
      return fail(ERROR_CODES.REF, 'INDEX is out of range.');
    }
    const value = range.cells[rowIndex * range.width + columnIndex];
    return isFormulaError(value) ? value : (isBlank(value) ? '' : value);
  },

  MATCH({ args }) {
    requireArgs('MATCH', args, 2, 3);
    const range = args[1];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'MATCH expects a range.');
    const matchType = args.length > 2 ? toNumber(args[2]) : 1;
    if (isFormulaError(matchType)) return matchType;
    if (matchType !== 0) throw fail(ERROR_CODES.VALUE, 'Only exact MATCH is supported.');
    for (let index = 0; index < range.cells.length; index += 1) {
      if (sameLookupValue(range.cells[index], args[0])) return index + 1;
    }
    return fail(ERROR_CODES.NA, 'MATCH found no match.');
  },

  TODAY({ context }) {
    return new Date(Date.UTC(
      context.today.getUTCFullYear(),
      context.today.getUTCMonth(),
      context.today.getUTCDate(),
    ));
  },

  YEAR({ args }) {
    requireArgs('YEAR', args, 1, 1);
    const date = toDate(args[0]);
    return date ? date.getUTCFullYear() : fail(ERROR_CODES.VALUE, 'YEAR expects a date.');
  },

  MONTH({ args }) {
    requireArgs('MONTH', args, 1, 1);
    const date = toDate(args[0]);
    return date ? date.getUTCMonth() + 1 : fail(ERROR_CODES.VALUE, 'MONTH expects a date.');
  },

  DAY({ args }) {
    requireArgs('DAY', args, 1, 1);
    const date = toDate(args[0]);
    return date ? date.getUTCDate() : fail(ERROR_CODES.VALUE, 'DAY expects a date.');
  },

  ROUND({ args }) {
    requireArgs('ROUND', args, 1, 2);
    const value = toNumber(args[0]);
    if (isFormulaError(value)) return value;
    const digits = args.length > 1 ? toNumber(args[1]) : 0;
    if (isFormulaError(digits)) return digits;
    const factor = 10 ** Math.trunc(digits);
    // Round half away from zero, matching spreadsheet behaviour.
    const scaled = value * factor;
    const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled) + Number.EPSILON * Math.abs(scaled));
    return rounded / factor;
  },

  DATEDIF({ args }) {
    requireArgs('DATEDIF', args, 3, 3);
    const start = toDate(args[0]);
    const end = toDate(args[1]);
    if (!start || !end) return fail(ERROR_CODES.VALUE, 'DATEDIF expects two dates.');
    if (start.getTime() > end.getTime()) return fail(ERROR_CODES.NUM, 'DATEDIF start is after end.');
    const unit = String(args[2]).toUpperCase();

    let years = end.getUTCFullYear() - start.getUTCFullYear();
    let months = end.getUTCMonth() - start.getUTCMonth();
    let days = end.getUTCDate() - start.getUTCDate();
    if (days < 0) {
      months -= 1;
      const previousMonthEnd = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0));
      days += previousMonthEnd.getUTCDate();
    }
    if (months < 0) {
      years -= 1;
      months += 12;
    }

    switch (unit) {
      case 'D': return Math.round((end.getTime() - start.getTime()) / 86400000);
      case 'M': return years * 12 + months;
      case 'Y': return years;
      case 'MD': return days;
      case 'YM': return months;
      case 'YD': {
        const startThisYear = new Date(Date.UTC(end.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
        return Math.round((end.getTime() - startThisYear.getTime()) / 86400000);
      }
      default: return fail(ERROR_CODES.NUM, `Unsupported DATEDIF unit "${unit}".`);
    }
  },
  /* ================================================================== */
  /* Mathematical                                                        */
  /* ================================================================== */

  PRODUCT({ args }) {
    const numbers = numericValues(args);
    if (isFormulaError(numbers)) return numbers;
    return numbers.length === 0 ? 0 : numbers.reduce((product, value) => product * value, 1);
  },

  ABS({ args }) {
    requireArgs('ABS', args, 1, 1);
    const value = toNumber(args[0]);
    return isFormulaError(value) ? value : Math.abs(value);
  },

  ROUNDUP({ args }) {
    requireArgs('ROUNDUP', args, 1, 2);
    const value = toNumber(args[0]);
    if (isFormulaError(value)) return value;
    const digits = args.length > 1 ? toNumber(args[1]) : 0;
    if (isFormulaError(digits)) return digits;
    const factor = 10 ** Math.trunc(digits);
    const scaled = value * factor;
    return (Math.sign(scaled) * Math.ceil(Math.abs(scaled))) / factor;
  },

  ROUNDDOWN({ args }) {
    requireArgs('ROUNDDOWN', args, 1, 2);
    const value = toNumber(args[0]);
    if (isFormulaError(value)) return value;
    const digits = args.length > 1 ? toNumber(args[1]) : 0;
    if (isFormulaError(digits)) return digits;
    const factor = 10 ** Math.trunc(digits);
    const scaled = value * factor;
    return (Math.sign(scaled) * Math.floor(Math.abs(scaled))) / factor;
  },

  INT({ args }) {
    requireArgs('INT', args, 1, 1);
    const value = toNumber(args[0]);
    return isFormulaError(value) ? value : Math.floor(value);
  },

  MOD({ args }) {
    requireArgs('MOD', args, 2, 2);
    const value = toNumber(args[0]);
    if (isFormulaError(value)) return value;
    const divisor = toNumber(args[1]);
    if (isFormulaError(divisor)) return divisor;
    if (divisor === 0) return fail(ERROR_CODES.DIV_ZERO, 'MOD divisor is zero.');
    return value - divisor * Math.floor(value / divisor);
  },

  POWER({ args }) {
    requireArgs('POWER', args, 2, 2);
    const base = toNumber(args[0]);
    if (isFormulaError(base)) return base;
    const exponent = toNumber(args[1]);
    if (isFormulaError(exponent)) return exponent;
    const result = base ** exponent;
    return Number.isFinite(result) ? result : fail(ERROR_CODES.NUM, 'POWER produced an invalid number.');
  },

  SQRT({ args }) {
    requireArgs('SQRT', args, 1, 1);
    const value = toNumber(args[0]);
    if (isFormulaError(value)) return value;
    if (value < 0) return fail(ERROR_CODES.NUM, 'SQRT expects a non-negative number.');
    return Math.sqrt(value);
  },

  SUBTOTAL({ args }) {
    requireArgs('SUBTOTAL', args, 2);
    const code = toNumber(args[0]);
    if (isFormulaError(code)) return code;
    const values = flatten(args.slice(1));
    const error = firstError(values);
    if (error) return error;
    const numbers = [];
    for (const value of values) {
      if (isBlank(value)) continue;
      if (typeof value === 'number') { numbers.push(value); continue; }
      const parsed = Number(String(value).trim());
      if (Number.isFinite(parsed)) numbers.push(parsed);
    }
    switch (Math.trunc(code)) {
      case 1: return numbers.length === 0 ? fail(ERROR_CODES.DIV_ZERO, 'SUBTOTAL has no numbers.') : numbers.reduce((a, b) => a + b, 0) / numbers.length;
      case 2: return numbers.length;
      case 3: return values.filter((value) => !isBlank(value)).length;
      case 4: return numbers.length === 0 ? 0 : Math.max(...numbers);
      case 5: return numbers.length === 0 ? 0 : Math.min(...numbers);
      case 6: return numbers.length === 0 ? 0 : numbers.reduce((p, v) => p * v, 1);
      case 7: return sampleDeviation(numbers);
      case 8: return populationDeviation(numbers);
      case 9: return numbers.reduce((a, b) => a + b, 0);
      case 10: return sampleVariance(numbers);
      case 11: return populationVariance(numbers);
      default: return fail(ERROR_CODES.NUM, `Unsupported SUBTOTAL function number "${code}".`);
    }
  },

  /* ================================================================== */
  /* Statistical                                                         */
  /* ================================================================== */

  AVERAGEIF({ args }) {
    requireArgs('AVERAGEIF', args, 2, 3);
    const range = args[0];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'AVERAGEIF expects a range.');
    const averageRange = args[2] !== undefined ? args[2] : range;
    if (!isRange(averageRange) || averageRange.cells.length !== range.cells.length) {
      return fail(ERROR_CODES.VALUE, 'AVERAGEIF ranges must be the same size.');
    }
    const numbers = [];
    for (let index = 0; index < range.cells.length; index += 1) {
      if (!matchCriteria(range.cells[index], args[1])) continue;
      const value = averageRange.cells[index];
      if (isFormulaError(value)) return value;
      if (isBlank(value)) continue;
      if (typeof value === 'number') { numbers.push(value); continue; }
      const parsed = Number(String(value).trim());
      if (Number.isFinite(parsed)) numbers.push(parsed);
    }
    if (numbers.length === 0) return fail(ERROR_CODES.DIV_ZERO, 'AVERAGEIF matched no numbers.');
    return numbers.reduce((a, b) => a + b, 0) / numbers.length;
  },

  AVERAGEIFS({ args }) {
    requireArgs('AVERAGEIFS', args, 3);
    const averageRange = args[0];
    if (!isRange(averageRange)) return fail(ERROR_CODES.VALUE, 'AVERAGEIFS expects a range.');
    if ((args.length - 1) % 2 !== 0) throw fail(ERROR_CODES.VALUE, 'AVERAGEIFS expects range/criteria pairs.');
    for (let index = 1; index < args.length; index += 2) {
      const range = args[index];
      if (!isRange(range) || range.cells.length !== averageRange.cells.length) {
        return fail(ERROR_CODES.VALUE, 'AVERAGEIFS ranges must be the same size.');
      }
    }
    const numbers = [];
    for (let row = 0; row < averageRange.cells.length; row += 1) {
      let allMatch = true;
      for (let index = 1; index < args.length; index += 2) {
        if (!matchCriteria(args[index].cells[row], args[index + 1])) { allMatch = false; break; }
      }
      if (!allMatch) continue;
      const value = averageRange.cells[row];
      if (isFormulaError(value)) return value;
      if (isBlank(value)) continue;
      if (typeof value === 'number') { numbers.push(value); continue; }
      const parsed = Number(String(value).trim());
      if (Number.isFinite(parsed)) numbers.push(parsed);
    }
    if (numbers.length === 0) return fail(ERROR_CODES.DIV_ZERO, 'AVERAGEIFS matched no numbers.');
    return numbers.reduce((a, b) => a + b, 0) / numbers.length;
  },

  COUNTBLANK({ args }) {
    requireArgs('COUNTBLANK', args, 1);
    const values = flatten(args);
    const error = firstError(values);
    if (error) return error;
    return values.filter((value) => isBlank(value) || String(value).trim() === '').length;
  },

  MEDIAN({ args }) {
    const numbers = numericValues(args);
    if (isFormulaError(numbers)) return numbers;
    if (numbers.length === 0) return fail(ERROR_CODES.NUM, 'MEDIAN has no numbers.');
    const sorted = [...numbers].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  },

  MODE({ args }) {
    const numbers = numericValues(args);
    if (isFormulaError(numbers)) return numbers;
    if (numbers.length === 0) return fail(ERROR_CODES.NA, 'MODE has no numbers.');
    const counts = new Map();
    for (const value of numbers) counts.set(value, (counts.get(value) || 0) + 1);
    let best = null;
    let bestCount = 0;
    for (const [value, count] of counts) {
      if (count > bestCount || (count === bestCount && value < best)) {
        best = value;
        bestCount = count;
      }
    }
    if (bestCount < 2) return fail(ERROR_CODES.NA, 'MODE found no repeated value.');
    return best;
  },

  STDEV({ args }) {
    const numbers = numericValues(args);
    return isFormulaError(numbers) ? numbers : sampleDeviation(numbers);
  },

  VAR({ args }) {
    const numbers = numericValues(args);
    return isFormulaError(numbers) ? numbers : sampleVariance(numbers);
  },

  LARGE({ args }) {
    requireArgs('LARGE', args, 2, 2);
    const numbers = numericValues([args[0]]);
    if (isFormulaError(numbers)) return numbers;
    const k = toNumber(args[1]);
    if (isFormulaError(k)) return k;
    const sorted = [...numbers].sort((a, b) => b - a);
    const index = Math.trunc(k) - 1;
    if (index < 0 || index >= sorted.length) return fail(ERROR_CODES.NUM, 'LARGE index is out of range.');
    return sorted[index];
  },

  SMALL({ args }) {
    requireArgs('SMALL', args, 2, 2);
    const numbers = numericValues([args[0]]);
    if (isFormulaError(numbers)) return numbers;
    const k = toNumber(args[1]);
    if (isFormulaError(k)) return k;
    const sorted = [...numbers].sort((a, b) => a - b);
    const index = Math.trunc(k) - 1;
    if (index < 0 || index >= sorted.length) return fail(ERROR_CODES.NUM, 'SMALL index is out of range.');
    return sorted[index];
  },

  RANK({ args }) {
    requireArgs('RANK', args, 2, 3);
    const number = toNumber(args[0]);
    if (isFormulaError(number)) return number;
    const numbers = numericValues([args[1]]);
    if (isFormulaError(numbers)) return numbers;
    const order = args.length > 2 ? toNumber(args[2]) : 0;
    if (isFormulaError(order)) return order;
    if (order === 0) return 1 + numbers.filter((value) => value > number).length;
    return 1 + numbers.filter((value) => value < number).length;
  },

  /* ================================================================== */
  /* Logical                                                             */
  /* ================================================================== */

  IFS: Object.assign(
    function IFS({ evaluate, node }) {
      if (node.args.length < 2 || node.args.length % 2 !== 0) {
        throw fail(ERROR_CODES.VALUE, 'IFS expects condition/value pairs.');
      }
      for (let index = 0; index < node.args.length; index += 2) {
        const condition = toBoolean(evaluate(node.args[index]));
        if (isFormulaError(condition)) return condition;
        if (condition) return evaluate(node.args[index + 1]);
      }
      return fail(ERROR_CODES.NA, 'IFS found no true condition.');
    },
    { lazy: true },
  ),

  IFNA: Object.assign(
    function IFNA({ evaluate, node }) {
      if (node.args.length !== 2) throw fail(ERROR_CODES.VALUE, 'IFNA expects 2 arguments.');
      const value = evaluate(node.args[0]);
      return isFormulaError(value) && value.code === ERROR_CODES.NA ? evaluate(node.args[1]) : value;
    },
    { lazy: true },
  ),

  SWITCH: Object.assign(
    function SWITCH({ evaluate, node }) {
      if (node.args.length < 3) throw fail(ERROR_CODES.VALUE, 'SWITCH expects an expression and at least one value/result pair.');
      const subject = evaluate(node.args[0]);
      if (isFormulaError(subject)) return subject;
      const hasDefault = (node.args.length - 1) % 2 === 1;
      for (let index = 1; index < node.args.length - 1; index += 2) {
        const candidate = evaluate(node.args[index]);
        if (isFormulaError(candidate)) return candidate;
        if (sameLookupValue(subject, candidate)) return evaluate(node.args[index + 1]);
      }
      if (hasDefault) return evaluate(node.args[node.args.length - 1]);
      return fail(ERROR_CODES.NA, 'SWITCH found no match.');
    },
    { lazy: true },
  ),

  /* ================================================================== */
  /* Text                                                                */
  /* ================================================================== */

  CLEAN({ args }) {
    requireArgs('CLEAN', args, 1, 1);
    const text = toText(args[0]);
    return isFormulaError(text) ? text : text.replace(/[\u0000-\u001F]/g, '');
  },

  TEXTJOIN({ args }) {
    requireArgs('TEXTJOIN', args, 3);
    const delimiter = toText(args[0]);
    if (isFormulaError(delimiter)) return delimiter;
    const ignoreEmpty = toBoolean(args[1]);
    if (isFormulaError(ignoreEmpty)) return ignoreEmpty;
    const values = flatten(args.slice(2)).map(toText);
    const error = firstError(values);
    if (error) return error;
    const parts = ignoreEmpty ? values.filter((value) => value !== '') : values;
    return parts.join(delimiter);
  },

  UPPER({ args }) {
    requireArgs('UPPER', args, 1, 1);
    const text = toText(args[0]);
    return isFormulaError(text) ? text : text.toUpperCase();
  },

  LOWER({ args }) {
    requireArgs('LOWER', args, 1, 1);
    const text = toText(args[0]);
    return isFormulaError(text) ? text : text.toLowerCase();
  },

  PROPER({ args }) {
    requireArgs('PROPER', args, 1, 1);
    const text = toText(args[0]);
    return isFormulaError(text) ? text : text.replace(/\b[\p{L}]+/gu, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
  },

  SUBSTITUTE({ args }) {
    requireArgs('SUBSTITUTE', args, 3, 4);
    const text = toText(args[0]);
    if (isFormulaError(text)) return text;
    const find = toText(args[1]);
    if (isFormulaError(find)) return find;
    const replaceWith = toText(args[2]);
    if (isFormulaError(replaceWith)) return replaceWith;
    if (find === '') return text;
    if (args.length === 4) {
      const instance = toNumber(args[3]);
      if (isFormulaError(instance)) return instance;
      const target = Math.trunc(instance);
      if (target < 1) return fail(ERROR_CODES.VALUE, 'SUBSTITUTE instance must be positive.');
      let seen = 0;
      let result = '';
      let cursor = 0;
      while (cursor < text.length) {
        const found = text.indexOf(find, cursor);
        if (found === -1) { result += text.slice(cursor); break; }
        seen += 1;
        if (seen === target) {
          result += text.slice(cursor, found) + replaceWith;
          cursor = found + find.length;
          continue;
        }
        result += text.slice(cursor, found + find.length);
        cursor = found + find.length;
      }
      return result;
    }
    return text.split(find).join(replaceWith);
  },

  REPLACE({ args }) {
    requireArgs('REPLACE', args, 4, 4);
    const text = toText(args[0]);
    if (isFormulaError(text)) return text;
    const start = toNumber(args[1]);
    if (isFormulaError(start)) return start;
    const count = toNumber(args[2]);
    if (isFormulaError(count)) return count;
    const replacement = toText(args[3]);
    if (isFormulaError(replacement)) return replacement;
    if (start < 1 || count < 0) return fail(ERROR_CODES.VALUE, 'REPLACE arguments are out of range.');
    const index = Math.trunc(start) - 1;
    return text.slice(0, index) + replacement + text.slice(index + Math.trunc(count));
  },

  FIND({ args }) {
    requireArgs('FIND', args, 2, 3);
    const find = toText(args[0]);
    if (isFormulaError(find)) return find;
    const text = toText(args[1]);
    if (isFormulaError(text)) return text;
    const start = args.length > 2 ? toNumber(args[2]) : 1;
    if (isFormulaError(start)) return start;
    const index = text.indexOf(find, Math.trunc(start) - 1);
    return index === -1 ? fail(ERROR_CODES.VALUE, 'FIND did not find the text.') : index + 1;
  },

  SEARCH({ args }) {
    requireArgs('SEARCH', args, 2, 3);
    const find = toText(args[0]);
    if (isFormulaError(find)) return find;
    const text = toText(args[1]);
    if (isFormulaError(text)) return text;
    const start = args.length > 2 ? toNumber(args[2]) : 1;
    if (isFormulaError(start)) return start;
    // Escape regex metacharacters except the Excel wildcards, then translate them.
    const pattern = find
      .toLowerCase()
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\?/g, '.')
      .replace(/\*/g, '.*');
    const offset = Math.max(0, Math.trunc(start) - 1);
    const match = new RegExp(pattern).exec(text.toLowerCase().slice(offset));
    if (!match) return fail(ERROR_CODES.VALUE, 'SEARCH did not find the text.');
    return match.index + offset + 1;
  },

  TEXT({ args }) {
    requireArgs('TEXT', args, 2, 2);
    const value = args[0];
    if (isFormulaError(value)) return value;
    const format = toText(args[1]);
    if (isFormulaError(format)) return format;
    return formatValue(value, format);
  },

  VALUE({ args }) {
    requireArgs('VALUE', args, 1, 1);
    const value = args[0];
    if (isFormulaError(value)) return value;
    if (typeof value === 'number') return value;
    const parsed = Number(String(value).trim().replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : fail(ERROR_CODES.VALUE, `VALUE cannot read "${value}".`);
  },

  CONCATENATE({ args }) {
    const values = flatten(args).map(toText);
    const error = firstError(values);
    return error || values.join('');
  },

  /* ================================================================== */
  /* Lookup and reference                                                */
  /* ================================================================== */

  HLOOKUP({ args }) {
    requireArgs('HLOOKUP', args, 3, 4);
    const lookupValue = args[0];
    const table = args[1];
    if (!isRange(table)) return fail(ERROR_CODES.VALUE, 'HLOOKUP expects a range.');
    const rowIndex = toNumber(args[2]);
    if (isFormulaError(rowIndex)) return rowIndex;
    // Excel's range_lookup: FALSE (or omitted here) means exact match.
    const rangeLookup = args.length > 3 ? toBoolean(args[3]) : false;
    if (isFormulaError(rangeLookup)) return rangeLookup;
    if (rangeLookup) throw fail(ERROR_CODES.VALUE, 'Only exact HLOOKUP is supported.');
    const column = table.width;
    for (let offset = 0; offset < column; offset += 1) {
      if (sameLookupValue(table.cells[offset], lookupValue)) {
        const row = Math.trunc(rowIndex) - 1;
        if (row < 0 || row >= table.height) return fail(ERROR_CODES.REF, 'HLOOKUP row is out of range.');
        return table.cells[row * table.width + offset];
      }
    }
    return fail(ERROR_CODES.NA, 'HLOOKUP found no match.');
  },

  CHOOSE({ args }) {
    requireArgs('CHOOSE', args, 2);
    const index = toNumber(args[0]);
    if (isFormulaError(index)) return index;
    const position = Math.trunc(index);
    if (position < 1 || position >= args.length) return fail(ERROR_CODES.VALUE, 'CHOOSE index is out of range.');
    return args[position];
  },

  ROW({ args }) {
    requireArgs('ROW', args, 0, 1);
    const target = args[0];
    if (target && isRange(target) && target.start) {
      return Math.min(target.start.row, target.end.row) + 1;
    }
    return fail(ERROR_CODES.VALUE, 'ROW needs a reference in this engine.');
  },

  COLUMN({ args }) {
    requireArgs('COLUMN', args, 0, 1);
    const target = args[0];
    if (target && isRange(target) && target.start) {
      return Math.min(target.start.col, target.end.col) + 1;
    }
    return fail(ERROR_CODES.VALUE, 'COLUMN needs a reference in this engine.');
  },

  ROWS({ args }) {
    requireArgs('ROWS', args, 1, 1);
    const range = args[0];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'ROWS expects a range.');
    return range.height;
  },

  COLUMNS({ args }) {
    requireArgs('COLUMNS', args, 1, 1);
    const range = args[0];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'COLUMNS expects a range.');
    return range.width;
  },

  /* ================================================================== */
  /* Date and time                                                       */
  /* ================================================================== */

  NOW({ context }) {
    return new Date(context.now.getTime());
  },

  DATE({ args }) {
    requireArgs('DATE', args, 3, 3);
    const year = toNumber(args[0]);
    if (isFormulaError(year)) return year;
    const month = toNumber(args[1]);
    if (isFormulaError(month)) return month;
    const day = toNumber(args[2]);
    if (isFormulaError(day)) return day;
    return new Date(Date.UTC(Math.trunc(year), Math.trunc(month) - 1, Math.trunc(day)));
  },

  TIME({ args }) {
    requireArgs('TIME', args, 3, 3);
    const hours = toNumber(args[0]);
    if (isFormulaError(hours)) return hours;
    const minutes = toNumber(args[1]);
    if (isFormulaError(minutes)) return minutes;
    const seconds = toNumber(args[2]);
    if (isFormulaError(seconds)) return seconds;
    return new Date(Date.UTC(1899, 11, 30, Math.trunc(hours), Math.trunc(minutes), Math.trunc(seconds)));
  },

  HOUR({ args }) {
    requireArgs('HOUR', args, 1, 1);
    const date = toDate(args[0]);
    return date ? date.getUTCHours() : fail(ERROR_CODES.VALUE, 'HOUR expects a time.');
  },

  MINUTE({ args }) {
    requireArgs('MINUTE', args, 1, 1);
    const date = toDate(args[0]);
    return date ? date.getUTCMinutes() : fail(ERROR_CODES.VALUE, 'MINUTE expects a time.');
  },

  SECOND({ args }) {
    requireArgs('SECOND', args, 1, 1);
    const date = toDate(args[0]);
    return date ? date.getUTCSeconds() : fail(ERROR_CODES.VALUE, 'SECOND expects a time.');
  },

  EOMONTH({ args }) {
    requireArgs('EOMONTH', args, 2, 2);
    const start = toDate(args[0]);
    if (!start) return fail(ERROR_CODES.VALUE, 'EOMONTH expects a date.');
    const months = toNumber(args[1]);
    if (isFormulaError(months)) return months;
    return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + Math.trunc(months) + 1, 0));
  },

  EDATE({ args }) {
    requireArgs('EDATE', args, 2, 2);
    const start = toDate(args[0]);
    if (!start) return fail(ERROR_CODES.VALUE, 'EDATE expects a date.');
    const months = toNumber(args[1]);
    if (isFormulaError(months)) return months;
    const day = start.getUTCDate();
    const target = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + Math.trunc(months), 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, lastDay));
    return target;
  },

  WEEKDAY({ args }) {
    requireArgs('WEEKDAY', args, 1, 2);
    const date = toDate(args[0]);
    if (!date) return fail(ERROR_CODES.VALUE, 'WEEKDAY expects a date.');
    const type = args.length > 1 ? toNumber(args[1]) : 1;
    if (isFormulaError(type)) return type;
    const weekday = date.getUTCDay(); // 0 = Sunday
    switch (Math.trunc(type)) {
      case 1: return weekday + 1;
      case 2: return ((weekday + 6) % 7) + 1;
      case 3: return (weekday + 6) % 7;
      default: return fail(ERROR_CODES.NUM, 'WEEKDAY type must be 1, 2 or 3.');
    }
  },

  WEEKNUM({ args }) {
    requireArgs('WEEKNUM', args, 1, 2);
    const date = toDate(args[0]);
    if (!date) return fail(ERROR_CODES.VALUE, 'WEEKNUM expects a date.');
    const returnType = args.length > 1 ? toNumber(args[1]) : 1;
    if (isFormulaError(returnType)) return returnType;
    if (Math.trunc(returnType) === 21) return isoWeekNumber(date);
    const start = Date.UTC(date.getUTCFullYear(), 0, 1);
    const firstWeekday = new Date(start).getUTCDay();
    const dayOfYear = Math.floor((date.getTime() - start) / 86400000) + 1;
    return Math.ceil((dayOfYear + firstWeekday) / 7);
  },

  NETWORKDAYS({ args }) {
    requireArgs('NETWORKDAYS', args, 2, 3);
    const start = toDate(args[0]);
    const end = toDate(args[1]);
    if (!start || !end) return fail(ERROR_CODES.VALUE, 'NETWORKDAYS expects two dates.');
    const holidays = args.length > 2 ? holidaySet(args[2]) : new Set();
    if (isFormulaError(holidays)) return holidays;
    let total = 0;
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
    const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
    while (cursor.getTime() <= last.getTime()) {
      const weekday = cursor.getUTCDay();
      if (weekday !== 0 && weekday !== 6 && !holidays.has(cursor.getTime())) total += 1;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return total;
  },

  WORKDAY({ args }) {
    requireArgs('WORKDAY', args, 2, 3);
    const start = toDate(args[0]);
    if (!start) return fail(ERROR_CODES.VALUE, 'WORKDAY expects a date.');
    const days = toNumber(args[1]);
    if (isFormulaError(days)) return days;
    const holidays = args.length > 2 ? holidaySet(args[2]) : new Set();
    if (isFormulaError(holidays)) return holidays;
    const direction = days >= 0 ? 1 : -1;
    let remaining = Math.abs(Math.trunc(days));
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
    while (remaining > 0) {
      cursor.setUTCDate(cursor.getUTCDate() + direction);
      const weekday = cursor.getUTCDay();
      if (weekday !== 0 && weekday !== 6 && !holidays.has(cursor.getTime())) remaining -= 1;
    }
    return cursor;
  },

  /* ================================================================== */
  /* Financial                                                           */
  /* ================================================================== */

  PMT({ args }) {
    requireArgs('PMT', args, 3, 5);
    const rate = toNumber(args[0]);
    if (isFormulaError(rate)) return rate;
    const periods = toNumber(args[1]);
    if (isFormulaError(periods)) return periods;
    const present = toNumber(args[2]);
    if (isFormulaError(present)) return present;
    const future = args.length > 3 ? toNumber(args[3]) : 0;
    if (isFormulaError(future)) return future;
    const type = args.length > 4 ? toNumber(args[4]) : 0;
    if (isFormulaError(type)) return type;
    if (periods === 0) return fail(ERROR_CODES.NUM, 'PMT needs a non-zero period count.');
    if (rate === 0) return -(present + future) / periods;
    const growth = (1 + rate) ** periods;
    return (-(present * growth + future) * rate) / ((growth - 1) * (1 + rate * type));
  },

  PV({ args }) {
    requireArgs('PV', args, 3, 5);
    const rate = toNumber(args[0]);
    if (isFormulaError(rate)) return rate;
    const periods = toNumber(args[1]);
    if (isFormulaError(periods)) return periods;
    const payment = toNumber(args[2]);
    if (isFormulaError(payment)) return payment;
    const future = args.length > 3 ? toNumber(args[3]) : 0;
    if (isFormulaError(future)) return future;
    const type = args.length > 4 ? toNumber(args[4]) : 0;
    if (isFormulaError(type)) return type;
    if (rate === 0) return -(payment * periods + future);
    const growth = (1 + rate) ** periods;
    return -(payment * (1 + rate * type) * (growth - 1) / rate + future) / growth;
  },

  FV({ args }) {
    requireArgs('FV', args, 3, 5);
    const rate = toNumber(args[0]);
    if (isFormulaError(rate)) return rate;
    const periods = toNumber(args[1]);
    if (isFormulaError(periods)) return periods;
    const payment = toNumber(args[2]);
    if (isFormulaError(payment)) return payment;
    const present = args.length > 3 ? toNumber(args[3]) : 0;
    if (isFormulaError(present)) return present;
    const type = args.length > 4 ? toNumber(args[4]) : 0;
    if (isFormulaError(type)) return type;
    if (rate === 0) return -(present + payment * periods);
    const growth = (1 + rate) ** periods;
    return -(present * growth + payment * (1 + rate * type) * (growth - 1) / rate);
  },

  NPER({ args }) {
    requireArgs('NPER', args, 3, 5);
    const rate = toNumber(args[0]);
    if (isFormulaError(rate)) return rate;
    const payment = toNumber(args[1]);
    if (isFormulaError(payment)) return payment;
    const present = toNumber(args[2]);
    if (isFormulaError(present)) return present;
    const future = args.length > 3 ? toNumber(args[3]) : 0;
    if (isFormulaError(future)) return future;
    const type = args.length > 4 ? toNumber(args[4]) : 0;
    if (isFormulaError(type)) return type;
    if (rate === 0) {
      if (payment === 0) return fail(ERROR_CODES.NUM, 'NPER cannot solve with a zero payment.');
      return -(present + future) / payment;
    }
    const adjusted = payment * (1 + rate * type);
    const numerator = adjusted - future * rate;
    const denominator = adjusted + present * rate;
    const ratio = denominator === 0 ? NaN : numerator / denominator;
    if (!Number.isFinite(ratio) || ratio <= 0) return fail(ERROR_CODES.NUM, 'NPER has no real solution.');
    return Math.log(ratio) / Math.log(1 + rate);
  },

  RATE({ args }) {
    requireArgs('RATE', args, 3, 6);
    const periods = toNumber(args[0]);
    if (isFormulaError(periods)) return periods;
    const payment = toNumber(args[1]);
    if (isFormulaError(payment)) return payment;
    const present = toNumber(args[2]);
    if (isFormulaError(present)) return present;
    const future = args.length > 3 ? toNumber(args[3]) : 0;
    if (isFormulaError(future)) return future;
    const type = args.length > 4 ? toNumber(args[4]) : 0;
    if (isFormulaError(type)) return type;
    let rate = args.length > 5 ? toNumber(args[5]) : 0.1;
    if (isFormulaError(rate)) return rate;
    const residual = (value) => {
      const growth = (1 + value) ** periods;
      return present * growth + payment * (1 + value * type) * (growth - 1) / value + future;
    };
    for (let iteration = 0; iteration < 100; iteration += 1) {
      const f = residual(rate);
      const derivative = (residual(rate * 1.0001) - f) / (rate * 0.0001 || 1e-9);
      if (!Number.isFinite(f) || !Number.isFinite(derivative) || derivative === 0) break;
      const next = rate - f / derivative;
      if (!Number.isFinite(next) || next <= -1) break;
      if (Math.abs(next - rate) < 1e-12) return next;
      rate = next;
    }
    return fail(ERROR_CODES.NUM, 'RATE did not converge.');
  },

  /* ================================================================== */
  /* Dynamic arrays (return arrays; grid spill rendering is separate)     */
  /* ================================================================== */

  UNIQUE({ args }) {
    requireArgs('UNIQUE', args, 1, 1);
    const range = args[0];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'UNIQUE expects a range.');
    const seen = new Set();
    const output = [];
    for (const value of range.cells) {
      const key = isBlank(value) ? '' : String(value);
      if (!seen.has(key)) { seen.add(key); output.push(value); }
    }
    return output;
  },

  SEQUENCE({ args }) {
    requireArgs('SEQUENCE', args, 1, 4);
    const rows = toNumber(args[0]);
    if (isFormulaError(rows)) return rows;
    const columns = args.length > 1 ? toNumber(args[1]) : 1;
    if (isFormulaError(columns)) return columns;
    const start = args.length > 2 ? toNumber(args[2]) : 1;
    if (isFormulaError(start)) return start;
    const step = args.length > 3 ? toNumber(args[3]) : 1;
    if (isFormulaError(step)) return step;
    const output = [];
    for (let index = 0; index < Math.trunc(rows) * Math.trunc(columns); index += 1) {
      output.push(start + index * step);
    }
    return output;
  },

  FILTER({ args }) {
    requireArgs('FILTER', args, 2, 3);
    const range = args[0];
    const include = args[1];
    if (!isRange(range) || !isRange(include)) return fail(ERROR_CODES.VALUE, 'FILTER expects ranges.');
    if (range.cells.length !== include.cells.length) return fail(ERROR_CODES.VALUE, 'FILTER ranges must be the same size.');
    const output = [];
    for (let index = 0; index < range.cells.length; index += 1) {
      const keep = toBoolean(include.cells[index]);
      if (isFormulaError(keep)) return keep;
      if (keep) output.push(range.cells[index]);
    }
    if (output.length === 0) return args.length > 2 ? args[2] : fail(ERROR_CODES.NA, 'FILTER matched nothing.');
    return output;
  },

  SORT({ args }) {
    requireArgs('SORT', args, 1, 4);
    const range = args[0];
    if (!isRange(range)) return fail(ERROR_CODES.VALUE, 'SORT expects a range.');
    const column = args.length > 1 ? Math.trunc(toNumber(args[1])) - 1 : 0;
    const descending = args.length > 2 && toNumber(args[2]) === -1;
    const byColumn = args.length > 3 ? toBoolean(args[3]) : false;
    const rows = [];
    if (byColumn) {
      for (let index = 0; index < range.height; index += 1) {
        rows.push({ key: range.cells[index], values: [range.cells[index]] });
      }
    } else {
      for (let index = 0; index < range.cells.length; index += range.width) {
        const slice = range.cells.slice(index, index + range.width);
        rows.push({ key: slice[column] ?? '', values: slice });
      }
    }
    rows.sort((left, right) => compareValues(left.key, right.key) * (descending ? -1 : 1));
    return rows.flatMap((row) => row.values);
  },

  SORTBY({ args }) {
    requireArgs('SORTBY', args, 3);
    const source = args[0];
    if (!isRange(source)) return fail(ERROR_CODES.VALUE, 'SORTBY expects a range.');
    if ((args.length - 1) % 2 !== 0) throw fail(ERROR_CODES.VALUE, 'SORTBY expects by-array/order pairs.');
    const keys = [];
    for (let index = 1; index < args.length; index += 2) {
      const by = args[index];
      if (!isRange(by) || by.cells.length !== source.cells.length) {
        return fail(ERROR_CODES.VALUE, 'SORTBY by-arrays must match the source size.');
      }
      keys.push({ values: by.cells, order: toNumber(args[index + 1]) === -1 ? -1 : 1 });
    }
    const rows = source.cells.map((value, index) => ({ value, index }));
    rows.sort((left, right) => {
      for (const key of keys) {
        const comparison = compareValues(key.values[left.index], key.values[right.index]);
        if (comparison !== 0) return comparison * key.order;
      }
      return 0;
    });
    return rows.map((row) => row.value);
  },
};

export const SUPPORTED_FUNCTIONS = Object.freeze(Object.keys(FUNCTIONS));

/* ------------------------------------------------------------------ */
/* Evaluator                                                           */
/* ------------------------------------------------------------------ */

/**
 * Evaluates a formula and returns its value.
 *
 * This function never throws: parse and evaluation failures are returned as a
 * `FormulaError` value, so callers can display `#DIV/0!` rather than crashing.
 * Use `isFormulaError` to test the result.
 */
export function evaluateFormula(source, context = {}) {
  try {
    const ast = typeof source === 'string' ? parseFormula(source) : source;
    return evaluateAst(ast, {
      getCell: context.getCell || (() => ''),
      today: context.today || new Date(),
      now: context.now || context.today || new Date(),
    });
  } catch (error) {
    return error instanceof FormulaError ? error : fail(ERROR_CODES.VALUE, error.message);
  }
}

function evaluateAst(node, context) {
  switch (node.type) {
    case 'number':
    case 'string':
    case 'boolean':
      return node.value;

    case 'cell': {
      const value = context.getCell(node.row, node.col);
      return isFormulaError(value) ? value : value;
    }

    case 'range': {
      const top = Math.min(node.start.row, node.end.row);
      const bottom = Math.max(node.start.row, node.end.row);
      const left = Math.min(node.start.col, node.end.col);
      const right = Math.max(node.start.col, node.end.col);
      const width = right - left + 1;
      const height = bottom - top + 1;
      if (width * height > MAX_RANGE_CELLS) throw fail(ERROR_CODES.NUM, 'Range is too large.');
      const cells = [];
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) {
          cells.push(context.getCell(row, col));
        }
      }
      return new RangeValue(cells, width, height, { row: top, col: left }, { row: bottom, col: right });
    }

    case 'unary': {
      const value = toNumber(evaluateAst(node.operand, context));
      if (isFormulaError(value)) return value;
      return node.op === '-' ? -value : value;
    }

    case 'percent': {
      const value = toNumber(evaluateAst(node.operand, context));
      if (isFormulaError(value)) return value;
      return value / 100;
    }

    case 'binary': {
      const left = evaluateAst(node.left, context);
      if (isFormulaError(left)) return left;

      if (node.op === '&') {
        const right = evaluateAst(node.right, context);
        if (isFormulaError(right)) return right;
        const leftText = toText(left);
        const rightText = toText(right);
        if (isFormulaError(leftText)) return leftText;
        if (isFormulaError(rightText)) return rightText;
        return leftText + rightText;
      }

      if (['=', '<>', '<', '>', '<=', '>='].includes(node.op)) {
        const right = evaluateAst(node.right, context);
        return compareForOperator(left, right, node.op);
      }

      const right = evaluateAst(node.right, context);
      if (isFormulaError(right)) return right;

      const leftNumber = toNumber(left);
      if (isFormulaError(leftNumber)) return leftNumber;
      const rightNumber = toNumber(right);
      if (isFormulaError(rightNumber)) return rightNumber;

      switch (node.op) {
        case '+': return leftNumber + rightNumber;
        case '-': return leftNumber - rightNumber;
        case '*': return leftNumber * rightNumber;
        case '/':
          if (rightNumber === 0) return fail(ERROR_CODES.DIV_ZERO, 'Division by zero.');
          return leftNumber / rightNumber;
        case '^': {
          const result = leftNumber ** rightNumber;
          return Number.isFinite(result) ? result : fail(ERROR_CODES.NUM, 'Result is not a finite number.');
        }
        default:
          return fail(ERROR_CODES.VALUE, `Unsupported operator "${node.op}".`);
      }
    }

    case 'call': {
      const handler = FUNCTIONS[node.name];
      if (!handler) return fail(ERROR_CODES.NAME, `Unknown function "${node.name}".`);
      // IF and IFERROR choose their arguments at run time, so they receive the
      // unevaluated nodes and pull values through `evaluate`.
      if (handler.lazy) {
        return handler({ args: [], context, node, evaluate: (child) => evaluateAst(child, context) });
      }
      const args = node.args.map((arg) => evaluateAst(arg, context));
      const error = firstError(args);
      if (error) return error;
      return handler({
        args,
        context,
        node,
        evaluate: (child) => evaluateAst(child, context),
      });
    }

    default:
      return fail(ERROR_CODES.VALUE, `Unsupported node "${node.type}".`);
  }
}

/* ------------------------------------------------------------------ */
/* Workbook recalculation with circular-reference detection            */
/* ------------------------------------------------------------------ */

const cellKey = (row, col) => `${row},${col}`;

/**
 * Recalculates every formula cell in dependency order.
 *
 * `cells` is a Map of "row,col" -> { formula?: string, value?: any }.
 * Returns computed values plus the cells that could not be resolved.
 */
export function calculateWorkbook({ cells, today = new Date() }) {
  const entries = [...cells.entries()];
  const parsed = new Map();
  const dependencies = new Map();
  const parseErrors = new Map();

  for (const [key, cell] of entries) {
    const formula = cell?.formula;
    if (typeof formula !== 'string' || formula.trim() === '') continue;
    try {
      const ast = parseFormula(formula.replace(/^=/, ''));
      parsed.set(key, ast);
      dependencies.set(key, new Set(extractReferences(ast).cells));
    } catch (error) {
      parseErrors.set(key, error instanceof FormulaError ? error.code : ERROR_CODES.VALUE);
    }
  }

  const values = new Map();
  const errors = new Map(parseErrors);
  const state = new Map(); // 'visiting' | 'done'
  const stack = [];

  const resolve = (key) => {
    if (state.get(key) === 'done') return values.has(key) ? values.get(key) : '';
    if (state.get(key) === 'visiting') {
      const cycleStart = stack.indexOf(key);
      const cycle = cycleStart >= 0 ? stack.slice(cycleStart) : [key];
      for (const member of cycle) {
        errors.set(member, ERROR_CODES.CIRC);
        values.set(member, fail(ERROR_CODES.CIRC, 'Circular reference.'));
      }
      return fail(ERROR_CODES.CIRC, 'Circular reference.');
    }

    const cell = cells.get(key);
    if (!parsed.has(key)) {
      const literal = cell?.value ?? '';
      values.set(key, literal);
      state.set(key, 'done');
      return literal;
    }

    state.set(key, 'visiting');
    stack.push(key);

    const getCell = (row, col) => resolve(cellKey(row, col));
    let result;
    try {
      result = evaluateAst(parsed.get(key), { getCell, today });
    } catch (error) {
      result = error instanceof FormulaError ? error : fail(ERROR_CODES.VALUE, error.message);
    }

    stack.pop();
    state.set(key, 'done');
    values.set(key, result);
    if (isFormulaError(result)) errors.set(key, result.code);
    return result;
  };

  for (const [key] of entries) resolve(key);

  return { values, errors };
}
