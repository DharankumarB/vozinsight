import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import FilterView from '../src/models/FilterView.js';
import {
  deleteSheet,
  getSheet,
  listSheets,
  updateSheetCells,
  updateSheetLayout,
} from '../src/services/sheet.service.js';
import { deleteDataset, getDatasetRow } from '../src/services/dataset.service.js';

const ownerA = new mongoose.Types.ObjectId();
const ownerB = new mongoose.Types.ObjectId();
const datasetA = new mongoose.Types.ObjectId();
const datasetB = new mongoose.Types.ObjectId();
const sheetA = new mongoose.Types.ObjectId();
const sheetB = new mongoose.Types.ObjectId();
const rowA = new mongoose.Types.ObjectId();
const rowB = new mongoose.Types.ObjectId();

function seed() {
  const datasets = [
    { _id: datasetA, ownerId: ownerA, name: 'A data', originalFileName: 'a.csv', columns: ['Name', 'Premium'], rowCount: 1, columnMetadata: [{ name: 'Name', type: 'string' }, { name: 'Premium', type: 'number' }] },
    { _id: datasetB, ownerId: ownerB, name: 'B data', originalFileName: 'b.csv', columns: ['Name', 'Premium'], rowCount: 1, columnMetadata: [{ name: 'Name', type: 'string' }, { name: 'Premium', type: 'number' }] },
  ];
  const sheets = [
    { _id: sheetA, datasetId: datasetA, ownerId: ownerA, name: 'Sheet1', position: 0, columns: ['Name', 'Premium'], rowCount: 1, isDefault: true, frozenRows: 1 },
    { _id: sheetB, datasetId: datasetB, ownerId: ownerB, name: 'Sheet1', position: 0, columns: ['Name', 'Premium'], rowCount: 1, isDefault: true, frozenRows: 1 },
  ];
  const rows = [
    { _id: rowA, datasetId: datasetA, rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 } },
    { _id: rowB, datasetId: datasetB, rowIndex: 0, rowData: { Name: 'Private B', Premium: 999999 } },
  ];
  const views = [
    { _id: 'viewA', datasetId: datasetA, sheetId: sheetA, ownerId: ownerA, name: 'A view', filters: { logic: 'and', conditions: [] }, sort: [] },
    { _id: 'viewB', datasetId: datasetB, sheetId: sheetB, ownerId: ownerB, name: 'B view', filters: { logic: 'and', conditions: [] }, sort: [] },
  ];
  return { datasets, sheets, rows, views };
}

function same(left, right) {
  return String(left) === String(right);
}

function matchesSheet(sheet, filter = {}) {
  if (filter._id && !same(sheet._id, filter._id)) return false;
  if (filter.datasetId && !same(sheet.datasetId, filter.datasetId)) return false;
  if (filter.ownerId && !same(sheet.ownerId, filter.ownerId)) return false;
  if (filter.isDefault !== undefined && Boolean(sheet.isDefault) !== Boolean(filter.isDefault)) return false;
  return true;
}

function matchesRow(row, filter = {}) {
  if (filter.datasetId && !same(row.datasetId, filter.datasetId)) return false;
  if (filter._id && !filter._id.$in && !same(row._id, filter._id)) return false;
  if (filter._id?.$in && !filter._id.$in.map(String).includes(String(row._id))) return false;
  const sheetClause = filter.sheetId;
  if (sheetClause && typeof sheetClause === 'object' && '$exists' in sheetClause) {
    if (sheetClause.$exists && row.sheetId === undefined) return false;
    if (!sheetClause.$exists && row.sheetId !== undefined) return false;
  } else if (sheetClause !== undefined && String(row.sheetId ?? null) !== String(sheetClause)) {
    return false;
  }
  if (filter.$or && !filter.$or.some((clause) => matchesRow(row, clause))) return false;
  return true;
}

function installFakes() {
  const state = seed();
  const originals = {
    findOne: Dataset.findOne,
    updateOne: Dataset.updateOne,
    deleteOne: Dataset.deleteOne,
    sheetFindOne: DatasetSheet.findOne,
    sheetFind: DatasetSheet.find,
    sheetDeleteMany: DatasetSheet.deleteMany,
    rowFind: DatasetRow.find,
    rowFindOne: DatasetRow.findOne,
    rowDeleteMany: DatasetRow.deleteMany,
    rowBulkWrite: DatasetRow.bulkWrite,
    viewDeleteMany: FilterView.deleteMany,
  };

  Dataset.findOne = (filter = {}) => {
    const found = state.datasets.find((dataset) => {
      if (filter._id && !same(dataset._id, filter._id)) return false;
      if (filter.ownerId && !same(dataset.ownerId, filter.ownerId)) return false;
      return true;
    }) || null;
    const chain = {
      select() { return chain; },
      async lean() { return found; },
      then(resolve, reject) { Promise.resolve(found).then(resolve, reject); },
    };
    return chain;
  };
  Dataset.updateOne = async (filter, update) => {
    const found = state.datasets.find((dataset) => same(dataset._id, filter._id));
    if (found && update.$set) Object.assign(found, update.$set);
    return { modifiedCount: found ? 1 : 0 };
  };
  Dataset.deleteOne = async (filter) => {
    const index = state.datasets.findIndex((dataset) => same(dataset._id, filter._id) && same(dataset.ownerId, filter.ownerId));
    if (index >= 0) state.datasets.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  };

  DatasetSheet.findOne = (filter = {}) => {
    const found = state.sheets.find((sheet) => matchesSheet(sheet, filter)) || null;
    return { select() { return this; }, async lean() { return found; } };
  };
  DatasetSheet.find = (filter = {}) => {
    let documents = state.sheets.filter((sheet) => matchesSheet(sheet, filter));
    const chain = {
      select() { return chain; },
      sort() { return chain; },
      async lean() { return [...documents]; },
      then(resolve, reject) { Promise.resolve([...documents]).then(resolve, reject); },
    };
    return chain;
  };
  DatasetSheet.deleteMany = async (filter) => {
    const before = state.sheets.length;
    for (let index = state.sheets.length - 1; index >= 0; index -= 1) {
      if (matchesSheet(state.sheets[index], filter)) state.sheets.splice(index, 1);
    }
    return { deletedCount: before - state.sheets.length };
  };

  FilterView.deleteMany = async (filter) => {
    const before = state.views.length;
    for (let index = state.views.length - 1; index >= 0; index -= 1) {
      const view = state.views[index];
      if (filter.datasetId && !same(view.datasetId, filter.datasetId)) continue;
      if (filter.ownerId && !same(view.ownerId, filter.ownerId)) continue;
      state.views.splice(index, 1);
    }
    return { deletedCount: before - state.views.length };
  };

  DatasetRow.findOne = (filter = {}) => {
    const found = state.rows.find((row) => matchesRow(row, filter)) || null;
    const chain = {
      select() { return chain; },
      async lean() { return found; },
    };
    return chain;
  };
  DatasetRow.find = (filter = {}) => {
    let documents = state.rows.filter((row) => matchesRow(row, filter));
    const chain = {
      select() { return chain; },
      sort() { return chain; },
      async lean() { return [...documents]; },
      then(resolve, reject) { Promise.resolve([...documents]).then(resolve, reject); },
    };
    return chain;
  };
  DatasetRow.deleteMany = async (filter) => {
    const before = state.rows.length;
    for (let index = state.rows.length - 1; index >= 0; index -= 1) {
      if (matchesRow(state.rows[index], filter)) state.rows.splice(index, 1);
    }
    return { deletedCount: before - state.rows.length };
  };
  DatasetRow.bulkWrite = async (operations) => {
    for (const operation of operations) {
      const filter = operation.updateOne.filter;
      const row = state.rows.find((candidate) => matchesRow(candidate, filter));
      if (!row) continue;
      for (const [path, value] of Object.entries(operation.updateOne.update.$set || {})) {
        if (!path.startsWith('rowData.')) continue;
        row.rowData[path.slice('rowData.'.length)] = value;
      }
    }
    return { modifiedCount: operations.length };
  };

  return {
    state,
    restore() {
      Dataset.findOne = originals.findOne;
      Dataset.updateOne = originals.updateOne;
      Dataset.deleteOne = originals.deleteOne;
      DatasetSheet.findOne = originals.sheetFindOne;
      DatasetSheet.find = originals.sheetFind;
      DatasetSheet.deleteMany = originals.sheetDeleteMany;
      DatasetRow.find = originals.rowFind;
      DatasetRow.findOne = originals.rowFindOne;
      DatasetRow.deleteMany = originals.rowDeleteMany;
      DatasetRow.bulkWrite = originals.rowBulkWrite;
      FilterView.deleteMany = originals.viewDeleteMany;
    },
  };
}

test('rejects a cell update that targets another user\'s row id', async () => {
  const fake = installFakes();
  try {
    const error = await updateSheetCells({
      ownerId: ownerA,
      datasetId: datasetA.toString(),
      sheetId: sheetA.toString(),
      updates: [{ rowId: rowB.toString(), column: 'Premium', value: '1' }],
    }).then(() => null, (caught) => caught);

    assert.ok(error);
    assert.equal(error.statusCode, 400);
    // The foreign row must be untouched.
    assert.equal(fake.state.rows.find((row) => same(row._id, rowB)).rowData.Premium, 999999);
  } finally {
    fake.restore();
  }
});

test('never returns another user\'s row data when ids are mixed', async () => {
  const fake = installFakes();
  try {
    const result = await updateSheetCells({
      ownerId: ownerA,
      datasetId: datasetA.toString(),
      sheetId: sheetA.toString(),
      updates: [
        { rowId: rowA.toString(), column: 'Premium', value: '130000' },
        { rowId: rowB.toString(), column: 'Premium', value: '1' },
      ],
    });

    assert.equal(result.updated, 1);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].id, rowA.toString());
    assert.deepEqual(result.rows.map((row) => row.id).includes(rowB.toString()), false);
    // The foreign row must be untouched.
    assert.equal(fake.state.rows.find((row) => same(row._id, rowB)).rowData.Premium, 999999);
  } finally {
    fake.restore();
  }
});

test('denies worksheet access across users', async () => {
  const fake = installFakes();
  try {
    await assert.rejects(
      () => getSheet({ ownerId: ownerA, datasetId: datasetB.toString(), sheetId: sheetB.toString() }),
      /Sheet not found/,
    );
    await assert.rejects(
      () => listSheets({ ownerId: ownerA, datasetId: datasetB.toString() }),
      /Dataset not found/,
    );
    await assert.rejects(
      () => deleteSheet({ ownerId: ownerA, datasetId: datasetB.toString(), sheetId: sheetB.toString() }),
      /Sheet not found/,
    );
    await assert.rejects(
      () => updateSheetLayout({ ownerId: ownerA, datasetId: datasetB.toString(), sheetId: sheetB.toString(), layout: { frozenRows: 2 } }),
      /Sheet not found/,
    );
    assert.equal(fake.state.sheets.length, 2);
  } finally {
    fake.restore();
  }
});

test('denies dataset and row access across users', async () => {
  const fake = installFakes();
  try {
    assert.equal(await deleteDataset({ ownerId: ownerA, datasetId: datasetB.toString() }), false);
    assert.equal(await getDatasetRow({ ownerId: ownerA, datasetId: datasetB.toString(), rowId: rowB.toString() }), null);
    assert.equal(await getDatasetRow({ ownerId: ownerB, datasetId: datasetB.toString(), rowId: rowA.toString() }), null);
    assert.equal(fake.state.datasets.length, 2);
    assert.equal(fake.state.rows.length, 2);
  } finally {
    fake.restore();
  }
});

test('deleting a dataset removes its worksheets and rows', async () => {
  const fake = installFakes();
  try {
    assert.equal(await deleteDataset({ ownerId: ownerA, datasetId: datasetA.toString() }), true);
    assert.equal(fake.state.datasets.length, 1);
    assert.equal(fake.state.sheets.filter((sheet) => same(sheet.datasetId, datasetA)).length, 0);
    assert.equal(fake.state.rows.filter((row) => same(row.datasetId, datasetA)).length, 0);
    // The other user is untouched.
    assert.equal(fake.state.sheets.filter((sheet) => same(sheet.datasetId, datasetB)).length, 1);
    assert.equal(fake.state.rows.filter((row) => same(row.datasetId, datasetB)).length, 1);
    // Saved views belong to the workbook and must not survive its deletion.
    assert.equal(fake.state.views.filter((view) => same(view.datasetId, datasetA)).length, 0);
    assert.equal(fake.state.views.filter((view) => same(view.datasetId, datasetB)).length, 1,
      'the other user\'s views must be untouched');
  } finally {
    fake.restore();
  }
});
