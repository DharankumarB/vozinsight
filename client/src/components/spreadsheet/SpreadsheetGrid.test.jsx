import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SpreadsheetGrid from './SpreadsheetGrid.jsx';

beforeEach(() => {
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const columns = ['Name', 'Premium'];
const rows = [
  { id: 'row-1', rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 } },
  { id: 'row-2', rowIndex: 1, rowData: { Name: 'Ravi', Premium: 95000 } },
];
const sheet = {
  hiddenRows: [],
  hiddenColumns: [],
  frozenColumns: 0,
  columnWidths: {},
  rowHeights: {},
};

describe('SpreadsheetGrid', () => {
  it('renders real worksheet rows, headers, and row numbers', () => {
    render(<SpreadsheetGrid columns={columns} rows={rows} totalRows={2} sheet={sheet} />);
    const grid = screen.getByRole('grid');
    expect(grid).toBeTruthy();
    expect(within(grid).getByText('A')).toBeTruthy();
    expect(within(grid).getByText('B')).toBeTruthy();
    expect(within(grid).getByText('Name')).toBeTruthy();
    expect(within(grid).getByText('Premium')).toBeTruthy();
    expect(within(grid).getByText('Asha')).toBeTruthy();
    expect(within(grid).getByText('120000')).toBeTruthy();
    expect(within(grid).getByText('Ravi')).toBeTruthy();
  });

  it('commits edited cell values to the backend handler', () => {
    const onCellCommit = vi.fn();
    render(<SpreadsheetGrid columns={columns} rows={rows} totalRows={2} sheet={sheet} onCellCommit={onCellCommit} />);
    fireEvent.doubleClick(within(screen.getByRole('grid')).getByText('Asha'));
    const input = screen.getByLabelText('Edit A1');
    fireEvent.change(input, { target: { value: 'Asha Rao' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCellCommit).toHaveBeenCalledWith([
      expect.objectContaining({ rowId: 'row-1', column: 'Name', value: 'Asha Rao' }),
    ]);
  });

  it('moves the active cell with the keyboard', () => {
    render(<SpreadsheetGrid columns={columns} rows={rows} totalRows={2} sheet={sheet} />);
    const grid = screen.getByRole('grid');
    grid.focus();
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(within(grid).getByText('120000').closest('td').className).toContain('active');
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(within(grid).getByText('95000').closest('td').className).toContain('active');
  });

  it('hides rows and columns from the worksheet layout', () => {
    render(
      <SpreadsheetGrid
        columns={columns}
        rows={rows}
        totalRows={2}
        sheet={{ ...sheet, hiddenRows: [1], hiddenColumns: ['Premium'] }}
      />,
    );
    const grid = screen.getByRole('grid');
    expect(within(grid).getByText('Asha')).toBeTruthy();
    expect(within(grid).queryByText('Ravi')).toBeNull();
    expect(within(grid).queryByText('120000')).toBeNull();
    expect(within(grid).getByText('Name')).toBeTruthy();
  });
});

describe('formula bar and formula cells', () => {
  const formulaRows = [
    { id: 'row-1', rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 }, formulas: { Premium: '=A1*B1' } },
    { id: 'row-2', rowIndex: 1, rowData: { Name: 'Ravi', Premium: 95000 } },
  ];

  it('shows the calculated result of a formula cell, not the raw stored value', () => {
    render(
      <SpreadsheetGrid
        columns={columns}
        rows={formulaRows}
        totalRows={2}
        sheet={sheet}
        formulaValues={{ 'row-1': { Premium: 42 } }}
      />,
    );
    const grid = screen.getByRole('grid');
    expect(within(grid).getByText('42')).toBeTruthy();
    // The raw 120000 must not be presented as the formula result.
    expect(within(grid).queryByText('120000')).toBeNull();
  });

  it('shows the formula itself in the formula bar when a formula cell is selected', () => {
    render(
      <SpreadsheetGrid
        columns={columns}
        rows={formulaRows}
        totalRows={2}
        sheet={sheet}
        formulaValues={{ 'row-1': { Premium: 42 } }}
      />,
    );
    const grid = screen.getByRole('grid');
    // Select B1 (the formula cell).
    fireEvent.mouseDown(within(grid).getByText('42'));
    expect(screen.getByLabelText('Formula bar').value).toBe('=A1*B1');
  });

  it('commits a formula typed into the formula bar', () => {
    const onCellCommit = vi.fn();
    render(
      <SpreadsheetGrid columns={columns} rows={formulaRows} totalRows={2} sheet={sheet} onCellCommit={onCellCommit} />,
    );
    const bar = screen.getByLabelText('Formula bar');
    fireEvent.change(bar, { target: { value: '=B1*2' } });
    fireEvent.keyDown(bar, { key: 'Enter' });
    expect(onCellCommit).toHaveBeenCalledWith([
      expect.objectContaining({ rowId: 'row-1', column: 'Name', formula: '=B1*2' }),
    ]);
  });

  it('clears the stored formula when a literal is typed into the formula bar', () => {
    const onCellCommit = vi.fn();
    render(
      <SpreadsheetGrid
        columns={columns}
        rows={formulaRows}
        totalRows={2}
        sheet={sheet}
        onCellCommit={onCellCommit}
        formulaValues={{ 'row-1': { Premium: 42 } }}
      />,
    );
    const grid = screen.getByRole('grid');
    fireEvent.mouseDown(within(grid).getByText('42'));
    const bar = screen.getByLabelText('Formula bar');
    fireEvent.change(bar, { target: { value: 'Asha Rao' } });
    fireEvent.keyDown(bar, { key: 'Enter' });
    expect(onCellCommit).toHaveBeenCalledWith([
      expect.objectContaining({ rowId: 'row-1', column: 'Premium', value: 'Asha Rao', formula: '' }),
    ]);
  });

  it('shows the sort direction on the column header it applies to', () => {
    const { container } = render(
      <SpreadsheetGrid
        columns={columns}
        rows={rows}
        totalRows={2}
        sheet={sheet}
        sort={[{ column: 'Premium', direction: 'desc' }]}
      />,
    );
    const indicator = container.querySelector('.sheet-col-sort');
    expect(indicator).toBeTruthy();
    expect(indicator.getAttribute('aria-label')).toBe('Sorted descending');
    expect(indicator.textContent).toBe('↓');
    // The unsorted column must not claim a direction.
    const headers = container.querySelectorAll('.sheet-col-header');
    expect(headers[0].querySelector('.sheet-col-sort')).toBeNull();
  });

  it('marks a formula cell distinctly so it is not mistaken for raw data', () => {
    const { container } = render(
      <SpreadsheetGrid
        columns={columns}
        rows={formulaRows}
        totalRows={2}
        sheet={sheet}
        formulaValues={{ 'row-1': { Premium: 42 } }}
      />,
    );
    expect(container.querySelector('.sheet-cell-formula')).toBeTruthy();
  });
});

describe('SpreadsheetGrid formatting', () => {
  const formattedRows = [
    {
      id: 'row-1',
      rowIndex: 0,
      rowData: { Name: 'Asha', Premium: 120000 },
      formatting: { Name: { bold: true, fillColor: '#123456', fontColor: '#1f6feb', fontSize: 14 } },
    },
    { id: 'row-2', rowIndex: 1, rowData: { Name: 'Ravi', Premium: 95000 }, formatting: {} },
  ];

  it('renders stored formatting as inline styles without touching the value', () => {
    render(<SpreadsheetGrid columns={columns} rows={formattedRows} totalRows={2} sheet={sheet} />);
    const value = screen.getByText('Asha');
    const cell = value.parentElement;
    expect(cell.style.fontWeight).toBe('700');
    expect(cell.style.backgroundColor).toBe('rgb(18, 52, 86)');
    expect(cell.style.color).toBe('rgb(31, 111, 235)');
    expect(cell.style.fontSize).toBe('14px');
    // The displayed value is unchanged by the styling.
    expect(value.textContent).toBe('Asha');
  });

  it('leaves an unformatted cell without a style attribute', () => {
    render(<SpreadsheetGrid columns={columns} rows={formattedRows} totalRows={2} sheet={sheet} />);
    const cell = screen.getByText('Ravi').parentElement;
    expect(cell.style.fontWeight).toBe('');
    expect(cell.style.backgroundColor).toBe('');
  });

  it('reports bold, italic and underline shortcuts without breaking clipboard shortcuts', () => {
    const onFormatToggle = vi.fn();
    render(<SpreadsheetGrid columns={columns} rows={rows} totalRows={2} sheet={sheet} onFormatToggle={onFormatToggle} />);
    const grid = screen.getByRole('grid');

    fireEvent.keyDown(grid, { key: 'b', ctrlKey: true });
    fireEvent.keyDown(grid, { key: 'i', ctrlKey: true });
    fireEvent.keyDown(grid, { key: 'u', ctrlKey: true });
    expect(onFormatToggle.mock.calls).toEqual([['bold'], ['italic'], ['underline']]);

    // Cmd works too, and the existing clipboard shortcuts still fire.
    fireEvent.keyDown(grid, { key: 'b', metaKey: true });
    expect(onFormatToggle).toHaveBeenCalledTimes(4);
    fireEvent.keyDown(grid, { key: 'c', ctrlKey: true });
    expect(onFormatToggle).toHaveBeenCalledTimes(4);
  });

  it('does not treat a plain "b" as a shortcut', () => {
    const onFormatToggle = vi.fn();
    render(<SpreadsheetGrid columns={columns} rows={rows} totalRows={2} sheet={sheet} onFormatToggle={onFormatToggle} />);
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'b' });
    expect(onFormatToggle).not.toHaveBeenCalled();
  });

  it('carries formatting with a paste and replaces the destination style', async () => {
    const onFormatCommit = vi.fn();
    const formatted = [
      { id: 'row-1', rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 }, formatting: { Name: { bold: true } } },
      {
        id: 'row-2',
        rowIndex: 1,
        rowData: { Name: 'Ravi', Premium: 95000 },
        formatting: { Name: { fillColor: '#123456', fontSize: 18 } },
      },
    ];
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue('Asha');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true });

    render(
      <SpreadsheetGrid
        columns={columns}
        rows={formatted}
        totalRows={2}
        sheet={sheet}
        onFormatCommit={onFormatCommit}
      />,
    );
    const grid = screen.getByRole('grid');

    // Select the formatted cell, copy, select the other cell, paste.
    fireEvent.mouseDown(screen.getByText('Asha').parentElement, { button: 0 });
    await fireEvent.keyDown(grid, { key: 'c', ctrlKey: true });
    fireEvent.mouseDown(screen.getByText('Ravi').parentElement, { button: 0 });
    await fireEvent.keyDown(grid, { key: 'v', ctrlKey: true });

    expect(onFormatCommit).toHaveBeenCalled();
    const updates = onFormatCommit.mock.calls[0][0];
    expect(updates).toHaveLength(1);
    expect(updates[0].rowId).toBe('row-2');
    expect(updates[0].column).toBe('Name');
    expect(updates[0].style.bold).toBe(true);
    // A paste replaces the destination style: the old fill and size are cleared.
    expect(updates[0].style.fillColor).toBeNull();
    expect(updates[0].style.fontSize).toBeNull();
  });

  it('pastes values without formatting when the clipboard came from outside the app', async () => {
    const onFormatCommit = vi.fn();
    const formatted = [
      { id: 'row-1', rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 }, formatting: { Name: { bold: true } } },
      { id: 'row-2', rowIndex: 1, rowData: { Name: 'Ravi', Premium: 95000 }, formatting: {} },
    ];
    const readText = vi.fn().mockResolvedValue('Copied from somewhere else');
    Object.defineProperty(navigator, 'clipboard', { value: { readText }, configurable: true });

    render(
      <SpreadsheetGrid columns={columns} rows={formatted} totalRows={2} sheet={sheet} onFormatCommit={onFormatCommit} />,
    );
    fireEvent.mouseDown(screen.getByText('Ravi').parentElement, { button: 0 });
    await fireEvent.keyDown(screen.getByRole('grid'), { key: 'v', ctrlKey: true });
    expect(onFormatCommit).not.toHaveBeenCalled();
  });
});

/**
 * The cell tooltip.
 *
 * The tooltip is deliberately *not* a display path, and this is the decision that
 * keeps it that way. A formula cell's tooltip shows its formula rather than its
 * result, so a date cell's tooltip shows what it is stored as rather than how it
 * is drawn. That parallel is the point: the tooltip is the one place the underlying
 * value stays visible, and it is what lets a user tell a stored ISO string from a
 * real date.
 *
 * Retaining the raw value here is intentional, not an oversight. It is also why the
 * fix did not simply route every `title` through the display formatter — that would
 * have hidden the stored value and broken the parallel with formula cells. If the
 * tooltip should ever show the drawn text instead, that is a product decision to be
 * made explicitly, and these two tests are what would change.
 */
describe('the cell tooltip reveals underlying content, not the drawn text', () => {
  it('shows the raw ISO timestamp on a date cell that draws a clean date', () => {
    const dateRows = [
      { id: 'row-1', rowIndex: 0, rowData: { When: '1968-02-08T00:00:00.000Z' } },
    ];
    render(<SpreadsheetGrid columns={['When']} rows={dateRows} totalRows={1} sheet={sheet} />);

    const drawn = within(screen.getByRole('grid')).getByText('08-02-1968');
    expect(drawn.getAttribute('title')).toBe('1968-02-08T00:00:00.000Z');
  });

  it('shows a formula cell its formula, the same reveal', () => {
    const dateRows = [
      {
        id: 'row-1',
        rowIndex: 0,
        rowData: { When: '' },
        formulas: { When: '=DATE(1968,2,8)' },
      },
    ];
    render(
      <SpreadsheetGrid
        columns={['When']}
        rows={dateRows}
        totalRows={1}
        sheet={sheet}
        formulaValues={{ 'row-1': { When: '1968-02-08T00:00:00.000Z' } }}
      />,
    );

    const drawn = within(screen.getByRole('grid')).getByText('08-02-1968');
    expect(drawn.getAttribute('title')).toBe('=DATE(1968,2,8)');
  });
});
