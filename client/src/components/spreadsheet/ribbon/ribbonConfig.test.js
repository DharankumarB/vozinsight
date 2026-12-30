import { describe, expect, it } from 'vitest';
import {
  RIBBON_GROUPS,
  EMPTY_RIBBON_CONTEXT,
  allCommands,
  resolveDisabled,
  resolveDisabledReason,
  resolveSelected,
} from './ribbonConfig.js';
import { RIBBON_TABS, DEFAULT_RIBBON_TAB } from './ribbonTabs.js';
import { hasIcon } from './ribbonIcons.js';
import { ALL_LIBRARY_FUNCTIONS, FUNCTION_CATEGORIES, MOST_USED_FUNCTIONS } from './formulaFunctions.js';
// The server engine is the single authority on which functions exist. Importing
// it here lets the test prove the ribbon never offers a function the engine
// would reject with #NAME?.
import { SUPPORTED_FUNCTIONS } from '../../../../../server/src/services/formulaEngine.js';

/** A context in which every state-dependent command should be available. */
const READY_CONTEXT = {
  ...EMPTY_RIBBON_CONTEXT,
  hasWorksheet: true,
  hasActiveColumn: true,
  activeColumn: 'Premium',
  hasSelection: true,
  selectionStyle: {},
  filtersActive: true,
  sortActive: true,
};

/** Commands that genuinely work in this phase and must never be disabled. */
const FUNCTIONAL_COMMANDS = [
  'home.clipboard.paste',
  'home.clipboard.cut',
  'home.clipboard.copy',
  'home.editing.find',
  'home.editing.replace',
  'home.editing.clear',
  'home.font.family',
  'home.font.size',
  'home.font.bold',
  'home.font.italic',
  'home.font.underline',
  'home.font.strike',
  'home.font.colour',
  'home.font.fill',
  'home.font.default',
  'home.font.borders-colour',
  'home.borders.preset',
  'home.borders.style',
  'home.borders.width',
  'home.borders.clear',
  'home.appearance.preset',
  'home.appearance.clear-formatting',
  'home.appearance.clear-borders',
  'formulas.insert-function',
  'formulas.function-library',
  'formulas.calculate-now',
  'data.sort-asc',
  'data.sort-desc',
  'data.filter',
  'data.clear-filters',
  'data.refresh',
  'view.normal-view',
  'view.gridlines',
  'view.formula-bar',
  'view.freeze-panes',
];

/** Commands that exist in the design but are not built yet. */
const PLANNED_COMMANDS = [
  'home.clipboard.format-painter',
  'home.styles.cell-styles',
  'insert.pivots.pivot',
  'insert.illustrations.image',
  'insert.links.link',
  'page-layout.margins',
  'page-layout.orientation',
  'page-layout.paper-size',
  'page-layout.print-area',
  'page-layout.page-breaks',
  'page-layout.print-gridlines',
  'page-layout.print-preview',
  'formulas.calculation-options',
  'formulas.trace-precedents',
  'formulas.trace-dependents',
  'formulas.show-formulas',
  'data.remove-duplicates',
  'review.notes.note',
  'review.comments.comment',
  'review.protect-sheet',
  'review.protect-workbook',
  'review.show-changes',
  'view.page-layout-view',
  'view.page-break-view',
  'view.zoom-in',
  'view.zoom-out',
  'view.zoom-to-selection',
];

function findCommand(id) {
  return allCommands().find((entry) => entry.command.id === id)?.command || null;
}

describe('ribbon configuration', () => {
  it('declares exactly the seven required tabs, in order', () => {
    expect(RIBBON_TABS.map((tab) => tab.label)).toEqual([
      'Home',
      'Insert',
      'Page Layout',
      'Formulas',
      'Data',
      'Review',
      'View',
    ]);
    expect(RIBBON_TABS.map((tab) => tab.id)).toEqual([
      'home',
      'insert',
      'page-layout',
      'formulas',
      'data',
      'review',
      'view',
    ]);
    expect(DEFAULT_RIBBON_TAB).toBe('home');
  });

  it('gives every tab at least one command group, and only real tabs have groups', () => {
    for (const tab of RIBBON_TABS) {
      const groups = RIBBON_GROUPS[tab.id];
      expect(Array.isArray(groups)).toBe(true);
      expect(groups.length).toBeGreaterThan(0);
    }
    expect(Object.keys(RIBBON_GROUPS).sort()).toEqual(RIBBON_TABS.map((tab) => tab.id).sort());
  });

  it('uses unique command ids and group ids across the whole ribbon', () => {
    const commandIds = allCommands().map((entry) => entry.command.id);
    expect(new Set(commandIds).size).toBe(commandIds.length);

    const groupIds = Object.values(RIBBON_GROUPS).flat().map((group) => group.id);
    expect(new Set(groupIds).size).toBe(groupIds.length);
  });

  it('gives every command a label, a registered icon and a known kind', () => {
    for (const { command } of allCommands()) {
      expect(command.label, `${command.id} label`).toBeTruthy();
      expect(command.icon, `${command.id} icon`).toBeTruthy();
      expect(hasIcon(command.icon), `${command.id} icon "${command.icon}"`).toBe(true);
      expect(['button', 'toggle', 'radio', 'dropdown', 'color']).toContain(command.kind);
    }
  });

  it('names every group after its tab', () => {
    for (const [tabId, groups] of Object.entries(RIBBON_GROUPS)) {
      for (const group of groups) {
        expect(group.id.startsWith(`${tabId}.`), `${group.id} should start with ${tabId}.`).toBe(true);
        expect(group.label).toBeTruthy();
        expect(group.commands.length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps every functional command enabled when a worksheet is ready', () => {
    for (const id of FUNCTIONAL_COMMANDS) {
      const command = findCommand(id);
      expect(command, `missing command ${id}`).toBeTruthy();
      expect(resolveDisabled(command, READY_CONTEXT), `${id} should be enabled`).toBe(false);
    }
  });

  it('never enables a command that is not built in this phase', () => {
    for (const id of PLANNED_COMMANDS) {
      const command = findCommand(id);
      expect(command, `missing command ${id}`).toBeTruthy();
      expect(resolveDisabled(command, READY_CONTEXT), `${id} should be disabled`).toBe(true);
      expect(resolveDisabledReason(command, READY_CONTEXT).length).toBeGreaterThan(0);
    }
  });

  it('enables the Phase 3.7.1 commands once a worksheet and a selection are ready', () => {
    // These four were planned placeholders until Phase 3.7.1 wired them to the
    // metadata endpoints. They must be live now, and they must still explain
    // themselves when they cannot run.
    for (const id of ['home.styles.conditional', 'insert.tables.table', 'insert.charts.chart', 'data.validation']) {
      const command = findCommand(id);
      expect(command, `missing command ${id}`).toBeTruthy();
      expect(resolveDisabled(command, READY_CONTEXT), `${id} should be enabled`).toBe(false);
      expect(resolveDisabledReason(command, EMPTY_RIBBON_CONTEXT).length, `${id} needs a disabled reason`)
        .toBeGreaterThan(0);
    }
  });

  it('explains every disabled command instead of leaving it unexplained', () => {
    for (const { command } of allCommands()) {
      if (!resolveDisabled(command, READY_CONTEXT)) continue;
      const reason = resolveDisabledReason(command, READY_CONTEXT);
      expect(reason, `${command.id} needs a disabled reason`).toBeTruthy();
      expect(reason.length).toBeGreaterThan(3);
    }
  });

  it('disables worksheet-dependent commands when no worksheet is loaded', () => {
    const empty = { ...EMPTY_RIBBON_CONTEXT };
    expect(resolveDisabled(findCommand('home.clipboard.copy'), empty)).toBe(true);
    expect(resolveDisabled(findCommand('data.sort-asc'), empty)).toBe(true);
    expect(resolveDisabled(findCommand('data.filter'), empty)).toBe(true);
    expect(resolveDisabled(findCommand('formulas.insert-function'), empty)).toBe(true);
    expect(resolveDisabled(findCommand('view.freeze-panes'), empty)).toBe(true);
  });

  it('disables Clear Filters only when there is nothing to clear', () => {
    const clearFilters = findCommand('data.clear-filters');
    expect(resolveDisabled(clearFilters, { ...EMPTY_RIBBON_CONTEXT })).toBe(true);
    expect(resolveDisabled(clearFilters, { ...EMPTY_RIBBON_CONTEXT, filtersActive: true })).toBe(false);
    expect(resolveDisabled(clearFilters, { ...EMPTY_RIBBON_CONTEXT, sortActive: true })).toBe(false);
  });

  it('offers a function list that the server engine actually supports', () => {
    expect(ALL_LIBRARY_FUNCTIONS.length).toBeGreaterThan(40);
    const supported = new Set(SUPPORTED_FUNCTIONS);
    for (const name of ALL_LIBRARY_FUNCTIONS) {
      expect(supported.has(name), `${name} is not implemented by the formula engine`).toBe(true);
    }
    for (const name of MOST_USED_FUNCTIONS) {
      expect(supported.has(name), `${name} is not implemented by the formula engine`).toBe(true);
    }
    for (const category of FUNCTION_CATEGORIES) {
      expect(category.functions.length).toBeGreaterThan(0);
    }
  });

  it('keeps the function library dropdown and the curated list in step', () => {
    const library = findCommand('formulas.function-library');
    const offered = library.options
      .filter((option) => option.children)
      .flatMap((option) => option.children.map((child) => child.value));
    expect(new Set(offered)).toEqual(new Set(ALL_LIBRARY_FUNCTIONS));
  });

  it('builds the recently-used list from context rather than a fixed array', () => {
    const recent = findCommand('formulas.recently-used');
    expect(typeof recent.optionsFromContext).toBe('function');
    expect(recent.optionsFromContext({ recentlyUsedFunctions: ['SUM', 'IF'] })).toHaveLength(2);
    expect(resolveDisabled(recent, { ...EMPTY_RIBBON_CONTEXT })).toBe(true);
    expect(resolveDisabled(recent, { ...EMPTY_RIBBON_CONTEXT, recentlyUsedFunctions: ['SUM'] })).toBe(false);
  });

  it('marks the Normal view radio as selected and the alternates as unavailable', () => {
    const normal = findCommand('view.normal-view');
    expect(resolveSelected(normal, { ...EMPTY_RIBBON_CONTEXT, viewMode: 'normal' })).toBe(true);
    expect(resolveSelected(normal, { ...EMPTY_RIBBON_CONTEXT, viewMode: 'page-layout' })).toBe(false);
    expect(resolveDisabled(findCommand('view.page-layout-view'), READY_CONTEXT)).toBe(true);
    expect(resolveDisabled(findCommand('view.page-break-view'), READY_CONTEXT)).toBe(true);
  });

  it('reflects the gridline and formula-bar toggles from context', () => {
    expect(resolveSelected(findCommand('view.gridlines'), { ...EMPTY_RIBBON_CONTEXT, gridlines: true })).toBe(true);
    expect(resolveSelected(findCommand('view.gridlines'), { ...EMPTY_RIBBON_CONTEXT, gridlines: false })).toBe(false);
    expect(resolveSelected(findCommand('view.formula-bar'), { ...EMPTY_RIBBON_CONTEXT, formulaBarVisible: false })).toBe(false);
  });

  it('keeps freeze-pane options honest about what the grid renders', () => {
    const freeze = findCommand('view.freeze-panes');
    const values = freeze.options.map((option) => option.value);
    expect(values).toEqual(['freeze-column', 'freeze-row', 'unfreeze']);
    const rowOption = freeze.options.find((option) => option.value === 'freeze-row');
    expect(rowOption.disabled).toBe(true);
    expect(rowOption.disabledReason).toBeTruthy();
    expect(freeze.options.find((option) => option.value === 'freeze-column').disabled).toBeFalsy();
  });

  it('offers every border preset, style, weight and reset the phase delivers', () => {
    const presets = findCommand('home.borders.preset');
    expect(presets.kind).toBe('dropdown');
    expect(presets.options.map((option) => option.value)).toEqual([
      'home.borders.all',
      'home.borders.outside',
      'home.borders.inside',
      'home.borders.top',
      'home.borders.bottom',
      'home.borders.left',
      'home.borders.right',
      'home.borders.none',
    ]);
    expect(presets.options.find((option) => option.value === 'home.borders.none').label).toBe('No Borders');

    const styles = findCommand('home.borders.style');
    expect(styles.options.map((option) => option.value)).toEqual(['solid', 'dashed', 'dotted']);

    const weights = findCommand('home.borders.width');
    expect(weights.options.map((option) => option.value)).toEqual(['1', '2', '3']);

    expect(findCommand('home.borders.clear').label).toBe('Clear Borders');
    expect(findCommand('home.appearance.clear-borders').label).toBe('Reset Borders');
    expect(findCommand('home.appearance.clear-formatting').label).toBe('Clear Formatting');
  });

  it('gives the border colour command the darker border palette', () => {
    const colour = findCommand('home.font.borders-colour');
    expect(colour.kind).toBe('color');
    expect(colour.palette).toBe('border');
    expect(findCommand('home.font.fill').palette).toBeUndefined();
  });

  it('offers fill presets whose colour is null for "no fill"', () => {
    const presets = findCommand('home.appearance.preset');
    const none = presets.options.find((option) => option.value === 'home.appearance.preset.none');
    expect(none.swatch).toBe('transparent');
    expect(none.label).toBe('No Fill');
    for (const option of presets.options) {
      if (option.value === 'home.appearance.preset.none') continue;
      expect(option.swatch, `${option.value} swatch`).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('reports the active cell border as the selected border style and weight', () => {
    const borderPreview = { style: 'dashed', width: 2, color: '#e8b64c' };
    const ctx = { ...READY_CONTEXT, borderPreview };
    expect(resolveSelected(findCommand('home.borders.style'), ctx)).toBe('dashed');
    expect(resolveSelected(findCommand('home.borders.width'), ctx)).toBe('2');
    expect(resolveSelected(findCommand('home.borders.style'), READY_CONTEXT)).toBe('');
    expect(resolveSelected(findCommand('home.borders.width'), READY_CONTEXT)).toBe('1');
  });

  it('disables every border command when nothing is selected', () => {
    const empty = { ...EMPTY_RIBBON_CONTEXT, hasWorksheet: true, hasSelection: false };
    for (const id of [
      'home.font.borders-colour',
      'home.borders.preset',
      'home.borders.style',
      'home.borders.width',
      'home.borders.clear',
      'home.appearance.preset',
      'home.appearance.clear-formatting',
      'home.appearance.clear-borders',
    ]) {
      expect(resolveDisabled(findCommand(id), empty), `${id} should be disabled`).toBe(true);
    }
  });

  it('has no command left without an icon in the registry', () => {
    const missing = allCommands().filter(({ command }) => !hasIcon(command.icon)).map(({ command }) => command.id);
    expect(missing).toEqual([]);
  });
});
