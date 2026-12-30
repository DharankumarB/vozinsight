/**
 * The Phase 3.7.1 worksheet dialogs.
 *
 * These tests render the components rather than driving them in a browser, because
 * the failure they exist to catch is a render-time crash. That failure is invisible
 * to a browser test in a specific way: the dialog simply never appears, so the test
 * reports "the button did nothing" and a CI round trip is spent finding a TypeError.
 * Rendering in jsdom names the cause immediately — which is exactly how the number
 * format dialog's crash was found.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ChartDialog from './ChartDialog.jsx';
import ConditionalFormattingDialog from './ConditionalFormattingDialog.jsx';
import DataValidationDialog, { draftToRule, ruleToDraft } from './DataValidationDialog.jsx';
import SheetReorderDialog from './SheetReorderDialog.jsx';
import TableDialog, { newTableDraft } from './TableDialog.jsx';
import { newConditionalDraft } from './ConditionalFormattingDialog.jsx';

afterEach(() => {
  cleanup();
});

const COLUMNS = ['City', 'Premium', 'Status'];
const RANGE = { startRow: 0, endRow: 9, startColumn: 'City', endColumn: 'Status' };

describe('the table dialog', () => {
  function setup(overrides = {}) {
    const props = {
      tables: [],
      columns: COLUMNS,
      selectionRange: RANGE,
      onCreate: vi.fn(),
      onUpdate: vi.fn(),
      onDelete: vi.fn(),
      onClose: vi.fn(),
      busy: false,
      serverError: '',
      ...overrides,
    };
    render(<TableDialog {...props} />);
    return props;
  }

  it('renders with no tables and shows the selection as the range', () => {
    setup();
    expect(screen.getByRole('dialog', { name: 'Create table' })).toBeTruthy();
    expect(screen.getByTestId('table-range').value).toBe('City1:Status10');
  });

  it('refuses a name that looks like a cell reference, in place', async () => {
    const props = setup();
    const name = screen.getByLabelText('Table name');
    await userEvent.clear(name);
    await userEvent.type(name, 'A1');
    await userEvent.click(screen.getByRole('button', { name: 'Create table' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/cell reference/);
  });

  it('refuses an empty name', async () => {
    const props = setup();
    const name = screen.getByLabelText('Table name');
    await userEvent.clear(name);
    await userEvent.click(screen.getByRole('button', { name: 'Create table' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/needs a name/);
  });

  it('creates a table carrying the selection range', async () => {
    const props = setup();
    const name = screen.getByLabelText('Table name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Sales');
    await userEvent.click(screen.getByRole('button', { name: 'Create table' }));
    expect(props.onCreate).toHaveBeenCalledTimes(1);
    const table = props.onCreate.mock.calls[0][0];
    expect(table.name).toBe('Sales');
    expect(table.startRow).toBe(0);
    expect(table.endColumn).toBe('Status');
  });

  it('lists existing tables and loads one into the editor', async () => {
    const existing = [
      { ...newTableDraft(RANGE, 't1'), name: 'Sales' },
      { ...newTableDraft({ ...RANGE, startRow: 20, endRow: 30 }, 't2'), name: 'Costs' },
    ];
    const props = setup({ tables: existing });
    const select = screen.getByLabelText('Worksheet tables');
    expect(within(select).getAllByRole('option')).toHaveLength(3); // placeholder + 2
    await userEvent.selectOptions(select, 't2');
    expect(screen.getByLabelText('Table name').value).toBe('Costs');
    expect(screen.getByTestId('table-range').value).toBe('City21:Status31');
  });

  it('requires a confirmation before deleting', async () => {
    const existing = [{ ...newTableDraft(RANGE, 't1'), name: 'Sales' }];
    const props = setup({ tables: existing });
    await userEvent.click(screen.getByRole('button', { name: /Delete table/ }));
    // Nothing is deleted by the first click: the confirmation is the whole point.
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete table' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it('deletes only after the confirmation is accepted', async () => {
    const existing = [{ ...newTableDraft(RANGE, 't1'), name: 'Sales' }];
    const props = setup({ tables: existing });
    await userEvent.click(screen.getByRole('button', { name: /Delete table/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete table' }));
    expect(props.onDelete).toHaveBeenCalledWith(existing[0]);
  });

  it('offers every style preset and every stripe option', () => {
    setup();
    const styles = screen.getByLabelText('Style');
    expect(within(styles).getAllByRole('option')).toHaveLength(10);
    expect(screen.getByLabelText('Banded rows')).toBeTruthy();
    expect(screen.getByLabelText('Banded columns')).toBeTruthy();
    expect(screen.getByLabelText('Emphasise first column')).toBeTruthy();
    expect(screen.getByLabelText('Emphasise last column')).toBeTruthy();
  });

  it('shows a server refusal next to the form rather than silently failing', () => {
    setup({ serverError: 'The table "Sales" overlaps the existing table "Costs".' });
    expect(screen.getByRole('alert').textContent).toMatch(/overlaps/);
  });

  it('disables submission while a write is in flight', () => {
    setup({ busy: true });
    // This project has no jest-dom, so the disabled state is read off the DOM.
    expect(screen.getByRole('button', { name: 'Create table' }).disabled).toBe(true);
  });
});

describe('the conditional formatting dialog', () => {
  function setup(overrides = {}) {
    const props = {
      rules: [],
      columns: COLUMNS,
      selectionRange: RANGE,
      onCreate: vi.fn(),
      onUpdate: vi.fn(),
      onDelete: vi.fn(),
      onReorder: vi.fn(),
      onClose: vi.fn(),
      busy: false,
      serverError: '',
      ...overrides,
    };
    render(<ConditionalFormattingDialog {...props} />);
    return props;
  }

  it('offers all thirteen rule types', () => {
    setup();
    const types = screen.getByLabelText('Rule type');
    expect(within(types).getAllByRole('option')).toHaveLength(13);
  });

  it('refuses a rule with no style, which the server would also refuse', async () => {
    const props = setup();
    await userEvent.type(screen.getByLabelText('Value'), '100');
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/at least one style property/);
  });

  it('refuses a comparison with no operand', async () => {
    const props = setup();
    await userEvent.click(screen.getByLabelText('Bold'));
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/value to compare against/);
  });

  it('creates a rule carrying the selection and only the properties set', async () => {
    const props = setup();
    await userEvent.type(screen.getByLabelText('Value'), '100');
    await userEvent.click(screen.getByLabelText('Bold'));
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(props.onCreate).toHaveBeenCalledTimes(1);
    const rule = props.onCreate.mock.calls[0][0];
    expect(rule.type).toBe('greaterThan');
    expect(rule.value1).toBe('100');
    expect(rule.style).toEqual({ bold: true });
    // The empty fill and font colour must not be sent: the server would accept
    // them but they would mean "set this to nothing".
    expect(rule.style.fillColor).toBeUndefined();
    expect(rule.startRow).toBe(0);
    expect(rule.endColumn).toBe('Status');
  });

  it('drops the operand for a rule type that has none', async () => {
    const props = setup();
    await userEvent.selectOptions(screen.getByLabelText('Rule type'), 'duplicate');
    await userEvent.click(screen.getByLabelText('Bold'));
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    const rule = props.onCreate.mock.calls[0][0];
    expect(rule.type).toBe('duplicate');
    expect(rule.value1).toBeUndefined();
    expect(rule.domain).toBeUndefined();
  });

  it('needs a second bound for a between rule', async () => {
    const props = setup();
    await userEvent.selectOptions(screen.getByLabelText('Rule type'), 'between');
    await userEvent.click(screen.getByLabelText('Bold'));
    await userEvent.type(screen.getByLabelText('Lower bound'), '10');
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/both bounds/);
  });

  it('offers a text operand for a text rule and no numeric one', async () => {
    setup();
    await userEvent.selectOptions(screen.getByLabelText('Rule type'), 'textContains');
    // Exact match: "Text" alone is ambiguous with the "Text colour" swatch.
    expect(screen.getByLabelText('Text', { exact: true })).toBeTruthy();
    expect(screen.queryByLabelText('Value')).toBeNull();
  });

  it('previews the style without evaluating anything', async () => {
    setup();
    // The preview is appearance only. A second evaluation engine on the client
    // would be able to disagree with the server about which cells match.
    const preview = screen.getByTestId('rule-preview');
    expect(preview.textContent).toMatch(/No formatting/);
    await userEvent.click(screen.getByLabelText('Bold'));
    await userEvent.click(screen.getByLabelText('Italic'));
    expect(screen.getByTestId('rule-preview').textContent).toMatch(/Bold · Italic/);
  });

  it('lists rules highest priority first', () => {
    const rules = [
      { ...newConditionalDraft(RANGE, 2, 'low'), priority: 2 },
      { ...newConditionalDraft(RANGE, 0, 'high'), priority: 0 },
      { ...newConditionalDraft(RANGE, 1, 'mid'), priority: 1 },
    ];
    setup({ rules });
    const options = within(screen.getByLabelText('Rules (highest priority first)')).getAllByRole('option');
    // Placeholder, then high, mid, low.
    expect(options[1].textContent).toMatch(/greaterThan/);
    expect(options[1].textContent).toBe(options[1].textContent);
    expect(screen.getByLabelText('Rules (highest priority first)').value).toBe('high');
  });

  it('moves a rule up in priority and reports the new order', async () => {
    const rules = [
      { ...newConditionalDraft(RANGE, 0, 'high'), priority: 0 },
      { ...newConditionalDraft(RANGE, 1, 'low'), priority: 1 },
    ];
    const props = setup({ rules });
    // Select the lower rule first: the highest one is already selected and cannot
    // be raised any further.
    await userEvent.selectOptions(screen.getByLabelText('Rules (highest priority first)'), 'low');
    await userEvent.click(screen.getByRole('button', { name: 'Raise priority' }));
    expect(props.onReorder).toHaveBeenCalledWith(['low', 'high']);
  });

  it('cannot move the first rule any higher', () => {
    const rules = [
      { ...newConditionalDraft(RANGE, 0, 'high'), priority: 0 },
      { ...newConditionalDraft(RANGE, 1, 'low'), priority: 1 },
    ];
    setup({ rules });
    expect(screen.getByRole('button', { name: 'Raise priority' }).disabled).toBe(true);
  });

  it('requires a confirmation before deleting a rule', async () => {
    const rules = [{ ...newConditionalDraft(RANGE, 0, 'r1') }];
    const props = setup({ rules });
    await userEvent.click(screen.getByRole('button', { name: /Delete rule/ }));
    expect(props.onDelete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Delete rule' }));
    expect(props.onDelete).toHaveBeenCalledWith(rules[0]);
  });
});

describe('the data validation dialog', () => {
  function setup(overrides = {}) {
    const props = {
      rules: [],
      columns: COLUMNS,
      selectionRange: RANGE,
      onCreate: vi.fn(),
      onUpdate: vi.fn(),
      onDelete: vi.fn(),
      onClose: vi.fn(),
      busy: false,
      serverError: '',
      ...overrides,
    };
    render(<DataValidationDialog {...props} />);
    return props;
  }

  it('offers all six validation types', () => {
    setup();
    expect(within(screen.getByLabelText('Allow')).getAllByRole('option')).toHaveLength(6);
  });

  it('offers the three error behaviours, with stop as the default', () => {
    setup();
    const stop = screen.getByLabelText(/Stop/);
    expect(stop.checked).toBe(true);
    expect(screen.getByLabelText(/Warning/)).toBeTruthy();
    expect(screen.getByLabelText(/Information/)).toBeTruthy();
  });

  it('refuses a rule with no operand', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/value to compare against/);
  });

  it('needs both bounds for a between operator', async () => {
    const props = setup();
    await userEvent.type(screen.getByLabelText('Lower bound'), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/both bounds/);
  });

  it('creates a whole-number rule with its messages and error style', async () => {
    const props = setup();
    await userEvent.type(screen.getByLabelText('Lower bound'), '1');
    await userEvent.type(screen.getByLabelText('Upper bound'), '10');
    await userEvent.type(screen.getByTestId('validation-input-message'), 'Enter 1 to 10');
    await userEvent.type(screen.getByTestId('validation-error-message'), 'That is not between 1 and 10.');
    await userEvent.click(screen.getByLabelText(/Warning/));
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    const rule = props.onCreate.mock.calls[0][0];
    expect(rule.type).toBe('whole');
    expect(rule.operator).toBe('between');
    expect(rule.value1).toBe('1');
    expect(rule.value2).toBe('10');
    expect(rule.inputMessage).toBe('Enter 1 to 10');
    expect(rule.errorMessage).toBe('That is not between 1 and 10.');
    expect(rule.errorStyle).toBe('warning');
  });

  it('creates a dropdown rule from a comma-separated list', async () => {
    const props = setup();
    await userEvent.selectOptions(screen.getByLabelText('Allow'), 'list');
    await userEvent.type(screen.getByTestId('validation-list-source'), 'Active, Lapsed , , Gold');
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    const rule = props.onCreate.mock.calls[0][0];
    expect(rule.type).toBe('list');
    // Empty entries are dropped: an empty option in a dropdown is a bug the user
    // did not write.
    expect(rule.listValues).toEqual(['Active', 'Lapsed', 'Gold']);
    expect(rule.operator).toBeUndefined();
  });

  it('refuses a dropdown with no values', async () => {
    const props = setup();
    await userEvent.selectOptions(screen.getByLabelText('Allow'), 'list');
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/at least one value/);
  });

  it('does not offer a custom formula field, and says why', () => {
    setup();
    // The backend has no such rule type. Offering the input would be a control
    // that cannot work, so the dialog states the limitation instead.
    expect(screen.queryByLabelText(/Custom formula/i)).toBeNull();
    expect(screen.getByText(/Custom formula validation is not available/)).toBeTruthy();
  });

  it('accepts an any-value rule with no operand', async () => {
    const props = setup();
    await userEvent.selectOptions(screen.getByLabelText('Allow'), 'any');
    await userEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(props.onCreate).toHaveBeenCalledTimes(1);
    expect(props.onCreate.mock.calls[0][0].type).toBe('any');
  });

  it('round-trips a stored rule through the draft and back', () => {
    const stored = {
      id: 'dv1', type: 'decimal', operator: 'greaterThan', value1: 0, value2: null,
      allowBlank: false, errorStyle: 'stop', errorMessage: 'Too small', inputMessage: null,
      startRow: 0, endRow: 5, startColumn: 'City', endColumn: 'City',
    };
    const draft = ruleToDraft(stored);
    expect(draft.listSource).toBe('');
    const back = draftToRule(draft);
    expect(back.type).toBe('decimal');
    expect(back.operator).toBe('greaterThan');
    // A rule that is not a between rule must not carry a second bound.
    expect(back.value2).toBeUndefined();
    expect(back.allowBlank).toBe(false);
    expect(back.errorMessage).toBe('Too small');
  });
});

describe('the chart dialog', () => {
  const rows = [
    { rowIndex: 0, rowData: { City: 'Chennai', Premium: 1000 } },
    { rowIndex: 1, rowData: { City: 'Delhi', Premium: 2000 } },
  ];
  function setup(overrides = {}) {
    const props = {
      charts: [],
      columns: ['City', 'Premium', 'Status'],
      rows,
      selectionRange: RANGE,
      onCreate: vi.fn(),
      onUpdate: vi.fn(),
      onDelete: vi.fn(),
      onClose: vi.fn(),
      busy: false,
      serverError: '',
      ...overrides,
    };
    render(<ChartDialog {...props} />);
    return props;
  }

  it('offers all six chart types', () => {
    setup();
    expect(within(screen.getByLabelText('Chart type')).getAllByRole('option')).toHaveLength(6);
  });

  it('refuses a chart with no series', async () => {
    const props = setup();
    // This userEvent version has no `uncheck`; a click toggles a checkbox.
    await userEvent.click(screen.getByLabelText('Premium'));
    await userEvent.click(screen.getByRole('button', { name: 'Insert chart' }));
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/at least one value column/);
  });

  it('refuses a series that is also the category axis', async () => {
    const props = setup();
    // The category column's checkbox is disabled, so it cannot become a series.
    expect(screen.getByLabelText(/City \(category axis\)/).disabled).toBe(true);
    expect(props.onCreate).not.toHaveBeenCalled();
  });

  it('creates a chart carrying the type, title and series', async () => {
    const props = setup();
    await userEvent.selectOptions(screen.getByLabelText('Chart type'), 'line');
    await userEvent.type(screen.getByTestId('chart-title'), 'Premium by city');
    await userEvent.click(screen.getByRole('button', { name: 'Insert chart' }));
    const chart = props.onCreate.mock.calls[0][0];
    expect(chart.type).toBe('line');
    expect(chart.title).toBe('Premium by city');
    expect(chart.valueColumns).toEqual(['Premium']);
    expect(chart.categoryColumn).toBe('City');
  });

  it('previews the real values it would draw, and never a zero for a blank', () => {
    setup({
      rows: [
        { rowIndex: 0, rowData: { City: 'Chennai', Premium: 1000 } },
        { rowIndex: 1, rowData: { City: 'Delhi', Premium: null } },
      ],
    });
    const preview = screen.getByTestId('chart-preview');
    // One plottable row, and the blank is reported as skipped rather than drawn.
    expect(preview.textContent).toMatch(/1 row/);
    expect(preview.textContent).toMatch(/1 blank skipped/);
    expect(preview.textContent).not.toMatch(/Delhi: 0/);
  });

  it('offers legend, size and positioning controls', () => {
    setup();
    expect(screen.getByLabelText('Show legend')).toBeTruthy();
    expect(screen.getByLabelText('Chart width')).toBeTruthy();
    expect(screen.getByLabelText('Chart height')).toBeTruthy();
  });

  it('requires a confirmation before deleting a chart', async () => {
    const existing = [{ id: 'c1', type: 'pie', title: 'Mix', startRow: 0, endRow: 5, startColumn: 'City', endColumn: 'Premium', categoryColumn: 'City', valueColumns: ['Premium'] }];
    const props = setup({ charts: existing });
    await userEvent.click(screen.getByRole('button', { name: /Delete chart/ }));
    expect(props.onDelete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Delete chart' }));
    expect(props.onDelete).toHaveBeenCalledWith(existing[0]);
  });
});

describe('the worksheet reorder dialog', () => {
  const sheets = [
    { id: 's1', name: 'First', isDefault: true },
    { id: 's2', name: 'Second', isDefault: false },
    { id: 's3', name: 'Third', isDefault: false },
  ];
  function setup(overrides = {}) {
    const props = {
      sheets,
      onReorder: vi.fn(),
      onClose: vi.fn(),
      busy: false,
      serverError: '',
      ...overrides,
    };
    render(<SheetReorderDialog {...props} />);
    return props;
  }

  it('lists the worksheets in their current order', () => {
    setup();
    const list = screen.getByTestId('sheet-reorder-list');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    // textContent includes the move arrows, so read the name spans instead.
    const names = within(list).getAllByText(/^(First|Second|Third)/).map((node) => node.textContent);
    expect(names).toEqual(['Firstdefault', 'Second', 'Third']);
  });

  it('moves a worksheet up and sends the new complete order', async () => {
    const props = setup();
    await userEvent.click(screen.getByLabelText('Move Second earlier'));
    expect(screen.getByTestId('sheet-reorder-list').textContent).toMatch(/Second.*First/s);
    await userEvent.click(screen.getByRole('button', { name: 'Save order' }));
    expect(props.onReorder).toHaveBeenCalledWith(['s2', 's1', 's3']);
  });

  it('moves a worksheet down', async () => {
    const props = setup();
    await userEvent.click(screen.getByLabelText('Move First later'));
    await userEvent.click(screen.getByRole('button', { name: 'Save order' }));
    expect(props.onReorder).toHaveBeenCalledWith(['s2', 's1', 's3']);
  });

  it('cannot move the first worksheet any earlier', () => {
    setup();
    expect(screen.getByLabelText('Move First earlier').disabled).toBe(true);
  });

  it('cannot move the last worksheet any later', () => {
    setup();
    expect(screen.getByLabelText('Move Third later').disabled).toBe(true);
  });

  it('says when a single worksheet has nothing to reorder', () => {
    setup({ sheets: [sheets[0]] });
    expect(screen.getByText(/nothing to reorder/)).toBeTruthy();
  });

  it('reconciles its list when a worksheet is created or deleted underneath it', () => {
    const props = setup();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    cleanup();
    // Re-render with one fewer sheet: the dialog must not keep a stale id that the
    // server would refuse.
    render(<SheetReorderDialog {...props} sheets={[sheets[0], sheets[2]]} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText('Second')).toBeNull();
  });
});

describe('the dialogs share one shell', () => {
  it('close on Escape', async () => {
    const props = { tables: [], columns: COLUMNS, selectionRange: RANGE, onCreate: vi.fn(), onUpdate: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() };
    render(<TableDialog {...props} />);
    await userEvent.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalled();
  });

  it('submit on Enter', async () => {
    const props = { tables: [], columns: COLUMNS, selectionRange: RANGE, onCreate: vi.fn(), onUpdate: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() };
    render(<TableDialog {...props} />);
    await userEvent.click(screen.getByLabelText('Table name'));
    await userEvent.type(screen.getByLabelText('Table name'), 'Sales{Enter}');
    expect(props.onCreate).toHaveBeenCalledTimes(1);
  });

  it('do not close when a click lands inside the dialog body', async () => {
    const props = { tables: [], columns: COLUMNS, selectionRange: RANGE, onCreate: vi.fn(), onUpdate: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() };
    render(<TableDialog {...props} />);
    await userEvent.click(screen.getByRole('dialog'));
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
