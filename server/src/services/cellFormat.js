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
]);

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
  const merged = { ...(existing || {}) };
  for (const key of parsed.remove || []) delete merged[key];
  for (const [key, value] of Object.entries(parsed.set || {})) merged[key] = value;
  return merged;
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
  if (!style || typeof style !== 'object') return {};
  const clean = {};
  for (const key of STYLE_KEYS) {
    if (!(key in style)) continue;
    try {
      Object.assign(clean, parseCellStyle({ [key]: style[key] }).set);
    } catch {
      /* drop the unreadable property */
    }
  }
  return clean;
}

function toArgb(hex) {
  return `FF${String(hex).slice(1).toUpperCase()}`;
}

/**
 * Translates a stored style into the ExcelJS cell style it maps to.
 *
 * Only the properties ExcelJS actually supports are emitted. Alignment,
 * borders and number formats are out of scope for this phase and are
 * deliberately not claimed.
 *
 * @param {object|null|undefined} style
 * @returns {{ font?: object, fill?: object }}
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
  return result;
}
