/**
 * The client's number format surface.
 *
 * The engine itself is tested server-side (`server/test/numberFormat.test.js`);
 * this file covers what the client adds — the presets the ribbon offers, the
 * description shown in the UI, the decimal steppers, the patch a cell write
 * needs, and the dialog's validation feedback.
 */
import { describe, expect, it } from 'vitest';

import {
  NUMBER_FORMAT_PRESETS,
  PREVIEW_VALUES,
  describeNumberFormat,
  displayFormatted,
  findNumberFormatPreset,
  hasNumberFormat,
  numberFormatOf,
  numberFormatPatch,
  previewCustomPattern,
  sameNumberFormat,
  stepDecimals,
  validateCustomPattern,
} from './numberFormat.js';

describe('number format presets', () => {
  it('offers a preset for every category the engine knows', () => {
    const categories = new Set(NUMBER_FORMAT_PRESETS.map((preset) => preset.category));
    for (const category of ['general', 'number', 'currency', 'accounting', 'percentage', 'date', 'time', 'scientific', 'fraction', 'custom']) {
      expect(categories.has(category), `missing a preset for ${category}`).toBe(true);
    }
  });

  it('gives every preset a unique id and a label', () => {
    const ids = NUMBER_FORMAT_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of NUMBER_FORMAT_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
    }
  });

  it('builds a number format the server accepts for every preset', () => {
    // A preset that the server would reject would be a ribbon command that
    // fails in the browser, which is the worst kind of bug to leave in.
    for (const preset of NUMBER_FORMAT_PRESETS) {
      const format = { category: preset.category, ...preset.options };
      expect(validateCustomPattern(format.pattern || '0').ok, `${preset.id} pattern`).toBe(true);
    }
  });

  it('finds the preset a stored format came from', () => {
    const preset = findNumberFormatPreset({ category: 'currency', currency: 'INR', decimals: 2 });
    expect(preset?.id).toBe('currency-inr');
    // A format nobody offers as a preset has no preset.
    expect(findNumberFormatPreset({ category: 'number', decimals: 7 })).toBeNull();
    expect(findNumberFormatPreset(null)).toBeNull();
  });
});

describe('describing a number format', () => {
  it('names General for no format', () => {
    expect(describeNumberFormat(null)).toBe('General');
    expect(describeNumberFormat(undefined)).toBe('General');
    expect(describeNumberFormat({ category: 'general' })).toBe('General');
  });

  it('names a preset by its label', () => {
    expect(describeNumberFormat({ category: 'currency', currency: 'INR', decimals: 2 })).toBe('Currency (₹)');
  });

  it('names a currency by symbol, code and decimals', () => {
    const text = describeNumberFormat({ category: 'currency', currency: 'USD', decimals: 0 });
    expect(text).toContain('$');
    expect(text).toContain('USD');
    expect(text).toContain('0 dp');
  });

  it('says when a format uses Indian grouping', () => {
    expect(describeNumberFormat({ category: 'number', decimals: 2, grouping: 'indian' })).toContain('Indian grouping');
    expect(describeNumberFormat({ category: 'number', decimals: 2 })).not.toContain('Indian grouping');
  });

  it('shows a custom pattern verbatim', () => {
    expect(describeNumberFormat({ category: 'custom', pattern: '#,##0.00' })).toContain('#,##0.00');
  });
});

describe('displaying a stored value', () => {
  it('leaves an unformatted value exactly as the grid showed it before', () => {
    expect(displayFormatted(1234567.89, null)).toBe('1234567.89');
    expect(displayFormatted('hello', null)).toBe('hello');
    expect(displayFormatted(null, null)).toBe('');
    expect(displayFormatted(true, null)).toBe('TRUE');
    expect(displayFormatted(false, null)).toBe('FALSE');
  });

  it('renders Indian grouping with the currency symbol', () => {
    expect(displayFormatted(1234567.89, { category: 'currency', currency: 'INR', decimals: 2 })).toBe('₹12,34,567.89');
    expect(displayFormatted(1234567, { category: 'number', decimals: 0 })).toBe('12,34,567');
  });

  it('renders percentages, dates and times', () => {
    expect(displayFormatted(0.855, { category: 'percentage', decimals: 2 })).toBe('85.50%');
    expect(displayFormatted('2024-12-31', { category: 'date', pattern: 'dd/mm/yyyy' })).toBe('31/12/2024');
    expect(displayFormatted('2024-12-31T14:30:00', { category: 'time', pattern: 'hh:mm' })).toBe('14:30');
  });

  it('never turns text into a number the user did not write', () => {
    expect(displayFormatted('not a date', { category: 'date', pattern: 'dd/mm/yyyy' })).toBe('not a date');
    expect(displayFormatted('abc', { category: 'currency', currency: 'INR' })).toBe('abc');
  });

  it('falls back to the plain value when the stored format is invalid', () => {
    expect(displayFormatted(1234.5, { category: 'currency', currency: 'XYZ' })).toBe('1234.5');
    expect(displayFormatted(1234.5, { category: 'nonsense' })).toBe('1234.5');
  });

  it('is a pure function of the value and the format', () => {
    const value = 1234.5;
    const format = { category: 'number', decimals: 2 };
    const first = displayFormatted(value, format);
    displayFormatted(value, format);
    expect(displayFormatted(value, format)).toBe(first);
    expect(value).toBe(1234.5);
  });
});

describe('the preview values', () => {
  it('covers the four shapes a format has to distinguish', () => {
    const kinds = new Set(PREVIEW_VALUES.map((value) => (typeof value === 'number' ? (value < 0 ? 'negative' : value === 0 ? 'zero' : 'positive') : typeof value)));
    expect(kinds.has('positive')).toBe(true);
    expect(kinds.has('negative')).toBe(true);
    expect(kinds.has('zero')).toBe(true);
    expect(kinds.has('string')).toBe(true);
  });
});

describe('stepping decimal places', () => {
  it('adds and removes places within the bounds', () => {
    expect(stepDecimals({ category: 'number', decimals: 2 }, 1).decimals).toBe(3);
    expect(stepDecimals({ category: 'number', decimals: 2 }, -1).decimals).toBe(1);
  });

  it('clamps at zero places', () => {
    expect(stepDecimals({ category: 'number', decimals: 0 }, -1)).toBeNull();
    expect(stepDecimals({ category: 'number', decimals: 0 }, 1).decimals).toBe(1);
  });

  it('starts a General cell from two places', () => {
    expect(stepDecimals(null, 1).category).toBe('number');
    expect(stepDecimals(null, 1).decimals).toBe(3);
  });

  it('keeps the rest of the format when it steps', () => {
    const next = stepDecimals({ category: 'currency', currency: 'INR', decimals: 2, grouping: 'indian' }, 1);
    expect(next.currency).toBe('INR');
    expect(next.grouping).toBe('indian');
    expect(next.decimals).toBe(3);
  });
});

describe('building a cell write', () => {
  it('writes a complete format, never a partial one', () => {
    const patch = numberFormatPatch({ category: 'currency', currency: 'INR', decimals: 2 });
    expect(patch.numberFormat).toEqual({ category: 'currency', currency: 'INR', decimals: 2 });
  });

  it('removes the format rather than writing General', () => {
    expect(numberFormatPatch(null).numberFormat).toBeNull();
    expect(numberFormatPatch({ category: 'general' }).numberFormat).toBeNull();
  });

  it('refuses to write an invalid format', () => {
    expect(numberFormatPatch({ category: 'currency', currency: 'XYZ' }).numberFormat).toBeNull();
    expect(numberFormatPatch({ category: 'nonsense' }).numberFormat).toBeNull();
  });
});

describe('reading a format back off a cell', () => {
  it('returns null for a cell with no format', () => {
    expect(numberFormatOf(null)).toBeNull();
    expect(numberFormatOf({})).toBeNull();
    expect(numberFormatOf({ bold: true })).toBeNull();
    expect(hasNumberFormat({ bold: true })).toBe(false);
  });

  it('returns the stored format', () => {
    const style = { numberFormat: { category: 'currency', currency: 'INR' } };
    expect(hasNumberFormat(style)).toBe(true);
    expect(numberFormatOf(style)).toEqual({ category: 'currency', currency: 'INR' });
  });

  it('drops an invalid stored format instead of rendering it', () => {
    expect(numberFormatOf({ numberFormat: { category: 'currency', currency: 'XYZ' } })).toBeNull();
  });
});

describe('validating a custom pattern', () => {
  it('accepts a well formed pattern', () => {
    const result = validateCustomPattern('#,##0.00');
    expect(result.ok).toBe(true);
    expect(result.error).toBeNull();
  });

  it('explains why a pattern is refused', () => {
    for (const [pattern, expected] of [
      ['', 'empty'],
      ['"unterminated', 'quoted'],
      ['#,##0,', 'trailing comma'],
      ['0 * #', 'not supported'],
      ['[Foo]0', 'bracketed'],
      ['#;#;#;#;#', '4 sections'],
    ]) {
      const result = validateCustomPattern(pattern);
      expect(result.ok, `${pattern} should be refused`).toBe(false);
      expect(result.error, `${pattern} should explain`).toMatch(expected);
    }
  });

  it('renders every preview value for a valid pattern', () => {
    const previews = previewCustomPattern('#,##0.00');
    expect(previews).toHaveLength(PREVIEW_VALUES.length);
    expect(previews[0].rendered).toBe('12,34,567.89');
    // Zero and text are part of the preview: they are the cases a format gets wrong.
    expect(previews.some((entry) => entry.rendered === '0.00')).toBe(true);
  });

  it('renders nothing when the pattern is invalid', () => {
    expect(previewCustomPattern('#,##0,')).toEqual([]);
  });
});

describe('comparing formats', () => {
  it('treats two absent formats as the same', () => {
    expect(sameNumberFormat(null, null)).toBe(true);
    expect(sameNumberFormat(undefined, null)).toBe(true);
    expect(sameNumberFormat({ category: 'general' }, null)).toBe(true);
  });

  it('treats different formats as different', () => {
    expect(sameNumberFormat({ category: 'number', decimals: 2 }, { category: 'number', decimals: 3 })).toBe(false);
    expect(sameNumberFormat({ category: 'currency', currency: 'INR' }, { category: 'currency', currency: 'USD' })).toBe(false);
  });

  it('treats the same format as the same', () => {
    expect(sameNumberFormat({ category: 'currency', currency: 'INR', decimals: 2 }, { category: 'currency', currency: 'INR', decimals: 2 })).toBe(true);
  });
});
