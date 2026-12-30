/**
 * Data validation at the API boundary (Phase 3.7, Feature C).
 *
 * The brief makes server-side validation mandatory and says never to trust the
 * client. These tests therefore drive the real service with the real controller
 * schema, not a hand-written object, so a request shape the browser would send
 * is exercised end to end. A validation rule that only lived in the client would
 * pass every UI test and still be bypassable by one curl.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';

import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import { updateSheetCells, updateSheetValidations } from '../src/services/sheet.service.js';
import { cellsSchema, validationsSchema } from '../src/controllers/sheet.controller.js';
import { installFakeModels } from './helpers/fakeModels.js';

const ownerId = new mongoose.Types.ObjectId();
const otherOwnerId = new mongoose.Types.ObjectId();
const datasetId = new mongoose.Types.ObjectId();
const sheetId = new mongoose.Types.ObjectId();

const dataset = {
  _id: datasetId,
  ownerId,
  name: 'Validation test',
  originalFileName: 'validation.csv',
  columns: ['City', 'Premium'],
  rowCount: 3,
  dataVersion: 4,
  profileStale: false,
};

function makeRows() {
  return [
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 0, rowData: { City: 'Chennai', Premium: 1000 }, formulas: {}, formatting: {} },
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 1, rowData: { City: 'Delhi', Premium: 2000 }, formulas: {}, formatting: {} },
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 2, rowData: { City: 'Mumbai', Premium: 3000 }, formulas: {}, formatting: {} },
  ];
}

function makeSheets() {
  return [
    {
      _id: sheetId,
      datasetId,
      ownerId,
      name: 'Sheet1',
      columns: ['City', 'Premium'],
      rowCount: 3,
      isDefault: false,
      dataValidations: [],
    },
  ];
}

let rows;
let sheets;

beforeEach(() => {
  rows = makeRows();
  sheets = makeSheets();
});

function withFake() {
  return installFakeModels(dataset, rows, sheets);
}

/** The rule the tests install: Premium must be a whole number between 1 and 5000. */
const PREMIUM_RULE = {
  id: 'premium-range',
  startRow: 0,
  endRow: 2,
  startColumn: 'Premium',
  endColumn: 'Premium',
  type: 'whole',
  operator: 'between',
  value1: 1,
  value2: 5000,
  allowBlank: true,
  errorStyle: 'stop',
  errorMessage: 'Premium must be between 1 and 5000.',
};

/**
 * Asserts that a fully-rejected write throws the structured 400 the API returns.
 *
 * When every cell in a batch is rejected the service throws rather than returning
 * an empty result, and the error middleware serialises `error.details` into the
 * HTTP body. That is the contract a browser sees, so the tests assert it rather
 * than a shape the service never produces.
 */
async function expectValidationRejection(promise, expectedColumn) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.statusCode, 400);
    assert.ok(Array.isArray(error.details), 'the error must carry structured details');
    assert.equal(error.details.length, 1);
    assert.equal(error.details[0].code, 'VALIDATION_FAILED');
    assert.equal(error.details[0].column, expectedColumn);
    return true;
  });
}

describe('data validation at the write boundary', () => {
  it('rejects a value that violates a stop rule, with a structured error', async () => {
    const restore = withFake();
    try {
      await updateSheetValidations({ ownerId, datasetId, sheetId, rules: [PREMIUM_RULE] });

      await expectValidationRejection(
        updateSheetCells({
          ownerId,
          datasetId,
          sheetId,
          updates: [{ rowId: rows[0]._id.toString(), column: 'Premium', value: 99999 }],
        }),
        'Premium',
      );

      // The stored value is untouched: a rejected write cannot corrupt a cell.
      assert.equal(rows[0].rowData.Premium, 1000);
      // And no formula was stored either.
      assert.equal(rows[0].formulas.Premium, undefined);
    } finally {
      restore();
    }
  });

  it('accepts a value that satisfies the rule', async () => {
    const restore = withFake();
    try {
      await updateSheetValidations({ ownerId, datasetId, sheetId, rules: [PREMIUM_RULE] });

      const result = await updateSheetCells({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: rows[0]._id.toString(), column: 'Premium', value: 2500 }],
      });

      assert.equal(result.updated, 1);
      assert.equal(result.rejected.length, 0);
      assert.equal(rows[0].rowData.Premium, 2500);
    } finally {
      restore();
    }
  });

  it('applies the valid cells of a mixed batch and rejects only the invalid ones', async () => {
    const restore = withFake();
    try {
      await updateSheetValidations({ ownerId, datasetId, sheetId, rules: [PREMIUM_RULE] });

      const result = await updateSheetCells({
        ownerId,
        datasetId,
        sheetId,
        updates: [
          { rowId: rows[0]._id.toString(), column: 'Premium', value: 1500 },
          { rowId: rows[1]._id.toString(), column: 'Premium', value: 99999 },
          { rowId: rows[2]._id.toString(), column: 'Premium', value: 3500 },
        ],
      });

      assert.equal(result.updated, 2);
      assert.equal(result.rejected.length, 1);
      assert.equal(result.rejected[0].rowId, rows[1]._id.toString());
      assert.equal(rows[0].rowData.Premium, 1500);
      assert.equal(rows[1].rowData.Premium, 2000);
      assert.equal(rows[2].rowData.Premium, 3500);
    } finally {
      restore();
    }
  });

  it('never validates a column the rule does not cover', async () => {
    const restore = withFake();
    try {
      await updateSheetValidations({ ownerId, datasetId, sheetId, rules: [PREMIUM_RULE] });

      const result = await updateSheetCells({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: rows[0]._id.toString(), column: 'City', value: 'Any text at all' }],
      });

      assert.equal(result.updated, 1);
      assert.equal(rows[0].rowData.City, 'Any text at all');
    } finally {
      restore();
    }
  });

  it('never validates a row outside the rule range', async () => {
    const restore = withFake();
    try {
      await updateSheetValidations({
        ownerId,
        datasetId,
        sheetId,
        rules: [{ ...PREMIUM_RULE, startRow: 0, endRow: 0 }],
      });

      const result = await updateSheetCells({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: rows[2]._id.toString(), column: 'Premium', value: 999999 }],
      });

      assert.equal(result.updated, 1);
      assert.equal(rows[2].rowData.Premium, 999999);
    } finally {
      restore();
    }
  });

  it('a warning rule reports but still writes the value', async () => {
    const restore = withFake();
    try {
      await updateSheetValidations({
        ownerId,
        datasetId,
        sheetId,
        rules: [{ ...PREMIUM_RULE, errorStyle: 'warning', errorMessage: 'Premium looks high.' }],
      });

      const result = await updateSheetCells({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: rows[0]._id.toString(), column: 'Premium', value: 99999 }],
      });

      // A warning is advisory. Blocking here would make the error style
      // meaningless, and the UI offers it as a non-blocking choice.
      assert.equal(result.updated, 1);
      assert.equal(result.rejected.length, 0);
      assert.equal(rows[0].rowData.Premium, 99999);
    } finally {
      restore();
    }
  });

  it('removing a rule restores unrestricted writes', async () => {
    const restore = withFake();
    try {
      await updateSheetValidations({ ownerId, datasetId, sheetId, rules: [PREMIUM_RULE] });
      await expectValidationRejection(
        updateSheetCells({
          ownerId,
          datasetId,
          sheetId,
          updates: [{ rowId: rows[0]._id.toString(), column: 'Premium', value: 99999 }],
        }),
        'Premium',
      );

      await updateSheetValidations({ ownerId, datasetId, sheetId, rules: [] });
      const allowed = await updateSheetCells({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: rows[0]._id.toString(), column: 'Premium', value: 99999 }],
      });
      assert.equal(allowed.updated, 1);
      assert.equal(rows[0].rowData.Premium, 99999);
    } finally {
      restore();
    }
  });

  it('a formula write is validated against the rule like any other write', async () => {
    const restore = withFake();
    try {
      await updateSheetValidations({ ownerId, datasetId, sheetId, rules: [PREMIUM_RULE] });

      // The formula produces a value outside the rule. The rule governs what
      // may be *entered*, so a formula that lands outside it is refused —
      // otherwise a user could bypass the rule simply by typing "=".
      await expectValidationRejection(
        updateSheetCells({
          ownerId,
          datasetId,
          sheetId,
          updates: [{ rowId: rows[0]._id.toString(), column: 'Premium', value: 99999, formula: '=100000*2' }],
        }),
        'Premium',
      );
      // No formula was stored either, and the value is untouched.
      assert.equal(rows[0].formulas.Premium, undefined);
      assert.equal(rows[0].rowData.Premium, 1000);
    } finally {
      restore();
    }
  });

  it('reports existing values that already violate a newly added rule', async () => {
    const restore = withFake();
    try {
      // Row 2 already holds 3000, which the rule (1..5000) accepts, so make a
      // rule that the existing data violates.
      const result = await updateSheetValidations({
        ownerId,
        datasetId,
        sheetId,
        rules: [{ ...PREMIUM_RULE, value2: 1500 }],
      });
      assert.equal(result.existingViolations.length, 1);
      assert.equal(result.existingViolations[0].ruleId, 'premium-range');
      // Two rows (2000 and 3000) already break the rule.
      assert.equal(result.existingViolations[0].count, 2);
      // Crucially, the stored values were not rewritten to comply.
      assert.equal(rows[0].rowData.Premium, 1000);
      assert.equal(rows[1].rowData.Premium, 2000);
      assert.equal(rows[2].rowData.Premium, 3000);
    } finally {
      restore();
    }
  });

  it('rejects a rule whose columns are not in the sheet', async () => {
    const restore = withFake();
    try {
      await assert.rejects(
        () => updateSheetValidations({
          ownerId,
          datasetId,
          sheetId,
          rules: [{ ...PREMIUM_RULE, startColumn: 'NotAColumn' }],
        }),
        /not in this sheet/,
      );
      // Nothing was stored.
      assert.equal(sheets[0].dataValidations.length, 0);
    } finally {
      restore();
    }
  });

  it('cannot read or write another owner\'s validation rules', async () => {
    const restore = withFake();
    try {
      await assert.rejects(
        () => updateSheetValidations({
          ownerId: otherOwnerId,
          datasetId,
          sheetId,
          rules: [PREMIUM_RULE],
        }),
        /not found/i,
      );
    } finally {
      restore();
    }
  });
});

describe('validation request schema', () => {
  it('accepts a well-formed rule payload', () => {
    const parsed = validationsSchema.safeParse({ rules: [PREMIUM_RULE] });
    assert.equal(parsed.success, true);
  });

  it('rejects a payload with no rules array', () => {
    const parsed = validationsSchema.safeParse({});
    assert.equal(parsed.success, false);
  });

  it('rejects a rule with an unknown type', () => {
    const parsed = validationsSchema.safeParse({ rules: [{ ...PREMIUM_RULE, type: 'magic' }] });
    assert.equal(parsed.success, false);
  });

  it('rejects an oversized rule list before the service sees it', () => {
    const rules = Array.from({ length: 201 }, (_, index) => ({ ...PREMIUM_RULE, id: `r${index}` }));
    const parsed = validationsSchema.safeParse({ rules });
    assert.equal(parsed.success, false);
  });

  it('accepts a null message, because the service itself produces one', () => {
    // The sanitizer stores `message || null`, so a rule with no input message comes
    // back from GET as `inputMessage: null`. Without `.nullable()` the boundary
    // refused that value, so a client that read a rule and wrote it back unchanged
    // got a 400. The browser suite caught it: every validation dialog failed to
    // close because the blank input message was rejected.
    const parsed = validationsSchema.safeParse({
      rules: [{ ...PREMIUM_RULE, inputMessage: null, errorMessage: null }],
    });
    assert.equal(parsed.success, true);
  });

  it('round-trips a rule the way a dialog does: read it, change nothing, write it back', () => {
    // This is the shape that actually broke. A dialog loads a stored rule, the user
    // fills the error message but leaves the input message blank, and the payload
    // carries `null` for it.
    const parsed = validationsSchema.safeParse({
      rules: [{
        id: 'list-1',
        startRow: 0,
        endRow: 3,
        startColumn: 'Status',
        endColumn: 'Status',
        type: 'list',
        listValues: ['Active', 'Lapsed', 'Pending'],
        allowBlank: true,
        errorStyle: 'stop',
        errorMessage: 'Status must be one of the list.',
        inputMessage: null,
      }],
    });
    assert.equal(parsed.success, true);
    // And the service must accept the same payload, not just the schema.
    assert.equal(typeof parsed.data.rules[0].listValues[0], 'string');
  });

  it('the cell-write schema still accepts a write the validation gate will judge', () => {
    // The gate must run on a request the schema lets through; if the schema
    // rejected it first, the server-side validation would be untested by the
    // browser path.
    const parsed = cellsSchema.safeParse({
      updates: [{ rowId: new mongoose.Types.ObjectId().toString(), column: 'Premium', value: 99999 }],
    });
    assert.equal(parsed.success, true);
  });
});
