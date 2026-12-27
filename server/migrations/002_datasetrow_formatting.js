import mongoose from 'mongoose';

/**
 * Adds the `formatting` field to `datasetrows`.
 *
 * Formatting is stored beside `rowData` and `formulas`, never inside them, so
 * this migration cannot touch an imported value or a formula.
 *
 * The field is additive and optional: Mongoose applies the `{}` default to new
 * documents, and every reader (the row API, the export writer) already falls
 * back to `{}` when it is absent. So no data transformation is required for
 * correctness — the backfill below only makes the shape uniform so that
 * `$set`/`$unset` behave identically for every row.
 *
 * The filter matches only documents that lack the field, so on a database that
 * has already been migrated this is a no-op and does not rewrite the collection.
 * Safe to re-run.
 */
export async function up() {
  const collection = mongoose.connection.collection('datasetrows');
  const missing = { formatting: { $exists: false } };
  const count = await collection.countDocuments(missing);
  if (count === 0) {
    return { skipped: true, reason: 'every row already carries a formatting field' };
  }
  const result = await collection.updateMany(missing, { $set: { formatting: {} } });
  return { applied: true, backfilled: result.modifiedCount };
}

/**
 * Removes the formatting field.
 *
 * This is destructive on purpose: it is the only way to undo the additive
 * change, and it deletes every style that was applied. It exists so the
 * migration is reversible, not because it should be run in production.
 */
export async function down() {
  const collection = mongoose.connection.collection('datasetrows');
  const result = await collection.updateMany({}, { $unset: { formatting: '' } });
  return { reverted: true, unset: result.modifiedCount };
}
