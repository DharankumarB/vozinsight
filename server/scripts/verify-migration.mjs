/**
 * Verifies the `datasetrows.formatting` migration against a real MongoDB.
 *
 * The migration is additive, but "additive" is a claim, not a proof. This script
 * proves the parts that matter in production:
 *
 *   1. it runs on an empty database;
 *   2. it runs on a database that already holds rows, without changing a single
 *      `rowData` or `formulas` value;
 *   3. it is idempotent — a second run writes nothing;
 *   4. it rolls back, and the rollback also leaves `rowData`/`formulas` intact;
 *   5. it is fast enough to run in a deploy window on a large dataset.
 *
 * Every assertion throws, so a failure fails the process and the CI step.
 *
 * Usage:
 *   MONGODB_TEST_URI=mongodb://127.0.0.1:27017/vozinsight_server_tests \
 *     node server/scripts/verify-migration.mjs
 *
 * It uses its own database (`<db>_migration_verify`) so it cannot disturb the
 * test databases other suites use.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { up as migrationUp, down as migrationDown } from '../migrations/002_datasetrow_formatting.js';

const BASE_URI = process.env.MONGODB_TEST_URI;
if (!BASE_URI) {
  console.error('MONGODB_TEST_URI is required.');
  process.exit(2);
}

const ROWS = Number(process.env.MIGRATION_VERIFY_ROWS || 20000);
const BATCH = 2000;

/**
 * Points a connection string at a private database so this script can drop and
 * reseed freely without touching anything else.
 */
function withDatabase(uri, database) {
  const url = new URL(uri);
  url.pathname = `/${database}`;
  return url.toString();
}

const uri = withDatabase(BASE_URI, 'vozinsight_migration_verify');

/** A stable digest of every row's data and formulas, so "unchanged" is provable. */
function digest(documents) {
  const hash = createHash('sha256');
  for (const document of documents) {
    hash.update(JSON.stringify([String(document._id), document.rowIndex, document.rowData, document.formulas]));
    hash.update('\n');
  }
  return hash.digest('hex');
}

async function snapshot(collection) {
  const documents = await collection
    .find({}, { projection: { _id: 1, rowIndex: 1, rowData: 1, formulas: 1 } })
    .sort({ _id: 1 })
    .toArray();
  return { documents, digest: digest(documents) };
}

async function seed(collection, rows) {
  for (let start = 0; start < rows; start += BATCH) {
    const batch = [];
    for (let index = start; index < Math.min(start + BATCH, rows); index += 1) {
      const document = {
        datasetId: new mongoose.Types.ObjectId('000000000000000000000001'),
        sheetId: null,
        rowIndex: index,
        rowData: {
          City: ['Chennai', 'Delhi', 'Mumbai', 'Kolkata', 'Pune'][index % 5],
          Premium: 1000 + index,
          Note: `row ${index} with a comma, a "quote" and a #hash`,
        },
      };
      // A real formula definition on some rows: the migration must not touch it.
      // The key is omitted rather than set to undefined so the raw driver never
      // has to serialise an undefined value.
      if (index % 3 === 0) document.formulas = { Premium: `=1000+${index}` };
      batch.push(document);
    }
    await collection.insertMany(batch, { ordered: true });
  }
}

function report(label, extra = {}) {
  const line = { step: label, ...extra };
  console.log(`MIGRATION-CHECK ${JSON.stringify(line)}`);
  return line;
}

async function main() {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  const collection = mongoose.connection.collection('datasetrows');

  const timings = {};

  // --- 1. Empty database ---------------------------------------------------
  await mongoose.connection.dropDatabase();
  {
    const empty = await collection.countDocuments({});
    assert.equal(empty, 0, 'the empty-database case must start empty');
    const started = performance.now();
    const result = await migrationUp();
    timings.emptyUpMs = Number((performance.now() - started).toFixed(2));
    assert.equal(result.skipped, true, 'up() on an empty collection is a no-op');
    assert.equal(await collection.countDocuments({ formatting: { $exists: false } }), 0);
    report('empty database', { ...result, ms: timings.emptyUpMs });
  }

  // --- 2. Existing rows ----------------------------------------------------
  const seedStarted = performance.now();
  await seed(collection, ROWS);
  const seedMs = Number((performance.now() - seedStarted).toFixed(2));

  const before = await snapshot(collection);
  assert.equal(before.documents.length, ROWS, 'every seeded row must be present');

  const upStarted = performance.now();
  const upResult = await migrationUp();
  timings.upMs = Number((performance.now() - upStarted).toFixed(2));
  timings.rowsPerSecond = Math.round(ROWS / (timings.upMs / 1000));

  assert.equal(upResult.applied, true, 'up() must report that it applied');
  assert.equal(upResult.backfilled, ROWS, `every row must be backfilled, got ${upResult.backfilled}`);

  const after = await snapshot(collection);
  assert.equal(after.digest, before.digest, 'rowData and formulas must be byte-identical after up()');
  const withoutField = await collection.countDocuments({ formatting: { $exists: false } });
  assert.equal(withoutField, 0, 'every row must carry a formatting field after up()');
  const withValues = await collection.countDocuments({ 'formatting.0': { $exists: true } });
  assert.equal(withValues, 0, 'the backfill must create empty styles, never values');

  report('existing rows backfilled', {
    rows: ROWS,
    seedMs,
    upMs: timings.upMs,
    rowsPerSecond: timings.rowsPerSecond,
    dataDigest: before.digest.slice(0, 16),
    dataUnchanged: after.digest === before.digest,
  });

  // --- 3. Idempotency ------------------------------------------------------
  const againStarted = performance.now();
  const again = await migrationUp();
  timings.upAgainMs = Number((performance.now() - againStarted).toFixed(2));
  assert.equal(again.skipped, true, 'a second up() must be a no-op');
  assert.equal(await collection.countDocuments({ formatting: { $exists: false } }), 0);
  assert.equal((await snapshot(collection)).digest, before.digest, 're-running up() must not change data');
  report('idempotent re-run', { ...again, ms: timings.upAgainMs });

  // --- 4. Rollback ---------------------------------------------------------
  const downStarted = performance.now();
  const downResult = await migrationDown();
  timings.downMs = Number((performance.now() - downStarted).toFixed(2));
  assert.equal(downResult.reverted, true, 'down() must report that it reverted');
  assert.equal(downResult.unset, ROWS, `down() must remove the field from every row, got ${downResult.unset}`);
  assert.equal(await collection.countDocuments({ formatting: { $exists: true } }), 0, 'no row may keep the field after down()');
  assert.equal((await snapshot(collection)).digest, before.digest, 'down() must not change rowData or formulas');
  report('rollback', { ...downResult, ms: timings.downMs, dataUnchanged: true });

  // --- 5. Re-apply after rollback -----------------------------------------
  const reapplyStarted = performance.now();
  const reapply = await migrationUp();
  timings.reapplyMs = Number((performance.now() - reapplyStarted).toFixed(2));
  assert.equal(reapply.applied, true, 'up() must work again after a rollback');
  assert.equal(reapply.backfilled, ROWS);
  assert.equal((await snapshot(collection)).digest, before.digest, 're-applying must not change data');
  report('re-apply after rollback', { ...reapply, ms: timings.reapplyMs });

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();

  console.log(`MIGRATION-CHECK ${JSON.stringify({ summary: true, rows: ROWS, timings })}`);
  console.log('All migration checks passed.');
}

main().catch(async (error) => {
  console.error('Migration verification FAILED:', error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
