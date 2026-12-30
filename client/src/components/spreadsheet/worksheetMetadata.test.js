/**
 * The client half of the Phase 3.7 metadata contract.
 *
 * These tests exist because the client and the server must agree on what a rule
 * means, and the failure mode when they disagree is a dialog that produces a
 * payload the server refuses — which reads to the user as "the feature is broken"
 * rather than as a mismatched contract.
 */
import { describe, expect, it } from 'vitest';

import {
  CHART_TYPES,
  CONDITIONAL_RULE_GROUPS,
  CONDITIONAL_RULE_TYPES,
  CONDITIONAL_STYLE_KEYS,
  TABLE_STYLES,
  VALIDATION_ERROR_STYLES,
  VALIDATION_OPERATORS,
  VALIDATION_TYPES,
  conditionalRuleGroup,
  conditionalStylePayload,
  describeCellOrRange,
  describeChartCoverage,
  describeRange,
  extractChartPoints,
  operatorLabel,
  splitListValues,
  validateChart,
  validateConditionalRule,
  validateTable,
  validateValidationRule,
  validationTypeLabel,
} from './worksheetMetadata.js';

const COLUMNS = ['City', 'Premium', 'Status', 'Joined'];

describe('the metadata contract matches the server', () => {
  it('exposes all 13 conditional rule types the server supports', () => {
    expect(CONDITIONAL_RULE_TYPES).toHaveLength(13);
    const values = CONDITIONAL_RULE_TYPES.map((entry) => entry.value);
    expect(values).toContain('greaterThan');
    expect(values).toContain('between');
    expect(values).toContain('duplicate');
    expect(values).toContain('unique');
    expect(values).toContain('blank');
    expect(values).toContain('nonBlank');
  });

  it('groups every rule type, so no rule is unreachable from the dialog', () => {
    for (const entry of CONDITIONAL_RULE_TYPES) {
      expect(CONDITIONAL_RULE_GROUPS[entry.group]).toContain(entry.value);
      expect(conditionalRuleGroup(entry.value)).toBe(entry.group);
    }
    // And the groups contain nothing that is not a real type.
    const all = [...CONDITIONAL_RULE_GROUPS.comparison, ...CONDITIONAL_RULE_GROUPS.text, ...CONDITIONAL_RULE_GROUPS.unary];
    expect(all.sort()).toEqual(CONDITIONAL_RULE_TYPES.map((entry) => entry.value).sort());
  });

  it('offers the six chart types the server accepts', () => {
    expect(CHART_TYPES.map((entry) => entry.value)).toEqual(['column', 'bar', 'line', 'pie', 'area', 'scatter']);
  });

  it('offers the six validation types and six operators the server accepts', () => {
    expect(VALIDATION_TYPES.map((entry) => entry.value)).toEqual(['any', 'whole', 'decimal', 'date', 'textLength', 'list']);
    expect(VALIDATION_OPERATORS).toHaveLength(6);
  });

  it('offers the three error styles, stop being the default', () => {
    expect(VALIDATION_ERROR_STYLES.map((entry) => entry.value)).toEqual(['stop', 'warning', 'information']);
  });

  it('offers all ten table presets', () => {
    expect(TABLE_STYLES).toHaveLength(10);
    expect(TABLE_STYLES[0].value).toBe('none');
  });

  it('limits conditional styling to the six keys the server allows', () => {
    expect([...CONDITIONAL_STYLE_KEYS].sort()).toEqual([
      'bold', 'fillColor', 'fontColor', 'italic', 'strikethrough', 'underline',
    ]);
  });
});

describe('describing a range for the rule list', () => {
  it('uses spreadsheet letters and one-based rows', () => {
    expect(describeRange({ startRow: 0, endRow: 9, startColumn: 'A', endColumn: 'C' })).toBe('A1:C10');
  });

  it('collapses a single cell rather than writing A1:A1', () => {
    expect(describeCellOrRange({ startRow: 0, endRow: 0, startColumn: 'B', endColumn: 'B' })).toBe('B1');
    expect(describeCellOrRange({ startRow: 0, endRow: 0, startColumn: 'B', endColumn: 'C' })).toBe('B1:C1');
  });
});

describe('conditional style payloads', () => {
  it('drops false and empty properties so a rule is never empty', () => {
    expect(conditionalStylePayload({ fillColor: '', fontColor: '', bold: false, italic: false })).toEqual({});
    expect(conditionalStylePayload({ fillColor: '#ff0000', fontColor: '', bold: false })).toEqual({ fillColor: '#ff0000' });
    expect(conditionalStylePayload({ bold: true })).toEqual({ bold: true });
  });
});

describe('validating a conditional rule before it is sent', () => {
  const base = { type: 'greaterThan', domain: 'number', value1: 100, style: { fillColor: '#ff0000' } };

  it('accepts a complete rule', () => {
    expect(validateConditionalRule(base).ok).toBe(true);
  });

  it('refuses a rule with no style, which the server would also refuse', () => {
    expect(validateConditionalRule({ ...base, style: {} }).message).toMatch(/at least one style property/);
  });

  it('refuses a rule whose type is unknown', () => {
    expect(validateConditionalRule({ ...base, type: 'magic' }).message).toMatch(/Choose a rule type/);
  });

  it('needs both bounds for a between rule', () => {
    expect(validateConditionalRule({ ...base, type: 'between', value1: 1, value2: '' }).message).toMatch(/both bounds/);
    expect(validateConditionalRule({ ...base, type: 'between', value1: 1, value2: 9 }).ok).toBe(true);
  });

  it('needs an operand for a comparison rule', () => {
    expect(validateConditionalRule({ ...base, value1: '' }).message).toMatch(/value to compare against/);
  });

  it('needs text for a text rule', () => {
    expect(validateConditionalRule({ ...base, type: 'textContains', value1: '' }).message).toMatch(/text to look for/);
    expect(validateConditionalRule({ ...base, type: 'textContains', value1: 'Gold' }).ok).toBe(true);
  });

  it('accepts an unary rule with no operand at all', () => {
    expect(validateConditionalRule({ type: 'duplicate', style: { bold: true } }).ok).toBe(true);
  });

  it('refuses a number comparison against text', () => {
    // Comparing a number to text is almost always a mistake, and the dialog would
    // otherwise let it through and then match nothing.
    expect(validateConditionalRule({ type: 'greaterThan', domain: 'text', value1: 'abc', style: { bold: true } }).ok)
      .toBe(false);
  });
});

describe('validating a data validation rule before it is sent', () => {
  const base = { type: 'whole', operator: 'between', value1: 1, value2: 10 };

  it('accepts a complete rule', () => {
    expect(validateValidationRule(base).ok).toBe(true);
  });

  it('accepts an any-value rule with no operand', () => {
    expect(validateValidationRule({ type: 'any' }).ok).toBe(true);
  });

  it('needs at least one list value for a dropdown', () => {
    expect(validateValidationRule({ type: 'list', listSource: '' }).message).toMatch(/at least one value/);
    expect(validateValidationRule({ type: 'list', listSource: 'Active, Lapsed' }).ok).toBe(true);
  });

  it('needs both bounds for a between operator', () => {
    expect(validateValidationRule({ ...base, value2: '' }).message).toMatch(/both bounds/);
  });

  it('needs an operand for a whole-number rule', () => {
    expect(validateValidationRule({ type: 'whole', operator: 'greaterThan', value1: '' }).message)
      .toMatch(/value to compare against/);
  });
});

describe('splitting a list source', () => {
  it('trims and drops empty entries', () => {
    expect(splitListValues('Active, Lapsed , , Gold')).toEqual(['Active', 'Lapsed', 'Gold']);
  });

  it('returns nothing for an empty source rather than one empty value', () => {
    expect(splitListValues('')).toEqual([]);
    expect(splitListValues(null)).toEqual([]);
  });
});

describe('validating a table before it is sent', () => {
  it('accepts a normal name', () => {
    expect(validateTable({ name: 'Sales' }).ok).toBe(true);
  });

  it('refuses an empty name', () => {
    expect(validateTable({ name: '   ' }).message).toMatch(/needs a name/);
  });

  it('refuses a name that looks like a cell reference', () => {
    // The formula engine reserves A1 syntax, so a table named A1 would be ambiguous.
    expect(validateTable({ name: 'A1' }).message).toMatch(/cell reference/);
    expect(validateTable({ name: 'R1C1' }).ok).toBe(true);
  });
});

describe('validating a chart before it is sent', () => {
  const base = { type: 'column', categoryColumn: 'City', valueColumns: ['Premium'] };

  it('accepts a complete definition', () => {
    expect(validateChart(base).ok).toBe(true);
  });

  it('refuses a chart with no series', () => {
    expect(validateChart({ ...base, valueColumns: [] }).message).toMatch(/at least one value column/);
  });

  it('refuses a series that is also the category axis', () => {
    expect(validateChart({ ...base, categoryColumn: 'Premium', valueColumns: ['Premium'] }).message)
      .toMatch(/same column as the category axis/);
  });

  it('refuses an unknown type', () => {
    expect(validateChart({ ...base, type: 'radar' }).message).toMatch(/Choose a chart type/);
  });
});

describe('extracting chart points from real rows', () => {
  const rows = [
    { rowIndex: 0, rowData: { City: 'Chennai', Premium: 1000 } },
    { rowIndex: 1, rowData: { City: 'Delhi', Premium: 2000 } },
    { rowIndex: 2, rowData: { City: 'Mumbai', Premium: null } },
    { rowIndex: 3, rowData: { City: 'Pune', Premium: '' } },
  ];
  const chart = { startRow: 0, endRow: 10, categoryColumn: 'City', valueColumns: ['Premium'] };

  it('reads real values and counts what it skipped', () => {
    const result = extractChartPoints(chart, rows);
    expect(result.points).toHaveLength(2);
    expect(result.skipped).toBe(2);
    expect(result.total).toBe(4);
    expect(result.points[0]).toEqual({ category: 'Chennai', values: { Premium: 1000 }, rowIndex: 0 });
  });

  it('never draws a blank cell as zero', () => {
    // The defining property: a chart must not invent a value the user never typed.
    const result = extractChartPoints(chart, rows);
    expect(result.points.some((point) => point.values.Premium === 0)).toBe(false);
  });

  it('does not coerce a non-numeric value into a number', () => {
    const result = extractChartPoints(chart, [{ rowIndex: 0, rowData: { City: 'X', Premium: 'N/A' } }]);
    expect(result.points).toHaveLength(0);
    expect(result.skipped).toBe(1);
  });

  it('accepts a numeric string but not a partial one', () => {
    const result = extractChartPoints(chart, [
      { rowIndex: 0, rowData: { City: 'A', Premium: '1234' } },
      { rowIndex: 1, rowData: { City: 'B', Premium: '12abc' } },
    ]);
    expect(result.points).toHaveLength(1);
    expect(result.points[0].values.Premium).toBe(1234);
  });

  it('ignores rows outside the chart range', () => {
    const result = extractChartPoints({ ...chart, endRow: 1 }, rows);
    expect(result.total).toBe(2);
  });

  it('describes the coverage for the dialog, including what was skipped', () => {
    expect(describeChartCoverage(chart, rows)).toBe('2 rows · 2 blank skipped');
    expect(describeChartCoverage({ ...chart, endRow: 99 }, [])).toBe('No plottable values in this range.');
  });
});

describe('labels', () => {
  it('names every rule type and falls back to the raw value for an unknown one', () => {
    expect(validationTypeLabel('whole')).toBe('Whole number');
    expect(validationTypeLabel('mystery')).toBe('mystery');
    expect(operatorLabel('between')).toBe('Between');
  });
});

describe('the conditional style preview label', () => {
  it('says what the style changes rather than showing an empty swatch', async () => {
    const { conditionalStyleLabel } = await import('./worksheetMetadata.js');
    expect(conditionalStyleLabel({})).toBe('No formatting');
    expect(conditionalStyleLabel({ fillColor: '#ff0000', bold: true })).toBe('Fill · Bold');
    expect(conditionalStyleLabel({ italic: true, underline: true })).toBe('Italic · Underline');
  });
});
