/**
 * The client half of the Phase 3.7 worksheet-metadata contract.
 *
 * One module holds the option lists and the payload builders shared by the ribbon,
 * the dialogs and the grid, so a rule type, a chart type or a table preset is named
 * in exactly one place. The dialog and the grid cannot then disagree about what a
 * rule means.
 *
 * **The server stays authoritative.** Nothing here writes anything; these are the
 * shapes the server's sanitizers accept. `validateTable`, `validateChart`,
 * `validateConditionalRule` and `validateValidationRule` exist to give the user a
 * message *before* the round trip, and they mirror the server's rules rather than
 * replacing them. Where a rule is only enforced server-side (a table overlapping
 * another table, for instance) the dialog shows the server's error instead of
 * guessing, because guessing wrong either blocks a valid action or lets an invalid
 * one through.
 *
 * There is deliberately no custom-formula validation. The backend has no such rule
 * type — evaluating one safely would need a capability the formula engine does not
 * have — so offering an input here would be a control that cannot work.
 */

/** Table presets, mirroring `TABLE_STYLE_PRESETS` on the server. */
export const TABLE_STYLES = Object.freeze([
  { value: 'none', label: 'None' },
  { value: 'light1', label: 'Light 1' },
  { value: 'light2', label: 'Light 2' },
  { value: 'light3', label: 'Light 3' },
  { value: 'medium1', label: 'Medium 1' },
  { value: 'medium2', label: 'Medium 2' },
  { value: 'medium3', label: 'Medium 3' },
  { value: 'dark1', label: 'Dark 1' },
  { value: 'dark2', label: 'Dark 2' },
  { value: 'dark3', label: 'Dark 3' },
]);

/** Chart types, mirroring `CHART_TYPES` on the server. */
export const CHART_TYPES = Object.freeze([
  { value: 'column', label: 'Column' },
  { value: 'bar', label: 'Bar' },
  { value: 'line', label: 'Line' },
  { value: 'pie', label: 'Pie' },
  { value: 'area', label: 'Area' },
  { value: 'scatter', label: 'Scatter' },
]);

/**
 * Rule types, grouped by what they need as an operand.
 *
 * - `comparison` needs a domain (number / day / text) and one or two bounds;
 * - `text` needs a text operand;
 * - `unary` needs nothing at all.
 */
export const CONDITIONAL_RULE_GROUPS = Object.freeze({
  comparison: ['greaterThan', 'lessThan', 'equalTo', 'notEqualTo', 'between'],
  text: ['textContains', 'textNotContains', 'beginsWith', 'endsWith'],
  unary: ['duplicate', 'unique', 'blank', 'nonBlank'],
});

/** Every conditional rule type with a human label, in the server's order. */
export const CONDITIONAL_RULE_TYPES = Object.freeze([
  { value: 'greaterThan', label: 'Greater than', group: 'comparison' },
  { value: 'lessThan', label: 'Less than', group: 'comparison' },
  { value: 'equalTo', label: 'Equal to', group: 'comparison' },
  { value: 'notEqualTo', label: 'Not equal to', group: 'comparison' },
  { value: 'between', label: 'Between', group: 'comparison' },
  { value: 'duplicate', label: 'Duplicate values', group: 'unary' },
  { value: 'unique', label: 'Unique values', group: 'unary' },
  { value: 'textContains', label: 'Text that contains', group: 'text' },
  { value: 'textNotContains', label: 'Text that does not contain', group: 'text' },
  { value: 'beginsWith', label: 'Text that begins with', group: 'text' },
  { value: 'endsWith', label: 'Text that ends with', group: 'text' },
  { value: 'blank', label: 'Blank', group: 'unary' },
  { value: 'nonBlank', label: 'Not blank', group: 'unary' },
]);

/** The domain a comparison rule uses. */
export const CONDITIONAL_DOMAINS = Object.freeze([
  { value: 'number', label: 'Numbers' },
  { value: 'day', label: 'Dates' },
  { value: 'text', label: 'Text' },
]);

/** The style properties a conditional rule may set, mirroring the server. */
export const CONDITIONAL_STYLE_KEYS = Object.freeze([
  'fillColor',
  'fontColor',
  'bold',
  'italic',
  'underline',
  'strikethrough',
]);

/** Validation types with a human label and what operand they need. */
export const VALIDATION_TYPES = Object.freeze([
  { value: 'any', label: 'Any value', needsOperand: false, operandKind: null },
  { value: 'whole', label: 'Whole number', needsOperand: true, operandKind: 'number' },
  { value: 'decimal', label: 'Decimal', needsOperand: true, operandKind: 'number' },
  { value: 'date', label: 'Date', needsOperand: true, operandKind: 'date' },
  { value: 'textLength', label: 'Text length', needsOperand: true, operandKind: 'number' },
  { value: 'list', label: 'List (dropdown)', needsOperand: true, operandKind: 'list' },
]);

/** Validation operators with a human label. */
export const VALIDATION_OPERATORS = Object.freeze([
  { value: 'greaterThan', label: 'Greater than' },
  { value: 'lessThan', label: 'Less than' },
  { value: 'equalTo', label: 'Equal to' },
  { value: 'notEqualTo', label: 'Not equal to' },
  { value: 'between', label: 'Between' },
  { value: 'notBetween', label: 'Not between' },
]);

/** Operators that need a second bound. */
export const BETWEEN_OPERATORS = Object.freeze(['between', 'notBetween']);

/** Error styles, mirroring `ERROR_STYLES` on the server. */
export const VALIDATION_ERROR_STYLES = Object.freeze([
  { value: 'stop', label: 'Stop', description: 'Rejects the value.' },
  { value: 'warning', label: 'Warning', description: 'Warns, and lets the user continue.' },
  { value: 'information', label: 'Information', description: 'Informs, and lets the user continue.' },
]);

/** The label for a rule type, or the raw value when it is unknown. */
export function conditionalRuleLabel(type) {
  return CONDITIONAL_RULE_TYPES.find((entry) => entry.value === type)?.label || String(type || '');
}

/** The label for a validation type. */
export function validationTypeLabel(type) {
  return VALIDATION_TYPES.find((entry) => entry.value === type)?.label || String(type || '');
}

/** The label for an operator. */
export function operatorLabel(operator) {
  return VALIDATION_OPERATORS.find((entry) => entry.value === operator)?.label || String(operator || '');
}

/** The group a conditional rule belongs to. */
export function conditionalRuleGroup(type) {
  return CONDITIONAL_RULE_TYPES.find((entry) => entry.value === type)?.group || null;
}

/**
 * A short, human-readable description of a range, for the rule lists.
 *
 * Column labels are spreadsheet letters, which is what the grid header shows, so
 * the description matches what the user is looking at.
 */
export function describeRange(range) {
  if (!range) return '';
  const { startRow, endRow, startColumn, endColumn } = range;
  return `${startColumn}${startRow + 1}:${endColumn}${endRow + 1}`;
}

/**
 * The range a rule or definition covers, in display terms.
 *
 * A single-cell range collapses to one cell reference rather than `A1:A1`.
 */
export function describeCellOrRange(range) {
  if (!range) return '';
  if (range.startRow === range.endRow && range.startColumn === range.endColumn) {
    return `${range.startColumn}${range.startRow + 1}`;
  }
  return describeRange(range);
}

/**
 * Builds a fresh rule id.
 *
 * Ids must be unique within a worksheet and stable, because rules are addressed by
 * id when the server merges and deletes them. A random suffix is enough: the
 * worksheet-scoped list is short, and an id never has to be guessed.
 *
 * @param {string} prefix
 * @returns {string}
 */
export function newRuleId(prefix) {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}

/** The style defaults for a new conditional rule. */
export function emptyConditionalStyle() {
  return { fillColor: '', fontColor: '', bold: false, italic: false, underline: false, strikethrough: false };
}

/**
 * Strips a conditional style down to the properties that are actually set.
 *
 * The server refuses a rule whose style is empty, so a rule with every box
 * unticked cannot be created — and a rule that only ever sets `bold: false` is
 * meaningless, so false and empty are dropped.
 *
 * @param {object} style
 * @returns {object}
 */
export function conditionalStylePayload(style) {
  const payload = {};
  if (style.fillColor) payload.fillColor = style.fillColor;
  if (style.fontColor) payload.fontColor = style.fontColor;
  for (const key of ['bold', 'italic', 'underline', 'strikethrough']) {
    if (style[key] === true) payload[key] = true;
  }
  return payload;
}

/**
 * A short description of what a conditional style actually changes.
 *
 * Used as the sample text inside the style preview, so the preview says what it is
 * showing rather than rendering an empty coloured box that could be anything.
 *
 * @param {object} style
 * @returns {string}
 */
export function conditionalStyleLabel(style) {
  if (!style) return 'No formatting';
  const parts = [];
  if (style.fillColor) parts.push('Fill');
  if (style.fontColor) parts.push('Text colour');
  if (style.bold) parts.push('Bold');
  if (style.italic) parts.push('Italic');
  if (style.underline) parts.push('Underline');
  if (style.strikethrough) parts.push('Strikethrough');
  return parts.length === 0 ? 'No formatting' : parts.join(' · ');
}

/**
 * Validates a conditional formatting rule before it is sent.
 *
 * @returns {{ok:boolean, message:string}}
 */
export function validateConditionalRule(rule) {
  if (!rule) return { ok: false, message: 'No rule to validate.' };
  if (!rule.type) return { ok: false, message: 'Choose a rule type.' };
  const group = conditionalRuleGroup(rule.type);
  // An unknown type would otherwise fall through every group check and reach the
  // server, which refuses it — the user would see a server error for something the
  // dialog could have named.
  if (!group) return { ok: false, message: 'Choose a rule type.' };
  if (group === 'comparison') {
    if (!['number', 'day', 'text'].includes(rule.domain)) {
      return { ok: false, message: 'Choose whether the comparison is against numbers, dates or text.' };
    }
    if (rule.domain === 'text' && rule.value1 !== '' && rule.value1 !== null && rule.value1 !== undefined) {
      return { ok: false, message: 'A text comparison must use a text rule type, not a number comparison.' };
    }
    if (rule.type === 'between' && (rule.value1 === '' || rule.value2 === '')) {
      return { ok: false, message: 'A between rule needs both bounds.' };
    }
    if (rule.type !== 'between' && (rule.value1 === '' || rule.value1 === null || rule.value1 === undefined)) {
      return { ok: false, message: 'This rule needs a value to compare against.' };
    }
  }
  if (group === 'text' && String(rule.value1 || '') === '') {
    return { ok: false, message: 'This rule needs the text to look for.' };
  }
  if (Object.keys(conditionalStylePayload(rule.style)).length === 0) {
    return { ok: false, message: 'A rule must change at least one style property.' };
  }
  return { ok: true, message: '' };
}

/**
 * Validates a data validation rule before it is sent.
 *
 * @returns {{ok:boolean, message:string}}
 */
export function validateValidationRule(rule) {
  if (!rule) return { ok: false, message: 'No rule to validate.' };
  const type = VALIDATION_TYPES.find((entry) => entry.value === rule.type);
  if (!type) return { ok: false, message: 'Choose a validation type.' };
  if (type.operandKind === 'list') {
    const values = splitListValues(rule.listSource);
    if (values.length === 0) return { ok: false, message: 'A list rule needs at least one value.' };
    return { ok: true, message: '' };
  }
  if (!type.needsOperand) return { ok: true, message: '' };
  if (!VALIDATION_OPERATORS.some((entry) => entry.value === rule.operator)) {
    return { ok: false, message: 'Choose an operator.' };
  }
  if (rule.value1 === '' || rule.value1 === null || rule.value1 === undefined) {
    return { ok: false, message: 'This rule needs a value to compare against.' };
  }
  if (BETWEEN_OPERATORS.includes(rule.operator) && (rule.value2 === '' || rule.value2 === null || rule.value2 === undefined)) {
    return { ok: false, message: 'This operator needs both bounds.' };
  }
  return { ok: true, message: '' };
}

/**
 * Splits a comma-separated list source into the values the server expects.
 *
 * Empty entries are dropped rather than sent as empty strings, because an empty
 * option in a dropdown is a bug the user did not write.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function splitListValues(source) {
  return String(source || '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
}

/**
 * Validates a table before it is sent.
 *
 * Overlap with another table is checked by the server, not here: the client holds
 * the same list, so it *could* check, but the server's message is the one that
 * must be trusted and showing a locally-invented message would risk disagreeing
 * with it.
 *
 * @returns {{ok:boolean, message:string}}
 */
export function validateTable(table) {
  if (!table) return { ok: false, message: 'No table to validate.' };
  const name = String(table.name || '').trim();
  if (name === '') return { ok: false, message: 'A table needs a name.' };
  if (name.length > 255) return { ok: false, message: 'A table name may be at most 255 characters.' };
  // A table name cannot look like a cell reference, because it would collide with
  // the address syntax the formula engine already reserves.
  if (/^[A-Za-z]+[0-9]+$/.test(name)) {
    return { ok: false, message: 'A table name cannot look like a cell reference, such as A1.' };
  }
  return { ok: true, message: '' };
}

/**
 * Validates a chart before it is sent.
 *
 * @returns {{ok:boolean, message:string}}
 */
export function validateChart(chart) {
  if (!chart) return { ok: false, message: 'No chart to validate.' };
  if (!CHART_TYPES.some((entry) => entry.value === chart.type)) {
    return { ok: false, message: 'Choose a chart type.' };
  }
  if (!chart.categoryColumn) return { ok: false, message: 'A chart needs a category column.' };
  if (!Array.isArray(chart.valueColumns) || chart.valueColumns.length === 0) {
    return { ok: false, message: 'A chart needs at least one value column.' };
  }
  if (chart.valueColumns.includes(chart.categoryColumn)) {
    return { ok: false, message: 'A value series cannot be the same column as the category axis.' };
  }
  return { ok: true, message: '' };
}

/**
 * The chart series a chart would draw from a set of rows.
 *
 * This is the client half of the server's `extractChartPoints`, and the rule that
 * matters is identical: **a blank or non-numeric cell is skipped and counted, never
 * drawn as zero.** A chart that plotted an empty cell as zero would be inventing a
 * value the user never typed, and the lie would be invisible.
 *
 * @param {object} chart a sanitised chart definition
 * @param {Array<{rowIndex:number,rowData:object}>} rows loaded worksheet rows
 * @returns {{points: Array, skipped: number, total: number}}
 */
export function extractChartPoints(chart, rows) {
  const points = [];
  let skipped = 0;
  let total = 0;
  if (!chart) return { points, skipped, total };
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row.rowIndex < chart.startRow || row.rowIndex > chart.endRow) continue;
    total += 1;
    const data = row.rowData || {};
    const categoryRaw = data[chart.categoryColumn];
    const category = categoryRaw === null || categoryRaw === undefined || categoryRaw === ''
      ? ''
      : String(categoryRaw);
    const values = {};
    let anyValue = false;
    for (const column of chart.valueColumns || []) {
      const raw = data[column];
      let number = null;
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        number = raw;
      } else if (typeof raw === 'string' && raw.trim() !== '') {
        const parsed = Number(raw.trim());
        if (Number.isFinite(parsed)) number = parsed;
      }
      values[column] = number;
      if (number !== null) anyValue = true;
    }
    if (!anyValue) {
      skipped += 1;
      continue;
    }
    points.push({ category, values, rowIndex: row.rowIndex });
  }
  return { points, skipped, total };
}

/**
 * The rows a chart's points occupy, so the dialog can say what it will draw.
 *
 * @returns {string}
 */
export function describeChartCoverage(chart, rows) {
  const { points, skipped } = extractChartPoints(chart, rows);
  if (points.length === 0) return 'No plottable values in this range.';
  return `${points.length} row${points.length === 1 ? '' : 's'}${skipped ? ` · ${skipped} blank skipped` : ''}`;
}
