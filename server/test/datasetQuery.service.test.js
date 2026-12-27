import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import {
  getColumnMetadata,
  getColumnValueFacets,
  loadQueryContext,
  queryDatasetRowsPage,
  streamDatasetRows,
} from '../src/services/datasetQuery.service.js';
import { parseFilterSpec, parseSortSpec, validateFilterSpecForDataset } from '../src/services/filterEngine.js';
import { installFakeModels } from './helpers/fakeModels.js';

const datasetId = new mongoose.Types.ObjectId();
const ownerId = new mongoose.Types.ObjectId();
const otherOwnerId = new mongoose.Types.ObjectId();

const dataset = {
  _id: datasetId,
  ownerId,
  name: 'Query test',
  originalFileName: 'query.csv',
  columns: ['name', 'amount', 'recorded', 'active'],
  rowCount: 6,
  status: 'ready',
  profiledAt: new Date(),
  healthScore: 100,
  profilingSummary: { totalRows: 6 },
  columnMetadata: [
    { name: 'name', type: 'string', uniqueCount: 4, missingCount: 1 },
    { name: 'amount', type: 'number', uniqueCount: 5, missingCount: 1 },
    { name: 'recorded', type: 'date', uniqueCount: 5, missingCount: 1 },
    { name: 'active', type: 'boolean', uniqueCount: 2, missingCount: 1 },
  ],
};

const rowValues = [
  { name: 'North', amount: '100', recorded: '2024-01-05', active: 'true' },
  { name: 'South', amount: '250.5', recorded: '2024-02-15', active: 'false' },
  { name: 'north east', amount: '', recorded: '2024-03-01', active: 'TRUE' },
  { name: 'East', amount: 'not numeric', recorded: 'not-a-date', active: '' },
  { name: null, amount: '0', recorded: '', active: 'false' },
  { name: 'West', amount: '300', recorded: '2024-04-10', active: 'true' },
];

const rows = rowValues.map((rowData, index) => ({
  _id: new mongoose.Types.ObjectId(),
  datasetId,
  rowIndex: index,
  rowData,
}));

function spec(raw, columnTypes) {
  return validateFilterSpecForDataset(parseFilterSpec(raw), columnTypes);
}

async function contextFor(owner = ownerId) {
  return loadQueryContext({ ownerId: owner, datasetId: dataset._id.toString() });
}

test('loads the owned dataset and resolves column types', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const context = await contextFor();
    assert.equal(context.dataset.name, 'Query test');
    assert.equal(context.columnTypes.get('amount'), 'number');
    assert.equal(context.columnTypes.get('recorded'), 'date');
    assert.equal(context.columnTypes.get('active'), 'boolean');
    assert.equal(await contextFor(otherOwnerId), null);
  } finally {
    restore();
  }
});

test('paginates unfiltered rows in source order', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const context = await contextFor();
    const result = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), page: 1, limit: 2 });
    assert.equal(result.rows.length, 2);
    assert.equal(result.rows[0].rowData.name, 'North');
    assert.equal(result.rows[1].rowData.name, 'South');
    assert.equal(result.pagination.total, 6);
    assert.equal(result.pagination.filtered, false);
  } finally {
    restore();
  }
});

test('filters rows before pagination and supports AND/OR combinations', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const context = await contextFor();
    const amountFilter = spec(JSON.stringify({
      logic: 'and',
      conditions: [{ column: 'amount', operator: 'greaterThan', value: '100' }],
    }), context.columnTypes);
    const filtered = await queryDatasetRowsPage({ context, spec: amountFilter, page: 1, limit: 10 });
    assert.equal(filtered.pagination.total, 2);
    assert.deepEqual(filtered.rows.map((row) => row.rowData.name), ['South', 'West']);
    assert.equal(filtered.pagination.filtered, true);

    const orFilter = spec(JSON.stringify({
      logic: 'or',
      conditions: [
        { column: 'name', operator: 'equals', value: 'East' },
        { column: 'amount', operator: 'greaterThan', value: '200' },
      ],
    }), context.columnTypes);
    const orResult = await queryDatasetRowsPage({ context, spec: orFilter, page: 1, limit: 10 });
    assert.deepEqual(orResult.rows.map((row) => row.rowData.name), ['South', 'East', 'West']);

    const secondPage = await queryDatasetRowsPage({ context, spec: amountFilter, page: 2, limit: 1 });
    assert.deepEqual(secondPage.rows.map((row) => row.rowData.name), ['West']);
    assert.equal(secondPage.pagination.page, 2);
  } finally {
    restore();
  }
});

test('sorts numerically, by date, and alphabetically with blanks last', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const context = await contextFor();
    const amountSort = parseSortSpec([{ column: 'amount', direction: 'desc' }], dataset.columns);
    const amountResult = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), sort: amountSort, page: 1, limit: 10 });
    assert.deepEqual(amountResult.rows.map((row) => row.rowData.amount), ['300', '250.5', '100', '0', 'not numeric', '']);
    const dateSort = parseSortSpec([{ column: 'recorded', direction: 'asc' }], dataset.columns);
    const dateResult = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), sort: dateSort, page: 1, limit: 10 });
    assert.deepEqual(dateResult.rows.map((row) => row.rowData.recorded), ['2024-01-05', '2024-02-15', '2024-03-01', '2024-04-10', 'not-a-date', '']);
    const nameSort = parseSortSpec([{ column: 'name', direction: 'asc' }], dataset.columns);
    const nameResult = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), sort: nameSort, page: 1, limit: 10 });
    assert.deepEqual(nameResult.rows.map((row) => row.rowData.name), ['East', 'North', 'north east', 'South', 'West', null]);
  } finally {
    restore();
  }
});

test('applies multi-column sorting and legacy search before pagination', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const context = await contextFor();
    const sort = parseSortSpec([
      { column: 'active', direction: 'asc' },
      { column: 'name', direction: 'desc' },
    ], dataset.columns);
    const result = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), sort, page: 1, limit: 10 });
    assert.deepEqual(result.rows.map((row) => row.rowData.active), ['false', 'false', 'true', 'TRUE', 'true', '']);
    const search = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), search: 'north 2024', page: 1, limit: 10 });
    assert.deepEqual(search.rows.map((row) => row.rowData.name), ['North', 'north east']);
  } finally {
    restore();
  }
});

test('streams all matching rows in sorted order for exports', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const context = await contextFor();
    const sort = parseSortSpec([{ column: 'amount', direction: 'desc' }], dataset.columns);
    const streamed = [];
    for await (const row of streamDatasetRows({ context, spec: spec('', context.columnTypes), sort })) {
      streamed.push(row.rowData.amount);
    }
    assert.deepEqual(streamed, ['300', '250.5', '100', '0', 'not numeric', '']);
  } finally {
    restore();
  }
});

test('returns searchable unique value facets with counts', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const context = await contextFor();
    const facets = await getColumnValueFacets({ context, column: 'name', limit: 10 });
    assert.equal(facets.total, 5);
    assert.equal(facets.values.find((entry) => entry.value === 'North').count, 1);
    const searched = await getColumnValueFacets({ context, column: 'name', search: 'north', limit: 10 });
    assert.deepEqual(searched.values.map((entry) => entry.value), ['North', 'north east']);
    const page = await getColumnValueFacets({ context, column: 'name', offset: 1, limit: 2 });
    assert.equal(page.offset, 1);
    assert.equal(page.values.length, 2);
    assert.equal(page.hasMore, true);
  } finally {
    restore();
  }
});

test('exposes column metadata for filter controls', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const context = await contextFor();
    const metadata = getColumnMetadata(context);
    assert.equal(metadata.length, 4);
    assert.deepEqual(metadata.map((column) => column.type), ['string', 'number', 'date', 'boolean']);
    assert.equal(metadata[0].uniqueCount, 4);
  } finally {
    restore();
  }
});

test('handles a large dataset without downloading it into the browser', async () => {
  const largeRows = Array.from({ length: 2500 }, (_unused, index) => ({
    _id: new mongoose.Types.ObjectId(),
    datasetId,
    rowIndex: index,
    rowData: {
      name: `Record ${index}`,
      amount: String(index),
      recorded: `2024-01-${String((index % 28) + 1).padStart(2, '0')}`,
      active: index % 2 === 0 ? 'true' : 'false',
    },
  }));
  const restore = installFakeModels(dataset, largeRows);
  try {
    const context = await contextFor();
    const largeSpec = spec(JSON.stringify({
      logic: 'and',
      conditions: [{ column: 'amount', operator: 'greaterThanOrEqual', value: '2000' }],
    }), context.columnTypes);
    const sort = parseSortSpec([{ column: 'amount', direction: 'desc' }], dataset.columns);
    const page = await queryDatasetRowsPage({ context, spec: largeSpec, sort, page: 2, limit: 100 });
    assert.equal(page.pagination.total, 500);
    assert.equal(page.pagination.filtered, true);
    assert.equal(page.rows.length, 100);
    assert.equal(page.rows[0].rowData.amount, '2399');
    assert.equal(page.rows[99].rowData.amount, '2300');
    const streamed = [];
    for await (const row of streamDatasetRows({ context, spec: largeSpec, sort })) {
      streamed.push(row.rowData.amount);
    }
    assert.equal(streamed.length, 500);
    assert.equal(streamed[0], '2499');
    assert.equal(streamed[499], '2000');
  } finally {
    restore();
  }
});

test('the unfiltered row payload keeps stored formulas', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const projections = [];
    const originalFind = DatasetRow.find;
    DatasetRow.find = (filter = {}) => {
      const chain = originalFind(filter);
      const select = chain.select.bind(chain);
      chain.select = (projection) => {
        projections.push(projection);
        return select(projection);
      };
      return chain;
    };

    const context = await contextFor();
    const result = await queryDatasetRowsPage({ context, spec: spec('', context.columnTypes), page: 1, limit: 2 });

    // The row payload must carry the stored formulas. The browser keeps them
    // beside the raw value so it can show the formula badge and the calculated
    // result; a projection that omits them makes toRowPayload default to {} and
    // the recalculation refresh then wipes every formula in the client's view,
    // leaving formula cells showing their raw text instead of the result.
    assert.equal(result.rows.length, 2);
    assert.ok(
      projections.some((projection) => String(projection).split(/\s+/).includes('formulas')),
      `expected a projection containing "formulas", got ${JSON.stringify(projections)}`,
    );
  } finally {
    restore();
  }
});
