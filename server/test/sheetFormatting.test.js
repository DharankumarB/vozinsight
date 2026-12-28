import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import { updateSheetFormatting } from '../src/services/sheet.service.js';
// The controller's Zod schema is the first gate a browser request passes
// through. The service-level tests below call the service directly, so without
// this import a shape the schema rejects would look perfectly healthy here and
// only fail in a real browser — which is exactly how the border feature first
// broke.
import { formattingSchema } from '../src/controllers/sheet.controller.js';
import { installFakeModels } from './helpers/fakeModels.js';

/**
 * Formatting is presentation, so these tests are mostly about what it must NOT
 * do: overwrite a value, overwrite a formula, escape the caller's own worksheet,
 * or invalidate the formula cache.
 */
const ownerId = new mongoose.Types.ObjectId();
const otherOwnerId = new mongoose.Types.ObjectId();
const datasetId = new mongoose.Types.ObjectId();
const sheetId = new mongoose.Types.ObjectId();

const dataset = {
  _id: datasetId,
  ownerId,
  name: 'Formatting test',
  originalFileName: 'formatting.csv',
  columns: ['City', 'Premium'],
  rowCount: 3,
  dataVersion: 7,
  profileStale: false,
};

// Fresh rows per test: the fake model mutates the array it is given, so sharing
// one array across tests would let an earlier test's formatting leak in.
function makeRows() {
  return [
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 0, rowData: { City: 'Chennai', Premium: 1000 }, formulas: {}, formatting: {} },
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 1, rowData: { City: 'Delhi', Premium: 2000 }, formulas: { Premium: '=1000*2' }, formatting: {} },
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 2, rowData: { City: 'Mumbai', Premium: 3000 }, formulas: {}, formatting: {} },
  ];
}

function makeSheets() {
  return [
    { _id: sheetId, datasetId, ownerId, name: 'Sheet1', columns: ['City', 'Premium'], rowCount: 3, isDefault: false },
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

describe('updateSheetFormatting', () => {
  it('applies a style to one cell and leaves the value and formula untouched', async () => {
    const restore = withFake();
    try {
      const target = rows[1];
      const result = await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: target._id.toString(), column: 'Premium', style: { bold: true, fillColor: '#123456' } }],
      });

      assert.equal(result.updated, 1);
      assert.equal(result.cells, 1);
      assert.deepEqual(target.formatting.Premium, { bold: true, fillColor: '#123456' });
      // The raw value and the formula are exactly as they were.
      assert.equal(target.rowData.Premium, 2000);
      assert.equal(target.formulas.Premium, '=1000*2');
      // Other cells in the row keep their (absent) formatting.
      assert.deepEqual(target.formatting.City, undefined);
    } finally {
      restore();
    }
  });

  it('writes one document per row when a range spans several cells', async () => {
    const restore = withFake();
    try {
      const operations = [];
      const original = DatasetRow.bulkWrite;
      DatasetRow.bulkWrite = async (list) => {
        operations.push(...list);
        return original(list);
      };
      let result;
      try {
        result = await updateSheetFormatting({
          ownerId,
          datasetId,
          sheetId,
          updates: [
            { rowId: rows[0]._id.toString(), column: 'City', style: { bold: true } },
            { rowId: rows[0]._id.toString(), column: 'Premium', style: { bold: true } },
            { rowId: rows[1]._id.toString(), column: 'City', style: { bold: true } },
          ],
        });
      } finally {
        DatasetRow.bulkWrite = original;
      }
      // Two rows touched, two documents written — never one write per cell.
      assert.equal(operations.length, 2);
      // Three cells changed across those two documents.
      assert.equal(result.updated, 2);
      assert.equal(result.cells, 3);
      assert.deepEqual(rows[0].formatting, { City: { bold: true }, Premium: { bold: true } });
      assert.deepEqual(rows[1].formatting, { City: { bold: true } });
    } finally {
      restore();
    }
  });

  it('merges a patch into an existing style instead of replacing it', async () => {
    const restore = withFake();
    try {
      const target = rows[0];
      target.formatting.City = { bold: true, fontSize: 12 };
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: target._id.toString(), column: 'City', style: { fillColor: '#abcdef' } }],
      });
      assert.deepEqual(target.formatting.City, { bold: true, fontSize: 12, fillColor: '#abcdef' });
    } finally {
      restore();
    }
  });

  it('removes a property when it is set back to its default', async () => {
    const restore = withFake();
    try {
      const target = rows[0];
      target.formatting.City = { bold: true, italic: true };
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: target._id.toString(), column: 'City', style: { bold: false } }],
      });
      assert.deepEqual(target.formatting.City, { italic: true });
    } finally {
      restore();
    }
  });

  it('deletes the style entirely when the last property is cleared', async () => {
    const restore = withFake();
    try {
      const target = rows[0];
      target.formatting.City = { bold: true };
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: target._id.toString(), column: 'City', style: { bold: false } }],
      });
      // No empty object left behind: an untouched cell carries no formatting.
      assert.equal(Object.prototype.hasOwnProperty.call(target.formatting, 'City'), false);
    } finally {
      restore();
    }
  });

  it('rejects a column that is not part of the worksheet', async () => {
    const restore = withFake();
    try {
      await assert.rejects(
        () => updateSheetFormatting({
          ownerId,
          datasetId,
          sheetId,
          updates: [{ rowId: rows[0]._id.toString(), column: 'Secret', style: { bold: true } }],
        }),
        /Column is not part of this sheet/,
      );
    } finally {
      restore();
    }
  });

  it('rejects a row that is not in this worksheet', async () => {
    const restore = withFake();
    try {
      await assert.rejects(
        () => updateSheetFormatting({
          ownerId,
          datasetId,
          sheetId,
          updates: [{ rowId: new mongoose.Types.ObjectId().toString(), column: 'City', style: { bold: true } }],
        }),
        /Row not found in this sheet/,
      );
    } finally {
      restore();
    }
  });

  it('rejects an invalid style value and reports which cell was refused', async () => {
    const restore = withFake();
    try {
      await assert.rejects(
        () => updateSheetFormatting({
          ownerId,
          datasetId,
          sheetId,
          updates: [
            { rowId: rows[0]._id.toString(), column: 'City', style: { fontSize: 999 } },
            { rowId: rows[0]._id.toString(), column: 'Premium', style: { fontColor: 'red' } },
          ],
        }),
        (error) => {
          assert.equal(error.statusCode, 400);
          assert.equal(error.details.length, 2);
          assert.match(error.details[0].reason, /Font size must be/);
          assert.match(error.details[1].reason, /six-digit hex/);
          return true;
        },
      );
    } finally {
      restore();
    }
  });

  it('applies the valid cells and reports the invalid ones when both are sent', async () => {
    const restore = withFake();
    try {
      const result = await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [
          { rowId: rows[0]._id.toString(), column: 'City', style: { bold: true } },
          { rowId: rows[0]._id.toString(), column: 'Premium', style: { borderWidth: 2 } },
        ],
      });
      assert.equal(result.updated, 1);
      assert.equal(result.rejected.length, 1);
      assert.deepEqual(rows[0].formatting.City, { bold: true });
      assert.equal(Object.prototype.hasOwnProperty.call(rows[0].formatting, 'Premium'), false);
    } finally {
      restore();
    }
  });

  it('refuses a worksheet owned by another user', async () => {
    const restore = withFake();
    try {
      await assert.rejects(
        () => updateSheetFormatting({
          ownerId: otherOwnerId,
          datasetId,
          sheetId,
          updates: [{ rowId: rows[0]._id.toString(), column: 'City', style: { bold: true } }],
        }),
        (error) => {
          assert.equal(error.statusCode, 404);
          return true;
        },
      );
      assert.deepEqual(rows[0].formatting, {});
    } finally {
      restore();
    }
  });

  it('does not invalidate the formula cache or the profile', async () => {
    const restore = withFake();
    const originalUpdateOne = Dataset.updateOne;
    const calls = [];
    Dataset.updateOne = async (...args) => {
      calls.push(args);
      return { modifiedCount: 1 };
    };
    try {
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: rows[0]._id.toString(), column: 'City', style: { bold: true } }],
      });
      // Formatting is not data: no dataVersion bump, no profile staleness.
      assert.deepEqual(calls, []);
    } finally {
      Dataset.updateOne = originalUpdateOne;
      restore();
    }
  });

  it('returns only the caller\'s own rows, with their persisted formatting', async () => {
    const restore = withFake();
    try {
      const result = await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: rows[2]._id.toString(), column: 'City', style: { italic: true } }],
      });
      assert.equal(result.rows.length, 1);
      assert.equal(result.rows[0].id, rows[2]._id.toString());
      assert.deepEqual(result.rows[0].formatting, { City: { italic: true } });
    } finally {
      restore();
    }
  });

  it('rejects an empty or oversized batch', async () => {
    const restore = withFake();
    try {
      await assert.rejects(() => updateSheetFormatting({ ownerId, datasetId, sheetId, updates: [] }), /No formatting updates/);
      const oversized = Array.from({ length: 2001 }, (_, index) => ({
        rowId: rows[0]._id.toString(),
        column: 'City',
        style: { fontSize: index },
      }));
      await assert.rejects(
        () => updateSheetFormatting({ ownerId, datasetId, sheetId, updates: oversized }),
        /At most 2000 cells/,
      );
    } finally {
      restore();
    }
  });


  it('writes the merged cell style as one field path', async () => {
    const restore = withFake();
    try {
      const operations = [];
      const original = DatasetRow.bulkWrite;
      DatasetRow.bulkWrite = async (list) => {
        operations.push(...list);
        return original(list);
      };
      try {
        await updateSheetFormatting({
          ownerId,
          datasetId,
          sheetId,
          updates: [{
            rowId: rows[0]._id.toString(),
            column: 'City',
            style: {
              borders: {
                top: { style: 'solid', color: '#1f6feb', width: 1 },
                left: { style: 'dashed', color: '#e8b64c', width: 2 },
              },
            },
          }],
        });
      } finally {
        DatasetRow.bulkWrite = original;
      }
      // One path per changed cell: a border patch on a cell never rewrites the
      // formatting of the cell beside it, which is what lets two concurrent
      // requests that format different cells of the same row both survive.
      assert.deepEqual(Object.keys(operations[0].updateOne.update.$set), ['formatting.City']);
      assert.deepEqual(operations[0].updateOne.update.$set['formatting.City'], {
        borders: {
          top: { style: 'solid', color: '#1f6feb', width: 1 },
          left: { style: 'dashed', color: '#e8b64c', width: 2 },
        },
      });
    } finally {
      restore();
    }
  });

  it('keeps an unrelated property when a border is added', async () => {
    const restore = withFake();
    try {
      const target = rows[0];
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: target._id.toString(), column: 'City', style: { bold: true, fillColor: '#123456' } }],
      });
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{
          rowId: target._id.toString(),
          column: 'City',
          style: { borders: { top: { style: 'solid', color: '#1f6feb', width: 1 } } },
        }],
      });
      assert.deepEqual(target.formatting.City, {
        bold: true,
        fillColor: '#123456',
        borders: { top: { style: 'solid', color: '#1f6feb', width: 1 } },
      });
    } finally {
      restore();
    }
  });

  it('keeps the remaining edges when one is removed', async () => {
    const restore = withFake();
    try {
      const target = rows[1];
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{
          rowId: target._id.toString(),
          column: 'Premium',
          style: { borders: { top: { style: 'solid' }, bottom: { style: 'solid' } } },
        }],
      });
      const operations = [];
      const original = DatasetRow.bulkWrite;
      DatasetRow.bulkWrite = async (list) => {
        operations.push(...list);
        return original(list);
      };
      try {
        await updateSheetFormatting({
          ownerId,
          datasetId,
          sheetId,
          updates: [{ rowId: target._id.toString(), column: 'Premium', style: { borders: { top: null } } }],
        });
      } finally {
        DatasetRow.bulkWrite = original;
      }
      assert.deepEqual(operations[0].updateOne.update.$set, {
        'formatting.Premium': { borders: { bottom: { style: 'solid' } } },
      });
      assert.deepEqual(target.formatting.Premium, { borders: { bottom: { style: 'solid' } } });
    } finally {
      restore();
    }
  });

  it('unsets the whole cell when its last border edge is removed', async () => {
    const restore = withFake();
    try {
      const target = rows[2];
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{
          rowId: target._id.toString(),
          column: 'City',
          style: { borders: { left: { style: 'dotted', color: '#ff7a7a', width: 3 } } },
        }],
      });
      await updateSheetFormatting({
        ownerId,
        datasetId,
        sheetId,
        updates: [{ rowId: target._id.toString(), column: 'City', style: { borders: { left: null } } }],
      });
      // A cleared cell carries no formatting at all, so the field is unset.
      assert.deepEqual(target.formatting, {});
    } finally {
      restore();
    }
  });
});

/**
 * Every style the client can send must survive the request schema. These are
 * the exact shapes the browser produces, taken from the helpers in
 * `client/src/components/spreadsheet/cellStyle.js`.
 */
describe('formatting request schema', () => {
  const update = (style) => ({ updates: [{ rowId: 'a'.repeat(24), column: 'City', style }] });

  it('accepts a flat style', () => {
    assert.equal(formattingSchema.safeParse(update({ bold: true, fillColor: '#123456' })).success, true);
  });

  it('accepts a border patch on any side', () => {
    for (const side of ['top', 'bottom', 'left', 'right']) {
      const parsed = formattingSchema.safeParse(update({
        borders: { [side]: { style: 'solid', width: 2, color: '#1f6feb' } },
      }));
      assert.equal(parsed.success, true, `${side} should be accepted`);
    }
  });

  it('accepts the exact patch buildBorderUpdates sends for All Borders', () => {
    const edge = { style: 'solid', width: 1, color: '#4a4455' };
    const parsed = formattingSchema.safeParse(update({
      borders: { top: edge, bottom: edge, left: edge, right: edge },
    }));
    assert.equal(parsed.success, true);
  });

  it('accepts removing one side and every side', () => {
    assert.equal(formattingSchema.safeParse(update({ borders: { top: null } })).success, true);
    assert.equal(formattingSchema.safeParse(update({
      borders: { top: null, bottom: null, left: null, right: null },
    })).success, true);
  });

  it('accepts the inverse patch an undo sends for an unformatted cell', () => {
    // replaceStylePatch({}) expands to every property removed, borders included.
    const parsed = formattingSchema.safeParse(update({
      fontFamily: null,
      fontSize: null,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      fontColor: null,
      fillColor: null,
      borders: { top: null, bottom: null, left: null, right: null },
    }));
    assert.equal(parsed.success, true);
  });

  it('rejects a side that is not an object or null', () => {
    const parsed = formattingSchema.safeParse(update({ borders: { top: 'solid' } }));
    assert.equal(parsed.success, false);
  });

  it('rejects an unknown property inside a side', () => {
    const parsed = formattingSchema.safeParse(update({ borders: { top: { radius: 4 } } }));
    assert.equal(parsed.success, false);
  });

  it('rejects a side whose width is not a number', () => {
    const parsed = formattingSchema.safeParse(update({ borders: { top: { width: 'thick' } } }));
    assert.equal(parsed.success, false);
  });
});
