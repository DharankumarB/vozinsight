/**
 * Pure spreadsheet helpers shared by the grid, find/replace, clipboard, and
 * selection code. Everything here is deterministic and unit-tested; no React
 * or browser APIs are used.
 */

import { formatDateOnly } from '@vozinsight/shared';

export function columnLabel(index) {
  let value = Number(index);
  if (!Number.isInteger(value) || value < 0) return '';
  value += 1;
  let label = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

export function columnIndex(label) {
  const text = String(label || '').trim().toUpperCase();
  if (!/^[A-Z]+$/.test(text)) return -1;
  let value = 0;
  for (const character of text) {
    value = value * 26 + (character.charCodeAt(0) - 64);
  }
  return value - 1;
}

export function parseClipboard(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.split('\t'));
}

export function serializeClipboard(matrix) {
  return (matrix || []).map((row) => (row || []).join('\t')).join('\n');
}

export function typedValue(raw) {
  if (raw === null || raw === undefined) return { value: '', kind: 'blank' };
  if (typeof raw === 'number') return { value: raw, kind: 'number' };
  if (typeof raw === 'boolean') return { value: raw, kind: 'boolean' };
  const text = String(raw);
  const trimmed = text.trim();
  if (trimmed === '') return { value: '', kind: 'blank' };
  if (/^(true|false)$/i.test(trimmed)) return { value: trimmed.toLocaleLowerCase('en-US') === 'true', kind: 'boolean' };
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) {
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) return { value: numeric, kind: 'number' };
  }
  if (/^\d{4}-\d{1,2}-\d{1,2}(?:T.*)?$/.test(trimmed)) return { value: text, kind: 'date' };
  return { value: text, kind: 'string' };
}

/**
 * True when the user's input should be stored as a formula rather than a literal.
 * A single leading "=" marks a formula, exactly as in a spreadsheet.
 */
export function isFormulaInput(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return trimmed.length > 1 && trimmed.startsWith('=');
}

/**
 * The text a cell should render: a formula's calculated result when the cell
 * holds one, otherwise the raw stored value. A formula whose result is not yet
 * known shows a blank rather than a fabricated number.
 *
 * This is a *display* path, and the one place a stored value is drawn differently
 * from how it is stored. A value that is a calendar date with no time component is
 * drawn as DD-MM-YYYY: imported XLSX dates are stored as full ISO strings, so
 * `1968-02-08T00:00:00.000Z` would otherwise be printed in full, time and all.
 *
 * Only the string on screen changes. `displayValue` below is what the formula bar,
 * the cell editor and the clipboard use, and it is deliberately left untouched, so
 * a date is never rewritten into the stored value and a genuine date-time is never
 * collapsed to a date.
 */
export function cellDisplayValue(row, column, formulaValues = {}) {
  const formula = row?.formulas?.[column];
  if (typeof formula === 'string' && formula.trim() !== '') {
    const computed = formulaValues?.[row?.id]?.[column];
    if (computed === undefined || computed === null) return '';
    return displayDateOnly(computed);
  }
  return displayDateOnly(row?.rowData?.[column]);
}

/**
 * The rendered text of a stored value: a date-only value as DD-MM-YYYY, and
 * everything else exactly as `displayValue` would draw it.
 *
 * Exported so auto-fit measures the same string the grid draws. A column sized
 * against the raw ISO text would come out far wider than the date it shows.
 */
export function displayDateOnly(value) {
  const dateOnly = formatDateOnly(value);
  return dateOnly === null ? displayValue(value) : dateOnly;
}

export function displayValue(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return String(value);
}

export function normalizeSelection(start, end) {
  const startRow = Number.isInteger(start?.row) ? start.row : 0;
  const startColumn = Number.isInteger(start?.column) ? start.column : 0;
  const endRow = Number.isInteger(end?.row) ? end.row : startRow;
  const endColumn = Number.isInteger(end?.column) ? end.column : startColumn;
  return {
    startRow: Math.min(startRow, endRow),
    startColumn: Math.min(startColumn, endColumn),
    endRow: Math.max(startRow, endRow),
    endColumn: Math.max(startColumn, endColumn),
  };
}

export function clampSelection(selection, rowCount, columnCount) {
  const maxRow = Math.max(0, Number(rowCount) - 1);
  const maxColumn = Math.max(0, Number(columnCount) - 1);
  return {
    startRow: Math.max(0, Math.min(selection.startRow, maxRow)),
    startColumn: Math.max(0, Math.min(selection.startColumn, maxColumn)),
    endRow: Math.max(0, Math.min(selection.endRow, maxRow)),
    endColumn: Math.max(0, Math.min(selection.endColumn, maxColumn)),
  };
}

export function isCellSelected(selection, row, column) {
  if (!selection) return false;
  return row >= selection.startRow && row <= selection.endRow
    && column >= selection.startColumn && column <= selection.endColumn;
}

export function selectionSize(selection) {
  if (!selection) return { rows: 0, columns: 0 };
  return {
    rows: selection.endRow - selection.startRow + 1,
    columns: selection.endColumn - selection.startColumn + 1,
  };
}

/**
 * Where a find should look.
 *
 * - `value`     the stored raw value, which is what the cell holds;
 * - `formula`   the formula expression itself, so `SUM` can be found inside `=SUM(A1:A4)`;
 * - `displayed` what the user sees, i.e. the value after the number format is applied.
 *
 * `value` is the default because it is the only one of the three that describes
 * the data rather than its presentation, and because replacing a displayed value
 * would write a formatted string back over a number.
 */
export const FIND_SEARCH_MODES = Object.freeze(['value', 'formula', 'displayed']);

/**
 * Builds the list of cells matching a query.
 *
 * @param {Array<object>} rows Loaded rows, each with `rowData` and `formulas`.
 * @param {string[]} columns Column order.
 * @param {string} query
 * @param {object} options
 * @param {boolean} options.caseSensitive
 * @param {boolean} options.wholeCell
 * @param {'value'|'formula'|'displayed'} options.searchIn
 * @param {(column: string, value: *) => string} [options.formatDisplayed]
 *   Renders a value the way the grid does, for `displayed` search.
 * @param {Set<number>|null} [options.hiddenRows] Row indexes the user has hidden.
 * @param {Set<number>|null} [options.filteredOut] Row indexes a filter excluded.
 * @returns {Array<{rowId:string,rowIndex:number,column:string,columnIndex:number,value:string,hasFormula:boolean}>}
 */
export function buildFindMatches(rows, columns, query, options = {}) {
  const text = String(query ?? '');
  if (!text) return [];
  const caseSensitive = Boolean(options.caseSensitive);
  const wholeCell = Boolean(options.wholeCell);
  const searchIn = FIND_SEARCH_MODES.includes(options.searchIn) ? options.searchIn : 'value';
  const hiddenRows = options.hiddenRows instanceof Set ? options.hiddenRows : null;
  const filteredOut = options.filteredOut instanceof Set ? options.filteredOut : null;
  const formatDisplayed = typeof options.formatDisplayed === 'function' ? options.formatDisplayed : null;
  const needle = caseSensitive ? text : text.toLocaleLowerCase('en-US');
  const matches = [];
  for (const row of rows || []) {
    // A user cannot see a hidden or filtered-out row, so finding it and jumping
    // to it would scroll to a cell that is not on screen. Respecting the view is
    // what makes the match list agree with what the user is looking at.
    if (hiddenRows && hiddenRows.has(row?.rowIndex)) continue;
    if (filteredOut && filteredOut.has(row?.rowIndex)) continue;
    for (const [columnIndex, column] of (columns || []).entries()) {
      const formula = typeof row?.formulas?.[column] === 'string' ? row.formulas[column] : '';
      const raw = row?.rowData?.[column];
      const stored = raw === null || raw === undefined ? '' : String(raw);
      let value;
      if (searchIn === 'formula') {
        value = formula;
      } else if (searchIn === 'displayed') {
        value = formatDisplayed ? String(formatDisplayed(column, raw) ?? '') : stored;
      } else {
        value = stored;
      }
      const haystack = caseSensitive ? value : value.toLocaleLowerCase('en-US');
      const found = wholeCell ? haystack === needle : haystack.includes(needle);
      if (found) {
        matches.push({
          rowId: row.id,
          rowIndex: row.rowIndex,
          column,
          columnIndex,
          value,
          // A formula cell is not the same target as a plain value cell, and the
          // difference decides whether a replacement is safe at all.
          hasFormula: formula !== '',
        });
      }
    }
  }
  return matches;
}

export function selectionMatrix(selection, rows, columns) {
  if (!selection) return [];
  const matrix = [];
  for (let rowIndex = selection.startRow; rowIndex <= selection.endRow; rowIndex += 1) {
    const row = rows[rowIndex];
    const line = [];
    for (let columnIndex = selection.startColumn; columnIndex <= selection.endColumn; columnIndex += 1) {
      const column = columns[columnIndex];
      line.push(row && column ? displayValue(row.rowData?.[column]) : '');
    }
    matrix.push(line);
  }
  return matrix;
}

export function applyPaste(selection, matrix, rows, columns, sourceSelection = null) {
  const updates = [];
  if (!selection || !Array.isArray(matrix) || matrix.length === 0) return updates;
  for (let offsetRow = 0; offsetRow < matrix.length; offsetRow += 1) {
    const rowIndex = selection.startRow + offsetRow;
    const row = rows[rowIndex];
    if (!row) continue;
    const line = matrix[offsetRow] || [];
    for (let offsetColumn = 0; offsetColumn < line.length; offsetColumn += 1) {
      const columnIndex = selection.startColumn + offsetColumn;
      const column = columns[columnIndex];
      if (!column) continue;
      const value = line[offsetColumn];
      const update = {
        rowId: row.id,
        rowIndex: row.rowIndex,
        column,
        columnIndex,
        value,
      };
      // A pasted formula keeps its relative references only if the shift is
      // applied. The source coordinates travel with the update so the server can
      // shift them, keeping a single implementation of the reference rules.
      if (isFormulaInput(value)) {
        const sourceRow = sourceSelection
          ? rows[sourceSelection.startRow + offsetRow]
          : null;
        update.formula = String(value).trim();
        if (sourceRow) update.sourceRowIndex = sourceRow.rowIndex;
        if (sourceSelection) update.sourceColumnIndex = sourceSelection.startColumn + offsetColumn;
      }
      updates.push(update);
    }
  }
  return updates;
}

export function buildReplaceUpdates(matches, replacement) {
  return (matches || []).map((match) => ({
    rowId: match.rowId,
    rowIndex: match.rowIndex,
    column: match.column,
    columnIndex: match.columnIndex,
    value: replacement,
  }));
}

/**
 * Builds replacements that cannot silently destroy a formula.
 *
 * This is the defect the Phase 3.7 review found in the shipped Find & Replace.
 * A cell holding a formula stores the expression in `formulas[column]` and its
 * raw value in `rowData[column]`. Writing a value with no `formula` field makes
 * the server `$unset` that expression, so "replace all" quietly deleted every
 * formula in a matched cell. The value looked fine afterwards, because the
 * recalculated result happened to be similar.
 *
 * The safe rule: a replacement may only change a cell's value when that cell has
 * no formula. A formula cell is reported as skipped and left exactly as it was,
 * so the user can see what was not changed and decide. In `formula` search mode
 * the expression itself is the target, and replacing it is the whole point.
 *
 * @param {Array<object>} matches From `buildFindMatches`.
 * @param {string} replacement
 * @param {object} options
 * @param {'value'|'formula'|'displayed'} options.searchIn
 * @returns {{updates: Array, skipped: Array<{rowId:string,rowIndex:number,column:string,reason:string}>}}
 */
export function buildSafeReplaceUpdates(matches, replacement, options = {}) {
  const searchIn = FIND_SEARCH_MODES.includes(options.searchIn) ? options.searchIn : 'value';
  const updates = [];
  const skipped = [];
  for (const match of matches || []) {
    if (match.hasFormula && searchIn !== 'formula') {
      skipped.push({
        rowId: match.rowId,
        rowIndex: match.rowIndex,
        column: match.column,
        reason: 'This cell holds a formula, so replacing its value would remove the formula.',
      });
      continue;
    }
    const update = {
      rowId: match.rowId,
      rowIndex: match.rowIndex,
      column: match.column,
      columnIndex: match.columnIndex,
      value: replacement,
    };
    if (searchIn === 'formula') {
      // Replacing inside a formula rewrites the expression, which is what the
      // user asked for by choosing formula search.
      update.formula = String(match.value).replace(
        new RegExp(escapeRegExp(String(options.query ?? '')), options.caseSensitive ? 'g' : 'gi'),
        replacement,
      );
      update.value = match.value;
    }
    updates.push(update);
  }
  return { updates, skipped };
}

/** Escapes a literal for use inside a RegExp. */
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The index of the previous match, wrapping around.
 *
 * @param {number} currentIndex
 * @param {number} count
 * @returns {number} -1 when there are no matches.
 */
export function previousMatchIndex(currentIndex, count) {
  const total = Number(count);
  if (!Number.isInteger(total) || total <= 0) return -1;
  const current = Number.isInteger(currentIndex) ? currentIndex : 0;
  return (current - 1 + total) % total;
}

export function rangeAddress(selection, columns) {
  if (!selection) return '';
  const start = `${columnLabel(selection.startColumn)}${selection.startRow + 1}`;
  const end = `${columnLabel(selection.endColumn)}${selection.endRow + 1}`;
  return start === end ? start : `${start}:${end}`;
}

export function nextSelection(selection, deltaRow, deltaColumn, rowCount, columnCount) {
  if (!selection) return selection;
  const maxRow = Math.max(0, rowCount - 1);
  const maxColumn = Math.max(0, columnCount - 1);
  const nextEndRow = Math.max(0, Math.min(selection.endRow + deltaRow, maxRow));
  const nextEndColumn = Math.max(0, Math.min(selection.endColumn + deltaColumn, maxColumn));
  return { ...selection, endRow: nextEndRow, endColumn: nextEndColumn };
}

/**
 * Best-effort type inference for the loaded rows of one column.
 *
 * This only decides which filter operators the menu offers for that column; the
 * server re-validates the condition against its own detected type, so a wrong
 * guess here can never make an invalid filter execute.
 *
 * @param {Array<object>} rows  Rows currently loaded in the grid.
 * @param {string} column  Column name.
 * @returns {'number'|'date'|'boolean'|'string'} Inferred type.
 */
export function inferColumnType(rows = [], column = '') {
  let hasNumber = false;
  let hasDate = false;
  let hasBoolean = false;
  let hasText = false;
  for (const row of rows) {
    const value = row?.rowData?.[column];
    if (value === null || value === undefined || String(value).trim() === '') continue;
    if (typeof value === 'number' || (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim()))) {
      hasNumber = true;
    } else if (typeof value === 'boolean') {
      hasBoolean = true;
    } else if (/^\d{4}-\d{2}-\d{2}/.test(String(value).trim())) {
      hasDate = true;
    } else {
      hasText = true;
    }
  }
  if (hasBoolean && !hasNumber && !hasText && !hasDate) return 'boolean';
  if (hasDate && !hasNumber && !hasText && !hasBoolean) return 'date';
  if (hasNumber && !hasDate && !hasText && !hasBoolean) return 'number';
  return 'string';
}
