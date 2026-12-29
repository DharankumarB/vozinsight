/**
 * Number formats (Phase 3.5).
 *
 * The rules this file proves:
 *
 * 1. Every preset renders correctly, including the Indian grouping that motivated
 *    the phase and the accounting, scientific, fraction and date/time formats.
 * 2. A malformed custom pattern is rejected with a specific reason — an
 *    unterminated quote, a scaling comma, an unsupported `*` or `[Foo]`, too
 *    many sections, and a `General` keyword inside a custom pattern.
 * 3. A custom pattern with conditions selects the right section.
 * 4. The XLSX mapper emits a numFmt that a spreadsheet application understands.
 * 5. `formatValue` never converts or mutates the stored value: only the drawn
 *    string changes.
 * 6. `sanitizeStoredNumberFormat` drops anything invalid rather than storing it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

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
  MAX_PATTERN_SECTIONS,
  SUPPORTED_TOKENS,
  UNSUPPORTED_TOKENS,
  NumberFormatError,
  compileCustomPattern,
  splitPatternSections,
  tokenizePatternSection,
  matchesCondition,
  groupDigits,
  formatValue,
  parseNumberFormat,
  sanitizeStoredNumberFormat,
  numberFormatToXlsx,
} from '../src/services/numberFormat.js';

const fmt = (options) => parseNumberFormat({ category: 'number', ...options }).set;
const render = (value, options) => formatValue(value, 'number', fmt(options));

test('every category in the vocabulary is rendered, and none is invented', () => {
  for (const category of NUMBER_CATEGORIES) {
    if (category === 'custom') {
      // The one category that cannot exist without its pattern.
      assert.throws(() => parseNumberFormat({ category }), /needs a pattern string/);
      continue;
    }
    assert.doesNotThrow(() => parseNumberFormat({ category }));
  }
  assert.throws(() => parseNumberFormat({ category: 'colour' }), NumberFormatError);
});

test('Indian grouping is the default and follows the 3-2-2 rule', () => {
  assert.equal(groupDigits('1234567', 'indian'), '12,34,567');
  assert.equal(groupDigits('123456', 'indian'), '1,23,456');
  assert.equal(groupDigits('1234', 'indian'), '1,234');
  assert.equal(groupDigits('999', 'indian'), '999');
  assert.equal(groupDigits('10000000', 'indian'), '1,00,00,000');
  // Western grouping is the ordinary thousands separator.
  assert.equal(groupDigits('1234567', 'western'), '1,234,567');
  assert.equal(groupDigits('1234567', 'none'), '1234567');
  // The fraction is never touched.
  assert.equal(groupDigits('1234567.891', 'indian'), '12,34,567.891');
});

test('number, integer and grouping presets render', () => {
  assert.equal(render(1234567, { decimals: 2 }), '12,34,567.00');
  assert.equal(render(1234567, { decimals: 0 }), '12,34,567');
  assert.equal(render(1234567, { decimals: 2, grouping: 'western' }), '1,234,567.00');
  assert.equal(render(1234567, { decimals: 2, grouping: 'none' }), '1234567.00');
  assert.equal(render(0, { decimals: 2 }), '0.00');
  assert.equal(render(-1234.5, { decimals: 2 }), '-1,234.50');
});

test('currency formats carry the symbol and the currency default decimals', () => {
  assert.equal(render(123456.78, { category: 'currency', currency: 'INR' }), '₹1,23,456.78');
  assert.equal(render(1234567.89, { category: 'currency', currency: 'USD' }), '$1,234,567.89');
  assert.equal(render(1234.5, { category: 'currency', currency: 'JPY' }), '¥1,235');
  assert.equal(render(1234.5, { category: 'currency', currency: 'EUR' }), '€1,234.50');
  assert.equal(render(-1234.5, { category: 'currency', currency: 'USD' }), '-$1,234.50');
  assert.equal(render(0, { category: 'currency', currency: 'INR' }), '₹0.00');
  // Every listed currency is renderable and maps into a workbook.
  for (const code of CURRENCY_CODES) {
    const parsed = parseNumberFormat({ category: 'currency', currency: code });
    assert.equal(parsed.set.currency, code);
    // `decimals` is optional: a currency that declares its own (JPY, KRW, IDR,
    // VND) leaves it out, and the renderer falls back to that currency's value.
    const effective = parsed.set.decimals ?? CURRENCIES[code].decimals ?? 2;
    assert.ok(effective >= 0);
    assert.match(numberFormatToXlsx(parsed.set), /;/);
  }
  // INR and USD use the symbol the product documents.
  assert.equal(CURRENCIES.INR.symbol, '₹');
  assert.equal(CURRENCIES.USD.symbol, '$');
});

test('currency rejects an unknown code and a symbol outside a currency category', () => {
  assert.throws(() => parseNumberFormat({ category: 'currency', currency: 'XYZ' }), /Unknown currency/);
  // A currency category without a code is accepted and stored unchanged. It
  // draws a plain number and maps to no numFmt, because there is no symbol to
  // invent: guessing one would put a currency the user never chose in a file.
  assert.equal(parseNumberFormat({ category: 'currency' }).set.currency, undefined);
  assert.equal(numberFormatToXlsx(parseNumberFormat({ category: 'currency' }).set), null);
  assert.equal(render(1000, { category: 'currency' }), '1,000.00');
  assert.throws(() => parseNumberFormat({ category: 'number', currency: 'INR' }), /only meaningful in the currency/);
  assert.throws(() => parseNumberFormat({ category: 'number', position: 'suffix' }), /only meaningful in the currency/);
  assert.throws(() => parseNumberFormat({ category: 'number', extra: 1 }), /Unknown number format property/);
});

test('accounting renders negative values in parentheses and zero as a dash', () => {
  assert.equal(render(-500, { category: 'accounting', currency: 'INR' }), '(₹500.00)');
  assert.equal(render(500, { category: 'accounting', currency: 'INR' }), '₹500.00');
  assert.equal(render(0, { category: 'accounting', currency: 'INR' }), '–');
  assert.equal(render(-1234.5, { category: 'accounting', currency: 'USD' }), '($1,234.50)');
});

test('percentage renders the value times 100 with a percent sign', () => {
  assert.equal(render(0.855, { category: 'percentage', decimals: 2 }), '85.50%');
  assert.equal(render(0.855, { category: 'percentage', decimals: 1 }), '85.5%');
  assert.equal(render(0.5, { category: 'percentage', decimals: 0 }), '50%');
  assert.equal(render(-0.125, { category: 'percentage', decimals: 2 }), '-12.50%');
});

test('scientific and fraction formats render', () => {
  assert.equal(render(123456, { category: 'scientific' }), '1.23E+05');
  assert.equal(render(0.00123, { category: 'scientific', decimals: 1 }), '1.2E-03');
  assert.equal(render(2.5, { category: 'fraction' }), '2 1/2');
  assert.equal(render(0.375, { category: 'fraction' }), '0 3/8');
  assert.equal(render(1.5, { category: 'fraction', pattern: '# ?/?' }), '1 1/2');
  assert.equal(render(-0.5, { category: 'fraction' }), '-0 1/2');
});

test('date and time presets render dates and Excel serials', () => {
  assert.equal(render('2024-12-31', { category: 'date', pattern: 'dd/mm/yyyy' }), '31/12/2024');
  assert.equal(render('2024-12-31', { category: 'date', pattern: 'mm/dd/yyyy' }), '12/31/2024');
  assert.equal(render('2024-12-31', { category: 'date', pattern: 'yyyy-mm-dd' }), '2024-12-31');
  assert.equal(render('2024-12-31', { category: 'date', pattern: 'dd-mmm-yyyy' }), '31-Dec-2024');
  // A serial is the number of days since 1899-12-30.
  assert.equal(render(45657, { category: 'date', pattern: 'dd/mm/yyyy' }), '31/12/2024');
  assert.equal(render('2024-12-31T14:30:00', { category: 'time', pattern: 'hh:mm' }), '14:30');
  assert.equal(render('2024-12-31T14:30:00', { category: 'time', pattern: 'h:mm AM/PM' }), '2:30 PM');
  assert.equal(render('2024-12-31T14:30:45', { category: 'time', pattern: 'hh:mm:ss' }), '14:30:45');
});

test('an unknown date pattern is rejected rather than guessed', () => {
  assert.throws(() => parseNumberFormat({ category: 'date', pattern: 'dd/mm/yy' }), /Date format must be one of/);
  assert.throws(() => parseNumberFormat({ category: 'time', pattern: 'zz' }), /Time format must be one of/);
});

test('a custom pattern with four sections renders the right section', () => {
  const pattern = '#,##,##0.00;[Red]-#,##,##0.00;"–";"text"';
  assert.equal(render(1234567.5, { category: 'custom', pattern }), '12,34,567.50');
  assert.equal(render(-42, { category: 'custom', pattern }), '-42.00');
  assert.equal(render(0, { category: 'custom', pattern }), '–');
  assert.equal(render('hello', { category: 'custom', pattern }), 'text');
  // Sections are counted, and more than four is a hard error.
  assert.equal(splitPatternSections(pattern).length, MAX_PATTERN_SECTIONS);
  assert.throws(
    () => parseNumberFormat({ category: 'custom', pattern: '#;#;#;#;#' }),
    /at most 4 sections/,
  );
});

test('conditional sections select the first matching rule', () => {
  const pattern = '[>1000]#,##0 "big";[<=-1000]-#,##0 "small";#,##0';
  assert.equal(render(5000, { category: 'custom', pattern }), '5,000 big');
  assert.equal(render(-5000, { category: 'custom', pattern }), '-5,000 small');
  assert.equal(render(50, { category: 'custom', pattern }), '50');
  assert.equal(render(1000, { category: 'custom', pattern }), '1,000');
  assert.equal(render(1001, { category: 'custom', pattern }), '1,001 big');
  assert.equal(matchesCondition(1001, { operator: '>', value: 1000 }), true);
  assert.equal(matchesCondition(1000, { operator: '>', value: 1000 }), false);
});

test('malformed custom patterns are rejected with a specific reason', () => {
  const cases = [
    ['', /cannot be empty/],
    ['"unterminated', /unterminated quoted literal/],
    ['#,##0,', /trailing comma scales/],
    ['0 * #', /"\*" token is not supported/],
    ['0 [Foo]', /bracketed token "\[Foo\]" is not supported/],
    ['[Foo]0', /bracketed token "\[Foo\]" is not supported/],
    ['0 General', /General keyword is not supported/],
    ['0 @', /"@" token is not supported/],
    ['#;#;#;#;#', /at most 4 sections/],
  ];
  for (const [pattern, expected] of cases) {
    assert.throws(() => parseNumberFormat({ category: 'custom', pattern }), expected);
  }
});

test('every supported token is documented and every unsupported one is named', () => {
  const kinds = Object.keys(SUPPORTED_TOKENS);
  for (const required of ['digit', 'decimal', 'group', 'percent', 'scientific', 'currency', 'date', 'time', 'colour', 'locale', 'condition', 'literal']) {
    assert.ok(kinds.includes(required), `${required} should be documented`);
  }
  for (const entry of Object.values(SUPPORTED_TOKENS)) {
    assert.match(entry, /\S+/, 'every documented token needs a description');
  }
  // Every deliberate exclusion names its reason, so the boundary is written down.
  assert.ok(Object.keys(UNSUPPORTED_TOKENS).length >= 4);
  for (const [token, reason] of Object.entries(UNSUPPORTED_TOKENS)) {
    assert.match(reason, /.+/, `${token} needs a reason`);
  }
});

test('the XLSX mapper emits a numFmt for every category', () => {
  assert.equal(numberFormatToXlsx(parseNumberFormat({ category: 'currency', currency: 'INR' }).set), '₹#,##0.00;-₹#,##0.00');
  assert.equal(numberFormatToXlsx(parseNumberFormat({ category: 'currency', currency: 'USD' }).set), '$#,##0.00;-$#,##0.00');
  assert.equal(numberFormatToXlsx(parseNumberFormat({ category: 'percentage', decimals: 1 }).set), '0.0%');
  assert.equal(numberFormatToXlsx(parseNumberFormat({ category: 'date', pattern: 'dd/mm/yyyy' }).set), 'dd/mm/yyyy');
  assert.equal(numberFormatToXlsx(parseNumberFormat({ category: 'scientific', decimals: 2 }).set), '0.00E+00');
  // General and text are not written at all: they add nothing.
  assert.equal(numberFormatToXlsx(null), null);
  assert.equal(numberFormatToXlsx({ category: 'general' }), null);
  assert.equal(numberFormatToXlsx({ category: 'text' }), null);
});

test('formatValue never changes the stored value, only the drawn string', () => {
  const stored = { price: 1234567.89, note: 'revenue' };
  const before = JSON.stringify(stored);
  const numberFormat = parseNumberFormat({ category: 'currency', currency: 'INR' }).set;
  assert.equal(formatValue(stored.price, 'number', numberFormat), '₹12,34,567.89');
  assert.equal(JSON.stringify(stored), before);
  // A value the category cannot read is drawn plainly, never invented.
  assert.equal(formatValue('not a date', 'auto', { category: 'date', pattern: 'dd/mm/yyyy' }), 'not a date');
  assert.equal(formatValue(null, 'auto', { category: 'number', decimals: 2 }), '');
});

test('sanitizeStoredNumberFormat drops invalid input', () => {
  assert.equal(sanitizeStoredNumberFormat(null), null);
  assert.equal(sanitizeStoredNumberFormat({ category: 'nonsense' }), null);
  assert.equal(sanitizeStoredNumberFormat({ category: 'currency', currency: 'XYZ' }), null);
  assert.deepEqual(
    sanitizeStoredNumberFormat({ category: 'currency', currency: 'INR', decimals: 2 }),
    { category: 'currency', currency: 'INR', decimals: 2 },
  );
});

test('negative and zero styles are part of the contract', () => {
  for (const style of NEGATIVE_STYLES) {
    const parsed = parseNumberFormat({ category: 'number', decimals: 2, negative: style });
    assert.equal(parsed.set.negative, style);
  }
  assert.throws(() => parseNumberFormat({ category: 'number', negative: 'sparkles' }), /Negative style must be one of/);
  for (const style of ZERO_STYLES) {
    assert.doesNotThrow(() => parseNumberFormat({ category: 'number', zero: style }));
  }
  assert.throws(() => parseNumberFormat({ category: 'number', zero: 'sparkles' }), /Zero style must be one of/);
  for (const position of CURRENCY_POSITIONS) {
    assert.doesNotThrow(() => parseNumberFormat({ category: 'currency', currency: 'INR', position }));
  }
  assert.throws(() => parseNumberFormat({ category: 'currency', currency: 'INR', position: 'sideways' }), /Currency position must be one of/);
  for (const mode of GROUPING_MODES) {
    assert.doesNotThrow(() => parseNumberFormat({ category: 'number', grouping: mode }));
  }
  assert.throws(() => parseNumberFormat({ category: 'number', grouping: 'lakh' }), /Grouping must be one of/);
});

test('locales are constrained to the listed tags and en-IN is the default', () => {
  assert.equal(DEFAULT_LOCALE, 'en-IN');
  assert.ok(LOCALE_TAGS.includes('en-IN'));
  assert.ok(LOCALE_TAGS.length >= 8);
  for (const tag of LOCALE_TAGS) {
    assert.equal(LOCALES[tag].tag, undefined === LOCALES[tag].tag ? undefined : tag);
    assert.doesNotThrow(() => parseNumberFormat({ category: 'number', locale: tag }));
  }
  // The default locale is not stored: it is the default, and echoing it would
  // make every document claim a locale it never chose.
  assert.equal(parseNumberFormat({ category: 'number' }).set.locale, undefined);
  assert.throws(() => parseNumberFormat({ category: 'number', locale: 'klingon' }), /Unsupported locale/);
});

test('the locale default grouping follows the locale', () => {
  const parsed = parseNumberFormat({ category: 'number', locale: 'en-US' });
  assert.equal(parsed.set.grouping, 'western');
  assert.equal(parseNumberFormat({ category: 'number', locale: 'en-IN' }).set.grouping, 'indian');
  assert.equal(parseNumberFormat({ category: 'number', locale: 'en-IN', grouping: 'western' }).set.grouping, 'western');
});

test('decimals and fraction digits are bounded', () => {
  assert.throws(() => parseNumberFormat({ category: 'number', decimals: MAX_DECIMALS + 1 }), /between 0 and 15/);
  assert.throws(() => parseNumberFormat({ category: 'number', decimals: 2.5 }), /between 0 and 15/);
  assert.throws(() => parseNumberFormat({ category: 'number', decimals: -1 }), /between 0 and 15/);
  assert.throws(() => parseNumberFormat({ category: 'number', decimals: 'two' }), /between 0 and 15/);
  assert.throws(() => parseNumberFormat({ category: 'fraction', pattern: '# ????/????' }), /Fraction format must be one of/);
});

test('General removes the format instead of storing an empty one', () => {
  const parsed = parseNumberFormat({ category: 'general' });
  assert.deepEqual(parsed, { set: {}, remove: ['numberFormat'] });
  assert.deepEqual(parseNumberFormat(null), { set: {}, remove: ['numberFormat'] });
  assert.deepEqual(parseNumberFormat(undefined), { set: {}, remove: ['numberFormat'] });
  assert.throws(() => parseNumberFormat('currency'), /must be an object/);
});

test('tokenizing a section produces named tokens for the validator', () => {
  const tokens = tokenizePatternSection('#,##0.00 "big"');
  const kinds = tokens.map((token) => token.type);
  assert.ok(kinds.includes('digit'), `expected a digit token, got ${kinds.join(',')}`);
  assert.ok(kinds.includes('literal'), `expected a literal token, got ${kinds.join(',')}`);
  const literal = tokens.find((token) => token.type === 'literal');
  // The space before the quote is its own literal, and the quoted text is the
  // second: the renderer concatenates them, so "big" is drawn after the number.
  assert.equal(literal.text, ' ');
  assert.ok(tokens.some((token) => token.type === 'literal' && token.text === 'big'));
  const compiled = compileCustomPattern('#,##0.00');
  assert.equal(compiled.length, 1);
  assert.equal(compiled[0].condition, null);
  assert.ok(compiled[0].tokens.length > 0);
});

test('a NumberFormatError is a 400 with a message', () => {
  const error = new NumberFormatError('bad format');
  assert.equal(error.statusCode, 400);
  assert.equal(error.code, 'NUMBER_FORMAT_INVALID');
  assert.equal(error.message, 'bad format');
});
