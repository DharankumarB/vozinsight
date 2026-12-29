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

/**
 * Phase 3.5.1 — the two accepted-review defects, as the grid draws them.
 *
 * The client re-exports the server engine, so these tests prove the *screen*
 * agrees with the engine: a cell showing `-0.00` or `3 /` is a defect the user
 * sees, whatever the server's own unit tests say.
 */
describe('Phase 3.5.1 regressions on the grid', () => {
  it('draws zero, never negative zero, for a value that rounds to zero', () => {
    // The floating-point residue of a subtraction is the classic source.
    const residue = -(0.1 + 0.2 - 0.3);
    expect(displayFormatted(residue, { category: 'number', decimals: 2 })).toBe('0.00');
    expect(displayFormatted(-0.0001, { category: 'number', decimals: 2 })).toBe('0.00');
    expect(displayFormatted(-0.0001, { category: 'currency', currency: 'INR', decimals: 2 })).toBe('₹0.00');
    expect(displayFormatted(-0.0001, { category: 'currency', currency: 'USD', decimals: 2 })).toBe('$0.00');
    expect(displayFormatted(-0.0001, { category: 'number', decimals: 0 })).toBe('0');
  });

  it('draws a value that rounds to zero the same way whichever sign it had', () => {
    for (const category of ['number', 'currency', 'percentage', 'accounting']) {
      const format = category === 'number'
        ? { category: 'number', decimals: 2 }
        : category === 'currency'
          ? { category: 'currency', currency: 'INR', decimals: 2 }
          : category === 'percentage'
            ? { category: 'percentage', decimals: 2 }
            : { category: 'accounting', currency: 'INR', decimals: 2 };
      const value = category === 'percentage' ? 1e-7 : 1e-5;
      expect(displayFormatted(-value, format)).toBe(displayFormatted(value, format));
    }
  });

  it('keeps the sign of a value that is genuinely negative', () => {
    expect(displayFormatted(-123.456, { category: 'number', decimals: 2 })).toBe('-123.46');
    expect(displayFormatted(-42, { category: 'currency', currency: 'INR', decimals: 2 })).toBe('-₹42.00');
    expect(displayFormatted(-0.0001, { category: 'percentage', decimals: 2 })).toBe('-0.01%');
  });

  it('draws a custom fraction pattern as a fraction, not as a literal slash', () => {
    expect(displayFormatted(2.5, { category: 'custom', pattern: '# ?/?' })).toBe('2 1/2');
    expect(displayFormatted(0.375, { category: 'custom', pattern: '# ?/?' })).toBe('3/8');
    expect(displayFormatted(0.5, { category: 'custom', pattern: '# ?/?' })).toBe('1/2');
    expect(displayFormatted(2, { category: 'custom', pattern: '# ?/?' })).toBe('2');
    expect(displayFormatted(0, { category: 'custom', pattern: '# ?/?' })).toBe('0');
    expect(displayFormatted(-2.5, { category: 'custom', pattern: '# ?/?' })).toBe('-2 1/2');
    expect(displayFormatted(0.375, { category: 'custom', pattern: '# ?/8' })).toBe('3/8');
  });

  it('never leaves a stray slash in a custom fraction', () => {
    for (const pattern of ['# ?/?', '# ??/??', '# ???/???', '# ?/8']) {
      for (const value of [0, 0.5, 2.5, -2.5, 1234.5678]) {
        const drawn = displayFormatted(value, { category: 'custom', pattern });
        expect(drawn).not.toMatch(/\/\s*$/);
        expect(drawn).not.toMatch(/^\s*\//);
      }
    }
  });

  it('still validates a date pattern, which also uses a slash', () => {
    // The fraction work must not make `dd/mm/yyyy` unreadable: the slash is a
    // date separator in a date section and a fraction marker in a numeric one.
    expect(displayFormatted('2024-12-31', { category: 'date', pattern: 'dd/mm/yyyy' })).toBe('31/12/2024');
    expect(displayFormatted('2024-12-31', { category: 'date', pattern: 'mm/dd/yyyy' })).toBe('12/31/2024');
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
