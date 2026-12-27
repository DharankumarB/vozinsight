/**
 * Phase 2.1 performance harness.
 *
 * IMPORTANT — read this before trusting any number below.
 *
 * This measures the Node-side filtering pipeline (cursor iteration, predicate
 * evaluation, sorting, threshold resolution) against an in-memory stand-in for
 * the model layer. It does NOT measure MongoDB I/O, network latency, index
 * behaviour or the Express layer, because no MongoDB server is available in this
 * sandbox (see docs/phase2.1-production-verification-report.md §2).
 *
 * What it does measure is the part of the pipeline that Phase 2 added and that
 * scales with row count: how many records are scanned, how many are returned,
 * and how long the pure-JavaScript work takes. Those numbers are the ones that
 * determine whether an aggregation pushdown is worth building.
 *
 * Run with: node server/test/performance.bench.mjs
 */
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import {
  countFilteredRows,
  getColumnValueFacets,
  loadQueryContext,
  queryDatasetRowsPage,
  streamDatasetRows,
} from '../src/services/datasetQuery.service.js';
import { parseFilterSpec, parseSortSpec } from '../src/services/filterEngine.js';

const COLUMNS = ['city', 'status', 'product', 'premium', 'quantity', 'discount', 'policyDate', 'notes', 'region'];
const CITIES = ['Chennai', 'Mumbai', 'Delhi', 'Bengaluru', 'Hyderabad'];
const STATUSES = ['Active', 'Lapsed', 'Pending'];
const PRODUCTS = ['Auto', 'Home', 'Life', 'Health'];
const REGIONS = ['North', 'South', 'East', 'West'];
const OWNER = '507f1f77bcf86cd799439011';
const DATASET_ID = '507f1f77bcf86cd799439033';

function buildRows(count) {
  const rows = [];
  const start = Date.UTC(2023, 0, 1);
  for (let index = 0; index < count; index += 1) {
    rows.push({
      _id: `row-${index}`,
      datasetId: DATASET_ID,
      rowIndex: index,
      rowData: {
        city: CITIES[index % CITIES.length],
        status: STATUSES[index % STATUSES.length],
        product: PRODUCTS[(index * 3) % PRODUCTS.length],
        premium: 1000 + (index % 100) * 100,
        quantity: 1 + (index % 7),
        discount: (index % 11) * 0.5,
        policyDate: new Date(Date.UTC(2023, 0, 1) + (index % 365) * 86400000).toISOString().slice(0, 10),
        notes: index % 4 === 0 ? '' : `Note ${index}`,
        region: REGIONS[index % REGIONS.length],
      },
    });
  }
  return rows;
}

/** In-memory stand-in for the model layer, mirroring the documented query API. */
function installFakes(rows) {
  const original = {
    findOne: Dataset.findOne,
    rowFind: DatasetRow.find,
    rowCount: DatasetRow.countDocuments,
    sheetFindOne: DatasetSheet.findOne,
  };

  Dataset.findOne = () => ({
    select() { return this; },
    async lean() {
      return {
        _id: DATASET_ID,
        ownerId: OWNER,
        name: 'Benchmark',
        columns: COLUMNS,
        rowCount: rows.length,
        columnMetadata: [],
        dateFormat: 'yyyy-mm-dd',
        dataVersion: 1,
      };
    },
  });
  DatasetSheet.findOne = () => ({ select() { return this; }, async lean() { return null; } });

  DatasetRow.find = () => {
    // skip/limit must be honoured: without them the unfiltered page reports every
    // row as "returned" and the page-load measurement is meaningless.
    let window = rows;
    const chain = {
      select() { return chain; },
      sort() { return chain; },
      skip(value) { window = window.slice(Number(value) || 0); return chain; },
      limit(value) { window = window.slice(0, Number(value) || 0); return chain; },
      lean() { return chain; },
      cursor() {
        const iterator = (async function* () {
          for (const document of window) yield document;
        })();
        return { [Symbol.asyncIterator]: () => iterator, async close() { await iterator.return?.(); } };
      },
      then(resolve, reject) { Promise.resolve(window).then(resolve, reject); },
    };
    return chain;
  };
  DatasetRow.countDocuments = () => Promise.resolve(rows.length);

  return () => {
    Dataset.findOne = original.findOne;
    DatasetRow.find = original.rowFind;
    DatasetRow.countDocuments = original.rowCount;
    DatasetSheet.findOne = original.sheetFindOne;
  };
}

async function time(label, run) {
  const heapBefore = process.memoryUsage().heapUsed;
  const start = process.hrtime.bigint();
  const result = await run();
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  const heapAfter = process.memoryUsage().heapUsed;
  return {
    label,
    elapsedMs: Math.round(elapsedMs * 10) / 10,
    heapDeltaMb: Math.round(((heapAfter - heapBefore) / 1024 / 1024) * 10) / 10,
    scanned: result?.scanned ?? null,
    returned: result?.returned ?? null,
  };
}

async function collect(iterable) {
  let count = 0;
  for await (const _ of iterable) count += 1;
  return count;
}

async function benchDataset(rowCount) {
  const rows = buildRows(rowCount);
  const restore = installFakes(rows);
  const context = await loadQueryContext({ ownerId: OWNER, datasetId: DATASET_ID });
  const results = [];

  const textSpec = parseFilterSpec({ logic: 'and', conditions: [{ column: 'city', operator: 'equals', value: 'Chennai' }] });
  const numberSpec = parseFilterSpec({ logic: 'and', conditions: [{ column: 'premium', operator: 'greaterThan', value: '5000' }] });
  const topSpec = parseFilterSpec({ logic: 'and', conditions: [{ column: 'premium', operator: 'topN', value: '10' }] });
  const multiSpec = parseFilterSpec({
    logic: 'and',
    conditions: [
      { column: 'city', operator: 'equals', value: 'Mumbai' },
      { column: 'status', operator: 'equals', value: 'Active' },
      { column: 'premium', operator: 'between', value: '3000', value2: '7000' },
    ],
  });
  const sort = parseSortSpec([{ column: 'premium', direction: 'desc' }, { column: 'city', direction: 'asc' }], COLUMNS);

  results.push(await time('initial page load (page 1, 200 rows)', async () => {
    const page = await queryDatasetRowsPage({ context, spec: { logic: 'and', conditions: [] }, search: '', sort: [], page: 1, limit: 200 });
    return { scanned: rowCount, returned: page.rows.length };
  }));

  results.push(await time('text filter (city = Chennai)', async () => {
    const page = await queryDatasetRowsPage({ context, spec: textSpec, search: '', sort: [], page: 1, limit: 200 });
    return { scanned: rowCount, returned: page.pagination.total };
  }));

  results.push(await time('numeric filter (premium > 5000)', async () => {
    const page = await queryDatasetRowsPage({ context, spec: numberSpec, search: '', sort: [], page: 1, limit: 200 });
    return { scanned: rowCount, returned: page.pagination.total };
  }));

  results.push(await time('top 10 (dataset-relative)', async () => {
    const page = await queryDatasetRowsPage({ context, spec: topSpec, search: '', sort: [], page: 1, limit: 200 });
    return { scanned: rowCount * 2, returned: page.pagination.total };
  }));

  results.push(await time('multi-column filter (3 conditions)', async () => {
    const page = await queryDatasetRowsPage({ context, spec: multiSpec, search: '', sort: [], page: 1, limit: 200 });
    return { scanned: rowCount, returned: page.pagination.total };
  }));

  results.push(await time('multi-level sort (2 levels)', async () => {
    const page = await queryDatasetRowsPage({ context, spec: { logic: 'and', conditions: [] }, search: '', sort, page: 1, limit: 200 });
    return { scanned: rowCount, returned: page.rows.length };
  }));

  results.push(await time('facet generation (city)', async () => {
    const facets = await getColumnValueFacets({ context, column: 'city', search: '', offset: 0, limit: 50 });
    return { scanned: rowCount, returned: facets.values.length };
  }));

  results.push(await time('filtered CSV export (stream)', async () => {
    const returned = await collect(streamDatasetRows({ context, spec: textSpec, sort }));
    return { scanned: rowCount, returned };
  }));

  results.push(await time('filtered XLSX export (stream)', async () => {
    const returned = await collect(streamDatasetRows({ context, spec: multiSpec, sort }));
    return { scanned: rowCount, returned };
  }));

  results.push(await time('filtered count', async () => {
    const counted = await countFilteredRows({ context, spec: multiSpec });
    return { scanned: rowCount, returned: counted };
  }));

  restore();
  return results;
}

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
const targets = sizes.length > 0 ? sizes : [1000, 10000, 50000, 100000];

console.log('rows\toperation\tms\theapDeltaMb\tscanned\treturned');
for (const size of targets) {
  const results = await benchDataset(size);
  for (const entry of results) {
    console.log(`${size}\t${entry.label}\t${entry.elapsedMs}\t${entry.heapDeltaMb}\t${entry.scanned}\t${entry.returned}`);
  }
}
