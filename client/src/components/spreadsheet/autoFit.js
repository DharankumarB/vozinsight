/**
 * Auto-fitting row heights and column widths.
 *
 * These are estimates, not measurements: the grid draws a fixed line height and
 * a monospace-ish average character width, so a fitted row is guaranteed to be
 * tall enough for the text the grid will wrap, which is the property that
 * matters. Excel's own autofit measures glyphs exactly; this does not claim to.
 *
 * Everything here is pure so it can be tested without a DOM. The one dependency is
 * the spreadsheet engine's display text, so a fitted column is measured against the
 * string the grid actually draws rather than the raw stored value.
 */

import { displayDateOnly } from './spreadsheetEngine.js';

/** The grid's own line height, in pixels. Matches `.sheet-cell` in styles.css. */
export const LINE_HEIGHT = 16;
/** Padding above and below the text of a wrapped cell. */
export const VERTICAL_PADDING = 8;
/** A row is never shorter than this. Matches the grid's ROW_HEIGHT. */
export const MIN_ROW_HEIGHT = 28;
/** A row is never taller than this. Mirrors the server's rowHeights clamp. */
export const MAX_ROW_HEIGHT = 200;
/** A column is never narrower or wider than this. Mirrors the server's clamps. */
export const MIN_COLUMN_WIDTH = 40;
export const MAX_COLUMN_WIDTH = 600;
/** Pixels of horizontal padding inside a cell, matching `.sheet-cell`. */
export const CELL_PADDING = 16;
/** Average width of one character at the grid's font size, in pixels. */
export const CHAR_WIDTH = 6.6;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** The text a cell displays, which is what wrapping has to fit. */
function cellText(row, column, formulaValues = {}) {
  const formula = row?.formulas?.[column];
  if (typeof formula === 'string' && formula.trim() !== '') {
    const computed = formulaValues?.[row?.id]?.[column];
    return computed === undefined || computed === null ? formula : displayDateOnly(computed);
  }
  return displayDateOnly(row?.rowData?.[column]);
}

/**
 * How many lines the text in one cell needs at a given column width.
 *
 * A wrapped cell breaks on words, so the count is the text length divided by the
 * characters that fit, rounded up and never below one line. Explicit newlines in
 * the value always start a new line.
 */
export function wrappedLineCount(text, width, { indent = 0 } = {}) {
  const value = String(text ?? '');
  if (value === '') return 1;
  const usable = Math.max(1, Number(width) - CELL_PADDING - indent * 8);
  const perLine = Math.max(1, Math.floor(usable / CHAR_WIDTH));
  return value.split('\n').reduce((total, segment) => {
    if (segment === '') return total + 1;
    return total + Math.max(1, Math.ceil(segment.length / perLine));
  }, 0) || 1;
}

/**
 * The height a row needs to show every wrapped value it holds.
 *
 * A cell that is not set to wrap keeps its single line: auto-fit never invents
 * wrapping the user did not ask for.
 *
 * @param {object} row
 * @param {string[]} columns columns in display order
 * @param {object} widths column name -> pixel width
 * @param {object} [formulaValues]
 * @returns {number} a height in pixels, clamped to the grid's limits
 */
export function autoFitRowHeight(row, columns, widths = {}, formulaValues = {}) {
  let lines = 1;
  for (const column of columns) {
    const style = row?.formatting?.[column];
    if (style?.wrap !== 'wrap') continue;
    const text = cellText(row, column, formulaValues);
    const width = Number(widths?.[column]) || 150;
    lines = Math.max(lines, wrappedLineCount(text, width, { indent: Number(style?.indent) || 0 }));
  }
  return clamp(lines * LINE_HEIGHT + VERTICAL_PADDING, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT);
}

/**
 * The width a column needs to show its longest value on one line.
 *
 * A wrapped column is measured by its longest *word*, because wrapping means the
 * column is deliberately narrow and the row grows instead.
 *
 * @param {string} column
 * @param {Array<object>} rows
 * @param {object} [formulaValues]
 * @returns {number} a width in pixels, clamped to the grid's limits
 */
export function autoFitColumnWidth(column, rows, formulaValues = {}) {
  let longest = String(column).length;
  for (const row of rows || []) {
    const text = cellText(row, column, formulaValues);
    const style = row?.formatting?.[column];
    const candidate = style?.wrap === 'wrap'
      ? text.split(/\s+/).reduce((max, word) => Math.max(max, word.length), 0)
      : text.split('\n').reduce((max, line) => Math.max(max, line.length), 0);
    longest = Math.max(longest, candidate);
  }
  return clamp(longest * CHAR_WIDTH + CELL_PADDING + 12, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH);
}

/**
 * Row heights for a set of rows, keyed by `rowIndex`.
 *
 * Only rows that actually change are returned, so an auto-fit does not write a
 * height for every row in the worksheet.
 *
 * @param {Array<object>} rows
 * @param {string[]} columns
 * @param {object} widths
 * @param {object} existing current persisted heights
 * @param {object} [formulaValues]
 * @returns {object} the heights to persist
 */
export function buildRowHeightUpdates(rows, columns, widths, existing = {}, formulaValues = {}) {
  const updates = {};
  for (const row of rows || []) {
    const height = autoFitRowHeight(row, columns, widths, formulaValues);
    if (Number(existing?.[row.rowIndex]) === height) continue;
    updates[row.rowIndex] = height;
  }
  return updates;
}
