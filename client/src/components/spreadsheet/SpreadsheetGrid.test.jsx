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
