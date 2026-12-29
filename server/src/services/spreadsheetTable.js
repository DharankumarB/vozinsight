/**
 * Worksheet tables (Phase 3.7, Feature A).
 *
 * A table is a named rectangle over the worksheet's own cells. It adds identity,
 * a header row and a style preset to a range — and nothing else. The cells keep
 * their values, their formulas and their permanent formatting exactly as they
 * were, and deleting a table deletes the definition and never a value.
 *
 * A table is deliberately *not* a data structure of its own. VozGrid stores rows
 * and columns; a table names a region of them. That is what makes "delete the
 * table without deleting the values" a one-line operation rather than a
 * migration, and what keeps a table from drifting out of step with the cells it
 * describes.
 *
 * Structured references (`Table1[Revenue]`) are NOT supported. The formula engine
 * resolves cell references and ranges against a single worksheet's stored values
 * and has no notion of a named table, so a reference like `Table1[Revenue]` would
 * have to be rewritten before the engine saw it. That rewrite needs the engine to
 * accept an alias for a range, which it does not. This module therefore stores
 * the table name and its range — the foundation a future engine needs — and says
 * plainly that the reference itself does not resolve.
 */

import { ruleError } from './ruleError.js';

export const TABLE_STYLE_PRESETS = Object.freeze([
  'none',
  'light1',
  'light2',
  'light3',
  'medium1',
  'medium2',
  'medium3',
  'dark1',
  'dark2',
  'dark3',
]);

export const MAX_TABLES_PER_SHEET = 50;
export const MAX_TABLE_NAME_LENGTH = 255;
export const MAX_TABLE_RANGE_CELLS = 500000;

/** Excel's own rule: a name is not a valid table name if it looks like a cell. */
const CELL_LIKE_NAME = /^[A-Za-z]{1,3}\d{1,7}$/;
/** Excel's other cell-reference style, `R1C1`. */
const R1C1_LIKE_NAME = /^[Rr]\d+[Cc]\d+$/;
/** A name may not begin with a digit, and may not contain a space or punctuation. */
const INVALID_NAME_CHARACTER = /[^A-Za-z0-9_.\\]/;

/**
 * Validates a table name.
 *
 * The rules are Excel's, because a user moving a table between VozGrid and a
 * workbook expects the same name to be accepted by both. A name that looks like
 * a cell reference (`A1`) is refused: it would make every formula that mentions
 * it ambiguous.
 *
 * @param {string} name
 * @returns {string} A message, or an empty string when the name is valid.
 */
export function validateTableName(name) {
  const value = String(name ?? '').trim();
  if (value === '') return 'Enter a table name.';
  if (value.length > MAX_TABLE_NAME_LENGTH) {
    return `A table name may be at most ${MAX_TABLE_NAME_LENGTH} characters.`;
  }
  if (CELL_LIKE_NAME.test(value) || R1C1_LIKE_NAME.test(value)) {
    return 'A table name cannot look like a cell reference, such as A1 or R1C1.';
  }
  if (INVALID_NAME_CHARACTER.test(value)) {
    return 'A table name may contain letters, numbers, underscores and periods only.';
  }
  if (/^\d/.test(value)) return 'A table name must begin with a letter or an underscore.';
  if (/^(true|false)$/i.test(value)) return 'A table name cannot be True or False.';
  return '';
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Two rectangles overlap when they share any cell.
 *
 * Overlapping tables are refused: Excel does not allow them, and allowing them
 * here would make "which table does this cell belong to" ambiguous for sorting,
 * filtering and any future structured reference.
 *
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
export function tableRangesOverlap(a, b, columns = []) {
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  // Rows compare as numbers. Columns compare as POSITIONS in the worksheet's
  // column order, never as strings: comparing names lexicographically would make
  // 'Name'..'Revenue' appear to overlap 'Premium'..'Region' purely because
  // 'Premium' sorts after 'Name'.
  const aFrom = columns.indexOf(a.startColumn);
  const aTo = columns.indexOf(a.endColumn);
  const bFrom = columns.indexOf(b.startColumn);
  const bTo = columns.indexOf(b.endColumn);
  if (aFrom === -1 || aTo === -1 || bFrom === -1 || bTo === -1) return false;
  return a.startRow <= b.endRow
    && b.startRow <= a.endRow
    && Math.min(aFrom, aTo) <= Math.max(bFrom, bTo)
    && Math.min(bFrom, bTo) <= Math.max(aFrom, aTo);
}

/**
 * Sanitises one table definition.
 *
 * @param {object} table
 * @param {string[]} columns The sheet's column order.
 * @param {object[]} existing Other tables on the sheet, to check overlap.
 * @returns {object}
 */
export function sanitizeTable(table, columns = [], existing = []) {
  if (!isPlainObject(table)) throw ruleError('A table must be an object.');

  const id = typeof table.id === 'string' && table.id.trim() !== '' ? table.id.trim() : null;
  if (!id) throw ruleError('A table needs an id.');
  if (id.length > 64) throw ruleError('A table id may be at most 64 characters.');

  const nameMessage = validateTableName(table.name);
  if (nameMessage) throw ruleError(nameMessage);

  const startRow = Number(table.startRow);
  const endRow = Number(table.endRow);
  if (!Number.isInteger(startRow) || !Number.isInteger(endRow) || startRow < 0 || endRow < startRow) {
    throw ruleError('A table needs a valid row range.');
  }
  if (typeof table.startColumn !== 'string' || typeof table.endColumn !== 'string') {
    throw ruleError('A table needs a column range.');
  }
  const from = columns.indexOf(table.startColumn);
  const to = columns.indexOf(table.endColumn);
  if (from === -1 || to === -1) throw ruleError('A table refers to a column that is not in this sheet.');
  if (from > to) throw ruleError('A table start column must not come after its end column.');
  if ((endRow - startRow + 1) * (to - from + 1) > MAX_TABLE_RANGE_CELLS) {
    throw ruleError(`A table may cover at most ${MAX_TABLE_RANGE_CELLS} cells.`);
  }

  const clean = {
    id,
    name: String(table.name).trim(),
    startRow,
    endRow,
    startColumn: table.startColumn,
    endColumn: table.endColumn,
    hasHeaders: table.hasHeaders !== false,
    style: TABLE_STYLE_PRESETS.includes(table.style) ? table.style : 'medium2',
    showRowStripes: table.showRowStripes !== false,
    showColumnStripes: table.showColumnStripes === true,
    showFirstColumn: table.showFirstColumn === true,
    showLastColumn: table.showLastColumn === true,
    autoFilter: table.autoFilter !== false,
  };

  for (const other of existing) {
    if (other.id === clean.id) continue;
    if (tableRangesOverlap(clean, other, columns)) {
      throw ruleError(`The table "${clean.name}" overlaps the existing table "${other.name}".`);
    }
  }

  return clean;
}

/**
 * Sanitises a whole table list.
 *
 * Names are unique case-insensitively across the sheet, which is the scope Excel
 * uses. A duplicate name is refused rather than renamed: silently changing a
 * user's table name would break any formula or reference they wrote.
 */
export function sanitizeTables(tables, columns = []) {
  if (tables === null || tables === undefined) return [];
  if (!Array.isArray(tables)) throw ruleError('Tables must be a list.');
  if (tables.length > MAX_TABLES_PER_SHEET) {
    throw ruleError(`At most ${MAX_TABLES_PER_SHEET} tables may be defined on one worksheet.`);
  }
  const seenIds = new Set();
  const seenNames = new Set();
  const clean = [];
  for (const table of tables) {
    // Identity is checked before geometry. A duplicate name is the more
    // fundamental problem, and reporting "overlaps" for it would send the user
    // looking for a range conflict that is not the real issue.
    const rawId = typeof table?.id === 'string' ? table.id.trim() : '';
    const rawName = typeof table?.name === 'string' ? table.name.trim().toLowerCase() : '';
    if (rawId !== '' && seenIds.has(rawId)) throw ruleError(`A table with the id "${rawId}" already exists.`);
    if (rawName !== '' && seenNames.has(rawName)) {
      throw ruleError(`A table named "${String(table.name).trim()}" already exists.`);
    }
    const normalised = sanitizeTable(table, columns, clean);
    seenIds.add(normalised.id);
    seenNames.add(normalised.name.toLowerCase());
    clean.push(normalised);
  }
  return clean;
}

/** Does a table cover this cell? */
export function tableCoversCell(table, column, rowIndex, columns = []) {
  if (!isPlainObject(table)) return false;
  if (!Number.isInteger(rowIndex)) return false;
  if (rowIndex < table.startRow || rowIndex > table.endRow) return false;
  const at = columns.indexOf(column);
  const from = columns.indexOf(table.startColumn);
  const to = columns.indexOf(table.endColumn);
  if (at === -1 || from === -1 || to === -1) return false;
  return at >= Math.min(from, to) && at <= Math.max(from, to);
}

/** The table a cell belongs to, or null. */
export function tableForCell(tables, column, rowIndex, columns = []) {
  if (!Array.isArray(tables)) return null;
  return tables.find((table) => tableCoversCell(table, column, rowIndex, columns)) || null;
}

/**
 * Resolves a table by name, case-insensitively.
 *
 * This is the foundation a structured reference would build on. It resolves the
 * *name* to a definition; it does not make `Table1[Revenue]` evaluate, because
 * the formula engine has no table concept. See the module note.
 */
export function resolveTableByName(tables, name) {
  if (!Array.isArray(tables)) return null;
  const wanted = String(name ?? '').trim().toLowerCase();
  if (wanted === '') return null;
  return tables.find((table) => table.name.toLowerCase() === wanted) || null;
}

/**
 * The columns of a table, in worksheet order.
 */
export function tableColumns(table, columns = []) {
  if (!isPlainObject(table)) return [];
  const from = columns.indexOf(table.startColumn);
  const to = columns.indexOf(table.endColumn);
  if (from === -1 || to === -1) return [];
  return columns.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/**
 * Expands a table by one row or column, if the neighbour is part of the sheet.
 *
 * Expansion is what happens when a user types into the row just below a table.
 * It is refused when the table already reaches the sheet's edge, or when the
 * extra cells would overlap another table — expanding into a neighbour would make
 * the two definitions ambiguous.
 *
 * @param {object} table
 * @param {object} input
 * @returns {object} A new table definition; the input is not mutated.
 */
export function expandTable(table, { columns = [], rowCount = 0, existing = [], direction = 'down' }) {
  const next = { ...table };
  if (direction === 'down') {
    if (next.endRow + 1 > rowCount - 1) {
      throw ruleError('The table already reaches the last row of the worksheet.');
    }
    next.endRow += 1;
  } else if (direction === 'up') {
    if (next.startRow - 1 < 0) throw ruleError('The table already reaches the first row of the worksheet.');
    next.startRow -= 1;
  } else if (direction === 'right') {
    const to = columns.indexOf(next.endColumn);
    if (to === -1 || to + 1 > columns.length - 1) {
      throw ruleError('The table already reaches the last column of the worksheet.');
    }
    next.endColumn = columns[to + 1];
  } else if (direction === 'left') {
    const from = columns.indexOf(next.startColumn);
    if (from <= 0) throw ruleError('The table already reaches the first column of the worksheet.');
    next.startColumn = columns[from - 1];
  } else {
    throw ruleError(`Unknown expansion direction: ${direction}.`);
  }
  return sanitizeTable(next, columns, existing.filter((other) => other.id !== next.id));
}

/**
 * The presentation a table contributes to one cell.
 *
 * This is the visual half of a table: a header row, banded rows, and emphasis on
 * the first or last column. It is computed, never stored, and it is layered under
 * the permanent style — a table must not be able to repaint a cell the user has
 * explicitly formatted.
 *
 * @param {object} table
 * @param {string} column
 * @param {number} rowIndex
 * @param {string[]} columns
 * @returns {object} A partial style, possibly empty.
 */
export function tableStyleForCell(table, column, rowIndex, columns = []) {
  if (!tableCoversCell(table, column, rowIndex, columns)) return {};
  const style = {};

  if (table.hasHeaders && rowIndex === table.startRow) {
    style.fontWeight = 600;
    style.isTableHeader = true;
    return style;
  }

  if (table.showFirstColumn && column === table.startColumn) style.fontWeight = 600;
  if (table.showLastColumn && column === table.endColumn) style.fontWeight = 600;

  if (table.showRowStripes && table.hasHeaders) {
    // Stripe by position within the table's data, not by absolute row index, so
    // the banding stays even when a table starts partway down the sheet.
    const offset = rowIndex - table.startRow - 1;
    if (offset % 2 === 1) style.isTableStripe = true;
  }
  if (table.showColumnStripes) {
    const at = columns.indexOf(column);
    const from = Math.min(columns.indexOf(table.startColumn), columns.indexOf(table.endColumn));
    if ((at - from) % 2 === 1) style.isTableStripe = true;
  }
  return style;
}

/**
 * Documented limitations of the table feature.
 */
export const TABLE_LIMITATIONS = Object.freeze({
  structuredReferences: false,
  reason: 'A structured reference such as Table1[Revenue] would have to be rewritten into a range before the formula engine evaluated it. '
    + 'The engine resolves cell references and ranges against one worksheet\'s stored values and has no alias for a named table, so the reference does not resolve. '
    + 'The table name and range are stored, which is the foundation a future engine would need.',
});
