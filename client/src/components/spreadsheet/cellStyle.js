/**
 * Cell formatting on the client.
 *
 * Formatting is presentation. It is stored beside `rowData` and `formulas` on a
 * row, keyed by column name, so a style can never overwrite an imported value or
 * a formula, and it follows the row's own id through sorting, filtering and
 * pagination.
 *
 * Only non-default values are kept: a property set back to its default is
 * deleted, so an untouched cell carries no formatting at all. A patch value of
 * `false` or `null` means "remove this property".
 *
 * The family and size lists here are the client half of the contract; the server
 * validates the same values in `server/src/services/cellFormat.js`.
 */

/** Font families offered by the ribbon, by stable id, with the stack to render. */
export const FONT_FAMILIES = Object.freeze([
  { value: 'inter', label: 'Inter', stack: "'Inter', system-ui, sans-serif" },
  { value: 'calibri', label: 'Calibri', stack: "'Calibri', 'Segoe UI', sans-serif" },
  { value: 'arial', label: 'Arial', stack: "'Arial', Helvetica, sans-serif" },
  { value: 'consolas', label: 'Consolas', stack: "'Consolas', 'Courier New', monospace" },
]);

export const FONT_SIZES = Object.freeze([8, 9, 10, 11, 12, 14, 16, 18, 24]);

/**
 * A small, legible palette for the dark theme. Deliberately not the full
 * spectrum: a colour picker with hundreds of choices is clutter in a compact
 * ribbon, and a custom `<input type="color">` covers anything else.
 */
export const PALETTE = Object.freeze([
  { value: '#e8e8f0', label: 'Default text' },
  { value: '#e8b64c', label: 'Gold' },
  { value: '#7a4cff', label: 'Violet' },
  { value: '#19c8ee', label: 'Cyan' },
  { value: '#3ddc97', label: 'Green' },
  { value: '#ff7a7a', label: 'Red' },
  { value: '#ff9f43', label: 'Orange' },
  { value: '#ffffff', label: 'White' },
  { value: '#0d0d17', label: 'Ink' },
  { value: '#1f2b4d', label: 'Deep navy' },
  { value: '#2a1b4d', label: 'Deep violet' },
  { value: '#123a2a', label: 'Deep green' },
]);

/** Properties this phase understands. Mirrors the server's STYLE_KEYS. */
export const STYLE_KEYS = Object.freeze([
  'fontFamily',
  'fontSize',
  'bold',
  'italic',
  'underline',
  'strike',
  'fontColor',
  'fillColor',
]);

/** A patch that clears every style property, returning a cell to its default. */
export const RESET_STYLE_PATCH = Object.freeze({
  fontFamily: null,
  fontSize: null,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  fontColor: null,
  fillColor: null,
});

/** Folds a patch into an existing style, dropping properties set back to default. */
export function mergeStyle(existing, patch = {}) {
  const merged = { ...(existing || {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (!STYLE_KEYS.includes(key)) continue;
    if (value === null || value === undefined || value === false) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

/** True when a cell carries no formatting at all. */
export function isEmptyStyle(style) {
  return !style || typeof style !== 'object' || Object.keys(style).length === 0;
}

/**
 * Flips a boolean style property.
 *
 * @returns {object} the patch to send, e.g. `{ bold: true }` or `{ bold: false }`.
 */
export function toggleStylePatch(existing, key) {
  const current = Boolean(existing?.[key]);
  return { [key]: !current };
}

/**
 * Memoised CSS for a stored style object.
 *
 * The grid calls `styleToCss` for every rendered cell on every render, and a
 * row's style object is stable until that row is formatted again. Caching by
 * object identity keeps a large worksheet from re-allocating the same inline
 * style objects on each scroll or selection change. Formatting a row replaces
 * its style object, so the cache can never serve a stale style.
 */
const cssCache = new WeakMap();

/**
 * Translates a stored style into an inline CSS object for the grid.
 *
 * Returns `undefined` rather than an empty object so React does not create a
 * style attribute on every unformatted cell.
 *
 * @param {object|null|undefined} style
 * @returns {object|undefined}
 */
export function styleToCss(style) {
  if (isEmptyStyle(style)) return undefined;
  const cached = cssCache.get(style);
  if (cached) return cached;
  const css = {};
  if (style.fontFamily) {
    const family = FONT_FAMILIES.find((entry) => entry.value === style.fontFamily);
    if (family) css.fontFamily = family.stack;
  }
  if (Number.isInteger(style.fontSize)) css.fontSize = `${style.fontSize}px`;
  if (style.bold) css.fontWeight = 700;
  if (style.italic) css.fontStyle = 'italic';
  if (style.underline && style.strike) css.textDecoration = 'underline line-through';
  else if (style.underline) css.textDecoration = 'underline';
  else if (style.strike) css.textDecoration = 'line-through';
  if (style.fontColor) css.color = style.fontColor;
  if (style.fillColor) css.backgroundColor = style.fillColor;
  if (Object.keys(css).length === 0) return undefined;
  cssCache.set(style, css);
  return css;
}

/**
 * Builds one formatting update per cell in a selection.
 *
 * The patch is sent verbatim; the server merges it into whatever each cell
 * already carries, so applying a colour to a range never erases a font family
 * that only some of those cells have.
 *
 * @param {object} selection  { startRow, startColumn, endRow, endColumn }
 * @param {Array<object>} rows      Rows in display order.
 * @param {Array<string>} columns   Column names in display order.
 * @param {object} patch
 * @returns {Array<object>}
 */
export function buildFormattingUpdates(selection, rows, columns, patch) {
  const updates = [];
  if (!selection || isEmptyStyle(patch)) return updates;
  for (let rowIndex = selection.startRow; rowIndex <= selection.endRow; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!row) continue;
    for (let columnIndex = selection.startColumn; columnIndex <= selection.endColumn; columnIndex += 1) {
      const column = columns[columnIndex];
      if (!column) continue;
      updates.push({ rowId: row.id, rowIndex: row.rowIndex, column, columnIndex, style: patch });
    }
  }
  return updates;
}

/**
 * Whether every cell in a selection already has a boolean property.
 *
 * This is what makes a toggle behave like a spreadsheet: turning bold on for a
 * range where some cells are already bold makes all of them bold, and turning it
 * off only happens once all of them are bold.
 *
 * @returns {boolean}
 */
export function allCellsHave(selection, rows, columns, key) {
  if (!selection) return false;
  for (let rowIndex = selection.startRow; rowIndex <= selection.endRow; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!row) continue;
    for (let columnIndex = selection.startColumn; columnIndex <= selection.endColumn; columnIndex += 1) {
      const column = columns[columnIndex];
      if (!column) continue;
      if (!row.formatting?.[column]?.[key]) return false;
    }
  }
  return true;
}

/** The style of the cell under the end of a selection, or an empty style. */
export function selectionStyle(selection, rows, columns) {
  if (!selection) return {};
  const row = rows?.[selection.endRow];
  const column = columns?.[selection.endColumn];
  if (!row || !column) return {};
  return row.formatting?.[column] || {};
}

/**
 * A patch that makes a cell's style exactly `style`, removing every property the
 * source does not carry.
 *
 * Used by paste: copying a bold-only cell over a red-filled cell must leave the
 * destination bold and unfilled, not bold and still red.
 *
 * @param {object} style
 * @returns {object}
 */
export function replaceStylePatch(style = {}) {
  const patch = {};
  for (const key of STYLE_KEYS) {
    patch[key] = style[key] === undefined ? null : style[key];
  }
  return patch;
}

/**
 * The formatting of every cell in a selection, as a matrix aligned with the
 * value matrix produced by `selectionMatrix`.
 *
 * @returns {Array<Array<object>>}
 */
export function selectionStyleMatrix(selection, rows, columns) {
  const matrix = [];
  if (!selection) return matrix;
  for (let rowIndex = selection.startRow; rowIndex <= selection.endRow; rowIndex += 1) {
    const row = rows[rowIndex];
    const line = [];
    for (let columnIndex = selection.startColumn; columnIndex <= selection.endColumn; columnIndex += 1) {
      const column = columns[columnIndex];
      line.push(row && column ? (row.formatting?.[column] || {}) : {});
    }
    matrix.push(line);
  }
  return matrix;
}

/**
 * Builds formatting updates for a paste, mapping the copied style matrix onto
 * the target range by offset.
 *
 * An empty source style clears the destination's formatting, so pasting plain
 * text over a styled cell does not silently leave the old style behind.
 *
 * @param {object} selection  Target range.
 * @param {Array<Array<object>>} styleMatrix  Copied styles.
 * @param {Array<object>} rows
 * @param {Array<string>} columns
 * @returns {Array<object>}
 */
export function buildPasteFormattingUpdates(selection, styleMatrix, rows, columns) {
  const updates = [];
  if (!selection || !Array.isArray(styleMatrix) || styleMatrix.length === 0) return updates;
  for (let offsetRow = 0; offsetRow < styleMatrix.length; offsetRow += 1) {
    const row = rows[selection.startRow + offsetRow];
    if (!row) continue;
    const line = styleMatrix[offsetRow] || [];
    for (let offsetColumn = 0; offsetColumn < line.length; offsetColumn += 1) {
      const columnIndex = selection.startColumn + offsetColumn;
      const column = columns[columnIndex];
      if (!column) continue;
      updates.push({
        rowId: row.id,
        rowIndex: row.rowIndex,
        column,
        columnIndex,
        style: replaceStylePatch(line[offsetColumn] || {}),
      });
    }
  }
  return updates;
}
