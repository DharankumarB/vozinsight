import { normalizeDateValue } from './filterEngine.js';
import { ruleError } from './ruleError.js';

/**
 * Conditional formatting rules (Phase 3.7, Feature B).
 *
 * A conditional formatting rule is presentation that depends on a value: "this
 * cell turns red when its value is over 5000". It is deliberately kept apart
 * from the permanent style in `DatasetRow.formatting`:
 *
 *   - a permanent style is what the user applied, and is stored;
 *   - a conditional rule is what the value implies, and is computed on read.
 *
 * Nothing here writes to a row. A rule never changes a value, never edits a
 * formula, and never mutates the stored style — it produces a style *overlay*
 * that the renderer applies on top of the permanent one. That is what makes
 * "rules do not overwrite permanent cell formatting" true in the only sense that
 * matters for data integrity: the stored formatting is exactly as it was.
 *
 * Rules are addressed by column name and by the row's immutable `rowIndex`, the
 * same two identifiers `formatting`, `mergedRanges` and `dataValidations`
 * already use. A rule therefore cannot drift when rows are sorted or filtered,
 * because sorting moves data and never moves `rowIndex`.
 */

export const CONDITIONAL_RULE_TYPES = Object.freeze([
  'greaterThan',
  'lessThan',
  'equalTo',
  'notEqualTo',
  'between',
  'duplicate',
  'unique',
  'textContains',
  'textNotContains',
  'beginsWith',
  'endsWith',
  'blank',
  'nonBlank',
]);

/** Types that compare a value against one or two bounds. */
export const COMPARISON_RULE_TYPES = Object.freeze(['greaterThan', 'lessThan', 'equalTo', 'notEqualTo', 'between']);

/** Types that need no operand at all. */
export const VALUE_FREE_RULE_TYPES = Object.freeze(['duplicate', 'unique', 'blank', 'nonBlank']);

/** Types that compare text. */
export const TEXT_RULE_TYPES = Object.freeze(['textContains', 'textNotContains', 'beginsWith', 'endsWith']);

export const MAX_CONDITIONAL_RULES = 200;
export const MAX_CONDITIONAL_RANGE_CELLS = 200000;
export const MAX_STYLE_OVERRIDE_KEYS = 16;

/**
 * The style properties a conditional rule may set.
 *
 * Deliberately narrower than the full permanent style model. A conditional rule
 * that could set column widths or a number format would make the worksheet's
 * layout depend on its contents, which is a different and much more surprising
 * feature than "highlight cells that match".
 */
export const CONDITIONAL_STYLE_KEYS = Object.freeze([
  'fillColor',
  'fontColor',
  'bold',
  'italic',
  'underline',
  'strikethrough',
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBlankValue(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

function asNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function asDayNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const day = normalizeDateValue(value, { allowSerial: true });
  return day === null || day === undefined ? null : day;
}

function sameText(left, right) {
  return String(left ?? '').trim().toLowerCase() === String(right ?? '').trim().toLowerCase();
}

/**
 * Evaluates a single-value rule against one value.
 *
 * @param {object} rule A sanitised rule.
 * @param {*} value
 * @returns {boolean}
 */
export function matchesConditionalRule(rule, value) {
  if (!isPlainObject(rule)) return false;

  switch (rule.type) {
    case 'blank':
      return isBlankValue(value);
    case 'nonBlank':
      return !isBlankValue(value);

    case 'duplicate':
    case 'unique':
      // These are range properties, not value properties, and are resolved by
      // `evaluateConditionalFormatting`. A single-value call cannot answer them.
      return false;

    case 'textContains':
      return String(value ?? '').toLowerCase().includes(String(rule.value1 ?? '').toLowerCase());
    case 'textNotContains':
      return !String(value ?? '').toLowerCase().includes(String(rule.value1 ?? '').toLowerCase());
    case 'beginsWith':
      return String(value ?? '').toLowerCase().startsWith(String(rule.value1 ?? '').toLowerCase());
    case 'endsWith':
      return String(value ?? '').toLowerCase().endsWith(String(rule.value1 ?? '').toLowerCase());

    default:
      break;
  }

  const domain = rule.domain || 'number';
  let a = value;
  let b = rule.value1;
  if (domain === 'number') {
    a = asNumber(value);
    b = asNumber(rule.value1);
    if (a === null || b === null) return false;
  } else if (domain === 'day') {
    a = asDayNumber(value);
    b = asDayNumber(rule.value1);
    if (a === null || b === null) return false;
  } else {
    a = String(value ?? '').toLowerCase();
    b = String(rule.value1 ?? '').toLowerCase();
  }

  switch (rule.type) {
    case 'greaterThan': return a > b;
    case 'lessThan': return a < b;
    // `a` and `b` are already in the rule's domain, so equality is plain
    // equality — lowercased for text, numeric or a day number otherwise.
    case 'equalTo': return a === b;
    case 'notEqualTo': return a !== b;
    case 'between': {
      const high = domain === 'number' ? asNumber(rule.value2) : asDayNumber(rule.value2);
      if (high === null) return false;
      // `b` was read from value1 above, so it is already in the domain.
      return a >= Math.min(b, high) && a <= Math.max(b, high);
    }
    default:
      return false;
  }
}

/**
 * Sanitises the style a rule may apply.
 *
 * Only the documented keys survive, so a rule cannot smuggle in a property the
 * renderer does not understand or that would change layout rather than
 * appearance.
 *
 * @param {object} style
 * @returns {object}
 */
export function sanitizeConditionalStyle(style) {
  if (!isPlainObject(style)) return {};
  const clean = {};
  let count = 0;
  for (const key of CONDITIONAL_STYLE_KEYS) {
    if (!(key in style)) continue;
    const value = style[key];
    if (value === null || value === undefined || value === '') continue;
    if (count >= MAX_STYLE_OVERRIDE_KEYS) break;
    if (key === 'bold' || key === 'italic' || key === 'underline' || key === 'strikethrough') {
      if (typeof value !== 'boolean') continue;
      clean[key] = value;
      count += 1;
      continue;
    }
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed === '') continue;
    // A colour is either a hex literal or a CSS colour name. Anything else is
    // refused rather than passed to the renderer, which would otherwise receive
    // an arbitrary string inside a style attribute.
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) {
      clean[key] = trimmed;
      count += 1;
    } else if (/^[a-z]+$/i.test(trimmed) && trimmed.length <= 32) {
      clean[key] = trimmed;
      count += 1;
    }
  }
  return clean;
}

/**
 * Sanitises one rule definition.
 *
 * @param {object} rule
 * @param {string[]} columns
 * @param {number} priority Defaults to the position in the list.
 * @returns {object}
 */
export function sanitizeConditionalRule(rule, columns = [], priority = 1) {
  if (!isPlainObject(rule)) throw ruleError('A conditional formatting rule must be an object.');
  const id = typeof rule.id === 'string' && rule.id.trim() !== '' ? rule.id.trim() : null;
  if (!id) throw ruleError('A conditional formatting rule needs an id.');
  if (id.length > 64) throw ruleError('A conditional formatting rule id may be at most 64 characters.');

  if (!CONDITIONAL_RULE_TYPES.includes(rule.type)) {
    throw ruleError(`Conditional formatting type must be one of: ${CONDITIONAL_RULE_TYPES.join(', ')}.`);
  }

  const startRow = Number(rule.startRow);
  const endRow = Number(rule.endRow);
  if (!Number.isInteger(startRow) || !Number.isInteger(endRow) || startRow < 0 || endRow < startRow) {
    throw ruleError('A conditional formatting rule needs a valid row range.');
  }
  if (typeof rule.startColumn !== 'string' || typeof rule.endColumn !== 'string') {
    throw ruleError('A conditional formatting rule needs a column range.');
  }
  const from = columns.indexOf(rule.startColumn);
  const to = columns.indexOf(rule.endColumn);
  if (from === -1 || to === -1) throw ruleError('A conditional formatting rule refers to a column that is not in this sheet.');
  if (from > to) throw ruleError('A conditional formatting rule start column must not come after its end column.');
  if ((endRow - startRow + 1) * (to - from + 1) > MAX_CONDITIONAL_RANGE_CELLS) {
    throw ruleError(`A conditional formatting rule may cover at most ${MAX_CONDITIONAL_RANGE_CELLS} cells.`);
  }

  const clean = {
    id,
    startRow,
    endRow,
    startColumn: rule.startColumn,
    endColumn: rule.endColumn,
    type: rule.type,
    priority: Number.isFinite(Number(rule.priority)) ? Number(rule.priority) : priority,
    stopIfTrue: rule.stopIfTrue === true,
    style: sanitizeConditionalStyle(rule.style),
  };

  if (COMPARISON_RULE_TYPES.includes(rule.type)) {
    if (!['number', 'day', 'text'].includes(rule.domain)) {
      throw ruleError('A comparison rule needs a domain of number, day or text.');
    }
    clean.domain = rule.domain;
    clean.value1 = rule.value1 ?? null;
    if (rule.type === 'between') clean.value2 = rule.value2 ?? null;
  } else if (TEXT_RULE_TYPES.includes(rule.type)) {
    clean.value1 = String(rule.value1 ?? '');
  }

  if (Object.keys(clean.style).length === 0) {
    throw ruleError('A conditional formatting rule needs at least one style property to apply.');
  }
  return clean;
}

/**
 * Sanitises a whole rule list, assigning a deterministic priority order.
 *
 * Duplicate ids are rejected: two rules with one id would make the list
 * impossible to edit or delete.
 */
export function sanitizeConditionalRules(rules, columns = []) {
  if (rules === null || rules === undefined) return [];
  if (!Array.isArray(rules)) throw ruleError('Conditional formatting rules must be a list.');
  if (rules.length > MAX_CONDITIONAL_RULES) {
    throw ruleError(`At most ${MAX_CONDITIONAL_RULES} conditional formatting rules may be defined on one worksheet.`);
  }
  const seen = new Set();
  const clean = [];
  rules.forEach((rule, index) => {
    const normalised = sanitizeConditionalRule(rule, columns, index + 1);
    if (seen.has(normalised.id)) throw ruleError(`A conditional formatting rule with the id "${normalised.id}" already exists.`);
    seen.add(normalised.id);
    clean.push(normalised);
  });
  return clean;
}

/** Does a rule cover this cell? Same addressing as validation and formatting. */
export function conditionalRuleCovers(rule, column, rowIndex, columns = []) {
  if (!isPlainObject(rule)) return false;
  if (!Number.isInteger(rowIndex)) return false;
  if (rowIndex < rule.startRow || rowIndex > rule.endRow) return false;
  const from = columns.indexOf(rule.startColumn);
  const to = columns.indexOf(rule.endColumn);
  const at = columns.indexOf(column);
  if (from === -1 || to === -1 || at === -1) return false;
  return at >= Math.min(from, to) && at <= Math.max(from, to);
}

/**
 * Resolves every rule against the worksheet, returning the style overlay.
 *
 * The result is a `Map` keyed `"rowIndex:column"` whose value is the merged
 * style from every matching rule, in priority order. A `stopIfTrue` rule ends
 * the chain for that cell, so a later rule cannot add to it.
 *
 * Only cells inside a rule's range are visited, and duplicate/unique are resolved
 * once per column range rather than once per cell — the two cases that would
 * otherwise make this quadratic.
 *
 * @param {object} input
 * @param {object[]} input.rules Sanitised rules.
 * @param {string[]} input.columns
 * @param {Array<{rowIndex:number,rowData:object}>} input.rows
 * @returns {Map<string, object>}
 */
export function evaluateConditionalFormatting({ rules = [], columns = [], rows = [], countRows = null }) {
  const overlay = new Map();
  if (!Array.isArray(rules) || rules.length === 0) return overlay;

  // Duplicate and unique are properties of a *range*, not of a cell: a value is
  // only a duplicate because another cell in the same range holds it. Counting
  // over the visible page alone would therefore flag a value as unique when its
  // twin sits on the next page. `countRows` lets the caller supply the whole
  // range for counting while matching stays on the page, which keeps the cost
  // proportional to what is rendered.
  const counting = Array.isArray(countRows) ? countRows : rows;

  const ordered = [...rules].sort((left, right) => {
    if (left.priority !== right.priority) return left.priority - right.priority;
    return String(left.id).localeCompare(String(right.id));
  });

  // Resolve the range-level rules once per column, not once per cell.
  const rangeCounts = new Map();
  const countsFor = (rule, column) => {
    const key = `${rule.id}:${column}`;
    if (rangeCounts.has(key)) return rangeCounts.get(key);
    const counts = new Map();
    for (const row of counting) {
      if (row.rowIndex < rule.startRow || row.rowIndex > rule.endRow) continue;
      const value = row.rowData ? row.rowData[column] : null;
      if (isBlankValue(value)) continue;
      const token = typeof value === 'string' ? value.trim().toLowerCase() : String(value);
      counts.set(token, (counts.get(token) || 0) + 1);
    }
    rangeCounts.set(key, counts);
    return counts;
  };

  for (const row of rows) {
    // Cells a stopIfTrue rule has already claimed. Lower-priority rules must not
    // add to them, which is what "stop if true" means in a spreadsheet.
    const stopped = new Set();
    for (const rule of ordered) {
      if (row.rowIndex < rule.startRow || row.rowIndex > rule.endRow) continue;
      const from = Math.min(columns.indexOf(rule.startColumn), columns.indexOf(rule.endColumn));
      const to = Math.max(columns.indexOf(rule.startColumn), columns.indexOf(rule.endColumn));
      // A rule whose column no longer exists covers nothing. Without this guard
      // indexOf would return -1 and the range would silently slide onto other
      // columns — a stale rule painting cells it was never meant to reach.
      if (from === -1 || to === -1) continue;
      for (let index = from; index <= to; index += 1) {
        const column = columns[index];
        if (!column) continue;
        const key = `${row.rowIndex}:${column}`;
        if (stopped.has(key)) continue;
        const value = row.rowData ? row.rowData[column] : null;

        let matched = false;
        if (rule.type === 'duplicate' || rule.type === 'unique') {
          if (!isBlankValue(value)) {
            const counts = countsFor(rule, column);
            const token = typeof value === 'string' ? value.trim().toLowerCase() : String(value);
            const count = counts.get(token) || 0;
            matched = rule.type === 'duplicate' ? count > 1 : count === 1;
          }
        } else {
          matched = matchesConditionalRule(rule, value);
        }
        if (!matched) continue;

        // `ordered` runs highest priority first, and the spread puts the
        // already-accumulated style last so a property set by a higher-priority
        // rule is never overwritten by a lower-priority one.
        const existing = overlay.get(key) || {};
        overlay.set(key, { ...rule.style, ...existing });
        if (rule.stopIfTrue) stopped.add(key);
      }
    }
  }
  return overlay;
}

/**
 * Layers a conditional overlay on top of a permanent style.
 *
 * The permanent style is the base and the overlay wins for the properties it
 * sets, which is what a spreadsheet user expects: a matching rule is visible.
 * The permanent style object is never mutated.
 *
 * @param {object} permanent The stored style, possibly empty.
 * @param {object} overlay The computed conditional style, possibly empty.
 * @returns {object} A new object.
 */
export function mergeConditionalStyle(permanent, overlay) {
  const base = isPlainObject(permanent) ? permanent : {};
  const extra = isPlainObject(overlay) ? overlay : {};
  if (Object.keys(extra).length === 0) return { ...base };
  return { ...base, ...extra };
}
