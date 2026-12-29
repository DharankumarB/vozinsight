import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { test, before, after } from 'node:test';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import FilterView from '../src/models/FilterView.js';
import {
  createFilterView,
  deleteFilterView,
  getFilterView,
  listFilterViews,
  renameFilterView,
} from '../src/services/filterView.service.js';
import { deleteDataset } from '../src/services/dataset.service.js';

/**
 * Real-MongoDB integration suite.
 *
 * This is deliberately NOT run against an in-memory stand-in: its entire purpose
 * is to prove behaviour that only a real MongoDB server can exhibit — index
 * creation, unique-constraint enforcement under concurrency, and deletion
 * semantics.
 *
 * It connects to `MONGODB_TEST_URI`, which CI provides from a pinned `mongo`
 * service container. When the variable is absent the suite reports SKIPPED and
 * does not pretend to have verified anything; when `CI=true` and the variable is
 * still absent it fails, so a misconfigured pipeline cannot silently go green.
 */
const REQUIRED = process.env.CI === 'true';

/**
 * A database of this suite's own.
 *
 * `node --test` runs test *files* in parallel, so two MongoDB suites sharing one
 * database would interleave their `dropDatabase()` calls: one suite seeds and the
 * other wipes the rows underneath it. Each suite therefore connects to its own
 * database, and `MONGODB_TEST_URI` still supplies the server.
 */
function databaseUri() {
  const base = process.env.MONGODB_TEST_URI;
  if (!base) return '';
  const url = new URL(base);
  url.pathname = '/vozinsight_mongo_integration';
  return url.toString();
}
const URI = databaseUri();

const OWNER_A = new mongoose.Types.ObjectId();
const OWNER_B = new mongoose.Types.ObjectId();
const DATASET_A = new mongoose.Types.ObjectId();
const DATASET_B = new mongoose.Types.ObjectId();
const SHEET_A1 = new mongoose.Types.ObjectId();
const SHEET_A2 = new mongoose.Types.ObjectId();
const SHEET_B1 = new mongoose.Types.ObjectId();

let connected = false;

async function connect() {
  if (!URI) {
    if (REQUIRED) throw new Error('MONGODB_TEST_URI is required when CI=true');
    return false;
  }
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000 });
  connected = true;
  return true;
}

async function seed() {
  await mongoose.connection.dropDatabase();
  await FilterView.syncIndexes();
  await Dataset.insertMany([
    { _id: DATASET_A, ownerId: OWNER_A, name: 'A data', originalFileName: 'a.csv', columns: ['City', 'Premium'], rowCount: 2, columnMetadata: [] },
    { _id: DATASET_B, ownerId: OWNER_B, name: 'B data', originalFileName: 'b.csv', columns: ['City', 'Premium'], rowCount: 1, columnMetadata: [] },
  ]);
  await DatasetSheet.insertMany([
    { _id: SHEET_A1, datasetId: DATASET_A, ownerId: OWNER_A, name: 'Sheet1', position: 0, columns: ['City', 'Premium'], rowCount: 2, isDefault: true },
    { _id: SHEET_A2, datasetId: DATASET_A, ownerId: OWNER_A, name: 'Sheet2', position: 1, columns: ['City', 'Premium'], rowCount: 0, isDefault: false },
    { _id: SHEET_B1, datasetId: DATASET_B, ownerId: OWNER_B, name: 'Sheet1', position: 0, columns: ['City', 'Premium'], rowCount: 1, isDefault: true },
  ]);
  await DatasetRow.insertMany([
    { datasetId: DATASET_A, sheetId: SHEET_A1, rowIndex: 0, rowData: { City: 'Chennai', Premium: 1000 } },
    { datasetId: DATASET_A, sheetId: SHEET_A1, rowIndex: 1, rowData: { City: 'Delhi', Premium: 2000 } },
    { datasetId: DATASET_B, sheetId: SHEET_B1, rowIndex: 0, rowData: { City: 'Mumbai', Premium: 3000 } },
  ]);
}

/**
 * Creates a private dataset, worksheet and row for one test.
 *
 * The deletion tests below are destructive: they remove the dataset they run
 * against. When they shared the module-level fixtures, whichever test ran first
 * decided whether the others could run at all — the first deletion removed
 * DATASET_A and its worksheets, and the next two failed with "Sheet not found."
 * Each destructive test now owns its fixture, so the file's order no longer
 * matters and no test can depend on another test's leftovers.
 */
async function seedFixture(ownerId, label) {
  const datasetId = new mongoose.Types.ObjectId();
  const sheetId = new mongoose.Types.ObjectId();
  await Dataset.insertOne({
    _id: datasetId,
    ownerId,
    name: `${label} data`,
    originalFileName: `${label}.csv`,
    columns: ['City', 'Premium'],
    rowCount: 1,
    columnMetadata: [],
  });
  await DatasetSheet.insertOne({
    _id: sheetId,
    datasetId,
    ownerId,
    name: 'Sheet1',
    position: 0,
    columns: ['City', 'Premium'],
    rowCount: 1,
    isDefault: true,
  });
  await DatasetRow.insertOne({ datasetId, sheetId, rowIndex: 0, rowData: { City: 'Chennai', Premium: 1000 } });
  return { datasetId, sheetId };
}

before(async () => {
  if (await connect()) await seed();
});

after(async () => {
  if (connected) await mongoose.disconnect();
});

test('the unique compound index exists with the expected key and collation', { skip: !URI }, async () => {
  const indexes = await FilterView.collection.indexes();
  const unique = indexes.find((entry) => entry.unique && entry.key?.ownerId !== undefined);
  assert.ok(unique, `expected a unique index over ownerId/datasetId/sheetId/name; got ${JSON.stringify(indexes)}`);
  assert.deepEqual(Object.keys(unique.key), ['ownerId', 'datasetId', 'sheetId', 'name']);
  // Case-insensitive collation is part of the contract: "Top" and "top" collide.
  assert.equal(unique.collation?.locale, 'en');
  assert.equal(unique.collation?.strength, 2);
});

test('concurrent duplicate creates yield exactly one document and controlled 409s', { skip: !URI }, async () => {
  const attempts = 8;
  const results = await Promise.allSettled(
    Array.from({ length: attempts }, () => createFilterView({
      ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A1, name: 'Concurrent',
    })),
  );
  const fulfilled = results.filter((entry) => entry.status === 'fulfilled');
  const rejected = results.filter((entry) => entry.status === 'rejected');

  assert.equal(fulfilled.length, 1, `exactly one create must win; got ${fulfilled.length}`);
  assert.equal(rejected.length, attempts - 1);
  for (const entry of rejected) {
    assert.equal(entry.reason.statusCode, 409, 'duplicates must be a controlled 409, not a 500');
    assert.match(entry.reason.message, /already exists/);
  }

  const stored = await FilterView.find({ ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A1, name: 'Concurrent' });
  assert.equal(stored.length, 1, 'the index must allow only one document');
});

test('different owners may reuse the same view name', { skip: !URI }, async () => {
  const mine = await createFilterView({ ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A1, name: 'Shared name' });
  const theirs = await createFilterView({ ownerId: OWNER_B, datasetId: DATASET_B, sheetId: SHEET_B1, name: 'Shared name' });
  assert.notEqual(mine.view.id, theirs.view.id);
});

test('different datasets and sheets may reuse the same view name', { skip: !URI }, async () => {
  await createFilterView({ ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A1, name: 'Reused' });
  const otherSheet = await createFilterView({ ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A2, name: 'Reused' });
  assert.ok(otherSheet.view.id);
});

test('a view cannot be read, renamed or deleted across owners', { skip: !URI }, async () => {
  const { view } = await createFilterView({ ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A1, name: 'Private' });
  await assert.rejects(() => getFilterView({ ownerId: OWNER_B, datasetId: DATASET_A, sheetId: SHEET_A1, viewId: view.id }), /Sheet not found/);
  await assert.rejects(() => renameFilterView({ ownerId: OWNER_B, datasetId: DATASET_A, sheetId: SHEET_A1, viewId: view.id, name: 'Hijacked' }), /Sheet not found/);
  await assert.rejects(() => deleteFilterView({ ownerId: OWNER_B, datasetId: DATASET_A, sheetId: SHEET_A1, viewId: view.id }), /Sheet not found/);
  const stillThere = await FilterView.countDocuments({ _id: view.id });
  assert.equal(stillThere, 1, 'an unauthorized delete must not remove the document');
});

test('renaming onto an existing name is a controlled 409', { skip: !URI }, async () => {
  await createFilterView({ ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A1, name: 'First' });
  const second = await createFilterView({ ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A1, name: 'Second' });
  await assert.rejects(
    () => renameFilterView({ ownerId: OWNER_A, datasetId: DATASET_A, sheetId: SHEET_A1, viewId: second.view.id, name: 'First' }),
    /already exists/,
  );
});

test('deleting a dataset removes its saved views and leaves other users untouched', { skip: !URI }, async () => {
  const mine = await seedFixture(OWNER_A, 'doomed');
  const theirs = await seedFixture(OWNER_B, 'safe');
  const doomedView = await createFilterView({ ownerId: OWNER_A, datasetId: mine.datasetId, sheetId: mine.sheetId, name: 'Doomed' });
  const safeView = await createFilterView({ ownerId: OWNER_B, datasetId: theirs.datasetId, sheetId: theirs.sheetId, name: 'Safe' });

  const deleted = await deleteDataset({ ownerId: OWNER_A, datasetId: mine.datasetId.toString() });
  assert.equal(deleted, true);

  assert.equal(await FilterView.countDocuments({ _id: doomedView.view.id }), 0, 'the deleted workbook\'s views must be gone');
  assert.equal(await FilterView.countDocuments({ _id: safeView.view.id }), 1, "another user's views must survive");
  assert.equal(await DatasetRow.countDocuments({ datasetId: mine.datasetId }), 0, 'the deleted workbook\'s rows must be gone');
  assert.equal(await DatasetSheet.countDocuments({ datasetId: mine.datasetId }), 0, 'the deleted workbook\'s sheets must be gone');
  assert.equal(await DatasetRow.countDocuments({ datasetId: theirs.datasetId }), 1, "another user's rows must survive");
  // Scoped to this test's own fixture: counting every view for that owner would
  // also pick up views other tests created.
  const surviving = await listFilterViews({ ownerId: OWNER_B, datasetId: theirs.datasetId, sheetId: theirs.sheetId });
  assert.equal(surviving.views.length, 1, 'the other user must still see exactly their own view');
});

test('repeated deletion of the same dataset is safe and idempotent', { skip: !URI }, async () => {
  const fixture = await seedFixture(OWNER_A, 'twice');
  await createFilterView({ ownerId: OWNER_A, datasetId: fixture.datasetId, sheetId: fixture.sheetId, name: 'Twice' });
  assert.equal(await deleteDataset({ ownerId: OWNER_A, datasetId: fixture.datasetId.toString() }), true);
  assert.equal(await deleteDataset({ ownerId: OWNER_A, datasetId: fixture.datasetId.toString() }), false, 'a second delete reports not found');
  assert.equal(await FilterView.countDocuments({ datasetId: fixture.datasetId }), 0);
});

test('a saved Top N view stores no stale threshold when written to MongoDB', { skip: !URI }, async () => {
  const fixture = await seedFixture(OWNER_A, 'top-n');
  const { view } = await createFilterView({
    ownerId: OWNER_A, datasetId: fixture.datasetId, sheetId: fixture.sheetId, name: 'Top premium',
    filters: { logic: 'and', conditions: [{ column: 'Premium', operator: 'topN', value: '10', _threshold: 17250, _inclusive: true, _direction: 'above' }] },
  });
  const stored = await FilterView.findById(view.id).lean();
  const condition = stored.filters.conditions[0];
  assert.equal(condition._threshold, undefined, 'a frozen boundary must never be persisted');
  assert.equal(condition._inclusive, undefined);
  assert.equal(condition._direction, undefined);
  assert.equal(condition.operator, 'topN', 'the user intent is kept');
});
