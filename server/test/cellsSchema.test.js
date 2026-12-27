import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cellsSchema } from '../src/controllers/sheet.controller.js';

/**
 * The worksheet cell-write schema is the contract between the browser and the
 * API. Every edit the grid makes sends `formula` (empty for a plain value) and a
 * paste also sends the source position, so the schema has to accept them.
 *
 * These tests exist because the schema was `.strict()` without them: every save
 * was rejected with "Unrecognized key: formula" and no cell could be written
 * from the browser. The service layer supported formulas all along, so nothing
 * in the unit suite caught it.
 */
describe('worksheet cell update schema', () => {
  const base = { rowId: '64b7f0c2a1d3e4f5a6b7c8d9', column: 'Premium', value: 120000 };

  it('accepts a plain value with an empty formula', () => {
    const parsed = cellsSchema.safeParse({ updates: [{ ...base, formula: '' }] });
    assert.equal(parsed.success, true);
  });

  it('accepts a formula write', () => {
    const parsed = cellsSchema.safeParse({ updates: [{ ...base, value: '', formula: '=2+3' }] });
    assert.equal(parsed.success, true);
    assert.equal(parsed.data.updates[0].formula, '=2+3');
  });

  it('accepts the positional hints a paste sends', () => {
    const parsed = cellsSchema.safeParse({
      updates: [{
        ...base,
        formula: '=A1*2',
        columnIndex: 2,
        sourceRowIndex: 0,
        sourceColumnIndex: 0,
      }],
    });
    assert.equal(parsed.success, true);
  });

  it('accepts a batch of mixed writes', () => {
    const parsed = cellsSchema.safeParse({
      updates: [
        { ...base, formula: '' },
        { ...base, column: 'City', value: 'Chennai', formula: '=CONCAT("a","b")' },
      ],
    });
    assert.equal(parsed.success, true);
    assert.equal(parsed.data.updates.length, 2);
  });

  it('still rejects keys that are not part of the contract', () => {
    const parsed = cellsSchema.safeParse({ updates: [{ ...base, formula: '', ownerId: 'someone-else' }] });
    assert.equal(parsed.success, false);
  });

  it('rejects a formula beyond the engine limit', () => {
    const parsed = cellsSchema.safeParse({ updates: [{ ...base, formula: `=${'1+'.repeat(5000)}1` }] });
    assert.equal(parsed.success, false);
  });

  it('rejects an empty batch', () => {
    assert.equal(cellsSchema.safeParse({ updates: [] }).success, false);
  });
});
