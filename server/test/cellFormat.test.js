import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALLOWED_FONT_FAMILIES,
  BORDER_SIDES,
  BORDER_STYLES,
  BORDER_WIDTHS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  STYLE_KEYS,
  StyleError,
  applyStylePatch,
  isEmptyStyle,
  parseCellStyle,
  sanitizeStoredStyle,
  styleToXlsx,
} from '../src/services/cellFormat.js';

/**
 * Formatting is presentation, but it is still untrusted input: every property is
 * validated here so a client can never believe a style was applied when it was
 * silently dropped, and so an arbitrary string can never reach a renderer or an
 * XLSX file.
 */
describe('cell formatting', () => {
  it('accepts every property this phase supports', () => {
    const parsed = parseCellStyle({
      fontFamily: 'consolas',
      fontSize: 14,
      bold: true,
      italic: true,
      underline: true,
      strike: true,
      fontColor: '#1f6feb',
      fillColor: '#123456',
      borders: { top: { style: 'solid', color: '#1f6feb', width: 1 } },
    });
    assert.deepEqual(parsed.set, {
      fontFamily: 'consolas',
      fontSize: 14,
      bold: true,
      italic: true,
      underline: true,
      strike: true,
      fontColor: '#1f6feb',
      fillColor: '#123456',
      borders: { top: { style: 'solid', color: '#1f6feb', width: 1 } },
    });
    assert.deepEqual(parsed.remove, []);
  });

  it('lowercases colours so a stored value is always canonical', () => {
    const parsed = parseCellStyle({ fontColor: '#1F6FEB' });
    assert.equal(parsed.set.fontColor, '#1f6feb');
  });

  it('treats false and null as removal, not as a stored value', () => {
    const parsed = parseCellStyle({ bold: false, italic: null, fontColor: null });
    assert.deepEqual(parsed.set, {});
    assert.deepEqual(parsed.remove.sort(), ['bold', 'fontColor', 'italic']);
  });

  it('accepts an empty style, which clears a cell', () => {
    const parsed = parseCellStyle({});
    assert.deepEqual(parsed.set, {});
    assert.deepEqual(parsed.remove, []);
    assert.deepEqual(parseCellStyle(null), { set: {}, remove: [] });
  });

  it('rejects an unknown property instead of ignoring it', () => {
    assert.throws(() => parseCellStyle({ borderWidth: 2 }), /Unsupported style property "borderWidth"/);
    assert.throws(() => parseCellStyle({ font_size: 14 }), /Unsupported style property "font_size"/);
  });

  it('rejects a font family the ribbon does not offer', () => {
    assert.throws(() => parseCellStyle({ fontFamily: 'comic-sans' }), StyleError);
    assert.throws(() => parseCellStyle({ fontFamily: '' }), StyleError);
    assert.throws(() => parseCellStyle({ fontFamily: 42 }), StyleError);
    for (const family of ALLOWED_FONT_FAMILIES) {
      assert.equal(parseCellStyle({ fontFamily: family }).set.fontFamily, family);
    }
  });

  it('rejects an out-of-range or fractional font size', () => {
    assert.throws(() => parseCellStyle({ fontSize: FONT_SIZE_MIN - 1 }), /Font size must be/);
    assert.throws(() => parseCellStyle({ fontSize: FONT_SIZE_MAX + 1 }), /Font size must be/);
    assert.throws(() => parseCellStyle({ fontSize: 12.5 }), /Font size must be/);
    assert.throws(() => parseCellStyle({ fontSize: 'big' }), /Font size must be/);
    assert.equal(parseCellStyle({ fontSize: FONT_SIZE_MIN }).set.fontSize, FONT_SIZE_MIN);
    assert.equal(parseCellStyle({ fontSize: FONT_SIZE_MAX }).set.fontSize, FONT_SIZE_MAX);
  });

  it('rejects a malformed colour', () => {
    for (const bad of ['red', '#fff', '#12345', '#1234567', 'rgb(1,2,3)', '#gggggg', '']) {
      assert.throws(() => parseCellStyle({ fontColor: bad }), StyleError, `should reject ${JSON.stringify(bad)}`);
      assert.throws(() => parseCellStyle({ fillColor: bad }), StyleError, `should reject ${JSON.stringify(bad)}`);
    }
  });

  it('rejects a non-boolean toggle', () => {
    for (const key of ['bold', 'italic', 'underline', 'strike']) {
      assert.throws(() => parseCellStyle({ [key]: 'yes' }), StyleError, `${key} must reject a string`);
      assert.throws(() => parseCellStyle({ [key]: 1 }), StyleError, `${key} must reject a number`);
    }
  });

  it('rejects a style that is not an object', () => {
    assert.throws(() => parseCellStyle('bold'), StyleError);
    assert.throws(() => parseCellStyle([]), StyleError);
    assert.throws(() => parseCellStyle(42), StyleError);
  });

  it('folds a patch into an existing style without dropping other properties', () => {
    const existing = { bold: true, fontFamily: 'arial', fontSize: 12 };
    const merged = applyStylePatch(existing, parseCellStyle({ fillColor: '#123456' }));
    assert.deepEqual(merged, { bold: true, fontFamily: 'arial', fontSize: 12, fillColor: '#123456' });
    // The original object is never mutated.
    assert.deepEqual(existing, { bold: true, fontFamily: 'arial', fontSize: 12 });
  });

  it('removes a property when it is set back to its default', () => {
    const merged = applyStylePatch({ bold: true, italic: true }, parseCellStyle({ bold: false }));
    assert.deepEqual(merged, { italic: true });
  });

  it('recognises an empty style', () => {
    assert.equal(isEmptyStyle({}), true);
    assert.equal(isEmptyStyle(null), true);
    assert.equal(isEmptyStyle(undefined), true);
    assert.equal(isEmptyStyle({ bold: true }), false);
  });

  it('drops stored values that are no longer valid rather than passing them on', () => {
    assert.deepEqual(sanitizeStoredStyle({ bold: true, borderWidth: 4 }), { bold: true });
    assert.deepEqual(sanitizeStoredStyle({ fontSize: 999 }), {});
    assert.deepEqual(sanitizeStoredStyle(null), {});
  });

  it('maps a style to the ExcelJS cell style it can actually express', () => {
    assert.deepEqual(styleToXlsx({}), {});
    assert.deepEqual(styleToXlsx(null), {});

    const mapped = styleToXlsx({
      bold: true,
      italic: true,
      underline: true,
      strike: true,
      fontFamily: 'consolas',
      fontSize: 14,
      fontColor: '#1f6feb',
      fillColor: '#123456',
    });
    assert.equal(mapped.font.bold, true);
    assert.equal(mapped.font.italic, true);
    assert.equal(mapped.font.underline, true);
    assert.equal(mapped.font.strike, true);
    assert.equal(mapped.font.name, 'Consolas');
    assert.equal(mapped.font.size, 14);
    assert.equal(mapped.font.color.argb, 'FF1F6FEB');
    assert.equal(mapped.fill.pattern, 'solid');
    assert.equal(mapped.fill.fgColor.argb, 'FF123456');
  });

  it('does not claim support for properties ExcelJS would not receive', () => {
    // Alignment and number formats are out of scope for this phase.
    const mapped = styleToXlsx({ bold: true });
    assert.deepEqual(Object.keys(mapped.font).sort(), ['bold']);
    assert.equal(mapped.fill, undefined);
  });

  it('ignores a malformed stored colour instead of writing a broken argb', () => {
    assert.deepEqual(styleToXlsx({ fontColor: 'red' }), {});
  });

  it('keeps the property list closed and documented', () => {
    assert.deepEqual([...STYLE_KEYS].sort(), [
      'bold', 'borders', 'fillColor', 'fontColor', 'fontFamily', 'fontSize', 'italic', 'strike',
      'underline',
    ]);
    assert.deepEqual([...BORDER_SIDES], ['top', 'bottom', 'left', 'right']);
    assert.deepEqual([...BORDER_STYLES], ['solid', 'dashed', 'dotted']);
    assert.deepEqual([...BORDER_WIDTHS], [1, 2, 3]);
  });

  describe('borders', () => {
    it('accepts every side, style and width', () => {
      const parsed = parseCellStyle({
        borders: {
          top: { style: 'solid', color: '#1f6feb', width: 1 },
          bottom: { style: 'dashed', color: '#e8b64c', width: 2 },
          left: { style: 'dotted', color: '#3ddc97', width: 3 },
          right: { style: 'solid', color: '#ff7a7a', width: 2 },
        },
      });
      assert.deepEqual(parsed.set.borders, {
        top: { style: 'solid', color: '#1f6feb', width: 1 },
        bottom: { style: 'dashed', color: '#e8b64c', width: 2 },
        left: { style: 'dotted', color: '#3ddc97', width: 3 },
        right: { style: 'solid', color: '#ff7a7a', width: 2 },
      });
      assert.deepEqual(parsed.remove, []);
    });

    it('lowercases border colours like every other colour', () => {
      const parsed = parseCellStyle({ borders: { top: { color: '#ABCDEF' } } });
      assert.equal(parsed.set.borders.top.color, '#abcdef');
    });

    it('rejects an unknown side instead of ignoring it', () => {
      assert.throws(() => parseCellStyle({ borders: { diagonal: { style: 'solid' } } }), /Unknown border side/);
    });

    it('rejects an unsupported style, width and colour', () => {
      assert.throws(() => parseCellStyle({ borders: { top: { style: 'wavy' } } }), /Border style must be one of/);
      assert.throws(() => parseCellStyle({ borders: { top: { width: 5 } } }), /Border width must be one of/);
      assert.throws(() => parseCellStyle({ borders: { top: { width: 1.5 } } }), /Border width must be one of/);
      assert.throws(() => parseCellStyle({ borders: { top: { color: 'red' } } }), /Border colour must be a six-digit/);
    });

    it('rejects an unknown property inside a side', () => {
      assert.throws(() => parseCellStyle({ borders: { top: { radius: 4 } } }), /Unsupported border property/);
    });

    it('treats null on one side as a removal of that side only', () => {
      const parsed = parseCellStyle({ borders: { top: null, bottom: { style: 'solid' } } });
      assert.deepEqual(parsed.remove, ['borders.top']);
      assert.deepEqual(parsed.set.borders, { bottom: { style: 'solid' } });
    });

    it('treats null on borders as a removal of every side', () => {
      const parsed = parseCellStyle({ borders: null });
      assert.deepEqual(parsed.remove, ['borders']);
      assert.deepEqual(parsed.set, {});
    });

    it('merges one side without disturbing the other three', () => {
      const existing = {
        bold: true,
        borders: {
          top: { style: 'solid', color: '#1f6feb', width: 1 },
          bottom: { style: 'solid', color: '#1f6feb', width: 1 },
        },
      };
      const merged = applyStylePatch(existing, parseCellStyle({ borders: { top: { color: '#ff7a7a' } } }));

      assert.deepEqual(merged.borders, {
        top: { style: 'solid', color: '#ff7a7a', width: 1 },
        bottom: { style: 'solid', color: '#1f6feb', width: 1 },
      });
      assert.equal(merged.bold, true, 'an unrelated property survives');
    });

    it('does not mutate the stored style it was given', () => {
      const existing = { borders: { top: { style: 'solid', color: '#1f6feb', width: 1 } } };
      applyStylePatch(existing, parseCellStyle({ borders: { top: { color: '#ff7a7a' } } }));
      assert.equal(existing.borders.top.color, '#1f6feb');
    });

    it('removes a side without removing the rest of the borders', () => {
      const existing = { borders: { top: { style: 'solid' }, bottom: { style: 'dashed' } } };
      const merged = applyStylePatch(existing, parseCellStyle({ borders: { top: null } }));
      assert.deepEqual(merged.borders, { bottom: { style: 'dashed' } });
    });

    it('drops an empty borders object instead of storing nothing', () => {
      const existing = { borders: { top: { style: 'solid' } } };
      const merged = applyStylePatch(existing, parseCellStyle({ borders: { top: null } }));
      assert.deepEqual(merged, {});
    });

    it('keeps an unreadable stored side from discarding the readable ones', () => {
      const clean = sanitizeStoredStyle({
        borders: {
          top: { style: 'solid', color: '#1f6feb', width: 1 },
          bottom: { style: 'wavy', color: '#e8b64c' },
        },
      });
      assert.deepEqual(clean.borders, { top: { style: 'solid', color: '#1f6feb', width: 1 } });
    });

    it('maps borders onto the ExcelJS border shape', () => {
      const mapped = styleToXlsx({
        borders: {
          top: { style: 'solid', color: '#1f6feb', width: 1 },
          bottom: { style: 'solid', color: '#e8b64c', width: 3 },
          left: { style: 'dashed', color: '#3ddc97', width: 2 },
          right: { style: 'dotted', color: '#ff7a7a', width: 1 },
        },
      });
      assert.deepEqual(mapped.border, {
        top: { style: 'thin', color: { argb: 'FF1F6FEB' } },
        bottom: { style: 'thick', color: { argb: 'FFE8B64C' } },
        left: { style: 'mediumDashed', color: { argb: 'FF3DDC97' } },
        right: { style: 'dotted', color: { argb: 'FFFF7A7A' } },
      });
    });

    it('writes no border for a side that carries no definition', () => {
      const mapped = styleToXlsx({ borders: { top: { style: 'solid' } } });
      assert.deepEqual(Object.keys(mapped.border), ['top']);
      assert.equal(mapped.border.top.color, undefined, 'no colour means no argb');
    });

    it('never writes an unsupported border style into the workbook', () => {
      // A hand-edited document: the stored value is unusable and is dropped.
      const mapped = styleToXlsx({ borders: { top: { style: 'wavy', color: '#1f6feb' } } });
      assert.equal(mapped.border, undefined);
    });

    it('keeps a border that has only a colour by defaulting the style', () => {
      const mapped = styleToXlsx({ borders: { top: { color: '#1f6feb' } } });
      assert.equal(mapped.border.top.style, 'thin');
    });
  });
});
