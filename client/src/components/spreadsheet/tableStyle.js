/**
 * Table presentation in the grid.
 *
 * This is the client half of the server's `tableStyleForCell`: the same rules about
 * which row is a header and which row is banded, expressed as CSS. They are kept in
 * step by a test that feeds both the same table and compares the markers.
 *
 * **Table presentation layers UNDER the permanent style.** A cell's own formatting
 * is what the user applied, and it always wins; the table only fills in what the
 * cell does not set. That ordering is why a table can be deleted without touching a
 * single value — it never owned any of them.
 *
 * Banded rows are computed from the offset *within the table*, not from the absolute
 * row index, so a table that starts partway down a sheet still alternates evenly.
 */

/** The banding tint for each preset, in the theme's dark violet family. */
const PRESET_BANDS = Object.freeze({
  none: null,
  light1: 'rgba(122, 76, 255, 0.06)',
  light2: 'rgba(122, 76, 255, 0.09)',
  light3: 'rgba(122, 76, 255, 0.12)',
  medium1: 'rgba(122, 76, 255, 0.15)',
  medium2: 'rgba(122, 76, 255, 0.18)',
  medium3: 'rgba(122, 76, 255, 0.22)',
  dark1: 'rgba(122, 76, 255, 0.26)',
  dark2: 'rgba(122, 76, 255, 0.30)',
  dark3: 'rgba(122, 76, 255, 0.34)',
});

/** The header tint, which is stronger than the banding. */
const PRESET_HEADERS = Object.freeze({
  none: null,
  light1: 'rgba(122, 76, 255, 0.16)',
  light2: 'rgba(122, 76, 255, 0.20)',
  light3: 'rgba(122, 76, 255, 0.24)',
  medium1: 'rgba(122, 76, 255, 0.30)',
  medium2: 'rgba(122, 76, 255, 0.34)',
  medium3: 'rgba(122, 76, 255, 0.40)',
  dark1: 'rgba(122, 76, 255, 0.46)',
  dark2: 'rgba(122, 76, 255, 0.52)',
  dark3: 'rgba(122, 76, 255, 0.58)',
});

/** The column name -> position map, built once per render. */
function columnIndex(columns) {
  return new Map((columns || []).map((column, position) => [column, position]));
}

/** True when a table's rectangle covers a cell. */
export function tableCoversCell(table, column, rowIndex, columns = []) {
  if (!table) return false;
  const index = columnIndex(columns);
  const at = index.get(column);
  const from = index.get(table.startColumn);
  const to = index.get(table.endColumn);
  if (at === undefined || from === undefined || to === undefined) return false;
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  if (at < low || at > high) return false;
  const startRow = Math.min(table.startRow, table.endRow);
  const endRow = Math.max(table.startRow, table.endRow);
  return rowIndex >= startRow && rowIndex <= endRow;
}

/**
 * The first table covering a cell, or null.
 *
 * Tables may not overlap — the server refuses that — so "first" is the only one.
 */
export function tableForCell(tables, column, rowIndex, columns = []) {
  for (const table of tables || []) {
    if (tableCoversCell(table, column, rowIndex, columns)) return table;
  }
  return null;
}

/**
 * The presentation markers a table gives a cell, mirroring the server's shape.
 *
 * @returns {{fontWeight?:number,isTableHeader?:boolean,isTableStripe?:boolean}}
 */
export function tableMarkers(table, column, rowIndex, columns = []) {
  if (!tableCoversCell(table, column, rowIndex, columns)) return {};
  const markers = {};

  if (table.hasHeaders && rowIndex === table.startRow) {
    markers.fontWeight = 600;
    markers.isTableHeader = true;
    return markers;
  }

  if (table.showFirstColumn && column === table.startColumn) markers.fontWeight = 600;
  if (table.showLastColumn && column === table.endColumn) markers.fontWeight = 600;

  if (table.showRowStripes && table.hasHeaders) {
    // Offset within the table's data, not the absolute row index.
    const offset = rowIndex - table.startRow - 1;
    if (offset % 2 === 1) markers.isTableStripe = true;
  }
  if (table.showColumnStripes) {
    const index = columnIndex(columns);
    const at = index.get(column);
    const from = Math.min(index.get(table.startColumn) ?? 0, index.get(table.endColumn) ?? 0);
    if (at !== undefined && (at - from) % 2 === 1) markers.isTableStripe = true;
  }
  return markers;
}

/**
 * The CSS a table contributes to a cell.
 *
 * Returns an empty object for a cell outside any table, so callers can spread the
 * result unconditionally.
 *
 * @param {object|null} table
 * @param {string} column
 * @param {number} rowIndex
 * @param {string[]} columns
 * @returns {object}
 */
export function tableCssForCell(table, column, rowIndex, columns = []) {
  if (!table) return {};
  const markers = tableMarkers(table, column, rowIndex, columns);
  if (Object.keys(markers).length === 0) return {};

  const css = {};
  const preset = table.style || 'medium2';

  if (markers.fontWeight) css.fontWeight = markers.fontWeight;

  if (markers.isTableHeader) {
    const header = PRESET_HEADERS[preset];
    if (header) css.background = header;
    // The header row is what a reader scans, so it carries a bottom rule.
    css.borderBottom = '1px solid rgba(122, 76, 255, 0.45)';
  } else if (markers.isTableStripe) {
    const band = PRESET_BANDS[preset];
    if (band) css.background = band;
  }

  return css;
}

/**
 * The combined presentation for a cell, in the order the contract requires.
 *
 *   table  ->  permanent  ->  conditional
 *
 * Table presentation fills in what nothing else sets; the user's own formatting
 * overrides it; a matching conditional rule overrides both, because a highlight
 * that lost to an existing fill would be invisible exactly when it matters most.
 *
 * Kept as its own function so the ordering is stated once, in a test, rather than
 * being implicit in a spread somewhere in the grid's render loop.
 *
 * @param {object|null} tableCss the table's contribution, already as CSS
 * @param {object|null} permanentCss the cell's own stored formatting, as CSS
 * @param {object|null} conditionalCss a matching rule's contribution, as CSS
 * @returns {object}
 */
export function combinedCellCss(tableCss, permanentCss, conditionalCss) {
  return {
    ...(tableCss || {}),
    ...(permanentCss || {}),
    ...(conditionalCss || {}),
  };
}
