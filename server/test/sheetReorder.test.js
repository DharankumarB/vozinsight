/**
 * Worksheet reordering tests (Phase 3.7, Feature F).
 *
 * Reordering is the one worksheet operation the workbook did not have. These
 * tests exist because the obvious implementation — accept a subset and renumber
 * it — silently drops the worksheets that were not mentioned, which would make
 * sheets vanish from the tab bar while their rows were still in the database.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';

import Dataset from '../src/models/Dataset.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import { listSheets, reorderSheets } from '../src/services/sheet.service.js';
import { installFakeModels } from './helpers/fakeModels.js';

const ownerId = new mongoose.Types.ObjectId();
const otherOwnerId = new mongoose.Types.ObjectId();
const datasetId = new mongoose.Types.ObjectId();

const sheetA = new mongoose.Types.ObjectId();
const sheetB = new mongoose.Types.ObjectId();
const sheetC = new mongoose.Types.ObjectId();

const dataset = {
  _id: datasetId,
  ownerId,
  name: 'Reorder test',
  originalFileName: 'reorder.csv',
  columns: ['City', 'Premium'],
  rowCount: 3,
  dataVersion: 1,
  profileStale: false,
};

function makeSheets() {
  return [
    { _id: sheetA, datasetId, ownerId, name: 'First', columns: ['City'], rowCount: 1, position: 0, isDefault: false },
    { _id: sheetB, datasetId, ownerId, name: 'Second', columns: ['City'], rowCount: 1, position: 1, isDefault: false },
    { _id: sheetC, datasetId, ownerId, name: 'Third', columns: ['City'], rowCount: 1, position: 2, isDefault: false },
  ];
}

let sheets;

beforeEach(() => {
  sheets = makeSheets();
});

/**
 * The shared fake does not implement `bulkWrite` on DatasetSheet, so this test
 * patches it locally and applies the `$set` the service actually sends. A fake
 * that pretended the write succeeded would let a broken reorder pass.
 */
function installSheetBulkWrite() {
  const original = DatasetSheet.bulkWrite;
  DatasetSheet.bulkWrite = async (operations = []) => {
    for (const operation of operations) {
      const target = operation.updateOne;
      if (!target) continue;
      const sheet = sheets.find((candidate) => {
        if (target.filter._id && String(candidate._id) !== String(target.filter._id)) return false;
        if (target.filter.ownerId && String(candidate.ownerId) !== String(target.filter.ownerId)) return false;
        return true;
      });
      if (!sheet) continue;
      for (const [path, value] of Object.entries(target.update.$set || {})) {
        sheet[path] = value;
      }
    }
    return { modifiedCount: operations.length };
  };
  return () => { DatasetSheet.bulkWrite = original; };
}

describe('reorderSheets', () => {
  it('persists a new order and returns the sheets in it', async () => {
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      const result = await reorderSheets({
        ownerId,
        datasetId,
        sheetIds: [String(sheetC), String(sheetA), String(sheetB)],
      });
      assert.deepEqual(result.sheets.map((sheet) => sheet.id), [String(sheetC), String(sheetA), String(sheetB)]);
      // The order is stored, not just returned.
      assert.equal(sheets.find((sheet) => String(sheet._id) === String(sheetC)).position, 0);
      assert.equal(sheets.find((sheet) => String(sheet._id) === String(sheetA)).position, 1);
      assert.equal(sheets.find((sheet) => String(sheet._id) === String(sheetB)).position, 2);
    } finally {
      restoreBulk();
      restoreFake();
    }
  });

  it('refuses a partial list rather than dropping the unmentioned sheets', async () => {
    // The dangerous case: sending two of three ids must not silently remove the
    // third from the workbook's ordering.
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      await assert.rejects(
        () => reorderSheets({ ownerId, datasetId, sheetIds: [String(sheetA), String(sheetB)] }),
        /Provide every worksheet/,
      );
      // Nothing changed.
      assert.equal(sheets[0].position, 0);
      assert.equal(sheets[1].position, 1);
    } finally {
      restoreBulk();
      restoreFake();
    }
  });

  it('refuses a list that repeats a worksheet', async () => {
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      await assert.rejects(
        () => reorderSheets({
          ownerId,
          datasetId,
          sheetIds: [String(sheetA), String(sheetA), String(sheetB)],
        }),
        /more than once/,
      );
    } finally {
      restoreBulk();
      restoreFake();
    }
  });

  it('refuses an id that is not in this dataset', async () => {
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      await assert.rejects(
        () => reorderSheets({
          ownerId,
          datasetId,
          sheetIds: [String(sheetA), String(sheetB), String(new mongoose.Types.ObjectId())],
        }),
        /not in this dataset/,
      );
    } finally {
      restoreBulk();
      restoreFake();
    }
  });

  it('refuses an empty order', async () => {
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      await assert.rejects(() => reorderSheets({ ownerId, datasetId, sheetIds: [] }), /new order/);
    } finally {
      restoreBulk();
      restoreFake();
    }
  });

  it('cannot reorder another owner\'s worksheets', async () => {
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      await assert.rejects(
        () => reorderSheets({
          ownerId: otherOwnerId,
          datasetId,
          sheetIds: [String(sheetC), String(sheetA), String(sheetB)],
        }),
        /not found/i,
      );
      // The order is untouched.
      assert.equal(sheets[0].position, 0);
    } finally {
      restoreBulk();
      restoreFake();
    }
  });

  it('reordering is its own inverse', async () => {
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      await reorderSheets({
        ownerId,
        datasetId,
        sheetIds: [String(sheetC), String(sheetB), String(sheetA)],
      });
      await reorderSheets({
        ownerId,
        datasetId,
        sheetIds: [String(sheetA), String(sheetB), String(sheetC)],
      });
      assert.deepEqual(
        sheets.map((sheet) => sheet.position),
        [0, 1, 2],
        'the original order is restored',
      );
    } finally {
      restoreBulk();
      restoreFake();
    }
  });
});

describe('listSheets reflects a reorder', () => {
  /**
   * The bug the real-Chromium suite found.
   *
   * `listSheets` used to pin the default sheet to the front unconditionally. That
   * was harmless while nothing could change a position, but it made reordering
   * impossible to OBSERVE: the write succeeded, the positions changed, and the
   * list still returned the default first — so the workbook appeared to ignore
   * the user. A reorder that cannot be read back is not a reorder.
   */
  it('returns the sheets in the order that was persisted', async () => {
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      // The default sheet is sheetA (position 0). Move it to the end.
      await reorderSheets({
        ownerId,
        datasetId,
        sheetIds: [String(sheetC), String(sheetB), String(sheetA)],
      });
      const listed = await listSheets({ ownerId, datasetId });
      assert.deepEqual(
        listed.sheets.map((sheet) => sheet.id),
        [String(sheetC), String(sheetB), String(sheetA)],
      );
    } finally {
      restoreBulk();
      restoreFake();
    }
  });

  it('keeps the default sheet first when positions collide', async () => {
    // Datasets created before reordering existed may have duplicate positions.
    // The old behaviour — default first — is preserved as the tie-break, so
    // upgrading cannot reshuffle an existing workbook.
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      for (const sheet of sheets) sheet.position = 0;
      const listed = await listSheets({ ownerId, datasetId });
      assert.equal(listed.sheets[0].id, String(sheetA), 'the default sheet stays first on a tie');
    } finally {
      restoreBulk();
      restoreFake();
    }
  });

  it('returns a deterministic order when two non-default sheets share a position', async () => {
    const restoreFake = installFakeModels(dataset, [], sheets);
    const restoreBulk = installSheetBulkWrite();
    try {
      sheets[0].position = 0; // default
      sheets[1].position = 5;
      sheets[2].position = 5;
      const first = await listSheets({ ownerId, datasetId });
      const second = await listSheets({ ownerId, datasetId });
      assert.deepEqual(
        first.sheets.map((sheet) => sheet.id),
        second.sheets.map((sheet) => sheet.id),
        'the same input must always produce the same order',
      );
      assert.equal(first.sheets[0].id, String(sheetA));
    } finally {
      restoreBulk();
      restoreFake();
    }
  });
});
