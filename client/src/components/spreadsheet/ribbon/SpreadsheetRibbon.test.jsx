import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SpreadsheetRibbon from './SpreadsheetRibbon.jsx';
import { EMPTY_RIBBON_CONTEXT } from './ribbonConfig.js';
import { RIBBON_TABS } from './ribbonTabs.js';

afterEach(() => {
  cleanup();
});

const READY = {
  ...EMPTY_RIBBON_CONTEXT,
  hasWorksheet: true,
  hasActiveColumn: true,
  activeColumn: 'Premium',
  hasSelection: true,
  selectionStyle: {},
  filtersActive: true,
  sortActive: true,
};

// This project has no jest-dom setup, so assertions use plain DOM properties.
function isSelected(element) {
  return element.getAttribute('aria-selected') === 'true';
}

function isDisabled(element) {
  return element.disabled === true;
}

function renderRibbon(overrides = {}) {
  const onCommand = vi.fn();
  const utils = render(
    <SpreadsheetRibbon onCommand={onCommand} context={{ ...READY, ...overrides }} />,
  );
  return { onCommand, ...utils };
}

/** The command area for the currently selected tab. */
function panel() {
  return screen.getByRole('tabpanel');
}

/** A command inside the ribbon, looked up by its accessible name. */
function ribbonCommand(name) {
  return within(panel()).getByRole('button', { name });
}

function openTab(name) {
  fireEvent.click(screen.getByRole('tab', { name }));
}

describe('SpreadsheetRibbon', () => {
  it('renders all seven tabs with Home selected by default', () => {
    renderRibbon();
    const tablist = screen.getByRole('tablist', { name: 'VozGrid ribbon' });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(RIBBON_TABS.map((tab) => tab.label));
    expect(isSelected(within(tablist).getByRole('tab', { name: 'Home' }))).toBe(true);
    expect(isSelected(within(tablist).getByRole('tab', { name: 'Data' }))).toBe(false);
  });

  it('associates each tab with its panel through aria-controls and aria-labelledby', () => {
    renderRibbon();
    const homeTab = screen.getByRole('tab', { name: 'Home' });
    const tabpanel = screen.getByRole('tabpanel');
    expect(homeTab.getAttribute('aria-controls')).toBe(tabpanel.id);
    expect(tabpanel.getAttribute('aria-labelledby')).toBe(homeTab.id);
  });

  it('shows the Home tab command groups', () => {
    renderRibbon();
    for (const label of ['Clipboard', 'Font', 'Borders', 'Alignment', 'Number', 'Appearance', 'Editing']) {
      expect(within(panel()).getByRole('group', { name: label })).toBeTruthy();
    }
  });

  it('shows the correct groups for every tab', () => {
    renderRibbon();
    const expected = {
      Insert: ['Tables', 'Charts', 'PivotTables', 'Illustrations', 'Links'],
      'Page Layout': ['Page Setup', 'Sheet Options', 'Print'],
      Formulas: ['Function Library', 'Calculation', 'Formula Auditing'],
      Data: ['Sort & Filter', 'Queries', 'Data Tools'],
      Review: ['Notes', 'Protect', 'Changes'],
      View: ['Workbook Views', 'Show', 'Freeze', 'Zoom'],
    };
    for (const [tabName, groups] of Object.entries(expected)) {
      openTab(tabName);
      for (const group of groups) {
        expect(within(panel()).getByRole('group', { name: group }), `${tabName} / ${group}`).toBeTruthy();
      }
    }
  });

  it('swaps the ribbon content when the tab changes, without duplicating groups', () => {
    renderRibbon();
    expect(within(panel()).queryByRole('group', { name: 'Sort & Filter' })).toBeNull();
    openTab('Data');
    expect(within(panel()).getByRole('group', { name: 'Sort & Filter' })).toBeTruthy();
    expect(within(panel()).queryByRole('group', { name: 'Clipboard' })).toBeNull();
  });

  it('renders every command with an accessible name', () => {
    renderRibbon();
    for (const name of ['Paste', 'Cut', 'Copy', 'Format Painter', 'Bold', 'Find', 'Replace', 'Clear']) {
      expect(ribbonCommand(name), name).toBeTruthy();
    }
  });

  it('leaves unsupported commands visibly disabled with a reason', () => {
    renderRibbon();
    const painter = ribbonCommand('Format Painter');
    expect(isDisabled(painter)).toBe(true);
    expect(painter.title).toContain('later phase');
    expect(painter.getAttribute('aria-label')).toBe('Format Painter');
  });

  it('offers the alignment, wrapping and merge commands', () => {
    renderRibbon();
    for (const name of ['Horizontal', 'Vertical', 'Wrap', 'Merge cells', 'Merge & centre', 'Merge across rows', 'Unmerge cells', 'Increase indent', 'Decrease indent', 'Auto-fit row height', 'Auto-fit column width']) {
      expect(isDisabled(ribbonCommand(name)), `${name} should be enabled`).toBe(false);
    }
  });

  it('offers the formatting commands and reports their ids', () => {
    const { onCommand } = renderRibbon();
    for (const name of ['Bold', 'Italic', 'Underline', 'Strikethrough', 'Font Colour', 'Fill Colour', 'Default']) {
      expect(isDisabled(ribbonCommand(name)), `${name} should be enabled`).toBe(false);
    }
    fireEvent.click(ribbonCommand('Bold'));
    expect(onCommand).toHaveBeenCalledWith('home.font.bold');
  });

  it('reflects the active cell formatting on the toggle commands', () => {
    const { unmount } = renderRibbon({ selectionStyle: { bold: true, italic: false } });
    expect(ribbonCommand('Bold').getAttribute('aria-pressed')).toBe('true');
    expect(ribbonCommand('Italic').getAttribute('aria-pressed')).toBe('false');
    unmount();
    // With nothing selected the formatting controls are unavailable, so a
    // command can never be applied to an empty selection.
    renderRibbon({ hasSelection: false });
    expect(isDisabled(ribbonCommand('Bold'))).toBe(true);
  });

  it('reports the chosen font family and size', () => {
    const { onCommand } = renderRibbon();
    fireEvent.click(ribbonCommand('Font'));
    fireEvent.click(within(panel()).getByRole('option', { name: 'Consolas' }));
    expect(onCommand).toHaveBeenCalledWith('home.font.family', 'consolas');

    fireEvent.click(ribbonCommand('Font Size'));
    fireEvent.click(within(panel()).getByRole('option', { name: '14 pt' }));
    expect(onCommand).toHaveBeenCalledWith('home.font.size', '14');
  });

  it('reports the chosen colour, and null for Automatic', () => {
    const { onCommand } = renderRibbon();
    fireEvent.click(ribbonCommand('Font Colour'));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Violet' }));
    expect(onCommand).toHaveBeenCalledWith('home.font.colour', '#7a4cff');

    fireEvent.click(ribbonCommand('Fill Colour'));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Automatic' }));
    expect(onCommand).toHaveBeenCalledWith('home.font.fill', null);
  });

  it('keeps working commands enabled', () => {
    renderRibbon();
    expect(isDisabled(ribbonCommand('Copy'))).toBe(false);
    expect(isDisabled(ribbonCommand('Find'))).toBe(false);
    expect(isDisabled(ribbonCommand('Clear'))).toBe(false);
  });

  it('disables worksheet-dependent commands when no worksheet is loaded', () => {
    renderRibbon({ hasWorksheet: false, hasActiveColumn: false });
    expect(isDisabled(ribbonCommand('Copy'))).toBe(true);
    openTab('Data');
    expect(isDisabled(ribbonCommand('Sort Ascending'))).toBe(true);
    expect(isDisabled(ribbonCommand('Filter'))).toBe(true);
  });

  it('reports the activated command to the page', () => {
    const { onCommand } = renderRibbon();
    fireEvent.click(ribbonCommand('Find'));
    expect(onCommand).toHaveBeenCalledWith('home.editing.find');
  });

  it('never fires a command for a disabled button', () => {
    const { onCommand } = renderRibbon();
    fireEvent.click(ribbonCommand('Format Painter'));
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('reports the alignment, wrapping and merge commands', () => {
    const { onCommand } = renderRibbon();
    fireEvent.click(ribbonCommand('Merge cells'));
    expect(onCommand).toHaveBeenCalledWith('home.alignment.merge');
    fireEvent.click(ribbonCommand('Auto-fit row height'));
    expect(onCommand).toHaveBeenCalledWith('home.alignment.autofit-rows');
    fireEvent.click(ribbonCommand('Horizontal'));
    fireEvent.click(screen.getByRole('option', { name: 'Align centre' }));
    expect(onCommand).toHaveBeenCalledWith('home.alignment.horizontal', 'center');
    fireEvent.click(ribbonCommand('Wrap'));
    fireEvent.click(screen.getByRole('option', { name: 'Wrap text' }));
    expect(onCommand).toHaveBeenCalledWith('home.alignment.wrap', 'wrap');
  });

  it('navigates tabs with the arrow keys and moves focus', () => {
    renderRibbon();
    const home = screen.getByRole('tab', { name: 'Home' });
    home.focus();
    fireEvent.keyDown(home, { key: 'ArrowRight' });
    expect(isSelected(screen.getByRole('tab', { name: 'Insert' }))).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Insert' }));
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Insert' }), { key: 'ArrowRight' });
    expect(isSelected(screen.getByRole('tab', { name: 'Page Layout' }))).toBe(true);
  });

  it('wraps around at the ends of the tab strip', () => {
    renderRibbon();
    const home = screen.getByRole('tab', { name: 'Home' });
    home.focus();
    fireEvent.keyDown(home, { key: 'ArrowLeft' });
    expect(isSelected(screen.getByRole('tab', { name: 'View' }))).toBe(true);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'View' }), { key: 'ArrowRight' });
    expect(isSelected(screen.getByRole('tab', { name: 'Home' }))).toBe(true);
  });

  it('supports Home and End keys', () => {
    renderRibbon();
    const home = screen.getByRole('tab', { name: 'Home' });
    home.focus();
    fireEvent.keyDown(home, { key: 'End' });
    expect(isSelected(screen.getByRole('tab', { name: 'View' }))).toBe(true);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'View' }), { key: 'Home' });
    expect(isSelected(screen.getByRole('tab', { name: 'Home' }))).toBe(true);
  });

  it('keeps exactly one tab in the tab order', () => {
    renderRibbon();
    const focusable = screen
      .getAllByRole('tab')
      .filter((tab) => tab.getAttribute('tabindex') === '0');
    expect(focusable).toHaveLength(1);
    expect(focusable[0].textContent).toBe('Home');
  });

  it('opens a functional dropdown and reports the chosen value', () => {
    const { onCommand } = renderRibbon();
    openTab('Formulas');
    fireEvent.click(ribbonCommand('Insert Function'));
    const listbox = screen.getByRole('listbox', { name: 'Insert Function' });
    fireEvent.click(within(listbox).getByRole('option', { name: /SUM/ }));
    expect(onCommand).toHaveBeenCalledWith('formulas.insert-function', 'SUM');
  });

  it('opens a grouped function library and reports a concrete function', () => {
    const { onCommand } = renderRibbon();
    openTab('Formulas');
    fireEvent.click(ribbonCommand('Function Library'));
    const listbox = screen.getByRole('listbox', { name: 'Function Library' });
    expect(within(listbox).getByText('Math & Trig')).toBeTruthy();
    fireEvent.click(within(listbox).getByRole('option', { name: 'SUM' }));
    expect(onCommand).toHaveBeenCalledWith('formulas.function-library', 'SUM');
  });

  it('does not open a dropdown for a disabled command', () => {
    // PivotTable is used here rather than Table: Table became live in Phase 3.7.1,
    // so it is no longer an example of a disabled command. The property under test
    // is unchanged — a command that cannot run must not open its menu.
    renderRibbon();
    openTab('Insert');
    const pivot = ribbonCommand('PivotTable');
    expect(isDisabled(pivot)).toBe(true);
    fireEvent.click(pivot);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('marks the freeze-row option as unavailable inside the Freeze Panes menu', () => {
    renderRibbon();
    openTab('View');
    fireEvent.click(ribbonCommand('Freeze Panes'));
    const listbox = screen.getByRole('listbox', { name: 'Freeze Panes' });
    expect(isDisabled(within(listbox).getByRole('option', { name: /Freeze top row/ }))).toBe(true);
    expect(isDisabled(within(listbox).getByRole('option', { name: /Freeze first column/ }))).toBe(false);
  });

  it('closes a dropdown when the user clicks elsewhere', () => {
    renderRibbon();
    openTab('Formulas');
    fireEvent.click(ribbonCommand('Insert Function'));
    expect(screen.getByRole('listbox', { name: 'Insert Function' })).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('disables Recently Used until a function has been inserted', () => {
    const { rerender } = render(
      <SpreadsheetRibbon onCommand={vi.fn()} context={{ ...READY, recentlyUsedFunctions: [] }} />,
    );
    openTab('Formulas');
    expect(isDisabled(ribbonCommand('Recently Used'))).toBe(true);

    rerender(
      <SpreadsheetRibbon
        onCommand={vi.fn()}
        context={{ ...READY, recentlyUsedFunctions: ['SUM', 'IF'] }}
      />,
    );
    expect(isDisabled(ribbonCommand('Recently Used'))).toBe(false);
    fireEvent.click(ribbonCommand('Recently Used'));
    expect(within(screen.getByRole('listbox', { name: 'Recently Used' })).getByRole('option', { name: /SUM/ })).toBeTruthy();
  });

  it('reflects the gridlines and formula-bar toggles as pressed state', () => {
    renderRibbon({ gridlines: true, formulaBarVisible: false });
    openTab('View');
    expect(ribbonCommand('Gridlines').getAttribute('aria-pressed')).toBe('true');
    expect(ribbonCommand('Formula Bar').getAttribute('aria-pressed')).toBe('false');
  });

  it('exposes the selected workbook view as a checked radio', () => {
    renderRibbon({ viewMode: 'normal' });
    openTab('View');
    const normal = within(panel()).getByRole('radio', { name: 'Normal' });
    const pageLayout = within(panel()).getByRole('radio', { name: 'Page Layout' });
    expect(normal.getAttribute('aria-checked')).toBe('true');
    expect(pageLayout.getAttribute('aria-checked')).toBe('false');
    expect(isDisabled(pageLayout)).toBe(true);
  });

  it('keeps the tab strip and command area as separate landmarks', () => {
    renderRibbon();
    expect(screen.getByRole('tablist', { name: 'VozGrid ribbon' })).toBeTruthy();
    expect(screen.getByRole('tabpanel')).toBeTruthy();
    expect(screen.queryByRole('grid')).toBeNull();
  });

  it('ignores an unknown initial tab and falls back to Home', () => {
    render(<SpreadsheetRibbon onCommand={vi.fn()} context={READY} initialTab="nope" />);
    expect(isSelected(screen.getByRole('tab', { name: 'Home' }))).toBe(true);
  });
});

describe('the Number group (Phase 3.5)', () => {
  it('renders every number command as a clickable button in the Home tab', () => {
    renderRibbon();
    for (const label of [
      'Number Format',
      'Currency',
      'Percentage',
      'Increase Decimals',
      'Decrease Decimals',
      'Date',
      'Time',
      'Thousands Separator',
      'Custom Format…',
      'Clear Number Format',
    ]) {
      const command = ribbonCommand(label);
      expect(isDisabled(command), `${label} must be enabled`).toBe(false);
    }
  });

  it('dispatches the command id the page listens for', () => {
    const { onCommand } = renderRibbon();
    fireEvent.click(ribbonCommand('Percentage'));
    expect(onCommand).toHaveBeenCalledWith('home.number.percentage');

    fireEvent.click(ribbonCommand('Custom Format…'));
    expect(onCommand).toHaveBeenCalledWith('home.number.custom');

    fireEvent.click(ribbonCommand('Clear Number Format'));
    expect(onCommand).toHaveBeenCalledWith('home.number.clear');
  });

  it('offers the currency and number presets the phase promises', () => {
    const { onCommand } = renderRibbon();
    fireEvent.click(ribbonCommand('Number Format'));
    const menu = screen.getByRole('listbox', { name: 'Number Format' });
    const options = within(menu).getAllByRole('option').map((option) => option.textContent.trim());
    for (const expected of ['General', 'Number', 'Number (Indian grouping)', 'Currency (₹)', 'Currency ($)', 'Accounting (₹)', 'Percentage', 'Custom…']) {
      expect(options, `the Number Format menu must offer ${expected}`).toContain(expected);
    }
    fireEvent.click(within(menu).getByRole('option', { name: 'Currency (₹)' }));
    expect(onCommand).toHaveBeenCalledWith('home.number.format', 'currency-inr');
  });

  it('offers Indian grouping as a selectable thousands separator', () => {
    const { onCommand } = renderRibbon();
    fireEvent.click(ribbonCommand('Thousands Separator'));
    const menu = screen.getByRole('listbox', { name: 'Thousands Separator' });
    const options = within(menu).getAllByRole('option').map((option) => option.textContent.trim());
    expect(options.some((text) => text.includes('Indian'))).toBe(true);
    fireEvent.click(within(menu).getByRole('option', { name: /Indian/ }));
    expect(onCommand).toHaveBeenCalledWith('home.number.grouping', 'indian');
  });
});
