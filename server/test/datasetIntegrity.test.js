import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { rowQuerySchema } from '../src/controllers/dataset.controller.js';
import { loadQueryContext, queryDatasetRowsPage } from '../src/services/datasetQuery.service.js';
import { installFakeModels } from './helpers/fakeModels.js';

/* ------------------------------------------------------------------ */
/* Contract: the rows endpoint must accept what VozGrid actually sends */
/* ------------------------------------------------------------------ */

test('row query schema accepts the page size VozGrid requests', () => {
  // client/src/services/spreadsheetApi.js -> fetchSheetRows default limit is 200,
  // and client/src/pages/Spreadsheet.jsx sets PAGE_SIZE = 200.
  const accepted = rowQuerySchema.safeParse({ page: 1, limit: 200, search: '' });
  assert.equal(accepted.success, true, JSON.stringify(accepted.error?.flatten().fieldErrors));
  assert.equal(accepted.data.limit, 200);

  const max = rowQuerySchema.safeParse({ page: 1, limit: 1000, search: '' });
  assert.equal(max.success, true);

  const overflow = rowQuerySchema.safeParse({ page: 1, limit: 1001, search: '' });
  assert.equal(overflow.success, false);
  assert.ok(overflow.error.issues.some((issue) => issue.path.includes('limit')));
});

test('row query schema accepts every optional VozGrid parameter together', () => {
  const result = rowQuerySchema.safeParse({
    page: 3,
    limit: 200,
    search: 'ash',
    filters: JSON.stringify({ logic: 'and', conditions: [] }),
    sort: JSON.stringify([{ column: 'Total', direction: 'desc' }]),
    sheetId: new mongoose.Types.ObjectId().toString(),
  });
  assert.equal(result.success, true, JSON.stringify(result.error?.flatten().fieldErrors));
});

/* ------------------------------------------------------------------ */
/* Critical dataset test: 1,000 rows x 9 columns, one worksheet        */
/* ------------------------------------------------------------------ */

const COLUMNS = [
  'Transaction ID',
  'Date',
  'Customer',
  'Product',
  'Category',
  'Quantity',
  'Unit Price',
  'Total',
  'Region',
];

function buildDataset(ownerId, datasetId, rowCount = 1000) {
  return {
    _id: datasetId,
    ownerId,
    name: 'retail_sales_dataset',
    originalFileName: 'retail_sales_dataset.csv',
    columns: COLUMNS,
    rowCount,
    status: 'ready',
    profiledAt: new Date(),
    healthScore: 98,
    profilingSummary: { totalRows: rowCount },
    columnMetadata: [
      { name: 'Transaction ID', type: 'string' },
      { name: 'Date', type: 'date' },
      { name: 'Customer', type: 'string' },
      { name: 'Product', type: 'string' },
      { name: 'Category', type: 'string' },
      { name: 'Quantity', type: 'number' },
      { name: 'Unit Price', type: 'number' },
      { name: 'Total', type: 'number' },
      { name: 'Region', type: 'string' },
    ],
  };
}

/** Rows exactly as the upload pipeline stores them: no sheetId on the default sheet. */
function buildRows(datasetId, count = 1000) {
  return Array.from({ length: count }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    datasetId,
    rowIndex: index,
    rowData: {
      'Transaction ID': `TX-${String(index + 1).padStart(6, '0')}`,
      Date: `2024-01-${String((index % 28) + 1).padStart(2, '0')}`,
      Customer: `Customer ${index + 1}`,
      Product: `Product ${index + 1}`,
      Category: index % 2 === 0 ? 'Electronics' : 'Home',
      Quantity: (index % 5) + 1,
      'Unit Price': 10 + (index % 50),
      Total: ((index % 5) + 1) * (10 + (index % 50)),
      Region: ['North', 'South', 'East', 'West'][index % 4],
    },
  }));
}

test('loads every uploaded row through the default worksheet, across pages', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const datasetId = new mongoose.Types.ObjectId();
  const dataset = buildDataset(ownerId, datasetId);
  const rows = buildRows(datasetId);
  const defaultSheet = {
    _id: new mongoose.Types.ObjectId(),
    datasetId,
    ownerId,
    name: 'Sheet1',
    position: 0,
    columns: COLUMNS,
    rowCount: 1000,
    isDefault: true,
    frozenRows: 1,
  };

  const restore = installFakeModels(dataset, rows, [defaultSheet]);
  try {
    const context = await loadQueryContext({
      ownerId,
      datasetId: datasetId.toString(),
      sheetId: defaultSheet._id.toString(),
    });
    assert.ok(context, 'context must resolve for the default worksheet');
    assert.equal(context.sheet.isDefault, true);
    assert.deepEqual(context.sheet.columns, COLUMNS);

    const spec = { logic: 'and', conditions: [] };
    const seen = new Set();
    const collected = [];
    let page = 1;
    let pages = Infinity;

    while (page <= pages) {
      const result = await queryDatasetRowsPage({ context, spec, page, limit: 200 });
      pages = result.pagination.pages;
      assert.equal(result.pagination.total, 1000);
      for (const row of result.rows) {
        assert.ok(!seen.has(row.id), `duplicate row id ${row.id} on page ${page}`);
        seen.add(row.id);
        collected.push(row);
      }
      page += 1;
      assert.ok(page <= 6, 'pagination must terminate');
    }

    assert.equal(collected.length, 1000);
    assert.equal(seen.size, 1000);
    assert.equal(pages, 5);

    // Row order is preserved.
    assert.deepEqual(collected.map((row) => row.rowIndex), Array.from({ length: 1000 }, (_, i) => i));

    // First and last records match the original upload exactly.
    assert.deepEqual(collected[0].rowData, rows[0].rowData);
    assert.deepEqual(collected[999].rowData, rows[999].rowData);

    // Every column header is present on every row.
    for (const row of collected) {
      assert.deepEqual(Object.keys(row.rowData), COLUMNS);
    }
  } finally {
    restore();
  }
});

test('default worksheet rows are not excluded by the sheet filter', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const datasetId = new mongoose.Types.ObjectId();
  const dataset = buildDataset(ownerId, datasetId, 3);
  const rows = buildRows(datasetId, 3);
  const defaultSheet = {
    _id: new mongoose.Types.ObjectId(),
    datasetId,
    ownerId,
    name: 'Sheet1',
    position: 0,
    columns: COLUMNS,
    rowCount: 3,
    isDefault: true,
    frozenRows: 1,
  };

  const restore = installFakeModels(dataset, rows, [defaultSheet]);
  try {
    // Uploaded rows carry no sheetId; the default worksheet filter must match them.
    const context = await loadQueryContext({
      ownerId,
      datasetId: datasetId.toString(),
      sheetId: defaultSheet._id.toString(),
    });
    const result = await queryDatasetRowsPage({ context, spec: { logic: 'and', conditions: [] }, page: 1, limit: 200 });
    assert.equal(result.pagination.total, 3);
    assert.equal(result.rows.length, 3);
  } finally {
    restore();
  }
});

test('a non-default worksheet only sees its own rows', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const datasetId = new mongoose.Types.ObjectId();
  const dataset = buildDataset(ownerId, datasetId, 3);
  const defaultSheetId = new mongoose.Types.ObjectId();
  const copySheetId = new mongoose.Types.ObjectId();
  const rows = [
    ...buildRows(datasetId, 2),
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId: copySheetId, rowIndex: 0, rowData: buildRows(datasetId, 1)[0].rowData },
  ];
  const sheets = [
    { _id: defaultSheetId, datasetId, ownerId, name: 'Sheet1', position: 0, columns: COLUMNS, rowCount: 2, isDefault: true, frozenRows: 1 },
    { _id: copySheetId, datasetId, ownerId, name: 'Sheet1 copy', position: 1, columns: COLUMNS, rowCount: 1, isDefault: false, frozenRows: 1 },
  ];

  const restore = installFakeModels(dataset, rows, sheets);
  try {
    const copyContext = await loadQueryContext({
      ownerId,
      datasetId: datasetId.toString(),
      sheetId: copySheetId.toString(),
    });
    const copyResult = await queryDatasetRowsPage({ context: copyContext, spec: { logic: 'and', conditions: [] }, page: 1, limit: 200 });
    assert.equal(copyResult.pagination.total, 1);
    assert.equal(copyResult.rows[0].sheetId, copySheetId.toString());

    const defaultContext = await loadQueryContext({ ownerId, datasetId: datasetId.toString(), sheetId: defaultSheetId.toString() });
    const defaultResult = await queryDatasetRowsPage({ context: defaultContext, spec: { logic: 'and', conditions: [] }, page: 1, limit: 200 });
    assert.equal(defaultResult.pagination.total, 2);
  } finally {
    restore();
  }
});

test('identifiers survive a round trip through the query layer', async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const datasetId = new mongoose.Types.ObjectId();
  const columns = ['Policy Number', 'Member ID', 'Premium'];
  const dataset = {
    _id: datasetId,
    ownerId,
    name: 'Identifiers',
    originalFileName: 'identifiers.csv',
    columns,
    rowCount: 1,
    status: 'ready',
    profiledAt: new Date(),
    healthScore: 100,
    columnMetadata: [
      { name: 'Policy Number', type: 'string' },
      { name: 'Member ID', type: 'string' },
      { name: 'Premium', type: 'number' },
    ],
  };
  const rows = [{
    _id: new mongoose.Types.ObjectId(),
    datasetId,
    rowIndex: 0,
    rowData: { 'Policy Number': '001234', 'Member ID': '987654321012', Premium: 120000 },
  }];
  const sheet = {
    _id: new mongoose.Types.ObjectId(),
    datasetId,
    ownerId,
    name: 'Sheet1',
    position: 0,
    columns,
    rowCount: 1,
    isDefault: true,
    frozenRows: 1,
  };

  const restore = installFakeModels(dataset, rows, [sheet]);
  try {
    const context = await loadQueryContext({ ownerId, datasetId: datasetId.toString(), sheetId: sheet._id.toString() });
    const result = await queryDatasetRowsPage({ context, spec: { logic: 'and', conditions: [] }, page: 1, limit: 200 });
    assert.equal(result.rows[0].rowData['Policy Number'], '001234');
    assert.equal(result.rows[0].rowData['Member ID'], '987654321012');
    assert.equal(result.rows[0].rowData.Premium, 120000);
  } finally {
    restore();
  }
});
