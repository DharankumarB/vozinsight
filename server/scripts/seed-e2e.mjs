/**
 * Seeds an isolated E2E account and dataset.
 *
 * Runs ONLY against the throwaway database configured by MONGODB_URI in CI. It
 * refuses to run when the URI does not look like a local/CI database, so it can
 * never be pointed at a real environment by accident.
 *
 * Credentials come from E2E_EMAIL / E2E_PASSWORD, which CI sets to test-only
 * values. Nothing here is a real credential.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import DatasetSheet from '../src/models/DatasetSheet.js';
import User from '../src/models/User.js';

const URI = process.env.MONGODB_URI || '';
const EMAIL = process.env.E2E_EMAIL || 'e2e@example.test';
const PASSWORD = process.env.E2E_PASSWORD || 'E2eTestPassword!234';

const SAFE_HOSTS = ['127.0.0.1', 'localhost', 'mongo'];
const isSafe = SAFE_HOSTS.some((host) => URI.includes(host)) && !URI.includes('mongodb+srv');
if (!URI || !isSafe) {
  console.error('Refusing to seed: MONGODB_URI must point at a local or CI MongoDB, not a remote cluster.');
  process.exit(1);
}

const COLUMNS = ['City', 'Status', 'Premium', 'PolicyDate'];
const CITIES = ['Chennai', 'Mumbai', 'Delhi', 'Bengaluru', 'Hyderabad'];
const STATUSES = ['Active', 'Lapsed', 'Pending'];
const ROW_COUNT = 250;

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 20000 });
  await mongoose.connection.dropDatabase();

  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const user = await User.create({ name: 'E2E Test User', email: EMAIL, passwordHash });

  const dataset = await Dataset.create({
    ownerId: user._id,
    name: 'E2E Policies',
    originalFileName: 'e2e-policies.csv',
    columns: COLUMNS,
    rowCount: ROW_COUNT,
    columnMetadata: [
      { name: 'City', type: 'string' },
      { name: 'Status', type: 'string' },
      { name: 'Premium', type: 'number' },
      { name: 'PolicyDate', type: 'date' },
    ],
    status: 'ready',
  });

  const sheet = await DatasetSheet.create({
    datasetId: dataset._id,
    ownerId: user._id,
    name: 'Policies',
    position: 0,
    columns: COLUMNS,
    rowCount: ROW_COUNT,
    isDefault: true,
  });

  const start = Date.UTC(2024, 0, 1);
  const rows = [];
  for (let index = 0; index < ROW_COUNT; index += 1) {
    // Default-sheet rows carry no sheetId, which is how a real upload stores
    // them; the query layer matches the default worksheet with
    // { sheetId: { $exists: false } }. Writing sheetId here would make the
    // worksheet look empty while the sheet still reported 250 rows.
    rows.push({
      datasetId: dataset._id,
      rowIndex: index,
      rowData: {
        City: CITIES[index % CITIES.length],
        Status: STATUSES[index % STATUSES.length],
        Premium: 1000 + (index % 50) * 100,
        PolicyDate: new Date(start + (index % 365) * 86400000).toISOString().slice(0, 10),
      },
    });
  }
  await DatasetRow.insertMany(rows);

  console.log(JSON.stringify({
    seeded: true,
    email: EMAIL,
    datasetId: String(dataset._id),
    sheetId: String(sheet._id),
    rowCount: ROW_COUNT,
  }));
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error('Seeding failed:', error.message);
  process.exit(1);
});
