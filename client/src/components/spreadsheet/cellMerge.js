/**
 * Merged-cell geometry for the grid.
 *
 * The server owns the stored list (`sheet.mergedRanges`, addressed by the row's
 * immutable `rowIndex` and by column name); this module is the client half of
 * the same contract, so the grid and the XLSX writer agree on what a rectangle
 * covers without either of them guessing.
 *
 * The one rule that matters for rendering: a merge hides the cells it covers but
 * never deletes them, so the grid simply draws the anchor's value across the
 * rectangle and skips the covered cells. Unmerging puts every cell back.
 */

/**
 * The key a merge lookup is built from.
 *
 * @param {number} rowIndex dataset row position, stable across sorting
 * @param {string} column column name
 */
export function mergeKey(rowIndex, column) {
  return `${rowIndex}|${column}`;
}

/**
 * Maps every cell a merge touches to the rectangle that owns it.
 *
 * The anchor maps to itself with the span it must occupy; each covered cell maps
 * to the same rectangle with `covered: true`, which is how the grid knows to
 * skip it.
 *
 * @param {Array<{startRow:number,endRow:number,startColumn:string,endColumn:string}>} ranges
 * @param {string[]} columns worksheet columns in display order
 * @returns {Map<string, {anchor:{rowIndex:number,column:string},rowSpan:number,colSpan:number,covered:boolean,range:object}>}
 */
export function buildMergeLookup(ranges, columns) {
  const lookup = new Map();
  const list = Array.isArray(columns) ? columns.map(String) : [];
  const index = new Map(list.map((column, position) => [column, position]));
  for (const range of Array.isArray(ranges) ? ranges : []) {
    if (!range || typeof range !== 'object') continue;
    const start = index.get(String(range.startColumn));
    const end = index.get(String(range.endColumn));
    const startRow = Number(range.startRow);
    const endRow = Number(range.endRow);
    if (start === undefined || end === undefined) continue;
    if (!Number.isInteger(startRow) || !Number.isInteger(endRow) || endRow < startRow) continue;
    const rowSpan = endRow - startRow + 1;
    const colSpan = end - start + 1;
    for (let row = startRow; row <= endRow; row += 1) {
      for (let position = start; position <= end; position += 1) {
        const column = list[position];
        const isAnchor = row === startRow && position === start;
        lookup.set(mergeKey(row, column), {
          anchor: { rowIndex: startRow, column: range.startColumn },
          rowSpan,
          colSpan,
          covered: !isAnchor,
          range,
        });
      }
    }
  }
  return lookup;
}

/**
 * How many *visible* columns a merge spans.
 *
 * A hidden column inside a merge must not leave a gap, so the span is the count
 * of columns the grid actually draws between the merge's first and last column.
 *
 * @param {object} range
 * @param {string[]} columns all worksheet columns
 * @param {string[]} visibleColumns columns the grid draws
 */
export function visibleColumnSpan(range, columns, visibleColumns) {
  const index = new Map((columns || []).map((column, position) => [String(column), position]));
  const start = index.get(String(range.startColumn));
  const end = index.get(String(range.endColumn));
  if (start === undefined || end === undefined) return 1;
  return (visibleColumns || []).filter((column) => {
    const position = index.get(String(column));
    return position !== undefined && position >= start && position <= end;
  }).length || 1;
}

/**
 * The range a selection describes, for the merge commands.
 *
 * @param {object} selection { startRow, startColumn, endRow, endColumn } in display order
 * @param {Array<object>} rows display-ordered rows
 * @param {string[]} columns display-ordered columns
 * @returns {{startRow:number,endRow:number,startColumn:string,endColumn:string}|null}
 */
export function selectionMergeRange(selection, rows, columns) {
  if (!selection || !Array.isArray(rows) || !Array.isArray(columns)) return null;
  const first = rows[selection.startRow];
  const last = rows[selection.endRow];
  if (!first || !last) return null;
  // A selection dragged backwards is normalised, so the rectangle is always
  // described top-left to bottom-right whatever direction it was drawn in.
  const from = Math.min(selection.startColumn, selection.endColumn);
  const to = Math.max(selection.startColumn, selection.endColumn);
  const startColumn = columns[from];
  const endColumn = columns[to];
  if (startColumn === undefined || endColumn === undefined) return null;
  const startRow = Math.min(first.rowIndex, last.rowIndex);
  const endRow = Math.max(first.rowIndex, last.rowIndex);
  return {
    startRow,
    endRow,
    startColumn,
    endColumn,
  };
}

/**
 * The merge a cell belongs to, if any.
 *
 * @param {Map} lookup from {@link buildMergeLookup}
 * @param {number} rowIndex
 * @param {string} column
 */
export function mergeAt(lookup, rowIndex, column) {
  if (!lookup) return null;
  return lookup.get(mergeKey(rowIndex, column)) || null;
}

/** True when the range is a single cell, which cannot be merged. */
export function isSingleCellRange(range) {
  if (!range) return true;
  return range.startRow === range.endRow && range.startColumn === range.endColumn;
}

/** True when two ranges describe the same rectangle. */
export function sameMergeRange(a, b) {
  if (!a || !b) return false;
  return a.startRow === b.startRow
    && a.endRow === b.endRow
    && a.startColumn === b.startColumn
    && a.endColumn === b.endColumn;
}

/**
 * The rectangles in `ranges` that overlap `range`.
 *
 * @param {Array<object>} ranges existing merges
 * @param {object} range the rectangle about to be written
 * @param {string[]} columns worksheet columns in display order
 */
export function overlappingRanges(ranges, range, columns) {
  if (!Array.isArray(ranges) || !range) return [];
  const index = columnIndex(columns);
  return ranges.filter((candidate) => rangesOverlap(candidate, range, index));
}

/**
 * True when two rectangles share at least one cell.
 *
 * Columns are compared by their position on screen, never by their name:
 * comparing names would treat two ranges that share a column as disjoint
 * whenever the names happened to sort the wrong way.
 *
 * @param {object} a
 * @param {object} b
 * @param {Map<string, number>} [columnIndex] column name -> position
 */
export function rangesOverlap(a, b, columnIndex = null) {
  if (!a || !b) return false;
  if (!(a.startRow <= b.endRow && b.startRow <= a.endRow)) return false;
  if (!columnIndex) return a.startColumn <= b.endColumn && b.startColumn <= a.endColumn;
  const aStart = columnIndex.get(a.startColumn);
  const aEnd = columnIndex.get(a.endColumn);
  const bStart = columnIndex.get(b.startColumn);
  const bEnd = columnIndex.get(b.endColumn);
  if ([aStart, aEnd, bStart, bEnd].some((value) => value === undefined)) return false;
  return aStart <= bEnd && bStart <= aEnd;
}

/** Column name -> display position, for {@link rangesOverlap}. */
export function columnIndex(columns) {
  return new Map((columns || []).map((column, position) => [String(column), position]));
}
