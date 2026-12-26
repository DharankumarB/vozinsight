import mongoose from 'mongoose';

const OLD_INDEX = { datasetId: 1, rowIndex: 1 };
const NEW_INDEX = { datasetId: 1, sheetId: 1, rowIndex: 1 };

function indexKey(index) {
  const key = index?.key || {};
  return Object.entries(key)
    .filter(([field]) => field !== '_id' && field !== 'v')
    .map(([field, direction]) => `${field}:${direction}`)
    .join(',');
}

function wantedKey(spec) {
  return Object.entries(spec).map(([field, direction]) => `${field}:${direction}`).join(',');
}

/**
 * Replaces the dataset-wide row uniqueness constraint with a per-worksheet one.
 *
 * Before: `{ datasetId: 1, rowIndex: 1 }` unique — a duplicated worksheet
 * restarts rowIndex at 0 and collides with its source, so duplication failed
 * with a duplicate-key error.
 *
 * After: `{ datasetId: 1, sheetId: 1, rowIndex: 1 }` unique — row order is
 * unique inside a worksheet. Default-sheet rows carry no sheetId, which MongoDB
 * treats as null, so the default worksheet keeps its own unique sequence.
 *
 * Safe to re-run: it only drops the old index if present and only creates the
 * new one if absent.
 */
export async function up() {
  const collection = mongoose.connection.collection('datasetrows');
  const indexes = await collection.indexes();
  const wanted = wantedKey(NEW_INDEX);
  const stale = wantedKey(OLD_INDEX);

  const alreadyCurrent = indexes.some((index) => indexKey(index) === wanted && index.unique === true);
  if (alreadyCurrent) {
    return { skipped: true, reason: 'current unique index already present' };
  }

  for (const index of indexes) {
    if (index.name === '_id_') continue;
    if (indexKey(index) === stale) {
      await collection.dropIndex(index.name);
    }
  }

  await collection.createIndex(NEW_INDEX, { unique: true, name: 'datasetId_1_sheetId_1_rowIndex_1' });
  return { applied: true, dropped: stale, created: wanted };
}

export async function down() {
  const collection = mongoose.connection.collection('datasetrows');
  const indexes = await collection.indexes();
  const wanted = wantedKey(NEW_INDEX);

  for (const index of indexes) {
    if (index.name === '_id_') continue;
    if (indexKey(index) === wanted) {
      await collection.dropIndex(index.name);
    }
  }
  await collection.createIndex(OLD_INDEX, { unique: true, name: 'datasetId_1_rowIndex_1' });
  return { reverted: true };
}
