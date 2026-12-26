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
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

class RangeValue {
  constructor(cells, width = 1, height = cells.length) {
    this.cells = cells;
    this.width = width;
    this.height = height;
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
    const exact = args.length > 3 ? toBoolean(args[3]) : true;
    if (isFormulaError(exact)) return exact;
    if (!exact) throw fail(ERROR_CODES.VALUE, 'Only exact VLOOKUP matches are supported.');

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
      return new RangeValue(cells, width, height);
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
