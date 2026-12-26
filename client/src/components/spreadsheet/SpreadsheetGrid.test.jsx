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
