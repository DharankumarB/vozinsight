import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeCellValue, normalizeSheetName } from '../src/services/sheet.service.js';

test('normalizes worksheet names with Excel-compatible rules', () => {
  assert.equal(normalizeSheetName('  Members  '), 'Members');
  assert.throws(() => normalizeSheetName(''), /Enter a sheet name/);
  assert.throws(() => normalizeSheetName('a'.repeat(32)), /at most 31/);
  assert.throws(() => normalizeSheetName('Bad/Name'), /cannot contain/);
  assert.throws(() => normalizeSheetName('History'), /reserved/);
});

test('coerces edited cell values only for explicitly typed columns', () => {
  assert.equal(normalizeCellValue(''), '');
  assert.equal(normalizeCellValue('   '), '');
  assert.equal(normalizeCellValue('42', 'number'), 42);
  assert.equal(normalizeCellValue('-3.5', 'number'), -3.5);
  assert.equal(normalizeCellValue('1e3', 'number'), 1000);
  assert.equal(normalizeCellValue('true', 'boolean'), true);
  assert.equal(normalizeCellValue('FALSE', 'boolean'), false);
  assert.equal(normalizeCellValue('2024-01-05', 'date'), '2024-01-05');
  assert.equal(normalizeCellValue(7), 7);
  assert.equal(normalizeCellValue(false), false);
  assert.equal(normalizeCellValue(null), '');
});

test('preserves identifiers and ambiguous text when the column type is unknown', () => {
  assert.equal(normalizeCellValue('001234'), '001234');
  assert.equal(normalizeCellValue('00045'), '00045');
  assert.equal(normalizeCellValue('987654321012'), '987654321012');
  assert.equal(normalizeCellValue('1e5'), '1e5');
  assert.equal(normalizeCellValue('TRUE'), 'TRUE');
  assert.equal(normalizeCellValue('42'), '42');
  assert.equal(normalizeCellValue('123456789012345678901234567890'), '123456789012345678901234567890');
});

test('keeps identifiers intact for string and date columns', () => {
  assert.equal(normalizeCellValue('001234', 'string'), '001234');
  assert.equal(normalizeCellValue('TRUE', 'string'), 'TRUE');
  assert.equal(normalizeCellValue('03/04/2024', 'date'), '03/04/2024');
});

test('still coerces inside a genuine number column', () => {
  assert.equal(normalizeCellValue('001234', 'number'), 1234);
  assert.equal(normalizeCellValue('987654321012', 'number'), 987654321012);
  assert.equal(normalizeCellValue('not numeric', 'number'), 'not numeric');
});

import mongoose from 'mongoose';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import {
  createSheet,
  deleteSheet,
  listSheets,
  renameSheet,
  updateSheetCells,
  updateSheetLayout,
} from '../src/services/sheet.service.js';

function installSheetFakes() {
  const datasetId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const dataset = {
    _id: datasetId,
    ownerId,
    name: 'Members',
    originalFileName: 'members.csv',
    columns: ['Name', 'Premium'],
    rowCount: 2,
    columnMetadata: [
      { name: 'Name', type: 'string' },
      { name: 'Premium', type: 'number' },
    ],
  };
  const sheets = [];
  const rows = [
    { _id: new mongoose.Types.ObjectId(), datasetId, rowIndex: 0, rowData: { Name: 'Asha', Premium: 120000 } },
    { _id: new mongoose.Types.ObjectId(), datasetId, rowIndex: 1, rowData: { Name: 'Ravi', Premium: 95000 } },
  ];
  const originals = {
    findOne: Dataset.findOne,
    updateOne: Dataset.updateOne,
    sheetFindOne: DatasetSheet.findOne,
    sheetFind: DatasetSheet.find,
    sheetCreate: DatasetSheet.create,
    sheetUpdateOne: DatasetSheet.updateOne,
    sheetDeleteOne: DatasetSheet.deleteOne,
    rowFind: DatasetRow.find,
    rowDeleteMany: DatasetRow.deleteMany,
    rowBulkWrite: DatasetRow.bulkWrite,
  };
  const matches = (sheet, filter = {}) => {
    if (filter._id && String(sheet._id) !== String(filter._id)) return false;
    if (filter.datasetId && String(sheet.datasetId) !== String(filter.datasetId)) return false;
    if (filter.ownerId && String(sheet.ownerId) !== String(filter.ownerId)) return false;
    if (filter.isDefault !== undefined && Boolean(sheet.isDefault) !== Boolean(filter.isDefault)) return false;
    return true;
  };
  Dataset.findOne = () => ({ select() { return this; }, async lean() { return dataset; } });
  Dataset.updateOne = async (filter, update) => {
    if (update.$inc) {
      for (const [field, amount] of Object.entries(update.$inc)) {
        dataset[field] = (dataset[field] || 0) + amount;
      }
    }
    if (update.$set) Object.assign(dataset, update.$set);
    return { modifiedCount: 1 };
  };
  DatasetSheet.findOne = (filter = {}) => {
    let documents = sheets.filter((entry) => matches(entry, filter));
    const chain = {
      select() { return chain; },
      sort(spec = {}) {
        const direction = spec.position === -1 ? -1 : 1;
        documents = [...documents].sort((left, right) => (left.position - right.position) * direction);
        return chain;
      },
      async lean() { return documents[0] || null; },
    };
    return chain;
  };
  DatasetSheet.find = (filter = {}) => {
    let documents = sheets.filter((entry) => matches(entry, filter));
    const chain = {
      select() { return chain; },
      sort() { return chain; },
      lean() { return chain; },
      then(resolve, reject) { Promise.resolve([...documents]).then(resolve, reject); },
    };
    return chain;
  };
  DatasetSheet.create = async (document) => {
    const sheet = { _id: new mongoose.Types.ObjectId(), ...document };
    sheets.push(sheet);
    return { toObject: () => sheet };
  };
  DatasetSheet.updateOne = async (filter, update) => {
    const sheet = sheets.find((entry) => matches(entry, filter));
    if (sheet && update.$set) Object.assign(sheet, update.$set);
    return { modifiedCount: sheet ? 1 : 0 };
  };
  DatasetSheet.deleteOne = async (filter) => {
    const index = sheets.findIndex((entry) => matches(entry, filter));
    if (index >= 0) sheets.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  };
  DatasetRow.find = (filter = {}) => {
    let documents = rows.filter((row) => {
      if (filter.datasetId && String(row.datasetId) !== String(filter.datasetId)) return false;
      if (filter._id?.$in && !filter._id.$in.map(String).includes(String(row._id))) return false;
      if (filter.sheetId && String(row.sheetId) !== String(filter.sheetId)) return false;
      return true;
    });
    const chain = {
      select() { return chain; },
      sort() { return chain; },
      lean() { return chain; },
      then(resolve, reject) { Promise.resolve([...documents]).then(resolve, reject); },
    };
    return chain;
  };
  DatasetRow.deleteMany = async (filter = {}) => {
    const before = rows.length;
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index];
      if (filter.datasetId && String(row.datasetId) !== String(filter.datasetId)) continue;
      if (filter.sheetId && String(row.sheetId) !== String(filter.sheetId)) continue;
      rows.splice(index, 1);
    }
    return { deletedCount: before - rows.length };
  };
  DatasetRow.bulkWrite = async (operations) => {
    for (const operation of operations) {
      const row = rows.find((entry) => String(entry._id) === String(operation.updateOne.filter._id));
      if (!row) continue;
      for (const [path, value] of Object.entries(operation.updateOne.update.$set || {})) {
        if (!path.startsWith('rowData.')) continue;
        row.rowData[path.slice('rowData.'.length)] = value;
      }
    }
    return { modifiedCount: operations.length };
  };
  return {
    datasetId,
    ownerId,
    dataset,
    sheets,
    rows,
    restore() {
      Dataset.findOne = originals.findOne;
    Dataset.updateOne = originals.updateOne;
      DatasetSheet.findOne = originals.sheetFindOne;
      DatasetSheet.find = originals.sheetFind;
      DatasetSheet.create = originals.sheetCreate;
      DatasetSheet.updateOne = originals.sheetUpdateOne;
      DatasetSheet.deleteOne = originals.sheetDeleteOne;
      DatasetRow.find = originals.rowFind;
      DatasetRow.deleteMany = originals.rowDeleteMany;
      DatasetRow.bulkWrite = originals.rowBulkWrite;
    },
  };
}

test('lists and creates worksheets with an implicit default sheet', async () => {
  const fake = installSheetFakes();
  try {
    const listed = await listSheets({ ownerId: fake.ownerId, datasetId: fake.datasetId.toString() });
    assert.equal(listed.sheets.length, 1);
    assert.equal(listed.sheets[0].name, 'Sheet1');
    assert.equal(listed.sheets[0].isDefault, true);
    assert.equal(listed.sheets[0].rowCount, 2);

    const created = await createSheet({ ownerId: fake.ownerId, datasetId: fake.datasetId.toString(), name: 'Claims' });
    assert.equal(created.name, 'Claims');
    assert.equal(created.isDefault, false);
    assert.equal(created.position, 1);
    await assert.rejects(
      () => createSheet({ ownerId: fake.ownerId, datasetId: fake.datasetId.toString(), name: 'claims' }),
      /already exists/,
    );
  } finally {
    fake.restore();
  }
});

test('renames, layouts, edits cells, and deletes worksheets', async () => {
  const fake = installSheetFakes();
  try {
    const listed = await listSheets({ ownerId: fake.ownerId, datasetId: fake.datasetId.toString() });
    const defaultId = listed.sheets[0].id;
    const renamed = await renameSheet({ ownerId: fake.ownerId, datasetId: fake.datasetId.toString(), sheetId: defaultId, name: 'Members 2026' });
    assert.equal(renamed.name, 'Members 2026');

    const layout = await updateSheetLayout({
      ownerId: fake.ownerId,
      datasetId: fake.datasetId.toString(),
      sheetId: defaultId,
      layout: { hiddenColumns: ['Premium'], hiddenRows: [1], columnWidths: { Name: 220 }, frozenColumns: 1 },
    });
    assert.deepEqual(layout.hiddenColumns, ['Premium']);
    assert.deepEqual(layout.hiddenRows, [1]);
    assert.equal(layout.columnWidths.Name, 220);
    assert.equal(layout.frozenColumns, 1);

    const update = await updateSheetCells({
      ownerId: fake.ownerId,
      datasetId: fake.datasetId.toString(),
      sheetId: defaultId,
      updates: [
        { rowId: String(fake.rows[0]._id), column: 'Name', value: 'Asha Rao' },
        { rowId: String(fake.rows[0]._id), column: 'Premium', value: '125000' },
      ],
    });
    assert.equal(update.updated, 2);
    assert.equal(fake.rows[0].rowData.Name, 'Asha Rao');
    assert.equal(fake.rows[0].rowData.Premium, 125000);

    const second = await createSheet({ ownerId: fake.ownerId, datasetId: fake.datasetId.toString(), name: 'Claims' });
    const deleted = await deleteSheet({ ownerId: fake.ownerId, datasetId: fake.datasetId.toString(), sheetId: second.id });
    assert.equal(deleted.deleted, true);
    await assert.rejects(
      () => deleteSheet({ ownerId: fake.ownerId, datasetId: fake.datasetId.toString(), sheetId: defaultId }),
      /default sheet cannot be deleted/,
    );
  } finally {
    fake.restore();
  }
});
