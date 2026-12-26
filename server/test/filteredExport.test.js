import assert from 'node:assert/strict';
import { test } from 'node:test';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import { installFakeModels } from './helpers/fakeModels.js';
import { loadQueryContext, streamDatasetRows, countFilteredRows } from '../src/services/datasetQuery.service.js';
import { parseFilterSpec, parseSortSpec } from '../src/services/filterEngine.js';

/**
 * End-to-end proof that a filtered export uses the same conditions and sort as
 * the grid, across the complete dataset rather than the loaded page.
 */
const COLUMNS = ['city', 'status', 'premium', 'policyDate'];
const OWNER = '507f1f77bcf86cd799439011';
const DATASET_ID = '507f1f77bcf86cd799439033';

function buildRows() {
  const cities = ['Chennai', 'Mumbai', 'Delhi'];
  const statuses = ['Active', 'Lapsed'];
  const rows = [];
  for (let index = 0; index < 1000; index += 1) {
    rows.push({
      _id: `row-${index}`,
      datasetId: DATASET_ID,
      rowIndex: index,
      rowData: {
        city: cities[index % 3],
        status: statuses[index % 2],
        premium: 1000 + (index % 25) * 100,
        policyDate: new Date(Date.UTC(2023, 0, 1) + index * 86400000).toISOString().slice(0, 10),
      },
    });
  }
  return rows;
}

const dataset = {
  _id: DATASET_ID,
  ownerId: OWNER,
  name: 'Policies',
  columns: COLUMNS,
  rowCount: 1000,
  columnMetadata: [],
  dateFormat: 'yyyy-mm-dd',
  dataVersion: 1,
};

async function collect(iterable) {
  const output = [];
  for await (const row of iterable) output.push(row);
  return output;
}

test('a filtered export streams exactly the matching records', async () => {
  const rows = buildRows();
  const restore = installFakeModels(dataset, rows, []);
  try {
    const context = await loadQueryContext({ ownerId: OWNER, datasetId: DATASET_ID });
    assert.ok(context, 'the query context must load');
    const spec = parseFilterSpec({ logic: 'and', conditions: [{ column: 'city', operator: 'equals', value: 'Chennai' }] });
    const expected = rows.filter((row) => row.rowData.city === 'Chennai');
    const streamed = await collect(streamDatasetRows({ context, spec }));
    assert.equal(streamed.length, expected.length);
    // 1,000 records over 3 cities: index 0,3,...999 => 334 Chennai records.
    assert.equal(streamed.length, 334);
    const streamedKeys = new Set(streamed.map((row) => row.rowData.city));
    assert.deepEqual([...streamedKeys], ['Chennai']);
  } finally {
    restore();
  }
});

test('the exported row count equals the filtered count reported to the UI', async () => {
  const rows = buildRows();
  const restore = installFakeModels(dataset, rows, []);
  try {
    const context = await loadQueryContext({ ownerId: OWNER, datasetId: DATASET_ID });
    const spec = parseFilterSpec({
      logic: 'and',
      conditions: [
        { column: 'city', operator: 'equals', value: 'Delhi' },
        { column: 'status', operator: 'equals', value: 'Active' },
      ],
    });
    const counted = await countFilteredRows({ context, spec });
    const streamed = await collect(streamDatasetRows({ context, spec }));
    assert.equal(counted, streamed.length);
    const expected = rows.filter((row) => row.rowData.city === 'Delhi' && row.rowData.status === 'Active');
    assert.equal(counted, expected.length);
  } finally {
    restore();
  }
});

test('the export preserves the requested sort order across the whole result', async () => {
  const rows = buildRows();
  const restore = installFakeModels(dataset, rows, []);
  try {
    const context = await loadQueryContext({ ownerId: OWNER, datasetId: DATASET_ID });
    const spec = parseFilterSpec({ logic: 'and', conditions: [{ column: 'city', operator: 'equals', value: 'Mumbai' }] });
    const sort = parseSortSpec([{ column: 'premium', direction: 'desc' }], COLUMNS);
    const streamed = await collect(streamDatasetRows({ context, spec, sort }));
    assert.ok(streamed.length > 1);
    for (let index = 1; index < streamed.length; index += 1) {
      assert.ok(
        streamed[index - 1].rowData.premium >= streamed[index].rowData.premium,
        `sort order broke at ${index}`,
      );
    }
    // Sorting must not alter the underlying rows: row identity is preserved.
    const identity = streamed.map((row) => row.rowIndex);
    assert.equal(new Set(identity).size, identity.length);
  } finally {
    restore();
  }
});

test('a dataset-relative export filter is resolved over the whole dataset', async () => {
  const rows = buildRows();
  const restore = installFakeModels(dataset, rows, []);
  try {
    const context = await loadQueryContext({ ownerId: OWNER, datasetId: DATASET_ID });
    const spec = parseFilterSpec({
      logic: 'and',
      conditions: [{ column: 'premium', operator: 'topN', value: '10' }],
    });
    const streamed = await collect(streamDatasetRows({ context, spec }));
    const descending = [...rows].map((row) => row.rowData.premium).sort((left, right) => right - left);
    const threshold = descending[9];
    // Every exported record is at or above the whole-dataset boundary, which is
    // only knowable by reading all 1,000 rows - not the first page.
    for (const row of streamed) {
      assert.ok(row.rowData.premium >= threshold, 'a record below the dataset boundary was exported');
    }
    assert.ok(streamed.length > 0);
  } finally {
    restore();
  }
});
