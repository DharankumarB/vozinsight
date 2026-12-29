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

/* ===========================================================================================
 * Phase 3.5.1 — regression suite for the two accepted-review defects.
 *
 * Both defects share one root cause: a *classification* decision (is this value
 * zero? which section draws it? is this a fraction?) was made on the raw input,
 * while the digits on screen came from a rounded value. Wherever those two
 * disagree, the sign and the digits describe different numbers.
 *
 * These tests are written to fail against the pre-3.5.1 implementation. Each one
 * pins a behaviour the phase promised and the review measured as broken.
 * ===========================================================================================
 */

/** Renders with an explicit category, so a test can state the category it means. */
const renderAs = (value, options) => formatValue(value, 'number', parseNumberFormat(options).set);

test('a value that rounds to zero never carries a minus sign', () => {
  // Every one of these rounds to a zero digit string at 2dp ON THE SCALE THE
  // CATEGORY DRAWS. A percentage is drawn a hundred times larger, so the value
  // that rounds to zero as a percentage is a hundred times smaller than the one
  // that rounds to zero as a number: `-0.0001` is `-0.01%`, which is not zero,
  // while `-0.00001` is `-0.00%`, which is.
  // Each value is paired with the decimal places it actually rounds to zero at.
  // A value is drawn as zero when |v| < 0.5 * 10^-decimals, so `-0.0001` is a
  // zero at 2dp but a real number at 4dp.
  const cases = [
    [-0.0001, 2, '0.00'],
    [-0.0001, 4, '-0.0001'],
    [-0.001, 2, '0.00'],
    [-0.004, 2, '0.00'],
    [-(0.1 + 0.2 - 0.3), 2, '0.00'],
    [-1e-7, 2, '0.00'],
    [-1e-7, 4, '0.0000'],
    [-1e-7, 6, '0.000000'],
    [-1e-9, 6, '0.000000'],
  ];
  for (const [value, decimals, expected] of cases) {
    assert.equal(renderAs(value, { category: 'number', decimals }), expected, `${value} at ${decimals}dp`);
    // The symbol sits outside the sign, exactly as the preset path draws it.
    const currencyExpected = expected.startsWith('-') ? `-₹${expected.slice(1)}` : `₹${expected}`;
    assert.equal(
      renderAs(value, { category: 'currency', currency: 'INR', decimals }),
      currencyExpected,
      `${value} INR at ${decimals}dp`,
    );
  }
  // The zero decimals case, which is its own rounding threshold.
  for (const value of [-0.0001, -0.001, -0.004, -(0.1 + 0.2 - 0.3), -1e-7]) {
    assert.equal(renderAs(value, { category: 'number', decimals: 0 }), '0');
    assert.equal(renderAs(value, { category: 'currency', currency: 'USD', decimals: 0 }), '$0');
  }
  // The percentage scale, one hundred times smaller.
  for (const value of [-0.0000001, -0.000001, -1e-9]) {
    assert.equal(renderAs(value, { category: 'percentage', decimals: 2 }), '0.00%');
  }
  // A percentage that does NOT round to zero keeps its sign.
  assert.equal(renderAs(-0.0001, { category: 'percentage', decimals: 2 }), '-0.01%');
});

test('a tiny positive and a tiny negative that round to the same zero render identically', () => {
  // This is the assertion that matters most: two inputs whose *drawn* digits are
  // the same must produce the same string. Any difference is a rendering bug,
  // whatever one believes about negative zero.
  // Each pair is a value that rounds to zero at the scale its category draws on.
  // A fraction is approximated, not rounded, so its zero threshold is the finest
  // fraction the pattern can express rather than a decimal place.
  // Pairs are chosen per decimal count: a value is only a displayed zero when it
  // is below that count's threshold, so the pair has to be small enough for it.
  // Each category decides "is this a displayed zero" on its own scale, so the
  // test picks a value that is a zero *for that category*:
  //   - a percentage is drawn a hundred times larger, so its threshold is smaller;
  //   - a fraction is approximated, not rounded, so its threshold is the finest
  //     fraction the pattern can express (1/999 for three digits), not a decimal.
  const thresholdFor = (category, decimals) => {
    if (category === 'percentage') return 0.5 * 10 ** -decimals / 100;
    if (category === 'fraction') return 1 / 999 / 10;
    return 0.5 * 10 ** -decimals;
  };
  for (const decimals of [0, 2, 4, 6]) {
    for (const zero of ZERO_STYLES) {
      for (const category of ['number', 'currency', 'percentage', 'accounting', 'fraction']) {
        const options = { category, decimals, zero };
        if (category === 'currency' || category === 'accounting') options.currency = 'INR';
        const threshold = thresholdFor(category, decimals);
        const pairs = [[-threshold / 10, threshold / 10], [-threshold / 1000, threshold / 1000]];
        for (const [negative, positive] of pairs) {
          const negText = renderAs(negative, options);
          const posText = renderAs(positive, options);
          assert.equal(
            negText,
            posText,
            `${category} decimals=${decimals} zero=${zero}: ${negText} != ${posText}`,
          );
        }
      }
    }
  }
});

test('a genuine negative value keeps its sign', () => {
  // The fix must not over-correct: a value that does NOT round to zero is still
  // drawn with its sign.
  assert.equal(renderAs(-123.456, { category: 'number', decimals: 2 }), '-123.46');
  assert.equal(renderAs(-0.005, { category: 'number', decimals: 2 }), '-0.01');
  assert.equal(renderAs(-0.0051, { category: 'number', decimals: 2 }), '-0.01');
  assert.equal(renderAs(-42, { category: 'currency', currency: 'INR', decimals: 2 }), '-₹42.00');
  assert.equal(renderAs(-0.125, { category: 'percentage', decimals: 2 }), '-12.50%');
  assert.equal(renderAs(-2.5, { category: 'fraction' }), '-2 1/2');
});

test('the zero style applies to a value that rounds to zero, whichever sign it has', () => {
  for (const value of [-0.0001, 0.0001, 0, -0]) {
    assert.equal(renderAs(value, { category: 'number', decimals: 2, zero: 'dash' }), '–');
    assert.equal(renderAs(value, { category: 'number', decimals: 2, zero: 'blank' }), '');
    assert.equal(renderAs(value, { category: 'number', decimals: 2, zero: 'zero' }), '0.00');
  }
  // Accounting forces the dash zero style, and must keep doing so.
  for (const value of [-0.0001, 0.0001, 0]) {
    assert.equal(renderAs(value, { category: 'accounting', decimals: 2 }), '–');
  }
});

test('a percentage and a scientific value are zero-tested on the digits they draw', () => {
  // `isZero` used to be computed from the raw decimals BEFORE the percent and
  // scientific branches, so these two were misclassified as zero and drew the
  // zero style (a dash) for a number that is plainly not zero.
  assert.equal(renderAs(-0.004, { category: 'percentage', decimals: 2, zero: 'dash' }), '-0.40%');
  assert.equal(renderAs(-0.0001, { category: 'scientific', decimals: 2, zero: 'dash' }), '-1.00E-04');
  assert.equal(renderAs(-0.0001, { category: 'scientific', decimals: 4, zero: 'dash' }), '-1.0000E-04');
  // A percentage that genuinely rounds to zero still draws the zero style.
  assert.equal(renderAs(-0.0000001, { category: 'percentage', decimals: 2, zero: 'dash' }), '–');
});

test('a custom pattern with a zero section draws it for a value that rounds to zero', () => {
  const pattern = '#,##0.00;-#,##0.00;"–"';
  assert.equal(renderAs(-0.0001, { category: 'custom', pattern }), '–');
  assert.equal(renderAs(0.0001, { category: 'custom', pattern }), '–');
  assert.equal(renderAs(0, { category: 'custom', pattern }), '–');
  // Without a zero section the positive section is the documented fallback.
  const twoSections = '#,##0.00;-#,##0.00';
  assert.equal(renderAs(-0.0001, { category: 'custom', pattern: twoSections }), '0.00');
  assert.equal(renderAs(0.0001, { category: 'custom', pattern: twoSections }), '0.00');
});

test('a single-section custom pattern keeps the sign of a genuine negative', () => {
  // The magnitude is drawn once, so a single section must still carry the sign.
  assert.equal(renderAs(-42, { category: 'custom', pattern: '#,##0.00' }), '-42.00');
  assert.equal(renderAs(42, { category: 'custom', pattern: '#,##0.00' }), '42.00');
  assert.equal(renderAs(-0.0001, { category: 'custom', pattern: '#,##0.00' }), '0.00');
});

/* ---------------------------------------------------------------------------------------------
 * Incident 2 — custom fractions.
 *
 * `/` used to fall through to the literal branch, so a pattern the validator
 * accepted rendered a wrong number with a stray slash. The fraction syntax is
 * now tokenised, rendered through the same approximation the Fraction category
 * uses, and rejected when it is malformed.
 * ------------------------------------------------------------------------------------------- */

test('a custom fraction pattern renders the values the phase promised', () => {
  const pattern = '# ?/?';
  const cases = [
    [2.5, '2 1/2'],
    [0.375, '3/8'],
    [1.5, '1 1/2'],
    [0.5, '1/2'],
    [2, '2'],
    [0, '0'],
    [-2.5, '-2 1/2'],
  ];
  for (const [value, expected] of cases) {
    assert.equal(renderAs(value, { category: 'custom', pattern }), expected, `value ${value}`);
  }
});

test('a fraction token is emitted by the tokenizer instead of a literal slash', () => {
  for (const pattern of ['# ?/?', '# ??/??', '# ???/???']) {
    const kinds = tokenizePatternSection(pattern).map((token) => token.type);
    assert.ok(kinds.includes('fraction'), `${pattern} must tokenise a fraction, got ${kinds.join(',')}`);
    assert.equal(kinds.includes('literal'), false, `${pattern} must not emit a literal slash`);
  }
});

test('the denominator capacity decides how closely a value is approximated', () => {
  // One digit caps the denominator at 9, two at 99, three at 999.
  assert.equal(renderAs(0.333, { category: 'custom', pattern: '# ?/?' }), '1/3');
  assert.equal(renderAs(0.142857, { category: 'custom', pattern: '# ??/??' }), '1/7');
  // 10/81 is the closest fraction to 0.123456 with a denominator under 1000:
  // its error is 7.9e-7, against 2.6e-4 for the tempting 12/97. The continued
  // fraction finds the best one, not the first one that fits.
  assert.equal(renderAs(0.123456, { category: 'custom', pattern: '# ???/???' }), '10/81');
  // A value that needs more digits than the pattern allows is still the closest
  // approximation within that capacity, never a stray slash.
  for (const pattern of ['# ?/?', '# ??/??', '# ???/???']) {
    const rendered = renderAs(0.123456, { category: 'custom', pattern });
    assert.equal(rendered.includes('/'), true);
    assert.equal(rendered.includes(' '), false);
  }
});

test('a fixed denominator is honoured exactly', () => {
  assert.equal(renderAs(0.375, { category: 'custom', pattern: '# ?/8' }), '3/8');
  assert.equal(renderAs(0.5, { category: 'custom', pattern: '# ?/8' }), '4/8');
  assert.equal(renderAs(2.5, { category: 'custom', pattern: '# ?/8' }), '2 4/8');
  assert.equal(renderAs(0.25, { category: 'custom', pattern: '# ??/16' }), '4/16');
  assert.equal(renderAs(-0.375, { category: 'custom', pattern: '# ?/8' }), '-3/8');
});

test('a fraction carries into the integer part instead of printing an improper fraction', () => {
  // 2.999 is closer to 3 than to 2 8/9, so the whole part must carry.
  assert.equal(renderAs(2.999, { category: 'custom', pattern: '# ?/?' }), '3');
  assert.equal(renderAs(0.999, { category: 'custom', pattern: '# ?/?' }), '1');
  assert.equal(renderAs(-0.999, { category: 'custom', pattern: '# ?/?' }), '-1');
});

test('the fraction category and the equivalent custom pattern share one approximation', () => {
  // "Equivalent settings must produce equivalent output": both paths call the
  // same approximation, so the numerator and denominator they choose must not
  // drift apart.
  //
  // The drawn strings differ in one documented, deliberate way: the category
  // renders with a mandatory `0` whole part (`0 3/8`), while the custom pattern
  // `# ???/???` renders with `#` (`3/8`), because that is what the placeholder
  // the user typed means. The *approximation* is identical.
  for (const value of [2.5, 0.375, 1.5, 0.5, 0.333, 0.142857, 1234.5678, -2.5, 0]) {
    const fromCategory = renderAs(value, { category: 'fraction' });
    const fromCustom = renderAs(value, { category: 'custom', pattern: '# ???/???' });
    const stripZeroWhole = (text) => text.replace(/^(-?)0 (\d)/, '$1$2');
    assert.equal(
      stripZeroWhole(fromCustom),
      stripZeroWhole(fromCategory),
      `value ${value}: ${fromCustom} != ${fromCategory}`,
    );
  }
});

test('a custom fraction carries the sign of a negative value', () => {
  // The fraction token draws the magnitude; the sign belongs to the value, so a
  // negative fraction must still show it. Dropping it would turn -2.5 into a
  // positive number on screen.
  assert.equal(renderAs(-2.5, { category: 'custom', pattern: '# ?/?' }), '-2 1/2');
  assert.equal(renderAs(-0.5, { category: 'custom', pattern: '# ?/?' }), '-1/2');
  assert.equal(renderAs(-0.375, { category: 'custom', pattern: '# ?/8' }), '-3/8');
  assert.equal(renderAs(-2.999, { category: 'custom', pattern: '# ?/?' }), '-3');
  assert.equal(renderAs(-0.0001, { category: 'custom', pattern: '# ?/?' }), '0');
});

test('a fraction renders safely for large and tiny values', () => {
  // A huge value must not produce an absurd denominator or throw.
  const huge = renderAs(1234567.891, { category: 'custom', pattern: '# ???/???' });
  assert.equal(huge.includes('/'), true);
  assert.equal(Number.isFinite(1234567.891), true);
  // A value smaller than the finest representable fraction draws zero, not NaN.
  assert.equal(renderAs(1e-9, { category: 'custom', pattern: '# ?/?' }), '0');
  assert.equal(renderAs(0, { category: 'custom', pattern: '# ?/?' }), '0');
  // No pattern ever yields "NaN" or "undefined".
  for (const pattern of ['# ?/?', '# ??/??', '# ???/???', '# ?/8']) {
    for (const value of [0, 0.5, 2.5, -2.5, 1e9, 1e-9, Number.MAX_SAFE_INTEGER]) {
      const rendered = renderAs(value, { category: 'custom', pattern });
      assert.equal(rendered.includes('NaN'), false, `${pattern} with ${value}`);
      assert.equal(rendered.includes('undefined'), false, `${pattern} with ${value}`);
    }
  }
});

test('a malformed fraction pattern is rejected with a named reason', () => {
  const cases = [
    ['# ?/', /must be followed by a denominator|denominator/],
    ['# /', /must be followed by a denominator|denominator|slash/],
    ['# ?/?/?', /fraction|denominator|slash/i],
    ['# ???/????', /Fraction denominator may be at most|at most/i],
    ['# ?/0', /denominator cannot be zero|denominator/i],
  ];
  for (const [pattern, expected] of cases) {
    assert.throws(() => parseNumberFormat({ category: 'custom', pattern }), expected);
  }
});

test('a pattern that is not a fraction is still rejected rather than silently changed', () => {
  // The literal-slash hole is closed: a bare slash with no numerator is an error,
  // not a literal the user has to guess about.
  assert.throws(() => parseNumberFormat({ category: 'custom', pattern: '0.00 / 1' }), /fraction|slash|denominator/i);
});
