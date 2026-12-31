/**
 * Creates and removes the isolated dataset used by the real-API browser suite.
 *
 * `client/e2e/realApi.spec.js` drives the real frontend against the real API and
 * the real MongoDB that CI starts for it, and it must not share state with the
 * other browser tests. So each of its tests gets a throwaway worksheet of its
 * own, created here and printed as one JSON line on stdout:
 *
 *   { "datasetId": "...", "sheetId": "...", "rows": [{ "id": "...", "rowIndex": 0 }] }
 *
 *   node seed-realapi-fixture.mjs seed            create a fresh fixture
 *   node seed-realapi-fixture.mjs purge <id>      remove one fixture dataset
 *   node seed-realapi-fixture.mjs purge           remove every fixture dataset
 *
 * Safety, matching `seed-e2e.mjs`:
 *   - it refuses to run unless MONGODB_URI points at a local or CI MongoDB, so
 *     it can never be pointed at a real cluster by accident;
 *   - it never drops the database and never touches a dataset it did not
 *     create — only datasets named FIXTURE_NAME are removed;
 *   - the account it seeds for is the test-only E2E account, never a real one.
 *
 * It is deliberately NOT idempotent in the "seed" mode: seeding twice leaves two
 * datasets, which is why `seed` purges first. That makes a crashed run
 * self-healing instead of accumulating fixtures.
 */
import mongoose from 'mongoose';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import User from '../src/models/User.js';
import { profileStoredDataset } from '../src/services/profiling.persistence.service.js';

const URI = process.env.MONGODB_URI || '';
const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const FIXTURE_NAME = 'E2E Real API Borders';
const SHEET_NAME = 'Borders';

const COLUMNS = ['City', 'Status', 'Premium', 'Rate', 'PolicyDate'];

/**
 * The number-format fixture's own columns, in the order they are rendered.
 *
 * `Premium` is the large amount the currency and grouping presets are checked
 * against; `Rate` is a small decimal that percentage and fraction formats are
 * checked against; `PolicyDate` is the date column. The browser suite looks each
 * column up by its header, so every one of them has to be declared in `columns`
 * as well as present in `rowData` — the grid only renders declared columns.
 */
const FORMAT_COLUMNS = ['City', 'Premium', 'Rate', 'PolicyDate'];
const CITIES = ['Chennai', 'Mumbai', 'Delhi', 'Bengaluru', 'Hyderabad'];
const STATUSES = ['Active', 'Lapsed', 'Pending'];
const ROW_COUNT = 12;

const SAFE_HOSTS = ['127.0.0.1', 'localhost', 'mongo'];
const isSafe = SAFE_HOSTS.some((host) => URI.includes(host)) && !URI.includes('mongodb+srv');
if (!URI || !isSafe) {
  console.error('Refusing to seed: MONGODB_URI must point at a local or CI MongoDB, not a remote cluster.');
  process.exit(1);
}

/** Removes one fixture dataset, or every dataset carrying the fixture name. */
async function purge(datasetId, ownerId = null) {
  const filter = datasetId ? { _id: datasetId } : { name: FIXTURE_NAME };
  if (ownerId) filter.ownerId = ownerId;
  const targets = (await Dataset.find(filter).select('_id').lean()).map((document) => String(document._id));
  if (targets.length === 0) return 0;
  await DatasetRow.deleteMany({ datasetId: { $in: targets } });
  await DatasetSheet.deleteMany({ datasetId: { $in: targets } });
  await Dataset.deleteMany({ _id: { $in: targets } });
  return targets.length;
}

async function seed() {
  const user = await User.findOne({ email: EMAIL }).lean();
  if (!user) {
    throw new Error(`The E2E account ${EMAIL} does not exist. Run seed-e2e.mjs first.`);
  }
  // Scoped to the E2E account, so a fixture purge can never reach another
  // owner's data even if the two ever shared a database.
  const removed = await purge(null, user._id);

  const dataset = await Dataset.create({
    ownerId: user._id,
    name: FIXTURE_NAME,
    originalFileName: 'e2e-real-api-borders.csv',
    columns: COLUMNS,
    rowCount: ROW_COUNT,
    columnMetadata: [
      { name: 'City', type: 'string' },
      { name: 'Status', type: 'string' },
      { name: 'Premium', type: 'number' },
      { name: 'PolicyDate', type: 'date' },
      { name: 'Rate', type: 'number' },
    ],
    status: 'ready',
  });

  const sheet = await DatasetSheet.create({
    datasetId: dataset._id,
    ownerId: user._id,
    name: SHEET_NAME,
    position: 0,
    columns: COLUMNS,
    rowCount: ROW_COUNT,
    isDefault: true,
  });

  const start = Date.UTC(2024, 0, 1);
  const rows = [];
  for (let index = 0; index < ROW_COUNT; index += 1) {
    // Default-sheet rows carry no sheetId, which is how a real upload stores
    // them; writing one here would make the worksheet look empty.
    rows.push({
      datasetId: dataset._id,
      rowIndex: index,
      rowData: {
        City: CITIES[index % CITIES.length],
        Status: STATUSES[index % STATUSES.length],
        Premium: 1234567.89 + (index % 50) * 100,
        // A small decimal, so a percentage or a fraction format has something
        // meaningful to show.
        Rate: (index % 20) / 100,
        PolicyDate: new Date(start + (index % 365) * 86400000).toISOString().slice(0, 10),
      },
    });
  }
  const created = await DatasetRow.insertMany(rows);

  // Profile through the same function an upload uses, so the fixture is
  // representative of a real dataset rather than of a half-created one.
  if (!(await profileStoredDataset({ datasetId: dataset._id, dataset }))) {
    throw new Error('The fixture dataset could not be profiled.');
  }

  // One JSON line, and nothing else, so the caller can parse stdout directly.
  console.log(JSON.stringify({
    datasetId: String(dataset._id),
    sheetId: String(sheet._id),
    columns: COLUMNS,
    formatColumns: FORMAT_COLUMNS,
    purged: removed,
    rowCount: created.length,
    rows: created.map((row) => ({ id: String(row._id), rowIndex: row.rowIndex })),
  }));
}

async function main() {
  const [mode, argument] = process.argv.slice(2);
  // Validated before connecting, so a typo fails immediately instead of after a
  // 20 second connection attempt.
  if (mode !== undefined && mode !== 'seed' && mode !== 'purge') {
    throw new Error(`Unknown mode "${mode}". Use "seed" or "purge [datasetId]".`);
  }
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 20000 });

  if (mode === 'purge') {
    const removed = await purge(argument);
    console.log(JSON.stringify({ purged: removed }));
    await mongoose.disconnect();
    return;
  }

  await seed();
  await mongoose.disconnect();
}

main().catch((error) => {
  // The stack goes to stderr, which the caller surfaces when it reports the
  // failure, so a seeding error is diagnosable from the CI annotation alone.
  console.error('Fixture seeding failed:', error.message);
  if (error.stack) console.error(error.stack);
  process.exit(1);
});
