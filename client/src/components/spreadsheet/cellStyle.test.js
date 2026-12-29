import { describe, expect, it } from 'vitest';
import {
  BORDER_COMMANDS,
  BORDER_PALETTE,
  BORDER_SIDES,
  BORDER_STYLES,
  BORDER_WIDTHS,
  FILL_PRESETS,
  FONT_FAMILIES,
  INDENT_MAX,
  FONT_SIZES,
  PALETTE,
  RESET_BORDERS_PATCH,
  RESET_STYLE_PATCH,
  STYLE_KEYS,
  allCellsHave,
  allCellsHaveBorder,
  borderSidesForCell,
  buildBorderUpdates,
  buildFormattingUpdates,
  canOverflow,
  indentSteps,
  buildPasteFormattingUpdates,
  isEmptyStyle,
  mergeBorders,
  mergeStyle,
  previewBorder,
  replaceStylePatch,
  selectionBorders,
  selectionStyle,
  selectionStyleMatrix,
  styleToCss,
  toggleStylePatch,
} from './cellStyle.js';

/** A 3x3 worksheet fixture with no formatting on any cell. */
function fixture(styles = {}) {
  const rows = [0, 1, 2].map((index) => ({
    id: `row-${index}`,
    rowIndex: index,
    formatting: {},
  }));
  for (const [key, style] of Object.entries(styles)) {
    const [rowIndex, column] = key.split('/');
    rows[Number(rowIndex)].formatting[column] = style;
  }
  return { rows, columns: ['A', 'B', 'C'] };
}

/** A selection covering the whole fixture. */
const FULL = { startRow: 0, startColumn: 0, endRow: 2, endColumn: 2 };

/**
 * Formatting is presentation, but it is still data that must survive a reload,
 * so the pure helpers that turn a selection into a patch are tested directly.
 */
describe('cell formatting helpers', () => {
  it('keeps the vocabulary closed and aligned with the ribbon', () => {
    expect([...STYLE_KEYS].sort()).toEqual([
      'bold', 'borders', 'fillColor', 'fontColor', 'fontFamily', 'fontSize', 'horizontalAlign', 'indent',
      'italic', 'numberFormat', 'strike', 'underline', 'verticalAlign', 'wrap',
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

  it('maps horizontal and vertical alignment onto independent CSS properties', () => {
    for (const [value, expected] of [['left', 'left'], ['center', 'center'], ['right', 'right'], ['justify', 'justify']]) {
      expect(styleToCss({ horizontalAlign: value }).textAlign).toBe(expected);
    }
    for (const [value, expected] of [['top', 'top'], ['middle', 'middle'], ['bottom', 'bottom']]) {
      expect(styleToCss({ verticalAlign: value }).verticalAlign).toBe(expected);
    }
    // The two axes never interfere: a cell can be centred across and pinned down.
    const both = styleToCss({ horizontalAlign: 'right', verticalAlign: 'bottom' });
    expect(both.textAlign).toBe('right');
    expect(both.verticalAlign).toBe('bottom');
  });

  it('wraps text so the row can grow, and clips by default', () => {
    const wrapped = styleToCss({ wrap: 'wrap' });
    expect(wrapped.whiteSpace).toBe('pre-wrap');
    expect(wrapped.overflow).toBe('visible');
    // `clip` is the default: nothing is added, so the base cell rule clips.
    expect(styleToCss({ wrap: 'clip' })).toBeUndefined();
  });

  it('only spills text where the neighbour is empty', () => {
    const style = { wrap: 'overflow' };
    // With an empty neighbour the text is allowed to spill.
    const spilling = styleToCss(style, { allowOverflow: true });
    expect(spilling.whiteSpace).toBe('nowrap');
    expect(spilling.overflow).toBe('visible');
    // Without one it falls back to clipping rather than covering other data.
    expect(styleToCss(style, { allowOverflow: false })).toBeUndefined();
    expect(styleToCss(style)).toBeUndefined();
  });

  it('indents with padding so every wrapped line moves, not just the first', () => {
    expect(styleToCss({ indent: 1 }).paddingLeft).toBe('16px');
    expect(styleToCss({ indent: 4 }).paddingLeft).toBe('40px');
    // Zero indentation is the default and stores nothing.
    expect(styleToCss({ indent: 0 })).toBeUndefined();
    expect(styleToCss({ indent: 99 })).toBeUndefined();
  });

  it('reports whether a value may spill into the cell on its right', () => {
    const columns = ['A', 'B', 'C'];
    const populated = { rowData: { A: 'x', B: 'y', C: '' }, formulas: {} };
    expect(canOverflow(populated, 'A', columns)).toBe(false);
    expect(canOverflow(populated, 'C', columns)).toBe(true);
    const empty = { rowData: { A: 'x', B: '', C: '' }, formulas: {} };
    expect(canOverflow(empty, 'A', columns)).toBe(true);
    // A formula counts as data: spilling over it would hide a calculation.
    const formulaNeighbour = { rowData: { A: 'x', B: null, C: '' }, formulas: { B: '=SUM(A1:A2)' } };
    expect(canOverflow(formulaNeighbour, 'A', columns)).toBe(false);
    expect(canOverflow({ rowData: {}, formulas: {} }, 'Z', columns)).toBe(false);
  });

  it('reads the indent stored on a style', () => {
    expect(indentSteps(undefined)).toBe(0);
    expect(indentSteps({ indent: 0 })).toBe(0);
    expect(indentSteps({ indent: 3 })).toBe(3);
    expect(indentSteps({ indent: 99 })).toBe(INDENT_MAX);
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

  describe('borders', () => {
    it('keeps the border vocabulary closed and aligned with the server', () => {
      expect([...BORDER_SIDES]).toEqual(['top', 'bottom', 'left', 'right']);
      expect([...BORDER_STYLES]).toEqual(['solid', 'dashed', 'dotted']);
      expect([...BORDER_WIDTHS]).toEqual([1, 2, 3]);
      for (const entry of BORDER_PALETTE) {
        expect(entry.value).toMatch(/^#[0-9a-f]{6}$/);
      }
    });

    it('offers a fill ramp that is wider than the old palette', () => {
      expect(PALETTE.length).toBeGreaterThan(12);
      for (const entry of PALETTE) {
        expect(entry.value).toMatch(/^#[0-9a-f]{6}$/);
        expect(entry.label).toBeTruthy();
      }
      expect(FILL_PRESETS.map((entry) => entry.id)).toEqual([
        'home.appearance.preset.none',
        'home.appearance.preset.violet',
        'home.appearance.preset.lavender',
        'home.appearance.preset.gold',
        'home.appearance.preset.mint',
        'home.appearance.preset.rose',
      ]);
      expect(FILL_PRESETS[0].colour).toBeNull();
    });

    it('maps a border side onto the matching CSS edge', () => {
      const css = styleToCss({ borders: { top: { style: 'solid', width: 2, color: '#e8b64c' } } });
      expect(css.borderTop).toBe('2px solid #e8b64c');
    });

    it('renders every edge a cell carries', () => {
      const css = styleToCss({
        borders: {
          top: { style: 'solid', width: 1, color: '#000000' },
          bottom: { style: 'dotted', width: 3, color: '#ffffff' },
          left: { style: 'dashed', width: 2, color: '#3ddc97' },
          right: { style: 'solid', width: 1, color: '#ff7a7a' },
        },
      });
      expect(css.borderTop).toBe('1px solid #000000');
      expect(css.borderBottom).toBe('3px dotted #ffffff');
      expect(css.borderLeft).toBe('2px dashed #3ddc97');
      expect(css.borderRight).toBe('1px solid #ff7a7a');
    });

    it('does not draw an edge whose style is not supported', () => {
      expect(styleToCss({ borders: { top: { style: 'wavy', color: '#000000' } } })).toBeUndefined();
    });

    it('falls back to a thin line and the slate colour for a partial edge', () => {
      const css = styleToCss({ borders: { top: { style: 'solid' } } });
      expect(css.borderTop).toBe('1px solid #9a93a6');
    });

    it('keeps a fill and a border together on the same cell', () => {
      const css = styleToCss({
        fillColor: '#efe4ff',
        fontColor: '#1f6feb',
        borders: { left: { style: 'solid', width: 2, color: '#7a4cff' } },
      });
      expect(css.backgroundColor).toBe('#efe4ff');
      expect(css.color).toBe('#1f6feb');
      expect(css.borderLeft).toBe('2px solid #7a4cff');
    });

    it('merges one side without disturbing the other three', () => {
      const merged = mergeBorders(
        { top: { style: 'solid', color: '#1f6feb', width: 1 }, bottom: { style: 'solid', color: '#1f6feb', width: 1 } },
        { top: { color: '#ff7a7a' } },
      );
      expect(merged).toEqual({
        top: { style: 'solid', color: '#ff7a7a', width: 1 },
        bottom: { style: 'solid', color: '#1f6feb', width: 1 },
      });
    });

    it('does not mutate the stored border map it was given', () => {
      const existing = { top: { style: 'solid', color: '#1f6feb', width: 1 } };
      mergeBorders(existing, { top: { color: '#ff7a7a' } });
      expect(existing.top.color).toBe('#1f6feb');
    });

    it('merges a border patch into a full style without dropping properties', () => {
      const merged = mergeStyle(
        { bold: true, borders: { top: { style: 'solid', color: '#1f6feb', width: 1 } } },
        { borders: { top: { color: '#ff7a7a' } } },
      );
      expect(merged.bold).toBe(true);
      expect(merged.borders.top.color).toBe('#ff7a7a');
    });

    it('removes a side with null and drops an empty border map', () => {
      const merged = mergeStyle({ borders: { top: { style: 'solid' } } }, { borders: { top: null } });
      expect(merged).toEqual({});
    });

    it('expands a replace patch into an explicit entry per side', () => {
      const patch = replaceStylePatch({ bold: true, borders: { top: { style: 'solid' } } });
      expect(patch.bold).toBe(true);
      expect(patch.borders).toEqual({
        top: { style: 'solid' },
        bottom: null,
        left: null,
        right: null,
      });
    });

    it('replaces borders exactly on paste, clearing the sides the source lacks', () => {
      const { rows, columns } = fixture();
      const updates = buildPasteFormattingUpdates(FULL, [[{ bold: true }]], rows, columns);
      expect(updates[0].style.borders).toEqual({ top: null, bottom: null, left: null, right: null });
    });

    it('keeps the sides a pasted cell carries', () => {
      const { rows, columns } = fixture();
      const borders = { top: { style: 'solid', color: '#000000', width: 1 } };
      const updates = buildPasteFormattingUpdates(FULL, [[{ borders }]], rows, columns);
      expect(updates[0].style.borders).toEqual({ ...borders, bottom: null, left: null, right: null });
    });

    it('draws all four edges on every cell of a range', () => {
      const { rows, columns } = fixture();
      const updates = buildBorderUpdates(FULL, rows, columns, 'all', { style: 'solid', width: 1, color: '#000000' });
      expect(updates).toHaveLength(9);
      for (const update of updates) {
        expect(Object.keys(update.style.borders).sort()).toEqual(['bottom', 'left', 'right', 'top']);
      }
    });

    it('draws only the outer rectangle for an outside border', () => {
      const { rows, columns } = fixture();
      const updates = buildBorderUpdates(FULL, rows, columns, 'outside', { style: 'solid' });
      const corner = updates.find((update) => update.column === 'A' && update.rowIndex === 0);
      expect(Object.keys(corner.style.borders).sort()).toEqual(['left', 'top']);
      const middle = updates.find((update) => update.column === 'B' && update.rowIndex === 1);
      expect(middle).toBeUndefined();
      const bottomRight = updates.find((update) => update.column === 'C' && update.rowIndex === 2);
      expect(Object.keys(bottomRight.style.borders).sort()).toEqual(['bottom', 'right']);
    });

    it('draws only the interior edges for an inside border', () => {
      const { rows, columns } = fixture();
      const updates = buildBorderUpdates(FULL, rows, columns, 'inside', { style: 'solid' });
      const topLeft = updates.find((update) => update.column === 'A' && update.rowIndex === 0);
      expect(Object.keys(topLeft.style.borders).sort()).toEqual(['bottom', 'right']);
      const bottomRight = updates.find((update) => update.column === 'C' && update.rowIndex === 2);
      expect(bottomRight).toBeUndefined();
    });

    it('draws a single edge command only on that edge of the range', () => {
      const { rows, columns } = fixture();
      const updates = buildBorderUpdates(FULL, rows, columns, 'top', { style: 'solid' });
      expect(updates).toHaveLength(3);
      for (const update of updates) expect(Object.keys(update.style.borders)).toEqual(['top']);
    });

    it('clears every edge with a null kind', () => {
      const { rows, columns } = fixture();
      const updates = buildBorderUpdates(FULL, rows, columns, null);
      expect(updates).toHaveLength(9);
      for (const update of updates) {
        expect(update.style.borders).toEqual({ top: null, bottom: null, left: null, right: null });
      }
    });

    it('builds one update per cell of a single-cell selection', () => {
      const { rows, columns } = fixture();
      const single = { startRow: 1, startColumn: 1, endRow: 1, endColumn: 1 };
      const updates = buildBorderUpdates(single, rows, columns, 'outside', { style: 'solid' });
      expect(updates).toHaveLength(1);
      expect(Object.keys(updates[0].style.borders).sort()).toEqual(['bottom', 'left', 'right', 'top']);
    });

    it('builds nothing for a missing selection or an unknown kind', () => {
      const { rows, columns } = fixture();
      expect(buildBorderUpdates(null, rows, columns, 'all', {})).toEqual([]);
      expect(buildBorderUpdates(FULL, rows, columns, 'diagonal', {})).toEqual([]);
    });

    it('reports which sides a cell of a range should carry', () => {
      const position = { firstRow: true, lastRow: false, firstColumn: true, lastColumn: false };
      expect(borderSidesForCell('outside', position).sort()).toEqual(['left', 'top']);
      expect(borderSidesForCell('inside', position).sort()).toEqual(['bottom', 'right']);
      expect(borderSidesForCell('all', position).sort()).toEqual(['bottom', 'left', 'right', 'top']);
      expect(borderSidesForCell('top', position)).toEqual(['top']);
      expect(borderSidesForCell('bottom', position)).toEqual([]);
      expect(borderSidesForCell(null, position)).toEqual([]);
    });

    it('lists the eight border commands including No Borders', () => {
      expect(BORDER_COMMANDS.map((entry) => entry.id)).toEqual([
        'home.borders.all',
        'home.borders.outside',
        'home.borders.inside',
        'home.borders.top',
        'home.borders.bottom',
        'home.borders.left',
        'home.borders.right',
        'home.borders.none',
      ]);
      expect(BORDER_COMMANDS.find((entry) => entry.id === 'home.borders.none').clears).toBe(true);
    });

    it('clears every edge with the reset patch', () => {
      expect(RESET_BORDERS_PATCH.borders).toEqual({ top: null, bottom: null, left: null, right: null });
    });

    it('reads the active cell border map', () => {
      const borders = { top: { style: 'solid', color: '#000000', width: 1 } };
      const { rows, columns } = fixture({ '1/B': { bold: true, borders } });
      const selection = { startRow: 1, startColumn: 1, endRow: 1, endColumn: 1 };
      expect(selectionBorders(selection, rows, columns)).toEqual(borders);
    });

    it('summarises a mixed border as the most common edge', () => {
      expect(previewBorder({
        top: { style: 'solid', color: '#000000', width: 1 },
        bottom: { style: 'solid', color: '#000000', width: 1 },
        left: { style: 'dotted', color: '#ffffff', width: 3 },
      })).toEqual({ style: 'solid', width: 1, color: '#000000' });
    });

    it('reports no border when the cell carries none', () => {
      expect(previewBorder({})).toBeNull();
      expect(previewBorder({ top: { style: 'wavy' } })).toBeNull();
      expect(previewBorder(null)).toBeNull();
    });

    it('reports whether every cell in a selection shares a border property', () => {
      const solid = { style: 'solid', color: '#000000', width: 1 };
      const { rows, columns } = fixture({ '0/A': { borders: { top: solid } }, '0/B': { borders: { top: solid } } });
      expect(allCellsHaveBorder(FULL, rows, columns, 'top', 'style')).toBe(false);
      expect(allCellsHaveBorder(
        { startRow: 0, startColumn: 0, endRow: 0, endColumn: 1 },
        rows, columns, 'top', 'style',
      )).toBe(true);
      expect(allCellsHaveBorder(
        { startRow: 0, startColumn: 0, endRow: 0, endColumn: 1 },
        rows, columns, 'left', 'style',
      )).toBe(false);
    });
  });
});
