/**
 * Merged-cell metadata.
 *
 * A merge is presentation, exactly like a style: it changes how a rectangle of
 * cells is drawn, never what those cells hold. It is therefore stored on the
 * worksheet document — beside `columnWidths`, `rowHeights`, `hiddenRows` and
 * `hiddenColumns` — and never inside `rowData`, `formulas` or `formatting`.
 *
 * Three decisions shape this module:
 *
 *  1. **A merge never deletes data.** The cells a merge covers keep their values
 *     and their formulas. The merge only hides them: the grid draws the anchor
 *     cell's value across the rectangle, and unmerging restores every covered
 *     cell exactly as it was. Nothing is discarded, so nothing can be lost by
 *     merging, by unmerging or by undoing either one.
 *
 *  2. **A merge is anchored on stable identifiers.** Rows are addressed by their
 *     immutable `rowIndex` and columns by their name, which is how row heights,
 *     hidden rows, hidden columns and cell formatting are already addressed. A
 *     merge therefore follows its rows through sorting, filtering and
 *     pagination — those operations only change which rows are returned and in
 *     what order, never which row a `rowIndex` belongs to.
 *
 *  3. **Merges cannot overlap.** Excel refuses the second of two overlapping
 *     merges, and so does this module: two rectangles that share a cell would
 *     make "which value is drawn here" ambiguous.
 *
 * The covered cells are reported back to the caller as `affected` so the editor
 * can tell the user exactly which values a merge will hide before it is applied.
 */

/** Upper bound on how many merges one worksheet may hold. */
export const MAX_MERGE_RANGES = 500;

/** The only properties a merge range may carry. */
export const MERGE_RANGE_KEYS = Object.freeze(['startRow', 'endRow', 'startColumn', 'endColumn']);

export class MergeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MergeError';
    this.statusCode = 400;
  }
}

function fail(message) {
  throw new MergeError(message);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Column order of a worksheet, used to compare and to normalise ranges. */
function columnOrder(columns) {
  const list = Array.isArray(columns) ? columns.map(String) : [];
  return { list, index: new Map(list.map((column, position) => [column, position])) };
}

/**
 * Validates one requested range.
 *
 * @param {object} raw
 * @param {{ list: string[], index: Map<string, number> }} order
 * @param {number} rowCount
 * @returns {{ startRow: number, endRow: number, startColumn: string, endColumn: string }}
 */
export function parseMergeRange(raw, { list, index }, rowCount) {
  if (!isPlainObject(raw)) fail('A merge range must be an object.');
  // Only the four corners are accepted: an unknown property means the caller
  // sent something this build does not understand, and guessing what it meant
  // would be worse than refusing.
  for (const key of Object.keys(raw)) {
    if (!MERGE_RANGE_KEYS.includes(key)) fail(`Unknown merge property "${key}".`);
  }
  const startRow = Number(raw.startRow);
  const endRow = Number(raw.endRow);
  if (!Number.isInteger(startRow) || startRow < 0) fail('Merge startRow must be a non-negative whole number.');
  if (!Number.isInteger(endRow) || endRow < 0) fail('Merge endRow must be a non-negative whole number.');
  if (endRow < startRow) fail('Merge endRow cannot be before startRow.');
  if (Number.isInteger(rowCount) && rowCount > 0 && endRow >= rowCount) {
    fail(`Merge endRow ${endRow} is outside this worksheet, which holds ${rowCount} rows.`);
  }
  const startColumn = String(raw.startColumn ?? '');
  const endColumn = String(raw.endColumn ?? '');
  if (!index.has(startColumn)) fail(`Unknown column "${startColumn}".`);
  if (!index.has(endColumn)) fail(`Unknown column "${endColumn}".`);
  if (index.get(endColumn) < index.get(startColumn)) fail('Merge endColumn cannot be before startColumn.');
  return { startRow, endRow, startColumn, endColumn };
}

/**
 * Validates a whole list of ranges and rejects overlapping rectangles.
 *
 * @param {Array<object>} raw
 * @param {{ columns: string[], rowCount: number }} context
 * @returns {Array<object>} normalised ranges
 */
export function parseMergeRanges(raw, { columns, rowCount }) {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) fail('Merge ranges must be an array.');
  if (raw.length > MAX_MERGE_RANGES) fail(`A worksheet can hold at most ${MAX_MERGE_RANGES} merged ranges.`);
  const order = columnOrder(columns);
  const parsed = raw.map((entry) => parseMergeRange(entry, order, rowCount));
  for (let i = 0; i < parsed.length; i += 1) {
    for (let j = i + 1; j < parsed.length; j += 1) {
      if (rangesOverlap(parsed[i], parsed[j], order.index)) {
        fail('Merged ranges cannot overlap.');
      }
    }
  }
  return parsed;
}

/**
 * True when two rectangles share at least one cell.
 *
 * Columns are compared by their *position* in the worksheet, never by their
 * name: "Region" sorts after "Amount" as text but sits before it on screen, and
 * comparing names would let two ranges that share a column pass as disjoint.
 *
 * @param {object} a
 * @param {object} b
 * @param {Map<string, number>} columnIndex column name -> position
 */
export function rangesOverlap(a, b, columnIndex = null) {
  if (!a || !b) return false;
  if (!(a.startRow <= b.endRow && b.startRow <= a.endRow)) return false;
  if (!columnIndex) {
    // Without an order the names are all that is available; the caller that
    // validates a request always supplies one.
    return a.startColumn <= b.endColumn && b.startColumn <= a.endColumn;
  }
  const aStart = columnIndex.get(a.startColumn);
  const aEnd = columnIndex.get(a.endColumn);
  const bStart = columnIndex.get(b.startColumn);
  const bEnd = columnIndex.get(b.endColumn);
  if ([aStart, aEnd, bStart, bEnd].some((value) => value === undefined)) return false;
  return aStart <= bEnd && bStart <= aEnd;
}

/** True when two ranges describe exactly the same rectangle. */
export function sameMergeRange(a, b) {
  if (!a || !b) return false;
  return a.startRow === b.startRow
    && a.endRow === b.endRow
    && a.startColumn === b.startColumn
    && a.endColumn === b.endColumn;
}

/** The top-left cell of a range: the only cell whose value the merge draws. */
export function anchorOf(range) {
  return { rowIndex: range.startRow, column: range.startColumn };
}

/**
 * Every cell a range covers, anchor excluded.
 *
 * These are the cells a merge hides. They are reported, never deleted.
 *
 * @param {object} range
 * @param {{ list: string[], index: Map<string, number> }} order
 * @returns {Array<{ rowIndex: number, column: string }>}
 */
export function coveredCells(range, order = null) {
  const resolved = order || columnOrder([]);
  const start = resolved.index.get(range.startColumn);
  const end = resolved.index.get(range.endColumn);
  const cells = [];
  if (start === undefined || end === undefined) return cells;
  for (let row = range.startRow; row <= range.endRow; row += 1) {
    for (let position = start; position <= end; position += 1) {
      if (row === range.startRow && position === start) continue;
      cells.push({ rowIndex: row, column: resolved.list[position] });
    }
  }
  return cells;
}

/**
 * The covered cells that actually hold something.
 *
 * A covered cell that is empty has nothing to hide, so it is not reported: the
 * confirmation an editor shows the user should list only values that a merge
 * will stop displaying.
 *
 * @param {object} range
 * @param {{ columns: string[], rowCount: number }} context
 * @param {Map<number, object>} rowsByIndex dataset rows keyed by `rowIndex`
 * @returns {Array<{ rowIndex: number, column: string, value: *, formula: string|null }>}
 */
export function affectedCells(range, { columns, rowCount }, rowsByIndex) {
  const order = columnOrder(columns);
  const affected = [];
  for (const cell of coveredCells(range, order)) {
    const row = rowsByIndex?.get(cell.rowIndex);
    if (!row) continue;
    const formula = row.formulas?.[cell.column];
    const value = row.rowData?.[cell.column];
    const hasValue = value !== null && value !== undefined && String(value).trim() !== '';
    const hasFormula = typeof formula === 'string' && formula.trim() !== '';
    if (!hasValue && !hasFormula) continue;
    affected.push({
      rowIndex: cell.rowIndex,
      column: cell.column,
      value: value ?? null,
      formula: hasFormula ? formula : null,
    });
  }
  return affected;
}

/**
 * Builds a lookup the grid and the XLSX writer both use.
 *
 * Every cell that a merge covers is mapped to the rectangle that owns it, so a
 * renderer can skip it and a writer can decide what to do with it. The anchor
 * maps to itself with the span it must occupy.
 *
 * @param {Array<object>} ranges
 * @param {string[]} columns
 * @returns {Map<string, { anchor: {rowIndex:number, column:string}, rowSpan:number, colSpan:number, covered:boolean }>}
 */
export function buildMergeLookup(ranges, columns) {
  const lookup = new Map();
  const order = columnOrder(columns);
  for (const range of ranges || []) {
    const start = order.index.get(range.startColumn);
    const end = order.index.get(range.endColumn);
    if (start === undefined || end === undefined) continue;
    const rowSpan = range.endRow - range.startRow + 1;
    const colSpan = end - start + 1;
    for (let row = range.startRow; row <= range.endRow; row += 1) {
      for (let position = start; position <= end; position += 1) {
        const column = order.list[position];
        const isAnchor = row === range.startRow && position === start;
        lookup.set(`${row}|${column}`, {
          anchor: { rowIndex: range.startRow, column: range.startColumn },
          rowSpan,
          colSpan,
          covered: !isAnchor,
        });
      }
    }
  }
  return lookup;
}

/** The key used by {@link buildMergeLookup}. */
export function mergeKey(rowIndex, column) {
  return `${rowIndex}|${column}`;
}

/** Normalises a stored list, dropping anything that no longer validates. */
export function sanitizeStoredRanges(ranges, { columns, rowCount }) {
  if (!Array.isArray(ranges)) return [];
  const order = columnOrder(columns);
  const kept = [];
  for (const entry of ranges) {
    try {
      const parsed = parseMergeRange(entry, order, rowCount);
      if (kept.some((existing) => rangesOverlap(existing, parsed, order.index))) continue;
      kept.push(parsed);
    } catch {
      /* a hand-edited or outdated range is dropped, never rendered */
    }
  }
  return kept;
}
