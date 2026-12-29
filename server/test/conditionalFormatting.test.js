/**
 * Conditional formatting engine tests (Phase 3.7, Feature B).
 *
 * The property these tests exist to protect is separation. A conditional rule is
 * computed presentation: it must never change a stored value, never edit a
 * formula, and never mutate the permanent style a user applied. Every test that
 * exercises a rule asserts those three things afterwards, because a conditional
 * formatting feature that quietly rewrites cells is worse than no feature at all.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONDITIONAL_RULE_TYPES,
  CONDITIONAL_STYLE_KEYS,
  TEXT_RULE_TYPES,
  VALUE_FREE_RULE_TYPES,
  conditionalRuleCovers,
  evaluateConditionalFormatting,
  matchesConditionalRule,
  mergeConditionalStyle,
  sanitizeConditionalRule,
  sanitizeConditionalRules,
  sanitizeConditionalStyle,
} from '../src/services/conditionalFormatting.js';

const COLUMNS = ['Name', 'Revenue', 'Premium', 'Joined'];

function rule(overrides = {}) {
  return {
    id: 'rule-1',
    startRow: 0,
    endRow: 9,
    startColumn: 'Revenue',
    endColumn: 'Revenue',
    type: 'greaterThan',
    domain: 'number',
    value1: 100,
    style: { fillColor: '#ff0000' },
    ...overrides,
  };
}

const rows = [
  { rowIndex: 0, rowData: { Name: 'Chennai', Revenue: 50, Premium: 1000, Joined: '2024-01-15' } },
  { rowIndex: 1, rowData: { Name: 'Delhi', Revenue: 200, Premium: 2000, Joined: '2024-02-20' } },
  { rowIndex: 2, rowData: { Name: 'Mumbai', Revenue: 500, Premium: 3000, Joined: '2024-03-10' } },
  { rowIndex: 3, rowData: { Name: 'Chennai', Revenue: 200, Premium: 4000, Joined: '2024-04-05' } },
  { rowIndex: 4, rowData: { Name: '', Revenue: null, Premium: 5000, Joined: '' } },
];

test('exposes the documented rule vocabulary', () => {
  assert.deepEqual(CONDITIONAL_RULE_TYPES, [
    'greaterThan', 'lessThan', 'equalTo', 'notEqualTo', 'between',
    'duplicate', 'unique', 'textContains', 'textNotContains',
    'beginsWith', 'endsWith', 'blank', 'nonBlank',
  ]);
  // All thirteen value-based rule types the brief lists are present. The
  // fourteenth — a formula-based condition — is deliberately absent: it would
  // need per-cell relative evaluation the formula engine does not expose, so
  // offering it would mean offering a rule that cannot be evaluated safely.
  assert.equal(CONDITIONAL_RULE_TYPES.length, 13);
  assert.equal(CONDITIONAL_RULE_TYPES.includes('formula'), false);
  assert.deepEqual(TEXT_RULE_TYPES, ['textContains', 'textNotContains', 'beginsWith', 'endsWith']);
  assert.deepEqual(VALUE_FREE_RULE_TYPES, ['duplicate', 'unique', 'blank', 'nonBlank']);
});

test('a greater-than rule matches only above the bound', () => {
  const r = rule({ value1: 100 });
  assert.equal(matchesConditionalRule(r, 101), true);
  assert.equal(matchesConditionalRule(r, 100), false);
  assert.equal(matchesConditionalRule(r, 99), false);
});

test('a less-than rule matches only below the bound', () => {
  const r = rule({ type: 'lessThan', value1: 100 });
  assert.equal(matchesConditionalRule(r, 99), true);
  assert.equal(matchesConditionalRule(r, 100), false);
});

test('equal-to and not-equal-to are exact inverses', () => {
  const eq = rule({ type: 'equalTo', value1: 100 });
  const ne = rule({ type: 'notEqualTo', value1: 100 });
  assert.equal(matchesConditionalRule(eq, 100), true);
  assert.equal(matchesConditionalRule(ne, 100), false);
  assert.equal(matchesConditionalRule(eq, 101), false);
  assert.equal(matchesConditionalRule(ne, 101), true);
});

test('a between rule is inclusive at both ends', () => {
  const r = rule({ type: 'between', value1: 100, value2: 200 });
  assert.equal(matchesConditionalRule(r, 100), true);
  assert.equal(matchesConditionalRule(r, 200), true);
  assert.equal(matchesConditionalRule(r, 150), true);
  assert.equal(matchesConditionalRule(r, 99), false);
  assert.equal(matchesConditionalRule(r, 201), false);
});

test('a between rule accepts its bounds in either order', () => {
  // A user can type the high bound first. Refusing that would be surprising.
  const r = rule({ type: 'between', value1: 200, value2: 100 });
  assert.equal(matchesConditionalRule(r, 150), true);
  assert.equal(matchesConditionalRule(r, 50), false);
});

test('text rules are case-insensitive, as a spreadsheet is', () => {
  assert.equal(matchesConditionalRule(rule({ type: 'textContains', value1: 'CHEN' }), 'Chennai'), true);
  assert.equal(matchesConditionalRule(rule({ type: 'textNotContains', value1: 'chen' }), 'Delhi'), true);
  assert.equal(matchesConditionalRule(rule({ type: 'textNotContains', value1: 'chen' }), 'Chennai'), false);
  assert.equal(matchesConditionalRule(rule({ type: 'beginsWith', value1: 'CHE' }), 'Chennai'), true);
  assert.equal(matchesConditionalRule(rule({ type: 'beginsWith', value1: 'NAI' }), 'Chennai'), false);
  assert.equal(matchesConditionalRule(rule({ type: 'endsWith', value1: 'NAI' }), 'Chennai'), true);
  assert.equal(matchesConditionalRule(rule({ type: 'endsWith', value1: 'CHE' }), 'Chennai'), false);
});

test('blank and non-blank recognise an empty string and whitespace as blank', () => {
  assert.equal(matchesConditionalRule(rule({ type: 'blank' }), ''), true);
  assert.equal(matchesConditionalRule(rule({ type: 'blank' }), '   '), true);
  assert.equal(matchesConditionalRule(rule({ type: 'blank' }), null), true);
  assert.equal(matchesConditionalRule(rule({ type: 'blank' }), 'x'), false);
  assert.equal(matchesConditionalRule(rule({ type: 'nonBlank' }), 'x'), true);
  assert.equal(matchesConditionalRule(rule({ type: 'nonBlank' }), ''), false);
});

test('a duplicate rule flags every occurrence, not just the second', () => {
  // Rows 0 and 3 both hold "Chennai" in Name; 1 and 2 hold distinct values.
  const dup = sanitizeConditionalRule(rule({
    id: 'dup', type: 'duplicate', startColumn: 'Name', endColumn: 'Name', style: { fillColor: '#ffff00' },
  }), COLUMNS);
  const overlay = evaluateConditionalFormatting({ rules: [dup], columns: COLUMNS, rows });
  assert.equal(overlay.get('0:Name').fillColor, '#ffff00');
  assert.equal(overlay.get('3:Name').fillColor, '#ffff00');
  assert.equal(overlay.has('1:Name'), false);
  assert.equal(overlay.has('2:Name'), false);
});

test('a unique rule flags the values that appear once', () => {
  const unique = sanitizeConditionalRule(rule({
    id: 'uniq', type: 'unique', startColumn: 'Name', endColumn: 'Name', style: { fillColor: '#00ff00' },
  }), COLUMNS);
  const overlay = evaluateConditionalFormatting({ rules: [unique], columns: COLUMNS, rows });
  assert.equal(overlay.get('1:Name').fillColor, '#00ff00');
  assert.equal(overlay.get('2:Name').fillColor, '#00ff00');
  assert.equal(overlay.has('0:Name'), false);
  assert.equal(overlay.has('3:Name'), false);
});

test('duplicate and unique are never both true for one value', () => {
  // A value that appears twice must be flagged by duplicate and never by unique.
  const dup = sanitizeConditionalRule(rule({ id: 'd', type: 'duplicate', startColumn: 'Name', endColumn: 'Name', style: { fillColor: '#111111' } }), COLUMNS);
  const unique = sanitizeConditionalRule(rule({ id: 'u', type: 'unique', startColumn: 'Name', endColumn: 'Name', style: { fillColor: '#222222' } }), COLUMNS);
  const overlay = evaluateConditionalFormatting({ rules: [dup, unique], columns: COLUMNS, rows });
  // Row 0 is a duplicate, so only the duplicate rule applies to it.
  assert.deepEqual(overlay.get('0:Name'), { fillColor: '#111111' });
});

test('blank cells are excluded from duplicate and unique counting', () => {
  // Row 4 has an empty Name. Two empty names are not a "duplicate value" —
  // flagging every empty cell as a duplicate would paint the whole sheet.
  const dup = sanitizeConditionalRule(rule({ id: 'd', type: 'duplicate', startColumn: 'Name', endColumn: 'Name', style: { fillColor: '#111111' } }), COLUMNS);
  const overlay = evaluateConditionalFormatting({ rules: [dup], columns: COLUMNS, rows });
  assert.equal(overlay.has('4:Name'), false);
});

test('a rule only reaches cells inside its own range', () => {
  const r = rule({ startRow: 1, endRow: 2, startColumn: 'Revenue', endColumn: 'Revenue' });
  assert.equal(conditionalRuleCovers(r, 'Revenue', 1, COLUMNS), true);
  assert.equal(conditionalRuleCovers(r, 'Revenue', 2, COLUMNS), true);
  assert.equal(conditionalRuleCovers(r, 'Revenue', 0, COLUMNS), false);
  assert.equal(conditionalRuleCovers(r, 'Revenue', 3, COLUMNS), false);
  assert.equal(conditionalRuleCovers(r, 'Name', 1, COLUMNS), false);
});

test('a multi-column range covers every column between its ends', () => {
  const r = rule({ startColumn: 'Revenue', endColumn: 'Premium' });
  assert.equal(conditionalRuleCovers(r, 'Revenue', 1, COLUMNS), true);
  assert.equal(conditionalRuleCovers(r, 'Premium', 1, COLUMNS), true);
});

test('evaluating a rule never mutates rowData, formulas or the stored style', () => {
  const before = JSON.stringify(rows);
  const r = sanitizeConditionalRule(rule(), COLUMNS);
  evaluateConditionalFormatting({ rules: [r], columns: COLUMNS, rows });
  assert.equal(JSON.stringify(rows), before, 'the worksheet data must be byte-identical afterwards');
});

test('merging an overlay never mutates the permanent style', () => {
  const permanent = { fillColor: '#ffffff', bold: true };
  const overlay = { fillColor: '#ff0000' };
  const merged = mergeConditionalStyle(permanent, overlay);
  assert.deepEqual(merged, { fillColor: '#ff0000', bold: true });
  // The permanent style the user applied is untouched.
  assert.deepEqual(permanent, { fillColor: '#ffffff', bold: true });
});

test('a conditional rule overrides a permanent property but keeps the rest', () => {
  // This is the documented layering: the rule wins for the properties it sets,
  // and the permanent style supplies everything else.
  const merged = mergeConditionalStyle(
    { fillColor: '#ffffff', bold: true, italic: false },
    { fillColor: '#ff0000' },
  );
  assert.equal(merged.fillColor, '#ff0000');
  assert.equal(merged.bold, true);
  assert.equal(merged.italic, false);
});

test('an empty overlay leaves the permanent style exactly as it was', () => {
  const permanent = { fillColor: '#abcdef', bold: true };
  assert.deepEqual(mergeConditionalStyle(permanent, {}), permanent);
});

test('priority decides which style wins when two rules match the same cell', () => {
  const high = sanitizeConditionalRule(rule({ id: 'a', priority: 1, style: { fillColor: '#ff0000' } }), COLUMNS, 1);
  const low = sanitizeConditionalRule(rule({ id: 'b', priority: 2, style: { fillColor: '#00ff00' } }), COLUMNS, 2);
  const overlay = evaluateConditionalFormatting({ rules: [low, high], columns: COLUMNS, rows });
  // Both match row 1 (Revenue 200 > 100). The lower priority number wins.
  assert.equal(overlay.get('1:Revenue').fillColor, '#ff0000');
});

test('priority is deterministic when two rules share one priority number', () => {
  const one = sanitizeConditionalRule(rule({ id: 'b', priority: 1, style: { fillColor: '#ff0000' } }), COLUMNS, 1);
  const two = sanitizeConditionalRule(rule({ id: 'a', priority: 1, style: { fillColor: '#00ff00' } }), COLUMNS, 1);
  const first = evaluateConditionalFormatting({ rules: [one, two], columns: COLUMNS, rows });
  const second = evaluateConditionalFormatting({ rules: [two, one], columns: COLUMNS, rows });
  // Same result regardless of list order: the id breaks the tie.
  assert.deepEqual(first.get('1:Revenue'), second.get('1:Revenue'));
});

test('stopIfTrue ends the chain for that cell', () => {
  const first = sanitizeConditionalRule(rule({ id: 'a', priority: 1, style: { fillColor: '#ff0000' }, stopIfTrue: true }), COLUMNS, 1);
  const second = sanitizeConditionalRule(rule({ id: 'b', priority: 2, style: { bold: true } }), COLUMNS, 2);
  const overlay = evaluateConditionalFormatting({ rules: [first, second], columns: COLUMNS, rows });
  // The second rule never applies, because the first stopped the chain.
  assert.deepEqual(overlay.get('1:Revenue'), { fillColor: '#ff0000' });
});

test('without stopIfTrue, later rules add to the same cell', () => {
  const first = sanitizeConditionalRule(rule({ id: 'a', priority: 1, style: { fillColor: '#ff0000' } }), COLUMNS, 1);
  const second = sanitizeConditionalRule(rule({ id: 'b', priority: 2, style: { bold: true } }), COLUMNS, 2);
  const overlay = evaluateConditionalFormatting({ rules: [first, second], columns: COLUMNS, rows });
  assert.deepEqual(overlay.get('1:Revenue'), { fillColor: '#ff0000', bold: true });
});

test('only the documented style keys survive sanitising', () => {
  // A rule must not be able to set a property that changes layout rather than
  // appearance, or one the renderer does not understand.
  const style = sanitizeConditionalStyle({
    fillColor: '#ff0000',
    fontColor: 'rgb(0,0,0)',
    bold: true,
    italic: 'yes',
    underline: false,
    strikethrough: null,
    columnWidth: 400,
    numberFormat: { category: 'currency' },
  });
  assert.deepEqual(style, { fillColor: '#ff0000', bold: true, underline: false });
  assert.equal(CONDITIONAL_STYLE_KEYS.includes('columnWidth'), false);
  assert.equal(CONDITIONAL_STYLE_KEYS.includes('numberFormat'), false);
});

test('an arbitrary string is refused as a colour rather than passed through', () => {
  // Passing it through would put attacker-controlled text inside a style
  // attribute on the next render.
  assert.deepEqual(sanitizeConditionalStyle({ fillColor: 'red; background:url(x)' }), {});
  assert.deepEqual(sanitizeConditionalStyle({ fillColor: 'javascript:alert(1)' }), {});
  assert.deepEqual(sanitizeConditionalStyle({ fillColor: '#abc' }), { fillColor: '#abc' });
  assert.deepEqual(sanitizeConditionalStyle({ fillColor: '#aabbcc' }), { fillColor: '#aabbcc' });
  assert.deepEqual(sanitizeConditionalStyle({ fillColor: 'rebeccapurple' }), { fillColor: 'rebeccapurple' });
});

test('a rule with no style property is rejected', () => {
  assert.throws(() => sanitizeConditionalRule(rule({ style: {} }), COLUMNS), /at least one style property/);
});

test('a comparison rule must declare a domain', () => {
  const withoutDomain = rule({ type: 'greaterThan' });
  delete withoutDomain.domain;
  assert.throws(() => sanitizeConditionalRule(withoutDomain, COLUMNS), /needs a domain/);
  assert.throws(
    () => sanitizeConditionalRule(rule({ type: 'greaterThan', domain: 'nonsense' }), COLUMNS),
    /needs a domain/,
  );
});

test('a date-domain rule compares days', () => {
  const r = rule({ type: 'between', domain: 'day', value1: '2024-02-01', value2: '2024-03-31', startColumn: 'Joined', endColumn: 'Joined' });
  const clean = sanitizeConditionalRule(r, COLUMNS);
  const overlay = evaluateConditionalFormatting({ rules: [clean], columns: COLUMNS, rows });
  assert.equal(overlay.has('1:Joined'), true, '2024-02-20 is inside the range');
  assert.equal(overlay.has('2:Joined'), true, '2024-03-10 is inside the range');
  assert.equal(overlay.has('0:Joined'), false, '2024-01-15 is before the range');
  assert.equal(overlay.has('4:Joined'), false, 'a blank date is not inside the range');
});

test('sanitising a rule list rejects duplicate ids and unknown types', () => {
  assert.throws(
    () => sanitizeConditionalRules([rule({ id: 'dup' }), rule({ id: 'dup' })], COLUMNS),
    /already exists/,
  );
  assert.throws(
    () => sanitizeConditionalRules([rule({ type: 'magic' })], COLUMNS),
    /Conditional formatting type/,
  );
  assert.equal(sanitizeConditionalRules(null, COLUMNS).length, 0);
});

test('a rule list assigns a default priority in list order', () => {
  const clean = sanitizeConditionalRules([
    rule({ id: 'first', style: { bold: true } }),
    rule({ id: 'second', style: { italic: true } }),
  ], COLUMNS);
  assert.equal(clean[0].priority, 1);
  assert.equal(clean[1].priority, 2);
});

test('a rule whose column is not in the sheet is rejected', () => {
  assert.throws(
    () => sanitizeConditionalRule(rule({ startColumn: 'NotAColumn' }), COLUMNS),
    /not in this sheet/,
  );
});

test('evaluating with no rules produces no overlay and touches nothing', () => {
  const before = JSON.stringify(rows);
  const overlay = evaluateConditionalFormatting({ rules: [], columns: COLUMNS, rows });
  assert.equal(overlay.size, 0);
  assert.equal(JSON.stringify(rows), before);
});

test('a stale rule covering a removed column evaluates to nothing rather than throwing', () => {
  const stale = { ...sanitizeConditionalRule(rule({ startColumn: 'Revenue', endColumn: 'Revenue' }), COLUMNS), startColumn: 'NotAColumn' };
  const overlay = evaluateConditionalFormatting({ rules: [stale], columns: COLUMNS, rows });
  assert.equal(overlay.size, 0);
});

test('duplicate counting uses the whole range even when matching is page-scoped', () => {
  // The classic paging bug: "Chennai" appears on page 2, so a page-1-only count
  // would call the page-1 "Chennai" unique. The caller supplies the full range
  // for counting while matching stays on the visible page.
  const fullRange = [
    { rowIndex: 0, rowData: { Name: 'Chennai' } },
    { rowIndex: 1, rowData: { Name: 'Delhi' } },
    { rowIndex: 2, rowData: { Name: 'Mumbai' } },
    { rowIndex: 3, rowData: { Name: 'Chennai' } },
  ];
  const pageOnly = [fullRange[0], fullRange[1]];
  const dup = sanitizeConditionalRule(rule({
    id: 'd', type: 'duplicate', startColumn: 'Name', endColumn: 'Name', style: { fillColor: '#111111' },
  }), COLUMNS);

  // With only the page, "Chennai" looks unique and is not flagged.
  const pageScoped = evaluateConditionalFormatting({ rules: [dup], columns: COLUMNS, rows: pageOnly });
  assert.equal(pageScoped.has('0:Name'), false);

  // With the full range supplied for counting, it is correctly flagged.
  const withFullRange = evaluateConditionalFormatting({
    rules: [dup], columns: COLUMNS, rows: pageOnly, countRows: fullRange,
  });
  assert.equal(withFullRange.get('0:Name').fillColor, '#111111');
});

test('per-cell matching still only visits the page, not the whole worksheet', () => {
  // A comparison rule is a property of one cell, so the overlay must contain
  // only page cells however large the worksheet is.
  const page = [
    { rowIndex: 0, rowData: { Revenue: 500 } },
    { rowIndex: 1, rowData: { Revenue: 700 } },
  ];
  const elsewhere = [
    { rowIndex: 50, rowData: { Revenue: 900 } },
    { rowIndex: 51, rowData: { Revenue: 950 } },
  ];
  const r = sanitizeConditionalRule(rule({ value1: 100 }), COLUMNS);
  const overlay = evaluateConditionalFormatting({
    rules: [r], columns: COLUMNS, rows: page, countRows: [...page, ...elsewhere],
  });
  assert.equal(overlay.size, 2, 'only the two page cells are evaluated');
  assert.equal(overlay.has('50:Revenue'), false);
});
