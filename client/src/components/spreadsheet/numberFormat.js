/**
 * Number formats, client side.
 *
 * The engine itself — the pattern tokeniser, the validator and the renderer —
 * lives in `@vozinsight/shared` (`shared/src/numberFormat.js`). That is
 * deliberate. A number format is only correct if the screen and the file agree,
 * and two copies of a renderer drift the first time someone fixes an edge case in
 * one of them. Sharing the engine makes "the grid shows ₹1,23,456.78 and the XLSX
 * opens as ₹1,23,456.78" a property of the code rather than a hope.
 *
 * The engine lives in `shared/` rather than in `server/` because the browser
 * imports it. Reaching into the server package worked locally only by accident of
 * the workspace symlink, and broke the Vercel build, which installs dependencies
 * inside `client/` and so never creates that link. A browser importing server code
 * is also the wrong direction of dependency regardless of where it resolves.
 *
 * The engine is pure: no Node built-ins, no Mongoose, no `Intl` calls that a
 * browser lacks. If that ever stops being true, this file is where the split
 * would have to happen — and it is one import line, not a rewrite.
 *
 * What lives here is the client's own surface: the presets the ribbon offers,
 * the human-readable description of a format, the decimal steppers, and the
 * validation feedback the custom-format dialog needs.
 */
import {
  NUMBER_CATEGORIES,
  GROUPING_MODES,
  NEGATIVE_STYLES,
  ZERO_STYLES,
  CURRENCY_POSITIONS,
  CURRENCIES,
  CURRENCY_CODES,
  LOCALES,
  LOCALE_TAGS,
  DEFAULT_LOCALE,
  MAX_DECIMALS,
  MAX_FRACTION_DIGITS,
  DATE_PRESETS,
  DEFAULT_DATE_ONLY_PATTERN,
  TIME_PRESETS,
  SCIENTIFIC_PRESETS,
  FRACTION_PRESETS,
  SUPPORTED_TOKENS,
  UNSUPPORTED_TOKENS,
  NumberFormatError,
  formatValue,
  groupDigits,
  compileCustomPattern,
  tokenizePatternSection,
  splitPatternSections,
  matchesCondition,
  tokenizeDateTimePattern,
  renderDateTime,
  formatDateOnly,
  isDateOnlyValue,
  resolveNumberFormatOptions,
  numberFormatToXlsx,
  sanitizeStoredNumberFormat,
  parseNumberFormat,
} from '@vozinsight/shared';

export {
  NUMBER_CATEGORIES,
  GROUPING_MODES,
  NEGATIVE_STYLES,
  ZERO_STYLES,
  CURRENCY_POSITIONS,
  CURRENCIES,
  CURRENCY_CODES,
  LOCALES,
  LOCALE_TAGS,
  DEFAULT_LOCALE,
  MAX_DECIMALS,
  MAX_FRACTION_DIGITS,
  DATE_PRESETS,
  DEFAULT_DATE_ONLY_PATTERN,
  TIME_PRESETS,
  SCIENTIFIC_PRESETS,
  FRACTION_PRESETS,
  SUPPORTED_TOKENS,
  UNSUPPORTED_TOKENS,
  NumberFormatError,
  formatValue,
  groupDigits,
  compileCustomPattern,
  tokenizePatternSection,
  splitPatternSections,
  matchesCondition,
  tokenizeDateTimePattern,
  renderDateTime,
  formatDateOnly,
  isDateOnlyValue,
  resolveNumberFormatOptions,
  numberFormatToXlsx,
  sanitizeStoredNumberFormat,
  parseNumberFormat,
};

/**
 * Values the format previews are drawn with.
 *
 * A preview that shows a single tidy number cannot demonstrate a format: the
 * interesting behaviour is what happens to a large value, a negative one, a
 * zero and a piece of text. These four cover it.
 */
export const PREVIEW_VALUES = Object.freeze([1234567.89, -1234.5, 0, 'text']);

/**
 * The presets the ribbon's Number Format dropdown offers.
 *
 * Each entry is a complete, valid number format rather than a bare category, so
 * choosing one always produces a format the server will accept.
 */
export const NUMBER_FORMAT_PRESETS = Object.freeze([
  { id: 'general', label: 'General', category: 'general', options: {} },
  { id: 'number', label: 'Number', category: 'number', options: { decimals: 2 } },
  { id: 'number-indian', label: 'Number (Indian grouping)', category: 'number', options: { decimals: 2, grouping: 'indian' } },
  { id: 'number-integer', label: 'Number, no decimals', category: 'number', options: { decimals: 0 } },
  { id: 'currency-inr', label: 'Currency (₹)', category: 'currency', options: { currency: 'INR', decimals: 2 } },
  { id: 'currency-usd', label: 'Currency ($)', category: 'currency', options: { currency: 'USD', decimals: 2 } },
  { id: 'currency-eur', label: 'Currency (€)', category: 'currency', options: { currency: 'EUR', decimals: 2 } },
  { id: 'accounting-inr', label: 'Accounting (₹)', category: 'accounting', options: { currency: 'INR', decimals: 2 } },
  { id: 'percentage', label: 'Percentage', category: 'percentage', options: { decimals: 2 } },
  { id: 'date-dmy', label: 'Date (DD/MM/YYYY)', category: 'date', options: { pattern: 'dd/mm/yyyy' } },
  { id: 'date-mdy', label: 'Date (MM/DD/YYYY)', category: 'date', options: { pattern: 'mm/dd/yyyy' } },
  { id: 'date-iso', label: 'Date (YYYY-MM-DD)', category: 'date', options: { pattern: 'yyyy-mm-dd' } },
  { id: 'date-long', label: 'Date (31 Dec 2024)', category: 'date', options: { pattern: 'dd-mmm-yyyy' } },
  { id: 'time-hm', label: 'Time (HH:MM)', category: 'time', options: { pattern: 'hh:mm' } },
  { id: 'time-hms', label: 'Time (HH:MM:SS)', category: 'time', options: { pattern: 'hh:mm:ss' } },
  { id: 'time-ampm', label: 'Time (2:30 PM)', category: 'time', options: { pattern: 'h:mm AM/PM' } },
  { id: 'scientific', label: 'Scientific', category: 'scientific', options: { decimals: 2 } },
  { id: 'fraction', label: 'Fraction', category: 'fraction', options: {} },
  { id: 'custom', label: 'Custom…', category: 'custom', options: { pattern: '#,##0.00' } },
]);

/** The preset whose options match a stored format, or null. */
export function findNumberFormatPreset(numberFormat) {
  if (!numberFormat) return null;
  const safe = sanitizeStoredNumberFormat(numberFormat);
  if (!safe) return null;
  const candidates = NUMBER_FORMAT_PRESETS.filter((preset) => {
    if (preset.category !== safe.category) return false;
    for (const key of ['decimals', 'currency', 'grouping', 'pattern', 'locale', 'negative', 'zero', 'position']) {
      if (preset.options[key] === undefined) continue;
      const declared = safe[key];
      // A preset that declares a property must agree on it. A preset that does
      // not declare it says nothing, and a format that does not carry it is
      // indistinguishable from the default.
      if (declared === undefined) {
        // `decimals` is the one option a format may inherit: a currency that
        // declares its own places leaves the property out on purpose.
        if (key === 'decimals') {
          const inherited = CURRENCIES[safe.currency]?.decimals ?? 2;
          if (inherited === preset.options.decimals) continue;
        }
        return false;
      }
      if (declared !== preset.options[key]) return false;
    }
    return true;
  });
  // The most specific match wins: a preset that pins every option it declares
  // describes the format better than one that leaves options to their defaults.
  candidates.sort((a, b) => Object.keys(b.options).length - Object.keys(a.options).length);
  return candidates[0] || null;
}

/**
 * A short human description of a format, for the ribbon and for tooltips.
 *
 * A currency is named by its symbol and code, because "₹" alone does not say
 * whether the column means rupees or something else that uses the same glyph.
 */
export function describeNumberFormat(numberFormat) {
  if (!numberFormat || !numberFormat.category || numberFormat.category === 'general') return 'General';
  const category = numberFormat.category;
  // A category with its own vocabulary is described by that vocabulary, so the
  // ribbon always shows what the format actually does rather than the closest
  // preset it happens to resemble.
  if (category === 'date') return `Date · ${numberFormat.pattern || 'dd/mm/yyyy'}`;
  if (category === 'time') return `Time · ${numberFormat.pattern || 'hh:mm'}`;
  if (category === 'custom') return `Custom · ${numberFormat.pattern || ''}`;
  if (category === 'scientific') return `Scientific · ${numberFormat.pattern || '0.00E+00'}`;
  if (category === 'fraction') return `Fraction · ${numberFormat.pattern || '# ??/??'}`;
  if (category === 'percentage') {
    return `Percentage · ${Number.isInteger(numberFormat.decimals) ? numberFormat.decimals : 2} dp`;
  }
  const preset = findNumberFormatPreset(numberFormat);
  if (preset) return preset.label;
  if (category === 'currency' || category === 'accounting') {
    const code = numberFormat.currency || 'USD';
    const symbol = CURRENCIES[code]?.symbol || '';
    // The places a currency draws are its own when the format does not say:
    // JPY, KRW, IDR and VND have none, and describing two would be wrong.
    const decimals = Number.isInteger(numberFormat.decimals)
      ? numberFormat.decimals
      : (CURRENCIES[code]?.decimals ?? 2);
    const grouping = (numberFormat.grouping || CURRENCIES[code]?.grouping) === 'indian' ? ' · Indian grouping' : '';
    return `${category === 'accounting' ? 'Accounting' : 'Currency'} ${symbol} ${code} · ${decimals} dp${grouping}`;
  }
  const decimals = Number.isInteger(numberFormat.decimals) ? numberFormat.decimals : 2;
  const grouping = numberFormat.grouping === 'indian' ? ' · Indian grouping' : '';
  return `Number · ${decimals} dp${grouping}`;
}

/** The number format stored on a cell's style, or null. */
export function numberFormatOf(style) {
  if (!style || typeof style !== 'object') return null;
  return sanitizeStoredNumberFormat(style.numberFormat);
}

/** True when a cell style carries a usable number format. */
export function hasNumberFormat(style) {
  return numberFormatOf(style) !== null;
}

/**
 * Formats a stored value for display.
 *
 * A value that cannot be read as the category asks for is drawn as its plain
 * string, so applying a date format to a text column never invents a date.
 *
 * @param {*} value
 * @param {object|null} numberFormat
 * @param {{ dayFirst?: boolean }} [options]
 * @returns {string}
 */
export function displayFormatted(value, numberFormat, options = {}) {
  if (value === null || value === undefined || value === '') return '';
  const safe = sanitizeStoredNumberFormat(numberFormat);
  if (!safe) {
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
  }
  return formatValue(value, 'auto', safe, options);
}

/**
 * Steps the decimal places of a format up or down.
 *
 * The step is clamped, so a format cannot drift outside what a double can hold
 * or below zero places. Returns null when the step would leave the format
 * unchanged, which lets a caller skip a pointless write.
 *
 * @param {object|null} numberFormat
 * @param {number} delta +1 to add a place, -1 to remove one
 * @returns {object|null}
 */
export function stepDecimals(numberFormat, delta) {
  const base = sanitizeStoredNumberFormat(numberFormat)
    || { category: 'number', decimals: 2 };
  const current = Number.isInteger(base.decimals) ? base.decimals : 2;
  const next = Math.min(MAX_DECIMALS, Math.max(0, current + delta));
  if (next === current) return null;
  return { ...base, decimals: next };
}

/**
 * Builds the patch that applies a number format to a selection.
 *
 * The patch is the complete format object rather than a partial one, because
 * decimals, currency and grouping only mean something together. A partial patch
 * would leave a cell with a currency and no decimals, or a grouping mode with
 * nothing to group.
 *
 * @param {object|null} numberFormat
 * @returns {object} a style patch
 */
export function numberFormatPatch(numberFormat) {
  if (!numberFormat || !numberFormat.category || numberFormat.category === 'general') {
    return { numberFormat: null };
  }
  const safe = sanitizeStoredNumberFormat(numberFormat);
  if (!safe) return { numberFormat: null };
  return { numberFormat: safe };
}

/**
 * Validates a custom pattern for the dialog, without throwing.
 *
 * The dialog needs to say *why* a pattern was refused while the user is still
 * typing, and it needs the rendered preview to be empty rather than a crash.
 *
 * @param {string} pattern
 * @returns {{ ok: boolean, error: string|null, sections: Array|null }}
 */
export function validateCustomPattern(pattern) {
  const text = String(pattern ?? '');
  if (text.trim() === '') return { ok: false, error: 'A custom format cannot be empty.', sections: null };
  try {
    const sections = compileCustomPattern(text);
    return { ok: true, error: null, sections };
  } catch (error) {
    if (error instanceof NumberFormatError) return { ok: false, error: error.message, sections: null };
    return { ok: false, error: 'That custom format could not be read.', sections: null };
  }
}

/**
 * Renders the preview table for a custom pattern.
 *
 * @param {string} pattern
 * @param {Array<*>} [values]
 * @returns {Array<{ value: *, rendered: string }>}
 */
export function previewCustomPattern(pattern, values = PREVIEW_VALUES) {
  const validation = validateCustomPattern(pattern);
  if (!validation.ok) return [];
  const numberFormat = { category: 'custom', pattern: String(pattern).trim() };
  return values.map((value) => ({
    value,
    rendered: formatValue(value, 'auto', numberFormat),
  }));
}

/**
 * The format a currency code implies, as a complete number format.
 *
 * A currency brings its symbol, its default decimal places and its native
 * grouping with it, so choosing INR produces `₹1,23,456.78` without the user
 * also having to choose Indian grouping. Choosing USD produces `$1,234,567.89`.
 *
 * @param {string} code
 * @param {object} [overrides]
 * @returns {object}
 */
export function currencyFormat(code, overrides = {}) {
  const upper = String(code || '').toUpperCase();
  if (!CURRENCY_CODES.includes(upper)) return null;
  const info = CURRENCIES[upper];
  return {
    category: 'currency',
    currency: upper,
    decimals: Number.isInteger(info.decimals) ? info.decimals : 2,
    grouping: info.grouping || 'western',
    position: info.position || 'prefix',
    ...overrides,
  };
}

/** True when two number formats describe the same thing. */
export function sameNumberFormat(a, b) {
  const left = sanitizeStoredNumberFormat(a);
  const right = sanitizeStoredNumberFormat(b);
  if (!left && !right) return true;
  if (!left || !right) return false;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}
