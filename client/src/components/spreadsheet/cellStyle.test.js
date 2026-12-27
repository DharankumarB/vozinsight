import { describe, expect, it } from 'vitest';
import {
  FONT_FAMILIES,
  FONT_SIZES,
  PALETTE,
  RESET_STYLE_PATCH,
  STYLE_KEYS,
  allCellsHave,
  buildFormattingUpdates,
  buildPasteFormattingUpdates,
  isEmptyStyle,
  mergeStyle,
  replaceStylePatch,
  selectionStyle,
  selectionStyleMatrix,
  styleToCss,
  toggleStylePatch,
} from './cellStyle.js';

/**
 * Formatting is presentation, but it is still data that must survive a reload,
 * so the pure helpers that turn a selection into a patch are tested directly.
 */
describe('cell formatting helpers', () => {
  it('keeps the vocabulary closed and aligned with the ribbon', () => {
    expect([...STYLE_KEYS].sort()).toEqual([
      'bold', 'fillColor', 'fontColor', 'fontFamily', 'fontSize', 'italic', 'strike', 'underline',
    ]);
    expect(FONT_FAMILIES.map((entry) => entry.value)).toEqual(['inter', 'calibri', 'arial', 'consolas']);
    expect(FONT_SIZES).toEqual([8, 9, 10, 11, 12, 14, 16, 18, 24]);
    for (const entry of PALETTE) {
      expect(entry.value).toMatch(/^#[0-9a-f]{6}$/);
      expect(entry.label).toBeTruthy();
    }
  });

  it('maps every style property to CSS', () => {
    expect(styleToCss(undefined)).toBeUndefined();
    expect(styleToCss({})).toBeUndefined();

    const css = styleToCss({
      fontFamily: 'consolas',
      fontSize: 14,
      bold: true,
      italic: true,
      underline: true,
      strike: true,
      fontColor: '#1f6feb',
      fillColor: '#123456',
    });
    expect(css.fontFamily).toContain('Consolas');
    expect(css.fontSize).toBe('14px');
    expect(css.fontWeight).toBe(700);
    expect(css.fontStyle).toBe('italic');
    expect(css.textDecoration).toBe('underline line-through');
    expect(css.color).toBe('#1f6feb');
    expect(css.backgroundColor).toBe('#123456');
  });

  it('combines underline and strikethrough into one decoration', () => {
    expect(styleToCss({ underline: true }).textDecoration).toBe('underline');
    expect(styleToCss({ strike: true }).textDecoration).toBe('line-through');
    expect(styleToCss({ underline: true, strike: true }).textDecoration).toBe('underline line-through');
  });

  it('ignores an unknown font family rather than writing an invalid stack', () => {
    expect(styleToCss({ fontFamily: 'comic-sans' })).toBeUndefined();
  });

  it('merges a patch without dropping properties the patch does not mention', () => {
    const existing = { bold: true, fontSize: 12 };
    expect(mergeStyle(existing, { fillColor: '#abcdef' })).toEqual({
      bold: true, fontSize: 12, fillColor: '#abcdef',
    });
    // The input is never mutated.
    expect(existing).toEqual({ bold: true, fontSize: 12 });
  });

  it('treats false and null as "remove this property"', () => {
    expect(mergeStyle({ bold: true, italic: true }, { bold: false, fontColor: null }))
      .toEqual({ italic: true });
  });

  it('ignores properties outside the vocabulary', () => {
    expect(mergeStyle({ bold: true }, { borderWidth: 2 })).toEqual({ bold: true });
  });

  it('recognises an empty style', () => {
    expect(isEmptyStyle({})).toBe(true);
    expect(isEmptyStyle(null)).toBe(true);
    expect(isEmptyStyle(undefined)).toBe(true);
    expect(isEmptyStyle({ bold: true })).toBe(false);
  });

  it('flips a boolean property', () => {
    expect(toggleStylePatch({ bold: true }, 'bold')).toEqual({ bold: false });
    expect(toggleStylePatch({}, 'bold')).toEqual({ bold: true });
    expect(toggleStylePatch(null, 'italic')).toEqual({ italic: true });
  });

  it('builds a replace patch that clears properties the source does not carry', () => {
    const patch = replaceStylePatch({ bold: true });
    expect(patch.bold).toBe(true);
    expect(patch.fillColor).toBeNull();
    expect(patch.fontSize).toBeNull();
    expect(patch.fontFamily).toBeNull();
  });

  it('clears every property with the reset patch', () => {
    expect(mergeStyle({
      bold: true, italic: true, underline: true, strike: true,
      fontFamily: 'arial', fontSize: 16, fontColor: '#ffffff', fillColor: '#000000',
    }, RESET_STYLE_PATCH)).toEqual({});
  });

  const rows = [
    { id: 'row-1', rowIndex: 0, rowData: { City: 'Chennai', Premium: 1000 }, formatting: { Premium: { bold: true } } },
    { id: 'row-2', rowIndex: 1, rowData: { City: 'Delhi', Premium: 2000 }, formatting: {} },
  ];
  const columns = ['City', 'Premium'];
  const single = { startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 };
  const range = { startRow: 0, startColumn: 0, endRow: 1, endColumn: 1 };

  it('builds one update per cell for a single-cell selection', () => {
    const updates = buildFormattingUpdates(single, rows, columns, { bold: true });
    expect(updates).toEqual([{ rowId: 'row-1', rowIndex: 0, column: 'City', columnIndex: 0, style: { bold: true } }]);
  });

  it('builds one update per cell for a range', () => {
    const updates = buildFormattingUpdates(range, rows, columns, { fillColor: '#abcdef' });
    expect(updates).toHaveLength(4);
    expect(updates.map((update) => `${update.rowId}:${update.column}`)).toEqual([
      'row-1:City', 'row-1:Premium', 'row-2:City', 'row-2:Premium',
    ]);
  });

  it('builds nothing for an empty patch or a missing selection', () => {
    expect(buildFormattingUpdates(single, rows, columns, {})).toEqual([]);
    expect(buildFormattingUpdates(null, rows, columns, { bold: true })).toEqual([]);
  });

  it('reports whether every cell in a selection already has a property', () => {
    // Premium on row 1 is bold; City is not.
    expect(allCellsHave({ startRow: 0, startColumn: 1, endRow: 0, endColumn: 1 }, rows, columns, 'bold')).toBe(true);
    expect(allCellsHave({ startRow: 0, startColumn: 0, endRow: 0, endColumn: 1 }, rows, columns, 'bold')).toBe(false);
    expect(allCellsHave(range, rows, columns, 'bold')).toBe(false);
  });

  it('reads the style of the active cell', () => {
    expect(selectionStyle({ startRow: 0, startColumn: 1, endRow: 0, endColumn: 1 }, rows, columns))
      .toEqual({ bold: true });
    expect(selectionStyle({ startRow: 1, startColumn: 1, endRow: 1, endColumn: 1 }, rows, columns))
      .toEqual({});
    expect(selectionStyle(null, rows, columns)).toEqual({});
  });

  it('captures the formatting of a whole selection as a matrix', () => {
    const matrix = selectionStyleMatrix(range, rows, columns);
    expect(matrix).toEqual([
      [{}, { bold: true }],
      [{}, {}],
    ]);
  });

  it('pastes formatting by offset, replacing the destination style', () => {
    // A 1x1 copy pasted into a 1x1 selection.
    const source = [[{ bold: true }]];
    const updates = buildPasteFormattingUpdates(
      { startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 },
      source,
      rows,
      columns,
    );
    expect(updates).toHaveLength(1);
    expect(updates[0].rowId).toBe('row-1');
    expect(updates[0].column).toBe('City');
    // A replace patch, not a merge: every other property is explicitly cleared.
    expect(updates[0].style.bold).toBe(true);
    expect(updates[0].style.fillColor).toBeNull();
    expect(updates[0].style.fontSize).toBeNull();
  });

  it('clears the destination formatting when the copied cell has none', () => {
    const updates = buildPasteFormattingUpdates(
      { startRow: 0, startColumn: 1, endRow: 0, endColumn: 1 },
      [[{}]],
      rows,
      columns,
    );
    expect(updates[0].column).toBe('Premium');
    expect(mergeStyle({ bold: true, fontSize: 12 }, updates[0].style)).toEqual({});
  });

  it('builds nothing for an empty source matrix', () => {
    expect(buildPasteFormattingUpdates(range, [], rows, columns)).toEqual([]);
    expect(buildPasteFormattingUpdates(null, [[{ bold: true }]], rows, columns)).toEqual([]);
  });
});
