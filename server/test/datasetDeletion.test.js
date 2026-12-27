import assert from 'node:assert/strict';
import { test } from 'node:test';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import FilterView from '../src/models/FilterView.js';
import { deleteDataset } from '../src/services/dataset.service.js';

/**
 * Deleting a workbook must remove every dataset-owned collection. Saved views
 * were introduced in Phase 2 and were initially left behind, accumulating orphan
 * documents that no dataset could ever address.
 */
function installFakes() {
  const original = {
    datasetFindOne: Dataset.findOne,
    datasetDeleteOne: Dataset.deleteOne,
    rowDeleteMany: DatasetRow.deleteMany,
    sheetDeleteMany: DatasetSheet.deleteMany,
    viewDeleteMany: FilterView.deleteMany,
  };
  const calls = { row: [], sheet: [], view: [], dataset: [] };

  Dataset.findOne = (filter = {}) => {
    // `.select('_id')` is awaited directly by the service, so the chain itself
    // must be thenable rather than merely exposing `.lean()`.
    const document = { _id: filter._id };
    const chain = {
      select() { return chain; },
      async lean() { return document; },
      then(resolve, reject) { Promise.resolve(document).then(resolve, reject); },
    };
    return chain;
  };
  Dataset.deleteOne = async (filter = {}) => { calls.dataset.push(filter); return { deletedCount: 1 }; };
  DatasetRow.deleteMany = async (filter = {}) => { calls.row.push(filter); return { deletedCount: 1 }; };
  DatasetSheet.deleteMany = async (filter = {}) => { calls.sheet.push(filter); return { deletedCount: 1 }; };
  FilterView.deleteMany = async (filter = {}) => { calls.view.push(filter); return { deletedCount: 1 }; };

  return {
    calls,
    restore() {
      Dataset.findOne = original.datasetFindOne;
      Dataset.deleteOne = original.datasetDeleteOne;
      DatasetRow.deleteMany = original.rowDeleteMany;
      DatasetSheet.deleteMany = original.sheetDeleteMany;
      FilterView.deleteMany = original.viewDeleteMany;
    },
  };
}

test('deleting a dataset removes its rows, worksheets and saved views', async () => {
  const { calls, restore } = installFakes();
  try {
    const deleted = await deleteDataset({ ownerId: 'owner-1', datasetId: 'dataset-1' });
    assert.equal(deleted, true);
    assert.equal(calls.row.length, 1);
    assert.equal(calls.sheet.length, 1);
    assert.equal(calls.view.length, 1, 'saved views must be deleted with the workbook');
    assert.equal(calls.dataset.length, 1);
    assert.equal(String(calls.view[0].datasetId), 'dataset-1');
    assert.equal(String(calls.view[0].ownerId), 'owner-1', 'the delete must stay scoped to the owner');
  } finally {
    restore();
  }
});

test('deleting a dataset the user does not own removes nothing', async () => {
  const original = {
    datasetFindOne: Dataset.findOne,
    datasetDeleteOne: Dataset.deleteOne,
    rowDeleteMany: DatasetRow.deleteMany,
    sheetDeleteMany: DatasetSheet.deleteMany,
    viewDeleteMany: FilterView.deleteMany,
  };
  const calls = [];
  Dataset.findOne = () => {
    const chain = {
      select() { return chain; },
      async lean() { return null; },
      then(resolve, reject) { Promise.resolve(null).then(resolve, reject); },
    };
    return chain;
  };
  Dataset.deleteOne = async () => { calls.push('dataset'); return { deletedCount: 0 }; };
  DatasetRow.deleteMany = async () => { calls.push('row'); return { deletedCount: 0 }; };
  DatasetSheet.deleteMany = async () => { calls.push('sheet'); return { deletedCount: 0 }; };
  FilterView.deleteMany = async () => { calls.push('view'); return { deletedCount: 0 }; };
  try {
    const deleted = await deleteDataset({ ownerId: 'other', datasetId: 'dataset-1' });
    assert.equal(deleted, false);
    assert.deepEqual(calls, [], 'no collection may be touched when the owner check fails');
  } finally {
    Dataset.findOne = original.datasetFindOne;
    Dataset.deleteOne = original.datasetDeleteOne;
    DatasetRow.deleteMany = original.rowDeleteMany;
    DatasetSheet.deleteMany = original.sheetDeleteMany;
    FilterView.deleteMany = original.viewDeleteMany;
  }
});
