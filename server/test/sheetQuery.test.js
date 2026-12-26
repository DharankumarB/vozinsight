import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import {
  countFilteredRows,
  loadQueryContext,
  queryDatasetRowsPage,
  resolveSheetFilter,
  streamDatasetRows,
} from '../src/services/datasetQuery.service.js';
import { installFakeModels } from './helpers/fakeModels.js';

const datasetId = new mongoose.Types.ObjectId();
const ownerId = new mongoose.Types.ObjectId();
const otherOwnerId = new mongoose.Types.ObjectId();
const claimsSheetId = new mongoose.Types.ObjectId();
const foreignSheetId = new mongoose.Types.ObjectId();

const dataset = {
  _id: datasetId,
  ownerId,
  name: 'Worksheet query test',
  originalFileName: 'worksheets.csv',
  columns: ['name', 'amount'],
  rowCount: 5,
  status: 'ready',
  profiledAt: new Date(),
  healthScore: 100,
  profilingSummary: { totalRows: 5 },
  columnMetadata: [
    { name: 'name', type: 'string', uniqueCount: 5, missingCount: 0 },
    { name: 'amount', type: 'number', uniqueCount: 5, missingCount: 0 },
  ],
};

const claimsSheet = {
  _id: claimsSheetId,
  datasetId,
  ownerId,
  name: 'Claims',
  isDefault: false,
  columns: ['name', 'amount'],
  rowCount: 2,
};

const foreignSheet = {
  _id: foreignSheetId,
  datasetId,
  ownerId: otherOwnerId,
  name: 'Private',
  isDefault: false,
  columns: ['name', 'amount'],
  rowCount: 1,
};

// Default-sheet rows carry no sheetId; Claims rows carry claimsSheetId.
const rows = [
  { _id: new mongoose.Types.ObjectId(), datasetId, rowIndex: 0, rowData: { name: 'Asha', amount: 100 } },
  { _id: new mongoose.Types.ObjectId(), datasetId, rowIndex: 1, rowData: { name: 'Ravi', amount: 200 } },
  { _id: new mongoose.Types.ObjectId(), datasetId, sheetId: claimsSheetId, rowIndex: 0, rowData: { name: 'Claim A', amount: 500 } },
  { _id: new mongoose.Types.ObjectId(), datasetId, sheetId: claimsSheetId, rowIndex: 1, rowData: { name: 'Claim B', amount: 750 } },
  { _id: new mongoose.Types.ObjectId(), datasetId, sheetId: foreignSheetId, rowIndex: 0, rowData: { name: 'Secret', amount: 999 } },
];

function withFakeModels(run) {
  return async () => {
    const restore = installFakeModels(dataset, rows, [claimsSheet, foreignSheet]);
    try {
      await run();
    } finally {
      restore();
    }
  };
}

test('resolveSheetFilter scopes to the default sheet when no sheet is given', withFakeModels(async () => {
  const filter = await resolveSheetFilter({ ownerId, datasetId });
  assert.deepEqual(filter, { $or: [{ sheetId: { $exists: false } }, { sheetId: null }] });
}));

test('resolveSheetFilter scopes to a non-default worksheet', withFakeModels(async () => {
  const filter = await resolveSheetFilter({ ownerId, datasetId, sheetId: claimsSheetId.toString() });
  assert.deepEqual(filter, { sheetId: claimsSheetId });
}));

test('resolveSheetFilter rejects a worksheet owned by another user', withFakeModels(async () => {
  const filter = await resolveSheetFilter({ ownerId, datasetId, sheetId: foreignSheetId.toString() });
  assert.equal(filter, null);
}));

test('resolveSheetFilter rejects a malformed worksheet id', withFakeModels(async () => {
  const filter = await resolveSheetFilter({ ownerId, datasetId, sheetId: 'not-an-object-id' });
  assert.equal(filter, null);
}));

test('loadQueryContext resolves the worksheet and its columns', withFakeModels(async () => {
  const context = await loadQueryContext({ ownerId, datasetId, sheetId: claimsSheetId.toString() });
  assert.ok(context);
  assert.equal(context.sheet.name, 'Claims');
  assert.deepEqual(context.sheet.columns, ['name', 'amount']);
  assert.deepEqual(context.sheetFilter, { sheetId: claimsSheetId });

  const missing = await loadQueryContext({ ownerId, datasetId, sheetId: new mongoose.Types.ObjectId().toString() });
  assert.equal(missing, null);
}));

test('paginates rows inside the selected worksheet only', withFakeModels(async () => {
  const context = await loadQueryContext({ ownerId, datasetId, sheetId: claimsSheetId.toString() });
  const result = await queryDatasetRowsPage({ context, spec: { logic: 'and', conditions: [] }, page: 1, limit: 20 });
  assert.equal(result.pagination.total, 2);
  assert.deepEqual(result.rows.map((row) => row.rowData.name), ['Claim A', 'Claim B']);
  assert.ok(result.rows.every((row) => row.sheetId === String(claimsSheetId)));

  const defaultContext = await loadQueryContext({ ownerId, datasetId });
  const defaultResult = await queryDatasetRowsPage({ context: defaultContext, spec: { logic: 'and', conditions: [] }, page: 1, limit: 20 });
  assert.equal(defaultResult.pagination.total, 2);
  assert.deepEqual(defaultResult.rows.map((row) => row.rowData.name), ['Asha', 'Ravi']);
}));

test('counts and streams only the selected worksheet', withFakeModels(async () => {
  const context = await loadQueryContext({ ownerId, datasetId, sheetId: claimsSheetId.toString() });
  assert.equal(await countFilteredRows({ context, spec: { logic: 'and', conditions: [] } }), 2);

  const streamed = [];
  for await (const row of streamDatasetRows({ context, spec: { logic: 'and', conditions: [] } })) {
    streamed.push(row.rowData.name);
  }
  assert.deepEqual(streamed, ['Claim A', 'Claim B']);
}));

test('applies filters inside the selected worksheet', withFakeModels(async () => {
  const context = await loadQueryContext({ ownerId, datasetId, sheetId: claimsSheetId.toString() });
  const spec = { logic: 'and', conditions: [{ column: 'amount', operator: 'greaterThanOrEqual', value: '600' }] };
  const result = await queryDatasetRowsPage({ context, spec, page: 1, limit: 20 });
  assert.equal(result.pagination.total, 1);
  assert.equal(result.rows[0].rowData.name, 'Claim B');
}));
