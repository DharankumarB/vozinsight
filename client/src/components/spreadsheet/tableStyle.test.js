/**
 * Table presentation in the grid.
 *
 * The properties these tests protect are the ones that would be invisible if they
 * broke: a table must never override the user's own formatting, and banding must be
 * computed from the offset within the table rather than from the absolute row
 * index, or a table that starts partway down a sheet would alternate the wrong way.
 */
import { describe, expect, it } from 'vitest';

import {
  combinedCellCss,
  tableCoversCell,
  tableCssForCell,
  tableForCell,
  tableMarkers,
} from './tableStyle.js';

const COLUMNS = ['City', 'Premium', 'Status', 'Joined'];

function table(overrides = {}) {
  return {
    id: 't1',
    name: 'Sales',
    startRow: 5,
    endRow: 20,
    startColumn: 'City',
    endColumn: 'Status',
    hasHeaders: true,
    style: 'medium2',
    showRowStripes: true,
    ...overrides,
  };
}

describe('which cell a table covers', () => {
  it('covers cells inside the rectangle by position, not by name', () => {
    expect(tableCoversCell(table(), 'City', 5, COLUMNS)).toBe(true);
    expect(tableCoversCell(table(), 'Premium', 12, COLUMNS)).toBe(true);
    expect(tableCoversCell(table(), 'Status', 20, COLUMNS)).toBe(true);
    // Just outside on each edge.
    expect(tableCoversCell(table(), 'City', 4, COLUMNS)).toBe(false);
    expect(tableCoversCell(table(), 'Status', 21, COLUMNS)).toBe(false);
    expect(tableCoversCell(table(), 'Joined', 10, COLUMNS)).toBe(false);
  });

  it('normalises a reversed range rather than matching nothing', () => {
    const reversed = { ...table(), startRow: 20, endRow: 5 };
    expect(tableCoversCell(reversed, 'City', 12, COLUMNS)).toBe(true);
  });

  it('finds the first table covering a cell', () => {
    const other = { ...table(), id: 't2', startRow: 30, endRow: 40, startColumn: 'Joined', endColumn: 'Joined' };
    expect(tableForCell([table(), other], 'Joined', 35, COLUMNS).id).toBe('t2');
    expect(tableForCell([table(), other], 'City', 35, COLUMNS)).toBe(null);
  });

  it('tolerates no tables at all', () => {
    expect(tableForCell([], 'City', 1, COLUMNS)).toBe(null);
    expect(tableForCell(undefined, 'City', 1, COLUMNS)).toBe(null);
  });
});

describe('the header row', () => {
  it('marks only the first row as a header', () => {
    expect(tableMarkers(table(), 'City', 5, COLUMNS).isTableHeader).toBe(true);
    expect(tableMarkers(table(), 'City', 6, COLUMNS).isTableHeader).toBeUndefined();
  });

  it('marks no header when the table has none', () => {
    expect(tableMarkers(table({ hasHeaders: false }), 'City', 5, COLUMNS).isTableHeader).toBeUndefined();
  });
});

describe('banded rows', () => {
  it('bands from the offset within the table, not the absolute row index', () => {
    // The table starts at row 5, so its first DATA row is 6. Banding must be even
    // relative to the table: row 7 is the first banded row.
    expect(tableMarkers(table(), 'City', 7, COLUMNS).isTableStripe).toBe(true);
    expect(tableMarkers(table(), 'City', 8, COLUMNS).isTableStripe).toBeUndefined();
    expect(tableMarkers(table(), 'City', 9, COLUMNS).isTableStripe).toBe(true);
  });

  it('keeps the alternation correct when the table starts on an odd absolute row', () => {
    // Row 5 is odd and row 6 is even; if the code used the absolute index the
    // banding would be inverted for this table and correct for the other.
    const oddStart = table({ startRow: 7 });
    expect(tableMarkers(oddStart, 'City', 9, COLUMNS).isTableStripe).toBe(true);
    expect(tableMarkers(oddStart, 'City', 10, COLUMNS).isTableStripe).toBeUndefined();
  });

  it('bands no rows when the option is off', () => {
    expect(tableMarkers(table({ showRowStripes: false }), 'City', 7, COLUMNS).isTableStripe).toBeUndefined();
  });

  it('bands columns by position within the table', () => {
    const columnar = table({ showRowStripes: false, showColumnStripes: true, startColumn: 'City', endColumn: 'Status' });
    expect(tableMarkers(columnar, 'City', 10, COLUMNS).isTableStripe).toBeUndefined();
    expect(tableMarkers(columnar, 'Premium', 10, COLUMNS).isTableStripe).toBe(true);
    expect(tableMarkers(columnar, 'Status', 10, COLUMNS).isTableStripe).toBeUndefined();
  });
});

describe('the CSS a table contributes', () => {
  it('gives the header row a fill and a rule', () => {
    const css = tableCssForCell(table(), 'City', 5, COLUMNS);
    expect(css.background).toBeTruthy();
    expect(css.borderBottom).toMatch(/122, 76, 255/);
    expect(css.fontWeight).toBe(600);
  });

  it('gives a banded row a lighter fill than the header', () => {
    const header = tableCssForCell(table(), 'City', 5, COLUMNS).background;
    const band = tableCssForCell(table(), 'City', 7, COLUMNS).background;
    expect(band).toBeTruthy();
    expect(header).not.toBe(band);
    // Both are rgba in the violet family, so the numbers can be compared.
    const alpha = (value) => Number(value.replace(/.*,\s*([\d.]+)\)$/, '$1'));
    expect(alpha(header)).toBeGreaterThan(alpha(band));
  });

  it('contributes nothing to a cell outside the table', () => {
    expect(tableCssForCell(table(), 'Joined', 10, COLUMNS)).toEqual({});
  });

  it('contributes no fill when the preset is "none", but still marks the header', () => {
    // "none" means no banding and no fill. The header is still bold and still has
    // its rule, because that is structure rather than colour — a header the user
    // cannot distinguish from the data is not a header.
    expect(tableCssForCell(table({ style: 'none' }), 'City', 7, COLUMNS)).toEqual({});
    const header = tableCssForCell(table({ style: 'none' }), 'City', 5, COLUMNS);
    expect(header.background).toBeUndefined();
    expect(header.borderBottom).toMatch(/122, 76, 255/);
    expect(header.fontWeight).toBe(600);
  });
});

describe('the layer order', () => {
  it('lets the permanent style win over the table', () => {
    // This is the property that makes a table safe to delete: it never owned the
    // cell's own formatting, so removing it restores exactly what was there.
    const tableCss = tableCssForCell(table(), 'City', 7, COLUMNS);
    const combined = combinedCellCss(tableCss, { background: '#1f8a4c' }, null);
    expect(combined.background).toBe('#1f8a4c');
  });

  it('keeps table properties the cell does not set', () => {
    const tableCss = tableCssForCell(table(), 'City', 5, COLUMNS);
    const combined = combinedCellCss(tableCss, { color: '#ffffff' }, null);
    expect(combined.color).toBe('#ffffff');
    expect(combined.background).toBeTruthy();
    expect(combined.borderBottom).toBeTruthy();
  });

  it('applies the table alone when the cell has no formatting', () => {
    const tableCss = tableCssForCell(table(), 'City', 5, COLUMNS);
    expect(combinedCellCss(tableCss, null, null).background).toBeTruthy();
  });

  it('applies no table when there is none', () => {
    expect(combinedCellCss(null, { background: '#1f8a4c' }, null)).toEqual({ background: '#1f8a4c' });
  });

  it('lets a conditional rule win over the permanent style', () => {
    // A highlight that lost to an existing fill would be invisible exactly when it
    // matters most: on a cell the user has already coloured.
    const combined = combinedCellCss(null, { background: '#1f8a4c' }, { background: '#ff0000' });
    expect(combined.background).toBe('#ff0000');
  });

  it('preserves permanent properties a conditional rule does not set', () => {
    const combined = combinedCellCss(
      null,
      { background: '#1f8a4c', color: '#ffffff' },
      { background: '#ff0000' },
    );
    expect(combined.background).toBe('#ff0000');
    expect(combined.color).toBe('#ffffff');
  });

  it('orders all three layers table -> permanent -> conditional', () => {
    const tableCss = { background: 'rgba(122,76,255,0.18)', fontWeight: 600 };
    const combined = combinedCellCss(tableCss, { background: '#1f8a4c' }, { background: '#ff0000' });
    expect(combined.background).toBe('#ff0000');
    // The table still contributes what nobody above it set.
    expect(combined.fontWeight).toBe(600);
  });

  it('tolerates every layer being absent', () => {
    expect(combinedCellCss(null, null, null)).toEqual({});
  });
});
