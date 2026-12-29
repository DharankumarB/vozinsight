import { numberFormatToXlsx, parseNumberFormat } from './numberFormat.js';

/**
 * Cell formatting metadata.
 *
 * Formatting is presentation, not data. It lives beside `rowData` and
 * `formulas` on a row, keyed by column name, so:
 *
 *   - an imported value can never be overwritten by a style;
 *   - a style can never be mistaken for a value or a formula;
 *   - a style follows its row `_id`, so sorting, filtering and pagination —
 *     which only reorder which rows are returned — cannot detach it;
 *   - changing a style never invalidates the formula cache or the profile,
 *     because no data changed.
 *
 * Only non-default values are stored. A property set back to its default is
 * removed, so an untouched cell carries no formatting at all.
 */

/** Every style property this phase understands. Anything else is rejected. */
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
 * Text alignment.
 *
 * Horizontal alignment follows the browser's own CSS keywords so a value is
 * never re-interpreted between the editor, the XLSX writer and a screenshot.
 * `justify` is accepted but only stretches a line that wraps; on a single line
 * it renders exactly like `left`, which is what CSS and Excel both do.
 */
export const HORIZONTAL_ALIGNMENTS = Object.freeze(['left', 'center', 'right', 'justify']);

/** Vertical alignment inside a cell, which matters once a row is taller than its text. */
export const VERTICAL_ALIGNMENTS = Object.freeze(['top', 'middle', 'bottom']);

/**
 * How a value that is wider than its column is drawn.
 *
 *  - `wrap`     the text breaks onto more lines and the row grows to fit;
 *  - `clip`     the text is cut at the cell edge and the neighbour is not drawn over;
 *  - `overflow` the text spills into empty neighbours, and only into empty ones.
 *
 * The default, when no `wrap` value is stored, is `clip`: a value never paints
 * over a cell that holds data, which is the invariant the grid must keep.
 */
export const WRAP_MODES = Object.freeze(['wrap', 'clip', 'overflow']);
export const WRAP_DEFAULT = 'clip';

/** Indentation, in character steps. One step is 8px in the grid and one level in XLSX. */
export const INDENT_MIN = 0;
export const INDENT_MAX = 10;
/** Pixels of left padding added per indent step, matching the grid's rendering. */
export const INDENT_STEP_PX = 8;

/**
 * Borders, by side.
 *
 * A cell's borders are a small map keyed by side, so applying a border to one
 * side never disturbs the other three. Each side carries a style, a colour and
 * a width; a patch may update any subset of those and the rest is preserved.
 */
export const BORDER_SIDES = Object.freeze(['top', 'bottom', 'left', 'right']);
export const BORDER_STYLES = Object.freeze(['solid', 'dashed', 'dotted']);
/** 1, 2 and 3 are the thin, medium and thick presets the ribbon offers. */
export const BORDER_WIDTHS = Object.freeze([1, 2, 3]);

/** Font families offered by the ribbon, by stable id. */
export const ALLOWED_FONT_FAMILIES = Object.freeze(['inter', 'calibri', 'arial', 'consolas']);

/** Real font names used when writing an XLSX file. */
export const FONT_FAMILY_NAMES = Object.freeze({
  inter: 'Inter',
  calibri: 'Calibri',
  arial: 'Arial',
  consolas: 'Consolas',
});

export const FONT_SIZE_MIN = 6;
export const FONT_SIZE_MAX = 96;

/** Six-digit hex colours only; a named colour would be ambiguous across renderers. */
export const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export class StyleError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StyleError';
    this.statusCode = 400;
  }
}

function fail(message) {
  throw new StyleError(message);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates one side of a border.
 *
 * Only the properties supplied are validated and returned, so a colour-only
 * patch can be merged into a side that already has a style and a width.
 */
function parseBorderSide(raw) {
  if (!isPlainObject(raw)) fail('A border side must be an object of style, colour and width.');
  const side = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'style') {
      if (typeof value !== 'string' || !BORDER_STYLES.includes(value)) {
        fail(`Border style must be one of: ${BORDER_STYLES.join(', ')}.`);
      }
      side.style = value;
      continue;
    }
    if (key === 'width') {
      const width = Number(value);
      if (!BORDER_WIDTHS.includes(width)) {
        fail(`Border width must be one of: ${BORDER_WIDTHS.join(', ')}.`);
      }
      side.width = width;
      continue;
    }
    if (key === 'color') {
      if (typeof value !== 'string' || !COLOR_PATTERN.test(value)) {
        fail('Border colour must be a six-digit hex colour such as #1f6feb.');
      }
      side.color = value.toLowerCase();
      continue;
    }
    fail(`Unsupported border property "${key}".`);
  }
  if (Object.keys(side).length === 0) {
    fail('A border side needs at least one of style, colour or width.');
  }
  return side;
}

/**
 * Validates a style patch coming from the client.
 *
 * @param {unknown} raw  The proposed style. Unknown keys, wrong types and
 *                       out-of-range values are rejected rather than ignored, so
 *                       a client can never believe a style was applied when it
 *                       was silently dropped.
 * @returns {{ set: object, remove: string[] }} normalised values to write and
 *          keys to delete.
 */
export function parseCellStyle(raw) {
  if (raw === null || raw === undefined) return { set: {}, remove: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('style must be an object.');

  const set = {};
  const remove = [];

  for (const [key, value] of Object.entries(raw)) {
    if (!STYLE_KEYS.includes(key)) fail(`Unsupported style property "${key}".`);
    if (value === null || value === undefined) {
      remove.push(key);
      continue;
    }

    switch (key) {
      case 'fontFamily': {
        if (typeof value !== 'string' || !ALLOWED_FONT_FAMILIES.includes(value)) {
          fail(`Unknown font family "${String(value)}".`);
        }
        set.fontFamily = value;
        break;
      }
      case 'fontSize': {
        const size = Number(value);
        if (!Number.isInteger(size) || size < FONT_SIZE_MIN || size > FONT_SIZE_MAX) {
          fail(`Font size must be a whole number between ${FONT_SIZE_MIN} and ${FONT_SIZE_MAX}.`);
        }
        set.fontSize = size;
        break;
      }
      case 'fontColor':
      case 'fillColor': {
        if (typeof value !== 'string' || !COLOR_PATTERN.test(value)) {
          fail(`${key === 'fontColor' ? 'Font' : 'Fill'} colour must be a six-digit hex colour such as #1f6feb.`);
        }
        set[key] = value.toLowerCase();
        break;
      }
      case 'borders': {
        if (!isPlainObject(value)) fail('Borders must be an object of sides.');
        const sides = {};
        for (const [side, sideValue] of Object.entries(value)) {
          if (!BORDER_SIDES.includes(side)) fail(`Unknown border side "${side}".`);
          // `null` removes one side and leaves the other three alone.
          if (sideValue === null || sideValue === undefined) {
            remove.push(`borders.${side}`);
            continue;
          }
          sides[side] = parseBorderSide(sideValue);
        }
        if (Object.keys(sides).length > 0) set.borders = sides;
        break;
      }
      case 'horizontalAlign': {
        if (typeof value !== 'string' || !HORIZONTAL_ALIGNMENTS.includes(value)) {
          fail(`Horizontal alignment must be one of ${HORIZONTAL_ALIGNMENTS.join(', ')}.`);
        }
        set.horizontalAlign = value;
        break;
      }
      case 'verticalAlign': {
        if (typeof value !== 'string' || !VERTICAL_ALIGNMENTS.includes(value)) {
          fail(`Vertical alignment must be one of ${VERTICAL_ALIGNMENTS.join(', ')}.`);
        }
        set.verticalAlign = value;
        break;
      }
      case 'wrap': {
        if (typeof value !== 'string' || !WRAP_MODES.includes(value)) {
          fail(`Wrap mode must be one of ${WRAP_MODES.join(', ')}.`);
        }
        set.wrap = value;
        break;
      }
      case 'indent': {
        const steps = Number(value);
        if (!Number.isInteger(steps) || steps < INDENT_MIN || steps > INDENT_MAX) {
          fail(`Indent must be a whole number of steps between ${INDENT_MIN} and ${INDENT_MAX}.`);
        }
        // Zero indentation is the default, so it is removed rather than stored.
        if (steps === 0) remove.push('indent');
        else set.indent = steps;
        break;
      }
      case 'numberFormat': {
        // A number format is a whole object rather than a set of independent
        // properties: decimals, currency and grouping only mean something
        // together, and a partial patch would leave a format half-applied.
        const parsed = parseNumberFormat(value);
        if (parsed.remove.includes('numberFormat')) {
          remove.push('numberFormat');
          break;
        }
        set.numberFormat = parsed.set;
        break;
      }
      case 'bold':
      case 'italic':
      case 'underline':
      case 'strike': {
        if (typeof value !== 'boolean') fail(`${key} must be true or false.`);
        if (value) set[key] = true;
        else remove.push(key);
        break;
      }
      default:
        fail(`Unsupported style property "${key}".`);
    }
  }

  return { set, remove };
}

/**
 * Folds a parsed patch into the style a cell already carries.
 *
 * @param {object|null|undefined} existing
 * @param {{ set: object, remove: string[] }} parsed
 * @returns {object} the resulting style, containing only non-default values.
 */
export function applyStylePatch(existing, parsed) {
  // A deep copy: `existing` is a lean document read from Mongo, and mutating it
  // in place would corrupt the object the caller still holds.
  const merged = cloneStyle(existing);
  for (const path of parsed.remove || []) deletePath(merged, path);
  for (const [key, value] of Object.entries(parsed.set || {})) {
    if (key === 'borders') {
      // Per side, so changing one edge never disturbs the other three.
      for (const [side, sideValue] of Object.entries(value)) {
        merged.borders = isPlainObject(merged.borders) ? merged.borders : {};
        merged.borders[side] = { ...(merged.borders[side] || {}), ...sideValue };
      }
      continue;
    }
    merged[key] = value;
  }
  // A borders object with no sides is not formatting; drop it.
  if (isPlainObject(merged.borders) && Object.keys(merged.borders).length === 0) {
    delete merged.borders;
  }
  return merged;
}

/** Copies a style, deep enough for the one nested property (`borders`). */
export function cloneStyle(style) {
  if (!isPlainObject(style)) return {};
  const copy = {};
  for (const [key, value] of Object.entries(style)) {
    if (key === 'borders' && isPlainObject(value)) {
      copy.borders = {};
      for (const [side, sideValue] of Object.entries(value)) {
        copy.borders[side] = isPlainObject(sideValue) ? { ...sideValue } : sideValue;
      }
      continue;
    }
    copy[key] = value;
  }
  return copy;
}

/**
 * Deletes `a` or `a.b` from a style. Only one level of nesting exists, so a
 * split on the first dot is enough.
 */
function deletePath(target, path) {
  const separator = path.indexOf('.');
  if (separator === -1) {
    delete target[path];
    return;
  }
  const head = path.slice(0, separator);
  const tail = path.slice(separator + 1);
  if (isPlainObject(target[head])) delete target[head][tail];
}

/** True when a cell carries no formatting at all. */
export function isEmptyStyle(style) {
  return !style || typeof style !== 'object' || Object.keys(style).length === 0;
}

/**
 * Normalises a style that is already in the database.
 *
 * Unlike `parseCellStyle` this never throws: a stored value that no longer
 * validates (an older build, a hand-edited document) is dropped rather than
 * rendered or written into an XLSX file. Invalid input is rejected; invalid
 * storage is cleaned.
 */
export function sanitizeStoredStyle(style) {
  if (!isPlainObject(style)) return {};
  const clean = {};
  for (const key of STYLE_KEYS) {
    if (!(key in style)) continue;
    if (key === 'borders') {
      // Validated side by side, so one unreadable edge cannot discard the
      // other three.
      const sides = sanitizeStoredBorders(style.borders);
      if (Object.keys(sides).length > 0) clean.borders = sides;
      continue;
    }
    try {
      Object.assign(clean, parseCellStyle({ [key]: style[key] }).set);
    } catch {
      /* drop the unreadable property */
    }
  }
  return clean;
}

const BORDER_SIDE_PROPERTIES = Object.freeze(['style', 'width', 'color']);

/**
 * Validates one stored border edge without the throw/catch machinery.
 *
 * `parseBorderSide` rejects anything it does not recognise by throwing, which
 * is right for a request but expensive for a stored value: this function runs
 * once per exported cell that carries a border, so it takes the direct route.
 * It accepts exactly what `parseBorderSide` accepts and drops a side that
 * carries an unrecognised property, which is what the throw path did.
 */
function sanitizeStoredBorderSide(raw) {
  if (!isPlainObject(raw)) return null;
  const clean = {};
  for (const key of Object.keys(raw)) {
    // A property that is present but unusable drops the whole side, exactly as
    // the throwing parser did: a stored `style: 'wavy'` means the document was
    // hand-edited, and quietly turning it into a thin line would invent a
    // border nobody asked for.
    if (!BORDER_SIDE_PROPERTIES.includes(key)) return null;
    if (key === 'style') {
      if (typeof raw.style !== 'string' || !BORDER_STYLES.includes(raw.style)) return null;
      clean.style = raw.style;
      continue;
    }
    if (key === 'width') {
      const width = Number(raw.width);
      if (!BORDER_WIDTHS.includes(width)) return null;
      clean.width = width;
      continue;
    }
    if (key === 'color') {
      if (typeof raw.color !== 'string' || !COLOR_PATTERN.test(raw.color)) return null;
      clean.color = raw.color.toLowerCase();
    }
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

function sanitizeStoredBorders(raw) {
  if (!isPlainObject(raw)) return {};
  const sides = {};
  for (const side of BORDER_SIDES) {
    if (!(side in raw)) continue;
    // Validated side by side, so one unreadable edge cannot discard the other
    // three.
    const clean = sanitizeStoredBorderSide(raw[side]);
    if (clean) sides[side] = clean;
  }
  return sides;
}

function toArgb(hex) {
  return `FF${String(hex).slice(1).toUpperCase()}`;
}

/**
 * ExcelJS border style names, by our style and width.
 *
 * ExcelJS has no thick dashed or thick dotted style, so width 3 falls back to
 * the plain dashed / dotted style. That is a real limitation of the writer, and
 * it is documented rather than hidden: the XLSX keeps the line pattern but not
 * the extra thickness for those two combinations.
 */
const XLSX_BORDER_STYLES = Object.freeze({
  solid: Object.freeze({ 1: 'thin', 2: 'medium', 3: 'thick' }),
  dashed: Object.freeze({ 1: 'dashed', 2: 'mediumDashed', 3: 'dashed' }),
  dotted: Object.freeze({ 1: 'dotted', 2: 'dotted', 3: 'dotted' }),
});

/**
 * Translates a stored border map into an ExcelJS border object.
 *
 * Only sides that carry a definition are emitted, so an untouched edge stays
 * untouched in the workbook.
 */
function styleToXlsxBorder(sides) {
  const border = {};
  for (const side of BORDER_SIDES) {
    const definition = sides[side];
    if (!isPlainObject(definition)) continue;
    const style = BORDER_STYLES.includes(definition.style) ? definition.style : 'solid';
    const width = BORDER_WIDTHS.includes(definition.width) ? definition.width : 1;
    const entry = { style: XLSX_BORDER_STYLES[style][width] };
    if (definition.color && COLOR_PATTERN.test(definition.color)) {
      entry.color = { argb: toArgb(definition.color) };
    }
    border[side] = entry;
  }
  return border;
}

/**
 * Translates a stored style into the ExcelJS cell style it maps to.
 *
 * Only the properties ExcelJS actually supports are emitted. Alignment, number
 * formats and conditional formatting are out of scope and are deliberately not
 * claimed.
 *
 * @param {object|null|undefined} style
 * @returns {{ font?: object, fill?: object, border?: object }}
 */
export function styleToXlsx(style) {
  // Sanitised first, so a value that no longer validates can never reach an
  // XLSX file — an out-of-range size or a malformed colour is dropped, not
  // written.
  const safe = sanitizeStoredStyle(style);
  if (isEmptyStyle(safe)) return {};
  const font = {};
  if (safe.bold) font.bold = true;
  if (safe.italic) font.italic = true;
  if (safe.underline) font.underline = true;
  if (safe.strike) font.strike = true;
  if (safe.fontColor && COLOR_PATTERN.test(safe.fontColor)) {
    font.color = { argb: toArgb(safe.fontColor) };
  }
  if (safe.fontFamily && FONT_FAMILY_NAMES[safe.fontFamily]) {
    font.name = FONT_FAMILY_NAMES[safe.fontFamily];
  }
  if (Number.isInteger(safe.fontSize)) font.size = safe.fontSize;

  const result = {};
  if (Object.keys(font).length > 0) result.font = font;
  if (safe.fillColor && COLOR_PATTERN.test(safe.fillColor)) {
    result.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: toArgb(safe.fillColor) } };
  }
  if (isPlainObject(safe.borders)) {
    const border = styleToXlsxBorder(safe.borders);
    if (Object.keys(border).length > 0) result.border = border;
  }
  const alignment = styleToXlsxAlignment(safe);
  if (Object.keys(alignment).length > 0) result.alignment = alignment;
  // A number format becomes the cell's numFmt, so the workbook shows the same
  // number the grid showed. The stored value is written unchanged.
  const numFmt = numberFormatToXlsx(safe.numberFormat);
  if (numFmt) result.numFmt = numFmt;
  return result;
}

/**
 * Maps alignment, wrapping and indentation onto an ExcelJS `alignment` object.
 *
 * ExcelJS has no `clip` or `overflow` concept of its own: a cell either wraps or
 * it does not, and an unwrapped cell spills into its neighbours exactly as Excel
 * does. `clip` is therefore written as unwrapped, which is the closest honest
 * match — the grid draws a clipped cell as unwrapped text cut at the border, and
 * ExcelJS cannot express the clipping itself. That difference is documented in
 * docs/phase3.4-alignment-merging.md.
 *
 * @param {object} style sanitised style
 * @returns {object} alignment properties, empty when the cell has none
 */
export function styleToXlsxAlignment(style) {
  const alignment = {};
  if (HORIZONTAL_ALIGNMENTS.includes(style.horizontalAlign)) {
    alignment.horizontal = style.horizontalAlign;
  }
  if (VERTICAL_ALIGNMENTS.includes(style.verticalAlign)) {
    alignment.vertical = style.verticalAlign;
  }
  if (style.wrap === 'wrap') alignment.wrapText = true;
  // An explicit indent of one step or more; ExcelJS takes a number of levels.
  if (Number.isInteger(style.indent) && style.indent >= 1 && style.indent <= INDENT_MAX) {
    alignment.indent = style.indent;
  }
  return alignment;
}
