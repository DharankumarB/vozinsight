/**
 * Pure spreadsheet helpers shared by the grid, find/replace, clipboard, and
 * selection code. Everything here is deterministic and unit-tested; no React
 * or browser APIs are used.
 */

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
 * The value a cell should display: a formula's calculated result when the cell
 * holds one, otherwise the raw stored value. A formula whose result is not yet
 * known shows a blank rather than a fabricated number.
 */
export function cellDisplayValue(row, column, formulaValues = {}) {
  const formula = row?.formulas?.[column];
  if (typeof formula === 'string' && formula.trim() !== '') {
    const computed = formulaValues?.[row?.id]?.[column];
    if (computed === undefined || computed === null) return '';
    return String(computed);
  }
  return displayValue(row?.rowData?.[column]);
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

export function buildFindMatches(rows, columns, query, options = {}) {
  const text = String(query ?? '');
  if (!text) return [];
  const caseSensitive = Boolean(options.caseSensitive);
  const wholeCell = Boolean(options.wholeCell);
  const needle = caseSensitive ? text : text.toLocaleLowerCase('en-US');
  const matches = [];
  for (const row of rows || []) {
    for (const [columnIndex, column] of (columns || []).entries()) {
      const raw = row?.rowData?.[column];
      const value = raw === null || raw === undefined ? '' : String(raw);
      const haystack = caseSensitive ? value : value.toLocaleLowerCase('en-US');
      const found = wholeCell ? haystack === needle : haystack.includes(needle);
      if (found) {
        matches.push({
          rowId: row.id,
          rowIndex: row.rowIndex,
          column,
          columnIndex,
          value,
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
