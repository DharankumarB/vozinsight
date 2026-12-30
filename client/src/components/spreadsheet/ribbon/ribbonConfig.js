import { MOST_USED_FUNCTIONS, FUNCTION_CATEGORIES } from './formulaFunctions.js';
import {
  BORDER_COMMANDS,
  BORDER_STYLES_UI,
  BORDER_THICKNESS,
  FILL_PRESETS,
  FONT_FAMILIES,
  FONT_SIZES,
} from '../cellStyle.js';

/**
 * VozGrid ribbon configuration.
 *
 * This module is pure data plus two small resolvers. It contains no React, no
 * JSX and no side effects, so every tab, group and command can be asserted in a
 * unit test without rendering anything.
 *
 * Command shape
 * -------------
 *   id              stable identifier; the page dispatches on it
 *   label           visible text and accessible name
 *   icon            name registered in `ribbonIcons.js`
 *   kind            'button' (default) | 'radio' | 'dropdown'
 *   shortcut        optional hint shown in the tooltip
 *   disabled        static disabled flag
 *   disabledWhen    (ctx) => boolean, for state-dependent commands
 *   disabledReason  why it is unavailable (string, or (ctx) => string)
 *   options         dropdown entries: { value, label, description?, disabled?, disabledReason? }
 *
 * Commands that are not implemented yet are marked `disabled` with an explicit
 * reason. They render as visibly disabled and can never be activated: the
 * ribbon never pretends a feature exists.
 */

/** Shared wording for features that belong to a later VozGrid phase. */
export const LATER_PHASE = 'Planned for a later VozGrid phase';

/**
 * @typedef {object} RibbonContext
 * @property {boolean} hasWorksheet        a worksheet is loaded
 * @property {boolean} hasActiveColumn     the selection maps to a real column
 * @property {string}  activeColumn        column name under the selection
 * @property {boolean} hasSelection        at least one cell is selected
 * @property {object}  selectionStyle      formatting of the active cell
 * @property {boolean} filtersActive       at least one filter condition is applied
 * @property {boolean} sortActive          a sort is applied
 * @property {boolean} gridlines           on-screen gridlines are shown
 * @property {boolean} formulaBarVisible   the formula bar is shown
 * @property {string}  viewMode            'normal' | 'page-layout' | 'page-break'
 * @property {string[]} recentlyUsedFunctions
 */

/** Context every resolver can rely on, so `ctx.foo` never throws. */
export const EMPTY_RIBBON_CONTEXT = Object.freeze({
  hasWorksheet: false,
  hasActiveColumn: false,
  activeColumn: '',
  hasSelection: false,
  selectionStyle: null,
  filtersActive: false,
  sortActive: false,
  gridlines: true,
  formulaBarVisible: true,
  viewMode: 'normal',
  recentlyUsedFunctions: [],
});

function command(id, label, icon, extra = {}) {
  return { id, label, icon, kind: 'button', ...extra };
}

/** A command that exists in the design but is not implemented in this phase. */
function planned(id, label, icon, reason = LATER_PHASE, extra = {}) {
  return command(id, label, icon, { disabled: true, disabledReason: reason, ...extra });
}

function dropdown(id, label, icon, options, extra = {}) {
  return command(id, label, icon, { kind: 'dropdown', options, ...extra });
}

function plannedDropdown(id, label, icon, options, reason = LATER_PHASE) {
  return dropdown(id, label, icon, options, { disabled: true, disabledReason: reason });
}

/** Resolves whether a command is currently disabled. */
export function resolveDisabled(command, context) {
  const ctx = context || EMPTY_RIBBON_CONTEXT;
  if (typeof command.disabled === 'function') return command.disabled(ctx);
  if (typeof command.disabledWhen === 'function') return command.disabledWhen(ctx);
  return Boolean(command.disabled);
}

/** Resolves the human-readable reason a command is unavailable. */
export function resolveDisabledReason(command, context) {
  const ctx = context || EMPTY_RIBBON_CONTEXT;
  if (typeof command.disabledReason === 'function') return command.disabledReason(ctx);
  if (command.disabledReason) return command.disabledReason;
  return 'Not available right now';
}

/** Resolves whether a radio/toggle command is currently selected. */
export function resolveSelected(command, context) {
  const ctx = context || EMPTY_RIBBON_CONTEXT;
  if (typeof command.selectedWhen === 'function') return command.selectedWhen(ctx);
  return Boolean(command.selected);
}

const HORIZONTAL_ALIGNMENTS = [
  { value: 'left', label: 'Align left' },
  { value: 'center', label: 'Align centre' },
  { value: 'right', label: 'Align right' },
  { value: 'justify', label: 'Justify' },
];

const VERTICAL_ALIGNMENTS = [
  { value: 'top', label: 'Align top' },
  { value: 'middle', label: 'Align middle' },
  { value: 'bottom', label: 'Align bottom' },
];

/**
 * How a value wider than its column is drawn.
 *
 * `clip` is the default: a value is never allowed to paint over a neighbour that
 * holds data. `overflow` spills only into empty cells, and the grid falls back to
 * clipping where the neighbour is populated.
 */
const WRAP_MODES = [
  { value: 'wrap', label: 'Wrap text' },
  { value: 'clip', label: 'Shrink to fit cell' },
  { value: 'overflow', label: 'Overflow into empty cells' },
];

/**
 * Number format presets, by stable id.
 *
 * Each entry is a complete, valid format rather than a bare category, so
 * choosing one always produces something the server accepts. The ids are the
 * command values the ribbon reports to the page.
 */
const NUMBER_FORMATS = [
  { value: 'general', label: 'General' },
  { value: 'number', label: 'Number' },
  { value: 'number-indian', label: 'Number (Indian grouping)' },
  { value: 'number-integer', label: 'Number, no decimals' },
  { value: 'currency-inr', label: 'Currency (₹)' },
  { value: 'currency-usd', label: 'Currency ($)' },
  { value: 'currency-eur', label: 'Currency (€)' },
  { value: 'accounting-inr', label: 'Accounting (₹)' },
  { value: 'percentage', label: 'Percentage' },
  { value: 'date-dmy', label: 'Date (DD/MM/YYYY)' },
  { value: 'date-mdy', label: 'Date (MM/DD/YYYY)' },
  { value: 'date-iso', label: 'Date (YYYY-MM-DD)' },
  { value: 'date-long', label: 'Date (31 Dec 2024)' },
  { value: 'time-hm', label: 'Time (HH:MM)' },
  { value: 'time-hms', label: 'Time (HH:MM:SS)' },
  { value: 'time-ampm', label: 'Time (2:30 PM)' },
  { value: 'scientific', label: 'Scientific' },
  { value: 'fraction', label: 'Fraction' },
  { value: 'custom', label: 'Custom…' },
];

/** Currency codes the selector offers, most familiar first. */
const CURRENCY_OPTIONS = [
  { value: 'INR', label: '₹ Indian Rupee' },
  { value: 'USD', label: '$ US Dollar' },
  { value: 'EUR', label: '€ Euro' },
  { value: 'GBP', label: '£ Pound Sterling' },
  { value: 'JPY', label: '¥ Japanese Yen' },
  { value: 'CNY', label: '¥ Chinese Yuan' },
  { value: 'AUD', label: 'A$ Australian Dollar' },
  { value: 'CAD', label: 'C$ Canadian Dollar' },
  { value: 'CHF', label: 'CHF Swiss Franc' },
  { value: 'AED', label: 'د.إ UAE Dirham' },
  { value: 'SAR', label: '﷼ Saudi Riyal' },
  { value: 'SGD', label: 'S$ Singapore Dollar' },
  { value: 'HKD', label: 'HK$ Hong Kong Dollar' },
  { value: 'ZAR', label: 'R South African Rand' },
  { value: 'BRL', label: 'R$ Brazilian Real' },
  { value: 'MXN', label: 'MX$ Mexican Peso' },
  { value: 'KRW', label: '₩ South Korean Won' },
  { value: 'SEK', label: 'kr Swedish Krona' },
  { value: 'NOK', label: 'kr Norwegian Krone' },
  { value: 'DKK', label: 'kr Danish Krone' },
  { value: 'PLN', label: 'zł Polish Zloty' },
  { value: 'RUB', label: '₽ Russian Ruble' },
  { value: 'TRY', label: '₺ Turkish Lira' },
  { value: 'THB', label: '฿ Thai Baht' },
  { value: 'MYR', label: 'RM Malaysian Ringgit' },
  { value: 'IDR', label: 'Rp Indonesian Rupiah' },
  { value: 'PHP', label: '₱ Philippine Peso' },
  { value: 'VND', label: '₫ Vietnamese Dong' },
  { value: 'ILS', label: '₪ Israeli Shekel' },
  { value: 'TWD', label: 'NT$ New Taiwan Dollar' },
  { value: 'NZD', label: 'NZ$ New Zealand Dollar' },
];

/** Date presets, by the Excel-compatible pattern they write into a workbook. */
const DATE_OPTIONS = [
  { value: 'dd/mm/yyyy', label: '31/12/2024' },
  { value: 'mm/dd/yyyy', label: '12/31/2024' },
  { value: 'yyyy-mm-dd', label: '2024-12-31' },
  { value: 'dd-mmm-yyyy', label: '31-Dec-2024' },
  { value: 'dd mmmm yyyy', label: '31 December 2024' },
  { value: 'mmm yyyy', label: 'Dec 2024' },
  { value: 'mmm yy', label: 'Dec 24' },
  { value: 'dddd, dd mmmm yyyy', label: 'Tuesday, 31 December 2024' },
];

/** Time presets. */
const TIME_OPTIONS = [
  { value: 'hh:mm', label: '14:30' },
  { value: 'hh:mm:ss', label: '14:30:00' },
  { value: 'h:mm AM/PM', label: '2:30 PM' },
  { value: 'h:mm:ss AM/PM', label: '2:30:00 PM' },
  { value: '[h]:mm', label: 'Elapsed hours:minutes' },
  { value: '[h]:mm:ss', label: 'Elapsed hours:minutes:seconds' },
];

/** How the integer part is grouped into thousands. */
const GROUPING_OPTIONS = [
  { value: 'western', label: 'Western (1,234,567)' },
  { value: 'indian', label: 'Indian (12,34,567)' },
  { value: 'none', label: 'No grouping (1234567)' },
];

const MARGINS = [
  { value: 'normal', label: 'Normal' },
  { value: 'narrow', label: 'Narrow' },
  { value: 'wide', label: 'Wide' },
];

const ORIENTATIONS = [
  { value: 'portrait', label: 'Portrait' },
  { value: 'landscape', label: 'Landscape' },
];

const PAPER_SIZES = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'legal', label: 'Legal' },
];

const FUNCTION_LIBRARY_OPTIONS = FUNCTION_CATEGORIES.map((category) => ({
  value: `category:${category.id}`,
  label: category.label,
  description: category.functions.slice(0, 4).join(', '),
  children: category.functions.map((name) => ({ value: name, label: name })),
}));

const FREEZE_OPTIONS = [
  { value: 'freeze-column', label: 'Freeze first column', description: 'Keep column A visible while scrolling' },
  {
    value: 'freeze-row',
    label: 'Freeze top row',
    description: 'Row freezing is stored but not yet rendered',
    disabled: true,
    disabledReason: 'The grid renders frozen columns only; row freezing arrives later',
  },
  { value: 'unfreeze', label: 'Unfreeze panes', description: 'Release every frozen row and column' },
];

export { BORDER_COMMANDS, BORDER_STYLES_UI, BORDER_THICKNESS, FILL_PRESETS };

export const RIBBON_GROUPS = Object.freeze({
  home: [
    {
      id: 'home.clipboard',
      label: 'Clipboard',
      commands: [
        command('home.clipboard.paste', 'Paste', 'clipboard-paste', {
          shortcut: 'Ctrl+V',
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
        command('home.clipboard.cut', 'Cut', 'scissors', {
          shortcut: 'Ctrl+X',
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
        command('home.clipboard.copy', 'Copy', 'copy', {
          shortcut: 'Ctrl+C',
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
        planned(
          'home.clipboard.format-painter',
          'Format Painter',
          'paintbrush',
          'Format Painter needs cell formatting, which is planned for a later phase',
        ),
      ],
    },
    {
      id: 'home.font',
      label: 'Font',
      commands: [
        dropdown(
          'home.font.family',
          'Font',
          'type',
          FONT_FAMILIES.map(({ value, label }) => ({ value, label })),
          { disabledWhen: (ctx) => !ctx.hasSelection },
        ),
        dropdown(
          'home.font.size',
          'Font Size',
          'type',
          FONT_SIZES.map((size) => ({ value: String(size), label: `${size} pt` })),
          { disabledWhen: (ctx) => !ctx.hasSelection },
        ),
        command('home.font.bold', 'Bold', 'bold', {
          kind: 'toggle',
          shortcut: 'Ctrl+B',
          disabledWhen: (ctx) => !ctx.hasSelection,
          selectedWhen: (ctx) => Boolean(ctx.selectionStyle?.bold),
        }),
        command('home.font.italic', 'Italic', 'italic', {
          kind: 'toggle',
          shortcut: 'Ctrl+I',
          disabledWhen: (ctx) => !ctx.hasSelection,
          selectedWhen: (ctx) => Boolean(ctx.selectionStyle?.italic),
        }),
        command('home.font.underline', 'Underline', 'underline', {
          kind: 'toggle',
          shortcut: 'Ctrl+U',
          disabledWhen: (ctx) => !ctx.hasSelection,
          selectedWhen: (ctx) => Boolean(ctx.selectionStyle?.underline),
        }),
        command('home.font.strike', 'Strikethrough', 'strikethrough', {
          kind: 'toggle',
          disabledWhen: (ctx) => !ctx.hasSelection,
          selectedWhen: (ctx) => Boolean(ctx.selectionStyle?.strike),
        }),
        command('home.font.colour', 'Font Colour', 'palette', {
          kind: 'color',
          disabledWhen: (ctx) => !ctx.hasSelection,
          currentColor: (ctx) => ctx.selectionStyle?.fontColor || '',
        }),
        command('home.font.fill', 'Fill Colour', 'paint-bucket', {
          kind: 'color',
          disabledWhen: (ctx) => !ctx.hasSelection,
          currentColor: (ctx) => ctx.selectionStyle?.fillColor || '',
        }),
        command('home.font.borders-colour', 'Border Colour', 'border-outside', {
          kind: 'color',
          palette: 'border',
          disabledWhen: (ctx) => !ctx.hasSelection,
          currentColor: (ctx) => ctx.borderPreview?.color || '',
        }),
        command('home.font.default', 'Default', 'rotate-ccw', {
          disabledWhen: (ctx) => !ctx.hasSelection,
        }),
      ],
    },
    {
      id: 'home.borders',
      label: 'Borders',
      commands: [
        dropdown(
          'home.borders.preset',
          'Borders',
          'border-all',
          BORDER_COMMANDS.map((entry) => ({
            value: entry.id,
            label: entry.label,
          })),
          { disabledWhen: (ctx) => !ctx.hasSelection },
        ),
        dropdown(
          'home.borders.style',
          'Border Style',
          'border-inside',
          BORDER_STYLES_UI.map(({ value, label }) => ({ value, label })),
          {
            disabledWhen: (ctx) => !ctx.hasSelection,
            selectedWhen: (ctx) => ctx.borderPreview?.style || '',
          },
        ),
        dropdown(
          'home.borders.width',
          'Border Weight',
          'border-outside',
          BORDER_THICKNESS.map(({ value, label }) => ({ value: String(value), label })),
          {
            disabledWhen: (ctx) => !ctx.hasSelection,
            selectedWhen: (ctx) => String(ctx.borderPreview?.width || 1),
          },
        ),
        command('home.borders.clear', 'Clear Borders', 'border-clear', {
          disabledWhen: (ctx) => !ctx.hasSelection,
        }),
      ],
    },
    {
      id: 'home.alignment',
      label: 'Alignment',
      commands: [
        dropdown('home.alignment.horizontal', 'Horizontal', 'align-left', HORIZONTAL_ALIGNMENTS),
        dropdown('home.alignment.vertical', 'Vertical', 'align-start-vertical', VERTICAL_ALIGNMENTS),
        dropdown('home.alignment.wrap', 'Wrap', 'wrap-text', WRAP_MODES),
        command('home.alignment.indent-increase', 'Increase indent', 'move-horizontal'),
        command('home.alignment.indent-decrease', 'Decrease indent', 'move-horizontal'),
        command('home.alignment.merge', 'Merge cells', 'merge'),
        command('home.alignment.merge-centre', 'Merge & centre', 'align-center'),
        command('home.alignment.merge-across', 'Merge across rows', 'merge'),
        command('home.alignment.unmerge', 'Unmerge cells', 'split-square-horizontal'),
        command('home.alignment.autofit-rows', 'Auto-fit row height', 'rows-3'),
        command('home.alignment.autofit-columns', 'Auto-fit column width', 'table-2'),
      ],
    },
    {
      id: 'home.number',
      label: 'Number',
      commands: [
        dropdown('home.number.format', 'Number Format', 'hash', NUMBER_FORMATS),
        dropdown('home.number.currency', 'Currency', 'dollar-sign', CURRENCY_OPTIONS),
        command('home.number.percentage', 'Percentage', 'percent'),
        command('home.number.increase-decimals', 'Increase Decimals', 'hash'),
        command('home.number.decrease-decimals', 'Decrease Decimals', 'hash'),
        dropdown('home.number.date', 'Date', 'file-text', DATE_OPTIONS),
        dropdown('home.number.time', 'Time', 'history', TIME_OPTIONS),
        dropdown('home.number.grouping', 'Thousands Separator', 'move-horizontal', GROUPING_OPTIONS),
        command('home.number.custom', 'Custom Format…', 'settings-2'),
        command('home.number.clear', 'Clear Number Format', 'eraser'),
      ],
    },
    {
      id: 'home.appearance',
      label: 'Appearance',
      commands: [
        dropdown(
          'home.appearance.preset',
          'Fill Presets',
          'paint-bucket',
          FILL_PRESETS.map(({ id, label, colour }) => ({
            value: id,
            label,
            swatch: colour || 'transparent',
          })),
          { disabledWhen: (ctx) => !ctx.hasSelection },
        ),
        command('home.appearance.clear-formatting', 'Clear Formatting', 'eraser', {
          disabledWhen: (ctx) => !ctx.hasSelection,
        }),
        command('home.appearance.clear-borders', 'Reset Borders', 'border-clear', {
          disabledWhen: (ctx) => !ctx.hasSelection,
        }),
        command('home.styles.conditional', 'Conditional Formatting', 'scan-line', {
          // The manager works on the current selection, so it needs one. A rule
          // can also be created for the whole sheet from the dialog, but the
          // honest default is the cells the user has selected.
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
        planned('home.styles.cell-styles', 'Cell Styles', 'layout-template', 'Cell styles are planned for a later phase'),
      ],
    },
    {
      id: 'home.editing',
      label: 'Editing',
      commands: [
        command('home.editing.find', 'Find', 'search', {
          shortcut: 'Ctrl+F',
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
        command('home.editing.replace', 'Replace', 'replace', {
          shortcut: 'Ctrl+H',
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
        command('home.editing.clear', 'Clear', 'eraser', {
          shortcut: 'Delete',
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
      ],
    },
  ],

  insert: [
    {
      id: 'insert.tables',
      label: 'Tables',
      commands: [
        command('insert.tables.table', 'Table', 'table', {
          disabledWhen: (ctx) => !ctx.hasWorksheet || !ctx.hasSelection,
          disabledReason: 'Select the range to turn into a table',
        }),
      ],
    },
    {
      id: 'insert.charts',
      label: 'Charts',
      commands: [
        command('insert.charts.chart', 'Chart', 'bar-chart', {
          disabledWhen: (ctx) => !ctx.hasWorksheet || !ctx.hasSelection,
          disabledReason: 'Select the data to chart',
        }),
      ],
    },
    {
      id: 'insert.pivots',
      label: 'PivotTables',
      commands: [
        planned('insert.pivots.pivot', 'PivotTable', 'table-2', 'PivotTables are planned for a later phase'),
      ],
    },
    {
      id: 'insert.illustrations',
      label: 'Illustrations',
      commands: [
        planned('insert.illustrations.image', 'Image', 'image', 'Inserting images is planned for a later phase'),
      ],
    },
    {
      id: 'insert.links',
      label: 'Links',
      commands: [
        planned('insert.links.link', 'Link', 'link-2', 'Hyperlinks are planned for a later phase'),
      ],
    },
  ],

  'page-layout': [
    {
      id: 'page-layout.page-setup',
      label: 'Page Setup',
      commands: [
        plannedDropdown('page-layout.margins', 'Margins', 'ruler', MARGINS, 'Print setup is not available in VozGrid yet'),
        plannedDropdown('page-layout.orientation', 'Orientation', 'move-horizontal', ORIENTATIONS, 'Print setup is not available in VozGrid yet'),
        plannedDropdown('page-layout.paper-size', 'Paper Size', 'file-text', PAPER_SIZES, 'Print setup is not available in VozGrid yet'),
        planned('page-layout.print-area', 'Print Area', 'scan-line', 'Print setup is not available in VozGrid yet'),
        planned('page-layout.page-breaks', 'Page Breaks', 'split-square-horizontal', 'Print setup is not available in VozGrid yet'),
      ],
    },
    {
      id: 'page-layout.sheet-options',
      label: 'Sheet Options',
      commands: [
        planned('page-layout.print-gridlines', 'Print Gridlines', 'grid-3x3', 'Print setup is not available in VozGrid yet'),
      ],
    },
    {
      id: 'page-layout.print',
      label: 'Print',
      commands: [
        planned('page-layout.print-preview', 'Print Preview', 'printer', 'Printing is not available in VozGrid yet'),
      ],
    },
  ],

  formulas: [
    {
      id: 'formulas.library',
      label: 'Function Library',
      commands: [
        dropdown(
          'formulas.insert-function',
          'Insert Function',
          'sigma',
          MOST_USED_FUNCTIONS.map((name) => ({ value: name, label: name, description: `Inserts =${name}( into the formula bar` })),
          { disabledWhen: (ctx) => !ctx.hasWorksheet },
        ),
        dropdown(
          'formulas.function-library',
          'Function Library',
          'list-tree',
          FUNCTION_LIBRARY_OPTIONS,
          { disabledWhen: (ctx) => !ctx.hasWorksheet },
        ),
        dropdown(
          'formulas.recently-used',
          'Recently Used',
          'history',
          [],
          {
            disabledWhen: (ctx) => ctx.recentlyUsedFunctions.length === 0,
            disabledReason: 'Insert a function to build your recent list',
            optionsFromContext: (ctx) => ctx.recentlyUsedFunctions.map((name) => ({
              value: name,
              label: name,
              description: 'Recently inserted',
            })),
          },
        ),
      ],
    },
    {
      id: 'formulas.calculation',
      label: 'Calculation',
      commands: [
        command('formulas.calculate-now', 'Calculate Now', 'refresh-cw', {
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
        planned(
          'formulas.calculation-options',
          'Calculation Options',
          'settings-2',
          'VozGrid recalculates formulas on the server after every edit, so manual calculation modes do not apply',
        ),
      ],
    },
    {
      id: 'formulas.auditing',
      label: 'Formula Auditing',
      commands: [
        planned('formulas.trace-precedents', 'Trace Precedents', 'scan-line', 'Formula tracing is planned for a later phase'),
        planned('formulas.trace-dependents', 'Trace Dependents', 'scan-line', 'Formula tracing is planned for a later phase'),
        planned('formulas.show-formulas', 'Show Formulas', 'braces', 'Toggling formula display is planned for a later phase'),
      ],
    },
  ],

  data: [
    {
      id: 'data.sort-filter',
      label: 'Sort & Filter',
      commands: [
        command('data.sort-asc', 'Sort Ascending', 'arrow-up-az', {
          disabledWhen: (ctx) => !ctx.hasActiveColumn,
        }),
        command('data.sort-desc', 'Sort Descending', 'arrow-down-az', {
          disabledWhen: (ctx) => !ctx.hasActiveColumn,
        }),
        command('data.filter', 'Filter', 'filter', {
          disabledWhen: (ctx) => !ctx.hasActiveColumn,
        }),
        command('data.clear-filters', 'Clear Filters', 'filter-x', {
          disabledWhen: (ctx) => !ctx.filtersActive && !ctx.sortActive,
        }),
      ],
    },
    {
      id: 'data.queries',
      label: 'Queries',
      commands: [
        command('data.refresh', 'Refresh', 'refresh-cw', {
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
      ],
    },
    {
      id: 'data.tools',
      label: 'Data Tools',
      commands: [
        planned('data.remove-duplicates', 'Remove Duplicates', 'rows-3', 'Duplicate removal is planned for a later phase'),
        command('data.validation', 'Data Validation', 'list-checks', {
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
      ],
    },
  ],

  review: [
    {
      id: 'review.notes',
      label: 'Notes',
      commands: [
        planned('review.notes.note', 'New Note', 'sticky-note', 'Notes are planned for a later phase'),
        planned('review.comments.comment', 'New Comment', 'message-square', 'Comments are planned for a later phase'),
      ],
    },
    {
      id: 'review.protect',
      label: 'Protect',
      commands: [
        planned('review.protect-sheet', 'Protect Sheet', 'lock', 'Sheet protection is planned for a later phase'),
        planned('review.protect-workbook', 'Protect Workbook', 'lock-keyhole', 'Workbook protection is planned for a later phase'),
      ],
    },
    {
      id: 'review.changes',
      label: 'Changes',
      commands: [
        planned('review.show-changes', 'Show Changes', 'history', 'Change history is planned for a later phase'),
      ],
    },
  ],

  view: [
    {
      id: 'view.workbook-views',
      label: 'Workbook Views',
      commands: [
        command('view.normal-view', 'Normal', 'monitor-play', {
          kind: 'radio',
          selectedWhen: (ctx) => ctx.viewMode === 'normal',
        }),
        command('view.page-layout-view', 'Page Layout', 'layout-template', {
          kind: 'radio',
          disabled: true,
          disabledReason: 'Only Normal view is available in VozGrid today',
        }),
        command('view.page-break-view', 'Page Break Preview', 'split-square-horizontal', {
          kind: 'radio',
          disabled: true,
          disabledReason: 'Only Normal view is available in VozGrid today',
        }),
      ],
    },
    {
      id: 'view.show',
      label: 'Show',
      commands: [
        command('view.gridlines', 'Gridlines', 'grid-3x3', {
          kind: 'toggle',
          selectedWhen: (ctx) => ctx.gridlines,
        }),
        command('view.formula-bar', 'Formula Bar', 'eye', {
          kind: 'toggle',
          selectedWhen: (ctx) => ctx.formulaBarVisible,
        }),
      ],
    },
    {
      id: 'view.freeze',
      label: 'Freeze',
      commands: [
        dropdown('view.freeze-panes', 'Freeze Panes', 'pin', FREEZE_OPTIONS, {
          disabledWhen: (ctx) => !ctx.hasWorksheet,
        }),
      ],
    },
    {
      id: 'view.zoom',
      label: 'Zoom',
      commands: [
        planned('view.zoom-in', 'Zoom In', 'zoom-in', 'Zoom needs grid render changes that are planned for a later phase'),
        planned('view.zoom-out', 'Zoom Out', 'zoom-out', 'Zoom needs grid render changes that are planned for a later phase'),
        planned('view.zoom-to-selection', 'Zoom to Selection', 'maximize-2', 'Zoom needs grid render changes that are planned for a later phase'),
      ],
    },
  ],
});

/** Returns the configured groups for a tab id (empty array when unknown). */
export function groupsForTab(tabId) {
  return RIBBON_GROUPS[tabId] || [];
}

/** Every command in the ribbon, flattened, for tests and audits. */
export function allCommands() {
  return Object.entries(RIBBON_GROUPS).flatMap(([tabId, groups]) =>
    groups.flatMap((group) => group.commands.map((entry) => ({ tabId, groupId: group.id, command: entry }))),
  );
}

export default RIBBON_GROUPS;
