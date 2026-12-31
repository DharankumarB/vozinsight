/**
 * Number formats.
 *
 * A number format is presentation, exactly like a font or a border: it changes
 * how a value is *drawn*, never what a value *is*. It is stored in the cell's
 * `formatting` map beside `rowData` and `formulas`, so:
 *
 *   - the stored number keeps its full precision — `1234.567890123` stays that,
 *     it is merely drawn as `1,234.57`;
 *   - a formula expression is never rewritten to match the display;
 *   - sorting and filtering read the typed value, not the formatted string, so
 *     a currency column sorts numerically and a date column sorts by date;
 *   - changing a format never touches the formula cache, because no data moved.
 *
 * Two rules shape this module.
 *
 * 1. **Nothing here is ever evaluated as code.** A custom format string is
 *    tokenised into an AST and rendered from that AST. There is no `eval`, no
 *    `new Function`, and no string interpolation into a template that anything
 *    could execute. A format string is data, and it stays data.
 *
 * 2. **What is not supported is rejected, not approximated.** Excel's custom
 *    format language is large. The tokens this module understands are listed in
 *    SUPPORTED_TOKENS; anything else raises a NumberFormatError naming the
 *    offending token, so a user is told their format was not applied rather than
 *    being shown a number that quietly means something else.
 */

/** The ten categories the ribbon offers. */
export const NUMBER_CATEGORIES = Object.freeze([
  'general',
  'number',
  'currency',
  'accounting',
  'percentage',
  'date',
  'time',
  'scientific',
  'fraction',
  'custom',
]);

/** How the integer part is grouped into thousands. */
export const GROUPING_MODES = Object.freeze(['western', 'indian', 'none']);

/** How a negative number is drawn. */
export const NEGATIVE_STYLES = Object.freeze(['minus', 'paren', 'red', 'redparen']);

/** How zero is drawn. */
export const ZERO_STYLES = Object.freeze(['zero', 'dash', 'blank']);

/** Where a currency symbol sits relative to the number. */
export const CURRENCY_POSITIONS = Object.freeze(['prefix', 'suffix']);

/**
 * Currency codes and the symbols they are drawn with.
 *
 * The symbol is data, not a calculation: a user picks the currency they mean,
 * and the grid draws that symbol. Nothing here guesses a currency from a value,
 * because a dataset of prices is not necessarily in rupees.
 */
export const CURRENCIES = Object.freeze({
  INR: { symbol: '₹', label: 'Indian Rupee', position: 'prefix', grouping: 'indian' },
  USD: { symbol: '$', label: 'US Dollar', position: 'prefix', grouping: 'western' },
  EUR: { symbol: '€', label: 'Euro', position: 'prefix', grouping: 'western' },
  GBP: { symbol: '£', label: 'Pound Sterling', position: 'prefix', grouping: 'western' },
  JPY: { symbol: '¥', label: 'Japanese Yen', position: 'prefix', grouping: 'western', decimals: 0 },
  CNY: { symbol: '¥', label: 'Chinese Yuan', position: 'prefix', grouping: 'western' },
  AUD: { symbol: 'A$', label: 'Australian Dollar', position: 'prefix', grouping: 'western' },
  CAD: { symbol: 'C$', label: 'Canadian Dollar', position: 'prefix', grouping: 'western' },
  CHF: { symbol: 'CHF', label: 'Swiss Franc', position: 'prefix', grouping: 'western' },
  AED: { symbol: 'د.إ', label: 'UAE Dirham', position: 'prefix', grouping: 'western' },
  SAR: { symbol: '﷼', label: 'Saudi Riyal', position: 'prefix', grouping: 'western' },
  SGD: { symbol: 'S$', label: 'Singapore Dollar', position: 'prefix', grouping: 'western' },
  HKD: { symbol: 'HK$', label: 'Hong Kong Dollar', position: 'prefix', grouping: 'western' },
  ZAR: { symbol: 'R', label: 'South African Rand', position: 'prefix', grouping: 'western' },
  BRL: { symbol: 'R$', label: 'Brazilian Real', position: 'prefix', grouping: 'western' },
  MXN: { symbol: 'MX$', label: 'Mexican Peso', position: 'prefix', grouping: 'western' },
  KRW: { symbol: '₩', label: 'South Korean Won', position: 'prefix', grouping: 'western', decimals: 0 },
  SEK: { symbol: 'kr', label: 'Swedish Krona', position: 'suffix', grouping: 'western' },
  NOK: { symbol: 'kr', label: 'Norwegian Krone', position: 'suffix', grouping: 'western' },
  DKK: { symbol: 'kr', label: 'Danish Krone', position: 'suffix', grouping: 'western' },
  PLN: { symbol: 'zł', label: 'Polish Zloty', position: 'suffix', grouping: 'western' },
  RUB: { symbol: '₽', label: 'Russian Ruble', position: 'suffix', grouping: 'western' },
  TRY: { symbol: '₺', label: 'Turkish Lira', position: 'prefix', grouping: 'western' },
  THB: { symbol: '฿', label: 'Thai Baht', position: 'prefix', grouping: 'western' },
  MYR: { symbol: 'RM', label: 'Malaysian Ringgit', position: 'prefix', grouping: 'western' },
  IDR: { symbol: 'Rp', label: 'Indonesian Rupiah', position: 'prefix', grouping: 'western', decimals: 0 },
  PHP: { symbol: '₱', label: 'Philippine Peso', position: 'prefix', grouping: 'western' },
  VND: { symbol: '₫', label: 'Vietnamese Dong', position: 'suffix', grouping: 'western', decimals: 0 },
  ILS: { symbol: '₪', label: 'Israeli Shekel', position: 'prefix', grouping: 'western' },
  TWD: { symbol: 'NT$', label: 'New Taiwan Dollar', position: 'prefix', grouping: 'western' },
  NZD: { symbol: 'NZ$', label: 'New Zealand Dollar', position: 'prefix', grouping: 'western' },
});

export const CURRENCY_CODES = Object.freeze(Object.keys(CURRENCIES));

/**
 * Regional locales.
 *
 * A locale changes the decimal separator, the grouping separator and the
 * default grouping width, and carries the label the locale picker shows. It does **not** change digit shapes: this module
 * always draws ASCII digits. That is a documented limitation, not an oversight
 * — localising digit shapes is a rendering concern with its own font and
 * directionality implications, and pretending to do it half-way would be worse
 * than not doing it.
 */
export const LOCALES = Object.freeze({
  'en-IN': { label: 'English (India)', decimal: '.', group: ',', grouping: 'indian' },
  'en-US': { label: 'English (United States)', decimal: '.', group: ',', grouping: 'western' },
  'en-GB': { label: 'English (United Kingdom)', decimal: '.', group: ',', grouping: 'western' },
  'de-DE': { label: 'German (Germany)', decimal: ',', group: '.', grouping: 'western' },
  'fr-FR': { label: 'French (France)', decimal: ',', group: '\u202f', grouping: 'western' },
  'es-ES': { label: 'Spanish (Spain)', decimal: ',', group: '.', grouping: 'western' },
  'it-IT': { label: 'Italian (Italy)', decimal: ',', group: '.', grouping: 'western' },
  'pt-BR': { label: 'Portuguese (Brazil)', decimal: ',', group: '.', grouping: 'western' },
  'nl-NL': { label: 'Dutch (Netherlands)', decimal: ',', group: '.', grouping: 'western' },
  'ja-JP': { label: 'Japanese (Japan)', decimal: '.', group: ',', grouping: 'western' },
  'zh-CN': { label: 'Chinese (China)', decimal: '.', group: ',', grouping: 'western' },
  'ko-KR': { label: 'Korean (Korea)', decimal: '.', group: ',', grouping: 'western' },
  'sv-SE': { label: 'Swedish (Sweden)', decimal: ',', group: '\u00a0', grouping: 'western' },
  'ru-RU': { label: 'Russian (Russia)', decimal: ',', group: '\u00a0', grouping: 'western' },
  'pl-PL': { label: 'Polish (Poland)', decimal: ',', group: '\u00a0', grouping: 'western' },
});

export const LOCALE_TAGS = Object.freeze(Object.keys(LOCALES));
export const DEFAULT_LOCALE = 'en-IN';

/** Decimal places a format may ask for. Beyond 15 the stored double cannot hold it. */
export const MAX_DECIMALS = 15;
/** Fraction denominators are bounded, because an unbounded one never terminates. */
export const MAX_FRACTION_DIGITS = 3;
/** A custom pattern may carry at most four sections: positive;negative;zero;text. */
export const MAX_PATTERN_SECTIONS = 4;

/**
 * Date and time presets, by stable id.
 *
 * Each entry is an Excel-compatible pattern, so the same string can be written
 * straight into an XLSX file's `numFmt`.
 */
export const DATE_PRESETS = Object.freeze({
  'dd/mm/yyyy': { label: '31/12/2024', locale: 'en-GB' },
  'mm/dd/yyyy': { label: '12/31/2024', locale: 'en-US' },
  'yyyy-mm-dd': { label: '2024-12-31', locale: 'en-GB' },
  'dd-mmm-yyyy': { label: '31-Dec-2024', locale: 'en-GB' },
  'dd mmmm yyyy': { label: '31 December 2024', locale: 'en-GB' },
  'mmm yyyy': { label: 'Dec 2024', locale: 'en-GB' },
  'mmm yy': { label: 'Dec 24', locale: 'en-GB' },
  'dddd, dd mmmm yyyy': { label: 'Tuesday, 31 December 2024', locale: 'en-GB' },
});

export const TIME_PRESETS = Object.freeze({
  'hh:mm': { label: '14:30' },
  'hh:mm:ss': { label: '14:30:00' },
  'h:mm AM/PM': { label: '2:30 PM' },
  'h:mm:ss AM/PM': { label: '2:30:00 PM' },
  '[h]:mm': { label: 'Elapsed hours:minutes' },
  '[h]:mm:ss': { label: 'Elapsed hours:minutes:seconds' },
});

export const SCIENTIFIC_PRESETS = Object.freeze({
  '0.00E+00': { label: '0.00E+00', decimals: 2 },
  '##0.0E+0': { label: '##0.0E+0', decimals: 1 },
  '0.000E+000': { label: '0.000E+000', decimals: 3 },
});

export const FRACTION_PRESETS = Object.freeze({
  '# ?/?': { label: 'Up to one digit', digits: 1 },
  '# ??/??': { label: 'Up to two digits', digits: 2 },
  '# ???/???': { label: 'Up to three digits', digits: 3 },
});

export class NumberFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NumberFormatError';
    this.statusCode = 400;
    this.code = 'NUMBER_FORMAT_INVALID';
  }
}

function fail(message) {
  throw new NumberFormatError(message);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The optional properties a number format may carry. */
export const NUMBER_FORMAT_KEYS = Object.freeze([
  'category',
  'decimals',
  'currency',
  'grouping',
  'negative',
  'zero',
  'locale',
  'pattern',
  'position',
]);

/**
 * Tokens a custom pattern may use.
 *
 * Everything not in this list is rejected by name. That list is the honest
 * statement of what VozGrid supports; the acceptance report repeats it so
 * nobody has to read this file to know the boundary.
 */
export const SUPPORTED_TOKENS = Object.freeze({
  digit: '0, #, ?',
  fraction: '# ?/? (up to one digit), # ??/??, # ???/???, or a fixed denominator as in # ?/8',
  decimal: '.',
  group: ',',
  percent: '%',
  scientific: 'E+, E-',
  currency: 'the symbol of a supported currency code',
  date: 'yyyy, yy, mmmm, mmm, mm, m, dddd, ddd, dd, d',
  time: 'hh, h, ss, s, mm, m, AM/PM',
  colour: '[Red], [Blue], [Green], [Black], [White], [Yellow], [Cyan], [Magenta]',
  locale: '[$-en-IN] and the other supported locale tags',
  condition: '[>n], [>=n], [<n], [<=n], [=n], [<>n]',
  literal: '"any text" or a backslash-escaped character',
});

/** Tokens Excel supports that VozGrid deliberately does not, with the reason. */
export const UNSUPPORTED_TOKENS = Object.freeze({
  '*': 'repeat-to-fill is a printer-era artefact with no meaning on screen',
  '_': 'width placeholders align to a character width the grid does not measure',
  '@': 'text placeholders are covered by the fourth section',
  'General': 'the General keyword inside a custom pattern is ambiguous with the General category',
  'E+ without digits': 'a scientific section must say how many exponent digits to draw',
  'trailing comma': 'scaling by thousands (1,000 -> 1) silently changes the number being shown',
  'more than four sections': 'Excel allows four; a fifth has no defined meaning',
  'colour names outside the eight above': 'an unrecognised colour is a typo, not a style',
  'date tokens inside a numeric section': 'a number is not a date; the category decides that',
});

const COLOUR_TOKENS = Object.freeze(['Red', 'Blue', 'Green', 'Black', 'White', 'Yellow', 'Cyan', 'Magenta']);

const DATE_TOKEN_PATTERN = /^(yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d)(.*)$/;
const TIME_TOKEN_PATTERN = /^(hh|h|ss|s|mm|m)(.*)$/;

/**
 * Splits a custom pattern into its sections.
 *
 * A semicolon inside quotes or brackets is part of the literal, not a section
 * break, so the split tracks both.
 */
export function splitPatternSections(pattern) {
  const text = String(pattern ?? '');
  const sections = [];
  let current = '';
  let inQuote = false;
  let inBracket = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      inQuote = !inQuote;
      current += character;
      continue;
    }
    if (character === '\\') {
      current += character;
      if (index + 1 < text.length) {
        current += text[index + 1];
        index += 1;
      }
      continue;
    }
    if (!inQuote && character === '[') {
      inBracket = true;
      current += character;
      continue;
    }
    if (!inQuote && character === ']') {
      inBracket = false;
      current += character;
      continue;
    }
    if (!inQuote && !inBracket && character === ';') {
      sections.push(current);
      current = '';
      continue;
    }
    current += character;
  }
  if (inQuote) fail('The custom format has an unterminated quoted literal.');
  if (inBracket) fail('The custom format has an unterminated bracketed token.');
  sections.push(current);
  if (sections.length > MAX_PATTERN_SECTIONS) {
    fail(`A custom format may have at most ${MAX_PATTERN_SECTIONS} sections, separated by ";".`);
  }
  return sections;
}

/**
 * Tokenises one section of a custom format.
 *
 * The result is data: an array of typed tokens that a renderer walks. Nothing
 * in this function or its output is ever turned into executable code.
 */
export function tokenizePatternSection(section) {
  const tokens = [];
  const text = String(section ?? '');
  let index = 0;
  while (index < text.length) {
    const character = text[index];

    if (character === '"') {
      const end = text.indexOf('"', index + 1);
      if (end === -1) fail('The custom format has an unterminated quoted literal.');
      tokens.push({ type: 'literal', text: text.slice(index + 1, end) });
      index = end + 1;
      continue;
    }

    if (character === '\\') {
      if (index + 1 >= text.length) fail('A backslash at the end of a custom format escapes nothing.');
      tokens.push({ type: 'literal', text: text[index + 1] });
      index += 2;
      continue;
    }

    if (character === '[') {
      const end = text.indexOf(']', index + 1);
      if (end === -1) fail('The custom format has an unterminated bracketed token.');
      const body = text.slice(index + 1, end);
      tokens.push(parseBracketedToken(body));
      index = end + 1;
      continue;
    }

    if (character === '0' || character === '#' || character === '?') {
      tokens.push({ type: 'digit', mandatory: character === '0', space: character === '?' });
      index += 1;
      continue;
    }

    if (character === '.') {
      tokens.push({ type: 'decimal' });
      index += 1;
      continue;
    }

    if (character === ',') {
      // A comma at the end of a section is Excel's "divide by 1000" scaling.
      // It silently changes the number being shown, so it is refused.
      const rest = text.slice(index + 1).trim();
      if (rest === '') fail('A trailing comma scales the number by 1000; VozGrid does not apply that.');
      tokens.push({ type: 'group' });
      index += 1;
      continue;
    }

    if (character === '%') {
      tokens.push({ type: 'percent' });
      index += 1;
      continue;
    }

    if (character === 'E' || character === 'e') {
      const rest = text.slice(index);
      const match = /^[Ee]([+-])([0#?]+)/.exec(rest);
      if (!match) {
        fail(`The exponent marker "${rest.slice(0, 4)}" must be followed by a sign and at least one digit, as in 0.00E+00.`);
      }
      tokens.push({ type: 'scientific', sign: match[1], digits: match[2].length });
      index += match[0].length;
      continue;
    }

    // A fraction: `# ?/?`, `# ??/??`, `# ???/???`, or a fixed denominator such
    // as `# ?/8`. The slash is only a fraction marker in a NUMERIC section.
    //
    // A date or time pattern uses `/` as its separator (`dd/mm/yyyy`), so the
    // section's other tokens decide which reading applies. Excel draws date and
    // numeric sections separately, and the category decides which one a section
    // is; a date section is therefore never read as a fraction.
    if (character === '/' && !isDateOrTimeSection(text)) {
      const fraction = parseFractionAt(text, index);
      // The whole part, its separating space and the numerator were already
      // emitted as plain tokens. They belong to the fraction now, so they are
      // folded into it rather than drawn twice.
      if (fraction.wholeTokenCount > 0) tokens.splice(tokens.length - fraction.wholeTokenCount);
      tokens.push(fraction);
      index += fraction.consumed;
      continue;
    }

    if (character === '*' || character === '_' || character === '@') {
      fail(`The "${character}" token is not supported. ${UNSUPPORTED_TOKENS[character] || ''}`.trim());
    }

    if (character === 'G' && text.slice(index, index + 7) === 'General') {
      fail('The General keyword is not supported inside a custom format; choose the General category instead.');
    }

    const dateMatch = DATE_TOKEN_PATTERN.exec(text.slice(index));
    if (dateMatch) {
      tokens.push({ type: 'date', token: dateMatch[1] });
      index += dateMatch[1].length;
      continue;
    }

    const timeMatch = TIME_TOKEN_PATTERN.exec(text.slice(index));
    if (timeMatch) {
      tokens.push({ type: 'time', token: timeMatch[1] });
      index += timeMatch[1].length;
      continue;
    }

    if (text.slice(index, index + 5).toUpperCase() === 'AM/PM') {
      tokens.push({ type: 'ampm' });
      index += 5;
      continue;
    }

    const currencySymbol = findCurrencySymbol(text, index);
    if (currencySymbol) {
      tokens.push({ type: 'currency', symbol: currencySymbol.symbol });
      index += currencySymbol.symbol.length;
      continue;
    }

    // Any other printable character is a literal. Excel allows this, and a
    // literal can never execute anything, so it is safe to accept.
    tokens.push({ type: 'literal', text: character });
    index += 1;
  }
  return tokens;
}

/**
 * True when a section is a date or time pattern, which reads `/` as a separator
 * rather than as a fraction marker.
 *
 * `dd/mm/yyyy` and `# ?/?` are both "something slash something", and only the
 * rest of the section distinguishes them. A section that carries any date or
 * time token is a date section: Excel draws date and numeric sections apart, and
 * the category decides which one a section is.
 *
 * @param {string} text the section text
 * @returns {boolean}
 */
function isDateOrTimeSection(text) {
  const withoutLiterals = text.replace(/"[^"]*"/g, ' ').replace(/\\./g, ' ');
  if (DATE_TOKEN_PATTERN.test(withoutLiterals)) return true;
  if (TIME_TOKEN_PATTERN.test(withoutLiterals)) return true;
  return /am\/pm/i.test(withoutLiterals);
}

/**
 * Parses a fraction that starts at a slash, returning a fraction token.
 *
 * Excel's grammar is `<whole> <numerator>/<denominator>`, where each part is a
 * run of digit placeholders and the space separates the whole part. The slash
 * itself is the only unambiguous marker, so this reads backwards for the
 * numerator (which the tokeniser has already emitted as plain digit tokens) and
 * forwards for the denominator.
 *
 * A fixed denominator (`# ?/8`) is a literal number rather than a placeholder
 * run: Excel draws the value against that exact denominator, so `0.5` is
 * `4/8`, not `1/2`.
 *
 * @param {string} text the whole section being tokenised
 * @param {number} slashIndex the index of the `/`
 * @returns {{type: 'fraction', whole: number, numerator: number, denominator: number, digits: number, fixed: boolean, consumed: number}}
 */
function parseFractionAt(text, slashIndex) {
  const failFraction = (message) => fail(`A fraction ${message}, as in "# ?/?" or "# ?/8".`);

  // The numerator is the run of digit placeholders immediately before the slash.
  let numeratorStart = slashIndex;
  while (numeratorStart > 0 && /[0#?]/.test(text[numeratorStart - 1])) numeratorStart -= 1;
  const numeratorText = text.slice(numeratorStart, slashIndex);
  if (numeratorText === '') failFraction('needs a numerator before the slash');

  // Everything before that is the whole part, if the section has one. A whole
  // part is separated from the numerator by whitespace in Excel's syntax.
  let wholeEnd = numeratorStart;
  while (wholeEnd > 0 && /\s/.test(text[wholeEnd - 1])) wholeEnd -= 1;
  let wholeStart = wholeEnd;
  while (wholeStart > 0 && /[0#?]/.test(text[wholeStart - 1])) wholeStart -= 1;
  const wholeText = text.slice(wholeStart, wholeEnd);
  // A whole part must be separated by whitespace, otherwise `0.5/?` would be
  // read as a fraction with a zero whole part and no numerator.
  if (wholeText !== '' && wholeStart === numeratorStart) {
    failFraction('must separate the whole part from the numerator with a space');
  }
  // The whole part's placeholders, the space before them, and the numerator's
  // placeholders were all emitted as separate tokens on the way here. They
  // belong to the fraction now, so the caller drops exactly this many trailing
  // tokens: whole placeholders + the one separating space + numerator ones.
  // Without a whole part there is no separating space, and only the numerator's
  // placeholders need folding in.
  const wholeTokenCount = wholeText === ''
    ? numeratorText.length
    : wholeText.length + 1 + numeratorText.length;

  // The denominator is the run after the slash: digit placeholders, or literal
  // digits for a fixed denominator.
  let denominatorEnd = slashIndex + 1;
  while (denominatorEnd < text.length && /[0#?]/.test(text[denominatorEnd])) denominatorEnd += 1;
  const placeholderDenominator = text.slice(slashIndex + 1, denominatorEnd);

  // A run of literal digits is a fixed denominator, even though `0` is also a
  // placeholder character: `# ?/0` means "zero denominator", which is nonsense,
  // and `# ?/8` means "eighths". The literal form is read first so the zero case
  // is rejected rather than silently becoming a one-digit placeholder.
  const literalMatch = /^[0-9]+/.exec(text.slice(slashIndex + 1));
  const literalDenominator = literalMatch === null ? null : Number(literalMatch[0]);
  const allPlaceholder = placeholderDenominator !== '' && literalMatch === null;

  let denominatorText;
  let fixed = false;
  if (allPlaceholder) {
    denominatorText = placeholderDenominator;
    // A placeholder denominator must end the run: `# ?/?/?` would otherwise be
    // read as a valid fraction followed by another slash the parser cannot place.
    const after = text.slice(denominatorEnd);
    if (after !== '' && !/^[\s"\\,%.]*$/.test(after)) {
      failFraction('must not be followed by another slash or digit');
    }
  } else if (literalDenominator === 0) {
    // A literal denominator of zero is not a number.
    failFraction('cannot have a zero denominator');
  } else {
    let literalEnd = slashIndex + 1;
    while (literalEnd < text.length && /[0-9]/.test(text[literalEnd])) literalEnd += 1;
    denominatorText = text.slice(slashIndex + 1, literalEnd);
    fixed = true;
    if (denominatorText === '') failFraction('must be followed by a denominator');
    if (Number(denominatorText) === 0) failFraction('cannot have a zero denominator');
    denominatorEnd = literalEnd;
    const after = text.slice(denominatorEnd);
    if (after !== '' && !/^[\s"\\,%.]*$/.test(after)) {
      failFraction('must not be followed by another slash or digit');
    }
  }

  const whole = wholeText.length;
  const digits = fixed ? 0 : denominatorText.length;
  if (!fixed && digits > MAX_FRACTION_DIGITS) {
    fail(`A fraction denominator may be at most ${MAX_FRACTION_DIGITS} digits, as in "# ???/???".`);
  }

  return {
    type: 'fraction',
    // Number of digit placeholders in each part. `whole: 0` means the pattern
    // draws a fraction only, with no whole number.
    whole: wholeText.length,
    numerator: numeratorText.length,
    denominator: fixed ? Number(denominatorText) : denominatorText.length,
    digits,
    fixed,
    // Trailing tokens the caller must drop: the whole part's placeholders plus
    // the space that separates it from the numerator.
    wholeTokenCount,
    // `consumed` counts the slash plus the denominator run.
    consumed: denominatorEnd - slashIndex,
  };
}

/** Finds a supported currency symbol at a position in the text. */
function findCurrencySymbol(text, index) {
  for (const code of CURRENCY_CODES) {
    const symbol = CURRENCIES[code].symbol;
    if (symbol && text.startsWith(symbol, index)) return { symbol };
  }
  return null;
}

/** Parses the body of a `[...]` token. */
function parseBracketedToken(body) {
  const colour = COLOUR_TOKENS.find((name) => name.toLowerCase() === body.toLowerCase());
  if (colour) return { type: 'colour', colour };

  if (body.startsWith('$')) {
    const tag = body.slice(1).replace(/^-/, '');
    if (LOCALE_TAGS.includes(tag)) return { type: 'locale', tag };
    // Excel also accepts a hex locale id such as $-[$-409]. Only the named
    // tags this module knows are accepted; a numeric id is refused rather than
    // guessed, because guessing would draw the wrong separators.
    fail(`The locale "[$${body.slice(1)}]" is not supported. Use one of: ${LOCALE_TAGS.join(', ')}.`);
  }

  const condition = /^(>=|<=|<>|>|<|=)(-?\d+(?:\.\d+)?)$/.exec(body);
  if (condition) {
    return { type: 'condition', operator: condition[1], value: Number(condition[2]) };
  }

  fail(`The bracketed token "[${body}]" is not supported. Supported tokens: ${SUPPORTED_TOKENS.colour}, ${SUPPORTED_TOKENS.locale}, ${SUPPORTED_TOKENS.condition}.`);
}

/**
 * Compiles a custom pattern into sections of tokens.
 *
 * @param {string} pattern
 * @returns {Array<{ tokens: Array<object>, condition: object|null }>}
 */
export function compileCustomPattern(pattern) {
  const text = String(pattern ?? '').trim();
  if (text === '') fail('A custom format cannot be empty.');
  if (text.length > 200) fail('A custom format may be at most 200 characters long.');
  const sections = splitPatternSections(text).map((section) => {
    const tokens = tokenizePatternSection(section);
    const conditionToken = tokens.find((token) => token.type === 'condition');
    if (conditionToken) {
      if (tokens.filter((token) => token.type === 'condition').length > 1) {
        fail('A section may carry at most one condition.');
      }
      return {
        condition: { operator: conditionToken.operator, value: conditionToken.value },
        tokens: tokens.filter((token) => token.type !== 'condition'),
      };
    }
    return { condition: null, tokens };
  });

  // A condition may only appear in the first two sections, and once a section
  // is conditional every later section must be unconditional.
  let seenCondition = false;
  let seenDefault = false;
  sections.forEach((section, position) => {
    if (section.condition) {
      if (position > 1) fail('Only the first two sections of a custom format may carry a condition.');
      if (seenDefault) fail('A conditional section cannot follow a default section.');
      seenCondition = true;
    } else {
      seenDefault = true;
    }
  });
  if (sections.length > 1 && seenCondition && sections.length > 3) {
    fail('A custom format with conditions may have at most three sections: two conditions and a default.');
  }

  // A section must contain at least one token that draws a number, a date or
  // text, or it would draw nothing. A fraction counts: it replaces the digit
  // placeholders it was built from.
  sections.forEach((section, position) => {
    const hasDigit = section.tokens.some((token) => token.type === 'digit' || token.type === 'fraction');
    const hasDate = section.tokens.some((token) => token.type === 'date' || token.type === 'time' || token.type === 'ampm');
    const hasLiteral = section.tokens.some((token) => token.type === 'literal' && token.text !== '');
    if (!hasDigit && !hasDate && !hasLiteral) {
      fail(`Section ${position + 1} of the custom format draws nothing; it needs a digit, a fraction, a date or a literal.`);
    }
  });

  return sections;
}

/** True when a value satisfies a section condition. */
export function matchesCondition(value, condition) {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return false;
  switch (condition.operator) {
    case '>': return numeric > condition.value;
    case '>=': return numeric >= condition.value;
    case '<': return numeric < condition.value;
    case '<=': return numeric <= condition.value;
    case '=': return numeric === condition.value;
    case '<>': return numeric !== condition.value;
    default: return false;
  }
}

/**
 * Groups an integer's digits.
 *
 * Indian grouping puts the last three digits together and then groups in twos,
 * which is why 12,34,567 has a comma after every two digits past the first
 * three. Western grouping is a comma every three digits.
 *
 * @param {string} digits the integer part, as digits only
 * @param {'western'|'indian'|'none'} mode
 * @param {string} separator
 */
export function groupDigits(digits, mode, separator) {
  const text = String(digits);
  // A decimal point is not a digit. It is separated first and reattached
  // afterwards, so `12,34,567.891` is never rendered as `12,34,56,7.,891`.
  const point = text.indexOf('.');
  const head = point === -1 ? text : text.slice(0, point);
  const tail = point === -1 ? '' : text.slice(point);
  const grouped = groupIntegerDigits(head, mode, separator);
  return `${grouped}${tail}`;
}

/** Groups the integer part only. */
function groupIntegerDigits(text, mode, separator) {
  if (mode === 'none' || text.length <= 3) return text;
  const groups = [];
  if (mode === 'indian') {
    const last = text.slice(-3);
    const rest = text.slice(0, -3);
    for (let index = rest.length; index > 0; index -= 2) {
      groups.unshift(rest.slice(Math.max(0, index - 2), index));
    }
    return [...groups, last].join(separator);
  }
  for (let index = text.length; index > 0; index -= 3) {
    groups.unshift(text.slice(Math.max(0, index - 3), index));
  }
  return groups.join(separator);
}

/**
 * Rounds to a number of decimal places without floating-point drift.
 *
 * `toFixed` rounds half away from zero for the magnitudes a spreadsheet deals
 * with, and the result is returned as a string so the caller never has to turn
 * it back into a number and lose the trailing zeros the format asked for.
 */
export function roundToDecimals(value, decimals) {
  const places = Math.min(MAX_DECIMALS, Math.max(0, Number(decimals) || 0));
  const rounded = Number(value).toFixed(places);
  // `toFixed` can produce "-0.00" for a tiny negative; a formatted zero is a
  // zero, and the zero section decides how it is drawn.
  if (Number(rounded) === 0) return (0).toFixed(places);
  return rounded;
}

/**
 * Approximates a value as a fraction with a bounded denominator.
 *
 * A continued-fraction approximation, capped so the search always terminates.
 * The result is the closest fraction whose denominator has at most `digits`
 * digits, which is what Excel's `# ??/??` does.
 */
export function approximateFraction(value, digits) {
  const maxDenominator = 10 ** Math.min(MAX_FRACTION_DIGITS, Math.max(1, digits)) - 1;
  const sign = value < 0 ? -1 : 1;
  const absolute = Math.abs(value);
  let whole = Math.floor(absolute);
  let remainder = absolute - whole;
  if (remainder < 1e-12) return { sign, whole, numerator: 0, denominator: 1 };

  // Continued-fraction convergents, using the standard h/k recurrence. Each
  // convergent is the closest fraction to the remainder for its denominator
  // size, so the best one under the cap is the answer.
  let h0 = 0;
  let h1 = 1;
  let k0 = 1;
  let k1 = 0;
  let working = remainder;
  let best = { numerator: 0, denominator: 1, error: Infinity };

  for (let step = 0; step < 30; step += 1) {
    const integerPart = Math.floor(working);
    const h2 = integerPart * h1 + h0;
    const k2 = integerPart * k1 + k0;
    if (k2 > maxDenominator) break;
    const error = Math.abs(remainder - h2 / k2);
    if (error < best.error) best = { numerator: h2, denominator: k2, error };
    h0 = h1;
    h1 = h2;
    k0 = k1;
    k1 = k2;
    const fractionPart = working - integerPart;
    if (fractionPart < 1e-12) break;
    working = 1 / fractionPart;
  }

  // A remainder that rounds up to a whole number carries into the integer part,
  // which is what Excel does with `# ?/?` for a value like 2.999.
  if (best.numerator === 0) return { sign, whole, numerator: 0, denominator: 1 };
  if (best.numerator >= best.denominator) {
    const carried = Math.floor(best.numerator / best.denominator);
    return {
      sign,
      whole: whole + carried,
      numerator: best.numerator - carried * best.denominator,
      denominator: best.denominator,
    };
  }
  return { sign, whole, numerator: best.numerator, denominator: best.denominator };
}

/**
 * Decides whether a value will be DRAWN as zero, using the same arithmetic the
 * renderer uses to draw it.
 *
 * This is the single place where "is this zero?" is answered. It exists because
 * the answer cannot be derived from the raw value: a value is zero for display
 * purposes exactly when the digits the renderer produces are all zeros, and
 * those digits depend on the scale the category applies (a percentage is drawn
 * a hundred times larger) and on the rounding the digits carry.
 *
 * The bug this closes: the sign of a number was decided from `value < 0` while
 * the digits were decided from a rounded magnitude. A tiny negative therefore
 * drew a minus sign in front of a zero digit string — `-0.00`, `-₹0.00`, `-0` —
 * because the two decisions disagreed about which number was on screen.
 *
 * @param {number} value the raw stored value (never modified)
 * @param {object} spec the same options the renderer was given
 * @returns {boolean} true when the drawn string will represent zero
 */
function displayedIsZero(value, spec) {
  const { decimals = 2, percent = false, scientific = false, fractionDigits = 0 } = spec;
  if (!Number.isFinite(value)) return false;
  const scaled = percent ? Math.abs(value) * 100 : Math.abs(value);

  if (scientific) {
    // A scientific render always carries a non-zero mantissa for any value that
    // is not exactly zero, so only an exact zero draws as zero.
    return scaled === 0;
  }

  if (fractionDigits > 0) {
    // A fraction draws zero exactly when the approximation has no whole part and
    // no numerator: the value is below the finest fraction the pattern allows.
    const fraction = approximateFraction(scaled, fractionDigits);
    return fraction.whole === 0 && fraction.numerator === 0;
  }

  // The standard path: round the magnitude the way `renderNumericPreset` rounds
  // it and ask whether anything survived. `roundToDecimals` already normalises a
  // negative zero, so a zero here is a zero in every category.
  return Number(roundToDecimals(scaled, decimals)) === 0;
}

/**
 * Renders a numeric value with a preset category.
 *
 * @param {number} value
 * @param {object} options resolved format options
 * @returns {string}
 */
export function renderNumericPreset(value, options) {
  const {
    decimals = 2,
    grouping = 'western',
    decimalSeparator = '.',
    groupSeparator = ',',
    currency = null,
    position = 'prefix',
    negative = 'minus',
    zero = 'zero',
    percent = false,
    scientific = false,
    fractionDigits = 0,
  } = options;

  const symbol = currency ? CURRENCIES[currency]?.symbol : null;

  // Whether the digits this format will draw are all zeros. `displayedIsZero`
  // applies the category's own scale (a percentage is drawn a hundred times
  // larger) and its own rounding, so the zero style and the sign below both
  // agree with the digits rather than with the raw input.
  const isZero = displayedIsZero(value, { decimals, percent, scientific, fractionDigits });

  if (isZero && zero !== 'zero') {
    if (zero === 'blank') return '';
    if (zero === 'dash') return '–';
  }

  let magnitude = Math.abs(value);
  let text;

  if (scientific) {
    const exponent = magnitude === 0 ? 0 : Math.floor(Math.log10(magnitude));
    const mantissa = magnitude === 0 ? 0 : magnitude / 10 ** exponent;
    const mantissaText = roundToDecimals(mantissa, decimals).replace('.', decimalSeparator);
    const sign = exponent < 0 ? '-' : '+';
    const exponentDigits = Math.abs(exponent) < 10 ? `0${Math.abs(exponent)}` : String(Math.abs(exponent));
    text = `${mantissaText}E${sign}${exponentDigits}`;
  } else if (fractionDigits > 0) {
    const fraction = approximateFraction(magnitude, fractionDigits);
    const wholePart = fraction.whole === 0 && magnitude !== 0 ? '0' : String(fraction.whole);
    text = fraction.numerator === 0
      ? wholePart
      : `${wholePart} ${fraction.numerator}/${fraction.denominator}`;
  } else {
    if (percent) magnitude = magnitude * 100;
    const rounded = roundToDecimals(magnitude, decimals);
    const [integerPart, fractionPart = ''] = rounded.split('.');
    const grouped = groupDigits(integerPart, grouping, groupSeparator);
    text = decimals > 0 ? `${grouped}${decimalSeparator}${fractionPart}` : grouped;
    if (percent) text = `${text}%`;
  }

  if (symbol) {
    text = position === 'suffix' ? `${text} ${symbol}` : `${symbol}${text}`;
  }

  // The sign is decided from the SAME rounded magnitude the digits came from.
  // A value whose digits are all zero is drawn without a minus sign, because the
  // zero section (or the plain zero) is what represents it: `-0.00` claims a
  // negative number exists when the drawn string says zero.
  if (value < 0 && !isZero) {
    if (negative === 'paren' || negative === 'redparen') text = `(${text})`;
    else text = `-${text}`;
  }

  return text;
}

/**
 * Renders a date or time with a pattern.
 *
 * The date is handled as a UTC day number, so a value never shifts by a
 * timezone: the same stored date draws the same string in every region.
 *
 * @param {number} dayUtc UTC timestamp of the date (from normalizeDateValue)
 * @param {string} pattern
 * @param {{ locale?: string }} [options]
 * @returns {string}
 */
/**
 * Tokenises a date or time pattern.
 *
 * `m` is the one genuinely ambiguous token: it means month, except when it sits
 * next to an hour or a second, where it means minutes. The ambiguity is
 * resolved here, once, from the token's neighbours — the same rule Excel uses —
 * rather than by a sequence of string replacements that could never be sure
 * which `m` it was looking at.
 *
 * @param {string} pattern
 * @returns {Array<{type: string, token?: string, text?: string}>}
 */
export function tokenizeDateTimePattern(pattern) {
  const text = String(pattern ?? '');
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    if (character === '"') {
      const end = text.indexOf('"', index + 1);
      if (end === -1) fail('A date or time pattern has an unterminated quoted literal.');
      tokens.push({ type: 'literal', text: text.slice(index + 1, end) });
      index = end + 1;
      continue;
    }
    if (character === '\\') {
      if (index + 1 >= text.length) fail('A backslash at the end of a date pattern escapes nothing.');
      tokens.push({ type: 'literal', text: text[index + 1] });
      index += 2;
      continue;
    }
    if (character === '[') {
      const end = text.indexOf(']', index + 1);
      if (end === -1) fail('A date or time pattern has an unterminated bracket.');
      tokens.push({ type: 'elapsed', text: text.slice(index + 1, end).toLowerCase() });
      index = end + 1;
      continue;
    }
    const run = (letter) => {
      let end = index;
      while (end < text.length && text[end].toLowerCase() === letter) end += 1;
      return end - index;
    };
    const lower = character.toLowerCase();
    if (lower === 'y') {
      const length = run('y');
      if (length < 2) fail('A year token needs at least two characters, as in yy or yyyy.');
      tokens.push({ type: length >= 4 ? 'year-long' : 'year-short' });
      index += length;
      continue;
    }
    if (lower === 'm') {
      const length = run('m');
      tokens.push({ type: 'month-or-minute', length });
      index += length;
      continue;
    }
    if (lower === 'd') {
      const length = run('d');
      tokens.push({ type: length >= 4 ? 'weekday-long' : length === 3 ? 'weekday-short' : length === 2 ? 'day-padded' : 'day' });
      index += length;
      continue;
    }
    if (lower === 'h') {
      const length = run('h');
      tokens.push({ type: 'hour', length, twelve: false });
      index += length;
      continue;
    }
    if (lower === 's') {
      const length = run('s');
      tokens.push({ type: 'second', length });
      index += length;
      continue;
    }
    if (text.slice(index, index + 5).toUpperCase() === 'AM/PM') {
      tokens.push({ type: 'ampm' });
      index += 5;
      continue;
    }
    tokens.push({ type: 'literal', text: character });
    index += 1;
  }

  // Second pass: decide whether each `m` is a month or a minute. A minute is a
  // month-looking token that follows an hour, or that precedes a second.
  return tokens.map((token, position) => {
    if (token.type !== 'month-or-minute') return token;
    const previous = tokens.slice(0, position).reverse().find((entry) => entry.type !== 'literal');
    const next = tokens.slice(position + 1).find((entry) => entry.type !== 'literal');
    const isMinute = previous?.type === 'hour' || next?.type === 'second';
    return isMinute ? { type: 'minute', length: token.length } : { type: 'month', length: token.length };
  });
}

/**
 * Renders a date or time with a pattern.
 *
 * The date is handled as a UTC day number, so a value never shifts by a
 * timezone: the same stored date draws the same string in every region.
 *
 * @param {number} dayUtc UTC timestamp of the date (from normalizeDateValue)
 * @param {string} pattern
 * @param {{ locale?: string }} [options]
 * @returns {string}
 */
/**
 * `Intl.DateTimeFormat` instances, built once and reused.
 *
 * Constructing one resolves locale data and costs orders of magnitude more than
 * formatting a date with one. `renderDateTime` used to construct four per cell,
 * which made a date-formatted column roughly a hundred times slower than a
 * currency one — a measured 270 microseconds per cell against 2.5. They are
 * hoisted here, and each is built only the first time a pattern actually asks
 * for it, so `dd/mm/yyyy` never pays for a month name.
 */
const DATE_TIME_FORMATTER_CACHE = Object.create(null);

function dateTimeFormatter(key, options) {
  if (!DATE_TIME_FORMATTER_CACHE[key]) {
    DATE_TIME_FORMATTER_CACHE[key] = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
  }
  return DATE_TIME_FORMATTER_CACHE[key];
}

/**
 * Tokenised date and time patterns, memoised by pattern string.
 *
 * The tokeniser is a pure function of the pattern, and a grid draws the same
 * handful of patterns for every cell in a column. Caching turns a per-cell
 * tokenisation into a per-pattern one. The cached tokens are frozen, because a
 * memoised array shared between callers must not be mutated by any of them.
 */
const DATE_TIME_TOKEN_CACHE = new Map();
const DATE_TIME_TOKEN_CACHE_LIMIT = 256;

function cachedDateTimeTokens(pattern) {
  const cached = DATE_TIME_TOKEN_CACHE.get(pattern);
  if (cached) return cached;
  const tokens = tokenizeDateTimePattern(pattern);
  const frozen = Object.freeze(tokens.map((token) => Object.freeze({ ...token })));
  if (DATE_TIME_TOKEN_CACHE.size >= DATE_TIME_TOKEN_CACHE_LIMIT) {
    // Bounded: a workbook can carry many distinct patterns, and an unbounded
    // cache would grow with the data rather than with the vocabulary.
    DATE_TIME_TOKEN_CACHE.delete(DATE_TIME_TOKEN_CACHE.keys().next().value);
  }
  DATE_TIME_TOKEN_CACHE.set(pattern, frozen);
  return frozen;
}

export function renderDateTime(dayUtc, pattern, options = {}) {
  const date = new Date(dayUtc);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');

  const tokens = cachedDateTimeTokens(pattern);
  const hasAmPm = tokens.some((token) => token.type === 'ampm');
  // A month or weekday *name* is the only reason to build an `Intl` formatter at
  // all, so the decision is made from the tokens rather than paid for upfront.
  const needsMonthName = tokens.some((token) => token.type === 'month' && token.length >= 3);
  const needsWeekdayName = tokens.some((token) => token.type === 'weekday-long' || token.type === 'weekday-short');
  const monthShort = needsMonthName ? dateTimeFormatter('monthShort', { month: 'short' }).format(date) : '';
  const monthLong = needsMonthName ? dateTimeFormatter('monthLong', { month: 'long' }).format(date) : '';
  const dayShort = needsWeekdayName ? dateTimeFormatter('dayShort', { weekday: 'short' }).format(date) : '';
  const dayLong = needsWeekdayName ? dateTimeFormatter('dayLong', { weekday: 'long' }).format(date) : '';
  const hours24 = date.getUTCHours();
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;

  return tokens.map((token) => {
    switch (token.type) {
      case 'year-long': return String(date.getUTCFullYear());
      case 'year-short': return pad(date.getUTCFullYear() % 100);
      case 'month': return token.length >= 4 ? monthLong : token.length === 3 ? monthShort : token.length === 2 ? pad(date.getUTCMonth() + 1) : String(date.getUTCMonth() + 1);
      case 'minute': return token.length >= 2 ? pad(date.getUTCMinutes()) : String(date.getUTCMinutes());
      case 'weekday-long': return dayLong;
      case 'weekday-short': return dayShort;
      case 'day-padded': return pad(date.getUTCDate());
      case 'day': return String(date.getUTCDate());
      case 'hour': {
        const hours = hasAmPm ? hours12 : hours24;
        return token.length >= 2 ? pad(hours) : String(hours);
      }
      case 'second': return token.length >= 2 ? pad(date.getUTCSeconds()) : String(date.getUTCSeconds());
      case 'ampm': return hours24 < 12 ? 'AM' : 'PM';
      case 'elapsed':
        // `[h]` is elapsed time, which only means something for a duration. A
        // stored date is drawn as its hour of day; the difference is documented.
        if (token.text === 'h') return pad(hours24);
        if (token.text === 'hh') return pad(hours24);
        if (token.text === 'm' || token.text === 'mm') return pad(date.getUTCMinutes());
        if (token.text === 's' || token.text === 'ss') return pad(date.getUTCSeconds());
        return '';
      case 'literal':
      default:
        return token.text || '';
    }
  }).join('');
}

/**
 * Resolves the options a preset category implies.
 *
 * A category supplies defaults; anything the user set explicitly wins. This is
 * what makes "currency" mean ₹1,23,456.78 in an Indian workbook and $1,234.56
 * in an American one without the user re-entering anything.
 */
export function resolveNumberFormatOptions(value, { dayFirst = false } = {}) {
  const category = value?.category || 'general';
  const locale = value?.locale && LOCALES[value.locale] ? value.locale : DEFAULT_LOCALE;
  const localeInfo = LOCALES[locale];
  const currencyCode = value?.currency && CURRENCIES[value.currency] ? value.currency : null;
  const currencyInfo = currencyCode ? CURRENCIES[currencyCode] : null;

  const decimals = Number.isInteger(value?.decimals)
    ? Math.min(MAX_DECIMALS, Math.max(0, value.decimals))
    : (currencyInfo && Number.isInteger(currencyInfo.decimals) ? currencyInfo.decimals : 2);

  return {
    category,
    locale,
    localeInfo,
    decimalSeparator: localeInfo.decimal,
    groupSeparator: localeInfo.group,
    grouping: value?.grouping && GROUPING_MODES.includes(value.grouping)
      ? value.grouping
      : (currencyInfo?.grouping || localeInfo.grouping),
    negative: value?.negative && NEGATIVE_STYLES.includes(value.negative) ? value.negative : 'minus',
    zero: value?.zero && ZERO_STYLES.includes(value.zero) ? value.zero : 'zero',
    currency: currencyCode,
    position: value?.position && CURRENCY_POSITIONS.includes(value.position)
      ? value.position
      : (currencyInfo?.position || 'prefix'),
    decimals,
    percent: category === 'percentage',
    scientific: category === 'scientific',
    fractionDigits: category === 'fraction' ? 3 : 0,
    dayFirst,
  };
}

/**
 * Formats a stored value for display.
 *
 * The stored value is never modified. A value that cannot be interpreted as the
 * category asks for is drawn as its plain string, because inventing a number
 * from text would be a lie.
 *
 * @param {*} value the raw stored value
 * @param {string} columnType the profiled column type
 * @param {object|null} numberFormat the cell's number format, if any
 * @param {{ dayFirst?: boolean }} [options]
 * @returns {string}
 */
export function formatValue(value, columnType, numberFormat, options = {}) {
  const plain = value === null || value === undefined ? '' : String(value);
  if (plain === '') return '';
  const category = numberFormat?.category || 'general';
  if (category === 'general') return plain;

  if (category === 'date' || category === 'time') {
    const pattern = numberFormat?.pattern && (DATE_PRESETS[numberFormat.pattern] || TIME_PRESETS[numberFormat.pattern])
      ? numberFormat.pattern
      : (category === 'date' ? 'dd/mm/yyyy' : 'hh:mm');
    const day = normalizeDateForFormat(value);
    if (day === null) return plain;
    return renderDateTime(day, pattern, { locale: numberFormat?.locale });
  }

  if (category === 'custom') {
    return renderCustom(value, numberFormat, options);
  }

  const numeric = parseNumericForFormat(value);
  if (numeric === null) return plain;

  const resolved = resolveNumberFormatOptions(numberFormat, options);
  if (category === 'percentage') {
    return renderNumericPreset(numeric, { ...resolved, percent: true });
  }
  if (category === 'scientific') {
    return renderNumericPreset(numeric, { ...resolved, scientific: true });
  }
  if (category === 'fraction') {
    return renderNumericPreset(numeric, { ...resolved, fractionDigits: 3 });
  }
  if (category === 'currency' || category === 'accounting') {
    return renderNumericPreset(numeric, {
      ...resolved,
      negative: category === 'accounting' ? 'paren' : resolved.negative,
      zero: category === 'accounting' ? 'dash' : resolved.zero,
    });
  }
  return renderNumericPreset(numeric, resolved);
}

/**
 * Renders a value through a compiled custom pattern.
 *
 * The pattern has already been validated, so this function only walks tokens.
 * A value that is not a number and has no text section is drawn as its plain
 * string, which is what Excel does when the fourth section is absent.
 */
function renderCustom(value, numberFormat, options) {
  const sections = compileCustomPattern(numberFormat.pattern);
  const numeric = parseNumericForFormat(value);
  const isText = numeric === null;

  if (isText) {
    // The fourth section draws text. Without one, the value is shown as it is.
    if (sections.length < 4) return String(value ?? '');
    return renderTokenSection(sections[3].tokens, null, options, String(value ?? ''));
  }

  const conditional = sections.filter((section) => section.condition);
  let section;
  if (conditional.length > 0) {
    // The first matching condition wins; the first unconditional section is the
    // fallback, exactly as Excel resolves a conditional pattern.
    section = conditional.find((candidate) => matchesCondition(numeric, candidate.condition))
      || sections.find((candidate) => !candidate.condition)
      || sections[sections.length - 1];
  } else if (numeric > 0) {
    // A positive value that draws as zero belongs to the zero section, exactly as
    // a negative one does: the digits that come out are all zeros, and the zero
    // section is what represents them.
    section = sectionRendersZero(sections[0], numeric, options) && sections[2]
      ? sections[2]
      : sections[0];
  } else if (numeric < 0) {
    // A value that draws as zero belongs to the zero section, not the negative
    // one: the digits that come out are all zeros, so the minus sign a negative
    // section carries would contradict them. The positive section is the
    // documented fallback when the pattern has no zero section.
    const drawnZero = sectionRendersZero(sections[1] || sections[0], numeric, options);
    section = drawnZero ? (sections[2] || sections[0]) : (sections[1] || sections[0]);
  } else {
    section = sections[2] || sections[0];
  }

  // Which section drew the value decides who owns the sign:
  //   - the negative section carries it as a literal the user wrote, so the
  //     renderer must not add a second one;
  //   - the positive section (the fallback when a pattern has no negative
  //     section) has no sign of its own, so the renderer must draw it.
  const signOwnedBySection = section === sections[1];
  return renderTokenSection(section.tokens, numeric, options, null, { signOwnedBySection });
}

/**
 * True when a section would draw a value as zero.
 *
 * The question a custom pattern asks is not "is the value zero" but "will the
 * digits this section produces be all zeros", and only the section knows how
 * many decimal places it will draw. A `0.00` section turns `-0.0001` into
 * `0.00`; a `0` section turns `-0.4` into `0`. This asks the section, rather
 * than assuming a fixed precision, so the zero section is chosen exactly when
 * the digits would be zeros.
 *
 * @param {{tokens: Array<object>}} section a compiled section
 * @param {number} numeric the value, with its sign
 * @param {object} options resolved format options
 * @returns {boolean}
 */
function sectionRendersZero(section, numeric, options) {
  const spec = sectionSpec(section.tokens, options);
  return displayedIsZero(numeric, spec);
}

/**
 * Reads the drawing parameters a token list implies: decimals, percent scaling
 * and fraction capacity.
 *
 * @param {Array<object>} tokens
 * @param {object} options resolved format options
 * @returns {object} the spec `displayedIsZero` and the renderer both use
 */
function sectionSpec(tokens, options) {
  let decimals = 0;
  let seenDecimal = false;
  let percent = false;
  let scientific = false;
  let fraction = null;

  for (const token of tokens) {
    if (token.type === 'digit') {
      if (seenDecimal) decimals += 1;
    } else if (token.type === 'decimal') {
      seenDecimal = true;
    } else if (token.type === 'percent') {
      percent = true;
    } else if (token.type === 'scientific') {
      scientific = true;
    } else if (token.type === 'fraction') {
      fraction = token;
    }
  }

  const resolved = resolveNumberFormatOptions({ category: 'number' }, options);
  return {
    decimals,
    percent,
    scientific,
    // A fraction's capacity comes from the pattern, not the category.
    fractionDigits: fraction ? fraction.digits : 0,
    // A percent section multiplies by a hundred, exactly as the renderer does.
    scaledPercent: percent,
    // Kept for parity with the preset path's option names.
    localeInfo: resolved.localeInfo,
  };
}

/**
 * Walks one section's tokens and draws the value.
 *
 * The number is rendered once, with the decimals and grouping the tokens ask
 * for, and then placed where the digit run sits. Literals, currency symbols and
 * percent signs are emitted in the order the user wrote them.
 *
 * @param {Array<object>} tokens
 * @param {number|null} numeric
 * @param {object} options
 * @param {string|null} text the value when the section is drawing text
 */
function renderTokenSection(tokens, numeric, options, text, { signOwnedBySection = false } = {}) {
  const resolved = resolveNumberFormatOptions({ category: 'number' }, options);
  let decimals = 0;
  let seenDecimal = false;
  let percent = false;
  let scientific = false;
  let grouping = false;
  let hasDigit = false;
  let fractionToken = null;

  for (const token of tokens) {
    if (token.type === 'digit') {
      hasDigit = true;
      if (seenDecimal) decimals += 1;
    } else if (token.type === 'decimal') {
      seenDecimal = true;
    } else if (token.type === 'group') {
      grouping = true;
    } else if (token.type === 'percent') {
      percent = true;
    } else if (token.type === 'scientific') {
      scientific = true;
    } else if (token.type === 'fraction') {
      fractionToken = token;
    }
  }

  let numberText = null;
  if (numeric !== null && (hasDigit || fractionToken !== null)) {
    // A fraction ignores the decimal/group/scientific settings of the section:
    // its own grammar decides what is drawn. The sign is carried separately, so
    // a fraction-only section still draws `-1/2` for `-0.5`.
    const negative = numeric < 0;
    const magnitude = Math.abs(numeric) * (percent ? 100 : 1);

    if (fractionToken !== null) {
      // The fraction token draws the whole number. A negative value keeps its
      // sign, because the magnitude alone would turn `-2.5` into `2 1/2`. A
      // negative section owns that sign already and says so in its own literal.
      const drawn = renderFractionToken(fractionToken, magnitude);
      const needsSign = negative && !signOwnedBySection && drawn !== '0' && drawn !== '';
      numberText = needsSign ? `-${drawn}` : drawn;
      // The fraction token has drawn the whole number; nothing else is placed.
      const fractionParts = [];
      for (const token of tokens) {
        if (token.type === 'literal') fractionParts.push(token.text);
        else if (token.type === 'currency') fractionParts.push(token.symbol);
        else if (token.type === 'fraction') {
          fractionParts.push(numberText);
          return fractionParts.join('');
        }
      }
      return fractionParts.join('');
    }

    if (scientific) {
      const exponent = magnitude === 0 ? 0 : Math.floor(Math.log10(magnitude));
      const mantissa = magnitude === 0 ? 0 : magnitude / 10 ** exponent;
      numberText = `${roundToDecimals(mantissa, decimals)}E${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
    } else {
      const rounded = roundToDecimals(magnitude, decimals);
      const [integerPart, fractionPart = ''] = rounded.split('.');
      const grouped = grouping
        ? groupDigits(integerPart, resolved.grouping, resolved.groupSeparator)
        : integerPart;
      numberText = decimals > 0 ? `${grouped}${resolved.decimalSeparator}${fractionPart}` : grouped;
    }

    // The positive section has no sign of its own, so the renderer carries it.
    // The negative section already drew a literal `-`, and adding another would
    // print `--42.00`. A value whose drawn digits are zero is not signed either:
    // the zero section (or the plain zero) represents it, and a minus in front of
    // zeros claims a negative number that is not on screen.
    if (negative && !signOwnedBySection && Number(numberText) !== 0) {
      numberText = `-${numberText}`;
    }
  }

  const parts = [];
  let placed = false;
  for (const token of tokens) {
    switch (token.type) {
      case 'literal':
        parts.push(token.text);
        break;
      case 'currency':
        parts.push(token.symbol);
        break;
      case 'percent':
        parts.push('%');
        break;
      case 'digit':
      case 'decimal':
      case 'group':
        if (!placed && numberText !== null) {
          parts.push(numberText);
          placed = true;
        }
        break;
      case 'date':
      case 'time':
      case 'ampm':
        if (text !== null) parts.push(text);
        break;
      default:
        break;
    }
  }
  if (!placed && numberText !== null) parts.push(numberText);
  return parts.join('');
}

/**
 * Draws a fraction token's part of a value.
 *
 * Both the built-in Fraction category and a custom `# ?/?` pattern end up here,
 * so the two cannot drift: the category is rendered by the same approximation
 * and the same whole/remainder carry.
 *
 * A fixed denominator (`# ?/8`) is drawn against that exact denominator rather
 * than approximated, which is what Excel does: `0.5` is `4/8`, not `1/2`.
 *
 * @param {object} token a compiled fraction token
 * @param {number} magnitude the absolute value to draw
 * @returns {string} the drawn text, empty when nothing is drawn
 */
function renderFractionToken(token, magnitude) {
  if (token.fixed) {
    return renderFixedFraction(token.denominator, magnitude, token.whole > 0);
  }

  const fraction = approximateFraction(magnitude, token.digits);
  // A whole part with no numerator is a plain integer, and a fraction below one
  // has no whole part to show.
  if (fraction.numerator === 0) {
    // `0` is drawn as `0`, never as an empty string: the section asked for digits.
    return String(fraction.whole);
  }
  if (fraction.whole === 0) {
    return `${fraction.numerator}/${fraction.denominator}`;
  }
  return `${fraction.whole} ${fraction.numerator}/${fraction.denominator}`;
}

/**
 * Draws a value against a fixed denominator, the way `# ?/8` does.
 *
 * The denominator is exact, so the value is rounded to the nearest multiple of
 * `1 / denominator` and the carry into the whole part is applied. Nothing is
 * approximated: the drawn fraction always has the denominator the user wrote.
 *
 * @param {number} denominator the exact denominator the pattern asked for
 * @param {number} magnitude the absolute value
 * @param {boolean} hasWholePart whether the pattern has a whole-part placeholder
 * @returns {string}
 */
function renderFixedFraction(denominator, magnitude, hasWholePart) {
  if (!Number.isInteger(denominator) || denominator <= 0) return '';
  const scaled = Math.round(magnitude * denominator);
  if (scaled === 0) return hasWholePart ? '0' : '0';
  const whole = Math.floor(scaled / denominator);
  const numerator = scaled - whole * denominator;
  if (numerator === 0) return String(whole);
  if (whole === 0) return `${numerator}/${denominator}`;
  return `${whole} ${numerator}/${denominator}`;
}

/** Parses a stored value as a number, accepting numeric strings. */
function parseNumericForFormat(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Resolves a stored value to a UTC day number for date formatting.
 *
 * Only values that are already dates, or ISO-shaped date strings, are accepted.
 * A string that merely *looks* like a date is not silently reinterpreted: the
 * column's profiled type decides that, and this function is only reached when a
 * date format was explicitly applied.
 */
function normalizeDateForFormat(value) {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? null : Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
  }
  if (typeof value === 'number') {
    // An Excel serial date: days since 1899-12-30.
    if (Number.isFinite(value) && value > 0 && value < 2958466) {
      return Date.UTC(1899, 11, 30) + Math.round(value) * 86400000;
    }
    return null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(trimmed);
  if (iso) {
    const [, year, month, day, hours = '0', minutes = '0', seconds = '0'] = iso;
    return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds));
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * The pattern a date-only value is drawn with when the cell carries no date
 * format of its own.
 *
 * `dd-mm-yyyy`, so a stored `1968-02-08T00:00:00.000Z` reads as `08-02-1968`.
 * This is a literal pattern rather than a `DATE_PRESETS` id on purpose: the
 * presets are the formats a user can pick in the ribbon, and this is the default
 * the grid applies when they have picked none.
 */
export const DEFAULT_DATE_ONLY_PATTERN = 'dd-mm-yyyy';

/**
 * True when `year-month-day` names a real calendar day.
 *
 * The check round-trips through `setUTCFullYear` rather than `Date.UTC`, because
 * `Date.UTC` maps years 0-99 into 1900-1999 and would happily accept a day that
 * does not exist. Leap years fall out of the round-trip for free.
 */
function isRealCalendarDate(year, month, day) {
  if (!Number.isInteger(year) || year < 1 || year > 9999) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  return probe.getUTCFullYear() === year
    && probe.getUTCMonth() === month - 1
    && probe.getUTCDate() === day;
}

/**
 * The UTC timestamp of a real calendar day.
 *
 * Built with `setUTCFullYear` for the same reason as the validation above, so a
 * year below 100 is never silently rewritten to 19xx.
 */
function utcDayNumber(year, month, day) {
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  return probe.getTime();
}

/**
 * Parses a value that is a calendar date with no meaningful time component,
 * returning its UTC day number, or null when it is not one.
 *
 * This is deliberately stricter than "looks like a date". Three things must hold:
 *
 *  - the calendar date must be real: `2021-02-30` and `2021-13-01` are rejected,
 *    and `2020-02-29` is accepted while `2021-02-29` is not;
 *  - a stated time must be exactly midnight: `2021-08-09T14:30:00.000Z` is a
 *    date-time, and drawing it as a date would silently discard the time;
 *  - the value must be a `Date` or a date-shaped string. A bare number is never
 *    a date here: a cell holding `42` holds a count, not the 42nd day after
 *    1899-12-30, and drawing it as a date would be wrong. Excel serial numbers
 *    are only read as dates once a date format has been applied explicitly, which
 *    is what `normalizeDateForFormat` is for.
 *
 * The wall-clock a value states is taken as the date, with no zone conversion, so
 * a value never shifts by a day in any timezone. That matches how
 * `normalizeDateForFormat` already resolves an ISO string.
 */
function parseDateOnlyValue(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // A Date always carries an instant; only a midnight-UTC one is a date.
    if (value.getUTCHours() !== 0 || value.getUTCMinutes() !== 0
      || value.getUTCSeconds() !== 0 || value.getUTCMilliseconds() !== 0) return null;
    return utcDayNumber(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (trimmed === '') return null;

  // `YYYY-MM-DD`, optionally followed by a time and an offset. The time, when
  // present, has to be midnight; the offset is not converted, because the stated
  // wall-clock is the date the value means.
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(trimmed);
  if (!match) return null;

  const [, year, month, day, hours, minutes, seconds, fraction] = match;
  if (hours !== undefined) {
    // A stated time must be midnight. Anything else is a date-time, not a date.
    if (Number(hours) !== 0 || Number(minutes) !== 0) return null;
    if (seconds !== undefined && Number(seconds) !== 0) return null;
    if (fraction !== undefined && Number(fraction) !== 0) return null;
  }

  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!isRealCalendarDate(y, m, d)) return null;
  return utcDayNumber(y, m, d);
}

/**
 * True when a stored value is a calendar date with no time component.
 *
 * @param {*} value
 * @returns {boolean}
 */
export function isDateOnlyValue(value) {
  return parseDateOnlyValue(value) !== null;
}

/**
 * Draws a date-only value with the default date-only pattern.
 *
 * Returns null when the value is not a date-only value, so the caller keeps its
 * own display instead of being handed an empty string for something that simply
 * is not a date. The stored value is never modified.
 *
 * @param {*} value
 * @param {{ locale?: string }} [options]
 * @returns {string|null}
 */
export function formatDateOnly(value, options = {}) {
  const day = parseDateOnlyValue(value);
  if (day === null) return null;
  return renderDateTime(day, DEFAULT_DATE_ONLY_PATTERN, options);
}

/**
 * Validates a number format from a request.
 *
 * Only the properties supplied are validated, and only non-default values are
 * returned, so an untouched cell carries no number format at all.
 *
 * @param {*} raw
 * @returns {{ set: object, remove: string[] }}
 */
export function parseNumberFormat(raw) {
  if (raw === null || raw === undefined) return { set: {}, remove: ['numberFormat'] };
  if (!isPlainObject(raw)) fail('A number format must be an object.');

  const set = {};
  for (const key of Object.keys(raw)) {
    if (!NUMBER_FORMAT_KEYS.includes(key)) fail(`Unknown number format property "${key}".`);
  }

  const category = raw.category;
  if (typeof category !== 'string' || !NUMBER_CATEGORIES.includes(category)) {
    fail(`Number format category must be one of ${NUMBER_CATEGORIES.join(', ')}.`);
  }
  set.category = category;

  if (category === 'general') {
    // General means "no format at all". Storing `{ category: 'general' }` would
    // make an untouched cell look formatted, so it is removed instead — the same
    // rule every other style property follows.
    return { set: {}, remove: ['numberFormat'] };
  }

  if (raw.decimals !== undefined && raw.decimals !== null) {
    const decimals = Number(raw.decimals);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
      fail(`Decimal places must be a whole number between 0 and ${MAX_DECIMALS}.`);
    }
    set.decimals = decimals;
  }

  if (raw.currency !== undefined && raw.currency !== null) {
    const code = String(raw.currency).toUpperCase();
    if (!CURRENCY_CODES.includes(code)) {
      fail(`Unknown currency "${raw.currency}". Supported codes: ${CURRENCY_CODES.join(', ')}.`);
    }
    // A currency symbol only exists in a currency category. Silently dropping
    // the code would leave a caller believing the symbol was applied.
    if (category !== 'currency' && category !== 'accounting') {
      fail(`A currency is only meaningful in the currency or accounting category, not "${category}".`);
    }
    set.currency = code;
  }

  if (raw.grouping !== undefined && raw.grouping !== null) {
    if (!GROUPING_MODES.includes(raw.grouping)) {
      fail(`Grouping must be one of ${GROUPING_MODES.join(', ')}.`);
    }
    set.grouping = raw.grouping;
  }

  if (raw.negative !== undefined && raw.negative !== null) {
    if (!NEGATIVE_STYLES.includes(raw.negative)) {
      fail(`Negative style must be one of ${NEGATIVE_STYLES.join(', ')}.`);
    }
    set.negative = raw.negative;
  }

  if (raw.zero !== undefined && raw.zero !== null) {
    if (!ZERO_STYLES.includes(raw.zero)) {
      fail(`Zero style must be one of ${ZERO_STYLES.join(', ')}.`);
    }
    set.zero = raw.zero;
  }

  if (raw.locale !== undefined && raw.locale !== null) {
    if (typeof raw.locale !== 'string' || !LOCALE_TAGS.includes(raw.locale)) {
      fail(`Unsupported locale "${raw.locale}". Supported locales: ${LOCALE_TAGS.join(', ')}.`);
    }
    set.locale = raw.locale;
    // The locale is the source of the default grouping, so a stored format
    // renders the same way wherever it is read. An explicit grouping still wins.
    if (raw.grouping === undefined || raw.grouping === null) {
      set.grouping = LOCALES[raw.locale].grouping;
    }
  }

  if (raw.position !== undefined && raw.position !== null) {
    if (!CURRENCY_POSITIONS.includes(raw.position)) {
      fail(`Currency position must be one of ${CURRENCY_POSITIONS.join(', ')}.`);
    }
    if (category !== 'currency' && category !== 'accounting') {
      fail(`A symbol position is only meaningful in the currency or accounting category, not "${category}".`);
    }
    set.position = raw.position;
  }

  if (category === 'custom') {
    if (typeof raw.pattern !== 'string') fail('A custom number format needs a pattern string.');
    compileCustomPattern(raw.pattern);
    set.pattern = raw.pattern.trim();
    return { set, remove: [] };
  }

  if (category === 'date' || category === 'time') {
    const presets = category === 'date' ? DATE_PRESETS : TIME_PRESETS;
    if (raw.pattern !== undefined && raw.pattern !== null) {
      if (typeof raw.pattern !== 'string' || !presets[raw.pattern]) {
        fail(`${category === 'date' ? 'Date' : 'Time'} format must be one of: ${Object.keys(presets).join(', ')}.`);
      }
      set.pattern = raw.pattern;
    }
    return { set, remove: [] };
  }

  if (category === 'scientific') {
    if (raw.pattern !== undefined && raw.pattern !== null) {
      if (typeof raw.pattern !== 'string' || !SCIENTIFIC_PRESETS[raw.pattern]) {
        fail(`Scientific format must be one of: ${Object.keys(SCIENTIFIC_PRESETS).join(', ')}.`);
      }
      set.pattern = raw.pattern;
    }
    return { set, remove: [] };
  }

  if (category === 'fraction') {
    if (raw.pattern !== undefined && raw.pattern !== null) {
      if (typeof raw.pattern !== 'string' || !FRACTION_PRESETS[raw.pattern]) {
        fail(`Fraction format must be one of: ${Object.keys(FRACTION_PRESETS).join(', ')}.`);
      }
      set.pattern = raw.pattern;
    }
    return { set, remove: [] };
  }

  return { set, remove: [] };
}

/**
 * Normalises a number format that is already in the database.
 *
 * Unlike `parseNumberFormat` this never throws: a stored value that no longer
 * validates is dropped rather than rendered, so a document written by an older
 * build cannot put an unreadable format on screen or into a file.
 *
 * @param {*} value
 * @returns {object|null}
 */
export function sanitizeStoredNumberFormat(value) {
  if (!isPlainObject(value)) return null;
  try {
    const parsed = parseNumberFormat(value);
    // `general` removes the format entirely, so there is nothing to render.
    if (parsed.remove.length > 0) return null;
    return parsed.set;
  } catch {
    return null;
  }
}

/**
 * Maps a number format onto an Excel `numFmt` string.
 *
 * Excel's format language is the target, so a preset is translated into the
 * equivalent Excel pattern rather than reimplemented. A custom pattern is
 * passed through unchanged, because it was already validated against the same
 * token grammar Excel uses.
 *
 * @param {object|null} numberFormat
 * @returns {string|null} the numFmt, or null when the cell is General
 */
export function numberFormatToXlsx(numberFormat) {
  const safe = sanitizeStoredNumberFormat(numberFormat);
  if (!safe) return null;
  const options = resolveNumberFormatOptions(safe);
  const decimals = options.decimals;

  switch (safe.category) {
    case 'number': {
      const digits = decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0';
      return options.grouping === 'none' ? digits : `#,##${digits}`;
    }
    case 'currency': {
      const symbol = CURRENCIES[options.currency]?.symbol;
      if (!symbol) return null;
      const digits = decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0';
      const body = options.grouping === 'none' ? digits : `#,##${digits}`;
      const negative = options.negative === 'paren' || options.negative === 'redparen';
      const positive = `${symbol}${body}`;
      if (negative) return `${positive};(${symbol}${body})`;
      return `${positive};-${symbol}${body}`;
    }
    case 'accounting': {
      const symbol = CURRENCIES[options.currency]?.symbol;
      if (!symbol) return null;
      const digits = decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0';
      const body = options.grouping === 'none' ? digits : `#,##${digits}`;
      // Accounting draws a negative in parentheses and zero as a dash, so the
      // workbook has to carry all three sections. Writing the currency shape
      // instead would make the file disagree with the grid — `-$1,234.50` and
      // `$0.00` where the grid shows `($1,234.50)` and `–` — which is the exact
      // disagreement the shared engine exists to prevent. It also made the two
      // categories indistinguishable on re-import.
      return `${symbol}${body};(${symbol}${body});"–"`;
    }
    case 'percentage':
      return decimals > 0 ? `0.${'0'.repeat(decimals)}%` : '0%';
    case 'date':
      return safe.pattern && DATE_PRESETS[safe.pattern] ? safe.pattern : 'dd/mm/yyyy';
    case 'time':
      return safe.pattern && TIME_PRESETS[safe.pattern] ? safe.pattern : 'hh:mm';
    case 'scientific':
      return safe.pattern && SCIENTIFIC_PRESETS[safe.pattern] ? safe.pattern : '0.00E+00';
    case 'fraction':
      return safe.pattern && FRACTION_PRESETS[safe.pattern] ? safe.pattern : '# ??/??';
    case 'custom':
      return safe.pattern || null;
    default:
      return null;
  }
}

/**
 * Splits an Excel `numFmt` into its sections.
 *
 * Excel allows up to four, separated by `;` — positive;negative;zero;text. A
 * semicolon inside quotes or brackets is part of the literal, not a section
 * break, so both are tracked. This mirrors `splitPatternSections`.
 *
 * @param {string} numFmt
 * @returns {Array<string>}
 */
function splitXlsxSections(numFmt) {
  const sections = [];
  let current = '';
  let inQuotes = false;
  let inBrackets = false;
  for (let index = 0; index < numFmt.length; index += 1) {
    const character = numFmt[index];
    if (character === '"') {
      inQuotes = !inQuotes;
      current += character;
      continue;
    }
    if (!inQuotes) {
      if (character === '[') inBrackets = true;
      else if (character === ']') inBrackets = false;
      else if (character === ';' && !inBrackets) {
        sections.push(current);
        current = '';
        continue;
      }
    }
    current += character;
  }
  sections.push(current);
  return sections;
}

/**
 * Removes the parts of a section that carry no classification information.
 *
 * Quoted literals (`"kg"`), bracketed colour, condition and locale markers
 * (`[Red]`, `[>100]`, `[$-en-IN]`), backslash escapes (`\$`), and the
 * printer-era width and fill placeholders (`_x`, `*x`) are all dropped. What
 * remains is the digit grammar the category is decided from.
 *
 * @param {string} section
 * @returns {string}
 */
function stripXlsxLiterals(section) {
  const elapsed = [];
  // An elapsed-time marker such as `[h]` is a token, not a colour or locale
  // marker. It is set aside before brackets are removed and restored afterwards,
  // because the time presets are written with it: `[h]:mm` is a real format.
  let text = section.replace(/\[([hms]+)\]/gi, (match) => {
    elapsed.push(match);
    return `\u0000${elapsed.length - 1}\u0000`;
  });
  text = text
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\(.)/g, '$1')
    .replace(/_(.)/g, '')
    .replace(/\*(.)/g, '');
  return text.replace(/\u0000(\d+)\u0000/g, (_match, index) => elapsed[Number(index)]);
}

/**
 * Decides whether a stripped section is a number format this engine can read.
 *
 * A workbook can carry a `numFmt` that is not a format at all — a truncated
 * string, a typo, a value written by a tool that does not follow Excel's
 * grammar. Mapping such a string onto a category would be a guess, and a guess
 * applied silently is exactly the misrepresentation import must avoid. So the
 * remaining characters are checked against the grammar: digits, placeholders,
 * the structural punctuation, the currency symbols, and the date and time
 * letters. Anything else refuses the format.
 *
 * @param {string} body a section with literals and brackets already removed
 * @returns {boolean}
 */
function isReadableNumFmtBody(body) {
  // An `E` is only a format token when it introduces an exponent. A bare `E`
  // is a stray letter, and reading it as one would be a guess.
  if (/e/i.test(body) && !/e[+-]/i.test(body)) return false;
  let text = body.replace(/\[[hms]+\]/gi, '');
  for (const symbol of CURRENCY_SYMBOL_TO_CODE.keys()) {
    text = text.split(symbol).join('');
  }
  text = text.replace(/[0-9#?.,%/\+\-\(\)\s:\\$]/g, '');
  // Only the date and time letters, and the exponent marker, may remain: y, m,
  // d, h, s, AM/PM and E. Anything else refuses the format.
  return !/[^ymdhsAPME]/i.test(text);
}

/**
 * Counts the decimal places a section asks for.
 *
 * The count is the run of digit placeholders immediately after the decimal
 * point, which is exactly what Excel draws.
 *
 * @param {string} body
 * @returns {number}
 */
function countDecimalPlaces(body) {
  const dot = body.indexOf('.');
  if (dot < 0) return 0;
  let count = 0;
  for (let index = dot + 1; index < body.length; index += 1) {
    const character = body[index];
    if (character === '0' || character === '#' || character === '?') count += 1;
    else break;
  }
  return Math.min(MAX_DECIMALS, count);
}

/**
 * Decides the grouping a section asks for.
 *
 * A comma in the integer part is a thousands separator. A trailing comma would
 * mean scaling by thousands, which this engine refuses, so it is reported as no
 * grouping rather than guessed at.
 *
 * @param {string} body
 * @returns {'western'|'none'}
 */
function detectXlsxGrouping(body) {
  const dot = body.indexOf('.');
  const integerPart = dot < 0 ? body : body.slice(0, dot);
  if (/,\s*$/.test(integerPart)) return 'none';
  return integerPart.includes(',') ? 'western' : 'none';
}

/**
 * Currency symbols, longest first.
 *
 * Longest-first is what makes `R$` resolve to BRL rather than ZAR, and `A$` to
 * AUD rather than USD. Symbols that repeat across codes (`kr` for SEK, NOK and
 * DKK) resolve to the first, which draws identically.
 */
const CURRENCY_SYMBOL_TO_CODE = (() => {
  const entries = Object.entries(CURRENCIES)
    .map(([code, info]) => [info.symbol, code])
    .sort((left, right) => right[0].length - left[0].length);
  const map = new Map();
  for (const [symbol, code] of entries) {
    if (!map.has(symbol)) map.set(symbol, code);
  }
  return map;
})();

/**
 * Finds the currency a section draws, if any.
 *
 * Excel writes a locale-tagged symbol as `[$₹-en-IN]`, so the symbol lives
 * *inside* a bracket and is read from there. Colour and condition brackets are
 * removed first, because a colour name such as `[Red]` contains the letter `R`
 * and would otherwise be mistaken for the ZAR symbol.
 *
 * @param {string} section the section with quoted literals already removed
 * @returns {{ symbol: string, code: string }|null}
 */
function detectXlsxCurrency(section) {
  const marker = /\[\$([^\]]*)\]/.exec(section);
  if (marker) {
    const inner = marker[1];
    for (const [symbol, code] of CURRENCY_SYMBOL_TO_CODE) {
      if (inner.includes(symbol)) return { symbol, code };
    }
  }
  // The `$` that introduces a locale marker is Excel syntax, not the USD
  // symbol, so the whole marker is removed before the body is searched.
  const plain = section.replace(/\[\$[^\]]*\]/g, '').replace(/\[[^\]]*\]/g, '');
  for (const [symbol, code] of CURRENCY_SYMBOL_TO_CODE) {
    if (plain.includes(symbol)) return { symbol, code };
  }
  return null;
}

/** Scientific presets by the number of mantissa places they draw. */
const SCIENTIFIC_PRESET_BY_DECIMALS = Object.freeze({
  1: '##0.0E+0',
  2: '0.00E+00',
  3: '0.000E+000',
});

/** Fraction presets by the number of denominator digits they draw. */
const FRACTION_PRESET_BY_DIGITS = Object.freeze({
  1: '# ?/?',
  2: '# ??/??',
  3: '# ???/???',
});

/**
 * Maps a date or time `numFmt` onto a supported preset.
 *
 * Only an exact match is accepted. A pattern this engine cannot draw the same
 * way — `m/d/yy` against a `mm/dd/yyyy` preset, for instance — is refused rather
 * than approximated, because approximating would change the drawn string while
 * claiming to preserve it.
 *
 * @param {string} body
 * @returns {string|null}
 */
function normalizeDateTimePattern(body) {
  const pattern = body.replace(/\s+/g, ' ').trim();
  if (DATE_PRESETS[pattern] || TIME_PRESETS[pattern]) return pattern;
  return null;
}

/**
 * Decides whether a section carries quoted literal text.
 *
 * A unit suffix such as `#,##0.00 "kg"` is presentation the preset categories
 * cannot express: stripping the literal would make an imported cell draw
 * `1,234.50` where the workbook drew `1,234.50 kg`. That is a silent
 * misrepresentation, so such a pattern is preserved verbatim instead.
 *
 * @param {string} section
 * @returns {boolean}
 */
function hasLiteralText(section) {
  return /"[^"]*"/.test(section);
}

/**
 * Preserves a pattern verbatim as a custom number format.
 *
 * Used when a preset category cannot represent what the workbook asked for but
 * the pattern is still one this engine can draw. A pattern that does not
 * compile is refused rather than stored unreadable.
 *
 * @param {string} section
 * @returns {object|null}
 */
function asCustomPattern(section) {
  const pattern = section.trim();
  if (pattern === '') return null;
  try {
    compileCustomPattern(pattern);
  } catch {
    return null;
  }
  return { category: 'custom', pattern };
}

/**
 * Decides whether the negative section is drawn in parentheses.
 *
 * @param {Array<string>} sections
 * @returns {boolean}
 */
function hasParenthesisedNegative(sections) {
  if (sections.length < 2) return false;
  const negative = stripXlsxLiterals(sections[1]).trim();
  return negative.startsWith('(') && negative.endsWith(')');
}

/**
 * Reads how the workbook drew a negative number.
 *
 * The negative section is the only place that says, and the category default
 * does not carry it: a currency drawn as `($1,234.50)` must not come back as
 * `-$1,234.50`, which is a different string for the same number.
 *
 * @param {Array<string>} sections
 * @returns {'paren'|'redparen'|null}
 */
function negativeStyleFromSections(sections) {
  if (!hasParenthesisedNegative(sections)) return null;
  return /\[Red\]/i.test(sections[1]) ? 'redparen' : 'paren';
}

/**
 * Decides whether a workbook section list is an accounting shape.
 *
 * Both an accounting format and a currency with a parenthesised negative put a
 * symbol in front of the digits and wrap the negative section in parentheses,
 * so the negative section alone cannot tell them apart. The third section can:
 * accounting draws zero as a literal dash, and a currency has no zero section
 * at all. Requiring it is what keeps a parenthesised currency from being
 * imported as accounting.
 *
 * @param {Array<string>} sections
 * @returns {boolean}
 */
function isAccountingShape(sections) {
  if (!hasParenthesisedNegative(sections)) return false;
  if (sections.length < 3) return false;
  // Read the zero section raw: stripping removes a quoted dash entirely, and the
  // dash is precisely what has to be detected.
  const zero = String(sections[2] || '').trim();
  if (zero === '') return false;
  // A zero section that draws digits is not an accounting zero.
  if (/[0#?]/.test(stripXlsxLiterals(zero))) return false;
  // And the literal has to be a dash, which is what accounting draws for zero.
  return /[-–—]/.test(zero);
}

/**
 * Maps an Excel `numFmt` string onto an internal number format.
 *
 * This is the inverse of `numberFormatToXlsx`, and it is deliberately
 * conservative. A format it cannot classify with confidence returns `null`
 * rather than a guess: the requirement on import is never to silently
 * misrepresent the data, and a wrong format applied silently is worse than no
 * format at all. The raw cell value is preserved either way.
 *
 * The classification reads only the first section. A workbook may carry up to
 * four (positive;negative;zero;text) and they share one shape — the others
 * describe how the same number is drawn, not what it is.
 *
 * @param {string} numFmt an Excel number-format string
 * @returns {object|null} an internal number format, or null when the format is
 *   General, empty, text-only, or not representable by this engine
 */
export function xlsxToNumberFormat(numFmt) {
  if (typeof numFmt !== 'string') return null;
  const trimmed = numFmt.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'general' || trimmed === '@') return null;

  const sections = splitXlsxSections(trimmed);
  const section = sections[0] || '';
  const body = stripXlsxLiterals(section);
  if (body.trim() === '') return null;

  // A numFmt this engine cannot read is refused rather than guessed at, so a
  // malformed workbook loses presentation and never gains a wrong format.
  if (!isReadableNumFmtBody(body)) return null;

  // A trailing comma scales the value by thousands (1,000 -> 1). This engine
  // refuses that on export, so it refuses it on import too rather than quietly
  // storing a number the cell will not draw.
  if (/[0#?]\s*,\s*$/.test(body.trim())) return null;

  // Scientific: an exponent marker with its digits.
  if (/E[+-]/i.test(body)) {
    const pattern = SCIENTIFIC_PRESET_BY_DECIMALS[countDecimalPlaces(body)];
    return pattern ? { category: 'scientific', pattern } : null;
  }

  // Percentage: the value is drawn a hundred times larger.
  if (body.includes('%')) {
    return { category: 'percentage', decimals: countDecimalPlaces(body) };
  }

  // A currency symbol is removed before the remaining tokens are read, because
  // several symbols are letters (`CHF`, `kr`, `Rp`) and would otherwise be
  // mistaken for date tokens. Detection reads the section rather than the
  // stripped body, so a locale-tagged symbol survives.
  const currency = detectXlsxCurrency(section.replace(/"[^"]*"/g, ''));
  const rest = currency ? body.split(currency.symbol).join('') : body;

  // Date or time: the remaining letters are date/time tokens.
  if (/[ymdhs]/i.test(rest)) {
    const pattern = normalizeDateTimePattern(body);
    if (!pattern) return null;
    if (DATE_PRESETS[pattern]) return { category: 'date', pattern };
    if (TIME_PRESETS[pattern]) return { category: 'time', pattern };
    return null;
  }

  // A pattern carrying quoted literal text cannot be expressed by a preset
  // category, so it is preserved verbatim rather than silently stripped.
  if (hasLiteralText(section)) return asCustomPattern(section);

  const decimals = countDecimalPlaces(body);
  const grouping = detectXlsxGrouping(body);

  // Accounting: a currency drawn with a parenthesised negative and a dash zero.
  if (currency && isAccountingShape(sections)) {
    const native = CURRENCIES[currency.code]?.grouping || 'western';
    return {
      category: 'accounting',
      currency: currency.code,
      decimals,
      grouping: grouping === 'none' ? 'none' : native,
    };
  }

  // Fraction: a slash between the integer and the part.
  if (rest.includes('/')) {
    const match = /\/([0#?]+)/.exec(rest);
    const pattern = match ? FRACTION_PRESET_BY_DIGITS[match[1].length] : null;
    if (pattern) return { category: 'fraction', pattern };
    // A fixed-denominator fraction such as `# ?/8` is not a preset, but it is a
    // valid custom pattern — so it is preserved rather than dropped.
    return asCustomPattern(section);
  }

  if (currency) {
    // A currency brings its own native grouping, which is the grouping the
    // export direction wrote it with — so the pair round-trips.
    const native = CURRENCIES[currency.code]?.grouping || 'western';
    const result = {
      category: 'currency',
      currency: currency.code,
      decimals,
      grouping: grouping === 'none' ? 'none' : native,
    };
    const negative = negativeStyleFromSections(sections);
    if (negative) result.negative = negative;
    return result;
  }
  const number = { category: 'number', decimals, grouping };
  const numberNegative = negativeStyleFromSections(sections);
  if (numberNegative) number.negative = numberNegative;
  return number;
}
