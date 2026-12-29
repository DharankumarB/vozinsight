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
  // Neutral ramp, light to dark.
  { value: '#ffffff', label: 'White' },
  { value: '#f4f4f7', label: 'Paper' },
  { value: '#e7e5ec', label: 'Ash' },
  { value: '#d6d3dd', label: 'Pewter' },
  { value: '#b9b4c2', label: 'Stone' },
  { value: '#8b8697', label: 'Slate' },
  { value: '#5c5669', label: 'Graphite' },
  { value: '#3f3a4a', label: 'Charcoal' },
  { value: '#0d0d17', label: 'Ink' },
  // Interface violet ramp.
  { value: '#efe4ff', label: 'Lavender mist' },
  { value: '#d8c2ff', label: 'Lavender' },
  { value: '#b48cff', label: 'Wisteria' },
  { value: '#7a4cff', label: 'Violet' },
  { value: '#2a1b4d', label: 'Deep violet' },
  // Restrained status tints.
  { value: '#ffe9c7', label: 'Cream' },
  { value: '#ffd28a', label: 'Amber' },
  { value: '#e8b64c', label: 'Gold' },
  { value: '#c98f2b', label: 'Ochre' },
  { value: '#d8f5e6', label: 'Mint' },
  { value: '#9fe3c4', label: 'Seafoam' },
  { value: '#3ddc97', label: 'Green' },
  { value: '#1f8f63', label: 'Forest' },
  { value: '#ffe0e6', label: 'Blush' },
  { value: '#ffb3c1', label: 'Rose' },
  { value: '#ff7a7a', label: 'Red' },
  { value: '#c94a4a', label: 'Brick' },
  { value: '#19c8ee', label: 'Cyan' },
  { value: '#1f2b4d', label: 'Deep navy' },
  { value: '#123a2a', label: 'Deep green' },
]);

/**
 * Swatches for borders.
 *
 * Borders sit on top of the fill, so they need to read as lines rather than as
 * blocks: the ramp is darker and includes the ink and white endpoints.
 */
export const BORDER_PALETTE = Object.freeze([
  { value: '#000000', label: 'Black' },
  { value: '#4a4455', label: 'Graphite' },
  { value: '#6b6478', label: 'Slate' },
  { value: '#9a93a6', label: 'Stone' },
  { value: '#c9c4d2', label: 'Ash' },
  { value: '#ffffff', label: 'White' },
  { value: '#7a4cff', label: 'Violet' },
  { value: '#b48cff', label: 'Wisteria' },
  { value: '#3ddc97', label: 'Green' },
  { value: '#e8b64c', label: 'Gold' },
  { value: '#ff7a7a', label: 'Red' },
  { value: '#1f6feb', label: 'Blue' },
]);

/**
 * Fill presets offered by the appearance commands.
 *
 * `colour: null` means "no fill stored" (the sheet default), never a guessed
 * value, so clearing a fill removes the property instead of painting white.
 */
export const FILL_PRESETS = Object.freeze([
  { id: 'home.appearance.preset.none', label: 'No Fill', colour: null },
  { id: 'home.appearance.preset.violet', label: 'Violet', colour: '#7a4cff' },
  { id: 'home.appearance.preset.lavender', label: 'Lavender', colour: '#efe4ff' },
  { id: 'home.appearance.preset.gold', label: 'Gold', colour: '#e8b64c' },
  { id: 'home.appearance.preset.mint', label: 'Mint', colour: '#d8f5e6' },
  { id: 'home.appearance.preset.rose', label: 'Rose', colour: '#ffb3c1' },
]);

/** Which edges a border can be drawn on. */
export const BORDER_SIDES = Object.freeze(['top', 'bottom', 'left', 'right']);

/** Border line styles. Mirrors `BORDER_STYLES` in the server's cellFormat. */
export const BORDER_STYLES = Object.freeze(['solid', 'dashed', 'dotted']);

/** Border thicknesses in pixels. Mirrors the server's `BORDER_WIDTHS`. */
export const BORDER_WIDTHS = Object.freeze([1, 2, 3]);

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
  'borders',
  'horizontalAlign',
  'verticalAlign',
  'wrap',
  'indent',
  'numberFormat',
]);

/**
 * Text alignment options, mirroring the server's HORIZONTAL_ALIGNMENTS.
 *
 * `justify` is offered because Excel offers it, but it only has a visible effect
 * on a wrapped line: a single line of text has nothing to stretch.
 */
export const HORIZONTAL_ALIGNMENTS = Object.freeze([
  { value: 'left', label: 'Align left' },
  { value: 'center', label: 'Align centre' },
  { value: 'right', label: 'Align right' },
  { value: 'justify', label: 'Justify' },
]);

/** Mirrors the server's VERTICAL_ALIGNMENTS. */
export const VERTICAL_ALIGNMENTS = Object.freeze([
  { value: 'top', label: 'Align top' },
  { value: 'middle', label: 'Align middle' },
  { value: 'bottom', label: 'Align bottom' },
]);

/**
 * How a value wider than its column is drawn.
 *
 *  - `wrap`     breaks onto more lines and the row grows to fit;
 *  - `clip`     is cut at the cell edge — the default, and the only mode that
 *               can never paint over a neighbour;
 *  - `overflow` spills right, but only while the neighbour is empty.
 */
export const WRAP_MODES = Object.freeze([
  { value: 'wrap', label: 'Wrap text' },
  { value: 'clip', label: 'Shrink to fit cell' },
  { value: 'overflow', label: 'Overflow into empty cells' },
]);

/** Mirrors the server's INDENT_MAX. */
export const INDENT_MAX = 10;
/** Pixels of padding added per indent step. Matches the server's INDENT_STEP_PX. */
export const INDENT_STEP_PX = 8;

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
  borders: null,
  horizontalAlign: null,
  verticalAlign: null,
  wrap: null,
  indent: null,
  numberFormat: null,
});

/** Folds a patch into an existing style, dropping properties set back to default. */
export function mergeStyle(existing, patch = {}) {
  const merged = { ...(existing || {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (!STYLE_KEYS.includes(key)) continue;
    if (value === null || value === undefined || value === false) {
      delete merged[key];
      continue;
    }
    if (key === 'borders') {
      merged.borders = mergeBorders(merged.borders, value);
      if (Object.keys(merged.borders).length === 0) delete merged.borders;
      continue;
    }
    merged[key] = value;
  }
  return merged;
}

/**
 * Merges a border patch into an existing border map, side by side.
 *
 * A border is nested three levels deep (`borders.<side>.<property>`), so a
 * shallow spread would replace the whole edge map and silently delete the
 * other three sides whenever one property changed. Each side is merged on its
 * own, and a `null` side removes that edge only. Mirrors `applyStylePatch` in
 * the server, so an optimistic update in the browser matches what is stored.
 *
 * @param {object|null|undefined} existing
 * @param {object} patch  e.g. `{ top: { color: '#ff7a7a' }, left: null }`
 * @returns {object}
 */
export function mergeBorders(existing, patch = {}) {
  const merged = {};
  if (existing && typeof existing === 'object') {
    for (const side of BORDER_SIDES) {
      const edge = existing[side];
      if (!edge || typeof edge !== 'object') continue;
      merged[side] = { ...edge };
    }
  }
  for (const [side, value] of Object.entries(patch || {})) {
    if (!BORDER_SIDES.includes(side)) continue;
    if (value === null || value === undefined) {
      delete merged[side];
      continue;
    }
    if (typeof value !== 'object') continue;
    merged[side] = { ...(merged[side] || {}), ...value };
  }
  return merged;
}

/** `top` -> `Top`, for the `borderTop` CSS property. */
function capitalise(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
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
 * @param {{ allowOverflow?: boolean }} [options] `allowOverflow` is true only when
 *        the cell to the right is empty, which is the one situation in which
 *        spilling text cannot paint over someone else's data.
 * @returns {object|undefined}
 */
export function styleToCss(style, options = {}) {
  if (isEmptyStyle(style)) return undefined;
  // The overflow decision depends on the neighbour, so a cell that may spill is
  // never served from the cache: the same style is clipped in one row and
  // allowed to spill in another.
  const cached = options.allowOverflow ? null : cssCache.get(style);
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
  // Alignment. Horizontal and vertical are independent: a cell can be centred
  // across its width and pinned to the bottom of a tall row at the same time.
  if (style.horizontalAlign) css.textAlign = style.horizontalAlign;
  if (style.verticalAlign) css.verticalAlign = style.verticalAlign;
  // Wrapping. `wrap` breaks lines and lets the row grow; `clip` and `overflow`
  // keep the text on one line, and the difference between them is decided by the
  // grid, which knows whether the neighbour is empty. `clip` is the default and
  // adds nothing here because the base cell rule already clips.
  if (style.wrap === 'wrap') {
    css.whiteSpace = 'pre-wrap';
    css.overflow = 'visible';
    css.textOverflow = 'clip';
  } else if (style.wrap === 'overflow' && options.allowOverflow) {
    // Spilling is only ever allowed into an empty neighbour. Where the
    // neighbour holds data the cell falls back to the base rule, which clips.
    css.whiteSpace = 'nowrap';
    css.overflow = 'visible';
    css.textOverflow = 'clip';
  }
  // Indentation is padding, not text-indent: Excel indents every wrapped line,
  // while CSS `text-indent` would only move the first one.
  if (Number.isInteger(style.indent) && style.indent >= 1 && style.indent <= INDENT_MAX) {
    css.paddingLeft = `${8 + style.indent * INDENT_STEP_PX}px`;
  }
  for (const side of BORDER_SIDES) {
    const edge = style.borders?.[side];
    if (!edge || typeof edge !== 'object') continue;
    // A side with no style is not drawn: ExcelJS treats it the same way, so a
    // hand-edited document cannot put a line on screen that is absent in the
    // export.
    if (!BORDER_STYLES.includes(edge.style)) continue;
    const width = BORDER_WIDTHS.includes(edge.width) ? edge.width : 1;
    const colour = edge.color || '#9a93a6';
    css[`border${capitalise(side)}`] = `${width}px ${edge.style} ${colour}`;
  }
  if (Object.keys(css).length === 0) return undefined;
  if (!options.allowOverflow) cssCache.set(style, css);
  return css;
}

/**
 * Whether a cell's text may spill into the cell on its right.
 *
 * Overflow is only honest when there is nothing to the right to cover: a value
 * that would paint over a populated neighbour is clipped instead, because
 * hiding someone's data to show your own is never acceptable.
 *
 * @param {object} row the row being drawn
 * @param {string} column the column being drawn
 * @param {string[]} columns columns in display order
 * @param {boolean} [allowLastColumn=true] the last column has no neighbour, so it may spill
 * @returns {boolean}
 */
export function canOverflow(row, column, columns, { allowLastColumn = true } = {}) {
  const position = (columns || []).indexOf(column);
  if (position === -1) return false;
  if (position === columns.length - 1) return allowLastColumn;
  const neighbour = row?.rowData?.[columns[position + 1]];
  const neighbourFormula = row?.formulas?.[columns[position + 1]];
  const hasValue = neighbour !== null && neighbour !== undefined && String(neighbour).trim() !== '';
  const hasFormula = typeof neighbourFormula === 'string' && neighbourFormula.trim() !== '';
  return !hasValue && !hasFormula;
}

/** The indentation steps stored on a style, or 0. */
export function indentSteps(style) {
  return Number.isInteger(style?.indent) && style.indent >= 1 ? Math.min(style.indent, INDENT_MAX) : 0;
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
    if (key === 'borders') {
      // Borders nest one level deeper than every other property, and the server
      // *merges* a border map rather than replacing it. Expanding the map into
      // an explicit entry per side — `null` for a side the source does not
      // carry — turns the merge into an exact replacement, so pasting a cell
      // with one border over a cell with four leaves exactly one.
      const borders = style.borders;
      patch.borders = {};
      for (const side of BORDER_SIDES) {
        const edge = borders && typeof borders === 'object' ? borders[side] : null;
        patch.borders[side] = edge && typeof edge === 'object' ? { ...edge } : null;
      }
      continue;
    }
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

/**
 * Border commands, as stable ids with the edges they draw.
 *
 * `all` draws every edge of every cell. `outside` draws only the edges of the
 * range's outer rectangle. `inside` draws only the edges between two cells of
 * the range. `top`, `bottom`, `left` and `right` draw that edge of the range's
 * outer rectangle, which is what Excel's per-edge buttons do. `none` removes
 * every edge instead of drawing one.
 */
export const BORDER_COMMANDS = Object.freeze([
  { id: 'home.borders.all', label: 'All Borders', sides: 'all', clears: false },
  { id: 'home.borders.outside', label: 'Outside Borders', sides: 'outside', clears: false },
  { id: 'home.borders.inside', label: 'Inside Borders', sides: 'inside', clears: false },
  { id: 'home.borders.top', label: 'Top Border', sides: 'top', clears: false },
  { id: 'home.borders.bottom', label: 'Bottom Border', sides: 'bottom', clears: false },
  { id: 'home.borders.left', label: 'Left Border', sides: 'left', clears: false },
  { id: 'home.borders.right', label: 'Right Border', sides: 'right', clears: false },
  { id: 'home.borders.none', label: 'No Borders', sides: null, clears: true },
]);

/** Border thickness and style labels for the ribbon dropdown. */
export const BORDER_THICKNESS = Object.freeze([
  { value: 1, label: 'Thin' },
  { value: 2, label: 'Medium' },
  { value: 3, label: 'Thick' },
]);

export const BORDER_STYLES_UI = Object.freeze([
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
]);

/**
 * The edges a cell of a range should carry for a border command.
 *
 * @param {string|null} kind  One of `all`, `outside`, `inside`, `top`, `bottom`,
 *   `left`, `right`, or `null` for "clear".
 * @param {object} position  `{ firstRow, lastRow, firstColumn, lastColumn }`.
 * @returns {Array<string>} side names.
 */
export function borderSidesForCell(kind, position) {
  const { firstRow, lastRow, firstColumn, lastColumn } = position;
  switch (kind) {
    case 'all':
      return ['top', 'bottom', 'left', 'right'];
    case 'outside':
      return [
        ...(firstRow ? ['top'] : []),
        ...(lastRow ? ['bottom'] : []),
        ...(firstColumn ? ['left'] : []),
        ...(lastColumn ? ['right'] : []),
      ];
    case 'inside':
      return [
        ...(lastRow ? [] : ['bottom']),
        ...(lastColumn ? [] : ['right']),
      ];
    case 'top':
      return firstRow ? ['top'] : [];
    case 'bottom':
      return lastRow ? ['bottom'] : [];
    case 'left':
      return firstColumn ? ['left'] : [];
    case 'right':
      return lastColumn ? ['right'] : [];
    default:
      return [];
  }
}

/**
 * The border patch that removes every edge.
 *
 * Sending `null` per side rather than `{ borders: null }` keeps the command
 * from disturbing an unrelated property; the server drops the empty map.
 */
export const RESET_BORDERS_PATCH = Object.freeze({
  borders: Object.freeze({ top: null, bottom: null, left: null, right: null }),
});

/**
 * Builds the per-cell border updates for a selection and a border command.
 *
 * A border command is position-dependent — an "outside" border only draws on
 * the range's outer edges — so each cell gets its own patch rather than one
 * shared one. Cells whose command draws nothing are skipped, which keeps the
 * request small on a large range.
 *
 * @param {object} selection  { startRow, startColumn, endRow, endColumn }
 * @param {Array<object>} rows
 * @param {Array<string>} columns
 * @param {string|null} kind  A `BORDER_COMMANDS` side spec, or null to clear.
 * @param {object} definition  `{ style, width, color }` for the edges drawn.
 * @returns {Array<object>}
 */
export function buildBorderUpdates(selection, rows, columns, kind, definition = {}) {
  const updates = [];
  if (!selection) return updates;
  for (let rowIndex = selection.startRow; rowIndex <= selection.endRow; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!row) continue;
    for (let columnIndex = selection.startColumn; columnIndex <= selection.endColumn; columnIndex += 1) {
      const column = columns[columnIndex];
      if (!column) continue;
      const sides = kind
        ? borderSidesForCell(kind, {
          firstRow: rowIndex === selection.startRow,
          lastRow: rowIndex === selection.endRow,
          firstColumn: columnIndex === selection.startColumn,
          lastColumn: columnIndex === selection.endColumn,
        })
        : BORDER_SIDES;
      const borders = {};
      for (const side of sides) {
        borders[side] = kind ? { ...definition } : null;
      }
      if (Object.keys(borders).length === 0) continue;
      updates.push({
        rowId: row.id,
        rowIndex: row.rowIndex,
        column,
        columnIndex,
        style: { borders },
      });
    }
  }
  return updates;
}

/**
 * Whether every cell in a selection carries the same value for a border side
 * and property. Used for the ribbon's pressed state.
 *
 * @returns {boolean}
 */
export function allCellsHaveBorder(selection, rows, columns, side, property) {
  if (!selection) return false;
  for (let rowIndex = selection.startRow; rowIndex <= selection.endRow; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!row) continue;
    for (let columnIndex = selection.startColumn; columnIndex <= selection.endColumn; columnIndex += 1) {
      const column = columns[columnIndex];
      if (!column) continue;
      if (!row.formatting?.[column]?.borders?.[side]?.[property]) return false;
    }
  }
  return true;
}

/** The border map of the cell under the end of a selection, or `{}`. */
export function selectionBorders(selection, rows, columns) {
  const style = selectionStyle(selection, rows, columns);
  const borders = style?.borders;
  if (!borders || typeof borders !== 'object') return {};
  return borders;
}

/**
 * The border of the active cell that the ribbon preview should show.
 *
 * A selection can carry four different edges, so the preview summarises: the
 * most common style and colour across the sides present. `null` when the cell
 * has no border at all, which is what the "No Borders" swatch shows.
 *
 * @returns {{style: string, width: number, color: string}|null}
 */
export function previewBorder(borders) {
  if (!borders || typeof borders !== 'object') return null;
  const counts = new Map();
  for (const side of BORDER_SIDES) {
    const edge = borders[side];
    if (!edge || typeof edge !== 'object' || !BORDER_STYLES.includes(edge.style)) continue;
    const key = `${edge.style}|${edge.color || ''}|${edge.width || 1}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  if (counts.size === 0) return null;
  let best = null;
  let bestCount = 0;
  for (const [key, count] of counts.entries()) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  const [style, color, width] = best.split('|');
  return { style, width: Number(width) || 1, color: color || '#9a93a6' };
}
